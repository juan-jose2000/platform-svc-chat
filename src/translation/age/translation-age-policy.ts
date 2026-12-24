import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { UsersClient } from '../../users/users-client.js';

/** Token de inyección del interruptor de menores de la traducción. */
export const CHAT_TRANSLATE_MINORS_ENABLED = 'CHAT_TRANSLATE_MINORS_ENABLED';

/**
 * CHAT_TRANSLATE_MINORS_ENABLED=true|false (por omisión false). Con false, solo se traduce entre personas adultas
 * confirmadas. Debe quedarse en false hasta que haya una revisión legal. Es independiente de CHAT_MINORS_ENABLED
 * (abrir y enviar). Un valor mal escrito impide arrancar, para que un error de escritura no deje el interruptor sin
 * efecto.
 */
export function readTranslateMinorsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.CHAT_TRANSLATE_MINORS_ENABLED;
  if (raw === undefined || raw.trim() === '') return false;
  const value = raw.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(
    `CHAT_TRANSLATE_MINORS_ENABLED debe ser «true» o «false» (valor recibido: «${raw}»)`,
  );
}

/**
 * Regla de edad de la traducción. Con el interruptor cerrado, quien pide Y quien escribió el mensaje deben ser
 * adultos confirmados: el texto de un menor (o de alguien de edad desconocida) nunca sale hacia el proveedor del
 * modelo, y un menor no traduce. «unknown» no cuenta como adulto. Si users no responde, sale su 503: nunca se
 * adivina una edad. El rechazo es un 403 genérico e idéntico en todos los casos: no dice de quién es la edad.
 * Se aplica igual con el traductor real y con el de mentira (ASSISTANT_MODE=fake).
 */
@Injectable()
export class TranslationAgePolicy {
  private readonly log = new Logger(TranslationAgePolicy.name);

  constructor(
    @Inject(UsersClient) private readonly users: UsersClient,
    @Inject(CHAT_TRANSLATE_MINORS_ENABLED)
    private readonly minorsEnabled: boolean,
  ) {}

  async assertAllowed(userIds: string[]): Promise<void> {
    if (this.minorsEnabled) return;
    const unique = [...new Set(userIds.map((id) => id.toLowerCase()))];
    const statuses = await Promise.all(
      unique.map((id) => this.users.getAgeStatus(id)),
    );
    if (statuses.every((s) => s === 'adult')) return;
    // Solo el código: nunca la edad, el id ni el texto.
    this.log.log(
      'Traducción rechazada: translation_unavailable_for_conversation',
    );
    throw new ForbiddenException({
      code: 'translation_unavailable_for_conversation',
      message: 'La traducción no está disponible en esta conversación',
    });
  }
}
