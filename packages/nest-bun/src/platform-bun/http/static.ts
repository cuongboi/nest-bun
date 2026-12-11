import { resolve, sep, join } from 'node:path';
import { getBun } from '../bun-runtime';
import { normalizePath, safeDecode } from './path-matcher';
import type { BunRequest } from './bun-request';
import type { BunResponse } from './bun-response';

export interface ServeStaticOptions {
  /** URL prefix, e.g. `/public`. Default `/`. */
  prefix?: string;
  /** Index file served for directory requests. `false` disables. Default `index.html`. */
  index?: string | false;
  /** Cache-Control max-age in seconds. */
  maxAge?: number;
  /** Serve dotfiles. Default false. */
  dotfiles?: boolean;
  /** Extra headers for every file. */
  setHeaders?: (res: BunResponse, path: string) => void;
}

export function createServeStatic(root: string, options: ServeStaticOptions = {}) {
  const base = resolve(root);
  const prefix = normalizePath(options.prefix ?? '/');
  const index = options.index ?? 'index.html';

  return async function bunServeStatic(req: BunRequest, res: BunResponse, next: (err?: unknown) => void) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel = req.path;
    if (prefix !== '/') {
      if (rel !== prefix && !rel.startsWith(prefix + '/')) return next();
      rel = rel.slice(prefix.length) || '/';
    }
    rel = safeDecode(rel);
    if (rel.includes('\0')) return next();
    if (!options.dotfiles && rel.split('/').some((s) => s.startsWith('.') && s.length > 1)) return next();

    let filePath = resolve(join(base, rel));
    if (filePath !== base && !filePath.startsWith(base + sep)) return next(); // traversal guard
    if (rel.endsWith('/') || filePath === base) {
      if (!index) return next();
      filePath = join(filePath, index);
    }

    try {
      const file = getBun().file(filePath);
      if (!(await file.exists())) return next();
      if (options.maxAge !== undefined) res.setHeader('Cache-Control', `public, max-age=${options.maxAge}`);
      if (file.type && !res.hasHeader('content-type')) res.setHeader('Content-Type', file.type);
      options.setHeaders?.(res, filePath);
      res.send(file);
    } catch {
      next();
    }
  };
}
