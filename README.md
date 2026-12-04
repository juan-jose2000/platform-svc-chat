# platform-svc-chat

Chat de persona a persona. Un alumno puede escribirle a **cualquier profesor** (haya contratado clase o no) y el profesor responde.
Más adelante: profesor ↔ administrador, y mensajes del profesor al alumno a partir de las alertas de «casi contrató».

**Estado:** parte 2. Conversaciones y mensajes por REST; los límites, el interruptor de menores, el bloqueo y el tiempo real llegan en las partes siguientes.

## Reglas del chat (parte 2: roles, destinatario y largo; parte 4: límites y menores)

- Una sola conversación por pareja alumno–profesor; el historial se conserva.
- Solo el alumno abre la conversación (`CHAT_TEACHER_CAN_INITIATE=false`). El profesor responde.
- El servicio comprueba el rol de quien escribe (por su token) y que el destinatario es profesor; nunca se fía del cliente.
- Límites por remitente: mensajes por minuto, por día y conversaciones nuevas por día; largo máximo del mensaje.
- Interruptor para menores: con `CHAT_MINORS_ENABLED=false`, si alguno de los dos no es adulto (o su edad es desconocida), no se envían mensajes ni se abren conversaciones. El historial se conserva.

## API (parte 2)

Todas las rutas exigen sesión de alumno o profesor. Desde fuera (gateway): `/api/chat/...`.

| Ruta | Qué hace |
| --- | --- |
| `POST /conversations` | Escribe a otra persona: `{ "recipientId": "<uuid>", "body": "texto" }`. Abre la conversación si no existía y envía el primer mensaje (201). |
| `GET /conversations?limit=20&before=<cursor>` | Mis conversaciones, la de mensaje más reciente primero, con el nombre de la otra persona, los no leídos y una vista previa. |
| `GET /conversations/:id/messages?limit=50&before=<cursor>` | Mensajes de la conversación, del más nuevo al más antiguo. |
| `POST /conversations/:id/messages` | `{ "body": "texto" }` (201). |
| `POST /conversations/:id/read` | Marca la conversación como leída hasta ahora. |

La paginación es por cursor: pasa el `nextBefore` de la respuesta como `before` para pedir la página siguiente (`null` = no hay más).

Errores: `404 conversation_not_found` (no existe o no participas), `404 recipient_not_available` (no es un profesor activo), `400 cannot_message_yourself`, `400` por cuerpo inválido (mensaje vacío, demasiado largo, campos desconocidos) y `503` si teachers o users no responden (nunca se inventa el dato).

## Variables de entorno

| Variable | Por omisión | Para qué |
| --- | --- | --- |
| `PORT` | `3006` | Puerto del servicio |
| `DATABASE_URL` | — | Base de datos `chat` |
| `AUTH_MODE` | `jwt` | Autenticación (platform-lib-common) |
| `KEYCLOAK_ISSUER` | — | Emisor de los tokens |
| `TEACHERS_CLIENT` / `USERS_CLIENT` | `http` | `http` llama al servicio real; `fake` es solo para desarrollo (prohibido en producción) |
| `TEACHERS_URL` / `USERS_URL` | — | Direcciones internas de teachers y users |
| `TEACHERS_TIMEOUT_MS` / `USERS_TIMEOUT_MS` | `3000` | Tiempo máximo de espera a cada servicio |
| `KEYCLOAK_TOKEN_URI`, `SERVICE_CLIENT_ID`, `SERVICE_CLIENT_SECRET` | — | Cuenta de servicio `chat-service` (el secreto solo en tu `.env`) |
| `CHAT_MINORS_ENABLED` | `true` | Interruptor del chat con menores |
| `CHAT_TEACHER_CAN_INITIATE` | `false` | Si el profesor puede abrir conversaciones |
| `CHAT_MAX_MESSAGE_LENGTH` | `2000` | Caracteres por mensaje |
| `CHAT_MESSAGES_PER_MINUTE` | `5` | Mensajes por minuto y remitente |
| `CHAT_DAILY_MESSAGE_LIMIT` | `100` | Mensajes por 24 horas y remitente |
| `CHAT_DAILY_NEW_CONVERSATIONS` | `10` | Conversaciones nuevas por 24 horas |

El `.env` no se recarga en caliente: reinicia el servicio tras cambiarlo. Nunca se sube a Git.

## Desarrollo

```
npm install
npm run start:dev
npm test
```

Las pruebas que usen base de datos necesitan `TEST_DATABASE_URL` apuntando a una base cuyo nombre lleve «test».

API, límites, interruptor de menores y traducción: ver [docs/chat-api.md](docs/chat-api.md).