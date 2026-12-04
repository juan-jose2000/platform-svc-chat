import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { CHAT_CONFIG, CHAT_LIMITS, readChatConfig, readChatLimits } from '../common/chat-config.js';
import { ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';
import { SafetyController } from './safety.controller.js';
import { SafetyService } from './safety.service.js';

@Module({
  imports: [ClientsModule],
  controllers: [ConversationsController, SafetyController],
  providers: [
    ChatService,
    SafetyService,
    { provide: CHAT_CONFIG, useFactory: () => readChatConfig() },
    { provide: CHAT_LIMITS, useFactory: () => readChatLimits() },
  ],
})
export class ChatModule {}
