import { Logger, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, type BuildOptions } from './builder';
import { compileExclude, matchExclude } from './exclude';
import { findDanglingRefs, pruneComponentSchemas } from './refs';
import { renderScalarHtml, type ScalarOptions } from './scalar';
import { scanRoutes } from './scanner';
import type { OpenApiDocument } from './types';

export interface OpenApiOptions extends Omit<BuildOptions, 'info'> {
  info: BuildOptions['info'];
  /** Scalar UI path. Default `/docs`. */
  path?: string;
  /** JSON document path. Default `/openapi.json`. */
  jsonPath?: string;
  /**
   * Routes to leave out. Every entry is a regular expression tested against the full route path
   * (`/api/v1/users/:id`). Prefix with an HTTP method and a space to scope it: `^DELETE /api/.*`.
   */
  exclude?: string[];
  /** Remove unreferenced component schemas. Default true. */
  prune?: boolean;
  /** `'warn'` (default) logs problems; `'strict'` throws; `'off'` skips checks. */
  validate?: 'off' | 'warn' | 'strict';
  /** Plug a full OpenAPI validator; return a list of problems. Runs in warn/strict modes. */
  validator?: (doc: OpenApiDocument) => string[] | Promise<string[]>;
  /** Scalar options, or `false` to serve only the JSON document. */
  ui?: ScalarOptions | false;
  /** Log which routes each exclude pattern removed. */
  debug?: boolean;
  /** Do not register HTTP routes (just build and return the document). */
  serve?: boolean;
}

export interface OpenApiRouteInfo {
  readonly method: string;
  readonly path: string;
  readonly openApiPath: string;
  readonly operationId?: string;
  readonly controller: string;
  readonly handler: string;
  readonly excluded: boolean;
  /** The exclude pattern (or `@ApiExclude`) that removed it */
  readonly excludedBy?: string;
}

export interface OpenApiOverrideContext {
  readonly routes: ReadonlyArray<OpenApiRouteInfo>;
  readonly options: Readonly<OpenApiOptions>;
}

/** Receives the generated document (a deep clone) and returns the final one. */
export type OpenApiOverride = (
  self: OpenApiDocument,
  ctx: OpenApiOverrideContext,
) => OpenApiDocument | Promise<OpenApiDocument>;

export class OpenApiOverrideError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OpenApiOverrideError';
  }
}

export class OpenApiValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`OpenAPI document is invalid:\n - ${problems.join('\n - ')}`);
    this.name = 'OpenApiValidationError';
  }
}

const logger = new Logger('OpenAPI');

/**
 * Build the OpenAPI 3.1 document from the app's controllers and serve it with Scalar.
 *
 * Pipeline: scan → exclude (patterns + `@ApiExclude`) → build → prune → **override** → check → serve.
 * Call it before `app.listen()` / `app.init()`.
 */
