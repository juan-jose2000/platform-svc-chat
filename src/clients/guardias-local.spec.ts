import { describe, expect, it } from 'vitest';
import { NoopNotificationsClient } from '../notifications/notifications-client.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { FakeUsersClient } from '../users/users-client.js';
import {
  createNotificationsClient,
  createServiceTokens,
  createTeachersClient,
  createUsersClient,
} from './clients.module.js';

const OUTSIDE_LOCAL = ['staging', 'production'];

describe('USERS_CLIENT y TEACHERS_CLIENT=fake según PLATFORM_ENV', () => {
  it('en local (definido o por omisión) usan los clientes falsos', () => {
    const env = { USERS_CLIENT: 'fake', TEACHERS_CLIENT: 'fake' };
    expect(createServiceTokens(env)).toBeNull();
    expect(createUsersClient(env, null)).toBeInstanceOf(FakeUsersClient);
    expect(
      createTeachersClient({ ...env, PLATFORM_ENV: 'local' }, null),
    ).toBeInstanceOf(FakeTeachersClient);
  });

  it.each(OUTSIDE_LOCAL)(
    'con PLATFORM_ENV=%s no arrancan, aunque NODE_ENV no sea production',
    (platform) => {
      const base = { NODE_ENV: 'development', PLATFORM_ENV: platform };
      expect(() =>
        createUsersClient({ ...base, USERS_CLIENT: 'fake' }, null),
      ).toThrow(/USERS_CLIENT=fake solo se permite con PLATFORM_ENV=local/);
      expect(() =>
        createTeachersClient({ ...base, TEACHERS_CLIENT: 'fake' }, null),
      ).toThrow(/TEACHERS_CLIENT=fake solo se permite con PLATFORM_ENV=local/);
      expect(() =>
        createServiceTokens({
          ...base,
          USERS_CLIENT: 'fake',
          TEACHERS_CLIENT: 'fake',
        }),
      ).toThrow(/solo se permite con PLATFORM_ENV=local/);
    },
  );
});

describe('cliente de notificaciones según PLATFORM_ENV', () => {
  const env = { NOTIFICATIONS_URL: 'http://notifications:3007' };

  it('en local, NOTIFICATIONS_CLIENT=off y la falta de cuenta de servicio solo apagan las notificaciones', () => {
    expect(
      createNotificationsClient({ ...env, NOTIFICATIONS_CLIENT: 'off' }, null),
    ).toBeInstanceOf(NoopNotificationsClient);
    expect(
      createNotificationsClient({ ...env, PLATFORM_ENV: 'local' }, null),
    ).toBeInstanceOf(NoopNotificationsClient);
  });

  it.each(OUTSIDE_LOCAL)(
    'NOTIFICATIONS_CLIENT=off no arranca con PLATFORM_ENV=%s',
    (platform) => {
      expect(() =>
        createNotificationsClient(
          {
            ...env,
            NOTIFICATIONS_CLIENT: 'off',
            NODE_ENV: 'development',
            PLATFORM_ENV: platform,
          },
          null,
        ),
      ).toThrow(
        /NOTIFICATIONS_CLIENT=off solo se permite con PLATFORM_ENV=local/,
      );
    },
  );

  it.each(OUTSIDE_LOCAL)(
    'sin cuenta de servicio no arranca con PLATFORM_ENV=%s',
    (platform) => {
      expect(() =>
        createNotificationsClient(
          { ...env, NODE_ENV: 'development', PLATFORM_ENV: platform },
          null,
        ),
      ).toThrow('cuenta de servicio');
    },
  );
});
