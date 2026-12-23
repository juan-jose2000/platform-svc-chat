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
- Si la otra persona es profesor, `otherDisplayName` es su nombre **público** de teachers (el del listado y la reserva;
  `POST /internal/profiles/display-names`). Si teachers falla o no tiene nombre, sale el de users: la lista nunca falla por
  teachers. Los alumnos siempre salen de users. Los tipos de esa ruta son locales (zod), no de contracts, hasta que se
  alineen las versiones.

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
| `resync` | Esta copia del servicio perdió y recuperó el canal entre copias: puede que te hayas perdido avisos | (nada): vuelve a pedir `GET /conversations` |
| `conversation.read` | La otra persona marcó la conversación como leída | `conversationId`, `readerId`, `readAt` |
| `pong` | Respuesta a `{"type":"ping"}` | — |

No hay evento de bloqueos ni de reportes (no se revela a la otra persona). Un mensaje rechazado (bloqueo, límite, menores)
no genera evento. Lo único que el cliente puede enviar es `{"type":"ping"}`; todo lo demás se ignora y un mensaje de más
de 1 KiB corta la conexión (código 1009).

**Conexiones**: hasta `CHAT_WS_MAX_CONNECTIONS_PER_USER` (5) a la vez por persona; al pasarse se cierra la más antigua
(código 4001). Cada `CHAT_WS_HEARTBEAT_MS` (30 s) el servidor manda un ping de protocolo y corta la conexión que no
responde; los navegadores contestan solos.

## Varias copias de `chat` (réplicas)

Se pueden correr varias copias del servicio (`docker compose up -d --scale chat=N`). Para que funcione igual que con una:

- **Tickets en la base** (`ws_tickets`): solo se guarda el hash, vale una vez y caduca con el reloj de la base. Se puede
  pedir el ticket en una copia y conectar en otra.
- **Avisos entre copias** por Postgres `LISTEN/NOTIFY` (canal `chat_events`, solo ids, nunca texto). Quien envía avisa a
  sus conexiones locales al instante y publica; las demás copias cargan el mensaje de la base **solo si** alguno de los
  dos participantes está conectado a ellas. Cada copia ignora sus propios avisos.
- **`resync`**: si una copia pierde el canal y lo recupera, manda `{"type":"resync"}` a sus conexiones. El cliente debe
  responder volviendo a pedir sus conversaciones por REST (los mensajes nunca se pierden: están en la base; el WebSocket
  solo es el timbre).
- Cada respuesta HTTP trae `x-chat-instance` y el `ready` trae `instance`: sirve para saber qué copia atendió.

Variable: `CHAT_WS_CLUSTER_ENABLED` (por omisión `true`, salvo `NODE_ENV=test`). En `false` los avisos solo llegan a
conexiones de la misma copia.

**Requisito**: el canal usa una conexión directa a Postgres (`DATABASE_URL`). **No** pasarla por PgBouncer en modo
transacción: `LISTEN` no funciona ahí. Cada copia usa 1 conexión extra para escuchar.

Límite por persona (5 conexiones): se cuenta **por copia**; con N copias una persona podría tener hasta 5×N en total.

El texto de las personas **nunca se registra** en los logs. Se envía al proveedor del modelo solo cuando alguien pide traducir.

## Otras variables

| Variable | Notas |
|---|---|
| `CHAT_WS_ENABLED`, `CHAT_WS_TICKET_TTL_SECONDS`, `CHAT_WS_MAX_CONNECTIONS_PER_USER`, `CHAT_WS_HEARTBEAT_MS`, `CHAT_WS_CLUSTER_ENABLED` | Tiempo real; ver arriba |
| `CHAT_TEACHER_CAN_INITIATE` | `false` por omisión: solo el alumno abre conversaciones |
| `CHAT_MAX_MESSAGE_LENGTH` | 2000 por omisión; tope absoluto 10000 (lo exige también la base de datos) |
| `TEACHERS_URL`, `USERS_URL`, `*_TIMEOUT_MS` | Llamadas directas por la red interna, no por el gateway |
| `TEACHERS_CLIENT`, `USERS_CLIENT` | `http` (por omisión) o `fake`; `fake` está prohibido en producción |
| `KEYCLOAK_TOKEN_URI`, `SERVICE_CLIENT_ID`, `SERVICE_CLIENT_SECRET` | Cuenta de servicio `chat-service` (rol `service`) |

Un valor mal escrito en cualquiera de estas variables impide arrancar el servicio.

## Notificaciones

Cuando alguien recibe un mensaje, el chat avisa al servicio `notifications` (`POST /internal/notifications`, cuenta de servicio
con rol `service`). Es **una notificación por conversación**, agrupada: `dedupeKey` `chat:<conversationId>`, `mode: "aggregate"`,
tipo `chat.message`, con `{ conversationId, senderId }` (**nunca el texto**). Se avisa solo a quien recibe, no a quien envía.
Cuando la persona abre la conversación (`POST /conversations/:id/read`), el chat marca esa notificación como leída
(`POST /internal/notifications/read`).

Es de «mejor esfuerzo»: se manda después de guardar el mensaje, sin esperar la respuesta; si `notifications` falla, el mensaje
ya se envió y solo se registra el error (sin datos de la persona).

Si `notifications` está lento o caído, el chat se protege sin esperar nunca: como mucho `NOTIFICATIONS_MAX_IN_FLIGHT`
envíos a la vez y `NOTIFICATIONS_QUEUE_MAX` esperando (al llenarse se descarta el aviso más viejo), y un cortacircuitos
que tras `NOTIFICATIONS_BREAKER_FAILURES` fallos seguidos deja de intentar durante `NOTIFICATIONS_BREAKER_COOLDOWN_MS`.
No se reintenta: un aviso agrupado («3 mensajes nuevos») no es seguro de repetir, porque inflaría el contador. Se registra
un resumen (solo cifras) como máximo una vez por minuto, cuando hubo fallos o descartes.

| Variable | Notas |
|---|---|
| `NOTIFICATIONS_CLIENT` | `http` (por omisión) u `off`. Cualquier otro valor impide arrancar |
| `NOTIFICATIONS_URL` | Obligatoria con `http`; por la red interna, no por el gateway |
| `NOTIFICATIONS_TIMEOUT_MS` | 3000 por omisión |
| `NOTIFICATIONS_MAX_IN_FLIGHT` | 20 por omisión. Envíos simultáneos como máximo |
| `NOTIFICATIONS_QUEUE_MAX` | 200 por omisión. Avisos esperando turno; al llenarse se descarta el más viejo |
| `NOTIFICATIONS_BREAKER_FAILURES` | 5 por omisión. Fallos seguidos que abren el cortacircuitos |
| `NOTIFICATIONS_BREAKER_COOLDOWN_MS` | 30000 por omisión. Duración del cortacircuitos abierto |
## Pendiente antes de producción

- Revisión legal del chat abierto a menores y del envío de texto al proveedor del modelo.
- Prueba de carga de conexiones WebSocket simultáneas con varias copias.
