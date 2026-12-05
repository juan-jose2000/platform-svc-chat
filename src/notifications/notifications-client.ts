/** Lo que el chat le pide al servicio notifications. Solo ids: nunca el texto de un mensaje. */
export interface ChatNotification {
  /** Quién recibe el aviso. */
  userId: string;
  type: 'chat.message';
  /** `chat:<conversationId>`: una sola notificación por conversación, que se va agrupando. */
  dedupeKey: string;
  mode: 'aggregate';
  data: { conversationId: string; senderId: string };
}

/**
 * Avisa a notifications. Quien llama NO espera ni depende del resultado: el mensaje ya está guardado y un fallo aquí solo se registra.
 */
export abstract class NotificationsClient {
  abstract notify(notification: ChatNotification): Promise<void>;
  /** Marca como leída la notificación de esa persona con esa clave (la conversación que acaba de abrir). */
  abstract markReadByKey(userId: string, dedupeKey: string): Promise<void>;
}

/** NOTIFICATIONS_CLIENT=off, o sin cuenta de servicio en desarrollo: no manda nada. */
export class NoopNotificationsClient extends NotificationsClient {
  async notify(): Promise<void> {}
  async markReadByKey(): Promise<void> {}
}

/** Clave de la notificación agrupada de una conversación. */
export const chatDedupeKey = (conversationId: string): string =>
  `chat:${conversationId}`;
