import * as z from 'zod/v4';
import { courseName } from '../shared/names.ts';
import { newName } from '../shared/new-name.ts';
import { FORMAT_HTML, toHtml } from '../shared/text.ts';
import { isoTime, toIso } from '../shared/time.ts';
import { writeTool } from '../types.ts';

export const createEvent = writeTool({
  name: 'moodle_create_event',
  title: 'Create a calendar event',
  risk: 'write',
  description:
    'Adds an event to your own calendar, or with course_id to the calendar of a course, where everyone in the course sees it. Moodle sends no notification about it. This does not set the due date of an activity; for more time for one student use moodle_grant_extension.',
  input: z.strictObject({
    name: newName(255),
    starts: isoTime.describe('ISO 8601 with offset, e.g. 2026-03-01T17:00:00+05:30'),
    duration_minutes: z.int().min(1).optional().describe('Leave out for a moment without an end'),
    description: z.string().min(1).optional().describe('Plain text'),
    course_id: z.int().positive().optional().describe('Leave out for a private event'),
  }),
  output: z.strictObject({
    event_id: z.int(),
    name: z.string(),
    starts: z.string().optional(),
    visible_to: z.enum(['only you', 'everyone in the course']),
  }),
  requires: ['core_calendar_create_calendar_events', 'core_course_get_courses_by_field'],
  async plan(input, ctx) {
    const { name, starts, duration_minutes, description, course_id } = input;
    const course = course_id === undefined ? undefined : await courseName(ctx, course_id);
    const where =
      course !== undefined
        ? `the calendar of the course "${course}", visible to everyone in it`
        : 'your own calendar, visible only to you';
    const length = duration_minutes === undefined ? '' : `, lasting ${duration_minutes} minutes`;
    return {
      summary: `Add the event "${name}" at ${toIso(starts)}${length} to ${where}.`,
      calls: [
        {
          fn: 'core_calendar_create_calendar_events',
          args: {
            events: [
              {
                name,
                timestart: starts,
                eventtype: course_id === undefined ? 'user' : 'course',
                ...(course_id !== undefined && { courseid: course_id }),
                ...(duration_minutes !== undefined && { timeduration: duration_minutes * 60 }),
                ...(description !== undefined && {
                  description: toHtml(description),
                  format: FORMAT_HTML,
                }),
              },
            ],
          },
        },
      ],
    };
  },
  async report([result], { name, course_id }) {
    const { events } = result as { events: [{ id: number; timestart: number }] };
    const [event] = events;
    return {
      event_id: event.id,
      name,
      starts: toIso(event.timestart),
      visible_to:
        course_id === undefined ? ('only you' as const) : ('everyone in the course' as const),
    };
  },
});
