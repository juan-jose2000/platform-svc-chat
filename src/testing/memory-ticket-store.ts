import { randomBytes } from 'node:crypto';
import { TicketStore } from '../realtime/ticket-store.js';

/** Solo para pruebas sin base de datos: mismos contratos que DbTicketStore, con reloj controlable. */
export class MemoryTicketStore extends TicketStore {
  private readonly tickets = new Map<
    string,
    { userId: string; expiresAt: number }
  >();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  issue(userId: string): Promise<string> {
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(ticket, { userId, expiresAt: this.now() + this.ttlMs });
    return Promise.resolve(ticket);
  }

  consume(ticket: string): Promise<string | null> {
    const t = this.tickets.get(ticket);
    if (!t) return Promise.resolve(null);
    this.tickets.delete(ticket);
    return Promise.resolve(t.expiresAt > this.now() ? t.userId : null);
  }

  get size(): number {
    return this.tickets.size;
  }
}
