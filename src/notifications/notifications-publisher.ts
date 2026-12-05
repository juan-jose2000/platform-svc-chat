import { Logger } from '@nestjs/common';
import { errorName } from '../common/service-http.js';
import type { ChatEvents } from '../realtime/chat-events.js';
import type { MessageView } from '../chat/chat.service.js';
import {
  chatDedupeKey,
  type NotificationsClient,
} from './notifications-client.js';

/**
 * Convierte los eventos del chat en notificaciones. Se llama DESPUÉS de guardar: no espera la respuesta y nunca lanza.
 * Si notifications falla, el mensaje ya se envió; solo se registra el error (sin datos de la persona).
 */
export class NotificationsPublisher implements ChatEvents {
  private readonly log = new Logger(NotificationsPublisher.name);

  constructor(private readonly client: NotificationsClient) {}

  /** Un aviso a quien RECIBE el mensaje (no a quien lo envió). */
  messageCreated(message: MessageView, memberIds: string[]): void {
    const sender = message.senderId.toLowerCase();
    for (const userId of new Set(memberIds.map((id) => id.toLowerCase()))) {
      if (userId === sender) continue;
      this.fire('avisar de un mensaje nuevo', () =>
        this.client.notify({
          userId,
          type: 'chat.message',
          dedupeKey: chatDedupeKey(message.conversationId),
          mode: 'aggregate',
          data: { conversationId: message.conversationId, senderId: sender },
        }),
      );
    }
  }

  /** Quien abre la conversación ya no tiene mensajes nuevos ahí: se marca su notificación como leída. */
  conversationRead(conversationId: string, readerId: string): void {
    this.fire('marcar como leída la notificación', () =>
      this.client.markReadByKey(
        readerId.toLowerCase(),
        chatDedupeKey(conversationId),
      ),
    );
  }

  private fire(what: string, fn: () => Promise<void>): void {
    try {
      fn().catch((e: unknown) =>
        this.log.warn(`No se pudo ${what} (${errorName(e)})`),
      );
    } catch (e) {
      this.log.warn(`No se pudo ${what} (${errorName(e)})`);
    }
  }
}
