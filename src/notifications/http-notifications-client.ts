import { Logger } from '@nestjs/common';
import {
  drain,
  normalizeBaseUrl,
  unavailable,
  type ServiceHttp,
} from '../common/service-http.js';
import {
  NotificationsClient,
  type ChatNotification,
} from './notifications-client.js';

/** Llama a POST /internal/notifications y /internal/notifications/read de platform-svc-notifications (red interna, rol «service»). */
export class HttpNotificationsClient extends NotificationsClient {
  private readonly log = new Logger(HttpNotificationsClient.name);
  private readonly baseUrl: string;

  constructor(
    baseUrl: string | undefined,
    private readonly http: ServiceHttp,
  ) {
    super();
    this.baseUrl = normalizeBaseUrl('NOTIFICATIONS_URL', baseUrl);
  }

  async notify(notification: ChatNotification): Promise<void> {
    await this.post('/internal/notifications', notification);
  }

  async markReadByKey(userId: string, dedupeKey: string): Promise<void> {
    await this.post('/internal/notifications/read', { userId, dedupeKey });
  }

  private async post(path: string, json: unknown): Promise<void> {
    const res = await this.http.fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      json,
    });
    await drain(res);
    if (res.ok) return;
    this.log.error(
      `notifications respondió HTTP ${res.status} en ${path}` +
        (res.status === 401 || res.status === 403
          ? ' (revisa el rol «service» de la cuenta del chat)'
          : ''),
    );
    throw unavailable();
  }
}
