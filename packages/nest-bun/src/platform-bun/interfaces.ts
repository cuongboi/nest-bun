import type { INestApplication } from '@nestjs/common';
import type { BunHttpAdapter } from './http/bun-http-adapter';
import type { BunCorsOptions, BunCorsOptionsDelegate } from './http/cors';
import type { BunHttpServer } from './http/server-shim';
import type { ServeStaticOptions } from './http/static';

/** Typed Nest application when using `BunHttpAdapter`. */
export interface NestBunApplication extends INestApplication<BunHttpServer> {
  getHttpAdapter(): BunHttpAdapter;
  enableCors(options?: BunCorsOptions | BunCorsOptionsDelegate): void;
  useStaticAssets(root: string, options?: ServeStaticOptions): this;
}
