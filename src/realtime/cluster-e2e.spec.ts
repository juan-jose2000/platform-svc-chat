import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import type { ChatLimits } from '../common/chat-config.js';
import { ChatService } from '../chat/chat.service.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { FakeUsersClient } from '../users/users-client.js';
import { ClusterEvents } from './cluster-events.js';
import { dbMessageLoader } from './message-loader.js';
import { PgEventTransport } from './pg-event-transport.js';
import { RealtimeHub } from './realtime-hub.js';
import type { HubSocket } from './realtime-hub.js';

const STUDENT = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'student',
} as const;
const TEACHER = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'teacher',
} as const;
const WIDE: ChatLimits = {
  messagesPerMinute: 1000,
  dailyMessageLimit: 100_000,
  dailyNewConversations: 1000,
};
const CONFIG = { teacherCanInitiate: false, maxMessageLength: 2000 };

class FakeSocket implements HubSocket {
  alive = true;
  sent: { type: string; [k: string]: unknown }[] = [];
  send(data: string): void {
    this.sent.push(JSON.parse(data) as { type: string });
  }
  ping(): void {}
  close(): void {}
  terminate(): void {}
}

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms)
      throw new Error('Tiempo agotado esperando la condición');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Dos «copias» de chat en el mismo proceso, cada una con su hub, su ClusterEvents y su LISTEN, sobre la MISMA base de datos. */
describe('varias copias de chat (Postgres real)', () => {
  let ds: DataSource;
  const stopFns: (() => Promise<void>)[] = [];

  function instance(label: string, opts: { retryBaseMs?: number } = {}) {
    const hub = new RealtimeHub(5);
    const appName = `test-${label}-${randomUUID()}`;
    const events = new ClusterEvents(
      hub,
      new PgEventTransport(ds, {
        applicationName: appName,
        retryBaseMs: 50,
        retryMaxMs: 200,
        ...opts,
      }),
      dbMessageLoader(ds),
      label,
    );
    const chat = new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      CONFIG,
      WIDE,
      true,
      events,
    );
    stopFns.push(() => events.onModuleDestroy());
    return { hub, events, chat, appName };
  }

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  beforeEach(async () => {
    await resetDb(ds);
  });
  afterEach(async () => {
    await Promise.all(stopFns.splice(0).map((f) => f()));
  });
  afterAll(async () => {
    await ds.destroy();
  });

  it('el mensaje atendido por la copia A le llega EN VIVO al profesor conectado a la copia B', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const teacherOnB = new FakeSocket();
    const studentTabOnB = new FakeSocket();
    B.hub.add(TEACHER.id, teacherOnB);
    B.hub.add(STUDENT.id, studentTabOnB);

    const started = await A.chat.start(
      STUDENT,
      TEACHER.id,
      'hola desde otra copia',
    );

    await until(
      () => teacherOnB.sent.length === 1 && studentTabOnB.sent.length === 1,
    );
    expect(teacherOnB.sent[0]).toEqual({
      type: 'message.new',
      conversationId: started.conversation.id,
      message: started.message,
    });
    expect(studentTabOnB.sent[0]?.type).toBe('message.new');
  });

  it('quien está conectado a la misma copia que atendió el mensaje lo recibe UNA sola vez (sin eco)', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const teacherOnA = new FakeSocket();
    A.hub.add(TEACHER.id, teacherOnA);

    await A.chat.start(STUDENT, TEACHER.id, 'uno');
    await new Promise((r) => setTimeout(r, 400)); // da tiempo a que el eco de NOTIFY vuelva a la copia A
    expect(teacherOnA.sent).toHaveLength(1);
  });

  it('en el otro sentido: la respuesta atendida por B llega a quien está en A', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const started = await A.chat.start(STUDENT, TEACHER.id, 'hola');
    const studentOnA = new FakeSocket();
    A.hub.add(STUDENT.id, studentOnA);

    const reply = await B.chat.send(
      TEACHER.id,
      started.conversation.id,
      'respuesta',
    );
    await until(() => studentOnA.sent.length === 1);
    expect(studentOnA.sent[0]).toEqual({
      type: 'message.new',
      conversationId: started.conversation.id,
      message: reply,
    });
  });

  it('«leído» también cruza entre copias', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const started = await A.chat.start(STUDENT, TEACHER.id, 'hola');
    const studentOnB = new FakeSocket();
    B.hub.add(STUDENT.id, studentOnB);

    await A.chat.markRead(TEACHER.id, started.conversation.id);
    await until(() =>
      studentOnB.sent.some((e) => e.type === 'conversation.read'),
    );
    const ev = studentOnB.sent.find((e) => e.type === 'conversation.read');
    expect(ev).toMatchObject({
      conversationId: started.conversation.id,
      readerId: TEACHER.id,
    });
  });

  it('personas de otras conversaciones, conectadas a otra copia, no reciben nada', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const stranger = new FakeSocket();
    B.hub.add('99999999-9999-4999-8999-999999999999', stranger);

    await A.chat.start(STUDENT, TEACHER.id, 'privado');
    await new Promise((r) => setTimeout(r, 400));
    expect(stranger.sent).toHaveLength(0);
  });

  it('si el canal de una copia se cae, sus clientes reciben «resync» al volver y luego siguen recibiendo', async () => {
    const A = instance('copia-A');
    const B = instance('copia-B');
    await A.events.onModuleInit();
    await B.events.onModuleInit();
    const teacherOnB = new FakeSocket();
    B.hub.add(TEACHER.id, teacherOnB);

    await ds.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1',
      [B.appName],
    );
    await until(() => teacherOnB.sent.some((e) => e.type === 'resync'));

    teacherOnB.sent.length = 0;
    await A.chat.start(STUDENT, TEACHER.id, 'ya volvió el canal');
    await until(() => teacherOnB.sent.some((e) => e.type === 'message.new'));
  });

  it('con el canal caído, el mensaje igual se guarda y la copia que lo atendió entrega a lo suyo', async () => {
    const A = instance('copia-A');
    await A.events.onModuleInit();
    const teacherOnA = new FakeSocket();
    A.hub.add(TEACHER.id, teacherOnA);
    await ds.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1',
      [A.appName],
    );

    const started = await A.chat.start(
      STUDENT,
      TEACHER.id,
      'sigue funcionando',
    );
    expect(started.message.body).toBe('sigue funcionando');
    await until(() => teacherOnA.sent.some((e) => e.type === 'message.new'));
  });
});
