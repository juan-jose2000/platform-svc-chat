import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tickets de conexión del WebSocket, en la base de datos (antes vivían en la memoria de una instancia).
 * Así un ticket pedido en una copia de `chat` sirve en cualquier otra. Se guarda solo el hash (SHA-256) del ticket:
 * quien viera la tabla no podría conectarse. Las migraciones ya aplicadas NO se editan: este archivo es nuevo.
 */
export class WsTickets1796342400000 implements MigrationInterface {
  name = 'WsTickets1796342400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE ws_tickets (
        ticket_hash char(64)    PRIMARY KEY,
        user_id     uuid        NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
        expires_at  timestamptz NOT NULL
      )`);
    await q.query(
      'CREATE INDEX ws_tickets_expires_idx ON ws_tickets (expires_at)',
    );
    await q.query(
      'CREATE INDEX ws_tickets_user_idx ON ws_tickets (user_id, created_at DESC)',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS ws_tickets');
  }
}
