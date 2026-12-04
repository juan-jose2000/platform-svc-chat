import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('responde ok cuando la base de datos contesta', async () => {
    const queries: string[] = [];
    const ds = {
      query: (q: string) => {
        queries.push(q);
        return Promise.resolve([{ '?column?': 1 }]);
      },
    } as unknown as DataSource;
    await expect(new HealthController(ds).check()).resolves.toEqual({
      status: 'ok',
    });
    expect(queries).toEqual(['SELECT 1']);
  });

  it('propaga el error si la base de datos falla (Nest responde 500)', async () => {
    const ds = {
      query: () => Promise.reject(new Error('sin conexión')),
    } as unknown as DataSource;
    await expect(new HealthController(ds).check()).rejects.toThrow(
      'sin conexión',
    );
  });
});
