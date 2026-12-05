import type { ServiceTokenProvider } from '@org/platform-lib-common';
import { describe, expect, it } from 'vitest';
import { HttpNotificationsClient } from '../notifications/http-notifications-client.js';
import { NoopNotificationsClient } from '../notifications/notifications-client.js';
import { createNotificationsClient } from './clients.module.js';

const TOKENS = {} as ServiceTokenProvider;

describe('createNotificationsClient', () => {
  it('por omisión es http y exige NOTIFICATIONS_URL', () => {
    expect(
      createNotificationsClient(
        { NOTIFICATIONS_URL: 'http://notifications:3007' },
        TOKENS,
      ),
    ).toBeInstanceOf(HttpNotificationsClient);
    expect(() => createNotificationsClient({}, TOKENS)).toThrow(
      'NOTIFICATIONS_URL',
    );
  });

  it('«off» no manda nada y no pide URL ni cuenta de servicio', () => {
    expect(
      createNotificationsClient({ NOTIFICATIONS_CLIENT: 'off' }, null),
    ).toBeInstanceOf(NoopNotificationsClient);
  });

  it('un valor desconocido impide arrancar', () => {
    expect(() =>
      createNotificationsClient({ NOTIFICATIONS_CLIENT: 'fake' }, TOKENS),
    ).toThrow('NOTIFICATIONS_CLIENT inválido');
  });

  it('sin cuenta de servicio (users y teachers en fake): en desarrollo se apaga; en producción no arranca', () => {
    const env = { NOTIFICATIONS_URL: 'http://notifications:3007' };
    expect(
      createNotificationsClient({ ...env, NODE_ENV: 'development' }, null),
    ).toBeInstanceOf(NoopNotificationsClient);
    expect(() =>
      createNotificationsClient({ ...env, NODE_ENV: 'production' }, null),
    ).toThrow('cuenta de servicio');
  });

  it('un tiempo de espera mal escrito impide arrancar', () => {
    expect(() =>
      createNotificationsClient(
        { NOTIFICATIONS_URL: 'http://n:3007', NOTIFICATIONS_TIMEOUT_MS: 'abc' },
        TOKENS,
      ),
    ).toThrow('NOTIFICATIONS_TIMEOUT_MS');
  });
});
