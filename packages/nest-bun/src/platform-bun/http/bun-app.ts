import { HttpException, Logger } from '@nestjs/common';
import { compact, getBun, type BunServerLike, type BunServeOptionsLike } from '../bun-runtime';
import { BunWsHub } from '../ws/bun-ws-hub';
import { BunRequest } from './bun-request';
import { BunResponse } from './bun-response';
import { normalizePath } from './path-matcher';
import { Router, type Handler, type MatchedLayer } from './router';

export interface BunAppOptions {
  /** Trust `X-Forwarded-*` headers for ip/protocol/host. Default false. */
  trustProxy?: boolean;
  /** Max request body in bytes, enforced by the body parser. Default 1 MiB. */
  bodyLimit?: number;
  /** Bun's hard limit on request bodies in bytes. Default 128 MiB. */
  maxRequestBodySize?: number;
  /** Seconds before an idle connection is closed (0 disables, max 255). Default 120. */
  idleTimeout?: number;
  /** Pass-through Bun TLS options (`{ key, cert, ca, passphrase }`). */
  tls?: Record<string, unknown>;
  /** Bun `reusePort`. */
  reusePort?: boolean;
}

interface PrefixedHandler {
  prefix: string;
  handler: Handler;
}

const METHODS = ['get', 'post', 'put', 'delete', 'patch', 'options', 'head', 'all', 'search', 'propfind', 'proppatch', 'mkcol', 'copy', 'move', 'lock', 'unlock'] as const;

/**
 * The adapter's "instance": an Express-shaped app object (route methods, `use`, `listen`)
 * whose fetch handler runs a middleware/route stack on Bun.serve.
 */
export class BunApp {
  readonly router = new Router();
  readonly wsHub = new BunWsHub();
  server: BunServerLike | undefined;
  tls: Record<string, unknown> | undefined;

  private readonly logger = new Logger('BunHttpAdapter');
  private readonly errorHandlers: PrefixedHandler[] = [];
  private readonly notFoundHandlers: PrefixedHandler[] = [];

  // route registration methods (get/post/...) are attached in the constructor
  [method: string]: any;

  constructor(readonly options: BunAppOptions = {}) {
    this.tls = options.tls;
    for (const m of METHODS) {
      this[m] = (path: string | Handler, ...handlers: Handler[]) => {
        if (typeof path === 'function') {
          handlers.unshift(path);
          path = '/';
        }
        for (const h of handlers) this.router.route(m === 'all' ? 'ALL' : m, path, h);
        return this;
      };
    }
  }

  /** Express-style `use([path], ...handlers)` — prefix match. */
  use(pathOrHandler: string | Handler, ...handlers: Handler[]): this {
    if (typeof pathOrHandler === 'function') {
      this.router.use(null, pathOrHandler);
      for (const h of handlers) this.router.use(null, h);
      return this;
    }
    for (const h of handlers) this.router.usePrefix(pathOrHandler, h);
    return this;
  }

  /** Nest middleware registration: exact path (wildcards allowed) + method. */
  addMiddleware(method: string, path: string, handler: Handler): void {
    this.router.use(path, handler, method);
  }

  addErrorHandler(handler: Handler, prefix = ''): void {
    this.errorHandlers.push({ prefix: normalizePrefix(prefix), handler });
  }

  addNotFoundHandler(handler: Handler, prefix = ''): void {
    this.notFoundHandlers.push({ prefix: normalizePrefix(prefix), handler });
  }

  listen(port: number, hostname?: string): BunServerLike {
    const options: BunServeOptionsLike = compact({
      port,
      hostname,
      fetch: (request: Request, server: BunServerLike) => this.fetch(request, server),
      websocket: this.wsHub.handlers,
      tls: this.tls,
      maxRequestBodySize: this.options.maxRequestBodySize,
      idleTimeout: this.options.idleTimeout ?? 120,
      reusePort: this.options.reusePort,
      development: false,
      error: (error: Error) => {
        this.logger.error(error?.message, error?.stack);
        return new Response('Internal Server Error', { status: 500 });
      },
    }) as BunServeOptionsLike;
    this.server = getBun().serve(options);
    this.wsHub.attach(this.server);
    return this.server;
  }

  async close(): Promise<void> {
    this.wsHub.closeAll();
    const server = this.server;
    this.server = undefined;
    await server?.stop(false);
  }

  /**
   * Handle a request without a running server — useful for tests:
   * `await adapter.getInstance<BunApp>().handle(new Request('http://x/api/users'))`
   */
  handle(request: Request): Promise<Response> {
    return this.fetch(request, this.server) as Promise<Response>;
  }

