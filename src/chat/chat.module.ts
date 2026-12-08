import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import {
  CHAT_CONFIG,
  CHAT_LIMITS,
  CHAT_MINORS_ENABLED,
  readChatConfig,
  readChatLimits,
  readMinorsEnabled,
} from '../common/chat-config.js';
import { ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';
import { SafetyController } from './safety.controller.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { SafetyService } from './safety.service.js';
import { CHAT_EVENTS, REALTIME_CHAT_EVENTS } from '../realtime/chat-events.js';
import type { ChatEvents } from '../realtime/chat-events.js';
import { FanOutChatEvents } from '../notifications/fan-out-events.js';
import { NotificationsClient } from '../notifications/notifications-client.js';
import { NotificationsPublisher } from '../notifications/notifications-publisher.js';
import { BoundedNotificationsClient } from '../notifications/bounded-notifications-client.js';

@Module({
  imports: [ClientsModule, RealtimeModule],
  controllers: [ConversationsController, SafetyController],
  providers: [
    ChatService,
    SafetyService,
    { provide: CHAT_CONFIG, useFactory: () => readChatConfig() },
    { provide: CHAT_LIMITS, useFactory: () => readChatLimits() },
    { provide: CHAT_MINORS_ENABLED, useFactory: () => readMinorsEnabled() },
    // Cada evento del chat va al tiempo real (WebSocket) y a las notificaciones.
    {
      provide: CHAT_EVENTS,
      inject: [REALTIME_CHAT_EVENTS, NotificationsClient],
      useFactory: (realtime: ChatEvents, notifications: NotificationsClient) =>
        new FanOutChatEvents([
          realtime,
          new NotificationsPublisher(new BoundedNotificationsClient(notifications)),
        ]),
    },
  ],
})
export class ChatModule {}
