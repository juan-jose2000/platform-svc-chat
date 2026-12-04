import type { ChineseScript } from './chinese.js';

export interface TranslateInput {
  text: string;
  /** Idioma nativo de quien va a leer la traducción. */
  targetLanguage: string;
  /** Escritura del mandarín para el resultado. */
  chineseScript: ChineseScript;
}

export interface TranslateResult {
  /** Idioma detectado del mensaje («und» si no tiene palabras). */
  sourceLanguage: string;
  targetLanguage: string;
  /** true si el mensaje ya estaba en el idioma de destino (o no tiene palabras): no se tradujo. */
  unchanged: boolean;
  translation: string;
}

/** Asistente de texto genérico: no conoce conversaciones, personas ni cuotas. */
export abstract class TextAssistant {
  abstract translate(input: TranslateInput): Promise<TranslateResult>;
}
