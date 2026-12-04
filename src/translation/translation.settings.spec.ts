import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSLATE_DAILY_LIMIT,
  readTranslationSettings,
} from './translation.settings.js';
import { translateParamsSchema } from './translation.schemas.js';

describe('readTranslationSettings', () => {
  it('por omisión', () =>
    expect(readTranslationSettings({})).toEqual({
      dailyLimit: DEFAULT_TRANSLATE_DAILY_LIMIT,
    }));
  it('lee el valor', () =>
    expect(
      readTranslationSettings({ CHAT_TRANSLATE_DAILY_LIMIT: ' 50 ' }),
    ).toEqual({ dailyLimit: 50 }));
  it.each(['0', '-1', '1.5', 'abc', '100001'])('rechaza %s', (v) => {
    expect(() =>
      readTranslationSettings({ CHAT_TRANSLATE_DAILY_LIMIT: v }),
    ).toThrow('CHAT_TRANSLATE_DAILY_LIMIT');
  });
});

describe('translateParamsSchema', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('acepta uuid y número', () =>
    expect(
      translateParamsSchema.safeParse({ id, messageId: '42' }).success,
    ).toBe(true));
  it.each([
    { id: 'x', messageId: '1' },
    { id, messageId: 'abc' },
    { id, messageId: '1'.repeat(19) },
    { id, messageId: '-1' },
  ])('rechaza %#', (p) => {
    expect(translateParamsSchema.safeParse(p).success).toBe(false);
  });
});
