import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Redirect,
  Req,
  Res,
  StreamableFile,
  Version,
  VersioningType,
  type MiddlewareConsumer,
  type NestMiddleware,
  type NestModule,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Readable } from 'node:stream';
import { BunHttpAdapter, type BunRequest, type BunResponse, type NestBunApplication } from '../src/platform-bun';

@Injectable()
class TagMiddleware implements NestMiddleware {
  use(_req: BunRequest, res: BunResponse, next: () => void) {
    res.setHeader('X-Tag', 'mw');
    next();
  }
}

@Controller('t')
class TestController {
  @Get()
  root() {
    return { ok: true };
  }

  @Get('text')
  text() {
    return 'hello';
  }

  @Post('echo')
  @HttpCode(200)
  echo(@Body() body: unknown, @Query() query: unknown) {
    return { body, query };
  }

  @Get('params/:id')
  params(@Param('id') id: string, @Req() req: BunRequest) {
    return { id, ip: typeof req.ip };
  }

  @Get('header')
  @Header('X-Custom', 'yes')
  header() {
    return 'h';
  }

  @Get('redirect')
  @Redirect('/t', 301)
  redirect() {}

  @Get('throws')
  throws() {
    throw new BadRequestException('nope');
  }

  @Get('crash')
  crash() {
    throw new Error('boom');
  }

  @Get('file')
  file() {
    return new StreamableFile(Readable.from([Buffer.from('abc')]), { type: 'text/plain', disposition: 'attachment; filename="a.txt"' });
  }

  @Get('raw')
  raw(@Res() res: BunResponse) {
    res.status(202);
    res.write('part1-');
    res.end('part2');
  }

  @Get('ver')
  @Version('2')
  v2() {
    return { v: 2 };
  }

  @Get('ver')
  @Version('1')
  v1() {
    return { v: 1 };
  }
}

@Module({ controllers: [TestController] })
class TestModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TagMiddleware).forRoutes('*');
  }
}

let app: NestBunApplication;
let base = '';

beforeAll(async () => {
  app = await NestFactory.create<NestBunApplication>(TestModule, new BunHttpAdapter(), { logger: false });
  app.enableVersioning({ type: VersioningType.HEADER, header: 'X-Api-Version' });
  app.enableCors({ origin: 'http://allowed.test' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address()!.port}`;
});

afterAll(async () => {
  await app.close();
});

describe('BunHttpAdapter', () => {
  test('JSON response', async () => {
    const res = await fetch(`${base}/t`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('x-tag')).toBe('mw');
    expect(await res.json()).toEqual({ ok: true });
  });

  test('string response', async () => {
    const res = await fetch(`${base}/t/text`);
    expect(await res.text()).toBe('hello');
  });

  test('body + query parsing', async () => {
    const res = await fetch(`${base}/t/echo?a=1&a=2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"x":1}' });
    expect(await res.json()).toEqual({ body: { x: 1 }, query: { a: ['1', '2'] } });
  });

  test('malformed JSON → 400', async () => {
    const res = await fetch(`${base}/t/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{x' });
    expect(res.status).toBe(400);
  });

  test('urlencoded body', async () => {
    const res = await fetch(`${base}/t/echo`, { method: 'POST', body: new URLSearchParams({ a: 'b' }) });
    expect((await res.json()).body).toEqual({ a: 'b' });
  });

  test('route params and request facade', async () => {
    expect(await (await fetch(`${base}/t/params/abc`)).json()).toEqual({ id: 'abc', ip: 'string' });
  });

  test('@Header', async () => {
    expect((await fetch(`${base}/t/header`)).headers.get('x-custom')).toBe('yes');
  });

  test('@Redirect', async () => {
    const res = await fetch(`${base}/t/redirect`, { redirect: 'manual' });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/t');
  });

  test('HttpException → status + body', async () => {
    const res = await fetch(`${base}/t/throws`);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('nope');
  });

  test('unknown error → 500', async () => {
    const res = await fetch(`${base}/t/crash`);
    expect(res.status).toBe(500);
  });

  test('404 through Nest not-found handler', async () => {
    const res = await fetch(`${base}/missing`);
    expect(res.status).toBe(404);
    expect((await res.json()).message).toContain('Cannot GET /missing');
  });

  test('StreamableFile', async () => {
    const res = await fetch(`${base}/t/file`);
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(res.headers.get('content-disposition')).toContain('a.txt');
    expect(await res.text()).toBe('abc');
  });

  test('@Res() streaming writes', async () => {
    const res = await fetch(`${base}/t/raw`);
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('part1-part2');
  });

  test('header versioning falls through with next()', async () => {
    expect(await (await fetch(`${base}/t/ver`, { headers: { 'x-api-version': '1' } })).json()).toEqual({ v: 1 });
    expect(await (await fetch(`${base}/t/ver`, { headers: { 'x-api-version': '2' } })).json()).toEqual({ v: 2 });
    expect((await fetch(`${base}/t/ver`, { headers: { 'x-api-version': '9' } })).status).toBe(404);
  });

  test('CORS preflight', async () => {
    const res = await fetch(`${base}/t`, {
      method: 'OPTIONS',
      headers: { origin: 'http://allowed.test', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://allowed.test');
    expect(res.headers.get('access-control-allow-headers')).toBe('content-type');
  });

  test('HEAD uses GET route without body', async () => {
    const res = await fetch(`${base}/t`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  test('getUrl', async () => {
    expect(await app.getUrl()).toMatch(/^http:\/\/.+:\d+$/);
  });
});
