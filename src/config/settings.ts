import {
  choice,
  hostNames,
  integer,
  names,
  origins,
  path,
  patterns,
  roleIds,
  secret,
  siteUrl,
  text,
  type ValueType,
} from './values.ts';

export interface Setting<T = unknown> {
  /** Kebab-case. Gives the flag `--name` and the variable `MOODLE_NAME`. */
  name: string;
  type: ValueType<T>;
  description: string;
  default?: T;
}

/**
 * Every setting, by its place in both the config file and `AppConfig`. Flags, variables, the file,
 * its JSON Schema and the help text all come from this table.
 */
export const SETTINGS = {
  config: {
    name: 'config',
    type: path('the path of a JSON file'),
    description: 'Config file. Never looked for in the working directory.',
  },
  profile: {
    name: 'profile',
    type: text('the name of a profile in the config file'),
    description: 'Which of the "profiles" in the config file to apply.',
  },
  'site.url': {
    name: 'url',
    type: siteUrl,
    description: 'Address of the Moodle site. Required.',
  },
  'site.token': {
    name: 'token',
    type: secret,
    description: 'Web service token of the Moodle user to act as. Required.',
  },
  'site.timeoutMs': {
    name: 'timeout-ms',
    type: integer(1, 600_000),
    description: 'How long to wait for one answer from Moodle.',
    default: 30_000,
  },
  'site.maxConcurrency': {
    name: 'max-concurrency',
    type: integer(1, 32),
    description: 'How many requests to Moodle may run at once.',
    default: 4,
  },
  'site.catalog': {
    name: 'catalog',
    type: path('the path of a JSON file'),
    description: "This site's own functions, as printed by docker/export-functions.php.",
  },
  'site.roles': {
    name: 'roles',
    type: roleIds,
    description: 'Role ids by short name. Moodle offers no way to list them.',
    default: {},
  },
  'policy.access': {
    name: 'access',
    type: choice('read', 'write', 'destructive'),
    description: 'The most that any call may do. Overrides every other rule.',
    default: 'read',
  },
  'policy.confirm': {
    name: 'confirm',
    type: choice('risky', 'writes', 'never'),
    description:
      'Which calls a person must approve: those that destroy data, message people or change ' +
      'access; everything that is not a read; or none.',
    default: 'risky',
  },
  'policy.allow': {
    name: 'allow',
    type: patterns,
    description: 'Permit only these Moodle functions. Empty permits all.',
    default: [],
  },
  'policy.deny': {
    name: 'deny',
    type: patterns,
    description: 'Refuse these Moodle functions. Always wins.',
    default: [],
  },
  'policy.unblock': {
    name: 'unblock',
    type: names,
    description: 'Permit these functions although they return credentials or bypass policy.',
    default: [],
  },
  'surface.surface': {
    name: 'surface',
    type: choice('hybrid', 'curated', 'full'),
    description:
      'Which tools to list: curated ones and a gateway to all functions, curated ones only, or ' +
      'one tool for each function.',
    default: 'hybrid',
  },
  'surface.toolsets': {
    name: 'toolsets',
    type: names,
    description: 'Groups of curated tools to list, "default" or "all".',
    default: ['default'],
  },
  'surface.tools': {
    name: 'tools',
    type: names,
    description: 'Further tools to list.',
    default: [],
  },
  'surface.excludeTools': {
    name: 'exclude-tools',
    type: names,
    description: 'Tools to leave out. Always wins.',
    default: [],
  },
  'surface.maxResultChars': {
    name: 'max-result-chars',
    type: integer(2_000, 1_000_000),
    description: 'Characters of JSON that one result may use.',
    default: 24_000,
  },
  filesRoot: {
    name: 'files-root',
    type: path('the path of a directory'),
    description:
      'The only directory for uploads and downloads. It must exist. Unset: no access to local files.',
  },
  auditLog: {
    name: 'audit-log',
    type: path('the path of a file'),
    description: 'Where to append the audit log. Unset: standard error.',
  },
  'transport.kind': {
    name: 'transport',
    type: choice('stdio', 'http'),
    description: 'How clients connect. The other transport settings apply to http only.',
    default: 'stdio',
  },
  'transport.host': {
    name: 'http-host',
    type: text('a host name or address to listen on'),
    description:
      'Address to listen on. One beyond this machine needs a bearer and rules out files-root.',
    default: '127.0.0.1',
  },
  'transport.port': {
    name: 'http-port',
    type: integer(1, 65_535),
    description: 'Port to listen on.',
    default: 3000,
  },
  'transport.bearer': {
    name: 'http-bearer',
    type: secret,
    description:
      'Secret that clients must send. Required when others than this machine can connect.',
  },
  'transport.allowedHosts': {
    name: 'http-allowed-hosts',
    type: hostNames,
    description: 'Host names clients may use, besides this machine and the listening address.',
    default: [],
  },
  'transport.allowedOrigins': {
    name: 'http-allowed-origins',
    type: origins,
    description: 'Web pages that may connect. Empty: none.',
    default: [],
  },
} satisfies Record<string, Setting>;

