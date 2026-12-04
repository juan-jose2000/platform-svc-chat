import { AnthropicTextAssistant } from './anthropic-text-assistant.js';
import type { AnthropicSettings } from './anthropic-text-assistant.js';
import { DisabledTextAssistant } from './disabled-text-assistant.js';
import { isAssistantEnabled } from './enabled.js';
import { FakeTextAssistant } from './fake-text-assistant.js';
import type { TextAssistant } from './text-assistant.js';

function int(
  value: string | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${name} debe ser un entero >= 0`);
  return n;
}

/**
 * ASSISTANT_MODE=fake|anthropic (por omisión fake).
 * Con anthropic, ANTHROPIC_API_KEY es obligatoria: si falta, el servicio no arranca.
 * Un mensaje del chat puede llegar a 2000 caracteres: el tope de tokens por omisión es mayor que el de las clases.
 */
export function createTextAssistant(
  env: NodeJS.ProcessEnv = process.env,
): TextAssistant {
  // Interruptor de emergencia: apagado, no se exige clave ni se valida el resto de la configuración.
  if (!isAssistantEnabled(env)) return new DisabledTextAssistant();

  const mode = env.ASSISTANT_MODE ?? 'fake';
  if (mode === 'fake') return new FakeTextAssistant();
  if (mode !== 'anthropic')
    throw new Error(`ASSISTANT_MODE desconocido: ${mode}`);

  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey)
    throw new Error(
      'ANTHROPIC_API_KEY es obligatoria con ASSISTANT_MODE=anthropic',
    );
  const effort = env.ASSISTANT_EFFORT ?? 'low';
  if (effort !== 'low' && effort !== 'medium' && effort !== 'high') {
    throw new Error('ASSISTANT_EFFORT debe ser low, medium o high');
  }
  const settings: AnthropicSettings = {
    apiKey,
    model: env.ASSISTANT_MODEL ?? 'claude-haiku-5-5',
    version: env.ANTHROPIC_VERSION ?? '2026-10-21',
    baseUrl: (env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(
      /\/+$/,
      '',
    ),
    maxTokens: int(env.ASSISTANT_MAX_TOKENS, 3000, 'ASSISTANT_MAX_TOKENS'),
    timeoutMs: int(env.ASSISTANT_TIMEOUT_MS, 15000, 'ASSISTANT_TIMEOUT_MS'),
    effort,
    retries: int(env.ASSISTANT_RETRIES, 1, 'ASSISTANT_RETRIES'),
    retryDelayMs: int(
      env.ASSISTANT_RETRY_DELAY_MS,
      300,
      'ASSISTANT_RETRY_DELAY_MS',
    ),
  };
  return new AnthropicTextAssistant(settings);
}
