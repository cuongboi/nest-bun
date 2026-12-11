/**
 * Nest metadata keys (values of `@nestjs/common/constants`), duplicated here because
 * deep imports are not part of Nest 12's public ESM export map.
 */
export const NEST = {
  PATH: 'path',
  METHOD: 'method',
  ROUTE_ARGS: '__routeArguments__',
  CUSTOM_ROUTE_ARGS: '__customRouteArgs__',
  VERSION: '__version__',
  HTTP_CODE: '__httpCode__',
  SSE: '__sse__',
  INTERCEPTORS: '__interceptors__',
  HEADERS: '__headers__',
  REDIRECT: '__redirect__',
  PARAMTYPES: 'design:paramtypes',
  RETURNTYPE: 'design:returntype',
  /** `@SerializeOptions()` (Nest 12 accepts `{ schema }`) */
  CLASS_SERIALIZER_OPTIONS: 'class_serializer:options',
} as const;

/** `RouteParamtypes` enum values from @nestjs/common */
export const ROUTE_PARAM = {
  REQUEST: 0,
  RESPONSE: 1,
  NEXT: 2,
  BODY: 3,
  QUERY: 4,
  PARAM: 5,
  HEADERS: 6,
  SESSION: 7,
  FILE: 8,
  FILES: 9,
  HOST: 10,
  IP: 11,
  RAW_BODY: 12,
} as const;

/** Keys written by other nest-bun modules (string contracts, no import dependency). */
export const INTEROP = {
  RESPONSE_SCHEMA: 'nest-bun:response-schema',
  UPLOAD: '__bunUpload__',
} as const;

/** This package's decorator keys */
export const API = {
  TAGS: 'openapi:tags',
  OPERATION: 'openapi:operation',
  RESPONSES: 'openapi:responses',
  EXCLUDE: 'openapi:exclude',
  SECURITY: 'openapi:security',
  BODY: 'openapi:body',
  PARAMETERS: 'openapi:parameters',
  EXTENSIONS: 'openapi:extensions',
} as const;
