import { readFileSync } from 'node:fs';

/** Tokens and ids of the seeded dev Moodle, written by scripts/moodle-setup.sh. */
export const manifest = JSON.parse(
  readFileSync(new URL('../../docker/manifest.json', import.meta.url), 'utf8'),
) as {
  url: string;
  courseid: number;
  tokens: Record<string, string>;
  users: Record<string, number>;
};
