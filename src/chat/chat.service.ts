import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import {
  CHAT_CONFIG,
  CHAT_LIMITS,
  CHAT_MINORS_ENABLED,
  type ChatConfig,
  type ChatLimits,
} from '../common/chat-config.js';
import { TeachersClient } from '../teachers/teachers-client.js';
import { UsersClient, type DisplayNames } from '../users/users-client.js';
import { ChatPolicy } from './chat-policy.js';
import { CHAT_EVENTS } from '../realtime/chat-events.js';
import type { ChatEvents } from '../realtime/chat-events.js';
import { ChatRules } from './chat-rules.js';
import type { ListQuery } from './chat.schemas.js';

/** Máximo de caracteres del mensaje que se muestra como vista previa en la lista. */
export const PREVIEW_LENGTH = 200;

export type MemberRole = 'student' | 'teacher';

export interface MessageView {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  otherUserId: string;
  /** Nombre visible de la otra persona según users; null si no tiene o si users no respondió. */
  otherDisplayName: string | null;
  unreadCount: number;
  lastMessage: {
    id: string;
    senderId: string;
    body: string;
    createdAt: string;
  };
}

export interface Page<T> {
  items: T[];
  /** Pásalo como `before` para pedir la página siguiente; null si ya no hay más. */
  nextBefore: string | null;
}

export interface StartedConversation {
  conversation: { id: string; otherUserId: string };
  message: MessageView;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  created_at: Date | string;
}

interface ConversationRow {
  conversation_id: string;
  other_user_id: string;
  other_role: MemberRole;
  last_id: string;
  last_sender_id: string;
  last_body: string;
  last_created_at: Date | string;
  unread_count: number;
}

interface NewConversationRoles {
  creator: MemberRole;
  recipient: MemberRole;
}

/** Clave única de una pareja: los dos ids en minúsculas, ordenados. Garantiza UNA conversación por pareja. */
export function pairKey(a: string, b: string): string {
  return [a.toLowerCase(), b.toLowerCase()].sort().join(':');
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

function toMessage(row: MessageRow): MessageView {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    body: row.body,
    createdAt: iso(row.created_at),
  };
}

/**
 * Conversaciones y mensajes. La identidad sale SIEMPRE del token (nunca del cuerpo) y quien no participa
 * en una conversación recibe 404, igual que si no existiera.
 */
@Injectable()
export class ChatService {
  private readonly log = new Logger(ChatService.name);
  private readonly rules: ChatRules;
  private readonly policy: ChatPolicy;

  /**
   * Sin `limits` no hay topes de envío (pruebas); los bloqueos entre personas siempre rigen.
   * Sin `minorsEnabled` el chat está abierto a menores (el valor por omisión del interruptor).
   */
  constructor(
    @Inject(DataSource) private readonly ds: DataSource,
    @Inject(TeachersClient) private readonly teachers: TeachersClient,
    @Inject(UsersClient) private readonly users: UsersClient,
    @Inject(CHAT_CONFIG) private readonly config: ChatConfig,
    @Optional() @Inject(CHAT_LIMITS) limits?: ChatLimits,
    @Optional() @Inject(CHAT_MINORS_ENABLED) minorsEnabled?: boolean,
    @Optional() @Inject(CHAT_EVENTS) private readonly events?: ChatEvents,
  ) {
    this.rules = new ChatRules(limits ?? null);
    this.policy = new ChatPolicy(users, minorsEnabled ?? true);
  }

