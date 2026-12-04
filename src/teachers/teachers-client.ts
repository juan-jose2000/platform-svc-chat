/**
 * Pregunta a platform-svc-teachers si un profesor puede recibir mensajes (perfil existente y activo).
 * Si no se puede saber, lanza 503: nunca se inventa la respuesta.
 */
export abstract class TeachersClient {
  abstract isAvailable(teacherId: string): Promise<boolean>;
}

/** Solo desarrollo y pruebas: por omisión TODOS los profesores están disponibles; o solo los ids que se le den. */
export class FakeTeachersClient extends TeachersClient {
  constructor(private readonly available: 'all' | ReadonlySet<string> = 'all') {
    super();
  }

  async isAvailable(teacherId: string): Promise<boolean> {
    return (
      this.available === 'all' || this.available.has(teacherId.toLowerCase())
    );
  }
}
