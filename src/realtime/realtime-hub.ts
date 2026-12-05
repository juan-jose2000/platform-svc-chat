import type { MessageView } from '../chat/chat.service.js';
import type { ChatEvents } from './chat-events.js';

/** Lo mínimo que el hub necesita de una conexión (así se prueba sin red). */
export interface HubSocket {
  /** false cuando se mandó un ping y aún no hubo respuesta. */
  alive: boolean;
  send(data: string): void;
  ping(): void;
  close(code: number, reason: string): void;
  terminate(): void;
}

export type RealtimeEvent =
  | { type: 'message.new'; conversationId: string; message: MessageView }
  | {
      type: 'conversation.read';
      conversationId: string;
      readerId: string;
      readAt: string;
    }
  /** Esta instancia perdió el canal entre instancias un rato: el cliente debe volver a pedir por REST lo que se pudo perder. */
  | { type: 'resync' };

/** Conexiones abiertas por persona y reparto de eventos. Solo vive en memoria de esta instancia. */
export class RealtimeHub implements ChatEvents {
  private readonly byUser = new Map<string, Set<HubSocket>>();

  constructor(private readonly maxPerUser: number) {}

  add(userId: string, socket: HubSocket): void {
    let set = this.byUser.get(userId);
    if (!set) {
      set = new Set();
      this.byUser.set(userId, set);
    }
    set.add(socket);
    // Un Set conserva el orden de inserción: se cierra la más antigua (p. ej. pestañas que quedaron colgadas).
    while (set.size > this.maxPerUser) {
      const oldest = set.values().next().value as HubSocket;
      set.delete(oldest);
      this.safe(() => oldest.close(4001, 'Demasiadas conexiones'));
    }
  }

  remove(userId: string, socket: HubSocket): void {
    const set = this.byUser.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.byUser.delete(userId);
  }

  get connectionCount(): number {
    let n = 0;
    for (const set of this.byUser.values()) n += set.size;
    return n;
  }

  /** ¿Hay conexiones abiertas aquí de alguna de estas personas? */
  hasAny(userIds: string[]): boolean {
    return userIds.some((id) => (this.byUser.get(id)?.size ?? 0) > 0);
  }

  /** Un evento a TODAS las conexiones de esta instancia. */
  broadcast(event: RealtimeEvent): void {
    const data = JSON.stringify(event);
    for (const set of this.byUser.values())
      for (const s of set) this.safe(() => s.send(data));
  }

  messageCreated(message: MessageView, memberIds: string[]): void {
    const event: RealtimeEvent = {
      type: 'message.new',
      conversationId: message.conversationId,
      message,
    };
    for (const id of new Set(memberIds)) this.publish(id, event);
  }

  conversationRead(
    conversationId: string,
    readerId: string,
    otherId: string,
    readAt: string,
  ): void {
    this.publish(otherId, {
      type: 'conversation.read',
      conversationId,
      readerId,
      readAt,
    });
  }

  publish(userId: string, event: RealtimeEvent): void {
    const set = this.byUser.get(userId);
    if (!set) return;
    const data = JSON.stringify(event);
    for (const s of set) this.safe(() => s.send(data));
  }

  /** Latido: la conexión que no respondió al ping anterior se corta; a las demás se les manda otro. */
  sweep(): void {
    for (const [userId, set] of this.byUser) {
      for (const s of set) {
        if (!s.alive) {
          this.safe(() => s.terminate());
          this.remove(userId, s);
          continue;
        }
        s.alive = false;
        this.safe(() => s.ping());
      }
    }
  }

  private safe(fn: () => void): void {
    try {
      fn();
    } catch {
      // Una conexión rota no debe afectar a las demás ni a quien envió el mensaje.
    }
  }
}
