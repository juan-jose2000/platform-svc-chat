export type AssistantErrorCode =
  | 'assistant_unavailable'
  | 'assistant_refused'
  | 'assistant_bad_response'
  | 'assistant_misconfigured';

/** Error del asistente. Nunca incluye el texto de la persona en el mensaje. */
export class AssistantError extends Error {
  readonly code: AssistantErrorCode;
  readonly retryable: boolean;

  constructor(code: AssistantErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'AssistantError';
    this.code = code;
    this.retryable = retryable;
  }
}
