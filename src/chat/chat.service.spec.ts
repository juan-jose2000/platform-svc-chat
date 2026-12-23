import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatConfig } from '../common/chat-config.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import type { TeachersClient } from '../teachers/teachers-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { FakeUsersClient } from '../users/users-client.js';
import type { UsersClient } from '../users/users-client.js';
import { ChatService, pairKey } from './chat.service.js';

const STUDENT = '11111111-1111-4111-8111-111111111111';
const TEACHER = '22222222-2222-4222-8222-222222222222';
const TEACHER_2 = '33333333-3333-4333-8333-333333333333';
const STRANGER = '44444444-4444-4444-8444-444444444444';

const asStudent = (id = STUDENT): CurrentUserData => ({ id, role: 'student' });
const asTeacher = (id = TEACHER): CurrentUserData => ({ id, role: 'teacher' });

const NAMES = { [TEACHER]: 'Ana', [TEACHER_2]: 'Wei', [STUDENT]: 'Luis' };

let ds: DataSource;

function makeService(
  opts: {
    teachers?: TeachersClient;
    users?: UsersClient;
    config?: Partial<ChatConfig>;
  } = {},
): ChatService {
  return new ChatService(
    ds,
    opts.teachers ?? new FakeTeachersClient(new Set([TEACHER, TEACHER_2])),
    opts.users ?? new FakeUsersClient(NAMES),
    { teacherCanInitiate: false, maxMessageLength: 2000, ...opts.config },
  );
}

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('Se esperaba un error y no hubo ninguno');
}

/** El cuerpo de error (code, message) de una excepción HTTP de Nest. */
const body = (e: unknown): unknown =>
  (e as { getResponse(): unknown }).getResponse();

