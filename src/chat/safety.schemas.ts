import { z } from 'zod';

export const REPORT_REASONS = [
  'spam',
  'harassment',
  'inappropriate',
  'minor_safety',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** POST /conversations/:id/reports. Sin `messageId` se reporta la conversación entera. */
export const reportSchema = z
  .object({
    reason: z.enum(REPORT_REASONS),
    messageId: z
      .string()
      .regex(/^[0-9]{1,18}$/, 'Identificador de mensaje inválido')
      .optional(),
    details: z
      .string()
      .trim()
      .max(1000, 'Los detalles no pueden pasar de 1000 caracteres')
      .refine(
        (s) => !s.includes('\u0000'),
        'Los detalles contienen un carácter no permitido',
      )
      .optional(),
  })
  .strict();

export interface ReportInput {
  reason: ReportReason;
  messageId?: string | undefined;
  details?: string | undefined;
}
