import {
  Controller,
  HttpCode,
  Inject,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CurrentUser, Roles } from '@org/platform-lib-common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { REALTIME_SETTINGS } from './realtime.settings.js';
import type { RealtimeSettings } from './realtime.settings.js';
import { TicketStore } from './ticket-store.js';

/**
 * Ticket para abrir el WebSocket. Desde fuera (gateway): POST /api/chat/ws-ticket y luego
 * wss://<host>/api/chat/ws?ticket=<ticket>. Vale unos segundos y se usa una sola vez.
 */
@Controller()
@Roles('student', 'teacher')
export class WsTicketController {
  constructor(
    @Inject(TicketStore) private readonly tickets: TicketStore,
    @Inject(REALTIME_SETTINGS) private readonly settings: RealtimeSettings,
  ) {}

  @Post('ws-ticket')
  @HttpCode(200)
  async issue(
    @CurrentUser() user: CurrentUserData,
  ): Promise<{ ticket: string; expiresInSeconds: number }> {
    if (!this.settings.enabled) {
      throw new ServiceUnavailableException({
        code: 'realtime_disabled',
        message: 'El tiempo real no está disponible por ahora',
      });
    }
    return {
      ticket: await this.tickets.issue(user.id.toLowerCase()),
      expiresInSeconds: this.settings.ticketTtlSeconds,
    };
  }
}
