import type { JsonSchema } from '../json-schema.ts';
import type { CatalogFile, Flag, FunctionSpec, Risk, RiskByArgument } from './types.ts';

/** One node of Moodle's `external_description` tree, as dumped by `docker/export-functions.php`. */
export interface MoodleDescription {
  kind: 'value' | 'list' | 'object';
  desc: string;
  /** VALUE_DEFAULT = 0, VALUE_REQUIRED = 1, VALUE_OPTIONAL = 2. */
  required: 0 | 1 | 2;
  default?: unknown;
  nullable: boolean;
  type?: string;
  content?: MoodleDescription;
  keys?: Record<string, MoodleDescription>;
}

export interface MoodleFunctionDump {
  name: string;
  component: string;
  description: string;
  type: string | null;
  deprecated: boolean;
  parameters: MoodleDescription;
  returns: MoodleDescription | null;
}

export interface MoodleDump {
  release: string;
  functions: MoodleFunctionDump[];
}

export interface Classification {
  domain: string;
  risk: Risk;
  riskByArgument?: RiskByArgument;
  flags: Flag[];
}

type Direction = 'input' | 'output';

const REQUIRED = 1;
const DEFAULTED = 0;

const TYPES: Record<string, string> = { int: 'integer', bool: 'boolean', float: 'number' };

// Moodle rejects, rather than cleans, values outside these sets. Input only: outputs may be empty.
const PATTERNS: Record<string, string> = {
  alpha: '^[a-zA-Z]*$',
  alphaext: '^[a-zA-Z_-]*$',
  alphanum: '^[a-zA-Z0-9]*$',
  alphanumext: '^[a-zA-Z0-9_-]*$',
  safedir: '^[a-zA-Z0-9_-]*$',
  safepath: '^[a-zA-Z0-9/_-]*$',
  sequence: '^[0-9,]*$',
};

export function toJsonSchema(node: MoodleDescription, direction: Direction): JsonSchema {
  const schema = structure(node, direction);
  const description = node.desc.trim();
  if (description) schema.description = description;
  if (direction === 'output' && node.nullable && typeof schema.type === 'string') {
    schema.type = [schema.type, 'null'];
  }
  if (direction === 'input' && node.required === DEFAULTED && isStableDefault(node.default)) {
    schema.default = toDeclaredType(node.default, schema.type);
  }
  return schema;
}

function structure(node: MoodleDescription, direction: Direction): JsonSchema {
  if (node.kind === 'list') {
    return { type: 'array', items: toJsonSchema(node.content!, direction) };
  }
  if (node.kind === 'object') {
    const keys = Object.entries(node.keys ?? {});
    const required = keys.filter(([, child]) => child.required === REQUIRED).map(([key]) => key);
    return {
      type: 'object',
      properties: Object.fromEntries(keys.map(([key, child]) => [key, toJsonSchema(child, direction)])),
      ...(required.length > 0 && { required }),
      // Moodle rejects unknown input keys. Outputs may grow in later versions.
      ...(direction === 'input' && { additionalProperties: false }),
    };
  }
  // Moodle returns raw values with whatever PHP type they had, so a declared string may be a number.
  if (direction === 'output' && (node.type === 'raw' || node.type === 'raw_trimmed')) return {};
  const pattern = direction === 'input' ? PATTERNS[node.type ?? ''] : undefined;
  return { type: TYPES[node.type ?? ''] ?? 'string', ...(pattern && { pattern }) };
}

/** Some defaults are `time()` or null at export time; stating them as fixed values would mislead. */
function isStableDefault(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  return !(typeof value === 'number' && value > 1_000_000_000);
}

/** PHP converts loosely, so Moodle declares integers with the default "0" and objects with []. */
function toDeclaredType(value: unknown, type: JsonSchema['type']): unknown {
  if (type === 'integer' || type === 'number') return Number(value);
  if (type === 'boolean') return Boolean(Number(value));
  if (type === 'string') return String(value);
  if (type === 'object' && Array.isArray(value)) return {};
  return value;
}

export function buildCatalog(
  dump: MoodleDump,
  classification: Record<string, Classification>,
): CatalogFile {
  return { release: dump.release, functions: dump.functions.map((fn) => toSpec(fn, classification)) };
}

function toSpec(
  fn: MoodleFunctionDump,
  classification: Record<string, Classification>,
): FunctionSpec {
  // Unknown functions come from plugins nobody has reviewed. Moodle's own label is not reliable
  // enough to grant read access, so they get the most restrictive class.
  const known: Classification = classification[fn.name] ?? {
    domain: 'plugins',
    risk: 'destructive',
    flags: [],
  };
  return {
    name: fn.name,
    component: fn.component,
    domain: known.domain,
    description: fn.description.trim(),
    risk: known.risk,
    ...(known.riskByArgument && { riskByArgument: known.riskByArgument }),
    flags: known.flags,
    input: toJsonSchema(fn.parameters, 'input'),
    output: fn.returns ? toJsonSchema(fn.returns, 'output') : null,
    deprecated: fn.deprecated,
  };
}
