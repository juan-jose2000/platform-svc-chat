import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { MessageView } from '../chat/chat.service.js';
import { RealtimeHub } from './realtime-hub.js';
import { RealtimeServer } from './realtime.server.js';
import type { RealtimeSettings } from './realtime.settings.js';
import { MemoryTicketStore } from '../testing/memory-ticket-store.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const MSG: MessageView = {
  id: '7',
  conversationId: 'c1',
  senderId: A,
  body: 'hola',
  createdAt: '2026-12-04T00:00:00.000Z',
};

/** Abre un WebSocket y junta lo que llegue. `opened` resuelve al abrir o rechaza con el estado HTTP del rechazo. */
function connect(url: string, options: { autoPong?: boolean } = {}) {
  const ws = new WebSocket(url, options);
  const messages: unknown[] = [];
  ws.on('message', (d: Buffer) =>
    messages.push(JSON.parse(d.toString('utf8'))),
  );
  const opened = new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve());
    ws.on('unexpected-response', (_req, res) =>
      reject(new Error(String(res.statusCode))),
    );
    ws.on('error', (e: Error) => reject(e));
  });
  const closed = new Promise<number>((resolve) =>
    ws.on('close', (code: number) => resolve(code)),
  );
  return { ws, messages, opened, closed };
}

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms)
      throw new Error('Tiempo agotado esperando la condición');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('RealtimeServer (WebSocket real)', () => {
  let http: Server;
  let base: string;
  let tickets: MemoryTicketStore;
  let hub: RealtimeHub;
  let server: RealtimeServer;
  let settings: RealtimeSettings;
  const open: WebSocket[] = [];

  function start(overrides: Partial<RealtimeSettings> = {}) {
    settings = {
      enabled: true,
      ticketTtlSeconds: 30,
      maxConnectionsPerUser: 5,
      heartbeatMs: 60_000,
      clusterEnabled: false,
      ...overrides,
    };
    tickets = new MemoryTicketStore(30_000);
    hub = new RealtimeHub(settings.maxConnectionsPerUser);
    server = new RealtimeServer(tickets, hub, settings);
    server.attach(http);
  }

  beforeAll(async () => {
    http = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const ws of open.splice(0)) ws.terminate();
    server.onModuleDestroy();
    http.removeAllListeners('upgrade');
  });
  afterAll(async () => {
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  });

  const conn = (path: string, options: { autoPong?: boolean } = {}) => {
    const c = connect(`${base}${path}`, options);
    open.push(c.ws);
    return c;
  };

  it('con un ticket válido conecta y recibe «ready»', async () => {
    start();
    const c = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c.opened;
    await until(() => c.messages.length > 0);
    expect(c.messages[0]).toEqual({ type: 'ready' });
    expect(hub.connectionCount).toBe(1);
  });

  it('el ticket sirve una sola vez: el segundo intento es 401', async () => {
    start();
    const t = await tickets.issue(A);
    await conn(`/ws?ticket=${t}`).opened;
    await expect(conn(`/ws?ticket=${t}`).opened).rejects.toThrow('401');
  });

  it.each([
    ['/ws', 'sin ticket'],
    ['/ws?ticket=', 'ticket vacío'],
    ['/ws?ticket=inventado', 'ticket inventado'],
  ])('%s (%s): 401', async (path) => {
    start();
    await expect(conn(path).opened).rejects.toThrow('401');
  });

  it('un ticket vencido: 401', async () => {
    start();
    const clock = { t: 0 };
    tickets = new MemoryTicketStore(1000, () => clock.t);
    server.onModuleDestroy();
    http.removeAllListeners('upgrade');
    server = new RealtimeServer(tickets, hub, settings);
    server.attach(http);
    const t = await tickets.issue(A);
    clock.t = 1000;
    await expect(conn(`/ws?ticket=${t}`).opened).rejects.toThrow('401');
  });

  it('otra ruta: 404 (y no gasta el ticket)', async () => {
    start();
    const t = await tickets.issue(A);
    await expect(conn(`/otra?ticket=${t}`).opened).rejects.toThrow('404');
    expect(tickets.size).toBe(1);
  });

  it('con el tiempo real apagado: 503', async () => {
    start({ enabled: false });
    await expect(
      conn(`/ws?ticket=${await tickets.issue(A)}`).opened,
    ).rejects.toThrow('503');
  });

  it('un evento publicado llega solo a la persona indicada', async () => {
    start();
    const a = conn(`/ws?ticket=${await tickets.issue(A)}`);
    const b = conn(`/ws?ticket=${await tickets.issue(B)}`);
    await Promise.all([a.opened, b.opened]);
    await until(() => a.messages.length > 0 && b.messages.length > 0);
    hub.messageCreated(MSG, [A]);
    await until(() => a.messages.length === 2);
    expect(a.messages[1]).toEqual({
      type: 'message.new',
      conversationId: 'c1',
      message: MSG,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(b.messages).toHaveLength(1);
  });

  it('responde pong a un ping y no hace caso a otra cosa', async () => {
    start();
    const c = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c.opened;
    await until(() => c.messages.length === 1);
    c.ws.send('basura');
    c.ws.send(JSON.stringify({ type: 'enviar', body: 'hola' }));
    c.ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => c.messages.length === 2);
    expect(c.messages[1]).toEqual({ type: 'pong' });
    expect(c.messages).toHaveLength(2);
  });

  it('un mensaje demasiado grande corta la conexión (1009)', async () => {
    start();
    const c = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c.opened;
    c.ws.send('x'.repeat(5000));
    expect(await c.closed).toBe(1009);
    await until(() => hub.connectionCount === 0);
  });

  it('al cerrar el cliente, la conexión sale del hub', async () => {
    start();
    const c = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c.opened;
    await until(() => hub.connectionCount === 1);
    c.ws.close();
    await c.closed;
    await until(() => hub.connectionCount === 0);
  });

  it('pasado el tope por persona, cierra la más antigua con 4001', async () => {
    start({ maxConnectionsPerUser: 2 });
    const c1 = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c1.opened;
    const c2 = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c2.opened;
    const c3 = conn(`/ws?ticket=${await tickets.issue(A)}`);
    await c3.opened;
    expect(await c1.closed).toBe(4001);
    await until(() => hub.connectionCount === 2);
  });

  it('el latido corta la conexión que no responde', async () => {
    start();
    // Un cliente que no contesta a los ping (por omisión `ws` contesta solo).
    const c = conn(`/ws?ticket=${await tickets.issue(A)}`, { autoPong: false });
    await c.opened;
    await until(() => hub.connectionCount === 1);
    hub.sweep();
    await new Promise((r) => setTimeout(r, 100));
    hub.sweep();
    await until(() => hub.connectionCount === 0);
  });

  it('las peticiones HTTP normales no se ven afectadas', async () => {
    start();
    const res = await fetch(
      `http://127.0.0.1:${(http.address() as AddressInfo).port}/`,
    );
    expect(await res.text()).toBe('ok');
  });
});
