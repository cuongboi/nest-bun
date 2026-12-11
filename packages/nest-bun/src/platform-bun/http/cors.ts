import type { BunRequest } from './bun-request';
import type { BunResponse } from './bun-response';

type StaticOrigin = boolean | string | RegExp | Array<boolean | string | RegExp>;
type CustomOrigin = (
  requestOrigin: string | undefined,
  callback: (err: Error | null, origin?: StaticOrigin) => void,
) => void;

/** Structurally compatible with Nest's `CorsOptions`. */
export interface BunCorsOptions {
  origin?: StaticOrigin | CustomOrigin;
  methods?: string | string[];
  allowedHeaders?: string | string[];
  exposedHeaders?: string | string[];
  credentials?: boolean;
  maxAge?: number;
  preflightContinue?: boolean;
  optionsSuccessStatus?: number;
}

export type BunCorsOptionsDelegate = (
  req: BunRequest,
  callback: (err: Error | null, options?: BunCorsOptions) => void,
) => void;

const DEFAULTS: BunCorsOptions = {
  origin: '*',
  methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
  preflightContinue: false,
  optionsSuccessStatus: 204,
};

const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(',') : v);

function isOriginAllowed(origin: string, allowed: StaticOrigin): boolean {
  if (Array.isArray(allowed)) return allowed.some((a) => isOriginAllowed(origin, a));
  if (typeof allowed === 'string') return origin === allowed;
  if (allowed instanceof RegExp) return allowed.test(origin);
  return !!allowed;
}

function resolveOrigin(origin: BunCorsOptions['origin'], requestOrigin: string | undefined): Promise<StaticOrigin | undefined> {
  if (typeof origin !== 'function') return Promise.resolve(origin);
  return new Promise((resolve, reject) => origin(requestOrigin, (err, o) => (err ? reject(err) : resolve(o))));
}

export function createCors(optionsOrDelegate: BunCorsOptions | BunCorsOptionsDelegate = {}) {
  return async function bunCors(req: BunRequest, res: BunResponse, next: (err?: unknown) => void) {
    try {
      const opts: BunCorsOptions =
        typeof optionsOrDelegate === 'function'
          ? await new Promise<BunCorsOptions>((resolve, reject) =>
              optionsOrDelegate(req, (err, o) => (err ? reject(err) : resolve({ ...DEFAULTS, ...o }))),
            )
          : { ...DEFAULTS, ...optionsOrDelegate };

      const requestOrigin = req.headers['origin'];
      const allowed = await resolveOrigin(opts.origin, requestOrigin);

      const vary: string[] = [];
      if (allowed === '*' && !opts.credentials) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      } else if (allowed === '*' || (requestOrigin && allowed !== undefined && isOriginAllowed(requestOrigin, allowed))) {
        if (requestOrigin) res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        vary.push('Origin');
      } else if (typeof allowed === 'string') {
        res.setHeader('Access-Control-Allow-Origin', allowed);
        vary.push('Origin');
      }

      if (opts.credentials) res.setHeader('Access-Control-Allow-Credentials', 'true');
      const exposed = list(opts.exposedHeaders);
      if (exposed) res.setHeader('Access-Control-Expose-Headers', exposed);

      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', list(opts.methods) ?? '');
        let allowedHeaders = list(opts.allowedHeaders);
        if (!allowedHeaders) {
          allowedHeaders = req.headers['access-control-request-headers'];
          vary.push('Access-Control-Request-Headers');
        }
        if (allowedHeaders) res.setHeader('Access-Control-Allow-Headers', allowedHeaders);
        if (opts.maxAge !== undefined) res.setHeader('Access-Control-Max-Age', String(opts.maxAge));
        if (vary.length) res.appendHeader('Vary', vary.join(', '));
        if (opts.preflightContinue) return next();
        res.status(opts.optionsSuccessStatus ?? 204);
        res.setHeader('Content-Length', '0');
        res.send(null);
        return;
      }

      if (vary.length) res.appendHeader('Vary', vary.join(', '));
      next();
    } catch (err) {
      next(err);
    }
  };
}
