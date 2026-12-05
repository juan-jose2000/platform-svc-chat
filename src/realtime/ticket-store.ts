import { createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';

/** Tickets pendientes por persona: pedir más descarta el más antiguo. */
export const MAX_TICKETS_PER_USER = 5;
/** Un ticket real mide 43 caracteres: algo mucho más largo ni se consulta. */
const MAX_TICKET_LENGTH = 200;

/**
 * Tickets de un solo uso para abrir el WebSocket. Un navegador no puede poner `Authorization` en un WebSocket, y un
 * token en la URL acabaría en los logs. El cliente pide el ticket por HTTP (con su token de siempre) y lo canjea UNA vez.
 */
export abstract class TicketStore {
  /** Crea un ticket para la persona. */
  abstract issue(userId: string): Promise<string>;
  /** Canjea el ticket: devuelve la persona o null (no existe, ya usado o vencido). Siempre lo consume. */
  abstract consume(ticket: string): Promise<string | null>;
}

export const hashTicket = (ticket: string): string =>
  createHash('sha256').update(ticket).digest('hex');

/**
 * Tickets en Postgres: los comparten TODAS las copias de `chat`. Solo se guarda el hash. El canje es un único
 * DELETE ... RETURNING, así que dos intentos simultáneos con el mismo ticket nunca pasan los dos. Los vencimientos
 * usan el reloj de la base de datos (el mismo para todas las copias).
 */
export class DbTicketStore extends TicketStore {
  constructor(
    private readonly ds: DataSource,
    private readonly ttlSeconds: number,
  ) {
    super();
  }

  async issue(userId: string): Promise<string> {
    const ticket = randomBytes(32).toString('base64url');
    await this.ds.transaction(async (m) => {
      // Limpieza oportunista de vencidos (hay un índice por expires_at).
      await m.query('DELETE FROM ws_tickets WHERE expires_at <= now()');
      // Se conservan los 4 más recientes de esta persona; con el nuevo son MAX_TICKETS_PER_USER.
      await m.query(
        `DELETE FROM ws_tickets
          WHERE user_id = $1
            AND ticket_hash IN (SELECT ticket_hash FROM ws_tickets WHERE user_id = $1 ORDER BY created_at DESC OFFSET $2)`,
        [userId, MAX_TICKETS_PER_USER - 1],
      );
      await m.query(
        'INSERT INTO ws_tickets (ticket_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))',
        [hashTicket(ticket), userId, this.ttlSeconds],
      );
    });
    return ticket;
  }

  async consume(ticket: string): Promise<string | null> {
    if (ticket === '' || ticket.length > MAX_TICKET_LENGTH) return null;
    // El DELETE va dentro de un WITH para que devuelva siempre filas, sea cual sea la versión del controlador de la base.
    const rows: { user_id: string }[] = await this.ds.query(
      `WITH d AS (DELETE FROM ws_tickets WHERE ticket_hash = $1 RETURNING user_id, expires_at)
       SELECT user_id FROM d WHERE expires_at > now()`,
      [hashTicket(ticket)],
    );
    return rows[0]?.user_id ?? null;
  }
}
