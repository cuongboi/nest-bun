import 'reflect-metadata';
import { RequestMethod, VERSION_NEUTRAL, VersioningType, type INestApplication, type VersioningOptions } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { API, NEST } from './constants';

export interface ScannedRoute {
  /** lower-case HTTP method */
  method: string;
  /** Full Nest-style path, e.g. `/api/v1/users/:id` */
  path: string;
  /** OpenAPI path, e.g. `/api/v1/users/{id}` */
  openApiPath: string;
  controller: Function;
  handlerName: string;
  handler: Function;
  version?: string;
  /** true when hidden with `@ApiExclude()` */
  decoratorExcluded: boolean;
}

const ALL_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export function arrayify<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function joinPaths(...parts: Array<string | undefined>): string {
  const joined = parts
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return '/' + joined;
}

/** `/users/:id` → `/users/{id}`, `/files/*path` → `/files/{path}` */
export function toOpenApiPath(path: string): string {
  let wildcard = 0;
  return path
    .replace(/\{\/?\*([A-Za-z0-9_]+)\}/g, (_m, name) => `/{${name}}`)
    .replace(/:([A-Za-z0-9_]+)(\([^)]*\))?\??/g, (_m, name) => `{${name}}`)
    .replace(/\*([A-Za-z0-9_]+)/g, (_m, name) => `{${name}}`)
    .replace(/\(\.\*\)|\*/g, () => `{wildcard${wildcard++ || ''}}`)
    .replace(/\/{2,}/g, '/');
}

export function pathParamNames(openApiPath: string): string[] {
  return [...openApiPath.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
}

function getMethodNames(proto: object): string[] {
  const names = new Set<string>();
  let current: object | null = proto;
  while (current && current !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(current)) {
      if (name === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(current, name);
      if (desc && typeof desc.value === 'function') names.add(name);
    }
    current = Object.getPrototypeOf(current);
  }
  return [...names];
}

interface AppInternals {
  config?: {
    getGlobalPrefix?: () => string;
    getVersioning?: () => VersioningOptions | undefined;
    getGlobalPrefixOptions?: () => { exclude?: Array<{ path?: string; requestMethod?: RequestMethod; pathRegex?: RegExp }> };
  };
  container?: { getModules?: () => Map<string, { controllers: Map<unknown, { metatype?: Function }> }> };
}

function getControllers(app: INestApplication): Function[] {
  const internals = app as unknown as AppInternals;
  let modules = internals.container?.getModules?.();
  if (!modules) {
    try {
      modules = app.get(ModulesContainer) as unknown as typeof modules;
    } catch {
      modules = undefined;
    }
  }
  const out = new Set<Function>();
  for (const module of modules?.values() ?? []) {
    for (const wrapper of module.controllers.values()) {
      if (typeof wrapper?.metatype === 'function') out.add(wrapper.metatype);
    }
  }
  return [...out];
}

function isPrefixExcluded(
  internals: AppInternals,
  pathWithoutPrefix: string,
  method: RequestMethod,
): boolean {
  const exclude = internals.config?.getGlobalPrefixOptions?.()?.exclude ?? [];
  return exclude.some((e) => {
    const methodOk = e.requestMethod === undefined || e.requestMethod === RequestMethod.ALL || e.requestMethod === method;
    if (!methodOk) return false;
    if (e.pathRegex) return e.pathRegex.test(pathWithoutPrefix) || e.pathRegex.test(pathWithoutPrefix.slice(1));
    return typeof e.path === 'string' && joinPaths(e.path) === pathWithoutPrefix;
  });
}

/** Walk every controller of the app and list its routes as Nest would register them. */
export function scanRoutes(app: INestApplication): ScannedRoute[] {
  const internals = app as unknown as AppInternals;
  const globalPrefix = internals.config?.getGlobalPrefix?.() ?? '';
  const versioning = internals.config?.getVersioning?.();
  const routes: ScannedRoute[] = [];

  for (const controller of getControllers(app)) {
    const controllerPaths = arrayify<string>(Reflect.getMetadata(NEST.PATH, controller) ?? '/');
    const controllerVersion = Reflect.getMetadata(NEST.VERSION, controller);
    const controllerExcluded = Reflect.getMetadata(API.EXCLUDE, controller) === true;

    for (const handlerName of getMethodNames(controller.prototype)) {
      const handler = controller.prototype[handlerName] as Function;
      const methodPaths = Reflect.getMetadata(NEST.PATH, handler);
      if (methodPaths === undefined) continue;
      const requestMethod: RequestMethod = Reflect.getMetadata(NEST.METHOD, handler) ?? RequestMethod.GET;
      const httpMethods = requestMethod === RequestMethod.ALL ? ALL_METHODS : [String(RequestMethod[requestMethod]).toLowerCase()];
      const handlerExcluded = controllerExcluded || Reflect.getMetadata(API.EXCLUDE, handler) === true;

      const rawVersion = Reflect.getMetadata(NEST.VERSION, handler) ?? controllerVersion ?? versioning?.defaultVersion;
      const versions = rawVersion === undefined ? [undefined] : arrayify<unknown>(rawVersion);

      for (const cp of controllerPaths) {
        for (const mp of arrayify<string>(methodPaths)) {
          for (const version of versions) {
            let versionSegment = '';
            let versionLabel: string | undefined;
            if (version !== undefined && version !== VERSION_NEUTRAL) {
              versionLabel = String(version);
              if (versioning?.type === VersioningType.URI) {
                const prefix = versioning.prefix === false ? '' : (versioning.prefix ?? 'v');
                versionSegment = `${prefix}${versionLabel}`;
              }
            }
            for (const method of httpMethods) {
              const local = joinPaths(versionSegment, cp, mp);
              const usePrefix = globalPrefix && !isPrefixExcluded(internals, joinPaths(cp, mp), requestMethod);
              const path = usePrefix ? joinPaths(globalPrefix, local) : local;
              routes.push({
                method,
                path,
                openApiPath: toOpenApiPath(path),
                controller,
                handlerName,
                handler,
                version: versionLabel,
                decoratorExcluded: handlerExcluded,
              });
            }
          }
        }
      }
    }
  }
  return routes;
}