export type SettingPath = keyof typeof SETTINGS;

type Table = typeof SETTINGS;
type Parsed<S> = S extends { type: ValueType<infer T> } ? T : never;

/** What each setting becomes; undefined only where there is no default. */
export type SettingValues = {
  [P in SettingPath]: Table[P] extends { default: unknown }
    ? Parsed<Table[P]>
    : Parsed<Table[P]> | undefined;
};

export const ALL_SETTINGS = Object.entries(SETTINGS) as [SettingPath, Setting][];

/** These two choose what is read from the file, so they cannot be in it. */
export const FILE_SETTINGS = ALL_SETTINGS.filter(
  ([place]) => place !== 'config' && place !== 'profile',
);

export const PROFILE_SETTINGS = FILE_SETTINGS.filter(([place]) =>
  /^(policy|surface)\./.test(place),
);

/** One way to give a setting as text. */
export interface TextInput {
  place: SettingPath;
  variable: string;
  /** Absent for a secret: other users of the machine can see command lines. */
  flag?: string;
  fromText(text: string): unknown;
}

export const TEXT_INPUTS: readonly TextInput[] = ALL_SETTINGS.flatMap(([place, setting]) => {
  const fromText = (text: string): unknown => setting.type.fromText(text);
  if (setting.type !== secret) return [{ place, ...namesFor(setting.name), fromText }];
  const variable = { place, variable: namesFor(setting.name).variable, fromText };
  if (place !== 'site.token') return [variable];
  return [variable, { place, ...namesFor('token-file'), fromText: (file: string) => ({ file }) }];
});

function namesFor(name: string): { variable: string; flag: string } {
  const variable =
    name === 'config' ? 'MOODLE_MCP_CONFIG' : `MOODLE_${name.toUpperCase().replaceAll('-', '_')}`;
  return { variable, flag: `--${name}` };
}

/** The settings part of `--help`. */
export function describeSettings(): string {
  const inFile = new Set(FILE_SETTINGS.map(([place]) => place));
  const entries = ALL_SETTINGS.map(([place, setting]) => {
    const inputs = TEXT_INPUTS.filter((input) => input.place === place);
    const flags = inputs.flatMap(({ flag }) => flag ?? []);
    const variables = inputs.map(({ variable }) => variable);
    const fallback = setting.default === undefined ? '' : `Default: ${show(setting.default)}. `;
    return [
      `  ${[...flags, ...variables, ...(inFile.has(place) ? [place] : [])].join(', ')}`,
      `      ${setting.description}`,
      `      ${fallback}Expects ${setting.type.expected}.`,
    ].join('\n');
  });
  return [
    'Settings, as flag, environment variable and place in the config file. Flags win over the',
    'environment, then the chosen profile, then the rest of the file. Lists are separated by commas.',
    '',
    ...entries,
  ].join('\n');
}

function show(value: unknown): string {
  if (typeof value === 'string') return value;
  const json = JSON.stringify(value);
  return json === '[]' || json === '{}' ? 'none' : json;
}

/** JSON Schema of the config file, published as config.schema.json. */
export function configSchema(): Record<string, unknown> {
  const { properties, ...rest } = objectSchema(FILE_SETTINGS);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Moodle MCP server configuration',
    ...rest,
    properties: {
      $schema: { type: 'string' },
      ...properties,
      profiles: {
        type: 'object',
        description: 'Named policy and surface settings, one of which can be chosen at start.',
        additionalProperties: objectSchema(PROFILE_SETTINGS),
      },
    },
  };
}

interface ObjectSchema {
  type: 'object';
  properties: Record<string, unknown>;
  additionalProperties: false;
}

function objectSchema(settings: [string, Setting][]): ObjectSchema {
  const properties: Record<string, unknown> = {};
  const sections = new Map<string, [string, Setting][]>();
  for (const [place, setting] of settings) {
    const [section = '', key] = place.split('.');
    if (key === undefined) properties[section] = settingSchema(setting);
    else sections.set(section, [...(sections.get(section) ?? []), [key, setting]]);
  }
  for (const [section, inside] of sections) properties[section] = objectSchema(inside);
  return { type: 'object', properties, additionalProperties: false };
}

function settingSchema(setting: Setting): Record<string, unknown> {
  return {
    description: setting.description,
    ...setting.type.schema,
    ...(setting.default !== undefined && { default: setting.default }),
  };
}
