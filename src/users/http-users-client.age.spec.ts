import { ServiceUnavailableException } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ServiceHttp } from '../common/service-http.js';
import { fakeTokens, startFakeServer } from '../testing/fake-server.js';
import { HttpUsersClient } from './http-users-client.js';

const USER = '11111111-1111-4111-8111-111111111111';

describe('HttpUsersClient.getAgeStatus', () => {
  let server: Awaited<ReturnType<typeof startFakeServer>>;
  const tokens = fakeTokens();

  beforeAll(async () => {
    server = await startFakeServer();
  });
  afterAll(async () => {
    await server.close();
  });
  afterEach(() => {
    server.replies.length = 0;
    server.requests.length = 0;
    tokens.calls = 0;
    tokens.invalidations = 0;
    tokens.fails = false;
  });

  const client = (timeoutMs = 1000) =>
    new HttpUsersClient(server.baseUrl, new ServiceHttp(tokens, timeoutMs));

  it.each(['adult', 'minor', 'unknown'] as const)(
    'devuelve %s tal como lo dice users',
    async (status) => {
      server.replies.push({ body: JSON.stringify({ status }) });
      expect(await client().getAgeStatus(USER)).toBe(status);
    },
  );

  it('llama a la ruta interna de edad, con el token de servicio y el id en minúsculas', async () => {
    server.replies.push({ body: JSON.stringify({ status: 'adult' }) });
    await client().getAgeStatus(USER.toUpperCase());
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe('GET');
    expect(server.requests[0]?.url).toBe(
      `/internal/profiles/${USER}/age-status`,
    );
    expect(server.requests[0]?.authorization).toBe('Bearer T1');
  });

  it('404 (sin perfil, o users sin la ruta): edad desconocida, no error', async () => {
    server.replies.push({ status: 404, body: '{}' });
    expect(await client().getAgeStatus(USER)).toBe('unknown');
  });

  it.each([500, 502, 403])(
    'HTTP %i: 503, nunca se inventa una edad',
    async (status) => {
      server.replies.push({ status, body: '{}' });
      await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    },
  );

  it('cuerpo que no es JSON: 503', async () => {
    server.replies.push({ body: 'no-json' });
    await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('un estado que el chat no conoce: 503, no se interpreta', async () => {
    server.replies.push({ body: JSON.stringify({ status: 'child' }) });
    await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('sin la clave status: 503', async () => {
    server.replies.push({ body: '{}' });
    await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('401: descarta el token y reintenta una vez', async () => {
    server.replies.push(
      { status: 401, body: '{}' },
      { body: JSON.stringify({ status: 'minor' }) },
    );
    expect(await client().getAgeStatus(USER)).toBe('minor');
    expect(server.requests).toHaveLength(2);
    expect(tokens.invalidations).toBe(1);
    expect(server.requests[1]?.authorization).toBe('Bearer T2');
  });

  it('dos 401 seguidos: 503 y no insiste más', async () => {
    server.replies.push(
      { status: 401, body: '{}' },
      { status: 401, body: '{}' },
    );
    await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(server.requests).toHaveLength(2);
  });

  it('si users no responde a tiempo: 503', async () => {
    server.replies.push({ hang: true });
    await expect(client(150).getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('si no hay token de servicio: 503', async () => {
    tokens.fails = true;
    await expect(client().getAgeStatus(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(server.requests).toHaveLength(0);
  });
});
