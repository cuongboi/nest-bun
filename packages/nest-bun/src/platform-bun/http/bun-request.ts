import { EventEmitter } from 'node:events';
import type { BunServerLike } from '../bun-runtime';
import { parseCookies, parseQuery, type QueryObject } from './query';
import type { BunResponse } from './bun-response';

export interface UploadedBunFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  /** The Web `File` object from `Request.formData()` */
  file: File;
  /** Lazily read the whole file into memory. */
  buffer(): Promise<Buffer>;
}

export interface BunRequestOptions {
  trustProxy?: boolean;
}

/**
 * Express-like request facade over a Web `Request`.
 * Exposes the properties Nest's route param decorators read
 * (`body`, `query`, `params`, `headers`, `ip`, `hosts`, `rawBody`, `file(s)`).
 */
export class BunRequest extends EventEmitter {
  readonly method: string;
  /** path + query string, e.g. `/api/users?page=2` */
  readonly url: string;
  readonly originalUrl: string;
  /** pathname only */
  readonly path: string;
  readonly protocol: 'http' | 'https';
  readonly secure: boolean;
  readonly hostname: string;
  readonly ip: string | undefined;
  readonly ips: string[];
  readonly headers: Record<string, string>;
  readonly query: QueryObject;
  readonly searchParams: URLSearchParams;

  params: Record<string, string> = {};
  body: any = undefined;
  rawBody: Buffer | undefined = undefined;
  /** Populated by the body parser for multipart requests */
  formData: FormData | undefined = undefined;
  file: UploadedBunFile | undefined = undefined;
  files: UploadedBunFile[] | Record<string, UploadedBunFile[]> | undefined = undefined;
  hosts: Record<string, string> = {};
  res: BunResponse | undefined = undefined;
  /** free-form bag for middleware / guards (e.g. `req.user`) */
  [key: string]: any;

  private _cookies?: Record<string, string>;

  constructor(
    readonly nativeRequest: Request,
    readonly server: BunServerLike | undefined,
    options: BunRequestOptions = {},
  ) {
    super();
    const url = new URL(nativeRequest.url);
    this.method = nativeRequest.method.toUpperCase();
    this.path = url.pathname;
    this.url = url.pathname + url.search;
    this.originalUrl = this.url;
    this.searchParams = url.searchParams;
    this.query = parseQuery(url.searchParams);

    const headers: Record<string, string> = {};
    nativeRequest.headers.forEach((value, key) => {
      headers[key] = value;
    });
    this.headers = headers;

    const trust = options.trustProxy === true;
    const forwardedProto = trust ? headers['x-forwarded-proto']?.split(',')[0]?.trim() : undefined;
    this.protocol = (forwardedProto ?? url.protocol.replace(':', '')) === 'https' ? 'https' : 'http';
    this.secure = this.protocol === 'https';

    const host = (trust && headers['x-forwarded-host']) || headers['host'] || url.host;
    this.hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];

    const socketIp = server?.requestIP(nativeRequest)?.address;
    const forwarded = trust
      ? (headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    this.ips = forwarded;
    this.ip = forwarded[0] ?? socketIp;

    nativeRequest.signal?.addEventListener?.('abort', () => {
      this.emit('aborted');
      this.emit('close');
    });
  }

  get cookies(): Record<string, string> {
    return (this._cookies ??= parseCookies(this.headers['cookie']));
  }

  /** Express-compatible header getter (`req.get('content-type')`). */
  get(name: string): string | undefined {
    const key = name.toLowerCase();
    if (key === 'referer' || key === 'referrer') return this.headers['referer'] ?? this.headers['referrer'];
    return this.headers[key];
  }

  header(name: string): string | undefined {
    return this.get(name);
  }

  is(type: string): boolean {
    const ct = (this.headers['content-type'] ?? '').toLowerCase();
    if (type === 'json') return ct.includes('json');
    if (type === 'multipart') return ct.startsWith('multipart/');
    if (type === 'urlencoded') return ct.startsWith('application/x-www-form-urlencoded');
    return ct.startsWith(type.toLowerCase());
  }
}
