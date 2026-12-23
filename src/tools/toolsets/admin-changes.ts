import { MoodleError } from '../../moodle/types.ts';

type Value = string | number | boolean;

/** One setting that a caller may change. */
export interface Setting {
  label: string;
  /** Moodle's name for it. */
  arg: string;
  from: Value | undefined;
  /** Absent when the caller did not mention it. */
  to: Value | undefined;
  /** How a person reads a value; quoted text unless told otherwise. */
  show?: (value: Value) => string;
}

export type Change = Setting & { to: Value };

/** The settings that would really change. */
export function changedSettings(settings: Setting[]): Change[] {
  if (settings.every(({ to }) => to === undefined)) {
    throw new MoodleError('invalid_arguments', 'Say what to change: no new value was given.');
  }
  return settings.filter(
    (setting): setting is Change => setting.to !== undefined && setting.to !== setting.from,
  );
}

export function argumentsOf(changes: Change[]): Record<string, unknown> {
  return Object.fromEntries(changes.map(({ arg, to }) => [arg, to]));
}

/** For the person approving: every old value next to the new one. */
export function describeChanges(changes: Change[]): string {
  return changes
    .map(({ label, from, to, show = quote }) => {
      const before = from === undefined ? '(not set, or not shown to you)' : show(from);
      return `${label} from ${before} to ${show(to)}`;
    })
    .join('; ');
}

function quote(value: Value): string {
  return value === '' ? '(empty)' : `"${value}"`;
}
