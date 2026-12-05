import type { MessageView } from '../chat/chat.service.js';

/** Token de inyección de los eventos del chat. */
export const CHAT_EVENTS = 'CHAT_EVENTS';

/** Eventos del tiempo real (WebSocket) solos. CHAT_EVENTS los reparte, junto con las notificaciones, en ChatModule. */
export const REALTIME_CHAT_EVENTS = 'REALTIME_CHAT_EVENTS';

/** Identificador de ESTA copia (instancia) de chat: se genera al arrancar. */
export const CHAT_INSTANCE_ID = 'CHAT_INSTANCE_ID';

/**
 * Lo que el servicio de chat avisa DESPUÉS de guardar algo. Quien escucha (hoy, el tiempo real por WebSocket) nunca
 * decide nada: el chat ya validó límites, bloqueos y menores antes de llamar. Un fallo al avisar no rompe la petición.
 */
export interface ChatEvents {
  /** Mensaje nuevo guardado. `memberIds` son las dos personas de la conversación (también la que lo envió, por sus otras pestañas). */
  messageCreated(message: MessageView, memberIds: string[]): void;
  /** `readerId` marcó la conversación como leída; se avisa a la otra persona. */
  conversationRead(
    conversationId: string,
    readerId: string,
    otherId: string,
    readAt: string,
  ): void;
}
