/**
 * Entorno de despliegue: local, staging o production. NODE_ENV no sirve para esto porque la imagen de
 * chat trae NODE_ENV=production (el Compose local la cambia a development).
 *
 * Con NODE_ENV=production es obligatoria: así ningún despliegue arranca sin decir dónde está. Fuera de
 * producción (pruebas, `npm run start:dev`) vale local si no se define.
 */
export type PlatformEnv = 'local' | 'staging' | 'production';

const VALUES: readonly PlatformEnv[] = ['local', 'staging', 'production'];

export function platformEnvFromEnv(
  env: Record<string, string | undefined> = process.env,
): PlatformEnv {
  const raw = env.PLATFORM_ENV?.trim().toLowerCase();
  if (!raw) {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        'PLATFORM_ENV es obligatoria con NODE_ENV=production (local, staging o production)',
      );
    }
    return 'local';
  }
  if (!(VALUES as readonly string[]).includes(raw)) {
    throw new Error(
      `PLATFORM_ENV debe ser local, staging o production (llegó "${raw}")`,
    );
  }
  return raw as PlatformEnv;
}
