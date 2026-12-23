import { readFile } from 'node:fs/promises';
import { nearestName } from '../catalog/nearest.ts';
import { Secret } from '../moodle/secret.ts';
import {
  type Candidate,
  type FileReading,
  type Layer,
  readConfigFile,
  readFlags,
  readVariables,
} from './layers.ts';
import { ConfigError, type ConfigProblem, suggest } from './problems.ts';
import { ALL_SETTINGS, type Setting, type SettingPath, type SettingValues } from './settings.ts';
import type { AppConfig, TransportConfig } from './types.ts';
import { isLoopback, type SecretSource } from './values.ts';

export { ConfigError, type ConfigProblem } from './problems.ts';
export { describeSettings } from './settings.ts';

type Environment = Record<string, string | undefined>;
type Sources = Record<string, string>;

const NOT_SET = 'not set';
const NO_FILE: FileReading = { problems: [], base: new Map(), profiles: new Map() };

/**
 * Flags win over the environment, then the chosen profile, then the rest of the file, then
 * defaults. Throws one ConfigError listing every problem. `argv` holds settings only: no command,
 * `--help` or `--version`. `sources` says where each setting came from.
 */
export async function loadConfig(input: {
  argv: string[];
  env: Environment;
}): Promise<{ config: AppConfig; sources: Sources }> {
  const flags = readFlags(input.argv);
  const variables = readVariables(input.env);
  const given = [flags.layer, variables.layer];
  const problems = [...flags.problems, ...variables.problems];

  const { config: path, profile } = resolveValues(given).values;
  const file = path === undefined ? NO_FILE : await readConfigFile(path);
  problems.push(...file.problems);
  // Without the file, everything it was meant to say would be reported as missing.
  if (file.problems.some(({ setting }) => setting === 'config')) throw new ConfigError(problems);

  problems.push(...findInvalid([...given, file.base, ...file.profiles.values()]));
  if (profile !== undefined && !file.profiles.has(profile)) {
    problems.push(unknownProfile(profile, file, given));
  }
  const chosen = file.profiles.get(profile ?? '') ?? new Map();
  const { values, sources } = resolveValues([...given, chosen, file.base]);
  problems.push(...findMissing(sources), ...findExposed(values, sources));

  const readSecret = async (place: 'site.token' | 'transport.bearer') => {
    const secret = values[place] && (await openSecret(values[place], input.env));
    if (secret === undefined || secret instanceof Secret) return secret;
    problems.push({ setting: place, source: sources[place] ?? NOT_SET, expected: secret.expected });
    return undefined;
  };
  const url = values['site.url'];
  const token = await readSecret('site.token');
  const usesHttp = values['transport.kind'] === 'http';
  const bearer = usesHttp ? await readSecret('transport.bearer') : undefined;
  if (problems.length > 0 || !url || !token) throw new ConfigError(problems);
  return { config: toConfig(values, url, token, bearer), sources };
}

function resolveValues(layers: Layer[]): { values: SettingValues; sources: Sources } {
  const values: Partial<Record<SettingPath, unknown>> = {};
  const sources: Sources = {};
  for (const [place, setting] of ALL_SETTINGS) {
    const candidate = layers.find((layer) => layer.has(place))?.get(place);
    values[place] = candidate ? parse(setting, candidate) : setting.default;
    sources[place] = candidate?.source ?? (setting.default === undefined ? NOT_SET : 'default');
  }
  // Each value was parsed by the type its table entry declares.
  return { values: values as SettingValues, sources };
}

function parse(setting: Setting, { value, directory }: Candidate): unknown {
  return setting.type.parse(value, directory);
}

/** Checks overridden values and unused profiles too: they are mistakes waiting to matter. */
function findInvalid(layers: Layer[]): ConfigProblem[] {
  return ALL_SETTINGS.flatMap(([place, setting]) =>
    layers
      .flatMap((layer) => layer.get(place) ?? [])
      .filter((candidate) => parse(setting, candidate) === undefined)
      .map(({ value, source }) => ({
        setting: place,
        source,
        expected: setting.type.expected,
        ...suggest(nearestName(String(value), setting.type.choices ?? [])),
      })),
  );
}

