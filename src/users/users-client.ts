/** Nombre visible por persona (userId -> nombre), o null si no tiene perfil o no escribió uno. */
export type DisplayNames = Record<string, string | null>;

/**
 * Pregunta a platform-svc-users por datos de una persona. Si no se puede saber, lanza 503.
 * (La edad se añadirá con las reglas de menores.)
 */
export abstract class UsersClient {
  /** Nombres visibles de varias personas. Todos los ids pedidos aparecen en el resultado (null si no hay nombre). */
  abstract getDisplayNames(userIds: string[]): Promise<DisplayNames>;
}

/** Solo desarrollo y pruebas: devuelve los nombres que se le den y null para el resto. */
export class FakeUsersClient extends UsersClient {
  constructor(private readonly names: DisplayNames = {}) {
    super();
  }

  async getDisplayNames(userIds: string[]): Promise<DisplayNames> {
    const out: DisplayNames = {};
    for (const id of userIds) out[id.toLowerCase()] = this.names[id.toLowerCase()] ?? null;
    return out;
  }
}
