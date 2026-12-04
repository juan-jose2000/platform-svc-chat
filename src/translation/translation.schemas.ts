import { z } from 'zod';

/** Parámetros de POST /conversations/:id/messages/:messageId/translate. */
export const translateParamsSchema = z.object({
  id: z.string().uuid('Identificador de conversación inválido'),
  messageId: z
    .string()
    .regex(/^[0-9]{1,18}$/, 'Identificador de mensaje inválido'),
});
export type TranslateParams = z.infer<typeof translateParamsSchema>;
