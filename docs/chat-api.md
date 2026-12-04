# platform-svc-chat: API y configuración

Chat privado **alumno ↔ profesor**, con tiempo real por WebSocket. Sin necesidad de tener una clase juntos. Por ahora solo el alumno abre la
conversación (`CHAT_TEACHER_CAN_INITIATE=false`). Puerto interno `3006`; desde fuera, por el gateway: `/api/chat/...`.

Todas las rutas piden `Authorization: Bearer <token de Keycloak>` y rol `student` o `teacher`. La identidad sale
**siempre del token**, nunca del cuerpo. Los errores traen `{ code, message }` (los 429 añaden `retryAfterSeconds`).
Quien no participa en una conversación recibe **404**, igual que si no existiera.

## Conversaciones y mensajes

| Método y ruta | Qué hace | Respuestas |
|---|---|---|
| `POST /conversations` `{ recipientId, body }` | Escribe a otra persona; abre la conversación si no existía | 201 `{ conversation: { id, otherUserId }, message }` |
| `GET /conversations?limit&before` | Tus conversaciones, con nombre de la otra persona, sin leer y último mensaje | 200 `{ items, nextBefore }` |
| `GET /conversations/:id/messages?limit&before` | Mensajes, del más nuevo al más viejo | 200 `{ items, nextBefore }` |
| `POST /conversations/:id/messages` `{ body }` | Envía un mensaje | 201 el mensaje |
| `POST /conversations/:id/read` | Marca la conversación como leída | 200 |

- `limit`: conversaciones 1–50 (20 por omisión); mensajes 1–100 (50 por omisión). `before` es el cursor numérico que
  devuelve `nextBefore`; `null` significa que ya no hay más.
- `body`: texto sin espacios sobrantes, de 1 a `CHAT_MAX_MESSAGE_LENGTH` caracteres (2000 por omisión). Campos de más: 400.
- Los ids de mensaje son cadenas numéricas.
- Errores propios: `cannot_message_yourself` (400), `conversation_not_found` (404), `recipient_not_available` (404,
  la otra persona no existe, no es profesor disponible o no se puede iniciar).
- Si users no responde, la lista sale sin nombres (`otherDisplayName: null`); las demás operaciones que dependen de users fallan con 503.

## Tiempo real (WebSocket)

El WebSocket es **solo de lectura**: el cliente recibe eventos. Escribir, leer y marcar siguen siendo por REST, con todas
sus reglas (límites, bloqueos, menores); así no hay un segundo camino de envío.

**Conectar** (dos pasos, porque un navegador no puede poner `Authorization` en un WebSocket y un token en la URL
acabaría en los logs):

1. `POST /ws-ticket` con tu token de siempre → 200 `{ ticket, expiresInSeconds }`. El ticket vale `CHAT_WS_TICKET_TTL_SECONDS`
   (30 por omisión) y **se usa una sola vez**.
2. Abre `wss://<host>/api/chat/ws?ticket=<ticket>`. Sin ticket, con uno usado, vencido o inventado: 401. Otra ruta
   (incluida `/internal`): 404. Con `CHAT_WS_ENABLED=false`: 503 (y el ticket también responde 503).

