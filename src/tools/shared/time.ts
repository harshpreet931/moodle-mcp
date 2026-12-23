import * as z from 'zod/v4';

/** Unix seconds to ISO 8601. Moodle uses 0 (and sometimes null) for "not set". */
export function toIso(seconds: number | null | undefined): string | undefined {
  return seconds ? new Date(seconds * 1000).toISOString() : undefined;
}

/** ISO 8601 with an explicit offset, so that "5pm" is never guessed. Yields Unix seconds. */
export const isoTime = z.iso
  .datetime({ offset: true, error: 'Use ISO 8601 with an offset, e.g. 2026-03-01T17:00:00+05:30' })
  .transform((value) => Math.floor(Date.parse(value) / 1000));
