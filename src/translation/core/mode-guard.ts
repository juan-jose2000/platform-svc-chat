import { isAssistantEnabled } from './enabled.js';

/**
 * Impide arrancar en producción con el asistente de mentira (ASSISTANT_MODE=fake, que además es el valor por
 * omisión): las personas recibirían «traducciones» falsas sin ningún error visible.
 * ASSISTANT_ALLOW_FAKE=true lo permite de forma explícita, solo para entornos de prueba.
 * Con el asistente apagado (ASSISTANT_ENABLED=false) el modo no importa.
 */
export function assertAssistantModeSafe(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV !== 'production') return;
  if (!isAssistantEnabled(env)) return;
  const mode = (env.ASSISTANT_MODE ?? '').trim().toLowerCase() || 'fake';
  if (mode !== 'fake') return;
  if (env.ASSISTANT_ALLOW_FAKE === 'true') return;
  throw new Error(
    'ASSISTANT_MODE=fake no está permitido con NODE_ENV=production: usa ASSISTANT_MODE=anthropic ' +
      '(o ASSISTANT_ALLOW_FAKE=true solo en entornos de prueba)',
  );
}
