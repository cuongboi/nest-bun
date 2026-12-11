import { compilePath, execPath, isMatchAllPath, normalizePath, type CompiledPath } from './path-matcher';

export type Handler = (...args: any[]) => unknown;

export interface Layer {
  readonly kind: 'middleware' | 'route';
  readonly method: string; // upper-case HTTP method or 'ALL'
  readonly compiled: CompiledPath | null; // null = matches every path
  readonly handler: Handler;
  readonly isErrorHandler: boolean;
}

export interface MatchedLayer {
  readonly layer: Layer;
  readonly params: Record<string, string>;
}

/**
 * Ordered router.
 * - Middleware layers run first, in registration order.
 * - Route layers: exact static matches first, then dynamic routes in registration order
 *   (so `/users/me` wins over `/users/:id` regardless of declaration order).
 * - Multiple route layers may match; a handler calling `next()` falls through to the
 *   next one (needed for header/media-type/custom API versioning).
 * - HEAD falls back to GET routes, like Express.
 */
export class Router {
  private readonly middleware: Layer[] = [];
  private readonly staticRoutes = new Map<string, Layer[]>();
  private readonly dynamicRoutes: Layer[] = [];
  private readonly allRoutes: Layer[] = [];

  use(path: string | null, handler: Handler, method = 'ALL'): void {
    const compiled = path === null || isMatchAllPath(path) ? null : compilePath(path);
    this.middleware.push({
      kind: 'middleware',
      method: method.toUpperCase(),
      compiled,
      handler,
      isErrorHandler: handler.length === 4,
    });
  }

  /** Express `app.use(path, fn)` semantics: prefix match. */
  usePrefix(path: string, handler: Handler): void {
    const compiled = isMatchAllPath(path) || normalizePath(path) === '/' ? null : compilePath(path, { end: false });
    this.middleware.push({ kind: 'middleware', method: 'ALL', compiled, handler, isErrorHandler: handler.length === 4 });
  }

  route(method: string, path: string, handler: Handler): void {
    const compiled = compilePath(path);
    const layer: Layer = { kind: 'route', method: method.toUpperCase(), compiled, handler, isErrorHandler: false };
    this.allRoutes.push(layer);
    if (compiled.isStatic) {
      const key = compiled.path.toLowerCase();
      const list = this.staticRoutes.get(key) ?? [];
      list.push(layer);
      this.staticRoutes.set(key, list);
    } else {
      this.dynamicRoutes.push(layer);
    }
  }

  get routes(): readonly Layer[] {
    return this.allRoutes;
  }

  /** Build the ordered stack of layers that apply to this request. */
  match(method: string, pathname: string): MatchedLayer[] {
    const m = method.toUpperCase();
    const out: MatchedLayer[] = [];

    for (const layer of this.middleware) {
      if (!methodMatches(layer.method, m)) continue;
      if (layer.compiled === null) { out.push({ layer, params: {} }); continue; }
      const params = execPath(layer.compiled, pathname);
      if (params) out.push({ layer, params });
    }

    const normalized = normalizePath(pathname).toLowerCase();
    const pushRoutes = (accept: (layerMethod: string) => boolean) => {
      for (const layer of this.staticRoutes.get(normalized) ?? []) {
        if (accept(layer.method)) out.push({ layer, params: {} });
      }
      for (const layer of this.dynamicRoutes) {
        if (!accept(layer.method)) continue;
        const params = execPath(layer.compiled!, pathname);
        if (params) out.push({ layer, params });
      }
    };

    pushRoutes((lm) => methodMatches(lm, m));
    if (m === 'HEAD') pushRoutes((lm) => lm === 'GET');
    return out;
  }
}

function methodMatches(layerMethod: string, requestMethod: string): boolean {
  return layerMethod === 'ALL' || layerMethod === requestMethod;
}
