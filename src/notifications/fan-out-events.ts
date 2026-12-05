import { Logger } from '@nestjs/common';
import type { MessageView } from '../chat/chat.service.js';
import type { ChatEvents } from '../realtime/chat-events.js';

/** Reparte cada evento del chat a varios destinos (tiempo real, notificaciones). Un destino que falla no afecta a los demás. */
export class FanOutChatEvents implements ChatEvents {
  private readonly log = new Logger(FanOutChatEvents.name);

  constructor(private readonly targets: ChatEvents[]) {}

  messageCreated(message: MessageView, memberIds: string[]): void {
    this.each((t) => t.messageCreated(message, memberIds));
  }

  conversationRead(
    conversationId: string,
    readerId: string,
    otherId: string,
    readAt: string,
  ): void {
    this.each((t) =>
      t.conversationRead(conversationId, readerId, otherId, readAt),
    );
  }

  private each(fn: (target: ChatEvents) => void): void {
    for (const t of this.targets) {
      try {
        fn(t);
      } catch (e) {
        this.log.warn(`Un destino de eventos falló: ${(e as Error).message}`);
      }
    }
  }
}
