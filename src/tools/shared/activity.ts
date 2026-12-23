import type { ToolContext } from '../types.ts';
import { kindOf, resolveModule } from './modules.ts';
import type { ResolvedModule } from './modules.ts';
import { courseName } from './names.ts';

/** What `describeActivity` needs, for `requires`. */
export const DESCRIBE_ACTIVITY = [
  'core_course_get_course_module',
  'core_course_get_courses_by_field',
];

export interface DescribedActivity extends ResolvedModule {
  /** For plan summaries: the quiz "Week 1" in the course "Physics". */
  title: string;
}

/** Looks up an activity in the words that a person approving a change can recognise. */
export async function describeActivity(ctx: ToolContext, cmid: number): Promise<DescribedActivity> {
  const module = await resolveModule(ctx, cmid);
  const course = await courseName(ctx, module.courseId);
  return {
    ...module,
    title: `the ${kindOf(module.modname)} "${module.name}" in the course "${course}"`,
  };
}