  /**
   * Escribe a otra persona: usa la conversación de la pareja si ya existe o la crea con este primer mensaje.
   * Quien abre una conversación nueva solo puede dirigirse a un profesor DISPONIBLE (perfil activo en teachers).
   * La excepción, con CHAT_TEACHER_CAN_INITIATE=true, es un profesor que escribe a un alumno.
   */
  async start(
    user: CurrentUserData,
    recipient: string,
    body: string,
  ): Promise<StartedConversation> {
    const senderId = user.id.toLowerCase();
    const recipientId = recipient.toLowerCase();
    if (senderId === recipientId) {
      throw new BadRequestException(
        problem('cannot_message_yourself', 'No puedes escribirte a ti mismo'),
      );
    }

    const key = pairKey(senderId, recipientId);
    const existingId = await this.findByKey(this.ds.manager, key);
    // La consulta a teachers va ANTES de la transacción: no se mantiene una transacción abierta esperando a otro servicio.
    const roles =
      existingId === null
        ? await this.rolesForNewConversation(user, recipientId)
        : null;

    // La consulta de edad a users va ANTES de la transacción, como la de teachers.
    await this.policy.assertAllowed(senderId, recipientId);

    const started = await this.ds.transaction(async (m) => {
      // Primero el candado del remitente: los límites se cuentan con él, y dos peticiones a la vez no se los saltan.
      await this.rules.lockSender(m, senderId);
      await this.rules.assertNotBlocked(m, senderId, recipientId);
      await this.rules.assertCanSend(m, senderId);
      let conversationId = existingId;
      if (conversationId === null) {
        if (roles === null)
          throw new Error('Faltan los roles de la conversación nueva');
        await this.rules.assertCanOpen(m, senderId);
        conversationId = await this.createConversation(
          m,
          key,
          senderId,
          recipientId,
          roles,
        );
      }
      const message = await this.insertMessage(
        m,
        conversationId,
        senderId,
        body,
      );
      return {
        conversation: { id: conversationId, otherUserId: recipientId },
        message,
      };
    });
    this.notify((e) =>
      e.messageCreated(started.message, [senderId, recipientId]),
    );
    return started;
  }

  async send(
    userId: string,
    conversationId: string,
    body: string,
  ): Promise<MessageView> {
    const me = userId.toLowerCase();
    if (this.policy.restrictsMinors) {
      // Quien no participa recibe 404 antes de que se consulte nada a users.
      await this.requireMember(this.ds.manager, conversationId, me);
      const other = await this.rules.otherMember(
        this.ds.manager,
        conversationId,
        me,
      );
      if (other !== null) await this.policy.assertAllowed(me, other);
    }
    const { message, otherId } = await this.ds.transaction(async (m) => {
      await this.requireMember(m, conversationId, me);
      await this.rules.lockSender(m, me);
      const other = await this.rules.otherMember(m, conversationId, me);
      if (other !== null) await this.rules.assertNotBlocked(m, me, other);
      await this.rules.assertCanSend(m, me);
      return {
        message: await this.insertMessage(m, conversationId, me, body),
        otherId: other,
      };
    });
    this.notify((e) =>
      e.messageCreated(message, otherId === null ? [me] : [me, otherId]),
    );
    return message;
  }

  /** Mensajes de una conversación, del más NUEVO al más antiguo. */
  async listMessages(
    userId: string,
    conversationId: string,
    q: ListQuery,
  ): Promise<Page<MessageView>> {
    await this.requireMember(
      this.ds.manager,
      conversationId,
      userId.toLowerCase(),
    );
    const rows: MessageRow[] = await this.ds.query(
      `SELECT id::text AS id, conversation_id, sender_id, body, created_at
         FROM messages
        WHERE conversation_id = $1 AND ($2::bigint IS NULL OR id < $2::bigint)
        ORDER BY id DESC
        LIMIT $3`,
      [conversationId, q.before ?? null, q.limit + 1],
    );
    const items = rows.slice(0, q.limit).map(toMessage);
    const last = items[items.length - 1];
    return {
      items,
      nextBefore: rows.length > q.limit && last ? last.id : null,
    };
  }

