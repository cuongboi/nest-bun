import { Logger, type INestApplicationContext, type WebSocketAdapter, type WsMessageHandler } from '@nestjs/common';
import { EMPTY, Observable, Subject, filter, isObservable, takeUntil } from 'rxjs';
import { getBun, type BunServerLike } from '../bun-runtime';
import { normalizePath } from '../http/path-matcher';
import { BunHttpAdapter } from '../http/bun-http-adapter';
import { BunWsClient } from './bun-ws-client';
import { BunWsHub, type BunWsHubOptions } from './bun-ws-hub';
import { BunWsServer } from './bun-ws-server';

export interface BunWsGatewayOptions {
  /** URL path of the gateway. Default `/`. */
  path?: string;
  [key: string]: unknown;
}

export interface BunWsMessage {
  event: string;
  data?: unknown;
}

export interface BunWsAdapterOptions extends BunWsHubOptions {
  /**
   * Turn a raw frame into `{ event, data }`. Default: JSON.parse.
   * Return `undefined` to ignore the frame.
   */
  messageParser?: (raw: string | Uint8Array, client: BunWsClient) => BunWsMessage | undefined;
}

/**
 * NestJS WebSocket adapter backed by Bun's native WebSockets.
 *
 * - `@WebSocketGateway({ path: '/ws' })` (port 0 / omitted) shares the HTTP server of `BunHttpAdapter`.
 * - `@WebSocketGateway(8081, { path: '/ws' })` starts a dedicated Bun server on that port.
 *
 * Usage: `app.useWebSocketAdapter(new BunWsAdapter(app))`.
 */
export class BunWsAdapter implements WebSocketAdapter<BunWsServer, BunWsClient, BunWsGatewayOptions> {
  private readonly logger = new Logger(BunWsAdapter.name);
  private readonly standalone = new Map<number, { hub: BunWsHub; server: BunServerLike }>();
  private readonly closed = new WeakMap<BunWsClient, Subject<void>>();

  constructor(
    private readonly appOrAdapter?: INestApplicationContext | BunHttpAdapter,
    private readonly options: BunWsAdapterOptions = {},
  ) {}

  private get httpAdapter(): BunHttpAdapter | undefined {
    const target = this.appOrAdapter as any;
    if (target instanceof BunHttpAdapter) return target;
    const adapter = target?.getHttpAdapter?.();
    return adapter instanceof BunHttpAdapter ? adapter : undefined;
  }

  create(port: number, options: BunWsGatewayOptions = {}): BunWsServer {
    const path = normalizePath(typeof options.path === 'string' ? options.path : '/');

    if (!port) {
      const adapter = this.httpAdapter;
      if (!adapter) {
        throw new Error(
          'BunWsAdapter: gateway without a port needs the app to use BunHttpAdapter. ' +
            'Pass the Nest app to `new BunWsAdapter(app)` or give the gateway an explicit port.',
        );
      }
      adapter.configureWebSockets(this.options);
      const server = new BunWsServer(path, adapter.wsHub, 0);
      adapter.wsHub.register(server);
      return server;
    }

    let entry = this.standalone.get(port);
    if (!entry) {
      const hub = new BunWsHub(this.options);
      const bunServer = getBun().serve({
        port,
        fetch: async (request, srv) => {
          const result = await hub.tryUpgrade(request, srv);
          if (result === true) return undefined;
          if (result instanceof Response) return result;
          return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
        },
        websocket: hub.handlers,
      });
      hub.attach(bunServer);
      entry = { hub, server: bunServer };
      this.standalone.set(port, entry);
      this.logger.log(`WebSocket server listening on port ${bunServer.port}`);
    }
    const server = new BunWsServer(path, entry.hub, port);
    entry.hub.register(server);
    return server;
  }

  bindClientConnect(server: BunWsServer, callback: (...args: any[]) => void): void {
    server.on('connection', callback);
  }

  bindClientDisconnect(client: BunWsClient, callback: (...args: any[]) => void): void {
    client.on('close', callback);
  }

  bindMessageHandlers(
    client: BunWsClient,
    handlers: WsMessageHandler[],
    transform: (data: any) => Observable<any>,
  ): void {
    const byEvent = new Map<string, WsMessageHandler>();
    for (const h of handlers) byEvent.set(String(h.message), h);

    const close$ = this.closeSignal(client);

    client.on('message', (raw: string | Uint8Array) => {
      const message = this.parse(raw, client);
      if (!message) return;
      const handler = byEvent.get(message.event);
      if (!handler) return;

      let result$: Observable<any>;
      try {
        const out = transform(handler.callback(message.data, message.event));
        result$ = isObservable(out) ? out : EMPTY;
      } catch (err) {
        this.logger.error(`Unhandled error in "${message.event}" handler`, (err as Error)?.stack);
        return;
      }

      result$
        .pipe(
          filter((r) => r !== undefined && r !== null),
          takeUntil(close$),
        )
        .subscribe({
          next: (response) => this.respond(client, message.event, response),
          error: (err) => this.logger.error(`Error in "${message.event}" response stream`, err?.stack),
        });
    });
  }

  close(server: BunWsServer): void {
    server.close();
    if (server.port) {
      const entry = this.standalone.get(server.port);
      if (entry && entry.hub.size === 0) {
        void entry.server.stop(true);
        this.standalone.delete(server.port);
      }
    }
  }

  async dispose(): Promise<void> {
    for (const [port, entry] of this.standalone) {
      entry.hub.closeAll();
      await entry.server.stop(true);
      this.standalone.delete(port);
    }
  }

  private closeSignal(client: BunWsClient): Observable<void> {
    let subject = this.closed.get(client);
    if (!subject) {
      const s = new Subject<void>();
      client.once('close', () => {
        s.next();
        s.complete();
      });
      this.closed.set(client, s);
      subject = s;
    }
    return subject.asObservable();
  }

  private parse(raw: string | Uint8Array, client: BunWsClient): BunWsMessage | undefined {
    if (this.options.messageParser) return this.options.messageParser(raw, client);
    try {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
      const msg = JSON.parse(text);
      if (!msg || typeof msg !== 'object' || typeof msg.event !== 'string') return undefined;
      return msg as BunWsMessage;
    } catch {
      return undefined;
    }
  }

  private respond(client: BunWsClient, event: string, response: unknown): void {
    if (!client.isOpen) return;
    if (response && typeof response === 'object' && 'event' in response && typeof (response as any).event === 'string') {
      client.send(JSON.stringify(response));
    } else {
      client.sendEvent(event, response);
    }
  }
}
