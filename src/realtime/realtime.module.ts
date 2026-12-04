import { Module } from '@nestjs/common';
import { CHAT_EVENTS } from './chat-events.js';
import { RealtimeHub } from './realtime-hub.js';
import {
  REALTIME_SETTINGS,
  readRealtimeSettings,
} from './realtime.settings.js';
import type { RealtimeSettings } from './realtime.settings.js';
import { RealtimeServer } from './realtime.server.js';
import { TicketStore } from './ticket-store.js';
import { WsTicketController } from './ws-ticket.controller.js';

@Module({
  controllers: [WsTicketController],
  providers: [
    { provide: REALTIME_SETTINGS, useFactory: () => readRealtimeSettings() },
    {
      provide: TicketStore,
      inject: [REALTIME_SETTINGS],
      useFactory: (s: RealtimeSettings) =>
        new TicketStore(s.ticketTtlSeconds * 1000),
    },
    {
      provide: RealtimeHub,
      inject: [REALTIME_SETTINGS],
      useFactory: (s: RealtimeSettings) =>
        new RealtimeHub(s.maxConnectionsPerUser),
    },
    { provide: CHAT_EVENTS, useExisting: RealtimeHub },
    RealtimeServer,
  ],
  exports: [CHAT_EVENTS, RealtimeServer],
})
export class RealtimeModule {}