  /** Mis conversaciones, la de mensaje más reciente primero. */
  async listConversations(
    userId: string,
    q: ListQuery,
  ): Promise<Page<ConversationSummary>> {
    const me = userId.toLowerCase();
    const rows: ConversationRow[] = await this.ds.query(
      `SELECT c.id AS conversation_id,
              other.user_id AS other_user_id,
              other.role AS other_role,
              lm.id::text AS last_id,
              lm.sender_id AS last_sender_id,
              left(lm.body, ${PREVIEW_LENGTH}) AS last_body,
              lm.created_at AS last_created_at,
              (SELECT count(*)::int FROM messages m
                WHERE m.conversation_id = c.id
                  AND m.sender_id <> $1
                  AND (me.last_read_at IS NULL OR m.created_at > me.last_read_at)) AS unread_count
         FROM conversation_members me
         JOIN conversations c ON c.id = me.conversation_id
         JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1
         JOIN LATERAL (SELECT id, sender_id, body, created_at
                         FROM messages
                        WHERE conversation_id = c.id
                        ORDER BY id DESC
                        LIMIT 1) lm ON true
        WHERE me.user_id = $1
          AND ($2::bigint IS NULL OR lm.id < $2::bigint)
        ORDER BY lm.id DESC
        LIMIT $3`,
      [me, q.before ?? null, q.limit + 1],
    );
    const page = rows.slice(0, q.limit);
    const names = await this.namesFor(
      page.map((r) => r.other_user_id),
      page
        .filter((r) => r.other_role === 'teacher')
        .map((r) => r.other_user_id),
    );
    const items = page.map((r): ConversationSummary => ({
      id: r.conversation_id,
      otherUserId: r.other_user_id,
      otherDisplayName: names[r.other_user_id] ?? null,
      unreadCount: r.unread_count,
      lastMessage: {
        id: r.last_id,
        senderId: r.last_sender_id,
        body: r.last_body,
        createdAt: iso(r.last_created_at),
      },
    }));
    const last = items[items.length - 1];
    return {
      items,
      nextBefore: rows.length > q.limit && last ? last.lastMessage.id : null,
    };
  }

  /** Marca como leída la conversación (para quien llama). */
  async markRead(
    userId: string,
    conversationId: string,
  ): Promise<{ lastReadAt: string }> {
    // El UPDATE va dentro de un WITH para que devuelva siempre filas, sea cual sea la versión del controlador de la base de datos.
    const rows: { last_read_at: Date | string }[] = await this.ds.query(
      `WITH u AS (
         UPDATE conversation_members SET last_read_at = clock_timestamp()
          WHERE conversation_id = $1 AND user_id = $2
          RETURNING last_read_at)
       SELECT last_read_at FROM u`,
      [conversationId, userId.toLowerCase()],
    );
    const row = rows[0];
    if (!row)
      throw new NotFoundException(
        problem('conversation_not_found', 'Conversación no encontrada'),
      );
    const lastReadAt = iso(row.last_read_at);
    if (this.events) {
      const me = userId.toLowerCase();
      const other = await this.rules.otherMember(
        this.ds.manager,
        conversationId,
        me,
      );
      if (other !== null)
        this.notify((e) =>
          e.conversationRead(conversationId, me, other, lastReadAt),
        );
    }
    return { lastReadAt };
  }

