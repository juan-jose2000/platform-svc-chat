import { Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles, ZodPipe } from '@org/platform-lib-common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { translateParamsSchema } from './translation.schemas.js';
import type { TranslateParams } from './translation.schemas.js';
import { TranslationService } from './translation.service.js';

/** Traducir un mensaje recibido. Desde fuera (gateway): POST /api/chat/conversations/:id/messages/:messageId/translate */
@Controller('conversations')
@Roles('student', 'teacher')
export class TranslationController {
  constructor(
    @Inject(TranslationService)
    private readonly translation: TranslationService,
  ) {}

  @Post(':id/messages/:messageId/translate')
  @HttpCode(200)
  translate(
    @CurrentUser() user: CurrentUserData,
    @Param(new ZodPipe(translateParamsSchema)) p: TranslateParams,
  ) {
    return this.translation.translate(user.id, p.id, p.messageId);
  }
}
