import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { authProviders } from '@org/platform-lib-common';
import { buildTypeOrmOptions } from './database/typeorm.options.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [TypeOrmModule.forRoot(buildTypeOrmOptions())],
  // HealthController va PRIMERO: así GET /health no lo captura una futura ruta GET /:id.
  controllers: [HealthController],
  providers: [
    ...authProviders, // AuthGuard y RolesGuard globales, de platform-lib-common
  ],
})
export class AppModule {}