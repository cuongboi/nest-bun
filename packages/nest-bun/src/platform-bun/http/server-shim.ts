import { EventEmitter } from 'node:events';
import type { BunServerLike } from '../bun-runtime';

/**
 * Stand-in for Node's `http.Server`, returned by `app.getHttpServer()`.
 * Nest's `listen()` and `getUrl()` only need `once/removeListener` and `address()`.
 */
export class BunHttpServer extends EventEmitter {
  server: BunServerLike | undefined;

  get listening(): boolean {
    return !!this.server;
  }

  address(): { address: string; family: string; port: number } | null {
    if (!this.server) return null;
    const host = this.server.hostname ?? 'localhost';
    return { address: host, family: host.includes(':') ? 'IPv6' : 'IPv4', port: this.server.port };
  }

  /** Base URL of the running server, e.g. `http://localhost:3000`. */
  get url(): string | undefined {
    if (!this.server) return undefined;
    return this.server.url?.toString().replace(/\/$/, '') ?? `http://${this.server.hostname}:${this.server.port}`;
  }

  close(callback?: (err?: Error) => void): this {
    const server = this.server;
    this.server = undefined;
    Promise.resolve(server?.stop())
      .then(() => {
        this.emit('close');
        callback?.();
      })
      .catch((err) => callback?.(err));
    return this;
  }
}
