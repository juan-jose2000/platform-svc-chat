import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { TicketStore } from './ticket-store.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';

function make(maxTotal?: number) {
  const clock = { t: 1_000_000 };
  return { clock, store: new TicketStore(30_000, () => clock.t, maxTotal) };
}

describe('TicketStore', () => {
  it('un ticket sirve una sola vez', () => {
    const { store } = make();
    const t = store.issue(A);
    expect(store.consume(t)).toBe(A);
    expect(store.consume(t)).toBeNull();
  });

  it('un ticket vencido no sirve (y se consume)', () => {
    const { store, clock } = make();
    const t = store.issue(A);
    clock.t += 30_000;
    expect(store.consume(t)).toBeNull();
    expect(store.size).toBe(0);
  });

  it('justo antes de vencer sí sirve', () => {
    const { store, clock } = make();
    const t = store.issue(A);
    clock.t += 29_999;
    expect(store.consume(t)).toBe(A);
  });

  it('un ticket inventado o vacío no sirve', () => {
    const { store } = make();
    expect(store.consume('')).toBeNull();
    expect(store.consume('inventado')).toBeNull();
  });

  it('los tickets son distintos, largos y de caracteres seguros para una URL', () => {
    const { store } = make();
    const a = store.issue(A);
    const b = store.issue(A);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('cada ticket es de su persona', () => {
    const { store } = make();
    const ta = store.issue(A);
    const tb = store.issue(B);
    expect(store.consume(tb)).toBe(B);
    expect(store.consume(ta)).toBe(A);
  });

  it('pedir más de 5 descarta el más antiguo de esa persona, no el de otra', () => {
    const { store } = make();
    const mine = Array.from({ length: 6 }, () => store.issue(A));
    const other = store.issue(B);
    expect(store.consume(mine[0]!)).toBeNull();
    expect(store.consume(mine[5]!)).toBe(A);
    expect(store.consume(other)).toBe(B);
  });

  it('al emitir se limpian los vencidos', () => {
    const { store, clock } = make();
    store.issue(A);
    store.issue(B);
    clock.t += 31_000;
    store.issue(A);
    expect(store.size).toBe(1);
  });

  it('con el tope global lleno responde 503', () => {
    const { store } = make(2);
    store.issue(A);
    store.issue(B);
    expect(() => store.issue('22222222-2222-4222-8222-222222222222')).toThrow(
      ServiceUnavailableException,
    );
  });
});