export async function generateOpenApi(
  app: INestApplication,
  options: OpenApiOptions,
  override?: OpenApiOverride,
): Promise<{ document: OpenApiDocument; routes: OpenApiRouteInfo[] }> {
  const rules = compileExclude(options.exclude ?? []);
  const scanned = scanRoutes(app);

  const included: typeof scanned = [];
  const excludedBy = new Map<(typeof scanned)[number], string>();
  for (const route of scanned) {
    if (route.decoratorExcluded) {
      excludedBy.set(route, '@ApiExclude');
      continue;
    }
    const rule = matchExclude(rules, route.method, route.path);
    if (rule) excludedBy.set(route, rule.source);
    else included.push(route);
  }

  if (options.debug) {
    for (const rule of rules) {
      const hits = scanned.filter((r) => excludedBy.get(r) === rule.source).map((r) => `${r.method.toUpperCase()} ${r.path}`);
      logger.log(`exclude ${JSON.stringify(rule.source)} → ${hits.length ? hits.join(', ') : 'no routes'}`);
    }
  }

  const builder = new DocumentBuilder(options);
  let document = builder.build(included);
  for (const w of builder.warnings) logger.warn(w);
  if (options.prune !== false) pruneComponentSchemas(document);

  const operationIds = new Map<string, string>();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, op] of Object.entries(item)) {
      const id = (op as { operationId?: string })?.operationId;
      if (id) operationIds.set(`${method} ${path}`, id);
    }
  }
  const routes: OpenApiRouteInfo[] = scanned.map((r) => {
    const by = excludedBy.get(r);
    return Object.freeze({
      method: r.method.toUpperCase(),
      path: r.path,
      openApiPath: r.openApiPath,
      operationId: operationIds.get(`${r.method} ${r.openApiPath}`),
      controller: r.controller.name,
      handler: r.handlerName,
      excluded: by !== undefined,
      ...(by ? { excludedBy: by } : {}),
    });
  });

  if (override) {
    let result: unknown;
    try {
      result = await override(structuredClone(document), {
        routes: Object.freeze([...routes]),
        options: Object.freeze({ ...options }),
      });
    } catch (err) {
      throw new OpenApiOverrideError(`OpenAPI override threw: ${(err as Error)?.message ?? err}`, { cause: err });
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new OpenApiOverrideError('OpenAPI override must return the document object (did you forget `return self`?)');
    }
    document = result as OpenApiDocument;
  }

  await checkDocument(document, options);
  return { document, routes };
}

async function checkDocument(doc: OpenApiDocument, options: OpenApiOptions): Promise<void> {
  const mode = options.validate ?? 'warn';
  if (mode === 'off') return;
  const problems: string[] = [];
  if (typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3.1')) problems.push(`"openapi" should be 3.1.x (got ${JSON.stringify(doc.openapi)})`);
  if (!doc.info?.title || !doc.info?.version) problems.push('"info.title" and "info.version" are required');
  if (!doc.paths || typeof doc.paths !== 'object') problems.push('"paths" must be an object');
  else for (const p of Object.keys(doc.paths)) if (!p.startsWith('/')) problems.push(`path "${p}" must start with "/"`);
  for (const ref of findDanglingRefs(doc)) problems.push(`dangling $ref "${ref}"`);
  if (options.validator) problems.push(...(await options.validator(doc)));
  if (!problems.length) return;
  if (mode === 'strict') throw new OpenApiValidationError(problems);
  for (const p of problems) logger.warn(p);
}

/**
 * Generate the document and register `GET {jsonPath}` + `GET {path}` (Scalar) on the HTTP adapter.
 *
 * ```ts
 * await setupOpenApi(app, { info, exclude: ['^/api/internal(/|$)'] }, (self) => {
 *   self.servers = [{ url: 'https://api.example.com' }];
 *   return self;
 * });
 * ```
 */
export async function setupOpenApi(
  app: INestApplication,
  options: OpenApiOptions,
  override?: OpenApiOverride,
): Promise<OpenApiDocument> {
  const { document } = await generateOpenApi(app, options, override);
  if (options.serve === false) return document;

  const adapter = app.getHttpAdapter();
  const jsonPath = options.jsonPath ?? '/openapi.json';
  const docsPath = options.path ?? '/docs';
  const json = JSON.stringify(document);

  adapter.get(jsonPath, (_req: unknown, res: unknown) => {
    adapter.setHeader(res, 'Content-Type', 'application/json; charset=utf-8');
    adapter.setHeader(res, 'Cache-Control', 'no-cache');
    adapter.reply(res, json, 200);
  });

  if (options.ui !== false) {
    const html = renderScalarHtml({ title: document.info.title, specUrl: jsonPath, spec: document, options: options.ui ?? {} });
    adapter.get(docsPath, (_req: unknown, res: unknown) => {
      adapter.setHeader(res, 'Content-Type', 'text/html; charset=utf-8');
      adapter.reply(res, html, 200);
    });
  }
  logger.log(`OpenAPI: ${jsonPath}${options.ui !== false ? ` · Scalar UI: ${docsPath}` : ''}`);
  return document;
}
