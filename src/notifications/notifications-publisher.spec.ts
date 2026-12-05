import { describe, expect, it } from 'vitest';
import type { MessageView } from '../chat/chat.service.js';
import { NotificationsClient } from './notifications-client.js';
import type { ChatNotification } from './notifications-client.js';
import { NotificationsPublisher } from './notifications-publisher.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MSG: MessageView = {
  id: '7',
  conversationId: CONV,
  senderId: A,
  body: 'texto secreto de la persona',
  createdAt: '2026-12-05T00:00:00.000Z',
};

class RecordingClient extends NotificationsClient {
  notified: ChatNotification[] = [];
  read: { userId: string; dedupeKey: string }[] = [];
  failWith: Error | null = null;
  throwSync = false;
  notify(n: ChatNotification): Promise<void> {
    if (this.throwSync) throw new Error('sincrono');
    this.notified.push(n);
    return this.failWith ? Promise.reject(this.failWith) : Promise.resolve();
  }
  markReadByKey(userId: string, dedupeKey: string): Promise<void> {
    this.read.push({ userId, dedupeKey });
    return this.failWith ? Promise.reject(this.failWith) : Promise.resolve();
  }
}

const flush = () => new Promise((r) => setTimeout(r, 10));

describe('NotificationsPublisher', () => {
  it('avisa SOLO a quien recibe el mensaje, agrupado por conversación y sin el texto', () => {
    const client = new RecordingClient();
    new NotificationsPublisher(client).messageCreated(MSG, [A, B]);
    expect(client.notified).toEqual([
      {
        userId: B,
        type: 'chat.message',
        dedupeKey: `chat:${CONV}`,
        mode: 'aggregate',
        data: { conversationId: CONV, senderId: A },
      },
    ]);
    expect(JSON.stringify(client.notified)).not.toContain('secreto');
  });

  it('si el remitente aparece en mayúsculas o repetido, igual no se avisa a sí mismo y no duplica', () => {
    const client = new RecordingClient();
    new NotificationsPublisher(client).messageCreated(
      { ...MSG, senderId: A.toUpperCase() },
      [A, B, B.toUpperCase()],
    );
    expect(client.notified.map((n) => n.userId)).toEqual([B]);
  });

  it('si no hay destinatario (solo el remitente), no avisa a nadie', () => {
    const client = new RecordingClient();
    new NotificationsPublisher(client).messageCreated(MSG, [A]);
    expect(client.notified).toEqual([]);
  });

  it('al leer la conversación marca como leída la notificación de quien leyó', () => {
    const client = new RecordingClient();
    new NotificationsPublisher(client).conversationRead(CONV, B.toUpperCase());
    expect(client.read).toEqual([{ userId: B, dedupeKey: `chat:${CONV}` }]);
  });

  it('si notifications falla (rechazo o error síncrono), no lanza ni deja promesas sin atender', async () => {
    const client = new RecordingClient();
    client.failWith = new Error('503');
    const pub = new NotificationsPublisher(client);
    expect(() => pub.messageCreated(MSG, [A, B])).not.toThrow();
    expect(() => pub.conversationRead(CONV, B)).not.toThrow();
    client.throwSync = true;
    expect(() => pub.messageCreated(MSG, [A, B])).not.toThrow();
    await flush();
  });
});
