import { TextAssistant } from './text-assistant.js';
import type { TranslateInput, TranslateResult } from './text-assistant.js';

/** Para desarrollo y pruebas: sin red, sin costo, resultado predecible. */
export class FakeTextAssistant extends TextAssistant {
  async translate(input: TranslateInput): Promise<TranslateResult> {
    if (!/\p{L}/u.test(input.text)) {
      return {
        sourceLanguage: 'und',
        targetLanguage: input.targetLanguage,
        unchanged: true,
        translation: input.text,
      };
    }
    return {
      sourceLanguage: input.targetLanguage === 'en' ? 'es' : 'en',
      targetLanguage: input.targetLanguage,
      unchanged: false,
      translation: `[fake:${input.targetLanguage}] ${input.text}`,
    };
  }
}
