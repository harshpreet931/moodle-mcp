import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { describeActivity, DESCRIBE_ACTIVITY } from '../shared/activity.ts';
import type { DescribedActivity } from '../shared/activity.ts';
import { kindOf, resolveModule } from '../shared/modules.ts';
import { cmid } from '../shared/inputs.ts';
import { courseName, plainName } from '../shared/names.ts';
import { ACTIVITY_NAME_CHARS, newName } from '../shared/new-name.ts';
import { findSection, readOutline } from '../shared/outline.ts';
import type { OutlineSection } from '../shared/outline.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { writeTool } from '../types.ts';
import { activitiesIn, sectionsIn } from './editing-state.ts';

const UPDATE_COURSE = 'core_courseformat_update_course';
const READ_OUTLINE = 'core_course_get_contents';

const setActivityVisibility = writeTool({
  name: 'moodle_set_activity_visibility',
  title: 'Show or hide activities',
  description:
    'Shows activities of one course to students, or hides them, several at once. Hidden activities keep all submissions and grades. To change when students may use an activity, change its dates with moodle_update_activity instead.',
  risk: 'write',
  input: z.strictObject({
    cmids: z
      .array(z.int().positive())
      .min(1)
      .max(100)
      .describe('Activities, all in the same course'),
    visible: z.boolean().describe('true shows them to students, false hides them'),
  }),
  output: z.strictObject({
    activities: z.array(
      z.strictObject({
        cmid: z.int(),
        name: z.string(),
        students: z
          .enum(['see it', 'need a link', 'cannot see it'])
          .describe('"need a link": open to students, but not listed, as its section is hidden'),
      }),
    ),
  }),
  requires: [...DESCRIBE_ACTIVITY, READ_OUTLINE, UPDATE_COURSE],
  async plan({ cmids, visible }, ctx) {
    const { courseId } = await resolveModule(ctx, cmids[0] ?? 0);
    const course = await courseName(ctx, courseId);
    const chosen = pickActivities(await readOutline(ctx, courseId), cmids, course);
    const names = chosen.map(({ name, modname, section }) => {
      const unlisted = visible && !section.visible;
      return `${kindOf(modname)} "${name}"${unlisted ? ` (only by link: its section "${section.name}" is hidden)` : ''}`;
    });
    const change = visible ? 'Show to students' : 'Hide from students';
    return {
      summary: `${change}, in the course "${course}": ${names.join(', ')}.`,
      calls: [
        {
          fn: UPDATE_COURSE,
          args: { action: visible ? 'cm_show' : 'cm_hide', courseid: courseId, ids: cmids },
        },
      ],
    };
  },
  async report([result]) {
    const activities = activitiesIn(result).map(({ id, name, visible, stealth }) => ({
      cmid: Number(id),
      name: plainName(name),
      students: studentsView(visible, stealth),
    }));
    return { activities };
  },
});

function studentsView(visible: boolean, stealth: boolean) {
  if (!visible) return 'cannot see it' as const;
  return stealth ? ('need a link' as const) : ('see it' as const);
}

function pickActivities(outline: OutlineSection[], cmids: number[], course: string) {
  const all = outline.flatMap((section) =>
    section.activities.map((activity) => ({ ...activity, section })),
  );
  const missing = cmids.filter((id) => !all.some((activity) => activity.cmid === id));
  if (missing.length > 0) {
    throw new MoodleError(
      'invalid_arguments',
      `The course "${course}" has no activity with cmid ${missing.join(', ')}.`,
      { hint: 'Change the activities of one course per call.' },
    );
  }
  return all.filter((activity) => cmids.includes(activity.cmid));
}

const duplicateActivity = writeTool({
  name: 'moodle_duplicate_activity',
  title: 'Duplicate an activity',
  description:
    'Copies an activity with all its settings and content, without student work or grades, and places the copy right after the original. The copy is as visible to students as the original. Its name gets a suffix such as "(copy)"; change it with moodle_rename_activity.',
  risk: 'write',
  input: z.strictObject({ cmid }),
  output: z.strictObject({
    cmid: z.int().describe('The copy'),
    name: z.string(),
    section: z.int().describe('Section number'),
    visible: z.boolean().describe('Whether students can see the copy'),
    url: z.string().optional(),
  }),
  requires: [...DESCRIBE_ACTIVITY, UPDATE_COURSE],
  async plan(input, ctx) {
    const { title, courseId } = await describeActivity(ctx, input.cmid);
    return {
      summary: `Duplicate ${title}. The copy goes right after it, without student work, and is visible to students if the original is.`,
      calls: [
        {
          fn: UPDATE_COURSE,
          args: { action: 'cm_duplicate', courseid: courseId, ids: [input.cmid] },
        },
      ],
    };
  },
  async report([result]) {
    const [copy] = activitiesIn(result);
    if (!copy) {
      throw new MoodleError('moodle', 'Moodle did not say which activity is the copy.', {
        hint: 'Look for it after the original with moodle_get_course.',
      });
    }
    return {
      cmid: Number(copy.id),
      name: plainName(copy.name),
      section: copy.sectionnumber,
      visible: copy.visible,
      ...(copy.url && { url: copy.url }),
    };
  },
});

