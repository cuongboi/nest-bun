import 'reflect-metadata';
import { describe, expect, test } from 'bun:test';
import { Type } from '@sinclair/typebox';
import {
  OpenApiExcludeError,
  SchemaRegistry,
  compileExclude,
  findDanglingRefs,
  matchExclude,
  pruneComponentSchemas,
  renderScalarHtml,
  toOpenApiPath,
  type OpenApiDocument,
} from '../src/openapi';

describe('exclude', () => {
  const rules = compileExclude(['^/api/internal(/|$)', '^/health$', '^DELETE /api/admin/.*', 'legacy']);
  const cases: Array<[string, string, string | undefined]> = [
    ['GET', '/api/internal', '^/api/internal(/|$)'],
    ['GET', '/api/internal/stats', '^/api/internal(/|$)'],
    ['GET', '/api/internals', undefined],
    ['GET', '/health', '^/health$'],
    ['GET', '/healthz', undefined],
    ['DELETE', '/api/admin/users/:id', '^DELETE /api/admin/.*'],
    ['GET', '/api/admin/users/:id', undefined],
    ['GET', '/api/v1/legacy/thing', 'legacy'],
  ];
  for (const [method, path, expected] of cases) {
    test(`${method} ${path}`, () => {
      expect(matchExclude(rules, method, path)?.source).toBe(expected);
    });
  }

  test('"/users/" is a regex too, not a special form', () => {
    const [rule] = compileExclude(['/users/']);
    expect(rule.regex.test('/api/users/1')).toBe(true);
    expect(rule.regex.test('/api/users')).toBe(false);
  });

  test('invalid regex throws at startup with the entry', () => {
    expect(() => compileExclude(['^/ok', '([unclosed'])).toThrow(OpenApiExcludeError);
    expect(() => compileExclude(['([unclosed'])).toThrow(/exclude\[0\]/);
  });

  test('method prefix is case-insensitive and works after ^', () => {
    const [r] = compileExclude(['^post /x']);
    expect(r.method).toBe('POST');
  });
});

describe('toOpenApiPath', () => {
  test.each([
    ['/users/:id', '/users/{id}'],
    ['/a/:x/b/:y?', '/a/{x}/b/{y}'],
    ['/files/*path', '/files/{path}'],
    ['/files/{*path}', '/files/{path}'],
    ['/n/:id(\\d+)', '/n/{id}'],
  ])('%s → %s', (input, out) => {
    expect(toOpenApiPath(input)).toBe(out);
  });
});

describe('SchemaRegistry', () => {
  test('hoists $id schemas and rewrites TypeBox refs', () => {
    const Role = Type.Union([Type.Literal('a'), Type.Literal('b')], { $id: 'Role' });
    const User = Type.Object({ id: Type.Integer(), role: Role, at: Type.Date(), nope: Type.Undefined() }, { $id: 'User' });
    const reg = new SchemaRegistry();
    const ref = reg.convert(Type.Object({ user: User, other: Type.Ref(User) }));
    expect(ref).toEqual({
      type: 'object',
      required: ['user', 'other'],
      properties: { user: { $ref: '#/components/schemas/User' }, other: { $ref: '#/components/schemas/User' } },
    });
    expect(reg.components.Role).toBeDefined();
    expect((reg.components.User as any).properties.role).toEqual({ $ref: '#/components/schemas/Role' });
    expect((reg.components.User as any).properties.at).toEqual({ type: 'string', format: 'date-time' });
    expect(Object.getOwnPropertySymbols(reg.components.User)).toHaveLength(0);
  });

  test('warns on conflicting ids', () => {
    const reg = new SchemaRegistry();
    reg.convert(Type.Object({ a: Type.String() }, { $id: 'X' }));
    reg.convert(Type.Object({ b: Type.String() }, { $id: 'X' }));
    expect(reg.warnings).toHaveLength(1);
  });
});

describe('refs', () => {
  const doc = (): OpenApiDocument => ({
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: { '/a': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } } } } } },
    components: { schemas: { A: { type: 'object', properties: { b: { $ref: '#/components/schemas/B' } } }, B: { type: 'string' }, Unused: { type: 'number' } } },
  });

  test('prune keeps transitive refs', () => {
    const d = doc();
    expect(pruneComponentSchemas(d)).toEqual(['Unused']);
    expect(Object.keys(d.components!.schemas!)).toEqual(['A', 'B']);
  });

  test('dangling refs', () => {
    const d = doc();
    delete d.components!.schemas!.B;
    expect(findDanglingRefs(d)).toEqual(['#/components/schemas/B']);
  });
});

describe('scalar', () => {
  test('escapes config safely', () => {
    const html = renderScalarHtml({ title: '<x>', specUrl: '/openapi.json', options: { configuration: { customCss: '</script><script>alert(1)</script>' } } });
    expect(html).toContain('&lt;x&gt;');
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('"url":"/openapi.json"');
  });
});
