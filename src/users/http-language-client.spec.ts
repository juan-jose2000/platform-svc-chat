import { ServiceUnavailableException } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ServiceHttp } from '../common/service-http.js';
import { fakeTokens, startFakeServer } from '../testing/fake-server.js';
import { HttpLanguageClient } from './http-language-client.js';

const USER = '11111111-1111-4111-8111-111111111111';

describe('HttpLanguageClient', () => {
  let server: Awaited<ReturnType<typeof startFakeServer>>;
  const tokens = fakeTokens();

  beforeAll(async () => {
    server = await startFakeServer();
  });
  afterAll(async () => {
    await server.close();
  });
  afterEach(() => {
    server.replies.length = 0;
    server.requests.length = 0;
    tokens.calls = 0;
    tokens.invalidations = 0;
    tokens.fails = false;
  });

  const client = () =>
    new HttpLanguageClient(server.baseUrl, new ServiceHttp(tokens, 1000));

  it('lee idioma y escritura, llamando a la ruta interna con el id en minúsculas', async () => {
    server.replies.push({
      body: JSON.stringify({
        nativeLanguage: 'cmn',
        chineseScript: 'traditional',
      }),
    });
    expect(await client().getLanguageProfile(USER.toUpperCase())).toEqual({
      nativeLanguage: 'cmn',
      chineseScript: 'traditional',
    });
    expect(server.requests[0]?.url).toBe(`/internal/profiles/${USER}/language`);
    expect(server.requests[0]?.authorization).toBe('Bearer T1');
  });

  it('sin chineseScript (users antiguo) o con valor desconocido: null, sin fallar', async () => {
    server.replies.push({ body: JSON.stringify({ nativeLanguage: 'es' }) });
    expect(await client().getLanguageProfile(USER)).toEqual({
      nativeLanguage: 'es',
      chineseScript: null,
    });
    server.replies.push({
      body: JSON.stringify({ nativeLanguage: 'cmn', chineseScript: 'klingon' }),
    });
    expect(await client().getLanguageProfile(USER)).toEqual({
      nativeLanguage: 'cmn',
      chineseScript: null,
    });
  });

  it('nativeLanguage null y 404 significan «sin idioma»', async () => {
    server.replies.push({
      body: JSON.stringify({ nativeLanguage: null, chineseScript: null }),
    });
    expect((await client().getLanguageProfile(USER)).nativeLanguage).toBeNull();
    server.replies.push({ status: 404 });
    expect(await client().getLanguageProfile(USER)).toEqual({
      nativeLanguage: null,
      chineseScript: null,
    });
  });

  it.each([
    { status: 500 },
    { status: 403 },
    { body: 'no es json' },
    { body: JSON.stringify({ nativeLanguage: 42 }) },
  ])('falla cerrado (503): %j', async (reply) => {
    server.replies.push(reply);
    await expect(client().getLanguageProfile(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
