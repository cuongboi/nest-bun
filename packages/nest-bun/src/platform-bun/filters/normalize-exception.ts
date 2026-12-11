import { HttpException, HttpStatus } from '@nestjs/common';

export interface NormalizedError {
  statusCode: number;
  /** Stable, machine-readable code, e.g. `VALIDATION_FAILED`, `NOT_FOUND` */
  errorCode: string;
  message: string | string[];
  /** Field-level details (validation errors, etc.) */
  errors?: unknown[];
  /** Any extra properties from the exception response */
  details?: Record<string, unknown>;
}

const RESERVED = new Set(['statusCode', 'message', 'error', 'errorCode', 'errors']);

/** Turn any thrown value into a consistent error shape. */
export function normalizeException(exception: unknown): NormalizedError {
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    const response = exception.getResponse();
    const fallbackCode = HttpStatus[statusCode] ?? 'HTTP_ERROR';
    const excCode = (exception as any).errorCode ?? (exception as any).getErrorCode?.();

    if (typeof response === 'string') {
      return { statusCode, errorCode: String(excCode ?? fallbackCode), message: response };
    }
    const r = response as Record<string, unknown>;
    const details: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) if (!RESERVED.has(k)) details[k] = v;
    return {
      statusCode,
      errorCode: String(r.errorCode ?? excCode ?? fallbackCode),
      message: (r.message as string | string[]) ?? exception.message,
      ...(Array.isArray(r.errors) ? { errors: r.errors } : {}),
      ...(Object.keys(details).length ? { details } : {}),
    };
  }

  const status = Number((exception as any)?.status ?? (exception as any)?.statusCode);
  if (status >= 400 && status < 500) {
    return {
      statusCode: status,
      errorCode: String((exception as any)?.errorCode ?? HttpStatus[status] ?? 'CLIENT_ERROR'),
      message: String((exception as any)?.message ?? 'Bad request'),
    };
  }
  return { statusCode: 500, errorCode: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' };
}
