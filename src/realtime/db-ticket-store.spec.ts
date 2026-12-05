import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDataSource, resetDb } from '../testing/db.js';
import {
  DbTicketStore,
  hashTicket,
  MAX_TICKETS_PER_USER,
} from './ticket-store.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';

describe('DbTicketStore (base de datos real)', () => {
  let ds: DataSource;
  let store: DbTicketStore;
  const count = async (
    where = 'true',
    args: unknown[] = [],
  ): Promise<number> => {
    const r: { n: number }[] = await ds.query(
      `SELECT count(*)::int AS n FROM ws_tickets WHERE ${where}`,
      args,
    );
    return r[0]?.n ?? 0;
  };

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
    store = new DbTicketStore(ds, 30);
  });

  it('un ticket sirve una sola vez', async () => {
    const t = await store.issue(A);
    expect(await store.consume(t)).toBe(A);
    expect(await store.consume(t)).toBeNull();
  });

  it('dos canjes SIMULTÁNEOS del mismo ticket: solo uno pasa', async () => {
    const t = await store.issue(A);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => store.consume(t)),
    );
    expect(results.filter((r) => r === A)).toHaveLength(1);
    expect(results.filter((r) => r === null)).toHaveLength(5);
  });

  it('un ticket vencido no sirve (y se consume)', async () => {
    const t = await store.issue(A);
    await ds.query(
      `UPDATE ws_tickets SET expires_at = now() - interval '1 second'`,
    );
    expect(await store.consume(t)).toBeNull();
    expect(await count()).toBe(0);
  });

  it('vence según el reloj de la base: un ticket de 30 s vale ahora y vencerá en ~30 s', async () => {
    await store.issue(A);
    const r: { secs: number }[] = await ds.query(
      'SELECT EXTRACT(EPOCH FROM (expires_at - now()))::float AS secs FROM ws_tickets',
    );
    expect(r[0]!.secs).toBeGreaterThan(25);
    expect(r[0]!.secs).toBeLessThanOrEqual(30);
  });

  it('un ticket inventado, vacío o enorme no sirve', async () => {
    expect(await store.consume('inventado')).toBeNull();
    expect(await store.consume('')).toBeNull();
    expect(await store.consume('x'.repeat(5000))).toBeNull();
  });

  it('se guarda solo el hash: el ticket en claro no está en la tabla', async () => {
    const t = await store.issue(A);
    expect(await count('ticket_hash = $1', [t])).toBe(0);
    expect(await count('ticket_hash = $1', [hashTicket(t)])).toBe(1);
    expect(hashTicket(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('los tickets son distintos, largos y de caracteres seguros para una URL', async () => {
    const a = await store.issue(A);
    const b = await store.issue(A);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('cada ticket es de su persona', async () => {
    const ta = await store.issue(A);
    const tb = await store.issue(B);
    expect(await store.consume(tb)).toBe(B);
    expect(await store.consume(ta)).toBe(A);
  });

  it('pedir más de 5 descarta los más antiguos de esa persona, no los de otra', async () => {
    const mine: string[] = [];
    for (let i = 0; i < MAX_TICKETS_PER_USER + 1; i++)
      mine.push(await store.issue(A));
    const other = await store.issue(B);
    expect(await count('user_id = $1', [A])).toBe(MAX_TICKETS_PER_USER);
    expect(await store.consume(mine[0]!)).toBeNull();
    expect(await store.consume(mine[MAX_TICKETS_PER_USER]!)).toBe(A);
    expect(await store.consume(other)).toBe(B);
  });

  it('al emitir se limpian los vencidos de todos', async () => {
    await store.issue(A);
    await store.issue(B);
    await ds.query(
      `UPDATE ws_tickets SET expires_at = now() - interval '1 second'`,
    );
    await store.issue(A);
    expect(await count()).toBe(1);
  });

  it('VARIAS COPIAS: un ticket pedido en una instancia se canjea en otra', async () => {
    const instanciaA = new DbTicketStore(ds, 30);
    const instanciaB = new DbTicketStore(ds, 30);
    const t = await instanciaA.issue(A);
    expect(await instanciaB.consume(t)).toBe(A);
    expect(await instanciaA.consume(t)).toBeNull();
  });
});
