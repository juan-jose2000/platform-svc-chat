import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { authProviders } from '@org/platform-lib-common';
import { ChatModule } from './chat/chat.module.js';
import { buildTypeOrmOptions } from './database/typeorm.options.js';
import { TranslationModule } from './translation/translation.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    TypeOrmModule.forRoot(buildTypeOrmOptions()),
    ChatModule,
    TranslationModule,
  ],
  // HealthController va PRIMERO: así GET /health no lo captura una futura ruta GET /:id.
  controllers: [HealthController],
  providers: [
    ...authProviders, // AuthGuard y RolesGuard globales, de platform-lib-common
  ],
})
export class AppModule {}
