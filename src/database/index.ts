import type { MigrationInterface } from 'typeorm';
import { InitSchema1796083200000 } from './migrations/1796083200000-init-schema.js';
import { AbuseRules1796169600000 } from './migrations/1796169600000-abuse-rules.js';
import { Translations1796256000000 } from './migrations/1796256000000-translations.js';
import { WsTickets1796342400000 } from './migrations/1796342400000-ws-tickets.js';

/** Este servicio usa SQL directo, sin entidades. */
export const ENTITIES: never[] = [];

/** En orden. Las migraciones ya aplicadas no se editan: los cambios van en una nueva. */
export const MIGRATIONS: (new () => MigrationInterface)[] = [
  InitSchema1796083200000,
  AbuseRules1796169600000,
  Translations1796256000000,
  WsTickets1796342400000,
];
