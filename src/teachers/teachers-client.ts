import type { DisplayNames } from '../users/users-client.js';

/**
 * Pregunta a platform-svc-teachers si un profesor puede recibir mensajes (perfil existente y activo) y por su nombre
 * PÚBLICO (el de su ficha en el listado y la reserva). Si no se puede saber, lanza 503: nunca se inventa la respuesta.
 */
export abstract class TeachersClient {
  abstract isAvailable(teacherId: string): Promise<boolean>;

  /** Nombres públicos por lote, con claves en minúsculas. Todos los ids pedidos aparecen (null si no hay nombre). */
  abstract getDisplayNames(teacherIds: string[]): Promise<DisplayNames>;
}

/**
 * Solo desarrollo y pruebas: por omisión TODOS los profesores están disponibles; o solo los ids que se le den.
 * Sin nombres públicos salvo los que se le den (claves en minúsculas).
 */
export class FakeTeachersClient extends TeachersClient {
  constructor(
    private readonly available: 'all' | ReadonlySet<string> = 'all',
    private readonly names: DisplayNames = {},
  ) {
    super();
  }

  async getDisplayNames(teacherIds: string[]): Promise<DisplayNames> {
    const out: DisplayNames = {};
    for (const id of teacherIds)
      out[id.toLowerCase()] = this.names[id.toLowerCase()] ?? null;
    return out;
  }

  async isAvailable(teacherId: string): Promise<boolean> {
    return (
      this.available === 'all' || this.available.has(teacherId.toLowerCase())
    );
  }
}
