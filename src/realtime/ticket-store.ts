import { randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';

interface Ticket {
  userId: string;
  expiresAt: number;
}

/** Tickets pendientes por persona: pedir más descarta el más antiguo. */
const MAX_PER_USER = 5;

/**
 * Tickets de un solo uso para abrir el WebSocket. Un navegador no puede poner `Authorization` en un WebSocket, y un
 * token en la URL acabaría en los logs. El cliente pide el ticket por HTTP (con su token de siempre), y lo canjea
 * UNA vez al conectar. Viven en memoria de esta instancia, igual que las conexiones.
 */
export class TicketStore {
  private readonly tickets = new Map<string, Ticket>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxTotal = 10_000,
  ) {}

  /** Crea un ticket para la persona. */
  issue(userId: string): string {
    this.purge();
    if (this.tickets.size >= this.maxTotal)
      throw new ServiceUnavailableException({
        code: 'realtime_busy',
        message: 'Inténtalo de nuevo en unos segundos',
      });
    const mine = [...this.tickets].filter(([, t]) => t.userId === userId);
    // El Map conserva el orden de inserción: el primero es el más antiguo.
    for (let i = 0; i <= mine.length - MAX_PER_USER; i++)
      this.tickets.delete(mine[i]![0]);
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(ticket, { userId, expiresAt: this.now() + this.ttlMs });
    return ticket;
  }

  /** Canjea el ticket: devuelve la persona o null (no existe, ya usado o vencido). Siempre lo consume. */
  consume(ticket: string): string | null {
    const t = this.tickets.get(ticket);
    if (!t) return null;
    this.tickets.delete(ticket);
    return t.expiresAt > this.now() ? t.userId : null;
  }

  get size(): number {
    return this.tickets.size;
  }

  private purge(): void {
    const now = this.now();
    for (const [k, t] of this.tickets)
      if (t.expiresAt <= now) this.tickets.delete(k);
  }
}
