import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Outcome } from '../app/types.ts';

export type Failure = Extract<Outcome, { kind: 'error' }>;

/** Text the model reads as a failed call. */
export function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

export function describeFailure({ error, changed }: Failure): string {
  return [error.message, error.hint, retryWarning(error.outcomeUnknown, changed)]
    .filter((part) => part !== undefined)
    .join('\n');
}

function retryWarning(outcomeUnknown: boolean, changed: boolean): string | undefined {
  if (changed) {
    return 'Something was already changed. Do not retry blindly: read the current state first, then do only what is missing.';
  }
  if (outcomeUnknown) {
    return 'The change may or may not have been made. Do not retry blindly: read the current state first.';
  }
  return undefined;
}