const count = async (table: string): Promise<number> =>
  (await ds.query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

describe('ChatService (base de datos real)', () => {
  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
  });

  describe('start', () => {
    it('el alumno escribe a un profesor disponible: crea la conversación, sus dos participantes y el mensaje', async () => {
      const res = await makeService().start(
        asStudent(),
        TEACHER,
        'Hola, ¿das clases de chino?',
      );

      expect(res.conversation.otherUserId).toBe(TEACHER);
      expect(res.message).toMatchObject({
        conversationId: res.conversation.id,
        senderId: STUDENT,
        body: 'Hola, ¿das clases de chino?',
      });
      expect(await count('conversations')).toBe(1);
      expect(await count('messages')).toBe(1);

      const conv = (
        await ds.query('SELECT kind, pair_key, created_by FROM conversations')
      )[0];
      expect(conv).toMatchObject({
        kind: 'student_teacher',
        pair_key: pairKey(STUDENT, TEACHER),
        created_by: STUDENT,
      });

      const members = await ds.query(
        'SELECT user_id, role FROM conversation_members ORDER BY role',
      );
      expect(members).toEqual([
        { user_id: STUDENT, role: 'student' },
        { user_id: TEACHER, role: 'teacher' },
      ]);
    });

    it('escribir otra vez a la misma persona reutiliza la conversación', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'Hola');
      const second = await svc.start(asStudent(), TEACHER, '¿Sigues ahí?');
      expect(second.conversation.id).toBe(first.conversation.id);
      expect(await count('conversations')).toBe(1);
      expect(await count('messages')).toBe(2);
    });

    it('el id del destinatario en mayúsculas es la misma pareja', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'Hola');
      const second = await svc.start(
        asStudent(),
        TEACHER.toUpperCase(),
        'Otra vez',
      );
      expect(second.conversation.id).toBe(first.conversation.id);
    });

    it('si la conversación ya existe, el profesor también puede escribir con start (sin abrir otra)', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'Hola');
      const reply = await svc.start(asTeacher(), STUDENT, 'Hola, claro que sí');
      expect(reply.conversation.id).toBe(first.conversation.id);
      expect(reply.message.senderId).toBe(TEACHER);
      expect(await count('conversations')).toBe(1);
    });

    it('un destinatario que no es un profesor disponible: 404 recipient_not_available y no se crea nada', async () => {
      const e = await failure(
        makeService().start(asStudent(), STRANGER, 'Hola'),
      );
      expect(e).toBeInstanceOf(NotFoundException);
      expect(body(e)).toMatchObject({ code: 'recipient_not_available' });
      expect(await count('conversations')).toBe(0);
      expect(await count('messages')).toBe(0);
    });

    it('no se puede escribir a uno mismo: 400 cannot_message_yourself', async () => {
      const e = await failure(
        makeService().start(asTeacher(), TEACHER, 'Hola yo'),
      );
      expect(e).toBeInstanceOf(BadRequestException);
      expect(body(e)).toMatchObject({ code: 'cannot_message_yourself' });
      expect(await count('conversations')).toBe(0);
    });

    it('un profesor no abre conversaciones con alumnos por omisión', async () => {
      const e = await failure(
        makeService().start(asTeacher(), STUDENT, 'Hola'),
      );
      expect(e).toBeInstanceOf(NotFoundException);
      expect(body(e)).toMatchObject({ code: 'recipient_not_available' });
      expect(await count('conversations')).toBe(0);
    });

    it('con CHAT_TEACHER_CAN_INITIATE=true el profesor sí abre la conversación, con los roles al revés', async () => {
      const res = await makeService({
        config: { teacherCanInitiate: true },
      }).start(asTeacher(), STUDENT, 'Vi que te interesó mi clase');
      expect(res.conversation.otherUserId).toBe(STUDENT);
      const members = await ds.query(
        'SELECT user_id, role FROM conversation_members ORDER BY role',
      );
      expect(members).toEqual([
        { user_id: STUDENT, role: 'student' },
        { user_id: TEACHER, role: 'teacher' },
      ]);
      expect(
        (await ds.query('SELECT created_by FROM conversations'))[0].created_by,
      ).toBe(TEACHER);
    });

    it('un alumno no abre conversaciones con otro alumno aunque el interruptor del profesor esté activo', async () => {
      const e = await failure(
        makeService({ config: { teacherCanInitiate: true } }).start(
          asStudent(),
          STRANGER,
          'Hola',
        ),
      );
      expect(body(e)).toMatchObject({ code: 'recipient_not_available' });
    });

    it('si teachers no responde: 503 y no se crea nada', async () => {
      const down: TeachersClient = {
        isAvailable: () =>
          Promise.reject(new ServiceUnavailableException('caído')),
        getDisplayNames: () => Promise.resolve({}),
      };
      const e = await failure(
        makeService({ teachers: down }).start(asStudent(), TEACHER, 'Hola'),
      );
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect(await count('conversations')).toBe(0);
    });

    it('si la conversación ya existe no se consulta a teachers', async () => {
      await makeService().start(asStudent(), TEACHER, 'Hola');
      const down: TeachersClient = {
        isAvailable: () =>
          Promise.reject(new ServiceUnavailableException('caído')),
        getDisplayNames: () => Promise.resolve({}),
      };
      await expect(
        makeService({ teachers: down }).start(asStudent(), TEACHER, 'Otra'),
      ).resolves.toMatchObject({
        message: { body: 'Otra' },
      });
    });

    it('peticiones simultáneas de la misma pareja: una sola conversación y todos los mensajes', async () => {
      const svc = makeService();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_v, i) =>
          svc.start(asStudent(), TEACHER, `Mensaje ${i}`),
        ),
      );
      expect(new Set(results.map((r) => r.conversation.id)).size).toBe(1);
      expect(await count('conversations')).toBe(1);
      expect(await count('conversation_members')).toBe(2);
      expect(await count('messages')).toBe(8);
    });
  });

  describe('send', () => {
    it('quien participa puede enviar; quien no, recibe 404 y no se guarda nada', async () => {
      const svc = makeService();
      const { conversation } = await svc.start(asStudent(), TEACHER, 'Hola');

      const ok = await svc.send(TEACHER, conversation.id, 'Hola, dime');
      expect(ok).toMatchObject({
        senderId: TEACHER,
        body: 'Hola, dime',
        conversationId: conversation.id,
      });

      const e = await failure(svc.send(STRANGER, conversation.id, 'Me cuelo'));
      expect(e).toBeInstanceOf(NotFoundException);
      expect(body(e)).toMatchObject({ code: 'conversation_not_found' });
      expect(await count('messages')).toBe(2);
    });

    it('una conversación que no existe: 404', async () => {
      const e = await failure(
        makeService().send(
          STUDENT,
          '99999999-9999-4999-8999-999999999999',
          'Hola',
        ),
      );
      expect(body(e)).toMatchObject({ code: 'conversation_not_found' });
    });

    it('la base de datos rechaza un mensaje en blanco o con NUL aunque el servicio lo dejara pasar', async () => {
      const svc = makeService();
      const { conversation } = await svc.start(asStudent(), TEACHER, 'Hola');
      await failure(svc.send(STUDENT, conversation.id, '   '));
      await failure(svc.send(STUDENT, conversation.id, 'a\u0000b'));
      expect(await count('messages')).toBe(1);
    });
  });

  describe('listMessages', () => {
    it('devuelve los mensajes del más nuevo al más antiguo', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'uno');
      await svc.send(TEACHER, first.conversation.id, 'dos');
      await svc.send(STUDENT, first.conversation.id, 'tres');

      const page = await svc.listMessages(STUDENT, first.conversation.id, {
        limit: 50,
      });
      expect(page.items.map((m) => m.body)).toEqual(['tres', 'dos', 'uno']);
      expect(page.nextBefore).toBeNull();
      expect(page.items[0]).toMatchObject({
        senderId: STUDENT,
        conversationId: first.conversation.id,
      });
      expect(Number.isNaN(Date.parse(page.items[0]?.createdAt ?? ''))).toBe(
        false,
      );
    });

    it('pagina con el cursor «before»', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'm1');
      const ids = [first.message.id];
      for (const text of ['m2', 'm3', 'm4', 'm5'])
        ids.push((await svc.send(STUDENT, first.conversation.id, text)).id);

      const p1 = await svc.listMessages(STUDENT, first.conversation.id, {
        limit: 2,
      });
      expect(p1.items.map((m) => m.body)).toEqual(['m5', 'm4']);
      expect(p1.nextBefore).toBe(ids[3]);

      const p2 = await svc.listMessages(STUDENT, first.conversation.id, {
        limit: 2,
        before: p1.nextBefore ?? '',
      });
      expect(p2.items.map((m) => m.body)).toEqual(['m3', 'm2']);
      expect(p2.nextBefore).toBe(ids[1]);

      const p3 = await svc.listMessages(STUDENT, first.conversation.id, {
        limit: 2,
        before: p2.nextBefore ?? '',
      });
      expect(p3.items.map((m) => m.body)).toEqual(['m1']);
      expect(p3.nextBefore).toBeNull();
    });

    it('una página exacta no anuncia una página siguiente vacía', async () => {
      const svc = makeService();
      const first = await svc.start(asStudent(), TEACHER, 'm1');
      await svc.send(STUDENT, first.conversation.id, 'm2');
      const page = await svc.listMessages(STUDENT, first.conversation.id, {
        limit: 2,
      });
      expect(page.items).toHaveLength(2);
      expect(page.nextBefore).toBeNull();
    });

    it('quien no participa: 404', async () => {
      const svc = makeService();
      const { conversation } = await svc.start(asStudent(), TEACHER, 'Hola');
      const e = await failure(
        svc.listMessages(STRANGER, conversation.id, { limit: 50 }),
      );
      expect(body(e)).toMatchObject({ code: 'conversation_not_found' });
    });
  });

  describe('listConversations y markRead', () => {
    it('la conversación con el mensaje más reciente va primero, con el último mensaje y los nombres', async () => {
      const svc = makeService();
      await svc.start(asStudent(), TEACHER, 'a Ana 1');
      const second = await svc.start(asStudent(), TEACHER_2, 'a Wei 1');
      await svc.start(asStudent(), TEACHER, 'a Ana 2');

      const page = await svc.listConversations(STUDENT, { limit: 20 });
      expect(page.items.map((c) => c.otherUserId)).toEqual([
        TEACHER,
        TEACHER_2,
      ]);
      expect(page.items.map((c) => c.otherDisplayName)).toEqual(['Ana', 'Wei']);
      expect(page.items[0]?.lastMessage).toMatchObject({
        senderId: STUDENT,
        body: 'a Ana 2',
      });
      expect(page.items[1]?.id).toBe(second.conversation.id);
      expect(page.nextBefore).toBeNull();

      // Cada persona solo ve sus propias conversaciones.
      expect(
        (await svc.listConversations(TEACHER, { limit: 20 })).items.map(
          (c) => c.otherUserId,
        ),
      ).toEqual([STUDENT]);
      expect(
        (await svc.listConversations(STRANGER, { limit: 20 })).items,
      ).toEqual([]);
    });

    it('cuenta los no leídos de quien recibe, no de quien envía; markRead los pone a cero', async () => {
      const svc = makeService();
      const { conversation } = await svc.start(asStudent(), TEACHER, 'uno');
      await svc.send(STUDENT, conversation.id, 'dos');

      const sender = (await svc.listConversations(STUDENT, { limit: 20 }))
        .items[0];
      const receiver = (await svc.listConversations(TEACHER, { limit: 20 }))
        .items[0];
      expect(sender?.unreadCount).toBe(0); // enviar da por leída la conversación
      expect(receiver?.unreadCount).toBe(2);

      const read = await svc.markRead(TEACHER, conversation.id);
      expect(Number.isNaN(Date.parse(read.lastReadAt))).toBe(false);
      expect(
        (await svc.listConversations(TEACHER, { limit: 20 })).items[0]
          ?.unreadCount,
      ).toBe(0);

      await svc.send(STUDENT, conversation.id, 'tres');
      expect(
        (await svc.listConversations(TEACHER, { limit: 20 })).items[0]
          ?.unreadCount,
      ).toBe(1);
      expect(
        (await svc.listConversations(STUDENT, { limit: 20 })).items[0]
          ?.unreadCount,
      ).toBe(0);
    });

    it('markRead de quien no participa: 404', async () => {
      const svc = makeService();
      const { conversation } = await svc.start(asStudent(), TEACHER, 'Hola');
      const e = await failure(svc.markRead(STRANGER, conversation.id));
      expect(body(e)).toMatchObject({ code: 'conversation_not_found' });
    });

    it('la vista previa se recorta a 200 caracteres', async () => {
      const svc = makeService();
      await svc.start(asStudent(), TEACHER, 'x'.repeat(500));
      const item = (await svc.listConversations(STUDENT, { limit: 20 }))
        .items[0];
      expect(item?.lastMessage.body).toHaveLength(200);
      // El mensaje completo sigue disponible en la lista de mensajes.
      const full = await svc.listMessages(STUDENT, item?.id ?? '', {
        limit: 1,
      });
      expect(full.items[0]?.body).toHaveLength(500);
    });

    it('pagina las conversaciones con el cursor «before»', async () => {
      const svc = makeService();
      await svc.start(asStudent(), TEACHER, 'a Ana');
      await svc.start(asStudent(), TEACHER_2, 'a Wei');

      const p1 = await svc.listConversations(STUDENT, { limit: 1 });
      expect(p1.items.map((c) => c.otherUserId)).toEqual([TEACHER_2]);
      expect(p1.nextBefore).not.toBeNull();

      const p2 = await svc.listConversations(STUDENT, {
        limit: 1,
        before: p1.nextBefore ?? '',
      });
      expect(p2.items.map((c) => c.otherUserId)).toEqual([TEACHER]);
      expect(p2.nextBefore).toBeNull();
    });

    it('si users no responde, la lista sale igual pero sin nombres', async () => {
      const down: UsersClient = {
        getDisplayNames: () =>
          Promise.reject(new ServiceUnavailableException('caído')),
        getAgeStatus: () => Promise.resolve('adult'),
      };
      const svc = makeService({ users: down });
      await svc.start(asStudent(), TEACHER, 'Hola');
      const page = await svc.listConversations(STUDENT, { limit: 20 });
      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.otherDisplayName).toBeNull();
    });

    it('un error de users que no es «no disponible» sí se propaga', async () => {
      const broken: UsersClient = {
        getDisplayNames: () => Promise.reject(new Error('bug')),
        getAgeStatus: () => Promise.resolve('adult'),
      };
      const svc = makeService({ users: broken });
      await svc.start(asStudent(), TEACHER, 'Hola');
      const e = await failure(svc.listConversations(STUDENT, { limit: 20 }));
      expect((e as Error).message).toBe('bug');
    });

    describe('nombre público del profesor (teachers)', () => {
      const PUBLIC = { [TEACHER]: 'Laura Pérez' };
      const teachersWith = (names = PUBLIC) =>
        new FakeTeachersClient(new Set([TEACHER, TEACHER_2]), names);

      it('el alumno ve al profesor con su nombre de teachers; sin nombre público, cae a users', async () => {
        const svc = makeService({ teachers: teachersWith() });
        await svc.start(asStudent(), TEACHER, 'a Ana');
        await svc.start(asStudent(), TEACHER_2, 'a Wei');
        const page = await svc.listConversations(STUDENT, { limit: 20 });
        expect(
          page.items.map((c) => [c.otherUserId, c.otherDisplayName]),
        ).toEqual([
          [TEACHER_2, 'Wei'],
          [TEACHER, 'Laura Pérez'],
        ]);
      });

      it('el profesor ve al alumno con su nombre de users: a teachers no se le pregunta por alumnos', async () => {
        const asked: string[][] = [];
        const spy: TeachersClient = {
          isAvailable: () => Promise.resolve(true),
          getDisplayNames: (ids) => {
            asked.push(ids);
            return Promise.resolve({ [STUDENT]: 'Nombre que no debe salir' });
          },
        };
        await makeService().start(asStudent(), TEACHER, 'Hola');
        const page = await makeService({ teachers: spy }).listConversations(
          TEACHER,
          { limit: 20 },
        );
        expect(page.items[0]?.otherDisplayName).toBe('Luis');
        expect(asked).toEqual([]);
      });

      it.each([
        ['no disponible', new ServiceUnavailableException('caído')],
        ['cualquier otro error', new Error('bug')],
      ])(
        'si teachers falla (%s), nunca lanza: el profesor sale con el nombre de users',
        async (_caso, error) => {
          const failing: TeachersClient = {
            isAvailable: () => Promise.resolve(true),
            getDisplayNames: () => Promise.reject(error),
          };
          await makeService().start(asStudent(), TEACHER, 'Hola');
          const page = await makeService({
            teachers: failing,
          }).listConversations(STUDENT, { limit: 20 });
          expect(page.items[0]?.otherDisplayName).toBe('Ana');
        },
      );

      it('teachers y users caídos: la lista sale igual, sin nombres', async () => {
        const failing: TeachersClient = {
          isAvailable: () => Promise.resolve(true),
          getDisplayNames: () =>
            Promise.reject(new ServiceUnavailableException('caído')),
        };
        const usersDown: UsersClient = {
          getDisplayNames: () =>
            Promise.reject(new ServiceUnavailableException('caído')),
          getAgeStatus: () => Promise.resolve('adult'),
        };
        await makeService().start(asStudent(), TEACHER, 'Hola');
        const page = await makeService({
          teachers: failing,
          users: usersDown,
        }).listConversations(STUDENT, { limit: 20 });
        expect(page.items[0]?.otherDisplayName).toBeNull();
      });
    });
  });

  describe('esquema', () => {
    it('una pareja solo puede tener una conversación (pair_key único)', async () => {
      await makeService().start(asStudent(), TEACHER, 'Hola');
      const key = pairKey(STUDENT, TEACHER);
      await failure(
        ds.query(
          "INSERT INTO conversations (kind, pair_key, created_by) VALUES ('student_teacher', $1, $2)",
          [key, STUDENT],
        ),
      );
      expect(await count('conversations')).toBe(1);
    });

    it('borrar la conversación borra sus participantes y mensajes', async () => {
      await makeService().start(asStudent(), TEACHER, 'Hola');
      await ds.query('DELETE FROM conversations');
      expect(await count('conversation_members')).toBe(0);
      expect(await count('messages')).toBe(0);
    });
  });
});

describe('pairKey', () => {
  it('es la misma sin importar el orden ni las mayúsculas', () => {
    expect(pairKey(STUDENT, TEACHER)).toBe(
      pairKey(TEACHER.toUpperCase(), STUDENT),
    );
    expect(pairKey(STUDENT, TEACHER)).toBe(`${STUDENT}:${TEACHER}`);
  });
});
