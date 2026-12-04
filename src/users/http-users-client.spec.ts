import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServiceHttp } from '../common/service-http.js';
import { fakeTokens, startFakeServer } from '../testing/fake-server.js';
import type { FakeTokens } from '../testing/fake-server.js';
import { HttpUsersClient } from './http-users-client.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

let srv: Awaited<ReturnType<typeof startFakeServer>>;
let tokens: FakeTokens;

const make = () =>
  new HttpUsersClient(`${srv.baseUrl}/`, new ServiceHttp(tokens, 300));

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('Se esperaba un error y no hubo ninguno');
}

beforeAll(async () => {
  Logger.overrideLogger(false);
  srv = await startFakeServer();
});
afterAll(async () => {
  await srv.close();
});
beforeEach(() => {
  srv.replies.length = 0;
  srv.requests.length = 0;
  tokens = fakeTokens();
});

describe('HttpUsersClient.getDisplayNames', () => {
  it('pide los nombres por POST y devuelve todos los ids pedidos (null si no hay nombre)', async () => {
    srv.replies.push({
      body: JSON.stringify({ names: { [A]: 'Luis', [B]: null } }),
    });
    const names = await make().getDisplayNames([A, B]);
    expect(names).toEqual({ [A]: 'Luis', [B]: null });
    expect(srv.requests).toHaveLength(1);
    expect(srv.requests[0]?.method).toBe('POST');
    expect(srv.requests[0]?.url).toBe('/internal/profiles/display-names');
    expect(srv.requests[0]?.authorization).toBe('Bearer T1');
    expect(JSON.parse(srv.requests[0]?.body ?? '{}')).toEqual({
      userIds: [A, B],
    });
  });

  it('un id que users no devuelve queda en null', async () => {
    srv.replies.push({ body: JSON.stringify({ names: { [A]: 'Luis' } }) });
    await expect(make().getDisplayNames([A, B])).resolves.toEqual({
      [A]: 'Luis',
      [B]: null,
    });
  });

  it('los ids se envían en minúsculas y sin repetirse', async () => {
    srv.replies.push({ body: JSON.stringify({ names: { [A]: 'Luis' } }) });
    const names = await make().getDisplayNames([A.toUpperCase(), A]);
    expect(names).toEqual({ [A]: 'Luis' });
    expect(JSON.parse(srv.requests[0]?.body ?? '{}')).toEqual({ userIds: [A] });
  });

  it('sin ids no se llama a users', async () => {
    await expect(make().getDisplayNames([])).resolves.toEqual({});
    expect(srv.requests).toHaveLength(0);
  });

  it('más de 100 ids se piden en varias llamadas', async () => {
    const ids = Array.from(
      { length: 150 },
      (_v, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    srv.replies.push(
      { body: JSON.stringify({ names: {} }) },
      { body: JSON.stringify({ names: {} }) },
    );
    const names = await make().getDisplayNames(ids);
    expect(Object.keys(names)).toHaveLength(150);
    expect(srv.requests).toHaveLength(2);
    expect(JSON.parse(srv.requests[0]?.body ?? '{}').userIds).toHaveLength(100);
    expect(JSON.parse(srv.requests[1]?.body ?? '{}').userIds).toHaveLength(50);
  });

  it('un 401 se reintenta una vez con un token nuevo', async () => {
    srv.replies.push(
      { status: 401 },
      { body: JSON.stringify({ names: { [A]: 'Luis' } }) },
    );
    await expect(make().getDisplayNames([A])).resolves.toEqual({ [A]: 'Luis' });
    expect(tokens.invalidations).toBe(1);
  });

  it.each([
    ['HTTP 500', { status: 500, body: '{}' }],
    ['HTTP 403', { status: 403, body: '{}' }],
    ['un cuerpo que no es JSON', { status: 200, body: 'hola' }],
    [
      'names que no es un objeto',
      { status: 200, body: JSON.stringify({ names: [] }) },
    ],
    [
      'un nombre que no es texto',
      { status: 200, body: JSON.stringify({ names: { [A]: 5 } }) },
    ],
  ])('%s: 503', async (_name, reply) => {
    srv.replies.push(reply);
    expect(await failure(make().getDisplayNames([A]))).toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('si users no responde a tiempo: 503', async () => {
    srv.replies.push({ hang: true });
    expect(await failure(make().getDisplayNames([A]))).toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('sin URL el cliente no se construye', () => {
    expect(
      () => new HttpUsersClient(undefined, new ServiceHttp(tokens, 300)),
    ).toThrow('USERS_URL');
  });
});
