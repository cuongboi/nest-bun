import type { Static, TSchema } from '@sinclair/typebox';
import type { StandardSchemaV1 } from './standard-schema';
import { pointerToPath, validateValue, type TypeBoxValidateOptions } from './validate';

export const TYPEBOX_SCHEMA = Symbol.for('nest-bun.typebox.schema');

export interface TypeBoxStandardSchema<T extends TSchema> extends StandardSchemaV1<unknown, Static<T>> {
  /** The original TypeBox (JSON) schema, used for OpenAPI generation. */
  readonly schema: T;
  readonly [TYPEBOX_SCHEMA]: T;
}

/**
 * Wrap a TypeBox schema as a Standard Schema, so it can be used with Nest 12's native
 * `@Body({ schema })`, `StandardSchemaValidationPipe`, `StandardSchemaSerializerInterceptor`
 * and `@nestjs/config` `validationSchema`.
 *
 * Nest's native pipe does not know where the value came from, so pass `{ coerce: true }`
 * for query/param schemas that need string → number/boolean conversion.
 */
export function toStandard<T extends TSchema>(schema: T, options: TypeBoxValidateOptions = {}): TypeBoxStandardSchema<T> {
  const props: StandardSchemaV1.Props<unknown, Static<T>> = {
    version: 1,
    vendor: 'typebox',
    validate(value: unknown): StandardSchemaV1.Result<Static<T>> {
      const result = validateValue(schema, value, options);
      if (result.success) return { value: result.value as Static<T> };
      return { issues: result.errors.map((e) => ({ message: e.message, path: pointerToPath(e.path) })) };
    },
    jsonSchema: {
      input: () => schema as unknown as Record<string, unknown>,
      output: () => schema as unknown as Record<string, unknown>,
    },
  };
  return { '~standard': props, schema, [TYPEBOX_SCHEMA]: schema };
}
