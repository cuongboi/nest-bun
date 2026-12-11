import {
  Injectable,
  InternalServerErrorException,
  Logger,
  SetMetadata,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { map, type Observable } from 'rxjs';
import { getTypeBoxSchema } from './dto';
import { compileSchema } from './validate';

/** Shared metadata key; `nest-bun/openapi` reads it as the default success response schema. */
export const RESPONSE_SCHEMA_METADATA = 'nest-bun:response-schema';

/**
 * Declare the response schema of a handler (or every handler of a controller).
 * With `TypeBoxSerializerInterceptor`, undeclared properties are stripped
 * (e.g. `passwordHash` never leaks), and the schema documents the response in OpenAPI.
 */
export const Serialize = (schemaOrDto: TSchema | { schema: TSchema }) =>
  SetMetadata(RESPONSE_SCHEMA_METADATA, getTypeBoxSchema(schemaOrDto) ?? (schemaOrDto as TSchema));

export interface TypeBoxSerializerOptions {
  /** Validate the cleaned output and throw 500 on mismatch. Default false (log only when `warn`). */
  mode?: 'strip' | 'warn' | 'strict';
}

@Injectable()
export class TypeBoxSerializerInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TypeBoxSerializerInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly options: TypeBoxSerializerOptions = {},
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const schema = this.reflector.getAllAndOverride<TSchema | undefined>(RESPONSE_SCHEMA_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!schema || context.getType() !== 'http') return next.handle();
    return next.handle().pipe(map((data) => this.serialize(schema, data)));
  }

  serialize(schema: TSchema, data: unknown): unknown {
    if (data === undefined || data === null || typeof data !== 'object') return data;
    if (data instanceof Uint8Array || data instanceof ReadableStream || data instanceof Blob) return data;
    const cleaned = Value.Clean(schema, Value.Clone(data));
    const mode = this.options.mode ?? 'strip';
    if (mode !== 'strip' && !compileSchema(schema).Check(cleaned)) {
      const first = [...compileSchema(schema).Errors(cleaned)].slice(0, 5);
      const summary = first.map((e) => `${e.path || '/'} ${e.message}`).join('; ');
      if (mode === 'strict') throw new InternalServerErrorException('Response does not match its declared schema');
      this.logger.warn(`Response does not match schema: ${summary}`);
    }
    return cleaned;
  }
}
