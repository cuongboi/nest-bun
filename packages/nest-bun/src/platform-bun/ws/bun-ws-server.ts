import { EventEmitter } from 'node:events';
import type { BunWsClient } from './bun-ws-client';
import type { BunWsHub } from './bun-ws-hub';

/**
 * Gateway server object (what `@WebSocketServer()` injects).
 * Emits `connection` (client, upgradeInfo) and keeps track of connected clients.
 */
export class BunWsServer extends EventEmitter {
  readonly clients = new Set<BunWsClient>();

  constructor(
    readonly path: string,
    readonly hub: BunWsHub,
    readonly port: number = 0,
  ) {
    super();
  }

  /** @internal */
  addClient(client: BunWsClient): void {
    this.clients.add(client);
  }

  /** @internal */
  removeClient(client: BunWsClient): void {
    this.clients.delete(client);
  }

  /** Send `{ event, data }` to every connected client of this gateway. */
  broadcast(event: string, data?: unknown, options: { except?: BunWsClient | string } = {}): number {
    const payload = JSON.stringify({ event, data });
    const exceptId = typeof options.except === 'string' ? options.except : options.except?.id;
    let sent = 0;
    for (const client of this.clients) {
      if (client.id === exceptId || !client.isOpen) continue;
      client.send(payload);
      sent++;
    }
    return sent;
  }

  /** Publish `{ event, data }` to a Bun pub/sub topic (clients join with `client.subscribe(topic)`). */
  publish(topic: string, event: string, data?: unknown): number {
    const server = this.hub.bunServer;
    if (!server) return 0;
    return server.publish(topic, JSON.stringify({ event, data }));
  }

  close(code = 1001, reason = 'Server shutting down'): void {
    for (const client of this.clients) {
      try {
        client.close(code, reason);
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
    this.hub.unregister(this);
    this.emit('close');
  }
}
