import {
  InternalServerErrorException,
  RequestMethod,
  StreamableFile,
  VERSION_NEUTRAL,
  VersioningType,
  type NestApplicationOptions,
  type VersioningOptions,
} from '@nestjs/common';
import { AbstractHttpAdapter } from '@nestjs/core';
import type { Readable } from 'node:stream';
import type { BunWsHubOptions } from '../ws/bun-ws-hub';
import { BunApp, type BunAppOptions } from './bun-app';
import { createBodyParser } from './body-parser';
import type { BunRequest } from './bun-request';
import type { BunResponse } from './bun-response';
import { createCors, type BunCorsOptions, type BunCorsOptionsDelegate } from './cors';
import { BunHttpServer } from './server-shim';
import { createServeStatic, type ServeStaticOptions } from './static';

export type BunHttpAdapterOptions = BunAppOptions;

type NextFn = (err?: unknown) => void;
type VersionValue = Parameters<AbstractHttpAdapter["applyVersionFilter"]>[1];
type VersionFilter = ReturnType<AbstractHttpAdapter["applyVersionFilter"]>;
type RouteHandler = (req: BunRequest, res: BunResponse, next: NextFn) => unknown;

/**
 * NestJS HTTP adapter for Bun.
 *
 * ```ts
 * const app = await NestFactory.create<NestBunApplication>(AppModule, new BunHttpAdapter());
 * await app.listen(3000);
 * ```
 */
export class BunHttpAdapter extends AbstractHttpAdapter<BunHttpServer, BunRequest, BunResponse> {
  private parserRegistered = false;

  constructor(options: BunHttpAdapterOptions = {}) {
    super(new BunApp(options));
  }

  get app(): BunApp {
    return this.instance as BunApp;
  }

  /** WebSocket routing hub shared with `BunWsAdapter`. */
  get wsHub() {
    return this.app.wsHub;
  }

  /** @internal used by BunWsAdapter */
  configureWebSockets(options: BunWsHubOptions): void {
    this.app.wsHub.configure(options);
  }

  // ----- lifecycle -------------------------------------------------------

  initHttpServer(options: NestApplicationOptions): void {
    const https = options?.httpsOptions as Record<string, unknown> | undefined;
    if (https) {
      this.app.tls = { ...(this.app.tls ?? {}), key: https.key, cert: https.cert, ca: https.ca, passphrase: https.passphrase };
    }
    this.setHttpServer(new BunHttpServer());
  }

  override listen(port: string | number, ...args: any[]): any {
    const callback: ((err?: Error) => void) | undefined = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
    const hostname = typeof args[0] === 'string' ? args[0] : undefined;
    try {
      const server = this.app.listen(Number(port), hostname);
      this.httpServer.server = server;
      this.httpServer.emit('listening');
      callback?.();
    } catch (err) {
      if (callback) callback(err as Error);
      else throw err;
    }
    return this.httpServer;
  }

  async close(): Promise<void> {
    await this.app.close();
    this.httpServer.server = undefined;
  }

  getType(): string {
    return 'bun';
  }

  // ----- request ---------------------------------------------------------

  getRequestHostname(request: BunRequest): string {
    return request.hostname;
  }

  getRequestMethod(request: BunRequest): string {
    return request.method;
  }

  getRequestUrl(request: BunRequest): string {
    return request.originalUrl;
  }

  // ----- response --------------------------------------------------------

  status(response: BunResponse, statusCode: number): BunResponse {
    return response.status(statusCode);
  }

  reply(response: BunResponse, body: any, statusCode?: number): BunResponse {
    if (statusCode) response.status(statusCode);
    if (body === undefined || body === null) return response.send(null);

    if (body instanceof StreamableFile) {
      const headers = body.getHeaders();
      if (!response.hasHeader('content-type')) response.setHeader('Content-Type', headers.type ?? 'application/octet-stream');
      if (headers.disposition && !response.hasHeader('content-disposition')) response.setHeader('Content-Disposition', headers.disposition);
      if (headers.length !== undefined && !response.hasHeader('content-length')) response.setHeader('Content-Length', String(headers.length));
      return response.send(nodeToWebStream(body.getStream(), (err) => body.errorLogger?.(err)));
    }
    if (body instanceof Response) return response.sendResponse(body);
    if (body instanceof ReadableStream || body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      if (!response.hasHeader('content-type') && !(body instanceof Blob && body.type)) {
        response.setHeader('Content-Type', 'application/octet-stream');
      }
      return response.send(body as BodyInit);
    }
    if (typeof body === 'object') return response.json(body);
    if (!response.hasHeader('content-type')) response.setHeader('Content-Type', 'text/html; charset=utf-8');
    return response.send(String(body));
  }

