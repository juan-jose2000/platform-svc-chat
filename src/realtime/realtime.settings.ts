export const REALTIME_SETTINGS = 'REALTIME_SETTINGS';

export interface RealtimeSettings {
  /** Interruptor del tiempo real. Apagado: no se entregan tickets ni se aceptan conexiones; el chat por REST sigue igual. */
  enabled: boolean;
  /** Vigencia de un ticket de conexión. */
  ticketTtlSeconds: number;
  /** Conexiones simultáneas por persona (varias pestañas). Al pasarse, se cierra la más antigua. */
  maxConnectionsPerUser: number;
  /** Cada cuánto se verifica que las conexiones sigan vivas. */
  heartbeatMs: number;
  /** Reparto de eventos entre varias copias de `chat` (LISTEN/NOTIFY). Con una sola copia no hace falta, pero no estorba. */
  clusterEnabled: boolean;
}

type Env = Record<string, string | undefined>;

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new Error(
    `${name} debe ser «true» o «false» (valor recibido: «${raw}»)`,
  );
}

function int(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const text = raw.trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(
      `${name} debe ser un entero entre ${min} y ${max} (valor recibido: «${raw}»)`,
    );
  }
  return n;
}

/** Un valor mal escrito impide arrancar. */
export function readRealtimeSettings(env: Env = process.env): RealtimeSettings {
  return {
    enabled: bool(env, 'CHAT_WS_ENABLED', true),
    ticketTtlSeconds: int(env, 'CHAT_WS_TICKET_TTL_SECONDS', 30, 1, 300),
    maxConnectionsPerUser: int(
      env,
      'CHAT_WS_MAX_CONNECTIONS_PER_USER',
      5,
      1,
      50,
    ),
    heartbeatMs: int(env, 'CHAT_WS_HEARTBEAT_MS', 30_000, 1000, 300_000),
    // En las pruebas (NODE_ENV=test) arranca apagado: no abre conexiones de escucha que nadie cerraría.
    clusterEnabled: bool(
      env,
      'CHAT_WS_CLUSTER_ENABLED',
      env.NODE_ENV !== 'test',
    ),
  };
}
