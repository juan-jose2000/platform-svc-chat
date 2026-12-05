import { describe, expect, it } from 'vitest';
import type { MessageView } from '../chat/chat.service.js';
import { RealtimeHub } from './realtime-hub.js';
import type { HubSocket } from './realtime-hub.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const C = '99999999-9999-4999-8999-999999999999';

class FakeSocket implements HubSocket {
  alive = true;
  sent: string[] = [];
  pings = 0;
  closed: { code: number; reason: string } | null = null;
  terminated = false;
  throwOnSend = false;
  send(data: string): void {
    if (this.throwOnSend) throw new Error('roto');
    this.sent.push(data);
  }
  ping(): void {
    this.pings++;
  }
  close(code: number, reason: string): void {
    this.closed = { code, reason };
  }
  terminate(): void {
    this.terminated = true;
  }
}

const MSG: MessageView = {
  id: '7',
  conversationId: 'c1',
  senderId: A,
  body: 'hola',
  createdAt: '2026-12-04T00:00:00.000Z',
};

describe('RealtimeHub', () => {
  it('message.new llega a las dos personas, a todas sus pestañas, y a nadie más', () => {
    const hub = new RealtimeHub(5);
    const a1 = new FakeSocket();
    const a2 = new FakeSocket();
    const b = new FakeSocket();
    const c = new FakeSocket();
    hub.add(A, a1);
    hub.add(A, a2);
    hub.add(B, b);
    hub.add(C, c);
    hub.messageCreated(MSG, [A, B]);
    for (const s of [a1, a2, b])
      expect(JSON.parse(s.sent[0]!)).toEqual({
        type: 'message.new',
        conversationId: 'c1',
        message: MSG,
      });
    expect(c.sent).toHaveLength(0);
  });

  it('si la misma persona aparece dos veces, recibe un solo evento por conexión', () => {
    const hub = new RealtimeHub(5);
    const a = new FakeSocket();
    hub.add(A, a);
    hub.messageCreated(MSG, [A, A]);
    expect(a.sent).toHaveLength(1);
  });

  it('conversation.read solo llega a la otra persona', () => {
    const hub = new RealtimeHub(5);
    const a = new FakeSocket();
    const b = new FakeSocket();
    hub.add(A, a);
    hub.add(B, b);
    hub.conversationRead('c1', A, B, '2026-12-04T00:00:00.000Z');
    expect(a.sent).toHaveLength(0);
    expect(JSON.parse(b.sent[0]!)).toEqual({
      type: 'conversation.read',
      conversationId: 'c1',
      readerId: A,
      readAt: '2026-12-04T00:00:00.000Z',
    });
  });

  it('publicar a alguien sin conexión no hace nada ni falla', () => {
    expect(() => new RealtimeHub(5).messageCreated(MSG, [A, B])).not.toThrow();
  });

  it('una conexión rota no impide avisar a las demás', () => {
    const hub = new RealtimeHub(5);
    const bad = new FakeSocket();
    bad.throwOnSend = true;
    const good = new FakeSocket();
    hub.add(A, bad);
    hub.add(A, good);
    expect(() => hub.messageCreated(MSG, [A])).not.toThrow();
    expect(good.sent).toHaveLength(1);
  });

  it('al pasar el tope por persona se cierra la conexión MÁS ANTIGUA', () => {
    const hub = new RealtimeHub(2);
    const s1 = new FakeSocket();
    const s2 = new FakeSocket();
    const s3 = new FakeSocket();
    hub.add(A, s1);
    hub.add(A, s2);
    hub.add(A, s3);
    expect(s1.closed).toEqual({ code: 4001, reason: 'Demasiadas conexiones' });
    expect(s2.closed).toBeNull();
    expect(s3.closed).toBeNull();
    expect(hub.connectionCount).toBe(2);
    hub.messageCreated(MSG, [A]);
    expect(s1.sent).toHaveLength(0);
    expect(s3.sent).toHaveLength(1);
  });

  it('remove quita la conexión y limpia a la persona', () => {
    const hub = new RealtimeHub(5);
    const s = new FakeSocket();
    hub.add(A, s);
    hub.remove(A, s);
    expect(hub.connectionCount).toBe(0);
    hub.messageCreated(MSG, [A]);
    expect(s.sent).toHaveLength(0);
    expect(() => hub.remove(A, s)).not.toThrow();
  });

  it('hasAny dice si alguna de las personas está conectada aquí', () => {
    const hub = new RealtimeHub(5);
    hub.add(A, new FakeSocket());
    expect(hub.hasAny([A, B])).toBe(true);
    expect(hub.hasAny([B, C])).toBe(false);
    expect(hub.hasAny([])).toBe(false);
  });

  it('broadcast llega a todas las conexiones de todas las personas', () => {
    const hub = new RealtimeHub(5);
    const a = new FakeSocket();
    const b = new FakeSocket();
    hub.add(A, a);
    hub.add(B, b);
    hub.broadcast({ type: 'resync' });
    expect(JSON.parse(a.sent[0]!)).toEqual({ type: 'resync' });
    expect(JSON.parse(b.sent[0]!)).toEqual({ type: 'resync' });
  });

  describe('latido', () => {
    it('a la conexión viva le manda un ping y la marca pendiente', () => {
      const hub = new RealtimeHub(5);
      const s = new FakeSocket();
      hub.add(A, s);
      hub.sweep();
      expect(s.pings).toBe(1);
      expect(s.alive).toBe(false);
      expect(s.terminated).toBe(false);
    });

    it('si respondió (alive otra vez), sigue; si no, la siguiente pasada la corta', () => {
      const hub = new RealtimeHub(5);
      const s = new FakeSocket();
      hub.add(A, s);
      hub.sweep();
      s.alive = true; // pong
      hub.sweep();
      expect(s.terminated).toBe(false);
      hub.sweep(); // sin pong entre medias
      expect(s.terminated).toBe(true);
      expect(hub.connectionCount).toBe(0);
    });
  });
});
