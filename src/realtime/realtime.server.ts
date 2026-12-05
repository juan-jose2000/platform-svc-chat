import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import { CHAT_INSTANCE_ID } from './chat-events.js';
import { RealtimeHub } from './realtime-hub.js';
import type { HubSocket } from './realtime-hub.js';
import { REALTIME_SETTINGS } from './realtime.settings.js';
import type { RealtimeSettings } from './realtime.settings.js';
import { TicketStore } from './ticket-store.js';

/** Ruta del WebSocket dentro del servicio (desde fuera, por el gateway: /api/chat/ws). */
export const WS_PATH = '/ws';
/** Lo único que el cliente envía es un ping: cualquier otra cosa grande se corta (código 1009). */
const MAX_CLIENT_PAYLOAD = 1024;

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.destroy();
}

/**
 * Servidor de WebSocket del chat. Es SOLO de lectura: el cliente recibe eventos; escribir mensajes sigue siendo por
 * REST, con todas sus reglas (límites, bloqueos, menores). Así no existe un segundo camino de envío que proteger.
 * Se engancha al servidor HTTP con `attach` (main.ts): el `upgrade` no pasa por controladores ni guards de Nest.
 */
@Injectable()
export class RealtimeServer implements OnModuleDestroy {
  private readonly log = new Logger(RealtimeServer.name);
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_PAYLOAD,
  });
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(TicketStore) private readonly tickets: TicketStore,
    @Inject(RealtimeHub) private readonly hub: RealtimeHub,
    @Inject(REALTIME_SETTINGS) private readonly settings: RealtimeSettings,
    @Optional() @Inject(CHAT_INSTANCE_ID) private readonly instanceId?: string,
  ) {}

  attach(server: Server): void {
    server.on(
      'upgrade',
      (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        void this.handleUpgrade(req, socket, head);
      },
    );
    this.timer = setInterval(() => this.hub.sweep(), this.settings.heartbeatMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const client of this.wss.clients) client.terminate();
    this.wss.close();
  }

  private async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    socket.on('error', () => socket.destroy());
    let url: URL;
    try {
      url = new URL(req.url ?? '', 'http://localhost');
    } catch {
      return reject(socket, 400, 'Bad Request');
    }
    if (url.pathname !== WS_PATH) return reject(socket, 404, 'Not Found');
    if (!this.settings.enabled)
      return reject(socket, 503, 'Service Unavailable');
    // El ticket se canjea SIEMPRE (aunque algo falle después): es de un solo uso.
    let userId: string | null;
    try {
      userId = await this.tickets.consume(url.searchParams.get('ticket') ?? '');
    } catch (e) {
      this.log.error(`No se pudo canjear el ticket: ${(e as Error).message}`);
      return reject(socket, 503, 'Service Unavailable');
    }
    if (userId === null) return reject(socket, 401, 'Unauthorized');
    if (socket.destroyed) return; // el cliente se fue mientras se canjeaba
    this.wss.handleUpgrade(req, socket, head, (ws) =>
      this.onConnection(ws, userId),
    );
  }

  private onConnection(ws: WebSocket, userId: string): void {
    const conn: HubSocket = {
      alive: true,
      send: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      ping: () => ws.ping(),
      close: (code, reason) => ws.close(code, reason),
      terminate: () => ws.terminate(),
    };
    this.hub.add(userId, conn);
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('message', (raw: RawData) => {
      conn.alive = true;
      if (this.isPing(raw)) conn.send('{"type":"pong"}');
    });
    ws.on('close', () => this.hub.remove(userId, conn));
    ws.on('error', (e: Error) => {
      this.log.warn(`Error en una conexión: ${e.message}`);
      ws.terminate();
    });
    // Con el id (corto) de esta copia: permite ver a cuál se conectó cada cliente cuando hay varias.
    conn.send(
      JSON.stringify(
        this.instanceId === undefined
          ? { type: 'ready' }
          : { type: 'ready', instance: this.instanceId.slice(0, 8) },
      ),
    );
  }

  private isPing(raw: RawData): boolean {
    if (!Buffer.isBuffer(raw)) return false;
    try {
      const msg: unknown = JSON.parse(raw.toString('utf8'));
      return (
        typeof msg === 'object' &&
        msg !== null &&
        (msg as { type?: unknown }).type === 'ping'
      );
    } catch {
      return false;
    }
  }
}
