/**
 * ASSISTANT_ENABLED=true|false (por omisión true). Es el interruptor de emergencia: con false la traducción
 * responde 503 sin llamar al proveedor. Un valor desconocido impide arrancar, para que un error de escritura
 * no deje el interruptor sin efecto.
 */
export function isAssistantEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = (env.ASSISTANT_ENABLED ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error('ASSISTANT_ENABLED debe ser true o false');
}
