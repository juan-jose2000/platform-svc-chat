import { AssistantError } from './assistant-error.js';
import { TextAssistant } from './text-assistant.js';
import type { TranslateResult } from './text-assistant.js';

/** Asistente apagado: nunca llama a ningún proveedor; el servicio lo responde como 503. */
export class DisabledTextAssistant extends TextAssistant {
  translate(): Promise<TranslateResult> {
    return Promise.reject(
      new AssistantError(
        'assistant_unavailable',
        'Asistente desactivado (ASSISTANT_ENABLED=false)',
        false,
      ),
    );
  }
}
