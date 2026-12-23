import * as z from 'zod/v4';

/** The most characters that Moodle takes for the name of an activity. */
export const ACTIVITY_NAME_CHARS = 1333;

/** A name to store. Moodle answers "<" with an error that does not say what is wrong. */
export function newName(maxLength: number): z.ZodString {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .regex(/^[^<>]*$/, 'Names cannot contain "<" or ">"');
}
