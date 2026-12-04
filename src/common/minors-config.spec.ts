import { describe, expect, it } from 'vitest';
import { readMinorsEnabled } from './chat-config.js';

describe('readMinorsEnabled', () => {
  it('por omisión el chat está abierto a menores', () => {
    expect(readMinorsEnabled({})).toBe(true);
    expect(readMinorsEnabled({ CHAT_MINORS_ENABLED: '  ' })).toBe(true);
  });

  it('lee true y false sin importar mayúsculas ni espacios', () => {
    expect(readMinorsEnabled({ CHAT_MINORS_ENABLED: 'true' })).toBe(true);
    expect(readMinorsEnabled({ CHAT_MINORS_ENABLED: ' FALSE ' })).toBe(false);
  });

  it('un valor mal escrito impide arrancar (no deja el interruptor sin efecto)', () => {
    expect(() => readMinorsEnabled({ CHAT_MINORS_ENABLED: 'no' })).toThrow(
      /CHAT_MINORS_ENABLED/,
    );
    expect(() => readMinorsEnabled({ CHAT_MINORS_ENABLED: '0' })).toThrow(
      /CHAT_MINORS_ENABLED/,
    );
  });
});
