/**
 * Compiles Nest/Express-style route paths into regular expressions.
 *
 * Supported syntax:
 *   /users/:id            named parameter (one segment)
 *   /users/:id?           optional parameter (the leading slash becomes optional too)
 *   /files/:name(\\d+)    parameter with a custom pattern (legacy path-to-regexp)
 *   /assets/*  /assets/*path  /assets/{*path}  /assets/(.*)   wildcards (may span segments)
 *   /users{/:id}          optional group (path-to-regexp v8)
 *
 * Matching is case-insensitive and tolerates one trailing slash, like Express' default.
 */

export interface CompiledPath {
  readonly path: string;
  readonly regex: RegExp;
  readonly keys: readonly string[];
  /** true when the path has no parameters, wildcards or groups */
  readonly isStatic: boolean;
}

const MATCH_ALL = new Set(['', '*', '/*', '(.*)', '/(.*)', '/{*path}', '{*path}', '/*path', '*path', '/{*splat}', '/*splat']);

export function normalizePath(path: string): string {
  let p = (path ?? '').trim();
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

export function isMatchAllPath(path: string): boolean {
  return MATCH_ALL.has((path ?? '').trim());
}

function escapeRegex(ch: string): string {
  return /[.*+?^${}()|[\]\\/]/.test(ch) ? '\\' + ch : ch;
}

function findClosingParen(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return i; }
  }
  throw new Error(`Unbalanced parenthesis in route path: ${src}`);
}

export function compilePath(path: string, options: { end?: boolean } = {}): CompiledPath {
  const end = options.end ?? true;
  const p = normalizePath(path);
  const keys: string[] = [];
  let src = '';
  let wildcardIndex = 0;
  let isStatic = true;
  let i = 0;

  while (i < p.length) {
    const ch = p[i];

    if (ch === ':') {
      const m = /^:([A-Za-z0-9_$]+)/.exec(p.slice(i));
      if (m) {
        isStatic = false;
        keys.push(m[1]);
        i += m[0].length;
        let pattern = '[^/]+?';
        if (p[i] === '(') {
          const close = findClosingParen(p, i);
          pattern = p.slice(i + 1, close);
          i = close + 1;
        }
        const optional = p[i] === '?';
        if (optional) i++;
        if (optional && src.endsWith('\\/')) {
          src = src.slice(0, -2) + `(?:\\/(${pattern}))?`;
        } else {
          src += optional ? `(${pattern})?` : `(${pattern})`;
        }
        continue;
      }
    }

    if (ch === '*') {
      const m = /^\*([A-Za-z0-9_$]+)?/.exec(p.slice(i))!;
      isStatic = false;
      keys.push(m[1] ?? String(wildcardIndex++));
      i += m[0].length;
      src += '(.*)';
      continue;
    }

    if (ch === '(' && p.startsWith('(.*)', i)) {
      isStatic = false;
      keys.push(String(wildcardIndex++));
      i += 4;
      src += '(.*)';
      continue;
    }

    if (ch === '{') { isStatic = false; src += '(?:'; i++; continue; }
    if (ch === '}') { src += ')?'; i++; continue; }

    src += escapeRegex(ch);
    i++;
  }

  if (src === '\\/') src = '';
  const regex = end
    ? new RegExp(`^${src}\\/?$`, 'i')
    : new RegExp(`^${src}(?:\\/|$)`, 'i');
  return { path: p, regex, keys, isStatic };
}

export function execPath(compiled: CompiledPath, pathname: string): Record<string, string> | null {
  const m = compiled.regex.exec(pathname);
  if (!m) return null;
  const params: Record<string, string> = {};
  compiled.keys.forEach((key, idx) => {
    const raw = m[idx + 1];
    if (raw === undefined) return;
    params[key] = safeDecode(raw);
  });
  return params;
}

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
