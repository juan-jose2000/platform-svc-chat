import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { SnakeNamingStrategy } from './snake-naming.strategy.js';
import { ENTITIES, MIGRATIONS } from './index.js';

export function buildTypeOrmOptions(
  env: Record<string, string | undefined> = process.env,
): TypeOrmModuleOptions {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  return {
    type: 'postgres',
    url,
    entities: ENTITIES,
    migrations: MIGRATIONS,
    migrationsRun: true, // las migraciones corren al arrancar
    synchronize: false,
    namingStrategy: new SnakeNamingStrategy(), // propiedades camelCase <-> columnas snake_case
    poolSize: Number(env.DB_POOL_MAX ?? 20),
    extra: { connectionTimeoutMillis: 5000 },
  };
}
