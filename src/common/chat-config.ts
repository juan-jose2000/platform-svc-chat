/** Token de inyección de la configuración del chat. */
export const CHAT_CONFIG = 'CHAT_CONFIG';

export interface ChatConfig {
  /** Si un profesor puede abrir una conversación con alguien que no es profesor (hoy solo la abre el alumno). */
  teacherCanInitiate: boolean;
  /** Caracteres máximos por mensaje. */
  maxMessageLength: number;
}

export const DEFAULT_MAX_MESSAGE_LENGTH = 2000;
/** Tope absoluto: la base de datos también lo exige (CHECK en messages.body). */
export const HARD_MAX_MESSAGE_LENGTH = 10_000;

type Env = Record<string, string | undefined>;

function readBoolean(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(
    `${name} debe ser «true» o «false» (valor recibido: «${raw}»)`,
  );
}

function readPositiveInt(
  env: Env,
  name: string,
  fallback: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const text = raw.trim();
  const value = Number(text);
  if (
    !/^\d+$/.test(text) ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  ) {
    throw new Error(
      `${name} debe ser un entero entre 1 y ${max} (valor recibido: «${raw}»)`,
    );
  }
  return value;
}

/**
 * Configuración del chat desde variables de entorno. Un valor mal escrito hace fallar el arranque:
 * mejor eso que ignorarlo en silencio. Los límites por minuto y por día y el interruptor de menores
 * llegan con las reglas (parte 4).
 */
export function readChatConfig(env: Env = process.env): ChatConfig {
  return {
    teacherCanInitiate: readBoolean(env, 'CHAT_TEACHER_CAN_INITIATE', false),
    maxMessageLength: readPositiveInt(
      env,
      'CHAT_MAX_MESSAGE_LENGTH',
      DEFAULT_MAX_MESSAGE_LENGTH,
      HARD_MAX_MESSAGE_LENGTH,
    ),
  };
}

/** Token de inyección de los límites de envío. */
export const CHAT_LIMITS = 'CHAT_LIMITS';

export interface ChatLimits {
  /** Mensajes por minuto de quien envía (ventana móvil de 1 minuto). */
  messagesPerMinute: number;
  /** Mensajes por día de quien envía (ventana móvil de 24 horas). */
  dailyMessageLimit: number;
  /** Conversaciones nuevas por día de quien las abre (ventana móvil de 24 horas). */
  dailyNewConversations: number;
}

export const DEFAULT_MESSAGES_PER_MINUTE = 5;
export const DEFAULT_DAILY_MESSAGE_LIMIT = 100;
export const DEFAULT_DAILY_NEW_CONVERSATIONS = 10;

/** Límites contra abuso desde variables de entorno. Un valor mal escrito hace fallar el arranque. */
export function readChatLimits(env: Env = process.env): ChatLimits {
  return {
    messagesPerMinute: readPositiveInt(
      env,
      'CHAT_MESSAGES_PER_MINUTE',
      DEFAULT_MESSAGES_PER_MINUTE,
      1000,
    ),
    dailyMessageLimit: readPositiveInt(
      env,
      'CHAT_DAILY_MESSAGE_LIMIT',
      DEFAULT_DAILY_MESSAGE_LIMIT,
      100_000,
    ),
    dailyNewConversations: readPositiveInt(
      env,
      'CHAT_DAILY_NEW_CONVERSATIONS',
      DEFAULT_DAILY_NEW_CONVERSATIONS,
      10_000,
    ),
  };
}

/** Token de inyección del interruptor de menores. */
export const CHAT_MINORS_ENABLED = 'CHAT_MINORS_ENABLED';

/**
 * CHAT_MINORS_ENABLED (por omisión true). Con false, si alguna de las dos personas no es adulta (o no se sabe su
 * edad) no se abre ni se envía nada; el historial se conserva. Un valor mal escrito impide arrancar, para que un
 * error de escritura no deje el interruptor sin efecto.
 */
export function readMinorsEnabled(env: Env = process.env): boolean {
  return readBoolean(env, 'CHAT_MINORS_ENABLED', true);
}
