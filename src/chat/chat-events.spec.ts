import type { DataSource } from 'typeorm';
import { HttpException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatEvents } from '../realtime/chat-events.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { FakeUsersClient } from '../users/users-client.js';
import type { ChatLimits } from '../common/chat-config.js';
import { ChatService } from './chat.service.js';
import type { MessageView } from './chat.service.js';
import { SafetyService } from './safety.service.js';

const STUDENT = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'student',
} as const;
const TEACHER = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'teacher',
} as const;

interface Recorded {
  messages: { message: MessageView; members: string[] }[];
  reads: {
    conversationId: string;
    readerId: string;
    otherId: string;
    readAt: string;
  }[];
}

function recorder(): { events: ChatEvents; rec: Recorded } {
  const rec: Recorded = { messages: [], reads: [] };
  return {
    rec,
    events: {
      messageCreated: (message, members) =>
        rec.messages.push({ message, members }),
      conversationRead: (conversationId, readerId, otherId, readAt) =>
        rec.reads.push({ conversationId, readerId, otherId, readAt }),
    },
  };
}

const WIDE: ChatLimits = {
  messagesPerMinute: 1000,
  dailyMessageLimit: 100_000,
  dailyNewConversations: 1000,
};
const CONFIG = { teacherCanInitiate: false, maxMessageLength: 2000 };

describe('el chat avisa al tiempo real (base de datos real)', () => {
  let ds: DataSource;
  let safety: SafetyService;
  const make = (events?: ChatEvents, limits: ChatLimits = WIDE) =>
    new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      CONFIG,
      limits,
      true,
      events,
    );

  beforeAll(async () => {
    ds = await createTestDataSource();
    safety = new SafetyService(ds);
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
  });

  it('abrir una conversación avisa a las dos personas, con el mensaje guardado', async () => {
    const { events, rec } = recorder();
    const r = await make(events).start(STUDENT, TEACHER.id, 'hola');
    expect(rec.messages).toHaveLength(1);
    expect(rec.messages[0]?.message).toEqual(r.message);
    expect(rec.messages[0]?.members.sort()).toEqual(
      [STUDENT.id, TEACHER.id].sort(),
    );
  });

  it('enviar avisa a las dos personas', async () => {
    const { events, rec } = recorder();
    const chat = make(events);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    rec.messages.length = 0;
    const sent = await chat.send(
      TEACHER.id,
      first.conversation.id,
      'respuesta',
    );
    expect(rec.messages).toHaveLength(1);
    expect(rec.messages[0]?.message.id).toBe(sent.id);
    expect(rec.messages[0]?.members.sort()).toEqual(
      [STUDENT.id, TEACHER.id].sort(),
    );
  });

  it('marcar como leído avisa SOLO a la otra persona', async () => {
    const { events, rec } = recorder();
    const chat = make(events);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    const r = await chat.markRead(TEACHER.id, first.conversation.id);
    expect(rec.reads).toEqual([
      {
        conversationId: first.conversation.id,
        readerId: TEACHER.id,
        otherId: STUDENT.id,
        readAt: r.lastReadAt,
      },
    ]);
  });

  it('si el envío se rechaza (bloqueo), no se avisa de nada', async () => {
    const { events, rec } = recorder();
    const chat = make(events);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    await safety.block(TEACHER.id, STUDENT.id);
    rec.messages.length = 0;
    await expect(
      chat.send(STUDENT.id, first.conversation.id, 'otra vez'),
    ).rejects.toBeInstanceOf(HttpException);
    expect(rec.messages).toHaveLength(0);
  });

  it('si se pasa de un límite (429), no se avisa de nada', async () => {
    const { events, rec } = recorder();
    const chat = make(events, { ...WIDE, messagesPerMinute: 1 });
    const first = await chat.start(STUDENT, TEACHER.id, 'uno');
    rec.messages.length = 0;
    await expect(
      chat.send(STUDENT.id, first.conversation.id, 'dos'),
    ).rejects.toBeInstanceOf(HttpException);
    expect(rec.messages).toHaveLength(0);
  });

  it('marcar leído en una conversación ajena: 404 y sin aviso', async () => {
    const { events, rec } = recorder();
    const chat = make(events);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.markRead(
        '99999999-9999-4999-8999-999999999999',
        first.conversation.id,
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(rec.reads).toHaveLength(0);
  });

  it('si el aviso falla, la petición se cumple igual y el mensaje queda guardado', async () => {
    const broken: ChatEvents = {
      messageCreated: () => {
        throw new Error('el tiempo real se cayó');
      },
      conversationRead: () => {
        throw new Error('el tiempo real se cayó');
      },
    };
    const chat = make(broken);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.send(TEACHER.id, first.conversation.id, 'sigue'),
    ).resolves.toMatchObject({ body: 'sigue' });
    await expect(
      chat.markRead(STUDENT.id, first.conversation.id),
    ).resolves.toHaveProperty('lastReadAt');
    const n: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM messages',
    );
    expect(n[0]?.n).toBe(2);
  });

  it('sin tiempo real configurado (pruebas, REST puro) todo funciona como antes', async () => {
    const chat = make(undefined);
    const first = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.send(TEACHER.id, first.conversation.id, 'ok'),
    ).resolves.toBeDefined();
    await expect(
      chat.markRead(STUDENT.id, first.conversation.id),
    ).resolves.toBeDefined();
  });
});
