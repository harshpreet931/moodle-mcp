import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { plainName } from '../shared/names.ts';
import { describePerson, userIds } from '../shared/people.ts';
import { isoTime, toIso } from '../shared/time.ts';
import { writeTool } from '../types.ts';
import type { Assignment } from './assignments-moodle.ts';
import {
  isAnonymous,
  READ_ASSIGNMENT,
  readAssignment,
  readFlags,
  readParticipant,
} from './assignments-moodle.ts';

export const grantExtension = writeTool({
  name: 'moodle_grant_extension',
  title: 'Grant an extension',
  description:
    'Lets named students hand in an assignment later than everybody else, or takes such an extension away. The dates of the assignment itself stay the same. An extension that a student already has is replaced. The date appears in the calendar of the student, but Moodle sends no message about it.',
  risk: 'write',
  input: z.strictObject({
    cmid: z.int().positive().describe('The assignment'),
    user_ids: userIds.describe('The students, from moodle_list_submissions'),
    until: isoTime
      .nullable()
      .describe('New deadline, ISO 8601 with an offset; null removes the extension'),
  }),
  output: z.strictObject({
    assignment: z.string(),
    due: z.string().optional().describe('For everybody else'),
    students: z.array(
      z.strictObject({
        user_id: z.int(),
        extended_until: z.string().optional().describe('Absent: no extension'),
      }),
    ),
  }),
  requires: [
    ...READ_ASSIGNMENT,
    'mod_assign_get_participant',
    'mod_assign_get_user_flags',
    'mod_assign_save_user_extensions',
  ],

  async plan({ cmid, user_ids, until }, ctx) {
    const assignment = await readAssignment(ctx, cmid);
    if (until !== null) requireLater(assignment, until);
    const [flags, ...students] = await Promise.all([
      readFlags(ctx, assignment),
      ...user_ids.map((id) => readParticipant(ctx, assignment, id)),
    ]);
    const current = new Map(flags.map((row) => [row.userid, toIso(row.extensionduedate)]));
    const names = students
      .map(({ id, fullname }) => {
        const extension = current.get(id);
        const name = plainName(fullname);
        const person = isAnonymous(assignment) ? name : describePerson({ id, name });
        return `${person}${extension ? ` (now until ${extension})` : ''}`;
      })
      .join(', ');
    return {
      summary:
        until === null
          ? `Remove the extension for "${assignment.name}" from ${names}. ${describeDue(assignment)}`
          : `Let ${names} hand in "${assignment.name}" until ${toIso(until)}. ${describeDue(assignment)}`,
      calls: [
        {
          fn: 'mod_assign_save_user_extensions',
          args: {
            assignmentid: assignment.id,
            userids: user_ids,
            dates: user_ids.map(() => until ?? 0),
          },
        },
      ],
    };
  },

  async report(_results, { cmid, user_ids }, ctx) {
    const assignment = await readAssignment(ctx, cmid);
    const flags = await readFlags(ctx, assignment);
    return {
      assignment: assignment.name,
      due: toIso(assignment.duedate),
      students: user_ids.map((id) => ({
        user_id: id,
        extended_until: toIso(flags.find(({ userid }) => userid === id)?.extensionduedate),
      })),
    };
  },
});

function describeDue({ duedate }: Assignment): string {
  return duedate ? `It is due ${toIso(duedate)}.` : 'It has no due date.';
}

/** Moodle would only answer that the extension "could not be granted", and maybe after others were. */
function requireLater(assignment: Assignment, until: number): void {
  const { duedate, allowsubmissionsfromdate: opens } = assignment;
  const earliest = Math.max(duedate, opens);
  if (until >= earliest) return;
  throw new MoodleError(
    'invalid_arguments',
    `An extension cannot end before the assignment ${duedate >= opens ? 'is due' : 'opens'}, ${toIso(earliest)}.`,
  );
}
