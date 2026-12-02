import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { drain, normalizeBaseUrl, unavailable, type ServiceHttp } from '../common/service-http.js';
import { UsersClient, type DisplayNames } from './users-client.js';

/** Máximo de ids por llamada: el mismo límite que acepta users en POST /internal/profiles/display-names. */
const NAMES_BATCH = 100;

/** Forma que debe tener la respuesta de POST /internal/profiles/display-names (claves en minúsculas). */
const namesSchema = z.object({ names: z.record(z.string(), z.string().nullable()) });

export class HttpUsersClient extends UsersClient {
  private readonly log = new Logger(HttpUsersClient.name);
  private readonly baseUrl: string;

  constructor(
    baseUrl: string | undefined,
    private readonly http: ServiceHttp,
  ) {
    super();
    this.baseUrl = normalizeBaseUrl('USERS_URL', baseUrl);
  }

  async getDisplayNames(userIds: string[]): Promise<DisplayNames> {
    const unique = [...new Set(userIds.map((id) => id.toLowerCase()))];
    const out: DisplayNames = {};
    for (let i = 0; i < unique.length; i += NAMES_BATCH) {
      Object.assign(out, await this.batch(unique.slice(i, i + NAMES_BATCH)));
    }
    return out;
  }

  private async batch(ids: string[]): Promise<DisplayNames> {
    const res = await this.http.fetch(`${this.baseUrl}/internal/profiles/display-names`, {
      method: 'POST',
      json: { userIds: ids },
    });
    if (!res.ok) {
      await drain(res);
      this.log.error(
        `users respondió HTTP ${res.status} al pedir nombres` +
          (res.status === 401 || res.status === 403 ? ' (revisa el rol «service» de la cuenta del chat)' : ''),
      );
      throw unavailable();
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      this.log.error('users devolvió nombres que no son JSON');
      throw unavailable();
    }
    const parsed = namesSchema.safeParse(body);
    if (!parsed.success) {
      this.log.error('users devolvió nombres con forma inesperada');
      throw unavailable();
    }
    const out: DisplayNames = {};
    for (const id of ids) out[id] = parsed.data.names[id] ?? null;
    return out;
  }
}
