import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServiceHttp } from '../common/service-http.js';
import { fakeTokens, startFakeServer } from '../testing/fake-server.js';
import type { FakeTokens } from '../testing/fake-server.js';
import { HttpTeachersClient } from './http-teachers-client.js';

// Sin Docker ni base de datos: un «teachers» falso (servidor HTTP local) y un proveedor de token falso.

const TEACHER = '22222222-2222-4222-8222-222222222222';

let srv: Awaited<ReturnType<typeof startFakeServer>>;
let tokens: FakeTokens;

const make = () =>
  new HttpTeachersClient(`${srv.baseUrl}/`, new ServiceHttp(tokens, 300));

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('Se esperaba un error y no hubo ninguno');
}

beforeAll(async () => {
  Logger.overrideLogger(false); // sin ruido de logs en la salida de las pruebas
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

describe('HttpTeachersClient.isAvailable', () => {
  it('available=true: devuelve true y llama a la ruta interna con el token de servicio', async () => {
    srv.replies.push({ body: JSON.stringify({ available: true }) });
    await expect(make().isAvailable(TEACHER)).resolves.toBe(true);
    expect(srv.requests).toHaveLength(1);
    expect(srv.requests[0]?.method).toBe('GET');
    expect(srv.requests[0]?.url).toBe(`/internal/chat-status/${TEACHER}`);
    expect(srv.requests[0]?.authorization).toBe('Bearer T1');
  });

  it('available=false: devuelve false', async () => {
    srv.replies.push({ body: JSON.stringify({ available: false }) });
    await expect(make().isAvailable(TEACHER)).resolves.toBe(false);
  });

  it('un 401 se reintenta UNA vez con un token nuevo', async () => {
    srv.replies.push(
      { status: 401 },
      { body: JSON.stringify({ available: true }) },
    );
    await expect(make().isAvailable(TEACHER)).resolves.toBe(true);
    expect(tokens.invalidations).toBe(1);
    expect(srv.requests.map((r) => r.authorization)).toEqual([
      'Bearer T1',
      'Bearer T2',
    ]);
  });

  it('dos 401 seguidos: 503 (no se insiste más)', async () => {
    srv.replies.push({ status: 401 }, { status: 401 });
    expect(await failure(make().isAvailable(TEACHER))).toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(srv.requests).toHaveLength(2);
  });

  it.each([
    ['HTTP 500', { status: 500, body: '{}' }],
    ['HTTP 404 (un teachers sin la ruta)', { status: 404, body: '{}' }],
    ['HTTP 403', { status: 403, body: '{}' }],
    ['un cuerpo que no es JSON', { status: 200, body: 'hola' }],
    [
      'available que no es booleano',
      { status: 200, body: JSON.stringify({ available: 'yes' }) },
    ],
    ['una respuesta sin available', { status: 200, body: JSON.stringify({}) }],
  ])('%s: 503, nunca se inventa una respuesta', async (_name, reply) => {
    srv.replies.push(reply);
    expect(await failure(make().isAvailable(TEACHER))).toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('si teachers no responde a tiempo: 503', async () => {
    srv.replies.push({ hang: true });
    expect(await failure(make().isAvailable(TEACHER))).toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('si no hay token de servicio: 503 y no se llama a teachers', async () => {
    tokens.fails = true;
    expect(await failure(make().isAvailable(TEACHER))).toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(srv.requests).toHaveLength(0);
  });

  it('una URL base con barras al final se normaliza', async () => {
    srv.replies.push({ body: JSON.stringify({ available: true }) });
    await new HttpTeachersClient(
      `${srv.baseUrl}///`,
      new ServiceHttp(tokens, 300),
    ).isAvailable(TEACHER);
    expect(srv.requests[0]?.url).toBe(`/internal/chat-status/${TEACHER}`);
  });

  it('sin URL o con una URL inválida el cliente no se construye', () => {
    expect(
      () => new HttpTeachersClient(undefined, new ServiceHttp(tokens, 300)),
    ).toThrow('TEACHERS_URL');
    expect(
      () =>
        new HttpTeachersClient('no es una url', new ServiceHttp(tokens, 300)),
    ).toThrow('TEACHERS_URL');
  });
});
