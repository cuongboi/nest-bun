import { Catch, HttpException, Logger, type ArgumentsHost, type WsExceptionFilter } from '@nestjs/common';

const logger = new Logger('WsExceptionFilter');

/** Sends `{ event: 'exception', data: { status: 'error', ... } }` to the client. */
export function sendWsException(exception: unknown, host: ArgumentsHost): void {
  const ws = host.switchToWs();
  const client = ws.getClient<{ sendEvent?: (e: string, d: unknown) => void; send?: (d: string) => void }>();
  const pattern = ws.getPattern?.();
  const data = ws.getData();

  let payload: Record<string, unknown>;
  if (typeof (exception as any)?.getError === 'function') {
    // WsException
    const error = (exception as any).getError();
    payload = typeof error === 'object' && error !== null ? { status: 'error', ...error } : { status: 'error', message: error };
  } else if (exception instanceof HttpException) {
    const response = exception.getResponse();
    payload = {
      status: 'error',
      statusCode: exception.getStatus(),
      ...(typeof response === 'string' ? { message: response } : (response as object)),
    };
  } else {
    logger.error((exception as Error)?.message ?? String(exception), (exception as Error)?.stack);
    payload = { status: 'error', message: 'Internal server error' };
  }
  payload.cause = { pattern, data };

  if (typeof client?.sendEvent === 'function') client.sendEvent('exception', payload);
  else client?.send?.(JSON.stringify({ event: 'exception', data: payload }));
}

/**
 * WebSocket exception filter for `BunWsClient` (works with any client exposing
 * `sendEvent` or `send`). Handles `WsException`, `HttpException` (e.g. from pipes)
 * and unknown errors.
 *
 * `@UseFilters(new BunWsExceptionFilter())` on a gateway, or rely on `AllExceptionsFilter`.
 */
@Catch()
export class BunWsExceptionFilter implements WsExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    sendWsException(exception, host);
  }
}
