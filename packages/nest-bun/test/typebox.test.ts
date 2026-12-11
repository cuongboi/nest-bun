import 'reflect-metadata';
import { describe, expect, test } from 'bun:test';
import { Type } from '@sinclair/typebox';
import {
  TypeBoxDto,
  TypeBoxPipe,
  TypeBoxSerializerInterceptor,
  TypeBoxValidationException,
  TypeBoxValidationPipe,
  getTypeBoxSchema,
  registerTypeBoxFormats,
  toStandard,
  validateValue,
} from '../src/typebox';
import { Reflector } from '@nestjs/core';

registerTypeBoxFormats();

const CreateUser = Type.Object(
  {
    email: Type.String({ format: 'email' }),
    age: Type.Integer({ minimum: 0 }),
    tags: Type.Array(Type.String(), { default: [] }),
  },
  { $id: 'CreateUser' },
);
class CreateUserDto extends TypeBoxDto(CreateUser) {}

const Query = Type.Object({ page: Type.Integer({ default: 1 }), active: Type.Optional(Type.Boolean()) });
class QueryDto extends TypeBoxDto(Query) {}

describe('validateValue', () => {
  test('applies defaults and strips unknown properties', () => {
    const r = validateValue(CreateUser, { email: 'a@b.co', age: 3, extra: true });
    expect(r).toEqual({ success: true, value: { email: 'a@b.co', age: 3, tags: [] } });
  });

  test('collects errors with JSON pointer paths', () => {
    const r = validateValue(CreateUser, { email: 'nope', age: -1 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.errors.map((e) => e.path).sort()).toEqual(['/age', '/email']);
  });

  test('coerces strings when asked', () => {
    expect(validateValue(Query, { page: '3', active: 'true' }, { coerce: true })).toEqual({ success: true, value: { page: 3, active: true } });
    expect(validateValue(Query, { page: '3' }).success).toBe(false);
  });

  test('custom errorMessage', () => {
    const S = Type.Object({ n: Type.Number({ errorMessage: 'n must be a number' }) });
    const r = validateValue(S, { n: 'x' });
    expect(!r.success && r.errors[0].message).toBe('n must be a number');
  });
});

describe('TypeBoxDto', () => {
  test('exposes schema and Standard Schema', async () => {
    expect(getTypeBoxSchema(CreateUserDto)).toBe(CreateUser);
    expect(CreateUserDto.schema).toBe(CreateUser);
    const ok = await CreateUserDto['~standard'].validate({ email: 'a@b.co', age: 1 });
    expect('value' in ok && ok.value).toEqual({ email: 'a@b.co', age: 1, tags: [] });
    const bad = await CreateUserDto['~standard'].validate({ email: 1 });
    expect('issues' in bad && bad.issues!.length).toBeGreaterThan(0);
  });

  test('toStandard paths are arrays', async () => {
    const r = await toStandard(Type.Object({ a: Type.Object({ b: Type.Number() }) }))['~standard'].validate({ a: { b: 'x' } });
    expect('issues' in r && r.issues![0].path).toEqual(['a', 'b']);
  });
});

describe('pipes', () => {
  const pipe = new TypeBoxValidationPipe();

  test('passes through non-DTO params', () => {
    expect(pipe.transform('x', { type: 'param', metatype: String, data: 'id' })).toBe('x');
  });

  test('validates body DTO without coercion', () => {
    expect(() => pipe.transform({ email: 'a@b.co', age: '1' }, { type: 'body', metatype: CreateUserDto })).toThrow(TypeBoxValidationException);
  });

  test('coerces query DTO', () => {
    expect(pipe.transform({ page: '2' }, { type: 'query', metatype: QueryDto })).toEqual({ page: 2 });
  });

  test('exception body is machine readable', () => {
    try {
      pipe.transform({}, { type: 'body', metatype: CreateUserDto });
      throw new Error('should have thrown');
    } catch (e) {
      const body = (e as TypeBoxValidationException).getResponse() as any;
      expect(body.errorCode).toBe('VALIDATION_FAILED');
      expect(body.source).toBe('body');
      expect(body.errors.length).toBeGreaterThan(0);
    }
  });

  test('TypeBoxPipe for single params', () => {
    const p = new TypeBoxPipe(Type.Integer({ minimum: 1 }));
    expect(p.transform('5', { type: 'param', data: 'id' })).toBe(5);
    expect(() => p.transform('0', { type: 'param', data: 'id' })).toThrow();
  });
});

describe('serializer', () => {
  test('strips undeclared fields', () => {
    const s = new TypeBoxSerializerInterceptor(new Reflector());
    const Out = Type.Object({ id: Type.Integer(), name: Type.String() });
    expect(s.serialize(Out, { id: 1, name: 'a', passwordHash: 'secret' })).toEqual({ id: 1, name: 'a' });
    expect(s.serialize(Type.Array(Out), [{ id: 1, name: 'a', x: 1 }])).toEqual([{ id: 1, name: 'a' }]);
  });
});
