import assert from 'node:assert/strict';
import { createTransport } from '../../src/moodle/client.ts';
import { Secret } from '../../src/moodle/secret.ts';
import type { MoodleTransport } from '../../src/moodle/types.ts';
import { manifest } from './manifest.ts';

/** People of the seeded site. student3 is never enrolled in a test course. */
export type Persona =
  'admin' | 'manager1' | 'teacher1' | 'tutor1' | 'student1' | 'student2' | 'student3';

export function siteOf(persona: Persona) {
  const token = manifest.tokens[persona];
  assert.ok(token, `docker/manifest.json has no token for ${persona}`);
  return { url: manifest.url, token: new Secret(token), timeoutMs: 120_000, maxConcurrency: 4 };
}

const transports = new Map<Persona, MoodleTransport>();

export function transportOf(persona: Persona): MoodleTransport {
  const transport = transports.get(persona) ?? createTransport(siteOf(persona));
  transports.set(persona, transport);
  return transport;
}

/** Asks Moodle itself, so that the tools under test are not their own witness. */
export async function moodle<T>(
  persona: Persona,
  fn: string,
  args: Record<string, unknown>,
  text: 'display' | 'edit' = 'display',
): Promise<T> {
  return (await transportOf(persona).call(fn, args, { text })) as T;
}

/** Enrols people by the short name of their role. */
export async function enrol(
  courseid: number,
  roles: Partial<Record<Persona, string>>,
): Promise<void> {
  const known = await moodle<{ id: number; shortname: string }[]>(
    'admin',
    'local_mcpbridge_list_roles',
    { courseid },
  );
  await moodle('admin', 'enrol_manual_enrol_users', {
    enrolments: Object.entries(roles).map(([persona, role]) => ({
      courseid,
      userid: manifest.users[persona],
      roleid: known.find(({ shortname }) => shortname === role)?.id,
    })),
  });
}

/**
 * Deletes the assignments first: deleting a whole course leaves the extensions of their students in
 * the calendar, and Moodle then fails to read those calendars at all.
 */
export async function deleteCourse(courseid: number): Promise<void> {
  const sections = await moodle<{ modules: { id: number; modname: string }[] }[]>(
    'admin',
    'core_course_get_contents',
    { courseid },
  );
  const cmids = sections
    .flatMap(({ modules }) => modules)
    .filter(({ modname }) => modname === 'assign')
    .map(({ id }) => id);
  if (cmids.length > 0) await moodle('admin', 'core_course_delete_modules', { cmids });
  await moodle('admin', 'core_course_delete_courses', { courseids: [courseid] });
}