function unknownProfile(profile: string, file: FileReading, given: Layer[]): ConfigProblem {
  return {
    setting: 'profile',
    source: resolveValues(given).sources['profile'] ?? NOT_SET,
    expected: 'the name of one of the profiles in the config file',
    ...suggest(nearestName(profile, file.profiles.keys())),
  };
}

function findMissing(sources: Sources): ConfigProblem[] {
  const required = {
    'site.url': 'the address of the Moodle site, for example in MOODLE_URL',
    'site.token': 'a web service token, for example in MOODLE_TOKEN',
  };
  return Object.entries(required)
    .filter(([place]) => sources[place] === NOT_SET)
    .map(([setting, expected]) => ({ setting, source: NOT_SET, expected }));
}

/** Settings that are too dangerous once more than this machine can connect. */
function findExposed(values: SettingValues, sources: Sources): ConfigProblem[] {
  if (values['transport.kind'] !== 'http') return [];
  const listensBeyond = !isLoopback(values['transport.host']);
  // Naming another host or origin means a proxy or a web page brings requests from elsewhere.
  const expectsOthers =
    values['transport.allowedHosts'].length > 0 || values['transport.allowedOrigins'].length > 0;
  const problems: ConfigProblem[] = [];
  if ((listensBeyond || expectsOthers) && sources['transport.bearer'] === NOT_SET) {
    problems.push({
      setting: 'transport.bearer',
      source: NOT_SET,
      expected:
        'a secret, for example in MOODLE_HTTP_BEARER, because others than this machine can connect',
    });
  }
  if (listensBeyond && sources['filesRoot'] !== NOT_SET) {
    problems.push({
      setting: 'filesRoot',
      source: sources['filesRoot'] ?? NOT_SET,
      expected: 'no local directory, because other machines can connect',
    });
  }
  return problems;
}

/** The secret, or what was expected. Never repeats the name or path: it may be the secret itself. */
async function openSecret(
  source: SecretSource,
  env: Environment,
): Promise<Secret | { expected: string }> {
  let value: string | undefined;
  if (source instanceof Secret) value = source.reveal();
  else if ('env' in source) value = env[source.env];
  else {
    try {
      value = await readFile(source.file, 'utf8');
    } catch {
      return { expected: 'the file it names to exist and be readable' };
    }
  }
  const secret = value?.trim() ?? '';
  if (secret === '') return { expected: 'the variable or file it names to hold a secret' };
  // Anything else would break the request or header that carries it.
  if (!/^[\x21-\x7e]+$/.test(secret)) {
    return { expected: 'one secret without spaces or special characters' };
  }
  return new Secret(secret);
}

function toConfig(
  values: SettingValues,
  url: string,
  token: Secret,
  bearer: Secret | undefined,
): AppConfig {
  const { filesRoot, auditLog, 'site.catalog': catalog } = values;
  return {
    site: {
      url,
      token,
      timeoutMs: values['site.timeoutMs'],
      maxConcurrency: values['site.maxConcurrency'],
      roles: values['site.roles'],
      ...(catalog && { catalog }),
    },
    policy: {
      access: values['policy.access'],
      allow: values['policy.allow'],
      deny: values['policy.deny'],
      unblock: values['policy.unblock'],
      confirm: values['policy.confirm'],
    },
    surface: {
      surface: values['surface.surface'],
      toolsets: values['surface.toolsets'],
      tools: values['surface.tools'],
      excludeTools: values['surface.excludeTools'],
      maxResultChars: values['surface.maxResultChars'],
    },
    transport: toTransport(values, bearer),
    ...(filesRoot && { filesRoot }),
    ...(auditLog && { auditLog }),
  };
}

function toTransport(values: SettingValues, bearer: Secret | undefined): TransportConfig {
  if (values['transport.kind'] === 'stdio') return { kind: 'stdio' };
  return {
    kind: 'http',
    host: values['transport.host'],
    port: values['transport.port'],
    ...(bearer && { bearer }),
    allowedHosts: values['transport.allowedHosts'],
    allowedOrigins: values['transport.allowedOrigins'],
  };
}
