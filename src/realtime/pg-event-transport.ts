import { Logger } from '@nestjs/common';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import type { ClusterPayload, EventTransport } from './event-transport.js';

export const CLUSTER_CHANNEL = 'chat_events';
/** NOTIFY admite menos de 8000 bytes; los avisos llevan solo identificadores (unos 200). */
const MAX_PAYLOAD_BYTES = 7900;

export interface PgTransportOptions {
  /** Conexión a la base para escuchar. Por omisión, la misma del DataSource. Debe ser DIRECTA (no por PgBouncer en modo transacción). */
  connectionString?: string;
  retryBaseMs?: number;
  retryMaxMs?: number;
  /** Nombre de la conexión en Postgres (pg_stat_activity), útil para vigilarla. */
  applicationName?: string;
}

/**
 * Canal entre instancias con LISTEN/NOTIFY de Postgres. Escuchar exige una conexión propia y permanente (las del pool se
 * prestan y se devuelven); publicar usa el pool normal con pg_notify. Si la conexión de escucha se cae, reintenta con
 * espera creciente y, al volver, avisa con `onReconnect` (se pudieron perder avisos mientras tanto).
 */
export class PgEventTransport implements EventTransport {
  private readonly log = new Logger(PgEventTransport.name);
  private readonly connectionString: string | undefined;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly applicationName: string;
  private client: Client | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private attempt = 0;
  private needsResync = false;
  private onPayload: (payload: unknown) => void = () => undefined;
  private onReconnect: () => void = () => undefined;

  constructor(
    private readonly ds: DataSource,
    opts: PgTransportOptions = {},
  ) {
    this.connectionString =
      opts.connectionString ??
      (ds.options as { url?: string }).url ??
      process.env.DATABASE_URL;
    this.retryBaseMs = opts.retryBaseMs ?? 1000;
    this.retryMaxMs = opts.retryMaxMs ?? 30_000;
    this.applicationName = opts.applicationName ?? 'chat-events';
  }

  async start(
    onPayload: (payload: unknown) => void,
    onReconnect: () => void,
  ): Promise<void> {
    this.onPayload = onPayload;
    this.onReconnect = onReconnect;
    this.stopped = false;
    await this.connect();
  }

  async publish(payload: ClusterPayload): Promise<void> {
    const text = JSON.stringify(payload);
    if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES)
      throw new Error('El aviso es demasiado grande para el canal');
    await this.ds.query('SELECT pg_notify($1, $2)', [CLUSTER_CHANNEL, text]);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const c = this.client;
    this.client = null;
    if (c) {
      c.removeAllListeners();
      c.on('error', () => undefined);
      await c.end().catch(() => undefined);
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    if (!this.connectionString) {
      this.log.warn(
        'Sin URL de base de datos para escuchar: el canal entre instancias queda desactivado',
      );
      return;
    }
    const c = new Client({
      connectionString: this.connectionString,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
      application_name: this.applicationName,
    });
    let dead = false;
    const onDead = (e?: Error): void => {
      if (dead) return;
      dead = true;
      if (this.client === c) this.client = null;
      c.removeAllListeners();
      c.on('error', () => undefined);
      c.end().catch(() => undefined);
      if (this.stopped) return;
      this.needsResync = true;
      this.scheduleReconnect(e);
    };
    c.on('error', onDead);
    c.on('end', () => onDead());
    c.on('notification', (msg) => {
      if (msg.channel !== CLUSTER_CHANNEL || msg.payload === undefined) return;
      try {
        this.onPayload(JSON.parse(msg.payload));
      } catch {
        this.log.warn('Aviso de otra instancia que no es JSON: se ignora');
      }
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${CLUSTER_CHANNEL}`);
    } catch (e) {
      onDead(e as Error);
      return;
    }
    if (this.stopped) {
      onDead();
      return;
    }
    this.client = c;
    this.attempt = 0;
    if (this.needsResync) {
      this.needsResync = false;
      this.log.log('Canal entre instancias restablecido');
      this.onReconnect();
    }
  }

  private scheduleReconnect(e?: Error): void {
    const delay = Math.min(
      this.retryMaxMs,
      this.retryBaseMs * 2 ** this.attempt,
    );
    this.attempt++;
    this.log.warn(
      `Canal entre instancias caído${e ? ` (${e.message})` : ''}; reintento en ${delay} ms`,
    );
    this.timer = setTimeout(() => void this.connect(), delay);
    this.timer.unref();
  }
}
