import {
  BoundedNotificationsClient,
  readBoundedOptions,
  type BoundedOptions,
} from './bounded-notifications-client.js';
import {
  NotificationsClient,
  type ChatNotification,
} from './notifications-client.js';

/** Cliente de pruebas: cada envío queda pendiente hasta que la prueba lo resuelve o lo hace fallar. */
class FakeInner extends NotificationsClient {
  readonly started: string[] = [];
  private readonly pending: { ok: () => void; fail: () => void }[] = [];
  async notify(n: ChatNotification): Promise<void> {
    this.started.push(n.userId);
    await new Promise<void>((ok, fail) =>
      this.pending.push({ ok, fail: () => fail(new Error('x')) }),
    );
  }
  async markReadByKey(): Promise<void> {}
  resolveNext(): void {
    this.pending.shift()?.ok();
  }
  failNext(): void {
    this.pending.shift()?.fail();
  }
}

const opts = (o: Partial<BoundedOptions> = {}): BoundedOptions => ({
  maxInFlight: 2,
  queueMax: 3,
  breakerFailures: 3,
  breakerCooldownMs: 1000,
  summaryEveryMs: 60_000,
  ...o,
});

const note = (userId: string): ChatNotification => ({
  userId,
  type: 'chat.message',
  dedupeKey: 'chat:c1',
  mode: 'aggregate',
  data: { conversationId: 'c1', senderId: 's' },
});

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('BoundedNotificationsClient', () => {
  it('limita los envíos simultáneos y respeta el orden', async () => {
    const inner = new FakeInner();
    const c = new BoundedNotificationsClient(inner, opts());
    for (const u of ['a', 'b', 'c', 'd']) void c.notify(note(u));
    await tick();
    expect(inner.started).toEqual(['a', 'b']);
    inner.resolveNext();
    await tick();
    expect(inner.started).toEqual(['a', 'b', 'c']);
  });

  it('con la cola llena descarta el aviso más viejo', async () => {
    const inner = new FakeInner();
    const c = new BoundedNotificationsClient(
      inner,
      opts({ maxInFlight: 1, queueMax: 2 }),
    );
    for (const u of ['1', '2', '3', '4']) void c.notify(note(u));
    await tick();
    expect(c.stats().dropped).toBe(1); // el «2» se descartó
    inner.resolveNext();
    await tick();
    inner.resolveNext();
    await tick();
    inner.resolveNext();
    await tick();
    expect(inner.started).toEqual(['1', '3', '4']);
  });

  it('nunca lanza ni rechaza, aunque el envío falle', async () => {
    const inner = new FakeInner();
    const c = new BoundedNotificationsClient(inner, opts());
    await expect(c.notify(note('a'))).resolves.toBeUndefined();
    await tick();
    inner.failNext();
    await tick();
    expect(c.stats().failed).toBe(1);
  });

  it('tras varios fallos seguidos abre el cortacircuitos y descarta sin llamar', async () => {
    let t = 0;
    const inner = new FakeInner();
    const c = new BoundedNotificationsClient(
      inner,
      opts({ maxInFlight: 1 }),
      () => t,
    );
    for (let i = 0; i < 3; i++) {
      void c.notify(note(`f${i}`));
      await tick();
      inner.failNext();
      await tick();
    }
    void c.notify(note('durante'));
    await tick();
    expect(inner.started).not.toContain('durante');
    expect(c.stats().dropped).toBe(1);

    t += 1001; // pasó el enfriamiento
    void c.notify(note('despues'));
    await tick();
    expect(inner.started).toContain('despues');
    inner.resolveNext();
    await tick();
    expect(c.stats().sent).toBe(1);
  });

  it('un éxito reinicia la cuenta de fallos', async () => {
    const inner = new FakeInner();
    const c = new BoundedNotificationsClient(inner, opts({ maxInFlight: 1 }));
    for (const outcome of ['fail', 'fail', 'ok', 'fail', 'fail']) {
      void c.notify(note('x'));
      await tick();
      if (outcome === 'ok') inner.resolveNext();
      else inner.failNext();
      await tick();
    }
    void c.notify(note('sigue'));
    await tick();
    expect(inner.started.at(-1)).toBe('sigue'); // el cortacircuitos no se abrió
  });
});

describe('readBoundedOptions', () => {
  it('usa valores por omisión y lee las variables', () => {
    expect(readBoundedOptions({})).toMatchObject({
      maxInFlight: 20,
      queueMax: 200,
      breakerFailures: 5,
      breakerCooldownMs: 30_000,
    });
    expect(readBoundedOptions({ NOTIFICATIONS_QUEUE_MAX: '50' }).queueMax).toBe(
      50,
    );
  });

  it.each(['0', '-1', 'abc', '1.5'])('rechaza «%s»', (bad) => {
    expect(() =>
      readBoundedOptions({ NOTIFICATIONS_MAX_IN_FLIGHT: bad }),
    ).toThrow(/NOTIFICATIONS_MAX_IN_FLIGHT/);
  });
});
