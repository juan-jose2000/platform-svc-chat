import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FakeUsersClient, UsersClient } from '../users/users-client.js';
import type { AgeStatus } from '../users/users-client.js';
import { ChatPolicy } from './chat-policy.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';

class CountingUsers extends FakeUsersClient {
  asked: string[] = [];
  override async getAgeStatus(userId: string): Promise<AgeStatus> {
    this.asked.push(userId);
    return super.getAgeStatus(userId);
  }
}

class DownUsers extends UsersClient {
  async getDisplayNames(): Promise<Record<string, string | null>> {
    throw new ServiceUnavailableException();
  }
  async getAgeStatus(): Promise<AgeStatus> {
    throw new ServiceUnavailableException();
  }
}

describe('ChatPolicy', () => {
  it('con el chat abierto a menores no consulta la edad de nadie', async () => {
    const users = new CountingUsers({}, { [A]: 'minor' });
    const policy = new ChatPolicy(users, true);
    expect(policy.restrictsMinors).toBe(false);
    await expect(policy.assertAllowed(A, B)).resolves.toBeUndefined();
    expect(users.asked).toEqual([]);
  });

  it('con el chat cerrado a menores, dos adultos pueden chatear', async () => {
    const users = new CountingUsers({}, { [A]: 'adult', [B]: 'adult' });
    const policy = new ChatPolicy(users, false);
    expect(policy.restrictsMinors).toBe(true);
    await expect(policy.assertAllowed(A, B)).resolves.toBeUndefined();
    expect(users.asked.sort()).toEqual([A, B].sort());
  });

  it.each<[string, AgeStatus, AgeStatus]>([
    ['el primero es menor', 'minor', 'adult'],
    ['el segundo es menor', 'adult', 'minor'],
    ['los dos son menores', 'minor', 'minor'],
    ['el primero es de edad desconocida', 'unknown', 'adult'],
    ['el segundo es de edad desconocida', 'adult', 'unknown'],
  ])(
    'con el chat cerrado a menores se rechaza si %s: 403 minors_chat_disabled',
    async (_name, first, second) => {
      const policy = new ChatPolicy(
        new FakeUsersClient({}, { [A]: first, [B]: second }),
        false,
      );
      const err: unknown = await policy
        .assertAllowed(A, B)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({
        code: 'minors_chat_disabled',
      });
    },
  );

  it('el mensaje de rechazo no revela quién lo causó', async () => {
    const policy = new ChatPolicy(
      new FakeUsersClient({}, { [A]: 'minor' }),
      false,
    );
    const err = (await policy
      .assertAllowed(A, B)
      .catch((e: unknown) => e)) as ForbiddenException;
    expect(JSON.stringify(err.getResponse())).not.toMatch(
      /menor|minor(?!s_chat)|desconocid|edad/i,
    );
  });

  it('si users no responde falla cerrado: 503, nunca se adivina la edad', async () => {
    const policy = new ChatPolicy(new DownUsers(), false);
    await expect(policy.assertAllowed(A, B)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('si users no responde pero el chat está abierto a menores, no hace falta users', async () => {
    const policy = new ChatPolicy(new DownUsers(), true);
    await expect(policy.assertAllowed(A, B)).resolves.toBeUndefined();
  });
});
