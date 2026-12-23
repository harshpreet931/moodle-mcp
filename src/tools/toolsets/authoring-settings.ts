import * as z from 'zod/v4';
import { nearestName } from '../../catalog/nearest.ts';
import { MoodleError } from '../../moodle/types.ts';
import { kindOf } from '../shared/modules.ts';
import { shorten } from '../shared/text.ts';
import { isoTime, toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';

export const GET_SETTINGS = 'local_mcpbridge_get_activity_settings';

/** One field of the activity's settings form. */
export interface Setting {
  name: string;
  label: string;
  kind: string;
  /** Absent for passwords and for lists that other settings switch off. Files: their names. */
  value?: string | string[];
  choices?: Record<string, string>;
  /** Cannot be changed, for example because students have submitted. */
  locked?: boolean;
}

export interface ActivitySettings {
  modname: string;
  name: string;
  /** The description, as HTML. */
  intro: string;
  visible: boolean;
  options: Setting[];
}

export async function readSettings(ctx: ToolContext, cmid: number): Promise<ActivitySettings> {
  const { json } = await ctx.read<{ json: string }>(GET_SETTINGS, { cmid }, { text: 'edit' });
  return JSON.parse(json) as ActivitySettings;
}

export type OptionValue = string | number | boolean;

export const options = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .default({});

/**
 * Moodle's form takes only text: Unix seconds for times, 1 or 0 for checkboxes. For a new activity
 * the kind of a field is unknown, but only a time looks like an ISO time.
 */
export function formValue(value: OptionValue, kind?: string): string {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number' || (kind !== undefined && kind !== 'time')) return String(value);
  const time = isoTime.safeParse(value);
  return time.success ? String(time.data) : value;
}

export function formOptions(values: Record<string, string>): { name: string; value: string }[] {
  return Object.entries(values).map(([name, value]) => ({ name, value }));
}

export function findSetting(
  settings: ActivitySettings,
  name: string,
  wanted: Record<string, OptionValue>,
): Setting {
  const found =
    settings.options.find((setting) => setting.name === name) ??
    findRepeated(settings, name, wanted);
  const activity = `The ${kindOf(settings.modname)} "${settings.name}"`;
  if (!found) {
    const names = settings.options.map((setting) => setting.name);
    const nearest = nearestName(name, names);
    throw new MoodleError(
      'invalid_arguments',
      `${activity} has no option "${name}".${nearest ? ` Did you mean "${nearest}"?` : ''}`,
      { hint: `Its options are: ${names.join(', ')}.` },
    );
  }
  if (found.locked) {
    throw new MoodleError(
      'invalid_arguments',
      `${activity} does not allow a change of "${name}" (${found.label}) now.`,
      { hint: 'Moodle locks some settings once students have submitted or been graded.' },
    );
  }
  return found;
}

/**
 * An option such as "option[7]" that exists only once "option_repeats", given in the same call, has
 * made room for it. It is like the first of its kind; the plugin refuses it if there is no room.
 */
function findRepeated(
  settings: ActivitySettings,
  name: string,
  wanted: Record<string, OptionValue>,
): Setting | undefined {
  const base = /^(.+)\[\d+\]$/.exec(name)?.[1];
  if (base === undefined || !Object.keys(wanted).some(isRepeats)) return undefined;
  const first = settings.options.find((setting) => setting.name === `${base}[0]`);
  if (!first) return undefined;
  const { value: _, locked: __, ...like } = first;
  return { ...like, name };
}

/** How often a part of the form is shown. It is not stored, so it is never read back. */
function isRepeats(name: string): boolean {
  return name.endsWith('_repeats');
}

/** Refuses a time without an offset, which Moodle would only call "not a Unix time". */
export function requireTime(name: string, value: string): void {
  if (/^\d+$/.test(value)) return;
  throw new MoodleError('invalid_arguments', `"${value}" is not a time for the option "${name}".`, {
    hint: 'Use ISO 8601 with an offset, e.g. 2026-03-01T17:00:00+05:30, or 0 for no date.',
  });
}

export const MAX_SHOWN_CHARS = 200;

/** A value in the words of the settings form, for people. */
export function showValue(setting: Setting, value: Setting['value']): string {
  if (setting.kind === 'secret') return '(not shown)';
  if (value === undefined || value.length === 0) return '(empty)';
  if (Array.isArray(value)) return value.join(', ');
  switch (setting.kind) {
    case 'time':
      return toIso(Number(value)) ?? 'none';
    case 'bool':
      return value === '1' ? 'on' : 'off';
    case 'seconds':
      return `${value} seconds`;
    case 'files':
      return `the uploaded files (draft item ${value})`;
    default:
      return shorten(setting.choices?.[value] ?? value, MAX_SHOWN_CHARS);
  }
}

export const storedOptions = {
  options: z
    .record(z.string(), z.string())
    .optional()
    .describe('The options you gave, as they are stored now'),
  note: z.string().optional(),
};

/** Moodle's form drops what other settings switch off, without a word. */
export function describeStored(
  { options: settings }: ActivitySettings,
  wanted: Record<string, OptionValue>,
): { options: Record<string, string>; note?: string } {
  const given = settings.filter(({ name }) => Object.hasOwn(wanted, name));
  const ignored = given.filter((setting) => !isStored(setting, wanted[setting.name] ?? ''));
  return {
    options: Object.fromEntries(
      given.map((setting) => [setting.name, showValue(setting, setting.value)]),
    ),
    ...(ignored.length > 0 && {
      note: `Moodle did not take over ${ignored.map(({ name }) => name).join(', ')}. Another setting may have to be switched on first, such as one of the same name that ends in "enabled".`,
    }),
  };
}

/** Moodle rewrites HTML and files, and does not show secrets, so those are not compared. */
const COMPARABLE = ['time', 'seconds', 'grade', 'bool', 'choice', 'count', 'text'];

function isStored({ name, kind, value }: Setting, wanted: OptionValue): boolean {
  if (isRepeats(name)) return true;
  if (!COMPARABLE.includes(kind) || Array.isArray(value)) return true;
  if (value === undefined) return false;
  const expected = formValue(wanted, kind).trim();
  if (kind === 'choice' && toList(value) === toList(expected)) return true;
  return value.trim() === expected || (expected !== '' && Number(value) === Number(expected));
}

/** Several choices, tags for example, in an order of their own: Moodle gives them back sorted. */
function toList(value: string): string {
  return value
    .split(',')
    .map((item) => item.trim())
    .sort()
    .join(',');
}
