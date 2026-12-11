import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
  mixin,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { toUploadedFile } from '../http/body-parser';
import type { BunRequest, UploadedBunFile } from '../http/bun-request';

export interface BunUploadOptions {
  /** Max size per file in bytes. */
  maxFileSize?: number;
  /** Allowed MIME types (exact or `image/*`). */
  mimeTypes?: string[];
  /** Reject the request when the file is missing. Default false. */
  required?: boolean;
}

/** Metadata read by `nest-bun/openapi` to document multipart bodies. */
export interface BunUploadMetadata {
  field: string;
  multiple: boolean;
  fields?: Array<{ name: string; maxCount?: number }>;
}

export const BUN_UPLOAD_METADATA = '__bunUpload__';

function check(file: UploadedBunFile, options: BunUploadOptions): void {
  if (options.maxFileSize !== undefined && file.size > options.maxFileSize) {
    throw new PayloadTooLargeException(`File "${file.originalname}" exceeds ${options.maxFileSize} bytes`);
  }
  if (options.mimeTypes?.length) {
    const ok = options.mimeTypes.some((t) =>
      t.endsWith('/*') ? file.mimetype.startsWith(t.slice(0, -1)) : file.mimetype === t,
    );
    if (!ok) throw new UnsupportedMediaTypeException(`File type ${file.mimetype} is not allowed`);
  }
}

function getForm(context: ExecutionContext): { req: BunRequest; form: FormData | undefined } {
  const req = context.switchToHttp().getRequest<BunRequest>();
  return { req, form: req.formData };
}

function filesOf(form: FormData | undefined, field: string): UploadedBunFile[] {
  if (!form) return [];
  return form
    .getAll(field)
    .filter((v): v is File => typeof v !== 'string')
    .map((f) => toUploadedFile(field, f));
}

/** Single file → `@UploadedFile()` */
export function BunFileInterceptor(field: string, options: BunUploadOptions = {}): Type<NestInterceptor> {
  class Interceptor implements NestInterceptor {
    static readonly [BUN_UPLOAD_METADATA]: BunUploadMetadata = { field, multiple: false };
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
      const { req, form } = getForm(context);
      const [file, extra] = filesOf(form, field);
      if (extra) throw new BadRequestException(`Only one file is allowed for field "${field}"`);
      if (!file && options.required) throw new BadRequestException(`File field "${field}" is required`);
      if (file) {
        check(file, options);
        req.file = file;
      }
      return next.handle();
    }
  }
  return mixin(Interceptor);
}

/** Many files on one field → `@UploadedFiles()` (array) */
export function BunFilesInterceptor(field: string, maxCount = 10, options: BunUploadOptions = {}): Type<NestInterceptor> {
  class Interceptor implements NestInterceptor {
    static readonly [BUN_UPLOAD_METADATA]: BunUploadMetadata = { field, multiple: true };
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
      const { req, form } = getForm(context);
      const files = filesOf(form, field);
      if (files.length > maxCount) throw new BadRequestException(`Too many files for field "${field}" (max ${maxCount})`);
      if (!files.length && options.required) throw new BadRequestException(`File field "${field}" is required`);
      files.forEach((f) => check(f, options));
      req.files = files;
      return next.handle();
    }
  }
  return mixin(Interceptor);
}

/** Several named fields → `@UploadedFiles()` as `{ [field]: UploadedBunFile[] }` */
export function BunFileFieldsInterceptor(
  fields: Array<{ name: string; maxCount?: number }>,
  options: BunUploadOptions = {},
): Type<NestInterceptor> {
  class Interceptor implements NestInterceptor {
    static readonly [BUN_UPLOAD_METADATA]: BunUploadMetadata = { field: fields[0]?.name ?? 'file', multiple: true, fields };
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
      const { req, form } = getForm(context);
      const out: Record<string, UploadedBunFile[]> = {};
      for (const { name, maxCount } of fields) {
        const files = filesOf(form, name);
        if (maxCount !== undefined && files.length > maxCount) {
          throw new BadRequestException(`Too many files for field "${name}" (max ${maxCount})`);
        }
        files.forEach((f) => check(f, options));
        if (files.length) out[name] = files;
      }
      req.files = out;
      return next.handle();
    }
  }
  return mixin(Interceptor);
}
