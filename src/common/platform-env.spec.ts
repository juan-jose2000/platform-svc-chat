import { describe, expect, it } from 'vitest';
import { assertAssistantModeSafe } from '../translation/core/mode-guard.js';
import { platformEnvFromEnv } from './platform-env.js';

describe('platformEnvFromEnv', () => {
  it('es obligatoria con NODE_ENV=production', () => {
    expect(() => platformEnvFromEnv({ NODE_ENV: 'production' })).toThrow(
      /PLATFORM_ENV es obligatoria/,
    );
  });

  it('fuera de producción vale local si no se define', () => {
    expect(platformEnvFromEnv({})).toBe('local');
    expect(platformEnvFromEnv({ NODE_ENV: 'development' })).toBe('local');
  });

  it('acepta local, staging y production y rechaza otros valores', () => {
    expect(platformEnvFromEnv({ PLATFORM_ENV: ' Staging ' })).toBe('staging');
    expect(platformEnvFromEnv({ PLATFORM_ENV: 'production' })).toBe(
      'production',
    );
    expect(() => platformEnvFromEnv({ PLATFORM_ENV: 'prod' })).toThrow(
      /local, staging o production/,
    );
  });
});

describe('asistente fake de chat según PLATFORM_ENV', () => {
  const allowed = {
    NODE_ENV: 'production',
    ASSISTANT_MODE: 'fake',
    ASSISTANT_ALLOW_FAKE: 'true',
  };

  it('local con el permiso explícito lo acepta (Compose local)', () => {
    expect(() =>
      assertAssistantModeSafe({ ...allowed, PLATFORM_ENV: 'local' }),
    ).not.toThrow();
    expect(() =>
      assertAssistantModeSafe({ NODE_ENV: 'development' }),
    ).not.toThrow();
  });

  it.each(['staging', 'production'])(
    'PLATFORM_ENV=%s lo rechaza, también con ASSISTANT_ALLOW_FAKE',
    (platform) => {
      expect(() =>
        assertAssistantModeSafe({ ...allowed, PLATFORM_ENV: platform }),
      ).toThrow(/ASSISTANT_MODE=fake solo se permite con PLATFORM_ENV=local/);
      expect(() =>
        assertAssistantModeSafe({
          NODE_ENV: 'production',
          PLATFORM_ENV: platform,
        }),
      ).toThrow(/PLATFORM_ENV=local/);
    },
  );

  it.each(['staging', 'production'])(
    'con anthropic o el asistente apagado, PLATFORM_ENV=%s arranca',
    (platform) => {
      const env = { NODE_ENV: 'production', PLATFORM_ENV: platform };
      expect(() =>
        assertAssistantModeSafe({ ...env, ASSISTANT_MODE: 'anthropic' }),
      ).not.toThrow();
      expect(() =>
        assertAssistantModeSafe({ ...env, ASSISTANT_ENABLED: 'false' }),
      ).not.toThrow();
    },
  );

  it('sin PLATFORM_ENV y con NODE_ENV=production, el permiso explícito ya no basta', () => {
    expect(() => assertAssistantModeSafe(allowed)).toThrow(
      /PLATFORM_ENV es obligatoria/,
    );
  });
});
