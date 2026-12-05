import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from '../database/snake-naming.strategy.js';
import { ENTITIES, MIGRATIONS } from '../database/index.js';

const url =
  process.env.TEST_DATABASE_URL ??
  'postgres://chat:dev_chat@localhost:5432/chat_test';

// Seguro contra accidentes: las pruebas vacían tablas, así que jamás deben apuntar a la base real.
if (!/\/[^/?]*test[^/?]*(\?|$)/i.test(url)) {
  throw new Error(
    'TEST_DATABASE_URL debe apuntar a una base cuyo nombre contenga «test»',
  );
}

export async function createTestDataSource(): Promise<DataSource> {
  const ds = new DataSource({
    type: 'postgres',
    url,
    entities: ENTITIES,
    migrations: MIGRATIONS,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    extra: { connectionTimeoutMillis: 10_000 },
  });
  await ds.initialize();
  await ds.runMigrations();
  return ds;
}

/** Vacía los datos entre pruebas. */
export async function resetDb(ds: DataSource): Promise<void> {
  await ds.query(
    'TRUNCATE ws_tickets, translation_requests, message_translations, message_reports, chat_blocks, messages, conversation_members, conversations RESTART IDENTITY CASCADE',
  );
}
