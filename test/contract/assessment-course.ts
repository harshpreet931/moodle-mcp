import assert from 'node:assert/strict';
import { enrol, moodle, type Persona, transportOf } from './site.ts';

/** Returns the id of the new draft area. */
export async function uploadFile(persona: Persona, name: string, text: string): Promise<number> {
  const file = { name, data: new TextEncoder().encode(text) };
  return (await transportOf(persona).upload(file)).itemId;
}

/** student3 is never enrolled. */
export async function createCourse(toolset: string): Promise<number> {
  const [course] = await moodle<{ id: number }[]>('admin', 'core_course_create_courses', {
    courses: [
      {
        fullname: `Contract test of ${toolset}`,
        shortname: `CT_${toolset}_${Date.now()}`,
        categoryid: 1,
      },
    ],
  });
  assert.ok(course);
  await enrol(course.id, {
    teacher1: 'editingteacher',
    tutor1: 'teacher',
    student1: 'student',
    student2: 'student',
  });
  return course.id;
}

export interface Activity {
  cmid: number;
  instance: number;
}

export function createActivity(
  courseid: number,
  modname: string,
  name: string,
  options: Record<string, string | number> = {},
): Promise<Activity> {
  const values = Object.entries(options).map(([key, value]) => ({
    name: key,
    value: String(value),
  }));
  return moodle('teacher1', 'local_mcpbridge_create_activity', {
    courseid,
    sectionnum: 0,
    modname,
    name,
    ...(values.length > 0 && { options: values }),
  });
}
