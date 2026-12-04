import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ServiceTokenProvider } from '@org/platform-lib-common';

/** Lo único que hace falta del proveedor de token de servicio (se puede sustituir en las pruebas). */
export type TokenSource = Pick<
  ServiceTokenProvider,
  'authorizationHeader' | 'invalidate'
>;

/** Error que ve la persona cuando otro servicio no responde. Nunca se inventa el dato que faltó. */
export function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException(
    'El chat no pudo comprobar un dato con otro servicio. Intenta de nuevo en unos minutos.',
  );
}

/** Libera la conexión HTTP cuando no se va a leer el cuerpo de la respuesta. */
export async function drain(res: Response): Promise<void> {
  await res.arrayBuffer().catch(() => undefined);
}

/** Solo el NOMBRE del error (por ejemplo TimeoutError): el mensaje podría arrastrar datos de la petición. */
export function errorName(e: unknown): string {
  return e instanceof Error ? e.name : 'Error';
}

export function normalizeBaseUrl(
  name: string,
  value: string | undefined,
): string {
  if (!value) throw new Error(`Falta ${name}`);
  try {
    new URL(value);
  } catch {
    throw new Error(`${name} no es una URL válida: «${value}»`);
  }
  return value.replace(/\/+$/, '');
}

export function readTimeoutMs(
  env: Record<string, string | undefined>,
  name: string,
  fallback = 3000,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 1)
    throw new Error(
      `${name} debe ser un entero positivo (valor recibido: «${raw}»)`,
    );
  return value;
}

export interface ServiceRequest {
  method?: 'GET' | 'POST';
  json?: unknown;
}

/**
 * Llamadas HTTP a otros servicios con credenciales de SERVICIO (cuenta de Keycloak), por la red interna.
 * Un 401 se reintenta UNA vez con un token nuevo; cualquier fallo de red, de tiempo o de token es un 503.
 */
export class ServiceHttp {
  private readonly log = new Logger(ServiceHttp.name);

  constructor(
    private readonly tokens: TokenSource,
    private readonly timeoutMs: number,
  ) {}

  async fetch(url: string, request: ServiceRequest = {}): Promise<Response> {
    let res = await this.once(url, request);
    if (res.status === 401) {
      // El token guardado pudo caducar o revocarse: se descarta, se pide otro y se reintenta UNA vez.
      await drain(res);
      this.tokens.invalidate();
      res = await this.once(url, request);
    }
    return res;
  }

  private async once(url: string, request: ServiceRequest): Promise<Response> {
    let authorization: string;
    try {
      authorization = await this.tokens.authorizationHeader();
    } catch (e) {
      this.log.error(
        `No se pudo obtener el token de servicio (${errorName(e)})`,
      );
      throw unavailable();
    }
    const headers: Record<string, string> = {
      authorization,
      accept: 'application/json',
    };
    const init: RequestInit = {
      method: request.method ?? 'GET',
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (request.json !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(request.json);
    }
    try {
      return await fetch(url, init);
    } catch (e) {
      this.log.error(`El otro servicio no respondió (${errorName(e)})`);
      throw unavailable();
    }
  }
}
