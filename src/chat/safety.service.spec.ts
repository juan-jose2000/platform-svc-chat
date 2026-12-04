import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

async function count(ds: DataSource, table: string): Promise<number> {
  const rows: { n: number }[] = await ds.query(
    `SELECT count(*)::int AS n FROM ${table}`,
  );
  return rows[0]?.n ?? -1;
}

describe('SafetyService (base de datos real)', () => {
  let ds: DataSource;
  let safety: SafetyService;
  let chat: ChatService;

  beforeAll(async () => {
    ds = await createTestDataSource();
    safety = new SafetyService(ds);
    chat = new ChatService(
      ds,
      new FakeTeachersClient(),
      new FakeUsersClient(),
      { teacherCanInitiate: false, maxMessageLength: 2000 },
    );
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
  });

  describe('bloqueos', () => {
    it('no puedes bloquearte a ti mismo: 400', async () => {
      await expect(safety.block(STUDENT.id, STUDENT.id)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('bloquear dos veces deja un solo bloqueo', async () => {
      await safety.block(TEACHER.id, STUDENT.id);
      await safety.block(TEACHER.id, STUDENT.id);
      expect(await count(ds, 'chat_blocks')).toBe(1);
    });

    it('los ids se guardan en minúsculas', async () => {
      await safety.block(TEACHER.id.toUpperCase(), STUDENT.id.toUpperCase());
      const list = await safety.listBlocks(TEACHER.id);
      expect(list.items.map((i) => i.userId)).toEqual([STUDENT.id]);
    });

    it('desbloquear a quien no estaba bloqueado no falla', async () => {
      await expect(
        safety.unblock(TEACHER.id, STUDENT.id),
      ).resolves.toBeUndefined();
    });

    it('la lista muestra a quién bloqueé yo, no quién me bloqueó', async () => {
      await safety.block(TEACHER.id, STUDENT.id);
      expect((await safety.listBlocks(TEACHER.id)).items).toHaveLength(1);
      expect((await safety.listBlocks(STUDENT.id)).items).toHaveLength(0);
    });

    it('la lista trae la fecha en formato ISO', async () => {
      await safety.block(TEACHER.id, STUDENT.id);
      const [item] = (await safety.listBlocks(TEACHER.id)).items;
      expect(item && new Date(item.createdAt).toISOString()).toBe(
        item?.createdAt,
      );
    });
  });

  describe('reportes', () => {
    async function conversationWithMessages() {
      const started = await chat.start(
        STUDENT,
        TEACHER.id,
        'mensaje del alumno',
      );
      const reply = await chat.send(
        TEACHER.id,
        started.conversation.id,
        'mensaje del profesor',
      );
      return {
        conversationId: started.conversation.id,
        studentMessageId: started.message.id,
        teacherMessageId: reply.id,
      };
    }

    it('reporta un mensaje de la otra persona', async () => {
      const { conversationId, teacherMessageId } =
        await conversationWithMessages();
      await expect(
        safety.report(STUDENT.id, conversationId, {
          reason: 'harassment',
          messageId: teacherMessageId,
          details: 'me insulta',
        }),
      ).resolves.toEqual({ reported: true });
      const rows: unknown[] = await ds.query(
        'SELECT reporter_id, reported_user_id, message_id::text AS message_id, reason, details, status FROM message_reports',
      );
      expect(rows).toEqual([
        {
          reporter_id: STUDENT.id,
          reported_user_id: TEACHER.id,
          message_id: teacherMessageId,
          reason: 'harassment',
          details: 'me insulta',
          status: 'open',
        },
      ]);
    });

    it('reporta la conversación entera (sin mensaje): se reporta a la otra persona', async () => {
      const { conversationId } = await conversationWithMessages();
      await safety.report(TEACHER.id, conversationId, { reason: 'spam' });
      const rows: unknown[] = await ds.query(
        'SELECT reported_user_id, message_id FROM message_reports',
      );
      expect(rows).toEqual([
        { reported_user_id: STUDENT.id, message_id: null },
      ]);
    });

    it('repetir el mismo reporte no duplica', async () => {
      const { conversationId, teacherMessageId } =
        await conversationWithMessages();
      await safety.report(STUDENT.id, conversationId, {
        reason: 'spam',
        messageId: teacherMessageId,
      });
      await safety.report(STUDENT.id, conversationId, {
        reason: 'harassment',
        messageId: teacherMessageId,
      });
      await safety.report(STUDENT.id, conversationId, { reason: 'spam' });
      await safety.report(STUDENT.id, conversationId, { reason: 'spam' });
      expect(await count(ds, 'message_reports')).toBe(2);
    });

    it('no puedes reportar tus propios mensajes: 400', async () => {
      const { conversationId, studentMessageId } =
        await conversationWithMessages();
      await expect(
        safety.report(STUDENT.id, conversationId, {
          reason: 'spam',
          messageId: studentMessageId,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('un mensaje de otra conversación no se puede reportar aquí: 404', async () => {
      const mine = await conversationWithMessages();
      const other = await chat.start(STUDENT_2, TEACHER_2.id, 'hola');
      const reply = await chat.send(
        TEACHER_2.id,
        other.conversation.id,
        'respuesta',
      );
      await expect(
        safety.report(STUDENT.id, mine.conversationId, {
          reason: 'spam',
          messageId: reply.id,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('un mensaje que no existe: 404', async () => {
      const { conversationId } = await conversationWithMessages();
      await expect(
        safety.report(STUDENT.id, conversationId, {
          reason: 'spam',
          messageId: '999999',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('quien no participa recibe 404, igual que si no existiera', async () => {
      const { conversationId } = await conversationWithMessages();
      await expect(
        safety.report(STUDENT_2.id, conversationId, { reason: 'spam' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        safety.report(STUDENT.id, '99999999-9999-4999-8999-999999999999', {
          reason: 'spam',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('cada persona puede reportar los mensajes de la otra', async () => {
      const { conversationId, studentMessageId, teacherMessageId } =
        await conversationWithMessages();
      await safety.report(STUDENT.id, conversationId, {
        reason: 'spam',
        messageId: teacherMessageId,
      });
      await safety.report(TEACHER.id, conversationId, {
        reason: 'spam',
        messageId: studentMessageId,
      });
      expect(await count(ds, 'message_reports')).toBe(2);
    });
  });
});
