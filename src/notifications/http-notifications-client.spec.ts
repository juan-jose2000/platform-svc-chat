import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServiceHttp } from '../common/service-http.js';
import { fakeTokens, startFakeServer } from '../testing/fake-server.js';
import { HttpNotificationsClient } from './http-notifications-client.js';
import type { ChatNotification } from './notifications-client.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const N: ChatNotification = {
  userId: B,
  type: 'chat.message',
  dedupeKey: 'chat:c1',
  mode: 'aggregate',
  data: { conversationId: 'c1', senderId: A },
};

describe('HttpNotificationsClient', () => {
  let server: Awaited<ReturnType<typeof startFakeServer>>;
  let tokens: ReturnType<typeof fakeTokens>;
  let client: HttpNotificationsClient;

  beforeAll(async () => {
    server = await startFakeServer();
  });
  afterAll(async () => {
    await server.close();
  });
  beforeEach(() => {
    server.replies.length = 0;
    server.requests.length = 0;
    tokens = fakeTokens();
    client = new HttpNotificationsClient(
      server.baseUrl,
      new ServiceHttp(tokens, 500),
    );
  });

  it('notify: POST /internal/notifications con el token de servicio y el cuerpo exacto', async () => {
    server.replies.push({
      status: 200,
      body: '{"id":"x","created":true,"count":1}',
    });
    await client.notify(N);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: '/internal/notifications',
      authorization: 'Bearer T1',
    });
    expect(JSON.parse(server.requests[0]!.body)).toEqual(N);
  });

  it('markReadByKey: POST /internal/notifications/read con userId y clave', async () => {
    server.replies.push({ status: 200, body: '{"updated":1}' });
    await client.markReadByKey(B, 'chat:c1');
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: '/internal/notifications/read',
    });
    expect(JSON.parse(server.requests[0]!.body)).toEqual({
      userId: B,
      dedupeKey: 'chat:c1',
    });
  });

  it.each([400, 403, 404, 500, 503])(
    'HTTP %i: lanza (503 para el chat) y no reintenta',
    async (status) => {
      server.replies.push({ status, body: '{}' });
      await expect(client.notify(N)).rejects.toMatchObject({ status: 503 });
      expect(server.requests).toHaveLength(1);
    },
  );

  it('un 401 se reintenta UNA vez con un token nuevo', async () => {
    server.replies.push(
      { status: 401, body: '{}' },
      { status: 200, body: '{}' },
    );
    await client.notify(N);
    expect(server.requests.map((r) => r.authorization)).toEqual([
      'Bearer T1',
      'Bearer T2',
    ]);
    expect(tokens.invalidations).toBe(1);
  });

  it('si notifications no responde a tiempo, lanza 503', async () => {
    server.replies.push({ hang: true });
    await expect(client.notify(N)).rejects.toMatchObject({ status: 503 });
  });

  it('si no se puede obtener el token de servicio, lanza 503 y no llama a nadie', async () => {
    tokens.fails = true;
    await expect(client.notify(N)).rejects.toMatchObject({ status: 503 });
    expect(server.requests).toHaveLength(0);
  });

  it('exige NOTIFICATIONS_URL válida al crearlo', () => {
    expect(
      () =>
        new HttpNotificationsClient(undefined, new ServiceHttp(tokens, 500)),
    ).toThrow('NOTIFICATIONS_URL');
    expect(
      () =>
        new HttpNotificationsClient('no-es-url', new ServiceHttp(tokens, 500)),
    ).toThrow('NOTIFICATIONS_URL');
  });
});
