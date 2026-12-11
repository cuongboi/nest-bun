# nest-bun

NestJS 12 on Bun: an HTTP + WebSocket adapter, TypeBox DTO validation, and OpenAPI 3.1 generation served with Scalar.

[![npm](https://img.shields.io/npm/v/nest-bun.svg)](https://www.npmjs.com/package/nest-bun)

| Import path | What it does |
| --- | --- |
| `nest-bun/platform-bun` | `BunHttpAdapter` (Bun.serve), `BunWsAdapter` (native Bun WebSockets), `AllExceptionsFilter`, `BunWsExceptionFilter`, multipart upload interceptors, CORS, static files |
| `nest-bun/typebox` | `TypeBoxDto()`, `TypeBoxValidationPipe`, `TypeBoxPipe`, `Serialize` + `TypeBoxSerializerInterceptor`, `toStandard()` for Nest 12 Standard Schema |
| `nest-bun/openapi` | `setupOpenApi(app, options, override?)` with regex `exclude`, decorators (`@ApiTags`, `@ApiResponse`, ...), Scalar UI |

## Install

```bash
bun add nest-bun @nestjs/common @nestjs/core reflect-metadata rxjs
bun add @sinclair/typebox      # for nest-bun/typebox
bun add @nestjs/websockets     # for BunWsAdapter / gateways
```

`nest-bun/platform-bun` requires the Bun runtime (>= 1.1). `nest-bun/typebox` and `nest-bun/openapi` are runtime-agnostic.

Nest needs legacy decorators with metadata in your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "useDefineForClassFields": false
  }
}
```

Import `reflect-metadata` once at the top of your entry file.

## Quick start

```ts
import { NestFactory, HttpAdapterHost, Reflector } from '@nestjs/core';
import { BunHttpAdapter, BunWsAdapter, AllExceptionsFilter, type NestBunApplication } from 'nest-bun/platform-bun';
import { TypeBoxValidationPipe, TypeBoxSerializerInterceptor, registerTypeBoxFormats } from 'nest-bun/typebox';
import { setupOpenApi } from 'nest-bun/openapi';

registerTypeBoxFormats();
const app = await NestFactory.create<NestBunApplication>(AppModule, new BunHttpAdapter());
app.useWebSocketAdapter(new BunWsAdapter(app));
app.useGlobalPipes(new TypeBoxValidationPipe());
app.useGlobalInterceptors(new TypeBoxSerializerInterceptor(app.get(Reflector)));
app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));

await setupOpenApi(
  app,
  {
    info: { title: 'API', version: '1.0.0' },
    exclude: ['^/api/internal(/|$)', '^/health$', '^DELETE /api/admin/.*'],
  },
  (self, { routes }) => {
    self.servers = [{ url: 'https://api.example.com' }];
    return self;
  },
);
await app.listen(3000);
```

## Platform: `nest-bun/platform-bun`

**HTTP adapter.** Extends Nest's `AbstractHttpAdapter`. One `Bun.serve` fetch handler runs an Express-style stack: middleware in registration order, then routes. Static routes are matched before dynamic ones (so `/users/me` beats `/users/:id`), and a handler that calls `next()` falls through to the next matching route, which is how header, media-type and custom API versioning work. `HEAD` falls back to `GET`.

`BunRequest` exposes what Nest's param decorators read (`body`, `query`, `params`, `headers`, `ip`, `hosts`, `rawBody`, `file(s)`, `cookies`) plus the original Web `Request` as `req.nativeRequest`. `BunResponse` resolves to a Web `Response`. It has a buffered fast path (`send`/`json`) and is a real Node `Writable`, so Nest's SSE (`@Sse`) and `@Res()` streaming writes work.

Supported: body parsing (JSON, urlencoded, text, octet-stream, multipart) with a size limit, `rawBody: true`, CORS (Nest `CorsOptions` shape, including delegates), URI/header/media-type/custom versioning, `StreamableFile`, `Response`/`Blob`/`ReadableStream` return values, `@Redirect`, `@Header`, `@HttpCode`, middleware with `forRoutes`/`exclude`, guards, interceptors, filters, `useStaticAssets`, TLS via `httpsOptions`, `enableShutdownHooks`, `app.getUrl()`.

Not supported: view engines (`@Render`), Express-only middleware that relies on Node `req`/`res` internals, and multer (use `BunFileInterceptor`).

Adapter options:

```ts
new BunHttpAdapter({
  bodyLimit: 1024 * 1024, // body parser limit (bytes)
  maxRequestBodySize: 128 * 1024 * 1024, // Bun hard limit
  idleTimeout: 120, // seconds; 0 disables (long SSE streams should send heartbeats)
  trustProxy: false, // honour X-Forwarded-*
});
```

**WebSockets.** `BunWsAdapter` implements Nest's `WebSocketAdapter` on Bun's native WebSockets. Gateways without a port share the HTTP server and are routed by `path`; a gateway with a port gets its own Bun server. The wire format matches `@nestjs/platform-ws`: `{ "event": "...", "data": ... }`. Handlers can return a value (sent back under the same event) or `{ event, data }`.

```ts
app.useWebSocketAdapter(new BunWsAdapter(app, {
  verifyClient: async (req, info) => (await auth(req)) ?? false, // false → 401, object → client.data
  maxPayloadLength: 1024 * 1024,
}));

