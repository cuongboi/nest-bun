import { API } from './constants';
import type { JsonSchema, OpenApiParameter } from './types';

/** Anything we can turn into a JSON Schema: TypeBox schema, TypeBoxDto class, Standard Schema, raw JSON Schema. */
export type SchemaLike = JsonSchema | Function | { '~standard': unknown } | object;

export interface ApiOperationOptions {
  summary?: string;
  description?: string;
  operationId?: string;
  deprecated?: boolean;
  externalDocs?: { url: string; description?: string };
}

export interface ApiResponseOptions {
  status: number | `${number}` | 'default' | `${1 | 2 | 3 | 4 | 5}XX`;
  description?: string;
  schema?: SchemaLike;
  /** Default `application/json` */
  contentType?: string;
  headers?: Record<string, { description?: string; schema?: JsonSchema }>;
  example?: unknown;
}

export interface ApiBodyOptions {
  schema?: SchemaLike;
  description?: string;
  required?: boolean;
  /** Default `application/json` */
  contentType?: string;
  example?: unknown;
}

export type ApiParameterOptions = Omit<OpenApiParameter, 'schema'> & { schema?: SchemaLike };

type AnyDecorator = ClassDecorator & MethodDecorator;

function define(key: string, value: unknown, target: object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) {
  const holder = descriptor ? descriptor.value : target;
  Reflect.defineMetadata(key, value, holder);
}

function appendList<T>(key: string, items: T[]): AnyDecorator {
  return ((target: object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    const holder = descriptor ? descriptor.value : target;
    const existing: T[] = Reflect.getMetadata(key, holder) ?? [];
    Reflect.defineMetadata(key, [...existing, ...items], holder);
    return descriptor ?? target;
  }) as AnyDecorator;
}

function setValue(key: string, value: unknown): AnyDecorator {
  return ((target: object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    define(key, value, target, propertyKey, descriptor);
    return descriptor ?? target;
  }) as AnyDecorator;
}

/** Group operations in the docs (class or method). */
export const ApiTags = (...tags: string[]) => appendList<string>(API.TAGS, tags);

export const ApiOperation = (options: ApiOperationOptions): MethodDecorator => setValue(API.OPERATION, options);

/** Document a response. Repeatable; class-level responses apply to every operation. */
export const ApiResponse = (options: ApiResponseOptions) => appendList<ApiResponseOptions>(API.RESPONSES, [options]);
export const ApiOkResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 200 });
export const ApiCreatedResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 201 });
export const ApiNoContentResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 204 });
export const ApiBadRequestResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 400 });
export const ApiUnauthorizedResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 401 });
export const ApiForbiddenResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 403 });
export const ApiNotFoundResponse = (o: Omit<ApiResponseOptions, 'status'> = {}) => ApiResponse({ ...o, status: 404 });

/** Override the request body (otherwise inferred from `@Body()` + TypeBox DTO). */
export const ApiBody = (options: ApiBodyOptions): MethodDecorator => setValue(API.BODY, options);

/** Add/override a parameter. Repeatable. */
export const ApiParameter = (options: ApiParameterOptions) => appendList<ApiParameterOptions>(API.PARAMETERS, [options]);
export const ApiQuery = (o: Omit<ApiParameterOptions, 'in'>) => ApiParameter({ ...o, in: 'query' });
export const ApiParam = (o: Omit<ApiParameterOptions, 'in'>) => ApiParameter({ ...o, in: 'path', required: true });
export const ApiHeader = (o: Omit<ApiParameterOptions, 'in'>) => ApiParameter({ ...o, in: 'header' });

/** Require a security scheme (define it in `setupOpenApi({ securitySchemes })`). */
export const ApiSecurity = (name: string, scopes: string[] = []) =>
  appendList<Record<string, string[]>>(API.SECURITY, [{ [name]: scopes }]);
export const ApiBearerAuth = (name = 'bearer') => ApiSecurity(name);

/** Hide a controller or a single route from the document. */
export const ApiExclude = (exclude = true) => setValue(API.EXCLUDE, exclude);

/** Add `x-` vendor extensions to an operation. */
export const ApiExtension = (key: `x-${string}`, value: unknown) =>
  appendList<[string, unknown]>(API.EXTENSIONS, [[key, value]]);
