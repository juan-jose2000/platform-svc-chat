import { Logger } from '@nestjs/common';
import { ChineseScript, LanguageCodeFormat } from '@org/platform-lib-contracts';
import { z } from 'zod';
import {
  drain,
  normalizeBaseUrl,
  unavailable,
  type ServiceHttp,
} from '../common/service-http.js';
import { LanguageClient, type LanguageProfile } from './language-client.js';

/** Forma que debe tener la respuesta de GET /internal/profiles/:userId/language de platform-svc-users. */
const languageSchema = z.object({
  nativeLanguage: LanguageCodeFormat.nullable(),
  // Ausente (users antiguo) o desconocida (valor futuro): se trata como «no eligió», sin fallar.
  chineseScript: ChineseScript.nullable().optional().catch(null),
});

export class HttpLanguageClient extends LanguageClient {
  private readonly log = new Logger(HttpLanguageClient.name);
  private readonly baseUrl: string;

  constructor(
    baseUrl: string | undefined,
    private readonly http: ServiceHttp,
  ) {
    super();
    this.baseUrl = normalizeBaseUrl('USERS_URL', baseUrl);
  }

  /** Un 404 (sin perfil) es «sin idioma». Cualquier otro fallo es 503: nunca se inventa un idioma. */
  async getLanguageProfile(userId: string): Promise<LanguageProfile> {
    const res = await this.http.fetch(
      `${this.baseUrl}/internal/profiles/${encodeURIComponent(userId.toLowerCase())}/language`,
    );
    if (res.status === 404) {
      await drain(res);
      return { nativeLanguage: null, chineseScript: null };
    }
    if (!res.ok) {
      await drain(res);
      this.log.error(
        `users respondió HTTP ${res.status} al pedir el idioma` +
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
      this.log.error('users devolvió un idioma que no es JSON');
      throw unavailable();
    }
    const parsed = languageSchema.safeParse(body);
    if (!parsed.success) {
      this.log.error('users devolvió un idioma con forma inesperada');
      throw unavailable();
    }
    return {
      nativeLanguage: parsed.data.nativeLanguage,
      chineseScript: parsed.data.chineseScript ?? null,
    };
  }
}
