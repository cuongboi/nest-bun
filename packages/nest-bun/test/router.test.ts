import { describe, expect, test } from 'bun:test';
import { compilePath, execPath } from '../src/platform-bun/http/path-matcher';
import { Router } from '../src/platform-bun/http/router';
import { parseQuery } from '../src/platform-bun/http/query';

describe('compilePath', () => {
  const cases: Array<[string, string, Record<string, string> | null]> = [
    ['/users', '/users', {}],
    ['/users', '/users/', {}],
    ['/users', '/USERS', {}],
    ['/users/:id', '/users/42', { id: '42' }],
    ['/users/:id', '/users', null],
    ['/users/:id?', '/users', {}],
    ['/users/:id?', '/users/7', { id: '7' }],
    ['/files/:name(\\d+)', '/files/12', { name: '12' }],
    ['/files/:name(\\d+)', '/files/ab', null],
    ['/assets/*', '/assets/a/b.css', { '0': 'a/b.css' }],
    ['/assets/*path', '/assets/a/b.css', { path: 'a/b.css' }],
    ['/assets/{*path}', '/assets/x', { path: 'x' }],
    ['/users{/:id}', '/users', {}],
    ['/users{/:id}', '/users/3', { id: '3' }],
    ['/a/:x/b/:y', '/a/1/b/hello%20world', { x: '1', y: 'hello world' }],
    ['/v1.0/items', '/v1.0/items', {}],
    ['/v1.0/items', '/v1x0/items', null],
  ];
  for (const [pattern, url, expected] of cases) {
    test(`${pattern} ~ ${url}`, () => {
      expect(execPath(compilePath(pattern), url)).toEqual(expected);
    });
  }

  test('static detection', () => {
    expect(compilePath('/a/b').isStatic).toBe(true);
    expect(compilePath('/a/:b').isStatic).toBe(false);
  });
});

describe('Router', () => {
  const noop = () => {};

  test('static routes win over dynamic ones regardless of order', () => {
    const r = new Router();
    const dynamic = () => 'dynamic';
    const me = () => 'me';
    r.route('GET', '/users/:id', dynamic);
    r.route('GET', '/users/me', me);
    const stack = r.match('GET', '/users/me');
    expect(stack.map((m) => m.layer.handler)).toEqual([me, dynamic]);
  });

  test('middleware first, filtered by path and method', () => {
    const r = new Router();
    const global = () => {};
    const usersOnly = () => {};
    const postOnly = () => {};
    r.use(null, global);
    r.use('/users', usersOnly);
    r.use('/users', postOnly, 'POST');
    r.route('GET', '/users', noop);
    expect(r.match('GET', '/users').map((m) => m.layer.handler)).toEqual([global, usersOnly, noop]);
    expect(r.match('GET', '/other').map((m) => m.layer.handler)).toEqual([global]);
  });

  test('HEAD falls back to GET', () => {
    const r = new Router();
    r.route('GET', '/x', noop);
    expect(r.match('HEAD', '/x')).toHaveLength(1);
  });

  test('ALL matches every method', () => {
    const r = new Router();
    r.route('ALL', '/x', noop);
    expect(r.match('PATCH', '/x')).toHaveLength(1);
  });
});

describe('parseQuery', () => {
  test('repeated keys, arrays, nesting', () => {
    const q = parseQuery(new URLSearchParams('a=1&a=2&b[]=x&c[d]=1&c[e]=2&s=v'));
    expect(q).toEqual({ a: ['1', '2'], b: ['x'], c: { d: '1', e: '2' }, s: 'v' });
  });

  test('ignores prototype pollution', () => {
    const q = parseQuery(new URLSearchParams('__proto__[x]=1&constructor[prototype][y]=2'));
    expect(({} as any).x).toBeUndefined();
    expect(Object.keys(q)).toEqual([]);
  });
});