@WebSocketGateway({ path: '/ws' })
class Gateway {
  @WebSocketServer() server!: BunWsServer; // broadcast(), publish(topic, ...)
  @SubscribeMessage('join')
  join(@ConnectedSocket() c: BunWsClient, @MessageBody() b: JoinDto) {
    c.subscribe(`room:${b.room}`); // Bun pub/sub
  }
}
```

**Filters.** `AllExceptionsFilter` gives every HTTP error one shape, `{ statusCode, errorCode, message, errors?, details?, path, timestamp }`, and forwards WebSocket errors to the client as an `exception` event. `BunWsExceptionFilter` handles `WsException`, `HttpException` (for example from pipes) and unknown errors on gateways. Nest's own `BaseWsExceptionFilter` also reaches the client, because `BunWsClient.emit('exception', ...)` is forwarded over the wire. Scoped filters (`@UseFilters`) work as usual; see `UserNotFoundFilter` in the example.

**Uploads.** `BunFileInterceptor(field, { maxFileSize, mimeTypes, required })`, `BunFilesInterceptor`, and `BunFileFieldsInterceptor` read from `Request.formData()`. Files are `UploadedBunFile` objects (`originalname`, `mimetype`, `size`, `file: File`, `buffer()`).

## Validation: `nest-bun/typebox`

```ts
export const CreateUser = Type.Object(
  { email: Type.String({ format: 'email', errorMessage: 'must be a valid email' }), name: Type.String() },
  { $id: 'CreateUser', additionalProperties: false },
);
export class CreateUserDto extends TypeBoxDto(CreateUser) {} // instance type = Static<typeof CreateUser>

@Post() @Serialize(User)
create(@Body() body: CreateUserDto) {}

@Get() list(@Query() q: ListQueryDto) {} // strings coerced, defaults applied

