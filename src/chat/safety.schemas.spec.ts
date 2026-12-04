import { describe, expect, it } from 'vitest';
import { reportSchema } from './safety.schemas.js';

describe('reportSchema', () => {
  it('acepta solo el motivo', () => {
    expect(reportSchema.parse({ reason: 'spam' })).toEqual({ reason: 'spam' });
  });

  it('acepta mensaje y detalles, y recorta los espacios de los detalles', () => {
    expect(
      reportSchema.parse({
        reason: 'harassment',
        messageId: '42',
        details: '  me insulta  ',
      }),
    ).toEqual({
      reason: 'harassment',
      messageId: '42',
      details: 'me insulta',
    });
  });

  it.each(['spam', 'harassment', 'inappropriate', 'minor_safety', 'other'])(
    'acepta el motivo %s',
    (reason) => {
      expect(reportSchema.safeParse({ reason }).success).toBe(true);
    },
  );

  it('rechaza un motivo que no está en la lista', () => {
    expect(reportSchema.safeParse({ reason: 'porque_si' }).success).toBe(false);
  });

  it('exige el motivo', () => {
    expect(reportSchema.safeParse({}).success).toBe(false);
  });

  it('rechaza campos de más (esquema estricto)', () => {
    expect(
      reportSchema.safeParse({ reason: 'spam', reportedUserId: 'x' }).success,
    ).toBe(false);
  });

  it.each(['abc', '1.5', '-1', '', '1234567890123456789'])(
    'rechaza messageId %j',
    (messageId) => {
      expect(
        reportSchema.safeParse({ reason: 'spam', messageId }).success,
      ).toBe(false);
    },
  );

  it('rechaza detalles de más de 1000 caracteres y acepta 1000', () => {
    expect(
      reportSchema.safeParse({ reason: 'spam', details: 'x'.repeat(1001) })
        .success,
    ).toBe(false);
    expect(
      reportSchema.safeParse({ reason: 'spam', details: 'x'.repeat(1000) })
        .success,
    ).toBe(true);
  });

  it('rechaza el carácter NUL en los detalles (Postgres no lo admite en texto)', () => {
    expect(
      reportSchema.safeParse({ reason: 'spam', details: 'a\u0000b' }).success,
    ).toBe(false);
  });
});
