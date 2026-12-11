import { Inject, Injectable, Optional, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import type { TSchema } from '@sinclair/typebox';
import { getTypeBoxSchema } from './dto';
import { TypeBoxValidationException } from './exception';
import { validateValue, type TypeBoxValidateOptions } from './validate';

export const TYPEBOX_PIPE_OPTIONS = Symbol.for('nest-bun.typebox.pipe-options');

export interface TypeBoxPipeOptions extends Omit<TypeBoxValidateOptions, 'coerce'> {
  /** Coerce string values for these sources. Default `['query', 'param', 'custom']`. */
  coerceSources?: string[];
  /** Override how failures become exceptions. */
  exceptionFactory?: (exception: TypeBoxValidationException) => unknown;
}

const DEFAULT_COERCE = ['query', 'param', 'custom'];

/**
 * Global pipe: validates any parameter whose type is a `TypeBoxDto` class.
 * Parameters with other types pass through untouched, so it can sit next to other pipes.
 *
 * `app.useGlobalPipes(new TypeBoxValidationPipe())`
 */
@Injectable()
export class TypeBoxValidationPipe implements PipeTransform {
  private readonly options: TypeBoxPipeOptions;

  constructor(@Optional() @Inject(TYPEBOX_PIPE_OPTIONS) options?: TypeBoxPipeOptions) {
    this.options = options ?? {};
  }

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const schema = getTypeBoxSchema(metadata.metatype);
    if (!schema) return value;
    const dtoOptions = (metadata.metatype as { validateOptions?: TypeBoxValidateOptions } | undefined)?.validateOptions;
    return runValidation(schema, value, metadata.type, this.options, dtoOptions);
  }
}

/**
 * Parameter-level pipe for a single value or an inline schema:
 *
 * `@Param('id', new TypeBoxPipe(Type.Integer({ minimum: 1 }))) id: number`
 */
@Injectable()
export class TypeBoxPipe<T extends TSchema = TSchema> implements PipeTransform {
  constructor(
    readonly schema: T,
    private readonly options: TypeBoxPipeOptions = {},
  ) {}

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    return runValidation(this.schema, value, metadata.type, this.options);
  }
}

function runValidation(
  schema: TSchema,
  value: unknown,
  source: string,
  options: TypeBoxPipeOptions,
  dtoOptions?: TypeBoxValidateOptions,
): unknown {
  const coerce = (options.coerceSources ?? DEFAULT_COERCE).includes(source);
  const result = validateValue(schema, value, { ...options, coerce, ...dtoOptions });
  if (result.success) return result.value;
  const exception = new TypeBoxValidationException(result.errors, source);
  throw options.exceptionFactory ? options.exceptionFactory(exception) : exception;
}
