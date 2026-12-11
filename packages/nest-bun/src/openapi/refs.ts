import type { OpenApiDocument } from './types';

const SCHEMA_REF = '#/components/schemas/';

function walk(node: unknown, visit: (ref: string) => void): void {
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref' && typeof v === 'string') visit(v);
    else walk(v, visit);
  }
}

export function collectRefs(node: unknown): Set<string> {
  const refs = new Set<string>();
  walk(node, (r) => refs.add(r));
  return refs;
}

/** Remove `components.schemas` entries not reachable from paths, webhooks or other components. */
export function pruneComponentSchemas(doc: OpenApiDocument): string[] {
  const schemas = doc.components?.schemas;
  if (!schemas) return [];

  const { schemas: _s, ...otherComponents } = doc.components ?? {};
  const reachable = new Set<string>();
  const queue: string[] = [];
  const enqueue = (ref: string) => {
    if (!ref.startsWith(SCHEMA_REF)) return;
    const name = decodePointer(ref.slice(SCHEMA_REF.length));
    if (!reachable.has(name)) {
      reachable.add(name);
      queue.push(name);
    }
  };

  walk({ paths: doc.paths, webhooks: doc.webhooks, otherComponents }, enqueue);
  while (queue.length) walk(schemas[queue.shift()!], enqueue);

  const removed: string[] = [];
  for (const name of Object.keys(schemas)) {
    if (!reachable.has(name)) {
      delete schemas[name];
      removed.push(name);
    }
  }
  if (Object.keys(schemas).length === 0) delete doc.components!.schemas;
  if (doc.components && Object.keys(doc.components).length === 0) delete doc.components;
  return removed;
}

function decodePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Resolve a local JSON pointer (`#/a/b`) against the document. */
export function resolvePointer(doc: unknown, ref: string): unknown {
  if (!ref.startsWith('#')) return undefined;
  if (ref === '#') return doc;
  let node: any = doc;
  for (const raw of ref.slice(2).split('/')) {
    const seg = decodePointer(decodeURIComponent(raw));
    if (node === null || typeof node !== 'object' || !(seg in node)) return undefined;
    node = node[seg];
  }
  return node;
}

/** Local `$ref`s that point nowhere. External refs (not starting with `#`) are ignored. */
export function findDanglingRefs(doc: OpenApiDocument): string[] {
  return [...collectRefs(doc)].filter((r) => r.startsWith('#') && resolvePointer(doc, r) === undefined);
}
