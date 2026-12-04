import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { authProviders } from '@org/platform-lib-common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_CONFIG } from '../common/chat-config.js';
import {
  FakeTeachersClient,
  TeachersClient,
} from '../teachers/teachers-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { FakeUsersClient, UsersClient } from '../users/users-client.js';
import { ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';

const STUDENT = '11111111-1111-4111-8111-111111111111';
const TEACHER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '44444444-4444-4444-8444-444444444444';

describe('/conversations (guardas reales, AUTH_MODE=dev)', () => {
  let ds: DataSource;
  let app: INestApplication;
  const previousMode = process.env.AUTH_MODE;

  /** Una petición como la persona `id` con el rol `role` (sin rol ni id: sin identidad). */
  function call(
    method: 'get' | 'post',
    path: string,
    who?: { id: string; role: string },
    payload?: object,
  ) {
    let req = request(app.getHttpServer())[method](path);
    if (who) req = req.set('x-user-id', who.id).set('x-user-role', who.role);
    return payload ? req.send(payload) : req;
  }
  const student = { id: STUDENT, role: 'student' };
  const teacher = { id: TEACHER, role: 'teacher' };
  const stranger = { id: STRANGER, role: 'student' };

  async function openConversation(text = 'Hola'): Promise<string> {
    const res = await call('post', '/conversations', student, {
      recipientId: TEACHER,
      body: text,
    }).expect(201);
    return res.body.conversation.id as string;
  }

  beforeAll(async () => {
    process.env.AUTH_MODE = 'dev';
    ds = await createTestDataSource();
    const moduleRef = await Test.createTestingModule({
      controllers: [ConversationsController],
      providers: [
        ChatService,
        { provide: DataSource, useValue: ds },
        {
          provide: TeachersClient,
          useValue: new FakeTeachersClient(new Set([TEACHER])),
        },
        {
          provide: UsersClient,
          useValue: new FakeUsersClient({ [TEACHER]: 'Ana' }),
        },
        {
          provide: CHAT_CONFIG,
          useValue: { teacherCanInitiate: false, maxMessageLength: 2000 },
        },
        ...authProviders,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    await ds.destroy();
    if (previousMode === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = previousMode;
  });
  beforeEach(async () => {
    await resetDb(ds);
  });

  describe('acceso', () => {
    it('sin identidad: 401', async () => {
      await call('get', '/conversations').expect(401);
      await call('post', '/conversations', undefined, {
        recipientId: TEACHER,
        body: 'Hola',
      }).expect(401);
    });

    it.each(['service', 'moderator'])(
      '%s: 403 (el chat es de alumnos y profesores)',
      async (role) => {
        await call('get', '/conversations', { id: STUDENT, role }).expect(403);
      },
    );

    it.each(['student', 'teacher'])('%s: puede entrar', async (role) => {
      await call('get', '/conversations', { id: STUDENT, role }).expect(200);
    });
  });

  describe('POST /conversations', () => {
    it('el alumno escribe a un profesor: 201 con la conversación y el mensaje', async () => {
      const res = await call('post', '/conversations', student, {
        recipientId: TEACHER,
        body: '  Hola, ¿das clases de chino?  ',
      }).expect(201);
      expect(res.body.conversation).toMatchObject({ otherUserId: TEACHER });
      expect(res.body.message).toMatchObject({
        senderId: STUDENT,
        body: 'Hola, ¿das clases de chino?',
      });
    });

    it('un destinatario que no es profesor disponible: 404 recipient_not_available', async () => {
      const res = await call('post', '/conversations', student, {
        recipientId: STRANGER,
        body: 'Hola',
      }).expect(404);
      expect(res.body).toMatchObject({ code: 'recipient_not_available' });
    });

    it('escribirse a uno mismo: 400 cannot_message_yourself', async () => {
      const res = await call('post', '/conversations', teacher, {
        recipientId: TEACHER,
        body: 'Hola',
      }).expect(400);
      expect(res.body).toMatchObject({ code: 'cannot_message_yourself' });
    });

    it.each([
      ['sin cuerpo', {}],
      ['mensaje vacío', { recipientId: TEACHER, body: '   ' }],
      [
        'mensaje demasiado largo',
        { recipientId: TEACHER, body: 'a'.repeat(2001) },
      ],
      ['destinatario inválido', { recipientId: 'no-es-uuid', body: 'Hola' }],
      [
        'campo desconocido',
        { recipientId: TEACHER, body: 'Hola', senderId: STRANGER },
      ],
    ])(
      'cuerpo inválido (%s): 400 y no se crea nada',
      async (_name, payload) => {
        await call('post', '/conversations', student, payload).expect(400);
        expect(
          (await ds.query('SELECT count(*)::int AS n FROM conversations'))[0].n,
        ).toBe(0);
      },
    );
  });

  describe('GET /conversations', () => {
    it('lista mis conversaciones con el nombre de la otra persona y los no leídos', async () => {
      await openConversation('Hola');
      const forStudent = await call('get', '/conversations', student).expect(
        200,
      );
      expect(forStudent.body.items).toHaveLength(1);
      expect(forStudent.body.items[0]).toMatchObject({
        otherUserId: TEACHER,
        otherDisplayName: 'Ana',
        unreadCount: 0,
      });
      expect(forStudent.body.nextBefore).toBeNull();

      const forTeacher = await call('get', '/conversations', teacher).expect(
        200,
      );
      expect(forTeacher.body.items[0]).toMatchObject({
        otherUserId: STUDENT,
        unreadCount: 1,
      });
    });

    it('quien no tiene conversaciones recibe una lista vacía', async () => {
      const res = await call('get', '/conversations', stranger).expect(200);
      expect(res.body).toEqual({ items: [], nextBefore: null });
    });

    it.each(['limit=0', 'limit=51', 'limit=abc', 'before=abc', 'page=2'])(
      'consulta inválida (%s): 400',
      async (qs) => {
        await call('get', `/conversations?${qs}`, student).expect(400);
      },
    );
  });

  describe('mensajes de una conversación', () => {
    it('el profesor responde y el alumno ve los mensajes del más nuevo al más antiguo', async () => {
      const id = await openConversation('uno');
      await call('post', `/conversations/${id}/messages`, teacher, {
        body: 'dos',
      }).expect(201);
      const res = await call(
        'get',
        `/conversations/${id}/messages`,
        student,
      ).expect(200);
      expect(res.body.items.map((m: { body: string }) => m.body)).toEqual([
        'dos',
        'uno',
      ]);
      expect(res.body.nextBefore).toBeNull();
    });

    it('pagina con limit y before', async () => {
      const id = await openConversation('m1');
      await call('post', `/conversations/${id}/messages`, student, {
        body: 'm2',
      }).expect(201);
      await call('post', `/conversations/${id}/messages`, student, {
        body: 'm3',
      }).expect(201);
      const p1 = await call(
        'get',
        `/conversations/${id}/messages?limit=2`,
        student,
      ).expect(200);
      expect(p1.body.items.map((m: { body: string }) => m.body)).toEqual([
        'm3',
        'm2',
      ]);
      const p2 = await call(
        'get',
        `/conversations/${id}/messages?limit=2&before=${p1.body.nextBefore}`,
        student,
      ).expect(200);
      expect(p2.body.items.map((m: { body: string }) => m.body)).toEqual([
        'm1',
      ]);
      expect(p2.body.nextBefore).toBeNull();
    });

    it('quien no participa recibe 404 al leer, escribir o marcar como leído', async () => {
      const id = await openConversation();
      await call('get', `/conversations/${id}/messages`, stranger).expect(404);
      await call('post', `/conversations/${id}/messages`, stranger, {
        body: 'Me cuelo',
      }).expect(404);
      await call('post', `/conversations/${id}/read`, stranger).expect(404);
    });

    it('un id de conversación que no es UUID: 400', async () => {
      await call('get', '/conversations/no-es-uuid/messages', student).expect(
        400,
      );
      await call('post', '/conversations/no-es-uuid/read', student).expect(400);
    });

    it('un mensaje inválido: 400', async () => {
      const id = await openConversation();
      await call('post', `/conversations/${id}/messages`, student, {
        body: '',
      }).expect(400);
      await call('post', `/conversations/${id}/messages`, student, {
        body: 'Hola',
        senderId: STRANGER,
      }).expect(400);
    });

    it('marcar como leído: 200 con la fecha, y los no leídos bajan a cero', async () => {
      const id = await openConversation();
      const res = await call(
        'post',
        `/conversations/${id}/read`,
        teacher,
      ).expect(200);
      expect(typeof res.body.lastReadAt).toBe('string');
      const list = await call('get', '/conversations', teacher).expect(200);
      expect(list.body.items[0].unreadCount).toBe(0);
    });
  });
});
