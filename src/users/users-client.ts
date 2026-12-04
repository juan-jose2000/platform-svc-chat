/** Nombre visible por persona (userId -> nombre), o null si no tiene perfil o no escribió uno. */
export type DisplayNames = Record<string, string | null>;

/**
 * Edad de una persona según users, sin la fecha de nacimiento:
 *  - adult: mayor de edad.
 *  - minor: menor de edad.
 *  - unknown: no se puede saber (sin perfil, sin fecha de nacimiento o sin país). Ante la duda NO se trata como adulta.
 */
export type AgeStatus = 'adult' | 'minor' | 'unknown';

/** Pregunta a platform-svc-users por datos de una persona. Si no se puede saber, lanza 503. */
export abstract class UsersClient {
  /** Nombres visibles de varias personas. Todos los ids pedidos aparecen en el resultado (null si no hay nombre). */
  abstract getDisplayNames(userIds: string[]): Promise<DisplayNames>;

  /** Si la persona es mayor de edad. Nunca devuelve la fecha de nacimiento. Lanza 503 si users no responde. */
  abstract getAgeStatus(userId: string): Promise<AgeStatus>;
}

/**
 * Solo desarrollo y pruebas: devuelve los nombres y las edades que se le den. Quien no aparece en `ages` es
 * `ageFallback` (adulto por omisión, para que las pruebas existentes no cambien).
 */
export class FakeUsersClient extends UsersClient {
  constructor(
    private readonly names: DisplayNames = {},
    private readonly ages: Record<string, AgeStatus> = {},
    private readonly ageFallback: AgeStatus = 'adult',
  ) {
    super();
  }

  async getAgeStatus(userId: string): Promise<AgeStatus> {
    return this.ages[userId.toLowerCase()] ?? this.ageFallback;
  }

  async getDisplayNames(userIds: string[]): Promise<DisplayNames> {
    const out: DisplayNames = {};
    for (const id of userIds)
      out[id.toLowerCase()] = this.names[id.toLowerCase()] ?? null;
    return out;
  }
}