  /** Avisa al tiempo real DESPUÉS de guardar. Un fallo aquí nunca debe romper la petición que ya se cumplió. */
  private notify(fn: (events: ChatEvents) => void): void {
    if (!this.events) return;
    try {
      fn(this.events);
    } catch (e) {
      this.log.warn(
        `No se pudo publicar el evento en tiempo real: ${(e as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------------------------------

  private async rolesForNewConversation(
    user: CurrentUserData,
    recipientId: string,
  ): Promise<NewConversationRoles> {
    if (await this.teachers.isAvailable(recipientId))
      return { creator: 'student', recipient: 'teacher' };
    if (user.role === 'teacher' && this.config.teacherCanInitiate)
      return { creator: 'teacher', recipient: 'student' };
    // Mismo mensaje para «no existe», «no es profesor» y «no está activo»: no se revela cuál de los tres es.
    throw new NotFoundException(
      problem(
        'recipient_not_available',
        'Esa persona no está disponible para recibir mensajes',
      ),
    );
  }

  private async findByKey(
    m: EntityManager,
    key: string,
  ): Promise<string | null> {
    const rows: { id: string }[] = await m.query(
      'SELECT id FROM conversations WHERE pair_key = $1',
      [key],
    );
    return rows[0]?.id ?? null;
  }

  /** Crea la conversación y sus dos participantes. Si otra petición la creó a la vez, usa esa (sin duplicar). */
  private async createConversation(
    m: EntityManager,
    key: string,
    creatorId: string,
    recipientId: string,
    roles: NewConversationRoles,
  ): Promise<string> {
    const created: { id: string }[] = await m.query(
      `INSERT INTO conversations (kind, pair_key, created_by)
       VALUES ('student_teacher', $1, $2)
       ON CONFLICT (pair_key) DO NOTHING
       RETURNING id`,
      [key, creatorId],
    );
    const id = created[0]?.id;
    if (id === undefined) {
      const winner = await this.findByKey(m, key);
      if (winner === null)
        throw new Error('La conversación no existe tras el conflicto');
      return winner;
    }
    await m.query(
      `INSERT INTO conversation_members (conversation_id, user_id, role)
       VALUES ($1::uuid, $2::uuid, $3), ($1::uuid, $4::uuid, $5)`,
      [id, creatorId, roles.creator, recipientId, roles.recipient],
    );
    return id;
  }

  private async requireMember(
    m: EntityManager,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const rows: unknown[] = await m.query(
      'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, userId],
    );
    // 404 y no 403: no se revela si la conversación existe para quien no participa en ella.
    if (rows.length === 0)
      throw new NotFoundException(
        problem('conversation_not_found', 'Conversación no encontrada'),
      );
  }

  /** Guarda el mensaje y da por leída la conversación para quien lo envía. */
  private async insertMessage(
    m: EntityManager,
    conversationId: string,
    senderId: string,
    body: string,
  ): Promise<MessageView> {
    const rows: MessageRow[] = await m.query(
      `INSERT INTO messages (conversation_id, sender_id, body, created_at)
       VALUES ($1, $2, $3, clock_timestamp())
       RETURNING id::text AS id, conversation_id, sender_id, body, created_at`,
      [conversationId, senderId, body],
    );
    const row = rows[0];
    if (!row) throw new Error('El mensaje no se guardó');
    await m.query(
      'UPDATE conversation_members SET last_read_at = clock_timestamp() WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, senderId],
    );
    return toMessage(row);
  }

  /**
   * Los nombres son un adorno: si users no responde, la lista sale igual, sin nombres. Los profesores
   * (`teacherIds`) muestran su nombre PÚBLICO de teachers, el mismo del listado y de la reserva; si teachers falla o
   * no tiene nombre, caen al de users. Nunca lanza por teachers. Las dos consultas van en paralelo.
   */
  private async namesFor(
    ids: string[],
    teacherIds: string[] = [],
  ): Promise<DisplayNames> {
    if (ids.length === 0) return {};
    const [fromUsers, fromTeachers] = await Promise.all([
      this.userNames(ids),
      teacherIds.length > 0
        ? this.publicNames(teacherIds)
        : Promise.resolve<DisplayNames>({}),
    ]);
    const out: DisplayNames = { ...fromUsers };
    for (const id of teacherIds) {
      const name = fromTeachers[id.toLowerCase()];
      if (name) out[id] = name;
    }
    return out;
  }

  private async userNames(ids: string[]): Promise<DisplayNames> {
    try {
      return await this.users.getDisplayNames(ids);
    } catch (e) {
      if (!(e instanceof ServiceUnavailableException)) throw e;
      this.log.warn(
        'users no respondió: la lista de conversaciones sale sin nombres',
      );
      return {};
    }
  }

  private async publicNames(teacherIds: string[]): Promise<DisplayNames> {
    try {
      return await this.teachers.getDisplayNames(teacherIds);
    } catch (e) {
      this.log.warn(
        `teachers no respondió: los profesores salen con el nombre de users (${(e as Error).message})`,
      );
      return {};
    }
  }
}
