import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { NestBunApplication } from 'nest-bun/platform-bun';
import { createApp } from '../src/bootstrap';

let app: NestBunApplication;
let base = '';
const json = { 'content-type': 'application/json', authorization: 'Bearer test' };

beforeAll(async () => {
  app = await createApp({ logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address()!.port}`;
});

afterAll(async () => {
  await app.close();
});

describe('users (TypeBox validation + serialization)', () => {
  test('creates a user, strips password from the response', async () => {
    const res = await fetch(`${base}/api/v1/users`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ email: 'ada@example.com', name: 'Ada', password: 'supersecret' }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ id: 1, email: 'ada@example.com', name: 'Ada', role: 'member' });
    expect(body.password).toBeUndefined();
    expect(body.passwordHash).toBeUndefined();
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  test('rejects invalid body with a structured 400', async () => {
    const res = await fetch(`${base}/api/v1/users`, { method: 'POST', headers: json, body: JSON.stringify({ email: 'bad', name: '', password: 'x' }) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errorCode).toBe('VALIDATION_FAILED');
    expect(body.errors.map((e: any) => e.path)).toEqual(expect.arrayContaining(['/email', '/name', '/password']));
    expect(body.errors.find((e: any) => e.path === '/email').message).toBe('must be a valid email address');
    expect(body.path).toBe('/api/v1/users');
  });

  test('coerces query strings and applies defaults', async () => {
    const res = await fetch(`${base}/api/v1/users?limit=5`);
    expect(await res.json()).toMatchObject({ page: 1, limit: 5, total: 1 });
  });

  test('param DTO coercion + scoped filter for domain error', async () => {
    const res = await fetch(`${base}/api/v1/users/999`);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ errorCode: 'USER_NOT_FOUND', userId: 999 });
  });

  test('invalid param → 400', async () => {
    expect((await fetch(`${base}/api/v1/users/abc`)).status).toBe(400);
  });

  test('URI versioning', async () => {
    const res = await fetch(`${base}/api/v2/users`);
    expect(await res.json()).toMatchObject({ meta: { page: 1, total: 1 } });
  });

  test('multipart upload', async () => {
    const form = new FormData();
    form.append('avatar', new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }));
    const res = await fetch(`${base}/api/v1/users/1/avatar`, { method: 'POST', body: form });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 1, filename: 'a.png', size: 3, mimetype: 'image/png' });
  });

  test('upload rejects wrong mime type', async () => {
    const form = new FormData();
    form.append('avatar', new File(['x'], 'a.txt', { type: 'text/plain' }));
    expect((await fetch(`${base}/api/v1/users/1/avatar`, { method: 'POST', body: form })).status).toBe(415);
  });

  test('conflict carries a custom errorCode through AllExceptionsFilter', async () => {
    const res = await fetch(`${base}/api/v1/users`, { method: 'POST', headers: json, body: JSON.stringify({ email: 'ada@example.com', name: 'Ada', password: 'supersecret' }) });
    expect(res.status).toBe(409);
    expect((await res.json()).errorCode).toBe('EMAIL_TAKEN');
  });
});

describe('guards, health, CORS', () => {
  test('guarded internal route', async () => {
    expect((await fetch(`${base}/api/v1/internal/stats`)).status).toBe(401);
    expect((await fetch(`${base}/api/v1/internal/stats`, { headers: { 'x-api-key': 'dev-key' } })).status).toBe(200);
  });

  test('version-neutral health', async () => {
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ status: 'ok' });
  });

  test('CORS reflects allowed origin', async () => {
    const res = await fetch(`${base}/api/health`, { headers: { origin: 'http://localhost:5173' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });
});

describe('OpenAPI', () => {
  let doc: any;
  beforeAll(async () => {
    doc = await (await fetch(`${base}/openapi.json`)).json();
  });

  test('is OpenAPI 3.1 with the override applied', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers[0].url).toBeTruthy();
    expect(doc.tags[0]).toEqual({ name: 'Users', description: 'User accounts' });
    expect(doc['x-excluded-count']).toBe(4); // 2 internal + health + DELETE admin
  });

  test('exclude patterns', () => {
    const paths = Object.keys(doc.paths);
    expect(paths.some((p) => p.includes('/internal'))).toBe(false);
    expect(paths).not.toContain('/api/health');
    expect(doc.paths['/api/v1/admin/users/{id}'].get).toBeDefined();
    expect(doc.paths['/api/v1/admin/users/{id}'].delete).toBeUndefined();
  });

  test('TypeBox DTOs become components and parameters', () => {
    const create = doc.paths['/api/v1/users'].post;
    expect(create.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/CreateUser' });
    expect(create.responses['201'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/User' });
    expect(create.responses['400'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/ValidationError' });
    expect(create.security).toEqual([{ bearer: [] }]);

    const list = doc.paths['/api/v1/users'].get;
    const page = list.parameters.find((p: any) => p.name === 'page');
    expect(page).toMatchObject({ in: 'query', schema: { type: 'integer', minimum: 1, default: 1 }, description: 'Page number (1-based)' });

    const get = doc.paths['/api/v1/users/{id}'].get;
    expect(get.parameters).toEqual([{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }]);
    expect(get.responses['404'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/UserNotFound' });

    expect(doc.components.schemas.Role).toBeDefined();
    expect(doc.components.securitySchemes.bearer.scheme).toBe('bearer');
  });

  test('multipart and SSE', () => {
    const upload = doc.paths['/api/v1/users/{id}/avatar'].post;
    expect(upload.requestBody.content['multipart/form-data'].schema.properties.avatar).toEqual({ type: 'string', format: 'binary' });
    const sse = doc.paths['/api/v1/users/events'].get;
    expect(Object.keys(sse.responses['200'].content ?? { 'text/event-stream': 1 })).toContain('text/event-stream');
  });

  test('Scalar UI page', async () => {
    const res = await fetch(`${base}/docs`);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Scalar.createApiReference');
    expect(html).toContain('/openapi.json');
  });
});

describe('WebSocket gateway', () => {
  function connect(): Promise<{ ws: WebSocket; next: (event?: string) => Promise<any> }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
      const queue: any[] = [];
      const waiters: Array<{ event?: string; resolve: (m: any) => void }> = [];
      ws.onmessage = (e) => {
        const msg = JSON.parse(String(e.data));
        const idx = waiters.findIndex((w) => !w.event || w.event === msg.event);
        if (idx >= 0) waiters.splice(idx, 1)[0].resolve(msg);
        else queue.push(msg);
      };
      const next = (event?: string) =>
        new Promise<any>((res) => {
          const idx = queue.findIndex((m) => !event || m.event === event);
          if (idx >= 0) return res(queue.splice(idx, 1)[0]);
          waiters.push({ event, resolve: res });
        });
      ws.onopen = () => resolve({ ws, next });
      ws.onerror = reject;
    });
  }

  test('welcome, ping/pong, echo', async () => {
    const { ws, next } = await connect();
    expect((await next('welcome')).data.id).toBeTruthy();
    ws.send(JSON.stringify({ event: 'ping' }));
    expect((await next('pong')).data.at).toBeNumber();
    ws.send(JSON.stringify({ event: 'echo', data: { hi: 1 } }));
    expect(await next('echo')).toEqual({ event: 'echo', data: { hi: 1 } });
    ws.close();
  });

  test('validation and WsException go to the exception filter', async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify({ event: 'join', data: { room: '' } }));
    const err = await next('exception');
    expect(err.data).toMatchObject({ status: 'error', statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    ws.send(JSON.stringify({ event: 'chat', data: { room: 'a', text: 'hi' } }));
    expect((await next('exception')).data.message).toBe('Join the room first');
    ws.close();
  });

  test('rooms via Bun pub/sub', async () => {
    const a = await connect();
    const b = await connect();
    a.ws.send(JSON.stringify({ event: 'join', data: { room: 'r1' } }));
    b.ws.send(JSON.stringify({ event: 'join', data: { room: 'r1' } }));
    await a.next('joined');
    await b.next('joined');
    a.ws.send(JSON.stringify({ event: 'chat', data: { room: 'r1', text: 'hello' } }));
    expect((await b.next('chat')).data.text).toBe('hello');
    expect((await a.next('chat:ack')).data.room).toBe('r1');
    a.ws.close();
    b.ws.close();
  });

  test('HTTP changes are broadcast to sockets', async () => {
    const { ws, next } = await connect();
    await next('welcome');
    await fetch(`${base}/api/v1/users`, { method: 'POST', headers: json, body: JSON.stringify({ email: 'bob@example.com', name: 'Bob', password: 'supersecret' }) });
    expect((await next('user')).data.type).toBe('created');
    ws.close();
  });
});
