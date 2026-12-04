import { describe, expect, it } from 'vitest';
import { HttpTeachersClient } from '../teachers/http-teachers-client.js';
import { FakeTeachersClient } from '../teachers/teachers-client.js';
import { HttpUsersClient } from '../users/http-users-client.js';
import { FakeUsersClient } from '../users/users-client.js';
import {
  createServiceTokens,
  createTeachersClient,
  createUsersClient,
} from './clients.module.js';

// Valores de PRUEBA, no son credenciales reales.
const SERVICE = {
  SERVICE_CLIENT_ID: 'chat-service',
  SERVICE_CLIENT_SECRET: 'valor-de-prueba',
  KEYCLOAK_TOKEN_URI: 'http://keycloak.test/token',
};

describe('createServiceTokens', () => {
  it('con los dos clientes en «fake» no hace falta cuenta de servicio', () => {
    expect(
      createServiceTokens({ USERS_CLIENT: 'fake', TEACHERS_CLIENT: 'fake' }),
    ).toBeNull();
  });

  it('con un cliente real y sin cuenta de servicio: el servicio no arranca, con un mensaje claro', () => {
    expect(() => createServiceTokens({})).toThrow(
      'Configuración incompleta de la cuenta de servicio del chat',
    );
    expect(() => createServiceTokens({ USERS_CLIENT: 'fake' })).toThrow(
      'Configuración incompleta',
    );
  });

  it('con la cuenta de servicio completa crea el proveedor', () => {
    expect(createServiceTokens({ ...SERVICE })).not.toBeNull();
  });

  it('«fake» está prohibido en producción', () => {
    expect(() =>
      createServiceTokens({
        USERS_CLIENT: 'fake',
        TEACHERS_CLIENT: 'fake',
        NODE_ENV: 'production',
      }),
    ).toThrow('prohibido');
  });

  it('un modo desconocido es un error', () => {
    expect(() => createServiceTokens({ USERS_CLIENT: 'falso' })).toThrow(
      'USERS_CLIENT inválido',
    );
  });
});

describe('createTeachersClient y createUsersClient', () => {
  it('«fake» devuelve los clientes de mentira', () => {
    expect(
      createTeachersClient({ TEACHERS_CLIENT: 'fake' }, null),
    ).toBeInstanceOf(FakeTeachersClient);
    expect(createUsersClient({ USERS_CLIENT: 'fake' }, null)).toBeInstanceOf(
      FakeUsersClient,
    );
  });

  it('«http» devuelve los clientes reales', () => {
    const tokens = createServiceTokens({ ...SERVICE });
    const env = {
      ...SERVICE,
      TEACHERS_URL: 'http://teachers:3003',
      USERS_URL: 'http://users:3004',
    };
    expect(createTeachersClient(env, tokens)).toBeInstanceOf(
      HttpTeachersClient,
    );
    expect(createUsersClient(env, tokens)).toBeInstanceOf(HttpUsersClient);
  });

  it('«http» sin la URL del servicio: no arranca', () => {
    const tokens = createServiceTokens({ ...SERVICE });
    expect(() => createTeachersClient({ ...SERVICE }, tokens)).toThrow(
      'TEACHERS_URL',
    );
    expect(() => createUsersClient({ ...SERVICE }, tokens)).toThrow(
      'USERS_URL',
    );
  });

  it('un tiempo de espera inválido es un error', () => {
    const tokens = createServiceTokens({ ...SERVICE });
    expect(() =>
      createUsersClient(
        { ...SERVICE, USERS_URL: 'http://users:3004', USERS_TIMEOUT_MS: 'abc' },
        tokens,
      ),
    ).toThrow('USERS_TIMEOUT_MS');
  });
});
