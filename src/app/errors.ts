import type * as z from 'zod/v4';
import { MoodleError } from '../moodle/types.ts';

/** Anything unexpected becomes a plain statement; the operator finds where it happened in stderr. */
export function toMoodleError(error: unknown, tool: string, signal: AbortSignal): MoodleError {
  if (error instanceof MoodleError) return error;
  if (signal.aborted) return new MoodleError('cancelled', 'The request was cancelled.');
  logUnexpected(error, tool);
  return new MoodleError('moodle', `${tool} failed because of a fault in this server.`, {
    hint: 'The operator can find details in the server log. Trying again will probably not help.',
    cause: error,
  });
}

/** Not the message: it can quote data from Moodle, such as the text that failed to parse. */
function logUnexpected(error: unknown, tool: string): void {
  if (!(error instanceof Error)) {
    console.error(`Unexpected failure in ${tool}`);
    return;
  }
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  console.error([`Unexpected ${error.name} in ${tool}`, ...frames].join('\n'));
}

/** States what was already done, so that nobody repeats it. */
export function afterChange(error: MoodleError, done: number, total: number): MoodleError {
  const progress =
    done === total
      ? 'Moodle accepted the change, but reading it back failed'
      : `${done} of ${total} changes were made, then one failed`;
  return new MoodleError(error.kind, `${progress}: ${error.message}`, {
    outcomeUnknown: error.outcomeUnknown,
    cause: error,
    ...(error.code !== undefined && { code: error.code }),
    ...(error.hint !== undefined && { hint: error.hint }),
  });
}

export function invalidInput(tool: string, error: z.ZodError): MoodleError {
  const problems = error.issues.map(({ path, message }) =>
    path.length > 0 ? `${path.join('.')}: ${message}` : message,
  );
  return new MoodleError('invalid_arguments', `Invalid input for ${tool}: ${problems.join('; ')}`);
}