  end(response: BunResponse, message?: string): BunResponse {
    return response.send(message ?? null);
  }

  redirect(response: BunResponse, statusCode: number, url: string): BunResponse {
    return response.redirect(statusCode, url);
  }

  render(response: BunResponse, view: string, _options: any): BunResponse {
    return response
      .status(500)
      .json({ statusCode: 500, message: `View rendering is not supported by BunHttpAdapter (view "${view}")` });
  }

  isHeadersSent(response: BunResponse): boolean {
    return response.headersSent;
  }

  getHeader(response: BunResponse, name: string): string | undefined {
    return response.getHeader(name);
  }

  setHeader(response: BunResponse, name: string, value: string): BunResponse {
    return response.setHeader(name, value);
  }

  appendHeader(response: BunResponse, name: string, value: string): BunResponse {
    return response.appendHeader(name, value);
  }

  // ----- registration ----------------------------------------------------

  setErrorHandler(handler: Function, prefix?: string): void {
    this.app.addErrorHandler(handler as any, prefix);
  }

  setNotFoundHandler(handler: Function, prefix?: string): void {
    this.app.addNotFoundHandler(handler as any, prefix);
  }

  registerParserMiddleware(_prefix?: string, rawBody?: boolean): void {
    if (this.parserRegistered) return;
    this.parserRegistered = true;
    this.app.use(createBodyParser({ limit: this.app.options.bodyLimit, rawBody }));
  }

  enableCors(options?: BunCorsOptions | BunCorsOptionsDelegate, _prefix?: string): void {
    this.app.use(createCors(options));
  }

  createMiddlewareFactory(requestMethod: RequestMethod): (path: string, callback: Function) => any {
    const method = RequestMethod[requestMethod] ?? 'ALL';
    return (path: string, callback: Function) => this.app.addMiddleware(method, path, callback as any);
  }

  useStaticAssets(root: string, options?: ServeStaticOptions): this {
    this.app.use(createServeStatic(root, options));
    return this;
  }

  setViewEngine(_engine: string): this {
    throw new Error('View engines are not supported by BunHttpAdapter. Return HTML strings or use a templating library directly.');
  }

  // ----- versioning ------------------------------------------------------

  applyVersionFilter(handler: Function, version: VersionValue, versioningOptions: VersioningOptions): VersionFilter {
    // Nest types the filter as returning Function; our handlers may return anything (promises, void).
    return this.buildVersionFilter(handler, version, versioningOptions) as unknown as VersionFilter;
  }

  private buildVersionFilter(handler: Function, version: VersionValue, versioningOptions: VersioningOptions): RouteHandler {
    const h = handler as RouteHandler;
    const callNext = (_req: BunRequest, _res: BunResponse, next: NextFn) => {
      if (!next) throw new InternalServerErrorException('HTTP adapter does not support filtering on version');
      return next();
    };
    const matches = (extracted: string | string[] | undefined): boolean => {
      if (extracted === undefined) return Array.isArray(version) && version.includes(VERSION_NEUTRAL);
      const wanted = (Array.isArray(version) ? version : [version]) as unknown[];
      const got = Array.isArray(extracted) ? extracted : [extracted];
      return got.some((v) => wanted.includes(v));
    };

    if (version === VERSION_NEUTRAL || versioningOptions.type === VersioningType.URI) {
      return (req, res, next) => h(req, res, next);
    }

    if (versioningOptions.type === VersioningType.CUSTOM) {
      return (req, res, next) => {
        const extracted = versioningOptions.extractor(req) as string | string[] | undefined;
        if (extracted !== undefined && matches(extracted)) return h(req, res, next);
        return callNext(req, res, next);
      };
    }

    if (versioningOptions.type === VersioningType.MEDIA_TYPE) {
      return (req, res, next) => {
        const accept = req.headers['accept'];
        const param = accept?.split(';')[1];
        const extracted = param === undefined ? undefined : param.split(versioningOptions.key)[1];
        return matches(extracted) ? h(req, res, next) : callNext(req, res, next);
      };
    }

    if (versioningOptions.type === VersioningType.HEADER) {
      return (req, res, next) => {
        const extracted = req.headers[versioningOptions.header.toLowerCase()];
        return matches(extracted) ? h(req, res, next) : callNext(req, res, next);
      };
    }

    return (req, res, next) => h(req, res, next);
  }
}

/** Convert a Node Readable into a Web ReadableStream (works on every Bun version). */
export function nodeToWebStream(readable: Readable, onError?: (err: Error) => void): ReadableStream<Uint8Array> {
  const iterator = readable[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value));
      } catch (err) {
        onError?.(err as Error);
        controller.error(err);
      }
    },
    cancel() {
      readable.destroy();
    },
  });
}
