import { describe, expect, it } from 'vitest';
import type { MessageView } from '../chat/chat.service.js';
import { ClusterEvents } from './cluster-events.js';
import type { ClusterPayload, EventTransport } from './event-transport.js';
import { RealtimeHub } from './realtime-hub.js';
import type { HubSocket } from './realtime-hub.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const C = '99999999-9999-4999-8999-999999999999';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

class FakeSocket implements HubSocket {
  alive = true;
  sent: unknown[] = [];
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  ping(): void {}
  close(): void {}
  terminate(): void {}
}

/** Transporte falso: guarda lo publicado y deja inyectar avisos «de otra instancia». */
class FakeTransport implements EventTransport {
  published: ClusterPayload[] = [];
  failPublish = false;
  onPayload: (p: unknown) => void = () => undefined;
  onReconnect: () => void = () => undefined;
  started = 0;
  stopped = 0;
  start(
    onPayload: (p: unknown) => void,
    onReconnect: () => void,
  ): Promise<void> {
    this.started++;
    this.onPayload = onPayload;
    this.onReconnect = onReconnect;
    return Promise.resolve();
  }
  publish(payload: ClusterPayload): Promise<void> {
    if (this.failPublish) return Promise.reject(new Error('sin red'));
    this.published.push(payload);
    return Promise.resolve();
  }
  stop(): Promise<void> {
    this.stopped++;
    return Promise.resolve();
  }
}

const MSG: MessageView = {
  id: '7',
  conversationId: CONV,
  senderId: A,
  body: 'texto secreto de la persona',
  createdAt: '2026-12-04T00:00:00.000Z',
};

function make(
  opts: {
    transport?: FakeTransport | null;
    messages?: Record<string, MessageView>;
    id?: string;
  } = {},
) {
  const hub = new RealtimeHub(5);
  const transport =
    opts.transport === undefined ? new FakeTransport() : opts.transport;
  const loads: string[] = [];
  const events = new ClusterEvents(
    hub,
    transport,
    (id) => {
      loads.push(id);
      return Promise.resolve(opts.messages?.[id] ?? null);
    },
    opts.id ?? 'instancia-1',
  );
  return { hub, transport, events, loads };
}

const flush = () => new Promise((r) => setTimeout(r, 10));

