import { EventEmitter } from 'node:events';
import type { BunServerWebSocketLike } from '../bun-runtime';
import type { BunWsServer } from './bun-ws-server';

export interface BunWsUpgradeInfo {
  path: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  remoteAddress?: string;
}

export interface BunWsSocketData {
  path: string;
  info: BunWsUpgradeInfo;
  /** Data returned by `verifyClient`, available as `client.data` */
  user?: unknown;
  client?: BunWsClient;
}

export const WS_READY_STATE = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 } as const;

/**
 * Wraps Bun's `ServerWebSocket` in an EventEmitter so Nest's gateway machinery
 * (`handleConnection`, `handleDisconnect`, `@SubscribeMessage`) can use it.
 *
 * Wire format (same as `@nestjs/platform-ws`): `{ "event": string, "data": any }`.
 */
export class BunWsClient extends EventEmitter {
  readonly id: string = crypto.randomUUID();
  /** Free-form per-connection state (e.g. authenticated user). */
  data: Record<string, unknown> = {};

  constructor(
    readonly socket: BunServerWebSocketLike<BunWsSocketData>,
    readonly server: BunWsServer,
  ) {
    super();
    const user = socket.data.user;
    if (user && typeof user === 'object') Object.assign(this.data, user);
  }

  get info(): BunWsUpgradeInfo {
    return this.socket.data.info;
  }

  get readyState(): number {
    return this.socket.readyState;
  }

  get isOpen(): boolean {
    return this.socket.readyState === WS_READY_STATE.OPEN;
  }

  get remoteAddress(): string {
    return this.socket.remoteAddress;
  }

  /** Send raw data. Objects are JSON-encoded. Returns false when the socket is not open. */
  send(data: string | ArrayBufferView | ArrayBuffer | object): boolean {
    if (!this.isOpen) return false;
    const payload =
      typeof data === 'string' || ArrayBuffer.isView(data) || data instanceof ArrayBuffer ? data : JSON.stringify(data);
    this.socket.send(payload as string);
    return true;
  }

  /** Send `{ event, data }`. */
  sendEvent(event: string, data?: unknown): boolean {
    return this.send(JSON.stringify({ event, data }));
  }

  subscribe(topic: string): void {
    this.socket.subscribe(topic);
  }

  unsubscribe(topic: string): void {
    this.socket.unsubscribe(topic);
  }

  isSubscribed(topic: string): boolean {
    return this.socket.isSubscribed(topic);
  }

  /** Publish to a topic, excluding this client. */
  publish(topic: string, event: string, data?: unknown): number {
    return this.socket.publish(topic, JSON.stringify({ event, data }));
  }

  close(code = 1000, reason?: string): void {
    this.socket.close(code, reason);
  }

  /**
   * Nest's `BaseWsExceptionFilter` reports errors with `client.emit('exception', payload)`.
   * On a raw WebSocket that would only emit locally, so forward it over the wire too.
   */
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'exception') this.sendEvent('exception', args[0]);
    return super.emit(event, ...args);
  }
}