```js
const { ticket } = await (await fetch('/api/chat/ws-ticket', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).json();
const ws = new WebSocket(`wss://${location.host}/api/chat/ws?ticket=${ticket}`);
ws.onmessage = (e) => {
  const ev = JSON.parse(e.data);
  if (ev.type === 'message.new') { /* ev.conversationId, ev.message (mismo formato que GET /messages); evita duplicados por id */ }
  if (ev.type === 'conversation.read') { /* ev.conversationId, ev.readerId, ev.readAt */ }
};
// Al reconectar, pide un ticket NUEVO y vuelve a pedir por REST lo que pudiste perderte (GET /conversations).
```

**Eventos que envía el servidor**

| `type` | Cuándo | Campos |
|---|---|---|
| `ready` | Al conectar | — |
| `message.new` | Se guardó un mensaje en una conversación tuya (también el que envías tú, para tus otras pestañas) | `conversationId`, `message` |
| `conversation.read` | La otra persona marcó la conversación como leída | `conversationId`, `readerId`, `readAt` |
| `pong` | Respuesta a `{"type":"ping"}` | — |

No hay evento de bloqueos ni de reportes (no se revela a la otra persona). Un mensaje rechazado (bloqueo, límite, menores)
no genera evento. Lo único que el cliente puede enviar es `{"type":"ping"}`; todo lo demás se ignora y un mensaje de más
de 1 KiB corta la conexión (código 1009).

**Conexiones**: hasta `CHAT_WS_MAX_CONNECTIONS_PER_USER` (5) a la vez por persona; al pasarse se cierra la más antigua
(código 4001). Cada `CHAT_WS_HEARTBEAT_MS` (30 s) el servidor manda un ping de protocolo y corta la conexión que no
responde; los navegadores contestan solos.

**Limitación conocida**: las conexiones y los tickets viven en la memoria de **una sola instancia** de `chat`. Con varias
instancias hará falta un canal compartido (Postgres `LISTEN/NOTIFY` o Redis) para que un mensaje llegue a quien esté
conectado a otra instancia.

## Bloquear y reportar

| Método y ruta | Qué hace | Respuestas |
|---|---|---|
| `PUT /blocks/:userId` | Bloquea a una persona (repetirlo no hace nada) | 204; 400 si eres tú |
| `DELETE /blocks/:userId` | Quita el bloqueo | 204 |
| `GET /blocks` | A quién bloqueaste (nunca quién te bloqueó) | 200 `{ items: [{ userId, createdAt }] }` |
| `POST /conversations/:id/reports` `{ reason, messageId?, details? }` | Reporta un mensaje de la otra persona o la conversación | 201 `{ reported: true }` |

- Con un bloqueo, **ninguna de las dos personas** puede enviar en esa conversación: 403 `messaging_not_allowed`, con el
  mismo mensaje para ambas. El historial se conserva.
- `reason`: `spam`, `harassment`, `inappropriate`, `minor_safety` u `other`. `details`: hasta 1000 caracteres.
- Un reporte por persona y por mensaje: repetirlo no duplica. No puedes reportar tus propios mensajes (400
  `cannot_report_own_message`). El reporte queda abierto para moderación y no avisa a la persona reportada.

## Límites contra abuso

Ventanas móviles por **remitente**, contadas sobre las propias tablas. Al pasarse: **429** con `code` y `retryAfterSeconds`.

| Variable | Por omisión | `code` al pasarse |
|---|---|---|
| `CHAT_MESSAGES_PER_MINUTE` | 5 | `rate_limited_per_minute` |
| `CHAT_DAILY_MESSAGE_LIMIT` | 100 (24 h) | `daily_message_limit` |
| `CHAT_DAILY_NEW_CONVERSATIONS` | 10 (24 h) | `daily_conversation_limit` |

Leer no tiene límite y no cuenta. Los límites no se aplican a quien recibe.

## Interruptor de menores

`CHAT_MINORS_ENABLED` (por omisión `true`). Con `false`, si alguna de las dos personas no es adulta confirmada **o su
edad se desconoce**, no se abre ni se envía nada (403 `minors_chat_disabled`, mensaje genérico). El historial se
conserva. Si users no responde, falla cerrado (503): nunca se adivina una edad. Cambiarlo exige reiniciar el servicio.
Solo se consulta el estado (`adult | minor | unknown`), nunca la fecha de nacimiento.

## Traducir un mensaje

`POST /conversations/:id/messages/:messageId/translate` (sin cuerpo)

- Solo traduce **quien recibe** el mensaje. El remitente y quien no participa reciben 404.
- Traduce al **idioma nativo de quien lo pide** (y a su escritura del chino, simplificada o tradicional), que se lee de
  users. Una sola llamada al modelo detecta el idioma del mensaje y lo traduce, así se puede escribir en cualquier idioma.
- Respuesta 200: `{ messageId, sourceLanguage, targetLanguage, sameLanguage, text, original }`. Si el mensaje ya está en tu
  idioma, `sameLanguage` es `true` y `text` es el original. El cliente debe mostrar la traducción con el original a un toque.
- Se guarda por mensaje, idioma y escritura: no se paga dos veces. Los aciertos de caché no cuentan para el tope.
- Errores: 409 `native_language_missing` (la persona no tiene idioma en su perfil); 429 `translate_daily_limit`
  (`CHAT_TRANSLATE_DAILY_LIMIT`, 200 por omisión, ventana de 24 h); 422 `translation_refused`; 502 `translation_failed`
  (respuesta inválida del modelo, se reintenta una vez antes de fallar); 503 `translation_unavailable`.

### Asistente (modelo)

| Variable | Por omisión | Notas |
|---|---|---|
| `ASSISTANT_MODE` | `fake` | `fake` = sin red ni costo (`[fake:xx] texto`); `anthropic` = modelo real |
| `ASSISTANT_ALLOW_FAKE` | — | `fake` está **prohibido con `NODE_ENV=production`** salvo que sea `true` (solo pruebas) |
| `ASSISTANT_ENABLED` | `true` | Interruptor de emergencia: `false` → traducir responde 503 sin llamar al proveedor |
| `ANTHROPIC_API_KEY` | — | Obligatoria con `anthropic`. **Solo en el `.env` local o en el gestor de secretos, nunca en Git** |
| `ASSISTANT_MODEL` | `claude-haiku-5-5` | |
| `ASSISTANT_MAX_TOKENS` | 3000 | Incluye el razonamiento del modelo: no lo bajes mucho |
| `ASSISTANT_TIMEOUT_MS` | 15000 | |
| `ASSISTANT_RETRIES` / `ASSISTANT_RETRY_DELAY_MS` | 1 / 300 | Reintentos ante 429, 5xx o red |
| `ASSISTANT_EFFORT` | `low` | `low`, `medium` o `high` |

El texto de las personas **nunca se registra** en los logs. Se envía al proveedor del modelo solo cuando alguien pide traducir.

## Otras variables

| Variable | Notas |
|---|---|
| `CHAT_WS_ENABLED`, `CHAT_WS_TICKET_TTL_SECONDS`, `CHAT_WS_MAX_CONNECTIONS_PER_USER`, `CHAT_WS_HEARTBEAT_MS` | Tiempo real; ver arriba |
| `CHAT_TEACHER_CAN_INITIATE` | `false` por omisión: solo el alumno abre conversaciones |
| `CHAT_MAX_MESSAGE_LENGTH` | 2000 por omisión; tope absoluto 10000 (lo exige también la base de datos) |
| `TEACHERS_URL`, `USERS_URL`, `*_TIMEOUT_MS` | Llamadas directas por la red interna, no por el gateway |
| `TEACHERS_CLIENT`, `USERS_CLIENT` | `http` (por omisión) o `fake`; `fake` está prohibido en producción |
| `KEYCLOAK_TOKEN_URI`, `SERVICE_CLIENT_ID`, `SERVICE_CLIENT_SECRET` | Cuenta de servicio `chat-service` (rol `service`) |

Un valor mal escrito en cualquiera de estas variables impide arrancar el servicio.

## Pendiente antes de producción

- Revisión legal del chat abierto a menores y del envío de texto al proveedor del modelo.
- Varias instancias de `chat`: canal compartido para el tiempo real (hoy una sola).
- Notificaciones.
