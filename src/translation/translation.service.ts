import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  BadGatewayException,
} from '@nestjs/common';
import { DEFAULT_CHINESE_SCRIPT } from '@org/platform-lib-contracts';
import { DataSource } from 'typeorm';
import { LanguageClient } from '../users/language-client.js';
import { TranslationAgePolicy } from './age/translation-age-policy.js';
import { AssistantError } from './core/assistant-error.js';
import { isChineseLanguage, resolveChineseScript } from './core/chinese.js';
import { TextAssistant, type TranslateResult } from './core/text-assistant.js';
import {
  TRANSLATION_SETTINGS,
  type TranslationSettings,
} from './translation.settings.js';

export interface TranslationView {
  messageId: string;
  /** Idioma detectado del mensaje («und» si no tiene palabras). */
  sourceLanguage: string;
  /** Idioma nativo de quien lee. */
  targetLanguage: string;
  /** true si el mensaje ya estaba en tu idioma: `text` es el original. */
  sameLanguage: boolean;
  /** La traducción (o el original si `sameLanguage`). */
  text: string;
  /** El mensaje original, para mostrarlo a un toque. */
  original: string;
}

function problem(code: string, message: string) {
  return { code, message };
}

interface Row {
  body: string;
  sender_id: string;
}

/**
 * Traducción a pedido. La traduce solo quien RECIBE el mensaje, al idioma nativo de esa persona, con una sola
 * llamada al modelo que detecta el idioma y traduce. Se guarda por mensaje e idioma: no se paga dos veces.
 */
@Injectable()
export class TranslationService {
  private readonly log = new Logger(TranslationService.name);

  constructor(
    @Inject(DataSource) private readonly ds: DataSource,
    @Inject(LanguageClient) private readonly languages: LanguageClient,
    @Inject(TextAssistant) private readonly assistant: TextAssistant,
    @Inject(TRANSLATION_SETTINGS)
    private readonly settings: TranslationSettings,
    @Inject(TranslationAgePolicy)
    private readonly agePolicy: TranslationAgePolicy,
  ) {}

  async translate(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<TranslationView> {
    const me = userId.toLowerCase();
    const msg = await this.loadMessage(me, conversationId, messageId);
    // La regla de edad va antes del perfil, de la caché y del cupo: un rechazo no gasta nada ni sirve lo guardado.
    await this.agePolicy.assertAllowed([me, msg.sender_id]);

    const profile = await this.languages.getLanguageProfile(me);
    if (!profile.nativeLanguage) {
      throw new ConflictException(
        problem(
          'native_language_missing',
          'Indica tu idioma en tu perfil para traducir mensajes',
        ),
      );
    }
    const target = profile.nativeLanguage;
    const script = isChineseLanguage(target)
      ? resolveChineseScript(profile.chineseScript, DEFAULT_CHINESE_SCRIPT.cmn)
      : null;
    const variant = script ?? '';

    const cached = await this.readCache(messageId, target, variant);
    if (cached) return this.view(messageId, msg.body, target, cached);

    const reservation = await this.reserveQuota(me);
    let result: TranslateResult;
    try {
      result = await this.assistant.translate({
        text: msg.body,
        targetLanguage: target,
        chineseScript: resolveChineseScript(
          profile.chineseScript,
          DEFAULT_CHINESE_SCRIPT.cmn,
        ),
      });
    } catch (e) {
      // Si el modelo falla, la persona no gasta su cupo.
      await this.ds.query('DELETE FROM translation_requests WHERE id = $1', [
        reservation,
      ]);
      throw this.mapError(e);
    }

    await this.ds.query(
      `INSERT INTO message_translations (message_id, target_language, chinese_script, source_language, unchanged, body)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [
        messageId,
        target,
        variant,
        result.sourceLanguage,
        result.unchanged,
        result.translation,
      ],
    );
    return this.view(messageId, msg.body, target, {
      source_language: result.sourceLanguage,
      unchanged: result.unchanged,
      body: result.translation,
    });
  }

  /** El mensaje debe ser de una conversación donde participo y NO haberlo escrito yo. Si no, 404 (no se revela nada). */
  private async loadMessage(
    me: string,
    conversationId: string,
    messageId: string,
  ): Promise<Row> {
    const rows: Row[] = await this.ds.query(
      `SELECT m.body, m.sender_id
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $1
        WHERE m.id = $2 AND m.conversation_id = $3`,
      [me, messageId, conversationId],
    );
    const row = rows[0];
    if (!row || row.sender_id === me)
      throw new NotFoundException(
        problem('message_not_found', 'Mensaje no encontrado'),
      );
    return row;
  }

  private async readCache(messageId: string, target: string, variant: string) {
    const rows: {
      source_language: string;
      unchanged: boolean;
      body: string;
    }[] = await this.ds.query(
      `SELECT source_language, unchanged, body FROM message_translations
        WHERE message_id = $1 AND target_language = $2 AND chinese_script = $3`,
      [messageId, target, variant],
    );
    return rows[0] ?? null;
  }

  /**
   * Cuenta las llamadas al modelo de las últimas 24 horas y reserva una. El candado por persona evita que dos
   * peticiones simultáneas se pasen del tope. Devuelve el id de la reserva (para devolverla si el modelo falla).
   */
  private async reserveQuota(me: string): Promise<string> {
    return this.ds.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `translate:${me}`,
      ]);
      const rows: { n: number; retry: number | null }[] = await m.query(
        `SELECT count(*)::int AS n,
                CEIL(EXTRACT(EPOCH FROM (min(created_at) + interval '24 hours' - now())))::int AS retry
           FROM translation_requests
          WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
        [me],
      );
      const n = rows[0]?.n ?? 0;
      if (n >= this.settings.dailyLimit) {
        // `retry` es cuándo caduca la reserva MÁS ANTIGUA de la ventana: es cuando se libera un hueco.
        const retryAfterSeconds = Math.max(rows[0]?.retry ?? 1, 1);
        throw new HttpException(
          {
            code: 'translate_daily_limit',
            message: 'Llegaste al límite diario de traducciones',
            retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const ins: { id: string }[] = await m.query(
        'INSERT INTO translation_requests (user_id) VALUES ($1) RETURNING id',
        [me],
      );
      return String(ins[0]?.id);
    });
  }

  private mapError(e: unknown): Error {
    if (!(e instanceof AssistantError)) throw e;
    switch (e.code) {
      case 'assistant_refused':
        this.log.warn(`Asistente: ${e.code} (${e.message})`);
        return new UnprocessableEntityException(
          problem('translation_refused', 'No se pudo traducir este mensaje'),
        );
      case 'assistant_bad_response':
        this.log.error(`Asistente: ${e.code} (${e.message})`);
        return new BadGatewayException(
          problem(
            'translation_failed',
            'La traducción no se pudo completar, inténtalo de nuevo',
          ),
        );
      default:
        this.log.error(`Asistente no disponible: ${e.code}`);
        return new ServiceUnavailableException(
          problem(
            'translation_unavailable',
            'La traducción no está disponible por ahora',
          ),
        );
    }
  }

  private view(
    messageId: string,
    original: string,
    target: string,
    r: { source_language: string; unchanged: boolean; body: string },
  ): TranslationView {
    return {
      messageId,
      sourceLanguage: r.source_language,
      targetLanguage: target,
      sameLanguage: r.unchanged,
      text: r.unchanged ? original : r.body,
      original,
    };
  }
}
