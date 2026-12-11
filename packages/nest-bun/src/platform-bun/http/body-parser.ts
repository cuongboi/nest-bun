import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { parseQuery } from './query';
import type { BunRequest, UploadedBunFile } from './bun-request';
import type { BunResponse } from './bun-response';

export interface BodyParserOptions {
  /** Max body size in bytes. Default 1 MiB. */
  limit?: number;
  /** Keep the raw bytes on `req.rawBody` (Nest `rawBody: true` app option). */
  rawBody?: boolean;
}

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD']);

/**
 * Parses JSON, urlencoded, text, octet-stream and multipart bodies.
 * Multipart files are kept on `req.formData` and consumed by `BunFileInterceptor`;
 * text fields are copied to `req.body`.
 */
export function createBodyParser(options: BodyParserOptions = {}) {
  const limit = options.limit ?? 1024 * 1024;

  return async function bunBodyParser(req: BunRequest, _res: BunResponse, next: (err?: unknown) => void) {
    try {
      if (METHODS_WITHOUT_BODY.has(req.method) || req.body !== undefined || !req.nativeRequest.body) return next();

      const declared = Number(req.headers['content-length'] ?? NaN);
      if (Number.isFinite(declared) && declared > limit) throw new PayloadTooLargeException(`Request body exceeds ${limit} bytes`);

      const contentType = (req.headers['content-type'] ?? '').toLowerCase();

      if (contentType.startsWith('multipart/form-data')) {
        const form = await req.nativeRequest.formData();
        req.formData = form;
        req.body = formFields(form);
        return next();
      }

      const bytes = new Uint8Array(await req.nativeRequest.arrayBuffer());
      if (bytes.byteLength > limit) throw new PayloadTooLargeException(`Request body exceeds ${limit} bytes`);
      const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (options.rawBody) req.rawBody = buf;
      if (buf.length === 0) return next();

      if (contentType.includes('/json') || contentType.includes('+json')) {
        try {
          req.body = JSON.parse(buf.toString('utf8'));
        } catch {
          throw new BadRequestException('Malformed JSON request body');
        }
      } else if (contentType.startsWith('application/x-www-form-urlencoded')) {
        req.body = parseQuery(new URLSearchParams(buf.toString('utf8')));
      } else if (contentType.startsWith('text/')) {
        req.body = buf.toString('utf8');
      } else if (contentType.startsWith('application/octet-stream')) {
        req.body = buf;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function formFields(form: FormData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  form.forEach((value, key) => {
    if (typeof value !== 'string') return;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const existing = out[key];
    if (existing === undefined) out[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else out[key] = [existing, value];
  });
  return out;
}

export function toUploadedFile(fieldname: string, file: File): UploadedBunFile {
  return {
    fieldname,
    originalname: file.name,
    mimetype: file.type || 'application/octet-stream',
    size: file.size,
    file,
    buffer: async () => Buffer.from(await file.arrayBuffer()),
  };
}
