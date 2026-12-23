import assert from 'node:assert/strict';
import type { Application, Outcome } from '../../src/app/types.ts';
import { toolset as admin } from '../../src/tools/toolsets/admin.ts';
import { toolset as enrolment } from '../../src/tools/toolsets/enrolment.ts';
import { toolset as groups } from '../../src/tools/toolsets/groups.ts';
import { dataOf, invoke, refusalOf, startAs } from './personas.ts';
import { deleteCourse, moodle, type Persona } from './site.ts';

/** Support for the contract tests of the enrolment, groups and admin toolsets. */
export function asAdmin<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  return moodle('admin', fn, args);
}

export function unique(toolset: string): string {
  return `CT_${toolset}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}

export async function createTestCourse(shortname: string): Promise<number> {
  const [course] = await asAdmin<{ id: number }[]>('core_course_create_courses', {
    courses: [{ fullname: `Test & ${shortname}`, shortname, categoryid: 1 }],
  });
  assert.ok(course);
  return course.id;
}

export async function deleteCourses(ids: number[]): Promise<void> {
  for (const id of ids) await deleteCourse(id);
}

/** Role short names by user id. */
export async function rolesIn(courseid: number): Promise<Record<number, string[]>> {
  const users = await asAdmin<{ id: number; roles: { shortname: string }[] }[]>(
    'core_enrol_get_enrolled_users',
    { courseid },
  );
  return Object.fromEntries(
    users.map(({ id, roles }) => [id, roles.map(({ shortname }) => shortname)]),
  );
}

export async function createCohort(name: string): Promise<number> {
  const [cohort] = await asAdmin<{ id: number }[]>('core_cohort_create_cohorts', {
    cohorts: [
      { categorytype: { type: 'system', value: '' }, name, idnumber: name, description: '' },
    ],
  });
  assert.ok(cohort);
  return cohort.id;
}

const applications = new Map<string, Promise<Application>>();

function applicationFor(persona: Persona, deny: string[]): Promise<Application> {
  const key = [persona, ...deny].join();
  const application =
    applications.get(key) ?? startAs(persona, [enrolment, groups, admin], { deny });
  applications.set(key, application);
  return application;
}

interface Call {
  persona: Persona;
  tool: string;
  input: Record<string, unknown>;
  /** Functions the operator forbids. */
  deny?: string[];
}

/** Approves whatever is proposed. */
async function propose(call: Call): Promise<{ question?: string; outcome: Outcome }> {
  const application = await applicationFor(call.persona, call.deny ?? []);
  const first = await invoke(application, call.tool, call.input);
  if (first.kind !== 'confirm') return { outcome: first };
  const outcome = await invoke(application, call.tool, call.input, first.digest);
  return { question: first.message, outcome };
}

export async function use<T>(call: Call): Promise<{ question: string; data: T }> {
  const { question = '', outcome } = await propose(call);
  return { question, data: dataOf(outcome) };
}

export async function refusal(call: Call): Promise<string> {
  return refusalOf((await propose(call)).outcome);
}
