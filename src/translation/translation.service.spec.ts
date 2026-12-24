import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeLanguageClient } from '../users/language-client.js';
import { FakeUsersClient } from '../users/users-client.js';
import type { AgeStatus } from '../users/users-client.js';
import { TranslationAgePolicy } from './age/translation-age-policy.js';
import { createTestDataSource, resetDb } from '../testing/db.js';
import { AssistantError } from './core/assistant-error.js';
import { FakeTextAssistant } from './core/fake-text-assistant.js';
import { TextAssistant } from './core/text-assistant.js';
import type { TranslateInput, TranslateResult } from './core/text-assistant.js';
import { TranslationService } from './translation.service.js';

const STUDENT = '11111111-1111-4111-8111-111111111111';
const TEACHER = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '99999999-9999-4999-8999-999999999999';

/** Cuenta las llamadas y permite fallar o contestar a medida. */
class SpyAssistant extends TextAssistant {
  calls: TranslateInput[] = [];
  next: (() => Promise<TranslateResult>) | null = null;
  private readonly fake = new FakeTextAssistant();
  translate(input: TranslateInput): Promise<TranslateResult> {
    this.calls.push(input);
    return this.next ? this.next() : this.fake.translate(input);
  }
}

async function failure(p: Promise<unknown>): Promise<HttpException> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return e;
    throw e;
  }
  throw new Error('Se esperaba un error y no hubo ninguno');
}

