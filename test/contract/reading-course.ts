import assert from 'node:assert/strict';
import { toolset as courses } from '../../src/tools/toolsets/courses.ts';
import { toolset as people } from '../../src/tools/toolsets/people.ts';
import { approve, dataOf, refusalOf, startAs } from './personas.ts';
import { enrol, moodle, type Persona } from './site.ts';

export type Result = Record<string, unknown>;

/** A course that teacher1 edits and student1 and student2 attend. */
export async function createCourse(shortname: string): Promise<number> {
  const [course] = await moodle<{ id: number }[]>('admin', 'core_course_create_courses', {
    courses: [
      {
        fullname: `Reading & testing ${shortname}`,
        shortname,
        categoryid: 1,
        summary: '<p>About <b>reading</b></p>',
        enablecompletion: 1,
        numsections: 2,
      },
    ],
  });
  assert.ok(course);
  await enrol(course.id, {
    teacher1: 'editingteacher',
    student1: 'student',
    student2: 'student',
  });
  return course.id;
}

export async function toolsOf(persona: Persona, filesRoot?: string) {
  const application = await startAs(persona, [courses, people], {
    ...(filesRoot && { filesRoot }),
  });
  return {
    names: application.tools.map((tool) => tool.name),
    async use(name: string, input: Result): Promise<Result> {
      return dataOf(await approve(application, name, input));
    },
    async refusal(name: string, input: Result): Promise<string> {
      return refusalOf(await approve(application, name, input));
    },
  };
}
