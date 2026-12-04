import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { assertAssistantModeSafe } from './core/mode-guard.js';
import { createTextAssistant } from './core/create-text-assistant.js';
import { TextAssistant } from './core/text-assistant.js';
import { TranslationController } from './translation.controller.js';
import { TranslationService } from './translation.service.js';
import {
  readTranslationSettings,
  TRANSLATION_SETTINGS,
} from './translation.settings.js';

@Module({
  imports: [ClientsModule],
  controllers: [TranslationController],
  providers: [
    TranslationService,
    {
      provide: TextAssistant,
      useFactory: () => {
        assertAssistantModeSafe();
        return createTextAssistant();
      },
    },
    {
      provide: TRANSLATION_SETTINGS,
      useFactory: () => readTranslationSettings(),
    },
  ],
})
export class TranslationModule {}
