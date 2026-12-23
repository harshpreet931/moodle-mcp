import type { JsonSchema } from '../json-schema.ts';
import { nearestName } from './nearest.ts';

/** Problems with `args`, each naming where it is. Empty when valid. Never changes `args`. */
export function validateArguments(schema: JsonSchema, args: unknown): string[] {
  return check(schema, args, '');
}

function check(schema: JsonSchema, value: unknown, path: string): string[] {
  const at = path || 'arguments';
  const expected = typeNames(schema);
  if (expected.length > 0 && !expected.some((type) => hasType(value, type))) {
    return [`${at}: expected ${expected.join(' or ')}, got ${typeName(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    const allowed = schema.enum.map((option) => JSON.stringify(option)).join(', ');
    return [`${at}: must be one of ${allowed}`];
  }
  if (typeof value === 'string') return checkPattern(schema, value, at);
  if (Array.isArray(value)) return checkItems(schema, value, path);
  if (isRecord(value)) return checkProperties(schema, value, path);
  return [];
}

function checkPattern(schema: JsonSchema, value: string, at: string): string[] {
  if (schema.pattern === undefined || new RegExp(schema.pattern).test(value)) return [];
  return [`${at}: must match ${schema.pattern}`];
}

function checkItems(schema: JsonSchema, items: unknown[], path: string): string[] {
  const minimum = schema.minItems ?? 0;
  if (items.length < minimum) {
    return [`${path || 'arguments'}: needs at least ${minimum} item${minimum === 1 ? '' : 's'}`];
  }
  const { items: itemSchema } = schema;
  if (!itemSchema) return [];
  return items.flatMap((item, index) => check(itemSchema, item, `${path}[${index}]`));
}

function checkProperties(
  schema: JsonSchema,
  value: Record<string, unknown>,
  path: string,
): string[] {
  const declared = new Map(Object.entries(schema.properties ?? {}));
  const supplied = new Map(Object.entries(value).filter(([, child]) => child !== undefined));
  const join = (key: string): string => (path ? `${path}.${key}` : key);

  const missing = (schema.required ?? [])
    .filter((key) => !supplied.has(key))
    .map((key) => `${join(key)}: required`);

  const wrong = [...supplied].flatMap(([key, child]) => {
    const childSchema = declared.get(key);
    if (childSchema) return check(childSchema, child, join(key));
    if (schema.additionalProperties !== false) return [];
    const nearest = nearestName(key, declared.keys());
    return [`${join(key)}: unknown${nearest ? `, did you mean "${nearest}"?` : ''}`];
  });
  return [...missing, ...wrong];
}

function typeNames(schema: JsonSchema): string[] {
  if (schema.type === undefined) return [];
  return Array.isArray(schema.type) ? schema.type : [schema.type];
}

function hasType(value: unknown, type: string): boolean {
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return Number.isFinite(value);
  return typeName(value) === type;
}

function typeName(value: unknown): string {
  if (value === undefined) return 'nothing';
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeName(value) === 'object';
}
