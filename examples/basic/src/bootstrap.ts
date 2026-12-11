import 'reflect-metadata';
import { VersioningType } from '@nestjs/common';
import { HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { setupOpenApi } from 'nest-bun/openapi';
import { AllExceptionsFilter, BunHttpAdapter, BunWsAdapter, type NestBunApplication } from 'nest-bun/platform-bun';
import { TypeBoxSerializerInterceptor } from 'nest-bun/typebox';
import { AppModule } from './app.module';

/** Builds a fully configured app (shared by main.ts and the e2e tests). */
export async function createApp(options: { logger?: false } = {}): Promise<NestBunApplication> {
  const app = await NestFactory.create<NestBunApplication>(AppModule, new BunHttpAdapter({ bodyLimit: 5 * 1024 * 1024 }), {
    logger: options.logger,
  });

  app.useWebSocketAdapter(new BunWsAdapter(app));
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableCors({ origin: [/localhost(:\d+)?$/], credentials: true, exposedHeaders: ['X-Request-Id'] });
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
  app.useGlobalInterceptors(new TypeBoxSerializerInterceptor(app.get(Reflector)));
  app.enableShutdownHooks();

  await setupOpenApi(
    app,
    {
      info: { title: 'Example API', version: '1.0.0', description: 'NestJS 12 on Bun with TypeBox' },
      path: '/docs',
      jsonPath: '/openapi.json',
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      exclude: [
        '^/api/v\\d+/internal(/|$)', // whole internal controller
        '^/api/health$', // exact path
        '^DELETE /api/v\\d+/admin/.*', // only DELETE routes under admin
      ],
      ui: { configuration: { theme: 'purple', layout: 'modern', showDeveloperTools: "never" } },
      debug: !!process.env.OPENAPI_DEBUG,
    },
    (self, { routes }) => {
      self.servers = [{ url: process.env.PUBLIC_URL ?? 'http://localhost:3000' }];
      self.tags = [
        { name: 'Users', description: 'User accounts' },
        ...(self.tags ?? []).filter((t) => t.name !== 'Users'),
      ];
      self['x-excluded-count'] = routes.filter((r) => r.excluded).length;
      return self;
    },
  );

  return app;
}
