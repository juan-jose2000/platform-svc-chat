import { platformEnvFromEnv } from '../../common/platform-env.js';
import { isAssistantEnabled } from './enabled.js';

/**
 * Impide arrancar fuera de local con el asistente de mentira (ASSISTANT_MODE=fake, que además es el valor por
 * omisión): las personas recibirían «traducciones» falsas sin ningún error visible.
 * - Solo se acepta con PLATFORM_ENV=local; en staging y production se rechaza siempre.
 * - Con NODE_ENV=production hace falta además ASSISTANT_ALLOW_FAKE=true.
 * Con el asistente apagado (ASSISTANT_ENABLED=false) el modo no importa.
 */
export function assertAssistantModeSafe(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!isAssistantEnabled(env)) return;
  const mode = (env.ASSISTANT_MODE ?? '').trim().toLowerCase() || 'fake';
  if (mode !== 'fake') return;
  if (platformEnvFromEnv(env) !== 'local') {
    throw new Error(
      'ASSISTANT_MODE=fake solo se permite con PLATFORM_ENV=local: usa ASSISTANT_MODE=anthropic',
    );
  }
  if (env.NODE_ENV !== 'production') return;
  if (env.ASSISTANT_ALLOW_FAKE === 'true') return;
  throw new Error(
    'ASSISTANT_MODE=fake no está permitido con NODE_ENV=production: usa ASSISTANT_MODE=anthropic ' +
      '(o ASSISTANT_ALLOW_FAKE=true, solo con PLATFORM_ENV=local)',
  );
}
