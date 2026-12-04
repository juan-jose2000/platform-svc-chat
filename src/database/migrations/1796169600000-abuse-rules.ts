import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reglas contra abuso: bloqueos entre personas, reportes y los índices que usan los límites de envío.
 * Las migraciones ya aplicadas NO se editan: este archivo es nuevo.
 *
 * - `chat_blocks`: quien bloquea no recibe ni envía a esa persona, y viceversa. El historial se conserva.
 * - `message_reports`: reporte de un mensaje (o de la conversación entera si `message_id` es nulo). Un reporte por
 *   persona y por mensaje: repetirlo no duplica. `status` queda listo para la revisión de moderación.
 * - Los dos índices nuevos hacen baratos los conteos «mensajes del último minuto/día» y «conversaciones abiertas hoy».
 */
export class AbuseRules1796169600000 implements MigrationInterface {
  name = 'AbuseRules1796169600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE chat_blocks (
        blocker_id uuid        NOT NULL,
        blocked_id uuid        NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (blocker_id, blocked_id),
        CONSTRAINT chat_blocks_not_self CHECK (blocker_id <> blocked_id)
      )`);
    await q.query(
      'CREATE INDEX chat_blocks_blocked_idx ON chat_blocks (blocked_id)',
    );

    await q.query(`
      CREATE TABLE message_reports (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reporter_id      uuid        NOT NULL,
        reported_user_id uuid        NOT NULL,
        conversation_id  uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        message_id       bigint      REFERENCES messages (id) ON DELETE CASCADE,
        reason           varchar(20) NOT NULL,
        details          text,
        status           varchar(20) NOT NULL DEFAULT 'open',
        created_at       timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT message_reports_reason_valid CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'minor_safety', 'other')),
        CONSTRAINT message_reports_status_valid CHECK (status IN ('open', 'reviewed', 'dismissed')),
        CONSTRAINT message_reports_details_max CHECK (details IS NULL OR char_length(details) <= 1000)
      )`);
    await q.query(
      'CREATE UNIQUE INDEX message_reports_once_idx ON message_reports (reporter_id, conversation_id, COALESCE(message_id, 0))',
    );
    await q.query(
      'CREATE INDEX message_reports_status_idx ON message_reports (status, created_at DESC)',
    );

    await q.query(
      'CREATE INDEX messages_sender_idx ON messages (sender_id, created_at DESC)',
    );
    await q.query(
      'CREATE INDEX conversations_creator_idx ON conversations (created_by, created_at DESC)',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX IF EXISTS conversations_creator_idx');
    await q.query('DROP INDEX IF EXISTS messages_sender_idx');
    await q.query('DROP TABLE IF EXISTS message_reports');
    await q.query('DROP TABLE IF EXISTS chat_blocks');
  }
}
