import { UUID_RE } from '@org/platform-lib-common';
import { z } from 'zod';

/** Parámetro de ruta o campo con un UUID. Se usa la misma expresión tolerante que la librería. */
export const uuidParam = z.string().regex(UUID_RE, 'Identificador inválido');

/** Cursor de paginación: el id (numérico) del último elemento recibido. */
const cursor = z.string().regex(/^[0-9]{1,18}$/, 'Cursor inválido');

/** Texto del mensaje: sin espacios sobrantes, no vacío, con tope y sin el carácter NUL (Postgres no lo admite en texto). */
function messageBody(max: number) {
  return z
    .string()
    .trim()
    .min(1, 'El mensaje no puede estar vacío')
    .max(max, `El mensaje no puede pasar de ${max} caracteres`)
    .refine(
      (s) => !s.includes('\u0000'),
      'El mensaje contiene un carácter no permitido',
    );
}

/** El tope de caracteres viene de CHAT_MAX_MESSAGE_LENGTH, por eso los esquemas se construyen con él. */
export function buildChatSchemas(maxMessageLength: number) {
  return {
    /** POST /conversations */
    startConversationSchema: z
      .object({ recipientId: uuidParam, body: messageBody(maxMessageLength) })
      .strict(),
    /** POST /conversations/:id/messages */
    sendMessageSchema: z
      .object({ body: messageBody(maxMessageLength) })
      .strict(),
  };
}

/** GET /conversations */
export const listConversationsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    before: cursor.optional(),
  })
  .strict();

/** GET /conversations/:id/messages */
export const listMessagesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: cursor.optional(),
  })
  .strict();

export interface StartConversationInput {
  recipientId: string;
  body: string;
}

export interface SendMessageInput {
  body: string;
}

export interface ListQuery {
  limit: number;
  before?: string | undefined;
}
