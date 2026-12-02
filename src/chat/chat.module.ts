import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { CHAT_CONFIG, readChatConfig } from '../common/chat-config.js';
import { ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';

@Module({
  imports: [ClientsModule],
  controllers: [ConversationsController],
  providers: [ChatService, { provide: CHAT_CONFIG, useFactory: () => readChatConfig() }],
})
export class ChatModule {}
