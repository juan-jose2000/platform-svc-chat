import { Logger } from '@nestjs/common';
import { AssistantError } from './assistant-error.js';
import { parseTranslation } from './parse.js';
import { buildTranslatePrompt } from './prompts.js';
import { TextAssistant } from './text-assistant.js';
import type { TranslateInput, TranslateResult } from './text-assistant.js';

export interface AnthropicSettings {
  apiKey: string;
  model: string;
  /** Valor del encabezado anthropic-version. */
  version: string;
  baseUrl: string;
  /** Incluye el razonamiento adaptativo del modelo: no lo pongas muy bajo. */
  maxTokens: number;
  timeoutMs: number;
  effort: 'low' | 'medium' | 'high';
  retries: number;
  retryDelayMs: number;
}

/** Reintentos ante una respuesta del modelo que no se puede interpretar. */
const BAD_RESPONSE_RETRIES = 1;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Haiku por la API de mensajes, con fetch (sin SDK). Haiku no admite temperature/top_p/top_k: no se envían.
 * El razonamiento queda adaptativo (por defecto) con effort bajo. Nunca se registra el texto de la persona.
 */
export class AnthropicTextAssistant extends TextAssistant {
  private readonly log = new Logger(AnthropicTextAssistant.name);
  private readonly settings: AnthropicSettings;
  private readonly fetchFn: typeof fetch;

  constructor(settings: AnthropicSettings, fetchFn: typeof fetch = fetch) {
    super();
    this.settings = settings;
    this.fetchFn = fetchFn;
  }

  async translate(input: TranslateInput): Promise<TranslateResult> {
    const p = buildTranslatePrompt(input);
    for (let attempt = 0; ; attempt++) {
      try {
        const raw = await this.complete(p.system, p.user);
        return parseTranslation(raw, input.text, input.targetLanguage);
      } catch (e) {
        // Una respuesta mal formada es ocasional (el modelo no es determinista): se reintenta una vez. El rechazo del
        // proveedor y los fallos de red no se reintentan aquí (los de red ya tienen sus propios reintentos).
        if (
          e instanceof AssistantError &&
          e.code === 'assistant_bad_response' &&
          attempt < BAD_RESPONSE_RETRIES
        ) {
          this.log.warn(`Respuesta no válida, se reintenta (${e.message})`);
          continue;
        }
        throw e;
      }
    }
  }

  private async complete(system: string, user: string): Promise<string> {
    const s = this.settings;
    const body = JSON.stringify({
      model: s.model,
      max_tokens: s.maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: s.effort },
    });
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(`${s.baseUrl}/v1/messages`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'anthropic-version': s.version,
            authorization: `Bearer ${s.apiKey}`,
          },
          body,
          signal: AbortSignal.timeout(s.timeoutMs),
        });
      } catch {
        this.log.warn(`Sin respuesta del proveedor (intento ${attempt + 1})`);
        if (attempt < s.retries) {
          await sleep(s.retryDelayMs * 2 ** attempt);
          continue;
        }
        throw new AssistantError(
          'assistant_unavailable',
          'No se pudo contactar al proveedor',
          true,
        );
      }
      if (res.ok) return this.readText(res);

      const info = await res.json().catch(() => null);
      const errType = (info as { error?: { type?: unknown } } | null)?.error
        ?.type;
      this.log.warn(
        `Proveedor respondió ${res.status} ${typeof errType === 'string' ? errType : ''} request=${res.headers.get('request-id') ?? '-'}`,
      );
      const transient = res.status === 429 || res.status >= 500;
      if (transient && attempt < s.retries) {
        await sleep(s.retryDelayMs * 2 ** attempt);
        continue;
      }
      if (transient)
        throw new AssistantError(
          'assistant_unavailable',
          'Proveedor no disponible',
          true,
        );
      throw new AssistantError(
        'assistant_misconfigured',
        `Proveedor rechazó la solicitud (${res.status})`,
      );
    }
  }

  private async readText(res: Response): Promise<string> {
    const json = (await res.json().catch(() => null)) as {
      stop_reason?: unknown;
      content?: unknown;
    } | null;
    if (!json || typeof json !== 'object') {
      throw new AssistantError(
        'assistant_bad_response',
        'Respuesta del proveedor no válida',
      );
    }
    if (json.stop_reason === 'refusal')
      throw new AssistantError(
        'assistant_refused',
        'El proveedor rechazó la solicitud',
      );
    if (json.stop_reason === 'max_tokens') {
      throw new AssistantError(
        'assistant_bad_response',
        'Respuesta cortada por límite de tokens',
      );
    }
    if (!Array.isArray(json.content)) {
      throw new AssistantError(
        'assistant_bad_response',
        'Respuesta del proveedor sin contenido',
      );
    }
    return json.content
      .filter((b): b is { type: 'text'; text: string } => {
        const x = b as { type?: unknown; text?: unknown };
        return x?.type === 'text' && typeof x.text === 'string';
      })
      .map((b) => b.text)
      .join('');
  }
}
