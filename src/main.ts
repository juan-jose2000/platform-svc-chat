import './load-env.js'; // PRIMERO: carga .env antes de que los demás módulos lean process.env
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { platformEnvFromEnv } from './common/platform-env.js';
import { CHAT_INSTANCE_ID } from './realtime/chat-events.js';
import { RealtimeServer } from './realtime/realtime.server.js';

async function bootstrap() {
  platformEnvFromEnv(); // falla al arrancar si falta PLATFORM_ENV con NODE_ENV=production
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // Con varias copias de chat, cada respuesta dice cuál la atendió (id corto): sirve para depurar y para las pruebas.
  const instance = app.get<string>(CHAT_INSTANCE_ID).slice(0, 8);
  app.use(
    (
      _req: unknown,
      res: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      res.setHeader('x-chat-instance', instance);
      next();
    },
  );
  // El WebSocket se engancha al servidor HTTP: el `upgrade` no pasa por los controladores ni los guards de Nest.
  app.get(RealtimeServer).attach(app.getHttpServer());
  await app.listen(process.env.PORT ?? 3006);
}
await bootstrap();
