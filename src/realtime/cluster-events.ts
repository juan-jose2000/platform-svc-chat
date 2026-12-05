import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { MessageView } from '../chat/chat.service.js';
import type { ChatEvents } from './chat-events.js';
import { clusterPayloadSchema } from './event-transport.js';
import type { ClusterPayload, EventTransport } from './event-transport.js';
import type { MessageLoader } from './message-loader.js';
import type { RealtimeHub } from './realtime-hub.js';

/**
 * Eventos del chat repartidos entre TODAS las copias (instancias) de `chat`.
 *
 * - Quien está conectado a ESTA instancia lo recibe al instante, sin pasar por la red (igual que con una sola copia).
 * - A las demás instancias se les avisa por el canal compartido, con identificadores. La que tenga conectada a alguna de
 *   las personas lee el mensaje de la base de datos y se lo entrega.
 * - Si el canal compartido se cae, cada instancia sigue entregando lo suyo y, al volver, manda `resync` a sus clientes
 *   para que pidan por REST lo que pudieron perderse. El mensaje nunca se pierde: vive en la base de datos.
 *
 * Sin `transport` (CHAT_WS_CLUSTER_ENABLED=false) se comporta como antes: solo entrega a las conexiones locales.
 */
export class ClusterEvents
  implements ChatEvents, OnModuleInit, OnModuleDestroy
{
  private readonly log = new Logger(ClusterEvents.name);

  constructor(
    private readonly hub: RealtimeHub,
    private readonly transport: EventTransport | null,
    private readonly loadMessage: MessageLoader,
    readonly instanceId: string = randomUUID(),
  ) {}

  async onModuleInit(): Promise<void> {
    await this.transport?.start(
      (payload) => void this.handleRemote(payload),
      () => this.hub.broadcast({ type: 'resync' }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.transport?.stop();
  }

  messageCreated(message: MessageView, memberIds: string[]): void {
    this.hub.messageCreated(message, memberIds);
    this.publish({
      o: this.instanceId,
      t: 'm',
      c: message.conversationId,
      i: message.id,
      u: [...new Set(memberIds)],
    });
  }

  conversationRead(
    conversationId: string,
    readerId: string,
    otherId: string,
    readAt: string,
  ): void {
    this.hub.conversationRead(conversationId, readerId, otherId, readAt);
    this.publish({
      o: this.instanceId,
      t: 'r',
      c: conversationId,
      r: readerId,
      u: otherId,
      at: readAt,
    });
  }

  /** Lo que otra instancia contó por el canal. Nunca lanza: un evento raro no debe afectar a nadie. */
  async handleRemote(raw: unknown): Promise<void> {
    try {
      const parsed = clusterPayloadSchema.safeParse(raw);
      if (!parsed.success) {
        this.log.warn(
          'Evento de otra instancia con forma inesperada: se ignora',
        );
        return;
      }
      const p = parsed.data;
      if (p.o === this.instanceId) return; // el eco de lo que yo mismo publiqué
      if (p.t === 'r') {
        this.hub.conversationRead(p.c, p.r, p.u, p.at);
        return;
      }
      // Si ninguna de las personas está conectada aquí, no hace falta leer nada de la base de datos.
      if (!this.hub.hasAny(p.u)) return;
      const message = await this.loadMessage(p.i);
      if (message?.conversationId !== p.c) return; // ya no existe, o no es de esa conversación
      this.hub.messageCreated(message, p.u);
    } catch (e) {
      this.log.warn(
        `No se pudo procesar un evento de otra instancia: ${(e as Error).message}`,
      );
    }
  }

  private publish(payload: ClusterPayload): void {
    if (!this.transport) return;
    // Sin await: avisar a las demás copias nunca retrasa ni rompe la petición que ya se cumplió.
    this.transport.publish(payload).catch((e: unknown) => {
      this.log.warn(
        `No se pudo avisar a las demás instancias: ${(e as Error).message}`,
      );
    });
  }
}
