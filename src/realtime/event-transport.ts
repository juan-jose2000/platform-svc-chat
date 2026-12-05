import { z } from 'zod';

/**
 * Lo que una instancia de `chat` le cuenta a las demás por el canal compartido. A propósito va SOLO con identificadores:
 * nunca el texto del mensaje (el canal tiene un tope de ~8 KB y el texto de una persona no debe viajar por ahí).
 * Cada instancia que tenga conectado a alguien lee el mensaje de la base de datos.
 */
const uuid = z.string().uuid();

export const clusterPayloadSchema = z.discriminatedUnion('t', [
  z.object({
    /** Instancia que lo publicó (para ignorar el propio eco). */
    o: z.string().min(1).max(64),
    t: z.literal('m'),
    /** Conversación y mensaje nuevo. */
    c: uuid,
    i: z.string().regex(/^[0-9]{1,18}$/),
    /** Las personas a quienes avisar. */
    u: z.array(uuid).min(1).max(2),
  }),
  z.object({
    o: z.string().min(1).max(64),
    t: z.literal('r'),
    c: uuid,
    /** Quién leyó, a quién se le avisa y cuándo. */
    r: uuid,
    u: uuid,
    at: z.string().min(1).max(40),
  }),
]);
export type ClusterPayload = z.infer<typeof clusterPayloadSchema>;

/** Canal entre instancias. La implementación real usa LISTEN/NOTIFY de Postgres. */
export interface EventTransport {
  /** Empieza a escuchar. No lanza si la base no responde: reintenta sola. */
  start(
    onPayload: (payload: unknown) => void,
    onReconnect: () => void,
  ): Promise<void>;
  /** Publica para las demás instancias. Lanza si no se pudo. */
  publish(payload: ClusterPayload): Promise<void>;
  stop(): Promise<void>;
}
