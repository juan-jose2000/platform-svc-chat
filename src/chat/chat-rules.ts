import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChatLimits } from '../common/chat-config.js';

const MINUTE = '1 minute';
const DAY = '24 hours';

/** Lo que verá quien se pasa de un límite. `retryAfterSeconds` es cuándo se libera un hueco en la ventana. */
export type LimitCode =
  | 'rate_limited_per_minute'
  | 'daily_message_limit'
  | 'daily_conversation_limit';

const LIMIT_MESSAGES: Record<LimitCode, string> = {
  rate_limited_per_minute:
    'Estás enviando mensajes muy rápido. Espera un momento e intenta de nuevo.',
  daily_message_limit:
    'Llegaste al límite de mensajes de hoy. Intenta de nuevo más tarde.',
  daily_conversation_limit:
    'Llegaste al límite de conversaciones nuevas de hoy. Intenta de nuevo más tarde.',
};

/**
 * Reglas de envío: bloqueos y límites. Se ejecutan DENTRO de la transacción que guarda el mensaje, después de
 * `lockSender`: el candado serializa a quien envía, así dos peticiones simultáneas no pueden pasarse del límite.
 *
 * Los límites son ventanas móviles contadas sobre las propias tablas (messages y conversations): no hay
 * contadores aparte que se desincronicen. Con `limits = null` no hay límites (pruebas); los bloqueos siempre rigen.
 */
export class ChatRules {
  constructor(private readonly limits: ChatLimits | null) {}

  /** Candado por remitente, hasta el final de la transacción. */
  async lockSender(m: EntityManager, senderId: string): Promise<void> {
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `chat:${senderId}`,
    ]);
  }

  /** La otra persona de una conversación de dos. */
  async otherMember(
    m: EntityManager,
    conversationId: string,
    me: string,
  ): Promise<string | null> {
    const rows: { user_id: string }[] = await m.query(
      'SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 LIMIT 1',
      [conversationId, me],
    );
    return rows[0]?.user_id ?? null;
  }

  /** Bloqueo en cualquier dirección. El mensaje es el mismo para quien bloqueó y para quien fue bloqueado. */
  async assertNotBlocked(
    m: EntityManager,
    a: string,
    b: string,
  ): Promise<void> {
    const rows: unknown[] = await m.query(
      `SELECT 1 FROM chat_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)
        LIMIT 1`,
      [a, b],
    );
    if (rows.length > 0) {
      throw new ForbiddenException({
        code: 'messaging_not_allowed',
        message: 'No puedes enviar mensajes en esta conversación',
      });
    }
  }

  /** Mensajes por minuto y por día de quien envía. */
  async assertCanSend(m: EntityManager, senderId: string): Promise<void> {
    if (!this.limits) return;
    await this.check(
      m,
      'messages',
      'sender_id',
      senderId,
      MINUTE,
      this.limits.messagesPerMinute,
      'rate_limited_per_minute',
    );
    await this.check(
      m,
      'messages',
      'sender_id',
      senderId,
      DAY,
      this.limits.dailyMessageLimit,
      'daily_message_limit',
    );
  }

  /** Conversaciones nuevas por día de quien las abre. */
  async assertCanOpen(m: EntityManager, senderId: string): Promise<void> {
    if (!this.limits) return;
    await this.check(
      m,
      'conversations',
      'created_by',
      senderId,
      DAY,
      this.limits.dailyNewConversations,
      'daily_conversation_limit',
    );
  }

  /**
   * Cuenta las filas de la ventana. Si ya hay `max`, el hueco se libera cuando la fila número `max` (contando desde
   * la más reciente) cumple la ventana: de ahí sale `retryAfterSeconds`. Los nombres de tabla y de columna son
   * literales de este archivo, nunca datos de la petición.
   */
  private async check(
    m: EntityManager,
    table: 'messages' | 'conversations',
    column: 'sender_id' | 'created_by',
    id: string,
    interval: string,
    max: number,
    code: LimitCode,
  ): Promise<void> {
    const rows: { n: number; retry: number | null }[] = await m.query(
      `SELECT (SELECT count(*)::int FROM ${table}
                WHERE ${column} = $1 AND created_at > clock_timestamp() - $2::interval) AS n,
              (SELECT ceil(EXTRACT(EPOCH FROM (created_at + $2::interval - clock_timestamp())))::int
                 FROM ${table}
                WHERE ${column} = $1 AND created_at > clock_timestamp() - $2::interval
                ORDER BY created_at DESC
               OFFSET $3::int - 1
                LIMIT 1) AS retry`,
      [id, interval, max],
    );
    const row = rows[0];
    if (!row || row.n < max) return;
    const retryAfterSeconds = Math.max(row.retry ?? 1, 1);
    throw new HttpException(
      { code, message: LIMIT_MESSAGES[code], retryAfterSeconds },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
