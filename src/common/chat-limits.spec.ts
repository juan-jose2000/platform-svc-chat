import { describe, expect, it } from 'vitest';
import { readChatLimits } from './chat-config.js';

describe('readChatLimits', () => {
  it('sin variables usa los valores por omisión (5 por minuto, 100 por día, 10 conversaciones)', () => {
    expect(readChatLimits({})).toEqual({
      messagesPerMinute: 5,
      dailyMessageLimit: 100,
      dailyNewConversations: 10,
    });
  });

  it('lee los tres valores del entorno', () => {
    expect(
      readChatLimits({
        CHAT_MESSAGES_PER_MINUTE: '2',
        CHAT_DAILY_MESSAGE_LIMIT: '50',
        CHAT_DAILY_NEW_CONVERSATIONS: '3',
      }),
    ).toEqual({
      messagesPerMinute: 2,
      dailyMessageLimit: 50,
      dailyNewConversations: 3,
    });
  });

  it('un valor vacío cuenta como no definido', () => {
    expect(
      readChatLimits({ CHAT_MESSAGES_PER_MINUTE: '  ' }).messagesPerMinute,
    ).toBe(5);
  });

  it.each(['0', '-1', 'abc', '1.5', '1e3', '100000000'])(
    'rechaza %j',
    (value) => {
      expect(() => readChatLimits({ CHAT_MESSAGES_PER_MINUTE: value })).toThrow(
        /CHAT_MESSAGES_PER_MINUTE/,
      );
      expect(() => readChatLimits({ CHAT_DAILY_MESSAGE_LIMIT: value })).toThrow(
        /CHAT_DAILY_MESSAGE_LIMIT/,
      );
      expect(() =>
        readChatLimits({ CHAT_DAILY_NEW_CONVERSATIONS: value }),
      ).toThrow(/CHAT_DAILY_NEW_CONVERSATIONS/);
    },
  );
});
