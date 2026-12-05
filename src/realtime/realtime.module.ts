import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { CHAT_INSTANCE_ID, REALTIME_CHAT_EVENTS } from './chat-events.js';
import { ClusterEvents } from './cluster-events.js';
import { dbMessageLoader } from './message-loader.js';
import { PgEventTransport } from './pg-event-transport.js';
import { RealtimeHub } from './realtime-hub.js';
import {
  REALTIME_SETTINGS,
  readRealtimeSettings,
} from './realtime.settings.js';
import type { RealtimeSettings } from './realtime.settings.js';
import { RealtimeServer } from './realtime.server.js';
import { DbTicketStore, TicketStore } from './ticket-store.js';
import { WsTicketController } from './ws-ticket.controller.js';

@Module({
  controllers: [WsTicketController],
  providers: [
    { provide: REALTIME_SETTINGS, useFactory: () => readRealtimeSettings() },
    { provide: CHAT_INSTANCE_ID, useFactory: () => randomUUID() },
    // Tickets en la base de datos: sirven en cualquier copia de `chat`.
    {
      provide: TicketStore,
      inject: [DataSource, REALTIME_SETTINGS],
      useFactory: (ds: DataSource, s: RealtimeSettings) =>
        new DbTicketStore(ds, s.ticketTtlSeconds),
    },
    {
      provide: RealtimeHub,
      inject: [REALTIME_SETTINGS],
      useFactory: (s: RealtimeSettings) =>
        new RealtimeHub(s.maxConnectionsPerUser),
    },
    {
      provide: ClusterEvents,
      inject: [RealtimeHub, DataSource, REALTIME_SETTINGS, CHAT_INSTANCE_ID],
      useFactory: (
        hub: RealtimeHub,
        ds: DataSource,
        s: RealtimeSettings,
        instanceId: string,
      ) =>
        new ClusterEvents(
          hub,
          s.clusterEnabled ? new PgEventTransport(ds) : null,
          dbMessageLoader(ds),
          instanceId,
        ),
    },
    { provide: REALTIME_CHAT_EVENTS, useExisting: ClusterEvents },
    RealtimeServer,
  ],
  exports: [REALTIME_CHAT_EVENTS, CHAT_INSTANCE_ID, RealtimeServer],
})
export class RealtimeModule {}
