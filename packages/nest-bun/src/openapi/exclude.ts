export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'SEARCH', 'TRACE'] as const;

export interface ExcludeRule {
  /** The original string from options */
  source: string;
  regex: RegExp;
  /** Upper-case method when the pattern is method-scoped (`"DELETE /admin/.*"`) */
  method?: string;
}

export class OpenApiExcludeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OpenApiExcludeError';
  }
}

const METHOD_PREFIX = new RegExp(`^\\^?(${HTTP_METHODS.join('|')})\\s+`, 'i');

/**
 * Every entry is a regular expression (no guessing between "path" and "regex").
 *
 * - Tested against the full Nest route path: global prefix + version + controller + method path,
 *   with Nest-style params, e.g. `/api/v1/users/:id`.
 * - If the pattern starts with an HTTP method and a space (optionally after `^`), it is tested
 *   against `"METHOD /path"` instead, e.g. `^DELETE /api/v1/admin/.*`.
 * - Unanchored patterns match anywhere ("contains"); use `^...$` for exact matches.
 * - Invalid patterns throw at startup, naming the offending entry.
 */
export function compileExclude(patterns: readonly string[] = []): ExcludeRule[] {
  return patterns.map((source, index) => {
    if (typeof source !== 'string' || source.length === 0) {
      throw new OpenApiExcludeError(`openapi.exclude[${index}] must be a non-empty string`);
    }
    const m = METHOD_PREFIX.exec(source);
    try {
      return { source, regex: new RegExp(source), method: m ? m[1].toUpperCase() : undefined };
    } catch (err) {
      throw new OpenApiExcludeError(`openapi.exclude[${index}] is not a valid regular expression: ${JSON.stringify(source)} (${(err as Error).message})`, { cause: err });
    }
  });
}

/** Returns the first rule that excludes the route, or undefined. */
export function matchExclude(rules: readonly ExcludeRule[], method: string, path: string): ExcludeRule | undefined {
  const upper = method.toUpperCase();
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    if (rule.method) {
      if (rule.method === upper && rule.regex.test(`${upper} ${path}`)) return rule;
    } else if (rule.regex.test(path)) {
      return rule;
    }
  }
  return undefined;
}
