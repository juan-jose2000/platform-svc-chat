import {
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { FakeUsersClient, UsersClient } from '../users/users-client.js';
import type { AgeStatus } from '../users/users-client.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { ChatService } from './chat.service.js';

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

class DownUsers extends UsersClient {
  async getDisplayNames(): Promise<Record<string, string | null>> {
    return {};
  }
  async getAgeStatus(): Promise<AgeStatus> {
    throw new ServiceUnavailableException();
  }
}

async function count(ds: DataSource, table: string): Promise<number> {
  const rows: { n: number }[] = await ds.query(
    `SELECT count(*)::int AS n FROM ${table}`,
  );
  return rows[0]?.n ?? -1;
}

describe('interruptor de menores (base de datos real)', () => {
  let ds: DataSource;
  const make = (users: UsersClient, minorsEnabled?: boolean) =>
    new ChatService(
      ds,
      new FakeTeachersClient(),
      users,
      { teacherCanInitiate: false, maxMessageLength: 2000 },
      undefined,
      minorsEnabled,
    );

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
  });

  it('con el chat abierto (por omisión) un menor chatea sin consultar edades', async () => {
    const chat = make(new FakeUsersClient({}, { [STUDENT.id]: 'minor' }));
    const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.send(STUDENT.id, conversation.id, 'otra'),
    ).resolves.toMatchObject({ body: 'otra' });
  });

  it('con el chat abierto y users caído, todo sigue funcionando', async () => {
    const chat = make(new DownUsers(), true);
    const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.send(STUDENT.id, conversation.id, 'otra'),
    ).resolves.toBeDefined();
  });

  it('con el chat cerrado, dos adultos chatean', async () => {
    const chat = make(
      new FakeUsersClient({}, { [STUDENT.id]: 'adult', [TEACHER.id]: 'adult' }),
      false,
    );
    const { conversation } = await chat.start(STUDENT, TEACHER.id, 'hola');
    await expect(
      chat.send(TEACHER.id, conversation.id, 'respondo'),
    ).resolves.toMatchObject({ body: 'respondo' });
  });

  it('con el chat cerrado, un alumno menor no puede abrir una conversación: 403 y no se crea nada', async () => {
    const chat = make(
      new FakeUsersClient({}, { [STUDENT.id]: 'minor', [TEACHER.id]: 'adult' }),
      false,
    );
    await expect(
      chat.start(STUDENT, TEACHER.id, 'hola'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await count(ds, 'conversations')).toBe(0);
    expect(await count(ds, 'messages')).toBe(0);
  });

  it('con el chat cerrado, una edad desconocida tampoco puede abrir', async () => {
    const chat = make(
      new FakeUsersClient({}, { [STUDENT.id]: 'unknown' }),
      false,
    );
    await expect(
      chat.start(STUDENT, TEACHER.id, 'hola'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('al apagar el chat para menores, las conversaciones que ya existían dejan de aceptar mensajes, pero se pueden leer', async () => {
    const open = make(new FakeUsersClient({}, { [STUDENT.id]: 'minor' }));
    const { conversation } = await open.start(
      STUDENT,
      TEACHER.id,
      'hola, soy menor',
    );

    const closed = make(
      new FakeUsersClient({}, { [STUDENT.id]: 'minor' }),
      false,
    );
    await expect(
      closed.send(STUDENT.id, conversation.id, 'otra'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      closed.send(TEACHER.id, conversation.id, 'respondo'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await count(ds, 'messages')).toBe(1);

    const page = await closed.listMessages(TEACHER.id, conversation.id, {
      limit: 10,
    });
    expect(page.items).toHaveLength(1);
    const list = await closed.listConversations(STUDENT.id, { limit: 10 });
    expect(list.items).toHaveLength(1);
    await expect(
      closed.markRead(TEACHER.id, conversation.id),
    ).resolves.toBeDefined();
  });

  it('con el chat cerrado y users caído, enviar y abrir dan 503 (falla cerrado) y leer sigue funcionando', async () => {
    const open = make(new FakeUsersClient());
    const { conversation } = await open.start(STUDENT, TEACHER.id, 'hola');

    const down = make(new DownUsers(), false);
    await expect(
      down.send(STUDENT.id, conversation.id, 'otra'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      down.start(STUDENT_2, TEACHER.id, 'hola'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(await count(ds, 'messages')).toBe(1);
    expect(
      (await down.listMessages(STUDENT.id, conversation.id, { limit: 10 }))
        .items,
    ).toHaveLength(1);
  });

  it('con el chat cerrado, quien no participa recibe 404 sin que se consulte a users', async () => {
    const open = make(new FakeUsersClient());
    const { conversation } = await open.start(STUDENT, TEACHER.id, 'hola');
    const down = make(new DownUsers(), false);
    await expect(
      down.send(STUDENT_2.id, conversation.id, 'intruso'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
