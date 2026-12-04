import './load-env.js'; // PRIMERO: carga .env antes de que los demás módulos lean process.env
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { RealtimeServer } from './realtime/realtime.server.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // El WebSocket se engancha al servidor HTTP: el `upgrade` no pasa por los controladores ni los guards de Nest.
  app.get(RealtimeServer).attach(app.getHttpServer());
  await app.listen(process.env.PORT ?? 3006);
}
await bootstrap();