const renameActivity = writeTool({
  name: 'moodle_rename_activity',
  title: 'Rename an activity',
  description:
    'Changes the name of an activity, on the course page and in the gradebook. To change its description, dates or other settings use moodle_update_activity.',
  risk: 'write',
  input: z.strictObject({ cmid, name: newName(ACTIVITY_NAME_CHARS).describe('The new name') }),
  output: z.strictObject({ cmid: z.int(), name: z.string().describe('The name as Moodle has it') }),
  requires: [...DESCRIBE_ACTIVITY, 'core_update_inplace_editable'],
  async plan(input, ctx) {
    const { title } = await describeActivity(ctx, input.cmid);
    return {
      summary: `Rename ${title} to "${input.name}".`,
      calls: [
        {
          fn: 'core_update_inplace_editable',
          args: {
            component: 'core_course',
            itemtype: 'activityname',
            itemid: String(input.cmid),
            value: input.name,
          },
        },
      ],
    };
  },
  async report([result], input) {
    return { cmid: input.cmid, name: (result as { value: string }).value };
  },
});

const addSection = writeTool({
  name: 'moodle_add_section',
  title: 'Add a course section',
  description:
    'Adds an empty section to a course, at the end or after a given section. Moodle gives it a default name, such as "New section", and this tool cannot set another. Fill it with moodle_create_activity.',
  risk: 'write',
  input: z.strictObject({
    course_id: z.int().positive(),
    after_section: z
      .int()
      .min(0)
      .optional()
      .describe('Number of the section to insert it after; later sections move down by one'),
  }),
  output: z.strictObject({
    section: z.int().describe('Section number'),
    name: z.string(),
    url: z.string(),
  }),
  requires: ['core_course_get_courses_by_field', READ_OUTLINE, UPDATE_COURSE],
  async plan(input, ctx) {
    const course = await courseName(ctx, input.course_id);
    const args = { action: 'section_add', courseid: input.course_id };
    if (input.after_section === undefined) {
      return {
        summary: `Add an empty section at the end of the course "${course}".`,
        calls: [{ fn: UPDATE_COURSE, args }],
      };
    }
    const sections = (await readOutline(ctx, input.course_id)).filter(
      ({ subsection }) => subsection === undefined,
    );
    const target = findSection(sections, input.after_section);
    return {
      summary: `Add an empty section after section ${target.number} "${target.name}" of the course "${course}".`,
      calls: [{ fn: UPDATE_COURSE, args: { ...args, targetsectionid: target.id } }],
    };
  },
  async report([result]) {
    // Moodle lists every section. Ids only grow, so the highest one is new.
    const [added] = sectionsIn(result).sort((a, b) => Number(b.id) - Number(a.id));
    if (!added) {
      throw new MoodleError('moodle', 'Moodle did not say which section is new.', {
        hint: 'Look for it with moodle_get_course.',
      });
    }
    return { section: added.number, name: plainName(added.title), url: added.sectionurl };
  },
});

const deleteActivity = writeTool({
  name: 'moodle_delete_activity',
  title: 'Delete an activity',
  description:
    'Deletes an activity with everything in it: settings, files, questions, and all student work and grades. Prefer hiding it with moodle_set_activity_visibility unless the user explicitly asked to delete it. Some sites keep deleted activities in a recycle bin for a few days.',
  risk: 'destructive',
  input: z.strictObject({ cmid }),
  output: z.strictObject({ deleted: z.strictObject({ cmid: z.int() }) }),
  requires: [...DESCRIBE_ACTIVITY, READ_OUTLINE, UPDATE_COURSE],
  async plan(input, ctx) {
    const activity = await describeActivity(ctx, input.cmid);
    const contents = await describeContents(ctx, activity);
    return {
      summary: `Delete ${activity.title}, ${contents}. This cannot be undone here.`,
      calls: [
        {
          fn: UPDATE_COURSE,
          args: { action: 'cm_delete', courseid: activity.courseId, ids: [input.cmid] },
        },
      ],
    };
  },
  async report(_results, input) {
    return { deleted: { cmid: input.cmid } };
  },
});

/** A subsection takes the activities inside it along. */
async function describeContents(ctx: ToolContext, activity: DescribedActivity): Promise<string> {
  if (activity.modname !== 'subsection') return 'with all student work and grades in it';
  const outline = await readOutline(ctx, activity.courseId);
  const inside = outline.find(({ subsection }) => subsection === activity.instance);
  const names = (inside?.activities ?? []).map(
    ({ name, modname }) => `${kindOf(modname)} "${name}"`,
  );
  if (names.length === 0) return 'which is empty';
  return `with everything inside it, including student work and grades: ${names.join(', ')}`;
}

export const toolset: Toolset = {
  name: 'editing',
  description: 'Arrange activities and sections in a course',
  default: false,
  tools: [setActivityVisibility, duplicateActivity, renameActivity, addSection, deleteActivity],
};
