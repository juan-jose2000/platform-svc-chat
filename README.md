# platform-svc-chat

Chat de persona a persona. Un alumno puede escribirle a **cualquier profesor** (haya contratado clase o no) y el profesor responde.
Más adelante: profesor ↔ administrador, y mensajes del profesor al alumno a partir de las alertas de «casi contrató».

**Estado:** esqueleto (parte 1). Solo existe `GET /health`; los mensajes llegan en las partes siguientes.

## Reglas del chat (se aplican desde la parte 2)

- Una sola conversación por pareja alumno–profesor; el historial se conserva.
- Solo el alumno abre la conversación (`CHAT_TEACHER_CAN_INITIATE=false`). El profesor responde.
- El servicio comprueba el rol de quien escribe (por su token) y que el destinatario es profesor; nunca se fía del cliente.
- Límites por remitente: mensajes por minuto, por día y conversaciones nuevas por día; largo máximo del mensaje.
- Interruptor para menores: con `CHAT_MINORS_ENABLED=false`, si alguno de los dos no es adulto (o su edad es desconocida), no se envían mensajes ni se abren conversaciones. El historial se conserva.

## Variables de entorno

| Variable | Por omisión | Para qué |
| --- | --- | --- |
| `PORT` | `3006` | Puerto del servicio |
| `DATABASE_URL` | — | Base de datos `chat` |
| `AUTH_MODE` | `jwt` | Autenticación (platform-lib-common) |
| `KEYCLOAK_ISSUER` | — | Emisor de los tokens |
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