import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { API, INTEROP, NEST, ROUTE_PARAM } from './constants';
import type { ApiBodyOptions, ApiOperationOptions, ApiParameterOptions, ApiResponseOptions } from './decorators';
import { pathParamNames, type ScannedRoute } from './scanner';
import { SchemaRegistry, resolveSchema } from './schema';
import type { JsonSchema, OpenApiDocument, OpenApiOperation, OpenApiParameter, OpenApiRequestBody, OpenApiResponse } from './types';

export interface BuildOptions {
  info: OpenApiDocument['info'];
  servers?: OpenApiDocument['servers'];
  tags?: OpenApiDocument['tags'];
  securitySchemes?: Record<string, Record<string, unknown>>;
  /** Global security requirement applied to every operation. */
  security?: Array<Record<string, string[]>>;
  /** Extra schemas to register as components (e.g. targets of `Type.Ref`). */
  schemas?: unknown[];
  /** Default tag when none is declared: controller name without `Controller`. Default true. */
  tagByController?: boolean;
  /** Add a 400 `ValidationError` response to operations that validate input. Default true. */
  validationErrorResponse?: boolean;
  /** Called for each generated operation, before the document-level override. */
  operationHook?: (operation: OpenApiOperation, route: ScannedRoute) => OpenApiOperation | void;
}

interface RouteArg {
  index: number;
  data?: unknown;
  pipes?: unknown[];
  schema?: unknown;
  options?: { schema?: unknown };
}

const VALIDATION_ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['statusCode', 'errorCode', 'message'],
  properties: {
    statusCode: { type: 'integer', const: 400 },
    errorCode: { type: 'string', const: 'VALIDATION_FAILED' },
    message: { type: 'string' },
    source: { type: 'string' },
    errors: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'message'],
        properties: { path: { type: 'string' }, message: { type: 'string' }, type: { type: 'integer' } },
      },
    },
  },
};

export class DocumentBuilder {
  private readonly registry = new SchemaRegistry();
  private readonly operationIds = new Set<string>();

  constructor(private readonly options: BuildOptions) {}

  get warnings(): string[] {
    return this.registry.warnings;
  }

  build(routes: ScannedRoute[]): OpenApiDocument {
    for (const extra of this.options.schemas ?? []) {
      const s = resolveSchema(extra);
      if (s) this.registry.register(s);
    }

    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      info: this.options.info,
      ...(this.options.servers ? { servers: this.options.servers } : {}),
      paths: {},
    };

    const usedTags = new Set<string>();
    for (const route of routes) {
      const item = (doc.paths[route.openApiPath] ??= {});
      const method = route.method as keyof typeof item & 'get';
      if (item[method]) {
        this.registry.warnings.push(`Duplicate operation ${route.method.toUpperCase()} ${route.openApiPath} (${route.controller.name}.${route.handlerName}) skipped`);
        continue;
      }
      let operation = this.buildOperation(route);
      operation = this.options.operationHook?.(operation, route) ?? operation;
      operation.tags?.forEach((t) => usedTags.add(t));
      item[method] = operation;
    }

    const needsValidationError = JSON.stringify(doc.paths).includes('#/components/schemas/ValidationError');
    if (needsValidationError && !this.registry.components.ValidationError) {
      this.registry.components.ValidationError = VALIDATION_ERROR_SCHEMA;
    }

    const components: NonNullable<OpenApiDocument['components']> = {};
    if (Object.keys(this.registry.components).length) components.schemas = this.registry.components;
    if (this.options.securitySchemes) components.securitySchemes = this.options.securitySchemes;
    if (Object.keys(components).length) doc.components = components;
    if (this.options.security) doc.security = this.options.security;

