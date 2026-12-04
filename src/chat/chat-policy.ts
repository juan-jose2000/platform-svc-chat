import { ForbiddenException } from '@nestjs/common';
import type { UsersClient } from '../users/users-client.js';

/**
 * Política de quién puede chatear con quién. Hoy solo el interruptor de menores (CHAT_MINORS_ENABLED); es el punto
 * donde se endurecerán las reglas y el que debe revisar un abogado antes de producción.
 *
 * Con el chat cerrado a menores, las DOS personas tienen que ser adultas confirmadas: «unknown» no cuenta como adulta.
 * Si users no responde, el error es el 503 de siempre: nunca se adivina una edad (falla cerrado).
 * El mensaje de rechazo es genérico: no dice cuál de las dos personas lo causó ni por qué.
 */
export class ChatPolicy {
  constructor(
    private readonly users: UsersClient,
    private readonly minorsEnabled: boolean,
  ) {}

  /** true si hay que consultar edades antes de abrir o enviar. */
  get restrictsMinors(): boolean {
    return !this.minorsEnabled;
  }

  async assertAllowed(a: string, b: string): Promise<void> {
    if (this.minorsEnabled) return;
    const [first, second] = await Promise.all([
      this.users.getAgeStatus(a),
      this.users.getAgeStatus(b),
    ]);
    if (first !== 'adult' || second !== 'adult') {
      throw new ForbiddenException({
        code: 'minors_chat_disabled',
        message: 'El chat no está disponible por ahora en esta conversación',
      });
    }
  }
}
