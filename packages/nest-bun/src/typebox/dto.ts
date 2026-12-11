import type { Static, TSchema } from '@sinclair/typebox';
import type { StandardSchemaV1 } from './standard-schema';
import { TYPEBOX_SCHEMA, toStandard } from './to-standard';
import type { TypeBoxValidateOptions } from './validate';

export interface TypeBoxDtoClass<T extends TSchema> {
  new (): Static<T>;
  readonly schema: T;
  readonly '~standard': StandardSchemaV1.Props<unknown, Static<T>>;
  readonly [TYPEBOX_SCHEMA]: T;
  readonly validateOptions?: TypeBoxValidateOptions;
}

/**
 * Create a DTO base class from a TypeBox schema.
 *
 * ```ts
 * export const CreateUser = Type.Object({ email: Type.String({ format: 'email' }) }, { $id: 'CreateUser' });
 * export class CreateUserDto extends TypeBoxDto(CreateUser) {}
 *
 * @Post() create(@Body() body: CreateUserDto) {}   // validated by TypeBoxValidationPipe
 * ```
 *
 * The instance type is `Static<typeof schema>`; the class itself is a Standard Schema,
 * so `@Body({ schema: CreateUserDto })` works with Nest's native pipe as well.
 */
export function TypeBoxDto<T extends TSchema>(schema: T, validateOptions?: TypeBoxValidateOptions): TypeBoxDtoClass<T> {
  const standard = toStandard(schema, validateOptions);
  abstract class Dto {
    static readonly schema = schema;
    static readonly '~standard' = standard['~standard'];
    static readonly [TYPEBOX_SCHEMA] = schema;
    static readonly validateOptions = validateOptions;
  }
  if (typeof schema.$id === 'string') Object.defineProperty(Dto, 'name', { value: `${schema.$id}Dto` });
  return Dto as unknown as TypeBoxDtoClass<T>;
}

/** Extract the TypeBox schema from a DTO class, `toStandard()` result or raw schema marker. */
export function getTypeBoxSchema(target: unknown): TSchema | undefined {
  if (!target || (typeof target !== 'function' && typeof target !== 'object')) return undefined;
  const schema = (target as Record<symbol, unknown>)[TYPEBOX_SCHEMA];
  return schema && typeof schema === 'object' ? (schema as TSchema) : undefined;
}

export function isTypeBoxDto(target: unknown): target is TypeBoxDtoClass<TSchema> {
  return typeof target === 'function' && getTypeBoxSchema(target) !== undefined;
}
