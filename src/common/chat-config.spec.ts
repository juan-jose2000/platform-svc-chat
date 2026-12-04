import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_MESSAGE_LENGTH,
  HARD_MAX_MESSAGE_LENGTH,
  readChatConfig,
} from './chat-config.js';

describe('readChatConfig', () => {
  it('sin variables: el profesor no abre conversaciones y el tope es 2000', () => {
    expect(readChatConfig({})).toEqual({
      teacherCanInitiate: false,
      maxMessageLength: DEFAULT_MAX_MESSAGE_LENGTH,
    });
  });

  it('variables vacías o en blanco cuentan como ausentes', () => {
    expect(
      readChatConfig({
        CHAT_TEACHER_CAN_INITIATE: '  ',
        CHAT_MAX_MESSAGE_LENGTH: '',
      }),
    ).toEqual({
      teacherCanInitiate: false,
      maxMessageLength: DEFAULT_MAX_MESSAGE_LENGTH,
    });
  });

  it.each([
    ['true', true],
    ['TRUE', true],
    [' false ', false],
    ['False', false],
  ])('CHAT_TEACHER_CAN_INITIATE=%s', (raw, expected) => {
    expect(
      readChatConfig({ CHAT_TEACHER_CAN_INITIATE: raw }).teacherCanInitiate,
    ).toBe(expected);
  });

  it.each(['1', 'yes', 'si', 'verdadero'])(
    'CHAT_TEACHER_CAN_INITIATE=%s es un error (no se adivina)',
    (raw) => {
      expect(() => readChatConfig({ CHAT_TEACHER_CAN_INITIATE: raw })).toThrow(
        'CHAT_TEACHER_CAN_INITIATE',
      );
    },
  );

  it('CHAT_MAX_MESSAGE_LENGTH acepta un entero entre 1 y el tope', () => {
    expect(
      readChatConfig({ CHAT_MAX_MESSAGE_LENGTH: '500' }).maxMessageLength,
    ).toBe(500);
    expect(
      readChatConfig({
        CHAT_MAX_MESSAGE_LENGTH: String(HARD_MAX_MESSAGE_LENGTH),
      }).maxMessageLength,
    ).toBe(HARD_MAX_MESSAGE_LENGTH);
  });

  it.each([
    '0',
    '-5',
    'abc',
    '12.5',
    '1e3',
    String(HARD_MAX_MESSAGE_LENGTH + 1),
  ])('CHAT_MAX_MESSAGE_LENGTH=%s es un error', (raw) => {
    expect(() => readChatConfig({ CHAT_MAX_MESSAGE_LENGTH: raw })).toThrow(
      'CHAT_MAX_MESSAGE_LENGTH',
    );
  });
});
