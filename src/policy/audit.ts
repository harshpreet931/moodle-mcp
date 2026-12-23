import { openSync, writeSync } from 'node:fs';
import type { Risk } from '../catalog/types.ts';
import { MoodleError } from '../moodle/types.ts';
import type { MoodleErrorKind } from '../moodle/types.ts';

export interface AuditEntry {
  tool: string;
  /** A Moodle function, `upload` or `download`. */
  function: string;
  risk: Risk;
  outcome: 'ok' | 'error' | 'refused';
  error?: MoodleErrorKind;
  /** Moodle may have made the change despite the error. */
  outcomeUnknown?: boolean;
  durationMs: number;
  ids: Record<string, number[]>;
}

export type Audit = (entry: AuditEntry) => void;

const STDERR = 2;
const MAX_IDS = 50;

/** One JSON line per call, appended to `path` or stderr. Fails at once if the file is not writable. */
export function createAudit(path?: string): Audit {
  const target = path === undefined ? STDERR : openSync(path, 'a', 0o600);
  return (entry) => {
    const line = `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`;
    try {
      writeSync(target, line);
    } catch (error) {
      // Throwing here would report a change that was made as one that failed.
      console.error(`Cannot write the audit log: ${(error as NodeJS.ErrnoException).code}`);
    }
  };
}

/** Runs one call and records how it ended. */
export async function audited<T>(
  audit: Audit,
  call: Pick<AuditEntry, 'tool' | 'function' | 'risk' | 'ids'>,
  work: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  const elapsed = (): number => Math.round(performance.now() - started);
  try {
    const result = await work();
    audit({ ...call, outcome: 'ok', durationMs: elapsed() });
    return result;
  } catch (error) {
    audit({ ...call, outcome: 'error', ...describeError(error), durationMs: elapsed() });
    throw error;
  }
}

export function describeError(error: unknown): Pick<AuditEntry, 'error' | 'outcomeUnknown'> {
  if (!(error instanceof MoodleError)) return {};
  return { error: error.kind, ...(error.outcomeUnknown && { outcomeUnknown: true }) };
}

/** Some functions, core_update_inplace_editable among them, take ids as text. */
function isWholeNumber(value: unknown): boolean {
  return typeof value === 'string' ? /^\d{1,15}$/.test(value) : Number.isInteger(value);
}

/**
 * Whole numbers under names such as `courseid`, `userids` or `cmid`, and bare lists of them, which
 * are nearly always ids: enough to see what was touched, and never text, grades or secrets.
 */
export function collectIds(args: unknown, most = MAX_IDS): Record<string, number[]> {
  const ids: Record<string, number[]> = {};

  function record(id: number, name: string): void {
    const found = (ids[name] ??= []);
    if (found.length < most) found.push(id);
  }

  function collect(value: unknown, name: string): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (Number.isInteger(item)) record(item as number, name);
        else collect(item, name);
      }
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) collect(item, key);
    } else if (/^[a-z_]*ids?$/i.test(name) && isWholeNumber(value)) {
      record(Number(value), name);
    }
  }

  collect(args, '');
  return ids;
}