describe('ClusterEvents', () => {
  describe('al publicar', () => {
    it('entrega al instante a quien está conectado aquí Y avisa a las demás instancias', () => {
      const { hub, transport, events } = make();
      const a = new FakeSocket();
      hub.add(A, a);
      events.messageCreated(MSG, [A, B]);
      expect(a.sent).toEqual([
        { type: 'message.new', conversationId: CONV, message: MSG },
      ]);
      expect(transport?.published).toEqual([
        { o: 'instancia-1', t: 'm', c: CONV, i: '7', u: [A, B] },
      ]);
    });

    it('el aviso a las demás instancias NO lleva el texto del mensaje', () => {
      const { transport, events } = make();
      events.messageCreated(MSG, [A, B]);
      expect(JSON.stringify(transport?.published)).not.toContain(
        'texto secreto',
      );
    });

    it('el aviso es chico (cabe de sobra en NOTIFY)', () => {
      const { transport, events } = make();
      events.messageCreated(MSG, [A, B]);
      expect(
        Buffer.byteLength(JSON.stringify(transport?.published[0]), 'utf8'),
      ).toBeLessThan(400);
    });

    it('conversation.read se entrega aquí y se avisa a las demás', () => {
      const { hub, transport, events } = make();
      const b = new FakeSocket();
      hub.add(B, b);
      events.conversationRead(CONV, A, B, '2026-12-04T00:00:00.000Z');
      expect(b.sent).toHaveLength(1);
      expect(transport?.published[0]).toEqual({
        o: 'instancia-1',
        t: 'r',
        c: CONV,
        r: A,
        u: B,
        at: '2026-12-04T00:00:00.000Z',
      });
    });

    it('si el canal falla, la entrega local sigue y no se lanza nada', async () => {
      const t = new FakeTransport();
      t.failPublish = true;
      const { hub, events } = make({ transport: t });
      const a = new FakeSocket();
      hub.add(A, a);
      expect(() => events.messageCreated(MSG, [A, B])).not.toThrow();
      await flush();
      expect(a.sent).toHaveLength(1);
    });

    it('sin canal (una sola copia) solo entrega localmente', () => {
      const { hub, events } = make({ transport: null });
      const a = new FakeSocket();
      hub.add(A, a);
      expect(() => events.messageCreated(MSG, [A, B])).not.toThrow();
      expect(a.sent).toHaveLength(1);
    });
  });

  describe('al recibir de otra instancia', () => {
    const remoteMsg = (
      over: Partial<Extract<ClusterPayload, { t: 'm' }>> = {},
    ): ClusterPayload => ({
      o: 'instancia-2',
      t: 'm',
      c: CONV,
      i: '7',
      u: [A, B],
      ...over,
    });

    it('si alguna de las personas está conectada AQUÍ, lee el mensaje y se lo entrega', async () => {
      const { hub, events, loads } = make({ messages: { '7': MSG } });
      const b = new FakeSocket();
      hub.add(B, b);
      await events.handleRemote(remoteMsg());
      expect(loads).toEqual(['7']);
      expect(b.sent).toEqual([
        { type: 'message.new', conversationId: CONV, message: MSG },
      ]);
    });

    it('si nadie de la conversación está conectado aquí, NO consulta la base de datos', async () => {
      const { hub, events, loads } = make({ messages: { '7': MSG } });
      hub.add(C, new FakeSocket());
      await events.handleRemote(remoteMsg());
      expect(loads).toHaveLength(0);
    });

    it('ignora el eco de lo que publicó esta misma instancia', async () => {
      const { hub, events, loads } = make({ messages: { '7': MSG } });
      const a = new FakeSocket();
      hub.add(A, a);
      await events.handleRemote(remoteMsg({ o: 'instancia-1' }));
      expect(a.sent).toHaveLength(0);
      expect(loads).toHaveLength(0);
    });

    it('un mensaje que ya no existe o es de otra conversación no se entrega', async () => {
      const { hub, events } = make({
        messages: {
          '7': {
            ...MSG,
            conversationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          },
        },
      });
      const a = new FakeSocket();
      hub.add(A, a);
      await events.handleRemote(remoteMsg());
      await events.handleRemote(remoteMsg({ i: '8' }));
      expect(a.sent).toHaveLength(0);
    });

    it('conversation.read remoto se entrega a la otra persona si está aquí', async () => {
      const { hub, events } = make();
      const b = new FakeSocket();
      hub.add(B, b);
      await events.handleRemote({
        o: 'instancia-2',
        t: 'r',
        c: CONV,
        r: A,
        u: B,
        at: '2026-12-04T00:00:00.000Z',
      });
      expect(b.sent).toEqual([
        {
          type: 'conversation.read',
          conversationId: CONV,
          readerId: A,
          readAt: '2026-12-04T00:00:00.000Z',
        },
      ]);
    });

    it.each<[unknown]>([
      [null],
      ['texto'],
      [{}],
      [{ o: 'x', t: 'z' }],
      [{ o: 'x', t: 'm', c: 'no-uuid', i: '7', u: [A] }],
      [{ o: 'x', t: 'm', c: CONV, i: 'abc', u: [A] }],
      [{ o: 'x', t: 'm', c: CONV, i: '7', u: [] }],
      [{ o: 'x', t: 'm', c: CONV, i: '7', u: [A, B, C] }],
    ])(
      'un aviso con forma inesperada se ignora sin lanzar: %#',
      async (raw) => {
        const { hub, events, loads } = make({ messages: { '7': MSG } });
        hub.add(A, new FakeSocket());
        await expect(events.handleRemote(raw)).resolves.toBeUndefined();
        expect(loads).toHaveLength(0);
      },
    );

    it('si leer el mensaje falla, no lanza ni afecta a nadie', async () => {
      const hub = new RealtimeHub(5);
      const events = new ClusterEvents(
        hub,
        new FakeTransport(),
        () => Promise.reject(new Error('base caída')),
        'instancia-1',
      );
      hub.add(A, new FakeSocket());
      await expect(
        events.handleRemote({
          o: 'instancia-2',
          t: 'm',
          c: CONV,
          i: '7',
          u: [A, B],
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('ciclo de vida', () => {
    it('al iniciar arranca el canal, y lo que llega por él se procesa', async () => {
      const { hub, events, transport } = make({ messages: { '7': MSG } });
      await events.onModuleInit();
      expect(transport?.started).toBe(1);
      const b = new FakeSocket();
      hub.add(B, b);
      transport?.onPayload({
        o: 'instancia-2',
        t: 'm',
        c: CONV,
        i: '7',
        u: [A, B],
      });
      await flush();
      expect(b.sent).toHaveLength(1);
    });

    it('al recuperarse el canal, manda «resync» a TODOS los clientes conectados aquí', async () => {
      const { hub, events, transport } = make();
      await events.onModuleInit();
      const a = new FakeSocket();
      const b = new FakeSocket();
      hub.add(A, a);
      hub.add(B, b);
      transport?.onReconnect();
      expect(a.sent).toEqual([{ type: 'resync' }]);
      expect(b.sent).toEqual([{ type: 'resync' }]);
    });

    it('al apagar, detiene el canal', async () => {
      const { events, transport } = make();
      await events.onModuleDestroy();
      expect(transport?.stopped).toBe(1);
    });

    it('sin canal, iniciar y apagar no hacen nada ni fallan', async () => {
      const { events } = make({ transport: null });
      await expect(events.onModuleInit()).resolves.toBeUndefined();
      await expect(events.onModuleDestroy()).resolves.toBeUndefined();
    });

    it('cada instancia tiene su propio identificador por omisión', () => {
      const hub = new RealtimeHub(5);
      const a = new ClusterEvents(hub, null, () => Promise.resolve(null));
      const b = new ClusterEvents(hub, null, () => Promise.resolve(null));
      expect(a.instanceId).not.toBe(b.instanceId);
    });
  });

  it('DOS INSTANCIAS conectadas por un canal: el mensaje publicado en una llega al cliente de la otra', async () => {
    // Un «canal» de mentira que une dos instancias, como haría Postgres.
    const hubA = new RealtimeHub(5);
    const hubB = new RealtimeHub(5);
    const ta = new FakeTransport();
    const tb = new FakeTransport();
    const messages = { '7': MSG };
    const load = (id: string) =>
      Promise.resolve((messages as Record<string, MessageView>)[id] ?? null);
    const A1 = new ClusterEvents(hubA, ta, load, 'copia-A');
    const B1 = new ClusterEvents(hubB, tb, load, 'copia-B');
    await A1.onModuleInit();
    await B1.onModuleInit();
    const pipe = (from: FakeTransport, to: FakeTransport[]) => {
      const original = from.publish.bind(from);
      from.publish = async (p) => {
        await original(p);
        for (const t of to) t.onPayload(JSON.parse(JSON.stringify(p)));
      };
    };
    pipe(ta, [tb, ta]); // incluye el eco hacia sí misma, como LISTEN/NOTIFY
    pipe(tb, [ta, tb]);

    const student = new FakeSocket(); // conectado a la copia A
    const teacher = new FakeSocket(); // conectado a la copia B
    hubA.add(A, student);
    hubB.add(B, teacher);

    // El mensaje lo atiende la copia B (REST), pero el alumno está en la A.
    B1.messageCreated(MSG, [A, B]);
    await flush();
    expect(student.sent).toEqual([
      { type: 'message.new', conversationId: CONV, message: MSG },
    ]);
    expect(teacher.sent).toHaveLength(1); // una sola vez: el eco propio se ignora
  });
});
