import { Logger } from '@nestjs/common';
import {
  NotificationsClient,
  type ChatNotification,
} from './notifications-client.js';

export interface BoundedOptions {
  /** Envíos simultáneos como máximo. */
  maxInFlight: number;
  /** Avisos esperando turno como máximo; al llenarse se descarta el más viejo. */
  queueMax: number;
  /** Fallos seguidos que abren el cortacircuitos. */
  breakerFailures: number;
  /** Cuánto dura abierto el cortacircuitos (se descarta todo lo que llega). */
  breakerCooldownMs: number;
  /** Cada cuánto, como mucho, se registra un resumen de fallos y descartes. */
  summaryEveryMs: number;
}

const DEFAULTS: BoundedOptions = {
  maxInFlight: 20,
  queueMax: 200,
  breakerFailures: 5,
  breakerCooldownMs: 30_000,
  summaryEveryMs: 60_000,
};

function intFrom(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1)
    throw new Error(
      `${name} debe ser un entero positivo (valor recibido: «${raw}»)`,
    );
  return n;
}

export function readBoundedOptions(
  env: Record<string, string | undefined> = process.env,
): BoundedOptions {
  return {
    maxInFlight: intFrom(
      env,
      'NOTIFICATIONS_MAX_IN_FLIGHT',
      DEFAULTS.maxInFlight,
    ),
    queueMax: intFrom(env, 'NOTIFICATIONS_QUEUE_MAX', DEFAULTS.queueMax),
    breakerFailures: intFrom(
      env,
      'NOTIFICATIONS_BREAKER_FAILURES',
      DEFAULTS.breakerFailures,
    ),
    breakerCooldownMs: intFrom(
      env,
      'NOTIFICATIONS_BREAKER_COOLDOWN_MS',
      DEFAULTS.breakerCooldownMs,
    ),
    summaryEveryMs: DEFAULTS.summaryEveryMs,
  };
}

export interface BoundedStats {
  sent: number;
  failed: number;
  dropped: number;
}

/**
 * Protege al chat cuando `notifications` está lento o caído, sin esperar nunca a nadie:
 *  - como mucho `maxInFlight` envíos a la vez y `queueMax` esperando (al llenarse se descarta el más viejo);
 *  - cortacircuitos: tras `breakerFailures` fallos seguidos deja de intentar durante `breakerCooldownMs`
 *    y descarta lo que llegue;
 *  - NO reintenta: un aviso agrupado («3 mensajes nuevos») no es seguro de repetir, porque si el primer
 *    envío sí llegó pero la respuesta se perdió, el reintento inflaría el contador.
 * Perder un aviso es aceptable (el mensaje vive en la base de datos del chat). Los métodos nunca lanzan ni
 * rechazan: devuelven enseguida. Registra un resumen (solo cifras) cuando hubo fallos o descartes.
 */
export class BoundedNotificationsClient extends NotificationsClient {
  private readonly log = new Logger(BoundedNotificationsClient.name);
  private readonly queue: (() => Promise<void>)[] = [];
  private inFlight = 0;
  private failures = 0;
  private openUntil = 0;
  private lastSummary: number;
  private readonly total: BoundedStats = { sent: 0, failed: 0, dropped: 0 };
  private window: BoundedStats = { sent: 0, failed: 0, dropped: 0 };

  constructor(
    private readonly inner: NotificationsClient,
    private readonly opts: BoundedOptions = readBoundedOptions(),
    private readonly now: () => number = () => Date.now(),
  ) {
    super();
    this.lastSummary = this.now();
  }

  stats(): BoundedStats {
    return { ...this.total };
  }

  notify(notification: ChatNotification): Promise<void> {
    this.enqueue(() => this.inner.notify(notification));
    return Promise.resolve();
  }

  markReadByKey(userId: string, dedupeKey: string): Promise<void> {
    this.enqueue(() => this.inner.markReadByKey(userId, dedupeKey));
    return Promise.resolve();
  }

  private isOpen(): boolean {
    return this.now() < this.openUntil;
  }

  private count(kind: keyof BoundedStats, n = 1): void {
    this.total[kind] += n;
    this.window[kind] += n;
  }

  private enqueue(task: () => Promise<void>): void {
    if (this.isOpen()) {
      this.count('dropped');
      this.maybeSummary();
      return;
    }
    if (this.queue.length >= this.opts.queueMax) {
      this.queue.shift();
      this.count('dropped');
    }
    this.queue.push(task);
    this.pump();
  }

  private pump(): void {
    while (this.inFlight < this.opts.maxInFlight && this.queue.length > 0) {
      if (this.isOpen()) {
        this.count('dropped', this.queue.length);
        this.queue.length = 0;
        break;
      }
      const task = this.queue.shift()!;
      this.inFlight++;
      Promise.resolve()
        .then(task)
        .then(
          () => {
            this.failures = 0;
            this.count('sent');
          },
          () => {
            this.count('failed');
            this.failures++;
            if (this.failures >= this.opts.breakerFailures)
              this.openUntil = this.now() + this.opts.breakerCooldownMs;
          },
        )
        .finally(() => {
          this.inFlight--;
          this.maybeSummary();
          this.pump();
        });
    }
    this.maybeSummary();
  }

  private maybeSummary(): void {
    const w = this.window;
    if (w.failed + w.dropped === 0) return;
    if (this.now() - this.lastSummary < this.opts.summaryEveryMs) return;
    this.log.warn(
      `Notificaciones del chat en el último periodo: ${w.sent} enviadas, ${w.failed} fallidas, ${w.dropped} descartadas` +
        (this.isOpen() ? ' (cortacircuitos abierto)' : ''),
    );
    this.window = { sent: 0, failed: 0, dropped: 0 };
    this.lastSummary = this.now();
  }
}
