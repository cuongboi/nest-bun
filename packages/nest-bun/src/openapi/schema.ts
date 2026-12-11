import type { JsonSchema } from './types';

const PRIMITIVES = new Map<unknown, JsonSchema>([
  [String, { type: 'string' }],
  [Number, { type: 'number' }],
  [Boolean, { type: 'boolean' }],
  [Date, { type: 'string', format: 'date-time' }],
  [Array, { type: 'array', items: {} }],
  [Object, { type: 'object' }],
]);

const SCHEMA_KEYS = ['type', '$ref', 'anyOf', 'oneOf', 'allOf', 'not', 'properties', 'items', 'enum', 'const', 'patternProperties', 'additionalProperties', 'prefixItems'];
const TYPEBOX_SCHEMA = Symbol.for('nest-bun.typebox.schema');

export function looksLikeJsonSchema(value: unknown): value is JsonSchema {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getOwnPropertySymbols(value).some((s) => s.description === 'TypeBox.Kind')) return true;
  return SCHEMA_KEYS.some((k) => k in (value as object));
}

/**
 * Resolve anything schema-like to a JSON Schema:
 * TypeBoxDto class → `.schema`; `toStandard()` result → `.schema`;
 * Standard Schema with the JSON Schema extension → `~standard.jsonSchema.input()`;
 * raw JSON/TypeBox schema → itself; `String`/`Number`/... → primitive schema.
 */
export function resolveSchema(candidate: unknown): JsonSchema | undefined {
  if (candidate === undefined || candidate === null) return undefined;
  if (PRIMITIVES.has(candidate)) return { ...PRIMITIVES.get(candidate)! };
  if (typeof candidate !== 'function' && typeof candidate !== 'object') return undefined;

  const tagged = (candidate as Record<symbol, unknown>)[TYPEBOX_SCHEMA];
  if (looksLikeJsonSchema(tagged)) return tagged;

  const standard = (candidate as { '~standard'?: { jsonSchema?: { input?: (o?: object) => unknown } } })['~standard'];
  if (standard?.jsonSchema?.input) {
    try {
      const s = standard.jsonSchema.input({ target: 'draft-2020-12' });
      if (s && typeof s === 'object') return s as JsonSchema;
    } catch {
      /* fall through */
    }
  }

  const inner = (candidate as { schema?: unknown }).schema;
  if (looksLikeJsonSchema(inner)) return inner;
  if (typeof candidate === 'object' && looksLikeJsonSchema(candidate)) return candidate as JsonSchema;
  return undefined;
}

export function sanitizeComponentName(id: string): string {
  const last = id.includes('#') ? id.slice(0, id.indexOf('#')) : id;
  const base = last.split('/').filter(Boolean).pop() ?? last;
  return base.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]/g, '_') || 'Schema';
}

/**
 * Collects component schemas while converting TypeBox schemas to plain OpenAPI 3.1 JSON Schema.
 * - every sub-schema with a string `$id` is hoisted into `components.schemas` and replaced by a `$ref`
 * - non-local `$ref: 'User'` (TypeBox `Type.Ref`) becomes `#/components/schemas/User`
 * - TypeBox-only types (Date, Uint8Array, BigInt, Undefined, Function...) are mapped or dropped
 * - symbol keys and functions are stripped
 */
export class SchemaRegistry {
  readonly components: Record<string, JsonSchema> = {};
  private readonly fingerprints = new Map<string, string>();
  readonly warnings: string[] = [];

  /** Register a schema as a component (requires `$id` or explicit name). Returns a `$ref` schema. */
  register(schema: JsonSchema, name?: string): JsonSchema {
    const id = name ?? (typeof schema.$id === 'string' ? schema.$id : undefined);
    if (!id) return this.convert(schema);
    return this.convert({ ...schema, $id: id });
  }

  convert(schema: unknown): JsonSchema {
    return this.walk(schema, true) as JsonSchema;
  }

  private walk(node: unknown, hoist: boolean): unknown {
    if (Array.isArray(node)) return node.map((n) => this.walk(n, true));
    if (!node || typeof node !== 'object') return node;
    if (node instanceof Date) return node.toISOString();
    if (node instanceof RegExp) return node.source;

    const src = node as Record<string, unknown>;

    if (hoist && typeof src.$id === 'string' && looksLikeJsonSchema(src)) {
      const name = sanitizeComponentName(src.$id);
      const { $id: _id, ...rest } = src;
      const converted = this.walk(rest, false) as JsonSchema;
      const fp = JSON.stringify(converted);
      const existing = this.fingerprints.get(name);
      if (existing === undefined) {
        this.fingerprints.set(name, fp);
        this.components[name] = converted;
      } else if (existing !== fp) {
        this.warnings.push(`Two different schemas share the id "${name}"; the first one was kept.`);
      }
      return { $ref: `#/components/schemas/${name}` };
    }

    const typeboxType = typeof src.type === 'string' ? src.type : undefined;
    const mapped = mapTypeBoxType(typeboxType, src);
    if (mapped) return mapped;

    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(src)) {
      if (typeof value === 'function' || value === undefined) continue;
      if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) {
        out.$ref = `#/components/schemas/${sanitizeComponentName(value)}`;
        continue;
      }
      if (key === '$id' && !hoist) continue;
      if (key === 'errorMessage') continue; // validation-only keyword
      if (key === 'properties' || key === 'patternProperties' || key === '$defs' || key === 'definitions' || key === 'dependentSchemas') {
        const props: Record<string, unknown> = {};
        for (const [pk, pv] of Object.entries((value as Record<string, unknown>) ?? {})) {
          const converted = this.walk(pv, true);
          if (converted !== undefined) props[pk] = converted;
        }
        out[key] = props;
        continue;
      }
      if (key === 'default' || key === 'examples' || key === 'example' || key === 'const' || key === 'enum') {
        out[key] = toJsonValue(value);
        continue;
      }
      out[key] = this.walk(value, true);
    }

    // Drop properties whose schema was removed (e.g. Type.Undefined / Type.Function)
    if (out.properties && typeof out.properties === 'object') {
      const props = out.properties as Record<string, unknown>;
      for (const k of Object.keys(props)) if (props[k] === undefined) delete props[k];
      if (Array.isArray(out.required)) out.required = (out.required as string[]).filter((r) => r in props);
      if (Array.isArray(out.required) && (out.required as string[]).length === 0) delete out.required;
    }
    return out;
  }
}

function mapTypeBoxType(type: string | undefined, src: Record<string, unknown>): JsonSchema | undefined {
  const keep = (extra: JsonSchema) => {
    const out: JsonSchema = { ...extra };
    for (const k of ['description', 'title', 'deprecated', 'readOnly', 'writeOnly']) if (k in src) out[k] = src[k];
    return out;
  };
  switch (type) {
    case 'Date':
      return keep({ type: 'string', format: 'date-time' });
    case 'Uint8Array':
      return keep({ type: 'string', format: 'binary' });
    case 'bigint':
      return keep({ type: 'integer', format: 'int64' });
    case 'undefined':
    case 'Undefined':
    case 'void':
      return keep({ type: 'null' });
    case 'Function':
    case 'Constructor':
    case 'symbol':
    case 'Symbol':
    case 'Promise':
    case 'Iterator':
    case 'AsyncIterator':
      return keep({});
    default:
      return undefined;
  }
}

function toJsonValue(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  } catch {
    return undefined;
  }
}
