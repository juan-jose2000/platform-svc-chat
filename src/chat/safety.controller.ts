import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser, Roles, ZodPipe } from '@org/platform-lib-common';
import type { CurrentUserData } from '@org/platform-lib-common';
import { uuidParam } from './chat.schemas.js';
import { reportSchema } from './safety.schemas.js';
import type { ReportInput } from './safety.schemas.js';
import { SafetyService } from './safety.service.js';

/**
 * Bloquear y reportar. Solo alumnos y profesores. Desde fuera (gateway):
 *   PUT/DELETE /api/chat/blocks/:userId, GET /api/chat/blocks, POST /api/chat/conversations/:id/reports
 */
@Controller()
@Roles('student', 'teacher')
export class SafetyController {
  constructor(@Inject(SafetyService) private readonly safety: SafetyService) {}

  @Get('blocks')
  list(@CurrentUser() user: CurrentUserData) {
    return this.safety.listBlocks(user.id);
  }

  @Put('blocks/:userId')
  @HttpCode(204)
  async block(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', new ZodPipe(uuidParam)) userId: string,
  ): Promise<void> {
    await this.safety.block(user.id, userId);
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  async unblock(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', new ZodPipe(uuidParam)) userId: string,
  ): Promise<void> {
    await this.safety.unblock(user.id, userId);
  }

  @Post('conversations/:id/reports')
  @HttpCode(201)
  report(
    @CurrentUser() user: CurrentUserData,
    @Param('id', new ZodPipe(uuidParam)) id: string,
    @Body(new ZodPipe(reportSchema)) body: ReportInput,
  ) {
    return this.safety.report(user.id, id, body);
  }
}