describe('TranslationService (base de datos real)', () => {
  let ds: DataSource;
  let spy: SpyAssistant;
  let convId: string;
  let msgFromStudent: string;
  let msgFromTeacher: string;

  const make = (
    profiles: ConstructorParameters<typeof FakeLanguageClient>[0],
    dailyLimit = 100,
    age: { users?: FakeUsersClient; minorsEnabled?: boolean } = {},
  ) =>
    new TranslationService(
      ds,
      new FakeLanguageClient(profiles),
      spy,
      { dailyLimit },
      new TranslationAgePolicy(
        age.users ?? new FakeUsersClient(),
        age.minorsEnabled ?? false,
      ),
    );
  const withAges = (ages: Record<string, AgeStatus>) => ({
    users: new FakeUsersClient({}, ages),
  });
  const REJECTION = {
    code: 'translation_unavailable_for_conversation',
    message: 'La traducción no está disponible en esta conversación',
  };
  const requests = async () =>
    (
      (await ds.query(
        'SELECT count(*)::int AS n FROM translation_requests',
      )) as { n: number }[]
    )[0]?.n;
  const PROFILES = {
    [STUDENT]: { nativeLanguage: 'es' },
    [TEACHER]: { nativeLanguage: 'en' },
  };

  beforeAll(async () => {
    ds = await createTestDataSource();
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(async () => {
    await resetDb(ds);
    spy = new SpyAssistant();
    const c: { id: string }[] = await ds.query(
      `INSERT INTO conversations (pair_key, created_by) VALUES ('k', $1) RETURNING id`,
      [STUDENT],
    );
    convId = c[0]!.id;
    await ds.query(
      `INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'student'), ($1, $3, 'teacher')`,
      [convId, STUDENT, TEACHER],
    );
    const m1: { id: string }[] = await ds.query(
      `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, 'Hello teacher') RETURNING id`,
      [convId, STUDENT],
    );
    const m2: { id: string }[] = await ds.query(
      `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, 'Hola alumno') RETURNING id`,
      [convId, TEACHER],
    );
    msgFromStudent = String(m1[0]!.id);
    msgFromTeacher = String(m2[0]!.id);
  });

  it('traduce al idioma nativo de quien recibe y devuelve el original', async () => {
    const r = await make(PROFILES).translate(TEACHER, convId, msgFromStudent);
    expect(r).toEqual({
      messageId: msgFromStudent,
      sourceLanguage: 'es',
      targetLanguage: 'en',
      sameLanguage: false,
      text: '[fake:en] Hello teacher',
      original: 'Hello teacher',
    });
    expect(spy.calls[0]?.targetLanguage).toBe('en');
  });

  it('la segunda vez sale de la caché: no llama al modelo ni gasta cupo', async () => {
    const svc = make(PROFILES);
    const a = await svc.translate(TEACHER, convId, msgFromStudent);
    const b = await svc.translate(TEACHER, convId, msgFromStudent);
    expect(b).toEqual(a);
    expect(spy.calls).toHaveLength(1);
    const n: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM translation_requests',
    );
    expect(n[0]?.n).toBe(1);
  });

  it('el remitente no puede traducir su propio mensaje (404)', async () => {
    const e = await failure(
      make(PROFILES).translate(STUDENT, convId, msgFromStudent),
    );
    expect(e.getStatus()).toBe(404);
    expect(spy.calls).toHaveLength(0);
  });

  it('quien no participa recibe 404, igual que si el mensaje no existiera', async () => {
    const svc = make({ ...PROFILES, [OUTSIDER]: { nativeLanguage: 'en' } });
    expect(
      (
        await failure(svc.translate(OUTSIDER, convId, msgFromStudent))
      ).getStatus(),
    ).toBe(404);
    expect(
      (await failure(svc.translate(TEACHER, convId, '999999'))).getStatus(),
    ).toBe(404);
    expect(spy.calls).toHaveLength(0);
  });

  it('un mensaje de otra conversación no se traduce a través de esta', async () => {
    const c: { id: string }[] = await ds.query(
      `INSERT INTO conversations (pair_key, created_by) VALUES ('k2', $1) RETURNING id`,
      [OUTSIDER],
    );
    const other = c[0]!.id;
    await ds.query(
      `INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'student'), ($1, $3, 'teacher')`,
      [other, OUTSIDER, TEACHER],
    );
    const e = await failure(
      make(PROFILES).translate(TEACHER, other, msgFromStudent),
    );
    expect(e.getStatus()).toBe(404);
  });

  it('sin idioma nativo: 409 native_language_missing, sin llamar al modelo', async () => {
    const e = await failure(
      make({}).translate(TEACHER, convId, msgFromStudent),
    );
    expect(e.getStatus()).toBe(409);
    expect(e.getResponse()).toMatchObject({ code: 'native_language_missing' });
    expect(spy.calls).toHaveLength(0);
  });

  it('si ya está en tu idioma: sameLanguage y el texto es el original', async () => {
    spy.next = async () => ({
      sourceLanguage: 'en',
      targetLanguage: 'en',
      unchanged: true,
      translation: 'Hello teacher',
    });
    const r = await make(PROFILES).translate(TEACHER, convId, msgFromStudent);
    expect(r).toMatchObject({
      sameLanguage: true,
      text: 'Hello teacher',
      original: 'Hello teacher',
      sourceLanguage: 'en',
    });
  });

  it('chino: la escritura elegida llega al modelo y la caché distingue simplificado de tradicional', async () => {
    const svc1 = make({
      [TEACHER]: { nativeLanguage: 'cmn', chineseScript: 'traditional' },
    });
    await svc1.translate(TEACHER, convId, msgFromStudent);
    expect(spy.calls[0]?.chineseScript).toBe('traditional');
    const svc2 = make({
      [TEACHER]: { nativeLanguage: 'cmn', chineseScript: 'simplified' },
    });
    await svc2.translate(TEACHER, convId, msgFromStudent);
    expect(spy.calls).toHaveLength(2);
    const rows: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM message_translations',
    );
    expect(rows[0]?.n).toBe(2);
  });

  it('chino sin escritura elegida usa la de por omisión del mandarín', async () => {
    await make({ [TEACHER]: { nativeLanguage: 'cmn' } }).translate(
      TEACHER,
      convId,
      msgFromStudent,
    );
    expect(['simplified', 'traditional']).toContain(
      spy.calls[0]?.chineseScript,
    );
  });

  describe('tope diario', () => {
    it('al pasarse: 429 con retryAfterSeconds', async () => {
      const svc = make(PROFILES, 1);
      const m3: { id: string }[] = await ds.query(
        `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, 'Second') RETURNING id`,
        [convId, STUDENT],
      );
      await svc.translate(TEACHER, convId, msgFromStudent);
      const e = await failure(
        svc.translate(TEACHER, convId, String(m3[0]!.id)),
      );
      expect(e.getStatus()).toBe(429);
      const body = e.getResponse() as {
        code: string;
        retryAfterSeconds: number;
      };
      expect(body.code).toBe('translate_daily_limit');
      expect(body.retryAfterSeconds).toBeGreaterThan(0);
      expect(body.retryAfterSeconds).toBeLessThanOrEqual(86400);
    });

    it('un acierto de caché sigue funcionando aunque el cupo esté agotado', async () => {
      const svc = make(PROFILES, 1);
      await svc.translate(TEACHER, convId, msgFromStudent);
      await expect(
        svc.translate(TEACHER, convId, msgFromStudent),
      ).resolves.toMatchObject({ messageId: msgFromStudent });
    });

    it('las reservas de hace más de 24 h no cuentan', async () => {
      await ds.query(
        `INSERT INTO translation_requests (user_id, created_at) VALUES ($1, now() - interval '25 hours')`,
        [TEACHER],
      );
      await expect(
        make(PROFILES, 1).translate(TEACHER, convId, msgFromStudent),
      ).resolves.toBeDefined();
    });

    it('peticiones simultáneas no se pasan del tope', async () => {
      const svc = make(PROFILES, 2);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r: { id: string }[] = await ds.query(
          `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id`,
          [convId, STUDENT, `m${i}`],
        );
        ids.push(String(r[0]!.id));
      }
      const results = await Promise.allSettled(
        ids.map((id) => svc.translate(TEACHER, convId, id)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
      expect(spy.calls).toHaveLength(2);
    });
  });

  describe('fallos del modelo', () => {
    const cases: [AssistantError, number, string][] = [
      [
        new AssistantError('assistant_unavailable', 'x', true),
        503,
        'translation_unavailable',
      ],
      [
        new AssistantError('assistant_misconfigured', 'x'),
        503,
        'translation_unavailable',
      ],
      [
        new AssistantError('assistant_refused', 'x'),
        422,
        'translation_refused',
      ],
      [
        new AssistantError('assistant_bad_response', 'x'),
        502,
        'translation_failed',
      ],
    ];
    it.each(cases)('%s -> HTTP %i', async (err, status, code) => {
      spy.next = () => Promise.reject(err);
      const e = await failure(
        make(PROFILES).translate(TEACHER, convId, msgFromStudent),
      );
      expect(e.getStatus()).toBe(status);
      expect(e.getResponse()).toMatchObject({ code });
      // Nada se guarda y el cupo se devuelve.
      const t: { n: number }[] = await ds.query(
        'SELECT count(*)::int AS n FROM message_translations',
      );
      const q: { n: number }[] = await ds.query(
        'SELECT count(*)::int AS n FROM translation_requests',
      );
      expect(t[0]?.n).toBe(0);
      expect(q[0]?.n).toBe(0);
    });

    it('un error que no es del asistente se propaga tal cual', async () => {
      spy.next = () => Promise.reject(new TypeError('bug'));
      await expect(
        make(PROFILES).translate(TEACHER, convId, msgFromStudent),
      ).rejects.toThrow(TypeError);
    });
  });

  it('borrar el mensaje borra su traducción', async () => {
    await make(PROFILES).translate(TEACHER, convId, msgFromStudent);
    await ds.query('DELETE FROM messages WHERE id = $1', [msgFromStudent]);
    const t: { n: number }[] = await ds.query(
      'SELECT count(*)::int AS n FROM message_translations',
    );
    expect(t[0]?.n).toBe(0);
  });

  it('el profesor también puede recibir traducciones del alumno y viceversa', async () => {
    const svc = make(PROFILES);
    expect(
      (await svc.translate(STUDENT, convId, msgFromTeacher)).targetLanguage,
    ).toBe('es');
    expect(
      (await svc.translate(TEACHER, convId, msgFromStudent)).targetLanguage,
    ).toBe('en');
  });
  describe('menores y edad desconocida (interruptor cerrado)', () => {
    for (const status of ['minor', 'unknown'] as const) {
      it(`quien pide es ${status}: 403 genérico, sin modelo ni cupo`, async () => {
        const e = await failure(
          make(PROFILES, 100, withAges({ [STUDENT]: status })).translate(
            STUDENT,
            convId,
            msgFromTeacher,
          ),
        );
        expect(e.getStatus()).toBe(403);
        expect(e.getResponse()).toEqual(REJECTION);
        expect(spy.calls).toHaveLength(0);
        expect(await requests()).toBe(0);
      });

      it(`quien escribió es ${status}: el mismo 403 para el adulto que lee`, async () => {
        const e = await failure(
          make(PROFILES, 100, withAges({ [STUDENT]: status })).translate(
            TEACHER,
            convId,
            msgFromStudent,
          ),
        );
        expect(e.getStatus()).toBe(403);
        expect(e.getResponse()).toEqual(REJECTION);
        expect(spy.calls).toHaveLength(0);
      });
    }

    it('una traducción ya guardada no se sirve si ahora no se puede usar', async () => {
      await make(PROFILES).translate(TEACHER, convId, msgFromStudent);
      const e = await failure(
        make(PROFILES, 100, withAges({ [STUDENT]: 'minor' })).translate(
          TEACHER,
          convId,
          msgFromStudent,
        ),
      );
      expect(e.getStatus()).toBe(403);
    });

    it('users caído: 503 y no se gasta cupo', async () => {
      const users = new FakeUsersClient();
      users.getAgeStatus = () =>
        Promise.reject(new ServiceUnavailableException('users no responde'));
      const e = await failure(
        make(PROFILES, 100, { users }).translate(
          TEACHER,
          convId,
          msgFromStudent,
        ),
      );
      expect(e.getStatus()).toBe(503);
      expect(spy.calls).toHaveLength(0);
      expect(await requests()).toBe(0);
    });

    it('quien no participa recibe 404 sin que se consulte ninguna edad', async () => {
      const users = new FakeUsersClient();
      let asked = 0;
      users.getAgeStatus = () => {
        asked += 1;
        return Promise.resolve('adult');
      };
      const e = await failure(
        make(PROFILES, 100, { users }).translate(
          OUTSIDER,
          convId,
          msgFromStudent,
        ),
      );
      expect(e.getStatus()).toBe(404);
      expect(asked).toBe(0);
    });

    it('con CHAT_TRANSLATE_MINORS_ENABLED=true traduce sin consultar edades (modo de mentira)', async () => {
      const users = new FakeUsersClient({}, { [STUDENT]: 'minor' });
      let asked = 0;
      const real = users.getAgeStatus.bind(users);
      users.getAgeStatus = (id) => {
        asked += 1;
        return real(id);
      };
      const r = await make(PROFILES, 100, {
        users,
        minorsEnabled: true,
      }).translate(TEACHER, convId, msgFromStudent);
      expect(r.text).toBe('[fake:en] Hello teacher');
      expect(asked).toBe(0);
    });
  });
});
