import type { Static, StaticDecode, TSchema } from '@sinclair/typebox';
import { TypeCompiler, type TypeCheck } from '@sinclair/typebox/compiler';
import { Value } from '@sinclair/typebox/value';

export interface TypeBoxValidateOptions {
  /** Convert strings to numbers/booleans/etc. where the schema expects it (query, params, headers). */
  coerce?: boolean;
  /** Remove properties not declared in the schema (like class-validator `whitelist`). Default true. */
  clean?: boolean;
  /** Apply `default` values from the schema. Default true. */
  defaults?: boolean;
  /** Run TypeBox `Transform` decoders after a successful check. Default false. */
  decode?: boolean;
  /** Max number of errors to collect. Default 50. */
  maxErrors?: number;
}

export interface TypeBoxIssue {
  /** JSON pointer, e.g. `/address/zip` (empty string = root) */
  path: string;
  message: string;
  /** TypeBox ValueErrorType numeric code */
  type: number;
  value?: unknown;
}

export type TypeBoxResult<T> = { success: true; value: T } | { success: false; errors: TypeBoxIssue[] };

const cache = new WeakMap<TSchema, TypeCheck<TSchema>>();

/** Compile once per schema object and reuse. */
export function compileSchema<T extends TSchema>(schema: T): TypeCheck<T> {
  let check = cache.get(schema) as TypeCheck<T> | undefined;
  if (!check) {
    check = TypeCompiler.Compile(schema);
    cache.set(schema, check as unknown as TypeCheck<TSchema>);
  }
  return check;
}

export function validateValue<T extends TSchema>(
  schema: T,
  input: unknown,
  options: TypeBoxValidateOptions = {},
): TypeBoxResult<Static<T> | StaticDecode<T>> {
  const check = compileSchema(schema);
  let value: unknown = input;

  const needsCopy = options.clean !== false || options.defaults !== false || options.coerce;
  if (needsCopy && value !== null && typeof value === 'object') value = Value.Clone(value);
  if (options.clean !== false) value = Value.Clean(schema, value);
  if (options.defaults !== false) value = Value.Default(schema, value);
  if (options.coerce) value = Value.Convert(schema, value);

  if (!check.Check(value)) {
    const max = options.maxErrors ?? 50;
    const errors: TypeBoxIssue[] = [];
    for (const e of check.Errors(value)) {
      const custom = (e.schema as { errorMessage?: unknown }).errorMessage;
      errors.push({
        path: e.path,
        message: typeof custom === 'string' ? custom : e.message,
        type: e.type as number,
        value: e.value,
      });
      if (errors.length >= max) break;
    }
    return { success: false, errors };
  }

  if (options.decode) {
    try {
      return { success: true, value: check.Decode(value) as StaticDecode<T> };
    } catch (err) {
      return { success: false, errors: [{ path: '', message: (err as Error).message, type: -1 }] };
    }
  }
  return { success: true, value: value as Static<T> };
}

/** `/a/0/b~1c` -> ['a', 0, 'b/c'] */
export function pointerToPath(pointer: string): PropertyKey[] {
  if (!pointer) return [];
  return pointer
    .split('/')
    .slice(1)
    .map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg));
}
