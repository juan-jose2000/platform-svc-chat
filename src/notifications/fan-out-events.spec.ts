import { describe, expect, it } from 'vitest';
import type { MessageView } from '../chat/chat.service.js';
import type { ChatEvents } from '../realtime/chat-events.js';
import { FanOutChatEvents } from './fan-out-events.js';

const MSG: MessageView = {
  id: '7',
  conversationId: 'c1',
  senderId: 'a',
  body: 'x',
  createdAt: '2026-12-05T00:00:00.000Z',
};

function recorder(failing = false) {
  const calls: string[] = [];
  const events: ChatEvents = {
    messageCreated: (m, ids) => {
      calls.push(`m:${m.id}:${ids.join(',')}`);
      if (failing) throw new Error('roto');
    },
    conversationRead: (c, r, o, at) => {
      calls.push(`r:${c}:${r}:${o}:${at}`);
      if (failing) throw new Error('roto');
    },
  };
  return { calls, events };
}

describe('FanOutChatEvents', () => {
  it('reparte los dos tipos de evento a todos los destinos, en orden', () => {
    const a = recorder();
    const b = recorder();
    const fan = new FanOutChatEvents([a.events, b.events]);
    fan.messageCreated(MSG, ['a', 'b']);
    fan.conversationRead('c1', 'a', 'b', 'T');
    expect(a.calls).toEqual(['m:7:a,b', 'r:c1:a:b:T']);
    expect(b.calls).toEqual(a.calls);
  });

  it('un destino que lanza no afecta a los demás ni lanza hacia afuera', () => {
    const bad = recorder(true);
    const good = recorder();
    const fan = new FanOutChatEvents([bad.events, good.events]);
    expect(() => fan.messageCreated(MSG, ['a', 'b'])).not.toThrow();
    expect(() => fan.conversationRead('c1', 'a', 'b', 'T')).not.toThrow();
    expect(good.calls).toHaveLength(2);
  });
});
