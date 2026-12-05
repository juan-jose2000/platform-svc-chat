import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestDataSource } from '../testing/db.js';
import type { ClusterPayload } from './event-transport.js';
import { PgEventTransport } from './pg-event-transport.js';
import type { PgTransportOptions } from './pg-event-transport.js';

const UUID = '11111111-1111-4111-8111-111111111111';
const payload = (o: string): ClusterPayload => ({
  o,
  t: 'm',
  c: UUID,
  i: '7',
  u: [UUID],
});

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms)
      throw new Error('Tiempo agotado esperando la condición');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('PgEventTransport (Postgres real, LISTEN/NOTIFY)', () => {
  let ds: DataSource;
  const open: PgEventTransport[] = [];

  /** Nombre único por transporte: así una prueba solo toca sus propias conexiones aunque otras corran a la vez. */
  const make = (opts: PgTransportOptions = {}) => {
    const name = `test-${randomUUID()}`;
    const t = new PgEventTransport(ds, { applicationName: name, ...opts });
    open.push(t);
    return { t, name };
  };

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  afterEach(async () => {
    await Promise.all(open.splice(0).map((t) => t.stop()));
  });
  afterAll(async () => {
    await ds.destroy();
  });

  it('lo que publica una instancia lo recibe la otra', async () => {
    const a = make().t;
    const b = make().t;
    const got: unknown[] = [];
    await a.start(
      () => undefined,
      () => undefined,
    );
    await b.start(
      (p) => got.push(p),
      () => undefined,
    );
    await a.publish(payload('copia-A'));
    await until(() => got.length === 1);
    expect(got[0]).toEqual(payload('copia-A'));
  });

  it('quien publica también recibe lo suyo (ClusterEvents lo ignora por el id de la instancia)', async () => {
    const a = make().t;
    const got: unknown[] = [];
    await a.start(
      (p) => got.push(p),
      () => undefined,
    );
    await a.publish(payload('copia-A'));
    await until(() => got.length === 1);
  });

  it('un aviso demasiado grande se rechaza al publicar', async () => {
    const a = make().t;
    await a.start(
      () => undefined,
      () => undefined,
    );
    await expect(a.publish({ ...payload('x'.repeat(8000)) })).rejects.toThrow(
      'demasiado grande',
    );
  });

  it('un aviso que no es JSON (de otro cliente) se ignora y el canal sigue funcionando', async () => {
    const a = make().t;
    const got: unknown[] = [];
    await a.start(
      (p) => got.push(p),
      () => undefined,
    );
    await ds.query(`SELECT pg_notify('chat_events', 'esto no es json')`);
    await a.publish(payload('copia-A'));
    await until(() => got.length === 1);
    expect(got).toHaveLength(1);
  });

  it('si la conexión de escucha se cae, reconecta, avisa con onReconnect y sigue recibiendo', async () => {
    const sender = make().t;
    const { t: listener, name } = make({ retryBaseMs: 50, retryMaxMs: 200 });
    const got: unknown[] = [];
    let reconnects = 0;
    await sender.start(
      () => undefined,
      () => undefined,
    );
    await listener.start(
      (p) => got.push(p),
      () => reconnects++,
    );

    // Se mata la conexión de escucha desde el servidor, como una caída de red o un reinicio de la base.
    await ds.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1',
      [name],
    );
    await until(() => reconnects === 1);

    await sender.publish(payload('copia-A'));
    await until(() => got.length === 1);
  });

  it('con la base inalcanzable, start NO lanza (reintenta) y stop lo limpia', async () => {
    const { t } = make({
      connectionString: 'postgres://nadie:nada@127.0.0.1:1/nada',
      retryBaseMs: 20,
      retryMaxMs: 40,
    });
    await expect(
      t.start(
        () => undefined,
        () => undefined,
      ),
    ).resolves.toBeUndefined();
    await new Promise((r) => setTimeout(r, 150)); // deja que reintente un par de veces
    await expect(t.stop()).resolves.toBeUndefined();
  });

  it('tras stop() no queda ninguna conexión de escucha abierta', async () => {
    const { t, name } = make();
    await t.start(
      () => undefined,
      () => undefined,
    );
    const before: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1',
      [name],
    );
    expect(before[0]?.n).toBe(1);
    await t.stop();
    await new Promise((r) => setTimeout(r, 100)); // el servidor tarda un instante en cerrar la sesión
    const after: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1',
      [name],
    );
    expect(after[0]?.n).toBe(0);
  });
});
