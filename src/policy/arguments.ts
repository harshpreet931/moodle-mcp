import type { FunctionSpec } from '../catalog/types.ts';
import { validateArguments } from '../catalog/validate.ts';
import type { JsonSchema } from '../json-schema.ts';
import { MoodleError } from '../moodle/types.ts';

const MAX_SCHEMA_CHARS = 4_000;
const MAX_PROBLEMS = 10;

/** Checked here because Moodle's own answer rarely says which argument is wrong. */
export function checkArguments(spec: FunctionSpec, args: Record<string, unknown>): void {
  const problems = validateArguments(spec.input, args);
  if (problems.length === 0) return;
  const parameters = describeSchema(spec.input).slice(0, MAX_SCHEMA_CHARS);
  throw new MoodleError(
    'invalid_arguments',
    `Invalid arguments for ${spec.name}: ${problems.slice(0, MAX_PROBLEMS).join('; ')}`,
    { hint: `${spec.name} takes ${parameters}` },
  );
}

/** A schema in TypeScript-like notation, a fraction of the size of the JSON. */
export function describeSchema(schema: JsonSchema): string {
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  if (schema.items) return `Array<${describeSchema(schema.items)}>`;
  if (schema.properties) return describeProperties(schema.properties, schema.required ?? []);
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  return schema.type ?? 'unknown';
}

function describeProperties(properties: Record<string, JsonSchema>, required: string[]): string {
  const fields = Object.entries(properties).map(([name, schema]) => {
    const fallback = schema.default === undefined ? '' : ` = ${JSON.stringify(schema.default)}`;
    return `${name}${required.includes(name) ? '' : '?'}: ${describeSchema(schema)}${fallback}`;
  });
  return fields.length === 0 ? '{}' : `{ ${fields.join('; ')} }`;
}
