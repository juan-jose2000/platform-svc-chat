import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChatService } from '../chat/chat.service.js';
import type { ChatLimits } from '../common/chat-config.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { FakeUsersClient } from '../users/users-client.js';
import { FanOutChatEvents } from './fan-out-events.js';
import { NotificationsClient } from './notifications-client.js';
import type { ChatNotification } from './notifications-client.js';
import { NotificationsPublisher } from './notifications-publisher.js';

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

class RecordingClient extends NotificationsClient {
  notified: ChatNotification[] = [];
  read: { userId: string; dedupeKey: string }[] = [];
  fail = false;
  notify(n: ChatNotification): Promise<void> {
    this.notified.push(n);
    return this.fail
      ? Promise.reject(new Error('notifications caído'))
      : Promise.resolve();
  }
  markReadByKey(userId: string, dedupeKey: string): Promise<void> {
    this.read.push({ userId, dedupeKey });
    return this.fail
      ? Promise.reject(new Error('notifications caído'))
      : Promise.resolve();
  }
}

const flush = () => new Promise((r) => setTimeout(r, 20));

/** El chat de verdad (base de datos real) conectado al publicador de notificaciones. */
describe('chat -> notificaciones (base de datos real)', () => {
  let ds: DataSource;
  let client: RecordingClient;
  let chat: ChatService;

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  beforeEach(async () => {
    await resetDb(ds);
    client = new RecordingClient();
    chat = new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      CONFIG,
      WIDE,
      true,
      new FanOutChatEvents([new NotificationsPublisher(client)]),
    );
  });
  afterAll(async () => {
    await ds.destroy();
  });

  it('el primer mensaje avisa al profesor, agrupado por la conversación nueva', async () => {
    const started = await chat.start(STUDENT, TEACHER.id, 'hola profe');
    await flush();
    expect(client.notified).toEqual([
      {
        userId: TEACHER.id,
        type: 'chat.message',
        dedupeKey: `chat:${started.conversation.id}`,
        mode: 'aggregate',
        data: { conversationId: started.conversation.id, senderId: STUDENT.id },
      },
    ]);
    expect(JSON.stringify(client.notified)).not.toContain('hola profe');
  });

  it('cada mensaje siguiente vuelve a avisar a quien lo recibe (el contador lo lleva notifications)', async () => {
    const started = await chat.start(STUDENT, TEACHER.id, 'uno');
    await chat.send(STUDENT.id, started.conversation.id, 'dos');
    await chat.send(TEACHER.id, started.conversation.id, 'respuesta');
    await flush();
    expect(client.notified.map((n) => n.userId)).toEqual([
      TEACHER.id,
      TEACHER.id,
      STUDENT.id,
    ]);
  });

  it('al abrir la conversación se marca como leída la notificación de quien leyó', async () => {
    const started = await chat.start(STUDENT, TEACHER.id, 'uno');
    await chat.markRead(TEACHER.id, started.conversation.id);
    await flush();
    expect(client.read).toEqual([
      { userId: TEACHER.id, dedupeKey: `chat:${started.conversation.id}` },
    ]);
  });

  it('si notifications está caído, el mensaje se envía igual y se guarda', async () => {
    client.fail = true;
    const started = await chat.start(STUDENT, TEACHER.id, 'sigue funcionando');
    const sent = await chat.send(
      TEACHER.id,
      started.conversation.id,
      'y esto también',
    );
    await chat.markRead(STUDENT.id, started.conversation.id);
    await flush();
    const rows: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM messages',
    );
    expect(rows[0]?.n).toBe(2);
    expect(sent.body).toBe('y esto también');
  });

  it('un mensaje rechazado (límite) NO genera notificación', async () => {
    const strict = new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      CONFIG,
      { ...WIDE, messagesPerMinute: 1 },
      true,
      new FanOutChatEvents([new NotificationsPublisher(client)]),
    );
    const started = await strict.start(STUDENT, TEACHER.id, 'uno');
    await expect(
      strict.send(STUDENT.id, started.conversation.id, 'dos'),
    ).rejects.toBeDefined();
    await flush();
    expect(client.notified).toHaveLength(1);
  });
});
