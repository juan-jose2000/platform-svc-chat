import { Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  drain,
  normalizeBaseUrl,
  unavailable,
  type ServiceHttp,
} from '../common/service-http.js';
import { TeachersClient } from './teachers-client.js';

/** Forma que debe tener la respuesta de GET /internal/chat-status/:teacherId de platform-svc-teachers. */
const statusSchema = z.object({ available: z.boolean() });

export class HttpTeachersClient extends TeachersClient {
  private readonly log = new Logger(HttpTeachersClient.name);
  private readonly baseUrl: string;

  constructor(
    baseUrl: string | undefined,
    private readonly http: ServiceHttp,
  ) {
    super();
    this.baseUrl = normalizeBaseUrl('TEACHERS_URL', baseUrl);
  }

  async isAvailable(teacherId: string): Promise<boolean> {
    const res = await this.http.fetch(
      `${this.baseUrl}/internal/chat-status/${encodeURIComponent(teacherId)}`,
    );
    if (!res.ok) {
      await drain(res);
      this.log.error(
        `teachers respondió HTTP ${res.status}` +
          (res.status === 401 || res.status === 403
            ? ' (revisa el rol «service» de la cuenta del chat)'
            : ''),
      );
      throw unavailable();
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      this.log.error('teachers devolvió un cuerpo que no es JSON');
      throw unavailable();
    }
    const parsed = statusSchema.safeParse(body);
    if (!parsed.success) {
      this.log.error('teachers devolvió una respuesta con forma inesperada');
      throw unavailable();
    }
    return parsed.data.available;
  }
}
