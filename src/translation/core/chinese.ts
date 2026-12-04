/** Escritura del chino mandarín. El cantonés siempre se escribe en tradicional. */
export type ChineseScript = 'simplified' | 'traditional';

export const CHINESE_LANGUAGES: readonly string[] = ['cmn', 'yue'];

const HAN = /[㐀-䶿一-鿿豈-﫿]/u;

export function containsChinese(text: string): boolean {
  return HAN.test(text);
}

export function isChineseLanguage(code: string): boolean {
  return CHINESE_LANGUAGES.includes(code);
}

/** La escritura elegida por la persona; si no eligió, la de por defecto del mandarín. */
export function resolveChineseScript(
  requested: ChineseScript | null | undefined,
  defaultForMandarin: ChineseScript,
): ChineseScript {
  return requested ?? defaultForMandarin;
}

/** La regla de escritura solo se envía al modelo si el chino puede intervenir (en el destino o en el mensaje). */
export function needsChineseRule(targetLanguage: string, text = ''): boolean {
  return isChineseLanguage(targetLanguage) || containsChinese(text);
}
