import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Roles, ZodPipe } from '@org/platform-lib-common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { readChatConfig } from '../common/chat-config.js';
import {
  buildChatSchemas,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  uuidParam,
} from './chat.schemas.js';
import type {
  ListQuery,
  SendMessageInput,
  StartConversationInput,
} from './chat.schemas.js';
import { ChatService } from './chat.service.js';

// El tope de caracteres sale de CHAT_MAX_MESSAGE_LENGTH, que main.ts ya cargó (load-env es su PRIMER import).
const { startConversationSchema, sendMessageSchema } = buildChatSchemas(
  readChatConfig().maxMessageLength,
);

/**
 * Chat de la persona autenticada. Solo alumnos y profesores (superAdmin pasa por la regla general de la librería);
 * las cuentas de servicio y la moderación no escriben aquí. Desde fuera (gateway): /api/chat/conversations/...
 */
@Controller('conversations')
@Roles('student', 'teacher')
export class ConversationsController {
  constructor(@Inject(ChatService) private readonly chat: ChatService) {}

  /** Escribe a otra persona (abre la conversación si no existía). */
  @Post()
  start(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodPipe(startConversationSchema)) body: StartConversationInput,
  ) {
    return this.chat.start(user, body.recipientId, body.body);
  }

  @Get()
  list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodPipe(listConversationsQuerySchema)) query: ListQuery,
  ) {
    return this.chat.listConversations(user.id, query);
  }

  @Get(':id/messages')
  messages(
    @CurrentUser() user: CurrentUserData,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Query(new ZodPipe(listMessagesQuerySchema)) query: ListQuery,
  ) {
    return this.chat.listMessages(user.id, id, query);
  }

  @Post(':id/messages')
  send(
    @CurrentUser() user: CurrentUserData,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(sendMessageSchema)) body: SendMessageInput,
  ) {
    return this.chat.send(user.id, id, body.body);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @CurrentUser() user: CurrentUserData,
    @Param('id', new ZodPipe(uuidParam)) id: string,
  ) {
    return this.chat.markRead(user.id, id);
  }
}
