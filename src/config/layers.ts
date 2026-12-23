import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { nearestName } from '../catalog/nearest.ts';
import { type ConfigProblem, suggest } from './problems.ts';
import {
  FILE_SETTINGS,
  PROFILE_SETTINGS,
  type SettingPath,
  TEXT_INPUTS,
  type TextInput,
} from './settings.ts';
import { isRecord } from './values.ts';

/** A value as found, not yet checked. */
export interface Candidate {
  value: unknown;
  source: string;
  /** Where relative paths in the value start. */
  directory: string;
}

/** The settings given in one place. */
export type Layer = Map<SettingPath, Candidate>;

export interface Reading {
  layer: Layer;
  problems: ConfigProblem[];
}

const COMMAND_LINE = 'command line';
const VARIABLE_PREFIX = 'MOODLE_';
const FILE_PLACES = FILE_SETTINGS.map(([place]) => place);
const PROFILE_PLACES = PROFILE_SETTINGS.map(([place]) => place);

export function readFlags(argv: string[]): Reading {
  const reading: Reading = { layer: new Map(), problems: [] };
  const flags = new Map(TEXT_INPUTS.map((input) => [input.flag, input]));
  const rest = [...argv];
  for (let argument = rest.shift(); argument !== undefined; argument = rest.shift()) {
    const [, flag, inline] = /^(--[^=]+)(?:=(.*))?$/s.exec(argument) ?? [];
    if (flag === undefined) {
      reading.problems.push({
        setting: 'argument',
        source: COMMAND_LINE,
        expected: 'only --flags and their values',
      });
      continue;
    }
    const text = inline ?? (rest[0]?.startsWith('--') ? undefined : rest.shift());
    const input = flags.get(flag);
    if (!input) reading.problems.push(unknownFlag(flag));
    else if (text === undefined) {
      reading.problems.push({ setting: flag, source: COMMAND_LINE, expected: 'a value after it' });
    } else addText(reading, input, flag, text);
  }
  return reading;
}

function unknownFlag(flag: string): ConfigProblem {
  const secret = TEXT_INPUTS.find(
    (input) => input.flag === undefined && flag === flagLike(input.variable),
  );
  if (secret) {
    return {
      setting: flag,
      source: COMMAND_LINE,
      expected: `the secret in ${secret.variable} instead, since other users can see command lines`,
    };
  }
  const known = TEXT_INPUTS.flatMap((input) => input.flag ?? []);
  return {
    setting: flag,
    source: COMMAND_LINE,
    expected: 'a known flag',
    ...suggest(nearestName(flag, known)),
  };
}

function flagLike(variable: string): string {
  return `--${variable.slice(VARIABLE_PREFIX.length).toLowerCase().replaceAll('_', '-')}`;
}

export function readVariables(env: Record<string, string | undefined>): Reading {
  const reading: Reading = { layer: new Map(), problems: misspeltVariables(env) };
  for (const input of TEXT_INPUTS) {
    const text = env[input.variable];
    // Compose files and shells often pass an unset variable on as an empty one.
    if (text?.trim()) addText(reading, input, input.variable, text);
  }
  return reading;
}

/**
 * Other tools use MOODLE_ variables too, so only near misses are reported. Ignoring a misspelt
 * MOODLE_DENY would leave the operator believing in a rule that does not exist.
 */
function misspeltVariables(env: Record<string, string | undefined>): ConfigProblem[] {
  const known = TEXT_INPUTS.map(({ variable }) => variable.slice(VARIABLE_PREFIX.length));
  return Object.keys(env)
    .filter((name) => name.startsWith(VARIABLE_PREFIX))
    .map((name) => name.slice(VARIABLE_PREFIX.length))
    .filter((name) => !known.includes(name))
    .flatMap((name) => {
      const nearest = nearestName(name, known);
      if (nearest === undefined) return [];
      return {
        setting: VARIABLE_PREFIX + name,
        source: 'environment',
        expected: 'a known variable',
        suggestion: VARIABLE_PREFIX + nearest,
      };
    });
}

function addText(
  { layer, problems }: Reading,
  input: TextInput,
  source: string,
  text: string,
): void {
  const earlier = layer.get(input.place);
  if (earlier) {
    const twice = earlier.source === source;
    problems.push({
      setting: twice ? source : input.place,
      source: twice ? COMMAND_LINE : `${earlier.source} and ${source}`,
      expected: twice ? 'to be given once' : 'only one of the two',
    });
    return;
  }
  layer.set(input.place, {
    value: input.fromText(text.trim()),
    source,
    directory: process.cwd(),
  });
}

export interface FileReading {
  problems: ConfigProblem[];
  base: Layer;
  profiles: Map<string, Layer>;
}

export async function readConfigFile(file: string): Promise<FileReading> {
  const result: FileReading = { problems: [], base: new Map(), profiles: new Map() };
  const { problems, base, profiles } = result;
  const content = await readJson(file);
  if ('expected' in content) {
    problems.push({ setting: 'config', source: file, expected: content.expected });
    return result;
  }

  const { $schema: _, profiles: named = {}, ...settings } = content.value;
  readTree(settings, '', { known: FILE_PLACES, file, source: file, shown: '' }, base, problems);
  if (!isRecord(named)) {
    problems.push({ setting: 'profiles', source: file, expected: 'an object of named profiles' });
    return result;
  }
  for (const [name, profile] of Object.entries(named)) {
    const place = `profiles.${name}`;
    const layer: Layer = new Map();
    profiles.set(name, layer);
    if (!isRecord(profile)) {
      problems.push({ setting: place, source: file, expected: 'an object' });
      continue;
    }
    const source = `profile "${name}" in ${file}`;
    const scope = { known: PROFILE_PLACES, file, source, shown: `${place}.` };
    readTree(profile, '', scope, layer, problems);
  }
  return result;
}

async function readJson(
  file: string,
): Promise<{ value: Record<string, unknown> } | { expected: string }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return { expected: 'a file that exists and can be read' };
  }
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? { value } : { expected: 'a JSON object' };
  } catch (error) {
    // The message itself can quote the file, and so a secret.
    const position = /line \d+ column \d+/.exec(String(error))?.[0];
    return { expected: `valid JSON${position ? `, which ends at ${position}` : ''}` };
  }
}

interface Scope {
  known: readonly SettingPath[];
  file: string;
  source: string;
  /** Where this tree starts in the file, for messages. */
  shown: string;
}

function readTree(
  tree: Record<string, unknown>,
  inside: string,
  scope: Scope,
  layer: Layer,
  problems: ConfigProblem[],
): void {
  const siblings = new Set(
    scope.known
      .filter((place) => place.startsWith(inside))
      .map((place) => place.slice(inside.length).split('.')[0] ?? ''),
  );
  for (const [key, value] of Object.entries(tree)) {
    const place = inside + key;
    const setting = scope.known.find((known) => known === place);
    const shown = scope.shown + place;
    if (setting) {
      layer.set(setting, { value, source: scope.source, directory: dirname(scope.file) });
    } else if (!siblings.has(key)) {
      const nearest = nearestName(key, siblings);
      problems.push({
        setting: shown,
        source: scope.file,
        expected: 'a known setting',
        ...suggest(nearest && scope.shown + inside + nearest),
      });
    } else if (isRecord(value)) readTree(value, `${place}.`, scope, layer, problems);
    else problems.push({ setting: shown, source: scope.file, expected: 'an object' });
  }
}
