import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { normalizeException, type NormalizedError } from './normalize-exception';
import { sendWsException } from './ws-exception.filter';

export interface AllExceptionsFilterOptions {
  /** Include `stack` for 5xx errors in the body (never enable in production). */
  includeStack?: boolean;
  /** Customise the final body. */
  transform?: (error: NormalizedError & { path: string; timestamp: string }, exception: unknown) => unknown;
}

/**
 * Global catch-all filter producing one JSON error shape for HTTP, and an
 * `exception` event for WebSocket clients:
 *
 * `{ statusCode, errorCode, message, errors?, details?, path, timestamp }`
 *
 * Adapter-agnostic: it replies through `HttpAdapterHost`, so it works with Bun, Express or Fastify.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionsFilter');

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly options: AllExceptionsFilterOptions = {},
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const type = host.getType<string>();
    if (type === 'ws') {
      sendWsException(exception, host);
      return;
    }
    if (type !== 'http') throw exception;

    const http = host.switchToHttp();
    const adapter = this.adapterHost.httpAdapter;
    const req = http.getRequest();
    const res = http.getResponse();
    const normalized = normalizeException(exception);

    if (normalized.statusCode >= 500) {
      this.logger.error((exception as Error)?.message ?? String(exception), (exception as Error)?.stack);
    }

    const body: Record<string, unknown> & NormalizedError & { path: string; timestamp: string } = {
      ...normalized,
      path: adapter.getRequestUrl(req),
      timestamp: new Date().toISOString(),
    };
    if (this.options.includeStack && normalized.statusCode >= 500 && exception instanceof Error) body.stack = exception.stack;

    if (adapter.isHeadersSent(res)) return;
    adapter.reply(res, this.options.transform ? this.options.transform(body, exception) : body, normalized.statusCode);
  }
}
