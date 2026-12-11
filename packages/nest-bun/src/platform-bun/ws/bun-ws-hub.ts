import { Logger } from '@nestjs/common';
import { compact, type BunServerLike, type BunServerWebSocketLike, type BunWebSocketHandlerLike } from '../bun-runtime';
import { normalizePath } from '../http/path-matcher';
import { BunWsClient, WS_READY_STATE, type BunWsSocketData, type BunWsUpgradeInfo } from './bun-ws-client';
import type { BunWsServer } from './bun-ws-server';

export interface BunWsHubOptions {
  /**
   * Called before the upgrade. Return `false` to reject (401), `true` to accept,
   * or an object to accept and attach it to `client.data`.
   */
  verifyClient?: (request: Request, info: BunWsUpgradeInfo) => boolean | object | Promise<boolean | object>;
  maxPayloadLength?: number;
  idleTimeout?: number;
  backpressureLimit?: number;
  perMessageDeflate?: boolean;
  sendPings?: boolean;
}

/**
 * Routes WebSocket upgrades to gateway servers by path, and dispatches Bun's
 * single global websocket handler to the right `BunWsServer`/`BunWsClient`.
 */
export class BunWsHub {
  private readonly logger = new Logger('BunWsHub');
  private readonly servers = new Map<string, BunWsServer>();
  bunServer: BunServerLike | undefined;
  handlers: BunWebSocketHandlerLike<BunWsSocketData>;

  constructor(private options: BunWsHubOptions = {}) {
    this.handlers = this.buildHandlers();
  }

  /** Merge options (e.g. from `BunWsAdapter`). Must be called before the server starts listening. */
  configure(options: BunWsHubOptions): void {
    if (this.bunServer) {
      this.logger.warn('WebSocket options changed after the server started; transport limits will not apply until restart.');
    }
    this.options = { ...this.options, ...options };
    this.handlers = this.buildHandlers();
  }

  private buildHandlers(): BunWebSocketHandlerLike<BunWsSocketData> {
    const options = this.options;
    return compact({
      open: (ws: BunServerWebSocketLike<BunWsSocketData>) => this.onOpen(ws),
      message: (ws: BunServerWebSocketLike<BunWsSocketData>, message: string | Uint8Array) => {
        ws.data.client?.emit('message', message);
      },
      close: (ws: BunServerWebSocketLike<BunWsSocketData>, code: number, reason: string) => this.onClose(ws, code, reason),
      drain: (ws: BunServerWebSocketLike<BunWsSocketData>) => {
        ws.data.client?.emit('drain');
      },
      maxPayloadLength: options.maxPayloadLength,
      idleTimeout: options.idleTimeout,
      backpressureLimit: options.backpressureLimit,
      perMessageDeflate: options.perMessageDeflate,
      sendPings: options.sendPings,
    }) as BunWebSocketHandlerLike<BunWsSocketData>;
  }

  get size(): number {
    return this.servers.size;
  }

  attach(server: BunServerLike): void {
    this.bunServer = server;
  }

  register(server: BunWsServer): void {
    if (this.servers.has(server.path)) {
      throw new Error(`A WebSocket gateway is already registered on path "${server.path}"`);
    }
    this.servers.set(server.path, server);
  }

  unregister(server: BunWsServer): void {
    if (this.servers.get(server.path) === server) this.servers.delete(server.path);
  }

  getServer(path: string): BunWsServer | undefined {
    return this.servers.get(normalizePath(path));
  }

  /**
   * Returns `true` if the request was upgraded (the fetch handler must then return undefined),
   * a `Response` if it was rejected, or `false` if it is not a WebSocket request for a known gateway.
   */
  async tryUpgrade(request: Request, server: BunServerLike): Promise<boolean | Response> {
    if (this.servers.size === 0) return false;
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return false;

    const url = new URL(request.url);
    const path = normalizePath(url.pathname);
    if (!this.servers.has(path)) return false;

    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const info: BunWsUpgradeInfo = {
      path,
      url: url.pathname + url.search,
      headers,
      query: Object.fromEntries(url.searchParams),
      remoteAddress: server.requestIP(request)?.address,
    };

    let user: unknown;
    if (this.options.verifyClient) {
      try {
        const verdict = await this.options.verifyClient(request, info);
        if (verdict === false) return new Response('Unauthorized', { status: 401 });
        if (verdict && typeof verdict === 'object') user = verdict;
      } catch (err) {
        this.logger.warn(`verifyClient threw: ${(err as Error)?.message ?? err}`);
        return new Response('Unauthorized', { status: 401 });
      }
    }

    const data: BunWsSocketData = { path, info, user };
    const ok = server.upgrade(request, { data });
    return ok ? true : new Response('WebSocket upgrade failed', { status: 400 });
  }

  private onOpen(ws: BunServerWebSocketLike<BunWsSocketData>): void {
    const gateway = this.servers.get(ws.data.path);
    if (!gateway) {
      ws.close(1011, 'Gateway not found');
      return;
    }
    const client = new BunWsClient(ws, gateway);
    ws.data.client = client;
    gateway.addClient(client);
    gateway.emit('connection', client, ws.data.info);
  }

  private onClose(ws: BunServerWebSocketLike<BunWsSocketData>, code: number, reason: string): void {
    const client = ws.data.client;
    if (!client) return;
    client.server.removeClient(client);
    client.emit('close', code, reason);
    client.removeAllListeners();
  }

  closeAll(): void {
    for (const server of [...this.servers.values()]) server.close();
  }

  static readonly READY_STATE = WS_READY_STATE;
}
