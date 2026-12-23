import { MASK } from './secret.ts';
import { MoodleError } from './types.ts';

type Field = [name: string, value: string];

const SAFE_KEY = /^[A-Za-z0-9_-]+$/;
const PROTOCOL_FIELD = /^(wstoken|wsfunction|moodlewsrestformat|moodlewssetting.*)$/i;

// PHP silently drops fields beyond max_input_vars. Moodle requires at least 5000; this leaves room
// for the protocol fields.
const MAX_FIELDS = 4_990;

/** Function arguments as the form fields PHP decodes into the same structure. */
export function encodeArguments(args: Record<string, unknown>): Field[] {
  for (const key of Object.keys(args)) {
    if (PROTOCOL_FIELD.test(key)) throw invalid(key, 'is reserved for the web service protocol');
  }
  const fields = Object.entries(args).flatMap(([key, value]) => encodeEntry(key, key, value));
  if (fields.length > MAX_FIELDS) {
    throw new MoodleError(
      'invalid_arguments',
      `The arguments hold ${fields.length} values; Moodle can lose any beyond ${MAX_FIELDS}.`,
      { hint: 'Split the work into several smaller calls.' },
    );
  }
  return fields;
}

function encodeEntry(key: string, name: string, value: unknown): Field[] {
  if (!SAFE_KEY.test(key)) {
    throw invalid(JSON.stringify(key), 'is not a valid name: use letters, digits, "_" and "-"');
  }
  if (value === undefined) return [];
  if (typeof value === 'object' && value !== null) return encodeContainer(name, value);
  return [[name, encodeScalar(name, value)]];
}

function encodeContainer(name: string, container: object): Field[] {
  if (!Array.isArray(container) && !isPlainObject(container)) {
    throw invalid(name, 'must be a plain JSON value');
  }
  const fields = Object.entries(container).flatMap(([key, value]) =>
    encodeEntry(key, `${name}[${key}]`, value),
  );
  if (fields.length === 0) throw invalid(name, 'is empty, which Moodle cannot be sent');
  return fields;
}

function encodeScalar(name: string, value: unknown): string {
  // Read from a result and sent back, the mask would replace the credential it stands for.
  if (value === MASK) throw invalid(name, 'is a masked credential, not a real value');
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value === null) throw invalid(name, 'is null, which Moodle cannot be sent');
  throw invalid(name, 'must be a plain JSON value');
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function invalid(name: string, problem: string): MoodleError {
  return new MoodleError('invalid_arguments', `Argument ${name} ${problem}.`, {
    hint: 'Leave an argument out to use its default.',
  });
}
