import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { BunRequest, BunResponse } from 'nest-bun/platform-bun';

/** Adds `X-Request-Id` and logs timing — a plain Nest middleware running on the Bun adapter. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware<BunRequest, BunResponse> {
  use(req: BunRequest, res: BunResponse, next: () => void): void {
    const id = req.headers['x-request-id'] ?? crypto.randomUUID();
    req.id = id;
    res.setHeader('X-Request-Id', id);
    const started = performance.now();
    res.once('finish', () => {
      if (process.env.LOG_REQUESTS) console.log(`${req.method} ${req.url} ${res.statusCode} ${(performance.now() - started).toFixed(1)}ms`);
    });
    next();
  }
}
