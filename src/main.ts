import './load-env.js'; // PRIMERO: carga .env antes de que los demás módulos lean process.env
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3006);
}
await bootstrap();