@Patch(':id') update(@Param('id', new TypeBoxPipe(Type.Integer({ minimum: 1 }))) id: number) {}
```

The pipe pipeline is clean (strip unknown properties), then defaults, then convert (only for `query`, `param` and `custom` sources), then check. Failures throw `TypeBoxValidationException`, a 400 with `{ errorCode: 'VALIDATION_FAILED', source, errors: [{ path, message, type }] }`. Compiled validators are cached per schema.

`TypeBoxModule.forRoot()` registers the pipe as `APP_PIPE` and the common string formats. TypeBox rejects unknown `format`s, so call `registerTypeBoxFormats()` if you don't use the module.

**Nest 12 native path.** DTO classes and `toStandard(schema)` are Standard Schemas, so `@Body({ schema: CreateUserDto })`, `StandardSchemaValidationPipe` and `@nestjs/config` `validationSchema` also accept them. They also expose the Standard JSON Schema extension (`~standard.jsonSchema`).

**Responses.** With `TypeBoxSerializerInterceptor`, `@Serialize(schema)` strips undeclared fields (such as `passwordHash`). The modes are `strip` (default), `warn` and `strict`. The same schema documents the success response in OpenAPI.

## OpenAPI: `nest-bun/openapi`

`setupOpenApi(app, options, override?)` scans controllers, builds OpenAPI 3.1, and registers `GET /openapi.json` and `GET /docs` (Scalar). Call it before `app.listen()`.

Pipeline: **scan → exclude → build → prune → override → check → serve**.

Inference rules:

- **Paths.** Global prefix, URI version and controller/method paths are combined; `:id` becomes `{id}`.
- **Body.** The `@Body()` DTO becomes the `requestBody`. `$id` schemas are hoisted to `components.schemas`, and `Type.Ref` targets are rewritten.
- **Query and path parameters.** `@Query()` and `@Param()` DTOs are flattened into parameters, keeping `required`, `description` and `default`. Single params use the schema from the `schema` option or a `TypeBoxPipe`, falling back to the design type.
- **Multipart.** `@UploadedFile(s)` with the Bun upload interceptors produces a `multipart/form-data` body.
- **Responses.** `@ApiResponse` (and its shortcuts) are used if present. Otherwise the success response comes from `@HttpCode`, or 201 for POST and 200 for everything else, with the schema from `@Serialize` or Nest 12 `@SerializeOptions({ schema })`. `@Sse` sets `text/event-stream`. A 400 `ValidationError` response is added when input is validated.
- **Operations.** `operationId` is `Controller_method` (made unique). The default tag is the controller name. `@ApiSecurity` and `@ApiBearerAuth` set security, and `@ApiExtension` adds `x-` fields.

### `exclude: string[]`

Every entry is a regular expression; strings are never guessed to be plain paths. Each pattern is tested against the full Nest route path, e.g. `/api/v1/users/:id`.

- **Method scoping.** If a pattern starts with an HTTP method and a space (optionally after `^`), it is tested against `"METHOD /path"`, e.g. `^DELETE /api/v\d+/admin/.*`.
- **Anchoring.** Unanchored patterns match anywhere, so use `^...$` for an exact path.
- **Errors and debugging.** Invalid patterns throw `OpenApiExcludeError` at startup, naming the entry. Set `debug: true` to log what each pattern removed.
- **Decorators.** `@ApiExclude()` on a controller or method always applies, in addition to the patterns.

### Override (third argument)

```ts
await setupOpenApi(app, options, async (self, { routes, options }) => {
  self.components ??= {};
  self.components.securitySchemes = { bearer: { type: 'http', scheme: 'bearer' } };
  self['x-hidden'] = routes.filter((r) => r.excluded).map((r) => `${r.method} ${r.path}`);
  return self; // required
});
```

- **Input.** `self` is a deep clone of the post-exclude, post-prune document, so mutating it and returning it is fine, and so is returning a new object. Async overrides are awaited.
- **`ctx.routes`.** Lists every scanned route with `excluded`, `excludedBy` (the pattern or `@ApiExclude`) and `operationId`.
- **Errors.** Returning nothing throws `OpenApiOverrideError` ("did you forget `return self`?"), and errors thrown inside the override are wrapped with `cause`.
- **Checks.** After the override, the document is checked for an `openapi` version of 3.1.x, required `info`, paths starting with `/` and dangling `$ref`s. `validate: 'warn'` (the default) logs problems, `'strict'` throws `OpenApiValidationError`, and `validator: (doc) => string[]` plugs in a full validator.
- **Return value.** `setupOpenApi` returns the final document, and `generateOpenApi()` builds it without registering routes.

### Scalar options

```ts
ui: {
  cdn: 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@<version>', // pin in production
  embedSpec: false, // true = inline the spec, no second request
  configuration: { theme: 'purple', layout: 'modern' }, // passed to Scalar as-is
}
// ui: false → JSON only
```

## Example

A full app (CRUD, query/param coercion, versioning, SSE, upload, guard, middleware, scoped + global filters, WS gateway with rooms, e2e tests) lives in [`examples/basic`](https://github.com/cuongboi/nest-bun/tree/main/examples/basic).

## TypeBox version

`nest-bun/typebox` targets `@sinclair/typebox` 0.34.x. TypeBox 1.x (the `typebox` package) is not supported yet.

## License

MIT
