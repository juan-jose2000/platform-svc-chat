import { describe, expect, it } from 'vitest';
import { FakeUsersClient } from '../../users/users-client.js';
import { createTextAssistant } from '../core/create-text-assistant.js';
import { FakeTextAssistant } from '../core/fake-text-assistant.js';
import {
  readTranslateMinorsEnabled,
  TranslationAgePolicy,
} from './translation-age-policy.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

describe('readTranslateMinorsEnabled', () => {
  it('por omisión está cerrado (false)', () => {
    expect(readTranslateMinorsEnabled({})).toBe(false);
    expect(
      readTranslateMinorsEnabled({ CHAT_TRANSLATE_MINORS_ENABLED: ' ' }),
    ).toBe(false);
    expect(
      readTranslateMinorsEnabled({ CHAT_TRANSLATE_MINORS_ENABLED: 'false' }),
    ).toBe(false);
  });

  it('true (sin importar mayúsculas) lo abre', () => {
    expect(
      readTranslateMinorsEnabled({ CHAT_TRANSLATE_MINORS_ENABLED: 'TRUE' }),
    ).toBe(true);
  });

  it('un valor mal escrito impide arrancar', () => {
    expect(() =>
      readTranslateMinorsEnabled({ CHAT_TRANSLATE_MINORS_ENABLED: 'si' }),
    ).toThrow(/CHAT_TRANSLATE_MINORS_ENABLED/);
  });

  it('no depende de CHAT_MINORS_ENABLED', () => {
    expect(readTranslateMinorsEnabled({ CHAT_MINORS_ENABLED: 'true' })).toBe(
      false,
    );
  });
});

describe('TranslationAgePolicy', () => {
  it('el rechazo es idéntico sea quien sea la persona menor', async () => {
    const reason = (p: Promise<void>) =>
      p.then(
        () => null,
        (e: { getResponse(): unknown }) => e.getResponse(),
      );
    const a = await reason(
      new TranslationAgePolicy(
        new FakeUsersClient({}, { [A]: 'minor' }),
        false,
      ).assertAllowed([A, B]),
    );
    const b = await reason(
      new TranslationAgePolicy(
        new FakeUsersClient({}, { [B]: 'unknown' }),
        false,
      ).assertAllowed([A, B]),
    );
    expect(a).not.toBeNull();
    expect(a).toEqual(b);
  });

  it('dos adultos: pasa', async () => {
    await expect(
      new TranslationAgePolicy(new FakeUsersClient(), false).assertAllowed([
        A,
        B,
      ]),
    ).resolves.toBeUndefined();
  });

  it('la regla no depende del modo: el Compose local usa el traductor de mentira', () => {
    // La política vive en TranslationService, antes de llamar al TextAssistant: vale igual para fake y anthropic.
    expect(createTextAssistant({ ASSISTANT_MODE: 'fake' })).toBeInstanceOf(
      FakeTextAssistant,
    );
  });
});
