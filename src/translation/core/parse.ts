import { AssistantError } from './assistant-error.js';
import type { TranslateResult } from './text-assistant.js';

const CODE = /^[a-z]{2,3}$/;
const MAX_TRANSLATION = 8000;

const CHINESE_CODES = new Set(['cmn', 'yue', 'zh']);
/** Mismo idioma, tratando las variedades de chino como una sola familia. */
const sameLanguage = (a: string, b: string): boolean =>
  a === b || (CHINESE_CODES.has(a) && CHINESE_CODES.has(b));

const bad = () =>
  new AssistantError(
    'assistant_bad_response',
    'Respuesta del asistente no válida',
  );

function extractJson(raw: string): unknown {
  let s = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  if (fence?.[1] !== undefined) s = fence[1];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw bad();
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch {
    throw bad();
  }
}

/**
 * Valida la respuesta del modelo. El destino es siempre el idioma pedido (no el que diga el modelo).
 * Si no cambió, el texto devuelto es siempre el original.
 */
export function parseTranslation(
  raw: string,
  original: string,
  targetLanguage: string,
): TranslateResult {
  const o = extractJson(raw);
  if (typeof o !== 'object' || o === null) throw bad();
  const {
    sourceLanguage,
    targetLanguage: modelTarget,
    unchanged,
    translation,
  } = o as Record<string, unknown>;
  if (typeof unchanged !== 'boolean') throw bad();
  const code = (v: unknown): string =>
    typeof v === 'string' && CODE.test(v) ? v : 'und';

  if (unchanged) {
    // Sin cambios, el texto devuelto es el original; no se exige un código válido (con una URL, el modelo puede escribir «none»).
    const source = code(sourceLanguage);
    // «Sin cambios» con un idioma de origen distinto al de destino es contradictorio (devolvería el original como traducción).
    if (source !== 'und' && !sameLanguage(source, targetLanguage)) throw bad();
    return {
      sourceLanguage: source,
      targetLanguage,
      unchanged: true,
      translation: original,
    };
  }

  if (typeof sourceLanguage !== 'string' || !CODE.test(sourceLanguage))
    throw bad();
  // El destino que diga el modelo tiene que ser el pedido; otra cosa es un error del modelo.
  if (
    typeof modelTarget !== 'string' ||
    !sameLanguage(modelTarget, targetLanguage)
  )
    throw bad();
  if (typeof translation !== 'string') throw bad();
  const t = translation.trim();
  if (t.length === 0 || t.length > MAX_TRANSLATION) throw bad();
  // Traducir de un idioma a sí mismo no es traducir: se devuelve el original en vez de una paráfrasis.
  if (sameLanguage(sourceLanguage, targetLanguage)) {
    return {
      sourceLanguage,
      targetLanguage,
      unchanged: true,
      translation: original,
    };
  }
  return { sourceLanguage, targetLanguage, unchanged: false, translation: t };
}
