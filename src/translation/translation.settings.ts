export const TRANSLATION_SETTINGS = 'TRANSLATION_SETTINGS';

export interface TranslationSettings {
  /** Traducciones nuevas (llamadas al modelo) por persona en una ventana móvil de 24 horas. */
  dailyLimit: number;
}

export const DEFAULT_TRANSLATE_DAILY_LIMIT = 200;

/** CHAT_TRANSLATE_DAILY_LIMIT (1 a 100000). Un valor mal escrito impide arrancar. */
export function readTranslationSettings(
  env: Record<string, string | undefined> = process.env,
): TranslationSettings {
  const raw = env.CHAT_TRANSLATE_DAILY_LIMIT;
  if (raw === undefined || raw.trim() === '')
    return { dailyLimit: DEFAULT_TRANSLATE_DAILY_LIMIT };
  const text = raw.trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1 || n > 100_000) {
    throw new Error(
      `CHAT_TRANSLATE_DAILY_LIMIT debe ser un entero entre 1 y 100000 (valor recibido: «${raw}»)`,
    );
  }
  return { dailyLimit: n };
}