  /** Bun.serve fetch handler. */
  async fetch(request: Request, server: BunServerLike | undefined): Promise<Response | undefined> {
    if (server && this.wsHub.size > 0) {
      const upgraded = await this.wsHub.tryUpgrade(request, server);
      if (upgraded === true) return undefined;
      if (upgraded instanceof Response) return upgraded;
    }
    const req = new BunRequest(request, server, { trustProxy: this.options.trustProxy });
    const res = new BunResponse(req.method);
    req.res = res;
    res.req = req;
    try {
      this.dispatch(req, res);
    } catch (err) {
      this.fallbackError(err, req, res);
    }
    return res.response;
  }

  private dispatch(req: BunRequest, res: BunResponse): void {
    const stack: MatchedLayer[] = this.router.match(req.method, req.path);
    let index = 0;

    const settle = (result: unknown) => {
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).then(undefined, (err) => next(err ?? new Error('Rejected with no reason')));
      }
    };

    const next = (err?: unknown): void => {
      if (err === 'route' || err === 'router') err = undefined;
      if (res.finished) return;

      while (index < stack.length) {
        const { layer, params } = stack[index++];
        const hasError = err !== undefined;
        if (hasError !== layer.isErrorHandler) continue;
        req.params = { ...params };
        try {
          const out = hasError ? layer.handler(err, req, res, next) : layer.handler(req, res, next);
          settle(out);
          return;
        } catch (e) {
          err = e;
        }
      }

      if (err !== undefined) this.handleError(err, req, res);
      else this.handleNotFound(req, res);
    };

    next();
  }

  private pick(list: PrefixedHandler[], path: string): Handler | undefined {
    let best: PrefixedHandler | undefined;
    for (const entry of list) {
      if (entry.prefix && path !== entry.prefix && !path.startsWith(entry.prefix + '/')) continue;
      if (!best || entry.prefix.length > best.prefix.length) best = entry;
    }
    return best?.handler;
  }

  private handleNotFound(req: BunRequest, res: BunResponse): void {
    const handler = this.pick(this.notFoundHandlers, req.path);
    if (!handler) {
      res.status(404).json({ statusCode: 404, message: `Cannot ${req.method} ${req.path}`, error: 'Not Found' });
      return;
    }
    try {
      const out = handler(req, res, (err?: unknown) => (err ? this.handleError(err, req, res) : this.fallbackNotFound(res, req)));
      if (out && typeof (out as Promise<unknown>).then === 'function') {
        (out as Promise<unknown>).then(undefined, (err) => this.handleError(err, req, res));
      }
    } catch (err) {
      this.handleError(err, req, res);
    }
  }

  private handleError(err: unknown, req: BunRequest, res: BunResponse): void {
    if (res.headersSent) {
      if (!res.finished) res.end();
      return;
    }
    const handler = this.pick(this.errorHandlers, req.path);
    if (!handler) return this.fallbackError(err, req, res);
    try {
      const out = handler(err, req, res, (e?: unknown) => this.fallbackError(e ?? err, req, res));
      if (out && typeof (out as Promise<unknown>).then === 'function') {
        (out as Promise<unknown>).then(undefined, (e) => this.fallbackError(e, req, res));
      }
    } catch (e) {
      this.fallbackError(e, req, res);
    }
  }

  private fallbackNotFound(res: BunResponse, req: BunRequest): void {
    if (!res.headersSent) res.status(404).json({ statusCode: 404, message: `Cannot ${req.method} ${req.path}` });
  }

  private fallbackError(err: unknown, _req: BunRequest, res: BunResponse): void {
    if (res.headersSent) {
      if (!res.finished) res.end();
      return;
    }
    if (err instanceof HttpException) {
      const body = err.getResponse();
      res.status(err.getStatus()).json(typeof body === 'string' ? { statusCode: err.getStatus(), message: body } : body);
      return;
    }
    const status = Number((err as any)?.status ?? (err as any)?.statusCode) || 500;
    if (status >= 500) this.logger.error((err as Error)?.message ?? String(err), (err as Error)?.stack);
    res.status(status).json({ statusCode: status, message: status >= 500 ? 'Internal server error' : String((err as Error)?.message ?? err) });
  }
}

function normalizePrefix(prefix: string): string {
  if (!prefix) return '';
  const p = normalizePath(prefix);
  return p === '/' ? '' : p;
}