    const declared = new Map((this.options.tags ?? []).map((t) => [t.name, t]));
    const tags = [...declared.values()];
    for (const t of usedTags) if (!declared.has(t)) tags.push({ name: t });
    if (tags.length) doc.tags = tags;
    return doc;
  }

  private meta<T>(key: string, route: ScannedRoute): { method?: T; controller?: T } {
    return {
      method: Reflect.getMetadata(key, route.handler),
      controller: Reflect.getMetadata(key, route.controller),
    };
  }

  private buildOperation(route: ScannedRoute): OpenApiOperation {
    const op = (Reflect.getMetadata(API.OPERATION, route.handler) ?? {}) as ApiOperationOptions;
    const tagsMeta = this.meta<string[]>(API.TAGS, route);
    let tags = [...(tagsMeta.controller ?? []), ...(tagsMeta.method ?? [])];
    if (!tags.length && this.options.tagByController !== false) {
      tags = [route.controller.name.replace(/Controller$/, '') || route.controller.name];
    }

    const operation: OpenApiOperation = {
      operationId: this.uniqueOperationId(op.operationId ?? `${route.controller.name.replace(/Controller$/, '')}_${route.handlerName}`),
      ...(op.summary ? { summary: op.summary } : {}),
      ...(op.description ? { description: op.description } : {}),
      ...(tags.length ? { tags: [...new Set(tags)] } : {}),
      ...(op.deprecated ? { deprecated: true } : {}),
      ...(op.externalDocs ? { externalDocs: op.externalDocs } : {}),
      responses: {},
    };

    const { parameters, requestBody, validates } = this.buildInputs(route);
    if (parameters.length) operation.parameters = parameters;
    if (requestBody) operation.requestBody = requestBody;
    operation.responses = this.buildResponses(route, validates);

    const security = this.meta<Array<Record<string, string[]>>>(API.SECURITY, route);
    const sec = [...(security.controller ?? []), ...(security.method ?? [])];
    if (sec.length) operation.security = sec;

    const ext = this.meta<Array<[string, unknown]>>(API.EXTENSIONS, route);
    for (const [k, v] of [...(ext.controller ?? []), ...(ext.method ?? [])]) (operation as unknown as Record<string, unknown>)[k] = v;
    if (route.version) operation['x-api-version'] = route.version;
    return operation;
  }

  private uniqueOperationId(base: string): string {
    let id = base;
    let n = 2;
    while (this.operationIds.has(id)) id = `${base}_${n++}`;
    this.operationIds.add(id);
    return id;
  }

  /** Returns the schema for a parameter and whether it comes from an explicit validator (schema option or pipe). */
  private argSchema(arg: RouteArg, metatype: unknown): { schema?: JsonSchema; validated: boolean } {
    const explicit =
      arg.schema ??
      arg.options?.schema ??
      (arg.data && typeof arg.data === 'object' ? (arg.data as { schema?: unknown }).schema : undefined);
    if (explicit) {
      const schema = resolveSchema(explicit);
      return { schema, validated: !!schema };
    }
    for (const pipe of arg.pipes ?? []) {
      const schema = resolveSchema((pipe as { schema?: unknown })?.schema);
      if (schema) return { schema, validated: true };
    }
    const schema = resolveSchema(metatype);
    const isPrimitive = [String, Number, Boolean, Object, Array, Date].includes(metatype as any);
    return { schema, validated: !!schema && !isPrimitive };
  }

  private buildInputs(route: ScannedRoute): { parameters: OpenApiParameter[]; requestBody?: OpenApiRequestBody; validates: boolean } {
    const args: Record<string, RouteArg> = Reflect.getMetadata(NEST.ROUTE_ARGS, route.controller, route.handlerName) ?? {};
    const paramTypes: unknown[] = Reflect.getMetadata(NEST.PARAMTYPES, route.controller.prototype, route.handlerName) ?? [];

    const params = new Map<string, OpenApiParameter>();
    const key = (p: OpenApiParameter) => `${p.in}:${p.name}`;
    let bodySchema: JsonSchema | undefined;
    const bodyProps: Record<string, JsonSchema> = {};
    let hasFiles = false;
    let validates = false;

    for (const [rawKey, arg] of Object.entries(args)) {
      const type = Number(rawKey.split(':')[0]);
      if (Number.isNaN(type)) continue; // custom param decorator
      const metatype = paramTypes[arg.index];
      const data = typeof arg.data === 'string' ? arg.data : undefined;
      const { schema, validated } = this.argSchema(arg, metatype);
      if (validated) validates = true;

      switch (type) {
        case ROUTE_PARAM.BODY:
          if (data) bodyProps[data] = schema ?? {};
          else bodySchema = schema ?? { type: 'object' };
          break;
        case ROUTE_PARAM.QUERY:
        case ROUTE_PARAM.PARAM:
        case ROUTE_PARAM.HEADERS: {
          const location = type === ROUTE_PARAM.QUERY ? 'query' : type === ROUTE_PARAM.PARAM ? 'path' : 'header';
          if (data) {
            const p: OpenApiParameter = { name: data, in: location, required: location === 'path' ? true : undefined, schema: this.registry.convert(schema ?? { type: 'string' }) };
            if (p.required === undefined) delete p.required;
            params.set(key(p), p);
          } else if (schema) {
            for (const p of this.flatten(schema, location)) params.set(key(p), p);
          }
          break;
        }
        case ROUTE_PARAM.FILE:
        case ROUTE_PARAM.FILES:
          hasFiles = true;
          break;
      }
    }

    // path params present in the URL but not declared
    for (const name of pathParamNames(route.openApiPath)) {
      if (!params.has(`path:${name}`)) params.set(`path:${name}`, { name, in: 'path', required: true, schema: { type: 'string' } });
    }

    // manual @ApiParameter / @ApiQuery / ...
    const manual = this.meta<ApiParameterOptions[]>(API.PARAMETERS, route);
    for (const m of [...(manual.controller ?? []), ...(manual.method ?? [])]) {
      const { schema, ...rest } = m;
      const p: OpenApiParameter = { ...rest };
      const s = resolveSchema(schema);
      if (s) p.schema = this.registry.convert(s);
      else p.schema ??= { type: 'string' };
      params.set(key(p), { ...params.get(key(p)), ...p });
    }

    let requestBody: OpenApiRequestBody | undefined;
    const apiBody = Reflect.getMetadata(API.BODY, route.handler) as ApiBodyOptions | undefined;

    if (apiBody) {
      const s = resolveSchema(apiBody.schema);
      requestBody = {
        ...(apiBody.description ? { description: apiBody.description } : {}),
        required: apiBody.required ?? true,
        content: {
          [apiBody.contentType ?? 'application/json']: {
            ...(s ? { schema: this.registry.convert(s) } : {}),
            ...(apiBody.example !== undefined ? { example: apiBody.example } : {}),
          },
        },
      };
    } else if (hasFiles) {
      requestBody = { required: true, content: { 'multipart/form-data': { schema: this.multipartSchema(route, bodySchema, bodyProps) } } };
    } else if (bodySchema || Object.keys(bodyProps).length) {
      const schema = bodySchema
        ? this.registry.convert(bodySchema)
        : { type: 'object', properties: Object.fromEntries(Object.entries(bodyProps).map(([k, v]) => [k, this.registry.convert(v)])) };
      requestBody = { required: true, content: { 'application/json': { schema } } };
    }

    return { parameters: [...params.values()], requestBody, validates };
  }

  private flatten(schema: JsonSchema, location: 'query' | 'path' | 'header'): OpenApiParameter[] {
    const props = schema.properties as Record<string, JsonSchema> | undefined;
    if (!props) return [];
    const required = new Set((schema.required as string[] | undefined) ?? []);
    return Object.entries(props).map(([name, propSchema]) => {
      const converted = this.registry.convert(propSchema);
      const { description, ...rest } = converted as JsonSchema & { description?: string };
      const p: OpenApiParameter = {
        name: location === 'header' ? name.toLowerCase() : name,
        in: location,
        schema: rest,
      };
      if (location === 'path' || required.has(name)) p.required = true;
      if (typeof description === 'string') p.description = description;
      if (converted.deprecated === true) p.deprecated = true;
      if (location === 'query' && (rest.type === 'object' || (rest as JsonSchema).$ref)) p.style = 'deepObject';
      return p;
    });
  }

  private multipartSchema(route: ScannedRoute, bodySchema: JsonSchema | undefined, bodyProps: Record<string, JsonSchema>): JsonSchema {
    const interceptors: unknown[] = [
      ...(Reflect.getMetadata(NEST.INTERCEPTORS, route.controller) ?? []),
      ...(Reflect.getMetadata(NEST.INTERCEPTORS, route.handler) ?? []),
    ];
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    const binary = { type: 'string', format: 'binary' };
    let found = false;
    for (const i of interceptors) {
      const meta = (i as Record<string, unknown> | undefined)?.[INTEROP.UPLOAD] as
        | { field: string; multiple: boolean; fields?: Array<{ name: string; maxCount?: number }> }
        | undefined;
      if (!meta) continue;
      found = true;
      if (meta.fields) {
        for (const f of meta.fields) properties[f.name] = { type: 'array', items: binary, ...(f.maxCount ? { maxItems: f.maxCount } : {}) };
      } else {
        properties[meta.field] = meta.multiple ? { type: 'array', items: binary } : binary;
        required.push(meta.field);
      }
    }
    if (!found) properties.file = binary;

    const raw = bodySchema && !bodySchema.$ref ? bodySchema : undefined;
    const fieldProps = { ...((raw?.properties as Record<string, JsonSchema>) ?? {}), ...bodyProps };
    for (const [k, v] of Object.entries(fieldProps)) properties[k] = this.registry.convert({ ...v, $id: undefined });
    return { type: 'object', properties, ...(required.length ? { required } : {}) };
  }

  private buildResponses(route: ScannedRoute, validates: boolean): Record<string, OpenApiResponse> {
    const declared = this.meta<ApiResponseOptions[]>(API.RESPONSES, route);
    const all = [...(declared.controller ?? []), ...(declared.method ?? [])];
    const responses: Record<string, OpenApiResponse> = {};
    const isSse = Reflect.getMetadata(NEST.SSE, route.handler) === true;
    const defaultContentType = isSse ? 'text/event-stream' : 'application/json';

    for (const r of all) {
      const s = resolveSchema(r.schema);
      responses[String(r.status)] = {
        description: r.description ?? defaultDescription(Number(r.status)),
        ...(r.headers ? { headers: r.headers } : {}),
        ...(s || r.example !== undefined
          ? {
              content: {
                [r.contentType ?? defaultContentType]: {
                  ...(s ? { schema: this.registry.convert(s) } : {}),
                  ...(r.example !== undefined ? { example: r.example } : {}),
                },
              },
            }
          : {}),
      };
    }

    const hasSuccess = Object.keys(responses).some((s) => s.startsWith('2') || s === 'default');
    if (!hasSuccess) {
      const methodMeta = Reflect.getMetadata(NEST.METHOD, route.handler);
      const status = Reflect.getMetadata(NEST.HTTP_CODE, route.handler) ?? (methodMeta === RequestMethod.POST ? 201 : 200);
      const responseSchema =
        Reflect.getMetadata(INTEROP.RESPONSE_SCHEMA, route.handler) ??
        Reflect.getMetadata(INTEROP.RESPONSE_SCHEMA, route.controller) ??
        (Reflect.getMetadata(NEST.CLASS_SERIALIZER_OPTIONS, route.handler) as { schema?: unknown } | undefined)?.schema;
      const s = resolveSchema(responseSchema);
      responses[String(status)] = {
        description: defaultDescription(status),
        ...(s ? { content: { [defaultContentType]: { schema: this.registry.convert(s) } } } : {}),
      };
    }

    if (validates && this.options.validationErrorResponse !== false && !responses['400']) {
      responses['400'] = {
        description: 'Validation failed',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ValidationError' } } },
      };
    }
    return responses;
  }
}

function defaultDescription(status: number): string {
  const map: Record<number, string> = {
    200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found',
    304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
    409: 'Conflict', 413: 'Payload Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Entity',
    429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable',
  };
  return map[status] ?? 'Response';
}
