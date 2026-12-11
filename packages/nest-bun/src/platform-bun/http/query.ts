const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type QueryValue = string | string[] | QueryObject | QueryObject[];
export interface QueryObject {
  [key: string]: QueryValue;
}

/**
 * Parses URLSearchParams into a plain object.
 *   a=1&a=2        -> { a: ['1', '2'] }
 *   a[]=1          -> { a: ['1'] }
 *   a[b]=1&a[c]=2  -> { a: { b: '1', c: '2' } }
 * Prototype-polluting keys are ignored.
 */
export function parseQuery(params: URLSearchParams, maxDepth = 5): QueryObject {
  const out: QueryObject = {};
  for (const [rawKey, value] of params) {
    const parts = splitKey(rawKey, maxDepth);
    if (parts.length === 0 || parts.some((p) => FORBIDDEN_KEYS.has(p))) continue;
    assign(out, parts, value);
  }
  return out;
}

function splitKey(key: string, maxDepth: number): string[] {
  const first = key.indexOf('[');
  if (first <= 0) return key ? [key] : [];
  const parts = [key.slice(0, first)];
  const re = /\[([^\]]*)\]/g;
  re.lastIndex = first;
  let m: RegExpExecArray | null;
  while ((m = re.exec(key)) && parts.length <= maxDepth) parts.push(m[1]);
  return parts;
}

function assign(target: QueryObject, parts: string[], value: string): void {
  let node: any = target;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const last = i === parts.length - 1;
    const nextIsArray = parts[i + 1] === '';

    if (last) {
      if (part === '') {
        if (Array.isArray(node)) node.push(value);
        return;
      }
      const existing = node[part];
      if (existing === undefined) node[part] = value;
      else if (Array.isArray(existing)) existing.push(value);
      else if (typeof existing === 'string') node[part] = [existing, value];
      return;
    }

    if (part === '') return; // nested objects inside [] arrays are not supported
    if (nextIsArray) {
      const existing = node[part];
      if (existing === undefined) node[part] = [];
      else if (typeof existing === 'string') node[part] = [existing];
      if (!Array.isArray(node[part])) return;
      if (parts.length === i + 2) { node[part].push(value); return; }
      return;
    }
    if (node[part] === undefined || typeof node[part] !== 'object' || Array.isArray(node[part])) {
      node[part] = {};
    }
    node = node[part];
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.slice(0, idx).trim();
    if (!key || FORBIDDEN_KEYS.has(key) || key in out) continue;
    let val = pair.slice(idx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    try { out[key] = decodeURIComponent(val); } catch { out[key] = val; }
  }
  return out;
}

export interface CookieOptions {
  maxAge?: number; // seconds
  expires?: Date;
  path?: string;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'strict' | 'lax' | 'none' | boolean;
  partitioned?: boolean;
}

export function serializeCookie(name: string, value: string, opts: CookieOptions = {}): string {
  if (!/^[\w!#$%&'*.^`|~+-]+$/.test(name)) throw new TypeError(`Invalid cookie name: ${name}`);
  let str = `${name}=${encodeURIComponent(value)}`;
  if (opts.maxAge !== undefined) str += `; Max-Age=${Math.floor(opts.maxAge)}`;
  if (opts.domain) str += `; Domain=${opts.domain}`;
  str += `; Path=${opts.path ?? '/'}`;
  if (opts.expires) str += `; Expires=${opts.expires.toUTCString()}`;
  if (opts.httpOnly) str += '; HttpOnly';
  if (opts.secure) str += '; Secure';
  if (opts.partitioned) str += '; Partitioned';
  if (opts.sameSite) {
    const s = opts.sameSite === true ? 'Strict' : opts.sameSite[0].toUpperCase() + opts.sameSite.slice(1);
    str += `; SameSite=${s}`;
  }
  return str;
}
