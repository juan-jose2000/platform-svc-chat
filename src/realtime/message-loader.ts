import { DataSource } from 'typeorm';
import type { MessageView } from '../chat/chat.service.js';

/** Lee un mensaje por id (para entregárselo a quien está conectado a ESTA instancia). null si ya no existe. */
export type MessageLoader = (id: string) => Promise<MessageView | null>;

interface Row {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  created_at: Date | string;
}

export function dbMessageLoader(ds: DataSource): MessageLoader {
  return async (id) => {
    const rows: Row[] = await ds.query(
      'SELECT id::text AS id, conversation_id, sender_id, body, created_at FROM messages WHERE id = $1::bigint',
      [id],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      conversationId: r.conversation_id,
      senderId: r.sender_id,
      body: r.body,
      createdAt: (r.created_at instanceof Date
        ? r.created_at
        : new Date(r.created_at)
      ).toISOString(),
    };
  };
}
