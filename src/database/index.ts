import { InitSchema1796083200000 } from './migrations/1796083200000-init-schema.js';

/**
 * ÚNICO sitio donde se registran entidades y migraciones. Lo usan typeorm.options.ts y testing/db.ts.
 * Proyecto ESM: sin comodines de rutas, clases en listas.
 * El chat consulta con SQL directo (sin entidades), así que no hay entidades que registrar.
 */
export const ENTITIES: never[] = [];
export const MIGRATIONS = [InitSchema1796083200000];