import { Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  drain,
  normalizeBaseUrl,
  unavailable,
  type ServiceHttp,
} from '../common/service-http.js';
import type { DisplayNames } from '../users/users-client.js';
import { TeachersClient } from './teachers-client.js';

/** Forma que debe tener la respuesta de GET /internal/chat-status/:teacherId de platform-svc-teachers. */
const statusSchema = z.object({ available: z.boolean() });

// Tipos LOCALES a propósito: el contrato de POST /internal/profiles/display-names de teachers no vive en
// @org/platform-lib-contracts porque chat y teachers están en versiones distintas. Se moverá allí cuando se alineen
// las versiones (ver platform-infra/docs/estado-plan-infra.md). Debe coincidir con
// platform-svc-teachers/src/internal/display-names.service.ts.

/** Máximo de ids por llamada: el mismo límite que acepta teachers. */
const NAMES_BATCH = 100;

/** Forma que debe tener la respuesta de POST /internal/profiles/display-names (claves en minúsculas). */
const namesSchema = z.object({
  names: z.record(z.string(), z.string().nullable()),
});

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

  async getDisplayNames(teacherIds: string[]): Promise<DisplayNames> {
    const unique = [...new Set(teacherIds.map((id) => id.toLowerCase()))];
    const out: DisplayNames = {};
    for (let i = 0; i < unique.length; i += NAMES_BATCH) {
      Object.assign(
        out,
        await this.namesBatch(unique.slice(i, i + NAMES_BATCH)),
      );
    }
    return out;
  }

  private async namesBatch(ids: string[]): Promise<DisplayNames> {
    const res = await this.http.fetch(
      `${this.baseUrl}/internal/profiles/display-names`,
      { method: 'POST', json: { teacherIds: ids } },
    );
    if (!res.ok) {
      await drain(res);
      this.log.error(
        `teachers respondió HTTP ${res.status} al pedir nombres` +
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
      this.log.error('teachers devolvió nombres que no son JSON');
      throw unavailable();
    }
    const parsed = namesSchema.safeParse(body);
    if (!parsed.success) {
      this.log.error('teachers devolvió nombres con forma inesperada');
      throw unavailable();
    }
    const out: DisplayNames = {};
    for (const id of ids) out[id] = parsed.data.names[id] ?? null;
    return out;
  }
}
