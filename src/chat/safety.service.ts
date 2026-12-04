import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ReportInput } from './safety.schemas.js';

export interface BlockView {
  userId: string;
  createdAt: string;
}

function problem(
  code: string,
  message: string,
): { code: string; message: string } {
  return { code, message };
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** Bloquear y reportar. La identidad sale SIEMPRE del token; quien no participa en la conversación recibe 404. */
@Injectable()
export class SafetyService {
  constructor(@Inject(DataSource) private readonly ds: DataSource) {}

  /** Bloquea a otra persona. Repetirlo no hace nada (idempotente). */
  async block(userId: string, otherId: string): Promise<void> {
    const me = userId.toLowerCase();
    const other = otherId.toLowerCase();
    if (me === other)
      throw new BadRequestException(
        problem('cannot_block_yourself', 'No puedes bloquearte a ti mismo'),
      );
    await this.ds.query(
      'INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [me, other],
    );
  }

  /** Quita el bloqueo. Si no existía, no pasa nada. */
  async unblock(userId: string, otherId: string): Promise<void> {
    await this.ds.query(
      'DELETE FROM chat_blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [userId.toLowerCase(), otherId.toLowerCase()],
    );
  }

  /** A quién bloqueé yo (nunca quién me bloqueó a mí). */
  async listBlocks(userId: string): Promise<{ items: BlockView[] }> {
    const rows: { blocked_id: string; created_at: Date | string }[] =
      await this.ds.query(
        'SELECT blocked_id, created_at FROM chat_blocks WHERE blocker_id = $1 ORDER BY created_at DESC LIMIT 500',
        [userId.toLowerCase()],
      );
    return {
      items: rows.map((r) => ({
        userId: r.blocked_id,
        createdAt: iso(r.created_at),
      })),
    };
  }

  /**
   * Reporta un mensaje de la otra persona (o la conversación entera). Repetir el mismo reporte no duplica nada.
   * El reporte queda para revisión de moderación; no avisa a la persona reportada.
   */
  async report(
    userId: string,
    conversationId: string,
    input: ReportInput,
  ): Promise<{ reported: true }> {
    const me = userId.toLowerCase();
    const members: { user_id: string }[] = await this.ds.query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
      [conversationId],
    );
    // 404 y no 403: no se revela si la conversación existe para quien no participa en ella.
    if (!members.some((r) => r.user_id === me)) {
      throw new NotFoundException(
        problem('conversation_not_found', 'Conversación no encontrada'),
      );
    }
    let reportedUserId = members.find((r) => r.user_id !== me)?.user_id;

    if (input.messageId !== undefined) {
      const rows: { sender_id: string }[] = await this.ds.query(
        'SELECT sender_id FROM messages WHERE id = $1::bigint AND conversation_id = $2',
        [input.messageId, conversationId],
      );
      const sender = rows[0]?.sender_id;
      if (sender === undefined)
        throw new NotFoundException(
          problem('message_not_found', 'Mensaje no encontrado'),
        );
      if (sender === me)
        throw new BadRequestException(
          problem(
            'cannot_report_own_message',
            'No puedes reportar tus propios mensajes',
          ),
        );
      reportedUserId = sender;
    }
    if (reportedUserId === undefined)
      throw new NotFoundException(
        problem('conversation_not_found', 'Conversación no encontrada'),
      );

    await this.ds.query(
      `INSERT INTO message_reports (reporter_id, reported_user_id, conversation_id, message_id, reason, details)
       VALUES ($1, $2, $3, $4::bigint, $5, $6)
       ON CONFLICT DO NOTHING`,
      [
        me,
        reportedUserId,
        conversationId,
        input.messageId ?? null,
        input.reason,
        input.details ?? null,
      ],
    );
    return { reported: true };
  }
}
