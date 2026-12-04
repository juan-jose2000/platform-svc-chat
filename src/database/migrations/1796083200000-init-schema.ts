import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Esquema inicial del chat: conversaciones, participantes y mensajes.
 * Las migraciones ya aplicadas NO se editan: los cambios van en una migración nueva.
 *
 * - `conversations.pair_key` (los dos ids ordenados) es ÚNICO: una sola conversación por pareja.
 * - `conversation_members` guarda el rol de cada participante y hasta qué momento leyó. Con esa tabla, un
 *   chat profesor-administrador futuro es un `kind` nuevo, no un esquema nuevo.
 * - Sin llaves foráneas a usuarios a propósito: el chat no tiene la tabla de usuarios (es de otro servicio).
 */
export class InitSchema1796083200000 implements MigrationInterface {
  name = 'InitSchema1796083200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE conversations (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        kind        varchar(30) NOT NULL DEFAULT 'student_teacher',
        pair_key    varchar(73) NOT NULL,
        created_by  uuid        NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT conversations_pair_key_unique UNIQUE (pair_key),
        CONSTRAINT conversations_kind_valid CHECK (kind IN ('student_teacher'))
      )`);

    await q.query(`
      CREATE TABLE conversation_members (
        conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        user_id         uuid        NOT NULL,
        role            varchar(20) NOT NULL,
        last_read_at    timestamptz,
        created_at      timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (conversation_id, user_id),
        CONSTRAINT conversation_members_role_valid CHECK (role IN ('student', 'teacher'))
      )`);
    await q.query(
      'CREATE INDEX conversation_members_user_idx ON conversation_members (user_id)',
    );

    await q.query(`
      CREATE TABLE messages (
        id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        sender_id       uuid        NOT NULL,
        body            text        NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT messages_body_not_blank CHECK (length(btrim(body)) > 0),
        CONSTRAINT messages_body_max_length CHECK (char_length(body) <= 10000)
      )`);
    await q.query(
      'CREATE INDEX messages_conversation_idx ON messages (conversation_id, id DESC)',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS messages');
    await q.query('DROP TABLE IF EXISTS conversation_members');
    await q.query('DROP TABLE IF EXISTS conversations');
  }
}
