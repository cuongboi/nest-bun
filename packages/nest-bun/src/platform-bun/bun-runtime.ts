/**
 * Minimal structural types for the parts of the Bun runtime this package uses.
 * Declared locally so the package does not depend on a specific `bun-types`
 * version (the `Server` generic signature changed between Bun releases).
 */

export interface BunSocketAddress {
  address: string;
  family: string;
  port: number;
}

export interface BunServerLike {
  readonly port: number;
  readonly hostname: string;
  readonly url?: URL;
  upgrade(request: Request, options?: { headers?: HeadersInit; data?: unknown }): boolean;
  requestIP(request: Request): BunSocketAddress | null;
  publish(topic: string, data: string | ArrayBufferView | ArrayBuffer, compress?: boolean): number;
  stop(closeActiveConnections?: boolean): Promise<void> | void;
}

export interface BunServerWebSocketLike<TData = unknown> {
  data: TData;
  readonly readyState: number;
  readonly remoteAddress: string;
  send(data: string | ArrayBufferView | ArrayBuffer, compress?: boolean): number;
  close(code?: number, reason?: string): void;
  subscribe(topic: string): void;
  unsubscribe(topic: string): void;
  publish(topic: string, data: string | ArrayBufferView | ArrayBuffer, compress?: boolean): number;
  isSubscribed(topic: string): boolean;
}

export interface BunWebSocketHandlerLike<TData = any> {
  open?(ws: BunServerWebSocketLike<TData>): void | Promise<void>;
  message(ws: BunServerWebSocketLike<TData>, message: string | Uint8Array): void | Promise<void>;
  close?(ws: BunServerWebSocketLike<TData>, code: number, reason: string): void | Promise<void>;
  drain?(ws: BunServerWebSocketLike<TData>): void | Promise<void>;
  maxPayloadLength?: number;
  idleTimeout?: number;
  backpressureLimit?: number;
  perMessageDeflate?: boolean | Record<string, unknown>;
  sendPings?: boolean;
  publishToSelf?: boolean;
}

export interface BunServeOptionsLike {
  port?: number;
  hostname?: string;
  fetch(request: Request, server: BunServerLike): Response | undefined | Promise<Response | undefined>;
  websocket?: BunWebSocketHandlerLike;
  tls?: Record<string, unknown>;
  maxRequestBodySize?: number;
  idleTimeout?: number;
  development?: boolean;
  reusePort?: boolean;
  error?(error: Error): Response | Promise<Response>;
}

interface BunGlobal {
  serve(options: BunServeOptionsLike): BunServerLike;
  file(path: string): Blob & { exists(): Promise<boolean>; readonly size: number; readonly type: string };
}

export function getBun(): BunGlobal {
  const bun = (globalThis as { Bun?: BunGlobal }).Bun;
  if (!bun) {
    throw new Error('nest-bun/platform-bun must run on the Bun runtime (globalThis.Bun is undefined).');
  }
  return bun;
}

/** Drop keys whose value is `undefined` (Bun validates some option objects strictly). */
export function compact<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}
