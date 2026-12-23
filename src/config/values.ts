import { resolve } from 'node:path';
import { Secret } from '../moodle/secret.ts';
import { parseUrl } from '../moodle/url.ts';

/** One kind of value, however it is written. */
export interface ValueType<T> {
  /** Completes "expected ...". */
  expected: string;
  schema: Record<string, unknown>;
  choices?: readonly string[];
  /** Turns text from a flag or variable into the form used in the config file. */
  fromText(text: string): unknown;
  /** The value, or undefined if it is not acceptable. Relative paths start from `directory`. */
  parse(value: unknown, directory: string): T | undefined;
}

/** A credential given directly (environment only) or by saying where it is. */
export type SecretSource = Secret | { env: string } | { file: string };

export function choice<T extends string>(...choices: T[]): ValueType<T> {
  return {
    expected: `one of ${choices.join(', ')}`,
    schema: { enum: choices },
    choices,
    fromText: (text) => text,
    parse: (value) => choices.find((option) => option === value),
  };
}

export function integer(minimum: number, maximum: number): ValueType<number> {
  return {
    expected: `a whole number from ${minimum} to ${maximum}`,
    schema: { type: 'integer', minimum, maximum },
    fromText: numberFromText,
    parse: (value) =>
      Number.isInteger(value) && Number(value) >= minimum && Number(value) <= maximum
        ? Number(value)
        : undefined,
  };
}

export function text(expected: string): ValueType<string> {
  return {
    expected,
    schema: { type: 'string', minLength: 1 },
    fromText: (value) => value,
    parse: (value) => (typeof value === 'string' && value !== '' ? value : undefined),
  };
}

export function path(expected: string): ValueType<string> {
  const plain = text(expected);
  return {
    ...plain,
    parse(value, directory) {
      const given = plain.parse(value, directory);
      return given && resolve(directory, given);
    },
  };
}

function list(expected: string, isItem: (item: string) => boolean): ValueType<string[]> {
  return {
    expected,
    schema: { type: 'array', items: { type: 'string' } },
    fromText: splitList,
    parse: (value) =>
      Array.isArray(value) && value.every((item) => typeof item === 'string' && isItem(item))
        ? value
        : undefined,
  };
}

export const names = list('names of lower-case letters, digits and _', (item) =>
  /^[a-z0-9_]+$/.test(item),
);

export const patterns = list('function names, where * stands for any characters', (item) =>
  /^[a-z0-9_*]+$/.test(item),
);

export const hostNames = list('host names without scheme or port', (item) => {
  const url = parseUrl(`http://${item}`);
  return url?.hostname === item.toLowerCase();
});

export const origins = list(
  'exact origins such as https://app.example.org',
  (item) => parseUrl(item)?.origin === item,
);

export const roleIds: ValueType<Record<string, number>> = {
  expected: 'role short names with their ids, such as student=5',
  schema: { type: 'object', additionalProperties: { type: 'integer', minimum: 1 } },
  fromText: (value) =>
    Object.fromEntries(
      splitList(value).map((pair) => {
        const [name = '', id = ''] = pair.split('=');
        return [name.trim(), numberFromText(id.trim())];
      }),
    ),
  parse(value) {
    if (!isRecord(value)) return undefined;
    const entries = Object.entries(value);
    return entries.every(isRoleId) ? Object.fromEntries(entries) : undefined;
  },
};

export const siteUrl: ValueType<string> = {
  expected:
    'the https address of the front page (http only for this machine), without user name, query, ' +
    'fragment or .php, such as https://moodle.example.org',
  schema: { type: 'string', format: 'uri' },
  fromText: (value) => value,
  parse(value) {
    const url = typeof value === 'string' ? parseUrl(value) : null;
    if (!url || url.username || url.password || url.search || url.hash) return undefined;
    // Copied from the address bar: every call would go to a path below that page.
    if (/\.php\/*$/i.test(url.pathname)) return undefined;
    const safe =
      url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname));
    return safe ? url.origin + url.pathname.replace(/\/+$/, '') : undefined;
  },
};

export const secret: ValueType<SecretSource> = {
  expected: 'in the config file { "env": "NAME" } or { "file": "/path" }, never the secret itself',
  schema: {
    oneOf: ['env', 'file'].map((key) => ({
      type: 'object',
      properties: { [key]: { type: 'string', minLength: 1 } },
      required: [key],
      additionalProperties: false,
    })),
  },
  fromText: (value) => new Secret(value),
  parse(value, directory) {
    if (value instanceof Secret) return value;
    if (!isRecord(value) || Object.keys(value).length !== 1) return undefined;
    const { env, file } = value;
    if (typeof env === 'string' && env !== '') return { env };
    if (typeof file === 'string' && file !== '') return { file: resolve(directory, file) };
    return undefined;
  },
};

export function isLoopback(host: string): boolean {
  return ['localhost', '::1', '[::1]'].includes(host) || /^127(\.\d{1,3}){3}$/.test(host);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRoleId(entry: [string, unknown]): entry is [string, number] {
  const [name, id] = entry;
  return name !== '' && Number.isInteger(id) && Number(id) > 0;
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** Text that is not a number stays text, so that `parse` refuses it. */
function numberFromText(value: string): unknown {
  return /^\d+$/.test(value) ? Number(value) : value;
}
