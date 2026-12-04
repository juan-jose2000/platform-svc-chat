import { describe, expect, it } from 'vitest';
import {
  buildChatSchemas,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  uuidParam,
} from './chat.schemas.js';

const ID = '22222222-2222-4222-8222-222222222222';
const { startConversationSchema, sendMessageSchema } = buildChatSchemas(50);

describe('startConversationSchema', () => {
  it('acepta destinatario y mensaje, y recorta los espacios del mensaje', () => {
    const parsed = startConversationSchema.parse({
      recipientId: ID,
      body: '  Hola, ¿das clases de chino?  ',
    });
    expect(parsed).toEqual({
      recipientId: ID,
      body: 'Hola, ¿das clases de chino?',
    });
  });

  it.each([
    ['sin destinatario', { body: 'Hola' }],
    [
      'destinatario que no es UUID',
      { recipientId: 'no-es-uuid', body: 'Hola' },
    ],
    ['sin mensaje', { recipientId: ID }],
    ['mensaje vacío', { recipientId: ID, body: '' }],
    ['mensaje solo de espacios', { recipientId: ID, body: '   \n  ' }],
    ['mensaje que no es texto', { recipientId: ID, body: 42 }],
    ['mensaje con el carácter NUL', { recipientId: ID, body: 'Ho\u0000la' }],
    [
      'mensaje más largo que el tope',
      { recipientId: ID, body: 'a'.repeat(51) },
    ],
    ['campo desconocido', { recipientId: ID, body: 'Hola', senderId: ID }],
  ])('rechaza %s', (_name, input) => {
    expect(startConversationSchema.safeParse(input).success).toBe(false);
  });

  it('el tope cuenta el mensaje ya recortado: 50 caracteres exactos pasan', () => {
    expect(
      startConversationSchema.safeParse({
        recipientId: ID,
        body: ` ${'a'.repeat(50)} `,
      }).success,
    ).toBe(true);
  });
});

describe('sendMessageSchema', () => {
  it('acepta un mensaje', () => {
    expect(sendMessageSchema.parse({ body: 'Gracias' })).toEqual({
      body: 'Gracias',
    });
  });

  it.each([
    ['vacío', {}],
    ['en blanco', { body: ' ' }],
    ['demasiado largo', { body: 'a'.repeat(51) }],
    ['con campo desconocido', { body: 'Hola', conversationId: ID }],
  ])('rechaza un cuerpo %s', (_name, input) => {
    expect(sendMessageSchema.safeParse(input).success).toBe(false);
  });
});

describe('uuidParam', () => {
  it('acepta un UUID y rechaza otras cosas', () => {
    expect(uuidParam.safeParse(ID).success).toBe(true);
    expect(uuidParam.safeParse('123').success).toBe(false);
  });
});

describe('consultas de listado', () => {
  it('conversaciones: por omisión 20 y sin cursor', () => {
    expect(listConversationsQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it('mensajes: por omisión 50; el límite llega como texto y se convierte', () => {
    expect(listMessagesQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(
      listMessagesQuerySchema.parse({ limit: '10', before: '123' }),
    ).toEqual({ limit: 10, before: '123' });
  });

  it.each([
    ['límite 0', { limit: '0' }],
    ['límite que no es número', { limit: 'abc' }],
    ['límite decimal', { limit: '2.5' }],
    ['cursor con letras', { before: '12a' }],
    ['cursor negativo', { before: '-1' }],
    ['cursor demasiado largo', { before: '1'.repeat(19) }],
    ['campo desconocido', { page: '2' }],
  ])('rechaza %s', (_name, input) => {
    expect(listMessagesQuerySchema.safeParse(input).success).toBe(false);
    expect(listConversationsQuerySchema.safeParse(input).success).toBe(false);
  });

  it('los topes: conversaciones 50, mensajes 100', () => {
    expect(
      listConversationsQuerySchema.safeParse({ limit: '50' }).success,
    ).toBe(true);
    expect(
      listConversationsQuerySchema.safeParse({ limit: '51' }).success,
    ).toBe(false);
    expect(listMessagesQuerySchema.safeParse({ limit: '100' }).success).toBe(
      true,
    );
    expect(listMessagesQuerySchema.safeParse({ limit: '101' }).success).toBe(
      false,
    );
  });
});
