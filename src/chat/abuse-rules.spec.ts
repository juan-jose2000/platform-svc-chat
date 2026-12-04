import { HttpException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatLimits } from '../common/chat-config.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { FakeUsersClient } from '../users/users-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { ChatService } from './chat.service.js';
import { SafetyService } from './safety.service.js';

const STUDENT = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'student',
} as const;
const STUDENT_2 = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'student',
} as const;
const TEACHER = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'teacher',
} as const;
const TEACHER_2 = {
  id: '44444444-4444-4444-8444-444444444444',
  role: 'teacher',
} as const;
const TEACHER_3 = {
  id: '55555555-5555-4555-8555-555555555555',
  role: 'teacher',
} as const;

const WIDE: ChatLimits = {
  messagesPerMinute: 1000,
  dailyMessageLimit: 100_000,
  dailyNewConversations: 1000,
};

async function failure(p: Promise<unknown>): Promise<HttpException> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return e;
    throw e;
  }
  throw new Error('Se esperaba un error y no hubo ninguno');
}

async function count(ds: DataSource, table: string): Promise<number> {
  const rows: { n: number }[] = await ds.query(
    `SELECT count(*)::int AS n FROM ${table}`,
  );
  return rows[0]?.n ?? -1;
}

describe('reglas contra abuso (base de datos real)', () => {
  let ds: DataSource;
  let safety: SafetyService;
  const make = (limits?: ChatLimits) =>
    new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      { teacherCanInitiate: false, maxMessageLength: 2000 },
      limits,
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

  describe('mensajes por minuto', () => {
    it('el mensaje que pasa del tope recibe 429 con code y retryAfterSeconds', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 2 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await chat.send(STUDENT.id, conversation.id, 'dos');
      const err = await failure(chat.send(STUDENT.id, conversation.id, 'tres'));
      expect(err.getStatus()).toBe(429);
      const body = err.getResponse() as {
        code: string;
        retryAfterSeconds: number;
      };
      expect(body.code).toBe('rate_limited_per_minute');
      expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(body.retryAfterSeconds).toBeLessThanOrEqual(60);
    });

    it('el mensaje rechazado no se guarda', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 1 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await failure(chat.send(STUDENT.id, conversation.id, 'dos'));
      expect(await count(ds, 'messages')).toBe(1);
    });

    it('al pasar el minuto vuelve a permitir', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 2 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await chat.send(STUDENT.id, conversation.id, 'dos');
      await failure(chat.send(STUDENT.id, conversation.id, 'tres'));
      await ds.query(
        `UPDATE messages SET created_at = created_at - interval '2 minutes'`,
      );
      await expect(
        chat.send(STUDENT.id, conversation.id, 'tres'),
      ).resolves.toMatchObject({ body: 'tres' });
    });

    it('el límite es por remitente: lo que escribe el profesor no cuenta contra el alumno', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 1 });
      const { conversation } = await chat.start(
        STUDENT,
        TEACHER.id,
        'del alumno',
      );
      await expect(
        chat.send(TEACHER.id, conversation.id, 'del profesor'),
      ).resolves.toMatchObject({ body: 'del profesor' });
      expect(
        (
          await failure(chat.send(STUDENT.id, conversation.id, 'otro'))
        ).getStatus(),
      ).toBe(429);
    });

    it('también aplica al abrir una conversación nueva', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 1 });
      await chat.start(STUDENT, TEACHER.id, 'uno');
      const err = await failure(chat.start(STUDENT, TEACHER_2.id, 'dos'));
      expect((err.getResponse() as { code: string }).code).toBe(
        'rate_limited_per_minute',
      );
      expect(await count(ds, 'conversations')).toBe(1);
    });

    it('con peticiones simultáneas nunca pasan más del tope', async () => {
      const chat = make({ ...WIDE, messagesPerMinute: 4 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          chat.send(STUDENT.id, conversation.id, `m${i}`),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(3);
      expect(await count(ds, 'messages')).toBe(4);
    });
  });

  describe('mensajes por día', () => {
    it('pasa del tope diario: 429 con el code del día', async () => {
      const chat = make({ ...WIDE, dailyMessageLimit: 3 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await chat.send(STUDENT.id, conversation.id, 'dos');
      await chat.send(STUDENT.id, conversation.id, 'tres');
      const err = await failure(
        chat.send(STUDENT.id, conversation.id, 'cuatro'),
      );
      expect(err.getStatus()).toBe(429);
      expect((err.getResponse() as { code: string }).code).toBe(
        'daily_message_limit',
      );
    });

    it('es una ventana móvil de 24 horas: lo de hace 25 horas ya no cuenta', async () => {
      const chat = make({ ...WIDE, dailyMessageLimit: 2 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await chat.send(STUDENT.id, conversation.id, 'dos');
      await failure(chat.send(STUDENT.id, conversation.id, 'tres'));
      await ds.query(
        `UPDATE messages SET created_at = created_at - interval '25 hours'`,
      );
      await expect(
        chat.send(STUDENT.id, conversation.id, 'tres'),
      ).resolves.toMatchObject({ body: 'tres' });
    });

    it('lo que sigue dentro de las 24 horas sí cuenta', async () => {
      const chat = make({ ...WIDE, dailyMessageLimit: 2 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      await chat.send(STUDENT.id, conversation.id, 'dos');
      await ds.query(
        `UPDATE messages SET created_at = created_at - interval '23 hours'`,
      );
      expect(
        (
          await failure(chat.send(STUDENT.id, conversation.id, 'tres'))
        ).getStatus(),
      ).toBe(429);
    });
  });

  describe('conversaciones nuevas por día', () => {
    it('la que pasa del tope recibe 429', async () => {
      const chat = make({ ...WIDE, dailyNewConversations: 2 });
      await chat.start(STUDENT, TEACHER.id, 'a');
      await chat.start(STUDENT, TEACHER_2.id, 'b');
      const err = await failure(chat.start(STUDENT, TEACHER_3.id, 'c'));
      expect(err.getStatus()).toBe(429);
      expect((err.getResponse() as { code: string }).code).toBe(
        'daily_conversation_limit',
      );
    });

    it('seguir escribiendo en una conversación que ya existe no cuenta como nueva', async () => {
      const chat = make({ ...WIDE, dailyNewConversations: 1 });
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'a');
      await expect(
        chat.send(STUDENT.id, conversation.id, 'b'),
      ).resolves.toMatchObject({ body: 'b' });
      await expect(chat.start(STUDENT, TEACHER.id, 'c')).resolves.toMatchObject(
        { conversation: { id: conversation.id } },
      );
    });

    it('el tope es por persona: otro alumno abre las suyas', async () => {
      const chat = make({ ...WIDE, dailyNewConversations: 1 });
      await chat.start(STUDENT, TEACHER.id, 'a');
      await expect(
        chat.start(STUDENT_2, TEACHER.id, 'b'),
      ).resolves.toBeDefined();
    });
  });

  describe('sin límites configurados (pruebas)', () => {
    it('permite muchos mensajes seguidos', async () => {
      const chat = make();
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'uno');
      for (let i = 0; i < 20; i++)
        await chat.send(STUDENT.id, conversation.id, `m${i}`);
      expect(await count(ds, 'messages')).toBe(21);
    });
  });

  describe('bloqueos', () => {
    it('quien fue bloqueado no puede enviar: 403 messaging_not_allowed', async () => {
      const chat = make();
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(TEACHER.id, STUDENT.id);
      const err = await failure(
        chat.send(STUDENT.id, conversation.id, 'sigo aquí'),
      );
      expect(err.getStatus()).toBe(403);
      expect((err.getResponse() as { code: string }).code).toBe(
        'messaging_not_allowed',
      );
    });

    it('quien bloquea tampoco puede enviar mientras dure el bloqueo', async () => {
      const chat = make();
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(TEACHER.id, STUDENT.id);
      expect(
        (
          await failure(chat.send(TEACHER.id, conversation.id, 'respondo'))
        ).getStatus(),
      ).toBe(403);
    });

    it('un bloqueo impide abrir de nuevo una conversación con start', async () => {
      const chat = make();
      await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(STUDENT.id, TEACHER.id);
      expect(
        (
          await failure(chat.start(STUDENT, TEACHER.id, 'otra vez'))
        ).getStatus(),
      ).toBe(403);
    });

    it('el historial se conserva y se puede leer', async () => {
      const chat = make();
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(TEACHER.id, STUDENT.id);
      const page = await chat.listMessages(STUDENT.id, conversation.id, {
        limit: 10,
      });
      expect(page.items).toHaveLength(1);
    });

    it('al desbloquear se puede escribir otra vez', async () => {
      const chat = make();
      const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(TEACHER.id, STUDENT.id);
      await safety.unblock(TEACHER.id, STUDENT.id);
      await expect(
        chat.send(STUDENT.id, conversation.id, 'ya puedo'),
      ).resolves.toMatchObject({ body: 'ya puedo' });
    });

    it('bloquear a una persona no afecta las demás conversaciones', async () => {
      const chat = make();
      await chat.start(STUDENT, TEACHER.id, 'hola');
      await safety.block(STUDENT.id, TEACHER.id);
      await expect(
        chat.start(STUDENT, TEACHER_2.id, 'hola'),
      ).resolves.toBeDefined();
    });
  });
});
