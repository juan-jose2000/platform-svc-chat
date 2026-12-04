import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Traducción de mensajes a pedido. Las migraciones ya aplicadas NO se editan: este archivo es nuevo.
 *
 * - `message_translations`: caché. Cada mensaje se traduce una sola vez por idioma de destino (y por escritura del
 *   chino, que solo cuenta si el destino es chino; si no, `chinese_script` es ''). Se borra con el mensaje.
 * - `translation_requests`: una fila por llamada al modelo (los aciertos de caché no cuentan). De ahí sale el tope
 *   diario por persona. Solo guarda quién y cuándo, nunca el texto.
 */
export class Translations1796256000000 implements MigrationInterface {
  name = 'Translations1796256000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE message_translations (
        message_id      bigint      NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
        target_language varchar(10) NOT NULL,
        chinese_script  varchar(12) NOT NULL DEFAULT '',
        source_language varchar(10) NOT NULL,
        unchanged       boolean     NOT NULL,
        body            text        NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (message_id, target_language, chinese_script),
        CONSTRAINT message_translations_script_valid CHECK (chinese_script IN ('', 'simplified', 'traditional'))
      )`);

    await q.query(`
      CREATE TABLE translation_requests (
        id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id    uuid        NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      'CREATE INDEX translation_requests_user_idx ON translation_requests (user_id, created_at DESC)',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS translation_requests');
    await q.query('DROP TABLE IF EXISTS message_translations');
  }
}
