import { createHash } from 'node:crypto';
import type { Catalog } from '../catalog/types.ts';
import type { Availability } from '../policy/types.ts';
import type { FunctionTool } from './types.ts';

const MAX_NAME_CHARS = 64;
const HASH_CHARS = 8;

/** One tool per function that can be called, sorted by name so that the list is stable. */
export function functionTools(
  catalog: Catalog,
  availability: (fn: string) => Availability,
): FunctionTool[] {
  return catalog
    .all()
    .filter((spec) => availability(spec.name).available)
    .map((spec) => ({ name: functionToolName(spec.name), function: spec }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Clients allow 64 characters. A hash of the whole name keeps shortened names distinct. */
export function functionToolName(fn: string): string {
  const name = `moodle_fn_${fn}`;
  if (name.length <= MAX_NAME_CHARS) return name;
  const hash = createHash('sha256').update(fn).digest('hex').slice(0, HASH_CHARS);
  return `${name.slice(0, MAX_NAME_CHARS - HASH_CHARS - 1)}_${hash}`;
}
