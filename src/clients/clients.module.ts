import { Logger, Module } from '@nestjs/common';
import { ServiceTokenProvider } from '@org/platform-lib-common';
import { ServiceHttp, readTimeoutMs } from '../common/service-http.js';
import { HttpTeachersClient } from '../teachers/http-teachers-client.js';
import {
  FakeTeachersClient,
  TeachersClient,
} from '../teachers/teachers-client.js';
import { HttpLanguageClient } from '../users/http-language-client.js';
import {
  FakeLanguageClient,
  LanguageClient,
} from '../users/language-client.js';
import { HttpUsersClient } from '../users/http-users-client.js';
import { FakeUsersClient, UsersClient } from '../users/users-client.js';

type Env = Record<string, string | undefined>;

/** Token de inyección del proveedor de tokens de servicio (null si todos los clientes son «fake»). */
export const SERVICE_TOKENS = 'SERVICE_TOKENS';

/**
 * USERS_CLIENT y TEACHERS_CLIENT:
 *   «http» (por omisión) -> cliente real, con la cuenta de servicio del chat
 *   «fake»              -> datos de mentira. Solo desarrollo; PROHIBIDO con NODE_ENV=production.
 */
function clientMode(env: Env, name: string): 'http' | 'fake' {
  const mode = env[name] ?? 'http';
  if (mode === 'fake') {
    if (env.NODE_ENV === 'production')
      throw new Error(`${name}=fake está prohibido con NODE_ENV=production`);
    return 'fake';
  }
  if (mode !== 'http')
    throw new Error(`${name} inválido: «${mode}» (usa «http» o «fake»)`);
  return 'http';
}

/** Si falta alguna variable, el servicio NO arranca: mejor fallar al inicio que en la primera consulta. */
export function createServiceTokens(
  env: Env = process.env,
): ServiceTokenProvider | null {
  if (
    clientMode(env, 'USERS_CLIENT') === 'fake' &&
    clientMode(env, 'TEACHERS_CLIENT') === 'fake'
  )
    return null;
  try {
    return ServiceTokenProvider.fromEnv(env);
  } catch (e) {
    throw new Error(
      `Configuración incompleta de la cuenta de servicio del chat: ${(e as Error).message}`,
    );
  }
}

export function createTeachersClient(
  env: Env,
  tokens: ServiceTokenProvider | null,
): TeachersClient {
  if (clientMode(env, 'TEACHERS_CLIENT') === 'fake') {
    new Logger('ClientsModule').warn(
      'TEACHERS_CLIENT=fake: TODOS los profesores cuentan como disponibles (solo desarrollo)',
    );
    return new FakeTeachersClient();
  }
  if (!tokens)
    throw new Error('Falta la cuenta de servicio para llamar a teachers');
  return new HttpTeachersClient(
    env.TEACHERS_URL,
    new ServiceHttp(tokens, readTimeoutMs(env, 'TEACHERS_TIMEOUT_MS')),
  );
}

export function createUsersClient(
  env: Env,
  tokens: ServiceTokenProvider | null,
): UsersClient {
  if (clientMode(env, 'USERS_CLIENT') === 'fake') {
    new Logger('ClientsModule').warn(
      'USERS_CLIENT=fake: los nombres visibles NO son reales (solo desarrollo)',
    );
    return new FakeUsersClient();
  }
  if (!tokens)
    throw new Error('Falta la cuenta de servicio para llamar a users');
  return new HttpUsersClient(
    env.USERS_URL,
    new ServiceHttp(tokens, readTimeoutMs(env, 'USERS_TIMEOUT_MS')),
  );
}

export function createLanguageClient(
  env: Env,
  tokens: ServiceTokenProvider | null,
): LanguageClient {
  if (clientMode(env, 'USERS_CLIENT') === 'fake') {
    new Logger('ClientsModule').warn(
      'USERS_CLIENT=fake: nadie tiene idioma nativo (solo desarrollo)',
    );
    return new FakeLanguageClient();
  }
  if (!tokens)
    throw new Error('Falta la cuenta de servicio para llamar a users');
  return new HttpLanguageClient(
    env.USERS_URL,
    new ServiceHttp(tokens, readTimeoutMs(env, 'USERS_TIMEOUT_MS')),
  );
}

@Module({
  providers: [
    { provide: SERVICE_TOKENS, useFactory: () => createServiceTokens() },
    {
      provide: TeachersClient,
      inject: [SERVICE_TOKENS],
      useFactory: (t: ServiceTokenProvider | null) =>
        createTeachersClient(process.env, t),
    },
    {
      provide: UsersClient,
      inject: [SERVICE_TOKENS],
      useFactory: (t: ServiceTokenProvider | null) =>
        createUsersClient(process.env, t),
    },
    {
      provide: LanguageClient,
      inject: [SERVICE_TOKENS],
      useFactory: (t: ServiceTokenProvider | null) =>
        createLanguageClient(process.env, t),
    },
  ],
  exports: [TeachersClient, UsersClient, LanguageClient],
})
export class ClientsModule {}
