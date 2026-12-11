import { Writable } from 'node:stream';
import { serializeCookie, type CookieOptions } from './query';
import type { BunRequest } from './bun-request';

const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);
const encoder = new TextEncoder();

/**
 * Express-like response facade that resolves to a Web `Response`.
 *
 * Two ways to produce the body:
 *  - `send()` / `json()` / `redirect()`: buffered, resolves a single Response (fast path,
 *    used by `adapter.reply`).
 *  - Node-stream style `writeHead()` / `write()` / `end()` (it is a real `Writable`),
 *    which streams chunks through a `ReadableStream`. This is what Nest's SSE support and
 *    `@Res()`-style handlers use.
 */
export class BunResponse extends Writable {
  statusCode = 200;
  statusMessage: string | undefined = undefined;
  locals: Record<string, unknown> = {};
  req: BunRequest | undefined = undefined;
  readonly response: Promise<Response>;

  private readonly _headers = new Headers();
  private _resolve!: (r: Response) => void;
  private _headersSent = false;
  private _finished = false;
  private _controller: ReadableStreamDefaultController<Uint8Array> | undefined;

  constructor(private readonly method: string) {
    super({ decodeStrings: false });
    this.response = new Promise<Response>((resolve) => {
      this._resolve = resolve;
    });
  }

  get headersSent(): boolean {
    return this._headersSent;
  }

  /** true once a complete response has been produced */
  get finished(): boolean {
    return this._finished;
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  sendStatus(code: number): this {
    this.statusCode = code;
    return this.send(null);
  }

  // ----- headers ---------------------------------------------------------

  setHeader(name: string, value: string | number | readonly string[]): this {
    if (Array.isArray(value)) {
      this._headers.delete(name);
      for (const v of value) this._headers.append(name, String(v));
    } else {
      this._headers.set(name, String(value));
    }
    return this;
  }

  /** Express alias */
  header(name: string, value: string | number | readonly string[]): this {
    return this.setHeader(name, value);
  }

  set(name: string, value: string | number | readonly string[]): this {
    return this.setHeader(name, value);
  }

  appendHeader(name: string, value: string | readonly string[]): this {
    for (const v of Array.isArray(value) ? value : [value]) this._headers.append(name, String(v));
    return this;
  }

  getHeader(name: string): string | undefined {
    if (name.toLowerCase() === 'set-cookie') {
      const cookies = this._headers.getSetCookie?.() ?? [];
      return cookies.length ? cookies.join(', ') : undefined;
    }
    return this._headers.get(name) ?? undefined;
  }

  getHeaders(): Record<string, string> {
    const out: Record<string, string> = {};
    this._headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }

  hasHeader(name: string): boolean {
    return this._headers.has(name);
  }

  removeHeader(name: string): void {
    this._headers.delete(name);
  }

  type(contentType: string): this {
    return this.setHeader('Content-Type', contentType);
  }

  cookie(name: string, value: string, options?: CookieOptions): this {
    return this.appendHeader('Set-Cookie', serializeCookie(name, value, options));
  }

  clearCookie(name: string, options: CookieOptions = {}): this {
    return this.cookie(name, '', { ...options, expires: new Date(0), maxAge: undefined });
  }

  // ----- buffered fast path ---------------------------------------------

  send(body?: BodyInit | null): this {
    if (this._finished || this._headersSent) return this;
    this._finished = true;
    this._headersSent = true;
    const noBody = this.method === 'HEAD' || NULL_BODY_STATUS.has(this.statusCode);
    this._resolve(
      new Response(noBody ? null : (body ?? null), {
        status: this.statusCode,
        statusText: this.statusMessage,
        headers: this._headers,
      }),
    );
    queueMicrotask(() => this.emit('finish'));
    return this;
  }

  json(value: unknown): this {
    if (!this._headers.has('content-type')) this._headers.set('content-type', 'application/json; charset=utf-8');
    return this.send(value === undefined ? '' : JSON.stringify(value));
  }

  redirect(statusOrUrl: number | string, url?: string): this {
    const [status, location] = typeof statusOrUrl === 'number' ? [statusOrUrl, url!] : [302, statusOrUrl];
    this.statusCode = status;
    this.setHeader('Location', location);
    return this.send(null);
  }

  /** Adopt an existing Web Response (status, headers and body). */
  sendResponse(response: Response): this {
    if (this._finished || this._headersSent) return this;
    this.statusCode = response.status;
    response.headers.forEach((v, k) => {
      if (k === 'set-cookie') return;
      this._headers.set(k, v);
    });
    for (const c of response.headers.getSetCookie?.() ?? []) this._headers.append('set-cookie', c);
    return this.send(response.body);
  }

  // ----- Node stream path (SSE, @Res() writes, piping) -------------------

  writeHead(statusCode: number, statusOrHeaders?: string | Record<string, unknown>, maybeHeaders?: Record<string, unknown>): this {
    this.statusCode = statusCode;
    const headers = typeof statusOrHeaders === 'string' ? maybeHeaders : statusOrHeaders;
    if (typeof statusOrHeaders === 'string') this.statusMessage = statusOrHeaders;
    if (headers) {
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined || v === null) continue;
        this.setHeader(k, Array.isArray(v) ? v.map(String) : String(v));
      }
    }
    this.startStream();
    return this;
  }

  flushHeaders(): void {
    this.startStream();
  }

  private startStream(): void {
    if (this._headersSent) return;
    this._headersSent = true;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this._controller = controller;
      },
      cancel: () => {
        // client went away
        this._finished = true;
        this.req?.emit('close');
        this.emit('close');
        this.destroy();
      },
    });
    const noBody = this.method === 'HEAD' || NULL_BODY_STATUS.has(this.statusCode);
    this._resolve(
      new Response(noBody ? null : stream, {
        status: this.statusCode,
        statusText: this.statusMessage,
        headers: this._headers,
      }),
    );
  }

  override _write(chunk: unknown, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (this._finished && !this._controller) return callback();
    this.startStream();
    try {
      let bytes: Uint8Array;
      if (typeof chunk === 'string') bytes = encoding && encoding !== 'utf8' && encoding !== 'utf-8' ? Buffer.from(chunk, encoding) : encoder.encode(chunk);
      else if (chunk instanceof Uint8Array) bytes = chunk;
      else bytes = encoder.encode(String(chunk));
      this._controller?.enqueue(bytes);
      callback();
    } catch (err) {
      callback(err as Error);
    }
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (!this._headersSent) {
      this.send(null);
    } else if (this._controller && !this._finished) {
      this._finished = true;
      try {
        this._controller.close();
      } catch {
        /* already closed */
      }
    }
    callback();
  }
}
