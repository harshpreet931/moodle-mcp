import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { describeActivity, DESCRIBE_ACTIVITY } from '../shared/activity.ts';
import { cmid } from '../shared/inputs.ts';
import { kindOf } from '../shared/modules.ts';
import { courseName } from '../shared/names.ts';
import { ACTIVITY_NAME_CHARS, newName } from '../shared/new-name.ts';
import { findSection, readOutline } from '../shared/outline.ts';
import { page } from '../shared/page.ts';
import { shorten } from '../shared/text.ts';
import type { Toolset } from '../types.ts';
import { writeTool } from '../types.ts';
import {
  describeStored,
  findSetting,
  formOptions,
  formValue,
  GET_SETTINGS,
  MAX_SHOWN_CHARS,
  options,
  readSettings,
  requireTime,
  showValue,
  storedOptions,
} from './authoring-settings.ts';
import type { ActivitySettings, OptionValue } from './authoring-settings.ts';

const VALUE_FORMS =
  'Dates as ISO 8601 with an offset, or 0 for none; durations in seconds; checkboxes true or false; several choices separated by commas; files as the draft item id from moodle_upload_file.';

const createActivity = writeTool({
  name: 'moodle_create_activity',
  title: 'Create an activity',
  description:
    'Creates an activity or resource, such as an assignment, quiz, page or forum, in a section of a course. Settings you leave out get the defaults of the site, and no dates are set. To start from an existing activity use moodle_duplicate_activity. Students see the new activity at once unless visible is false.',
  risk: 'write',
  input: z.strictObject({
    course_id: z.int().positive(),
    section: z.int().min(0).describe('Section number, as in moodle_get_course; 0 is the top one'),
    modname: z
      .string()
      .describe(
        'Kind of activity, by its name in URLs: assign, quiz, page, url, label, forum, book, choice',
      ),
    name: newName(ACTIVITY_NAME_CHARS),
    description: z.string().optional().describe('HTML. For a label, the text it shows'),
    visible: z.boolean().default(true).describe('Whether students can see it'),
    options: options.describe(
      `Other settings, by their name in Moodle's settings form, e.g. {"duedate": "2026-03-01T17:00:00+05:30", "grade": 20}. A page needs page (HTML), a url externalurl, a choice option[0] and option[1]. ${VALUE_FORMS} An unknown name is refused with the list of names.`,
    ),
  }),
  output: z.strictObject({ cmid: z.int(), url: z.string(), ...storedOptions }),
  requires: [
    'core_course_get_courses_by_field',
    'core_course_get_contents',
    'local_mcpbridge_create_activity',
  ],
  uses: [GET_SETTINGS],
  async plan(input, ctx) {
    const course = await courseName(ctx, input.course_id);
    const section = findSection(await readOutline(ctx, input.course_id), input.section);
    const settings = Object.entries(input.options);
    return {
      summary: [
        `Create the ${kindOf(input.modname)} "${input.name}" in section ${section.number} "${section.name}" of the course "${course}", ${audience(input.visible, section.visible)}.`,
        ...(settings.length > 0 ? [`Settings: ${settings.map(showOption).join('; ')}.`] : []),
      ].join(' '),
      calls: [
        {
          fn: 'local_mcpbridge_create_activity',
          args: {
            courseid: input.course_id,
            sectionnum: input.section,
            modname: input.modname,
            name: input.name,
            visible: input.visible,
            ...(input.description !== undefined && { intro: input.description }),
            ...(settings.length > 0 && {
              options: settings.map(([name, value]) => ({ name, value: formValue(value) })),
            }),
          },
        },
      ],
    };
  },
  async report([result], input, ctx) {
    const { cmid, url } = result as { cmid: number; url: string };
    const canCheck = ctx.availability(GET_SETTINGS).available;
    if (Object.keys(input.options).length === 0 || !canCheck) return { cmid, url };
    return { cmid, url, ...describeStored(await readSettings(ctx, cmid), input.options) };
  },
});

function audience(visible: boolean, sectionVisible: boolean): string {
  if (!visible) return 'hidden from students';
  return sectionVisible ? 'visible to students' : 'hidden from students with its section';
}

function showOption([name, value]: [string, OptionValue]): string {
  // Options such as quizpassword; the settings of a new activity do not say which are secret.
  return /password/i.test(name)
    ? `${name} (not shown)`
    : `${name} = ${shorten(String(value), MAX_SHOWN_CHARS)}`;
}

const updateActivity = writeTool({
  name: 'moodle_update_activity',
  title: 'Change activity settings',
  description:
    'Changes settings of an existing activity, such as its due date, description or number of attempts, and keeps all others. An unknown option is refused with the list of the options this activity has. For one student only, use moodle_grant_extension; to show or hide several activities, moodle_set_activity_visibility.',
  risk: 'write',
  input: z.strictObject({
    cmid,
    name: newName(ACTIVITY_NAME_CHARS).optional(),
    description: z.string().optional().describe('HTML; replaces the whole description'),
    visible: z.boolean().optional().describe('Whether students can see it'),
    options: options.describe(
      `Settings by their name in Moodle's settings form, e.g. {"duedate": "2026-03-01T17:00:00+05:30"}. ${VALUE_FORMS}`,
    ),
  }),
  output: z.strictObject({
    cmid: z.int(),
    name: z.string(),
    visible: z.boolean(),
    ...storedOptions,
  }),
  requires: [
    'core_course_get_course_module',
    'core_course_get_courses_by_field',
    GET_SETTINGS,
    'local_mcpbridge_update_activity',
  ],
  async plan(input, ctx) {
    const { title } = await describeActivity(ctx, input.cmid);
    const current = await readSettings(ctx, input.cmid);
    const values = newValues(current, input.options);
    const changes = [
      ...describeGeneralChanges(current, input),
      ...Object.entries(values).map(([name, value]) => {
        const setting = findSetting(current, name, input.options);
        return `${setting.label || name}: ${showValue(setting, setting.value)} → ${showValue(setting, value)}`;
      }),
    ];
    if (changes.length === 0) {
      throw new MoodleError('invalid_arguments', 'Say what to change.', {
        hint: `The options of ${title} are: ${current.options.map(({ name }) => name).join(', ')}.`,
      });
    }
    return {
      summary: `Change ${title}. ${changes.join('; ')}.`,
      calls: [
        {
          fn: 'local_mcpbridge_update_activity',
          args: {
            cmid: input.cmid,
            name: input.name,
            intro: input.description,
            visible: input.visible,
            ...(Object.keys(values).length > 0 && { options: formOptions(values) }),
          },
        },
      ],
    };
  },
  async report(_results, input, ctx) {
    const settings = await readSettings(ctx, input.cmid);
    const { name, visible } = settings;
    return { cmid: input.cmid, name, visible, ...describeStored(settings, input.options) };
  },
});

function newValues(
  current: ActivitySettings,
  wanted: Record<string, OptionValue>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(wanted)) {
    const { kind } = findSetting(current, name, wanted);
    values[name] = formValue(value, kind);
    if (kind === 'time') requireTime(name, values[name]);
  }
  return values;
}

function describeGeneralChanges(
  current: ActivitySettings,
  wanted: {
    name?: string | undefined;
    description?: string | undefined;
    visible?: boolean | undefined;
  },
): string[] {
  const { name, description, visible } = wanted;
  const seen = (isVisible: boolean): string => (isVisible ? 'visible' : 'hidden');
  return [
    ...(name === undefined ? [] : [`Name: ${current.name} → ${name}`]),
    ...(description === undefined
      ? []
      : [
          `Description: ${shorten(current.intro, MAX_SHOWN_CHARS) || '(empty)'} → ${shorten(description, MAX_SHOWN_CHARS) || '(empty)'}`,
        ]),
    ...(visible === undefined ? [] : [`For students: ${seen(current.visible)} → ${seen(visible)}`]),
  ];
}

const importQuestions = writeTool({
  name: 'moodle_import_questions',
  title: 'Import questions',
  description:
    'Creates questions from GIFT or Moodle XML text in the question bank of a quiz or of a question bank activity. If one question has an error, none is imported. This does not put them into the quiz: pass the returned ids to moodle_add_quiz_questions. Importing the same text again creates duplicates.',
  risk: 'write',
  input: z.strictObject({
    cmid: z.int().positive().describe('A quiz, or a question bank (qbank)'),
    format: z.enum(['gift', 'xml']).describe('"xml" is Moodle XML'),
    content: z
      .string()
      .min(1)
      .max(200_000)
      .describe('The questions. In GIFT, separate them by empty lines, e.g. ::Title::2+2?{=4 ~5}'),
    category: z
      .string()
      .optional()
      .describe(
        'Question category, created if missing; left out: the default one. Categories named in the content are ignored',
      ),
  }),
  output: z.strictObject({
    questions: z.array(z.strictObject({ id: z.int(), name: z.string(), type: z.string() })),
    more_question_ids: z
      .array(z.int())
      .optional()
      .describe('The other new questions, by id only, to keep the result short'),
    notices: z
      .string()
      .optional()
      .describe('Remarks of the importer: questions after the last one listed may be missing'),
  }),
  requires: [...DESCRIBE_ACTIVITY, 'local_mcpbridge_import_questions'],
  async plan(input, ctx) {
    const { title, modname } = await describeActivity(ctx, input.cmid);
    if (modname !== 'quiz' && modname !== 'qbank') {
      throw new MoodleError('invalid_arguments', `Questions cannot be imported into ${title}.`, {
        hint: 'Give the cmid of a quiz or of a question bank (qbank).',
      });
    }
    const count = countQuestions(input.format, input.content);
    const category = input.category ? `the category "${input.category}"` : 'the default category';
    return {
      summary: `Import ${count} question${count === 1 ? '' : 's'} into the question bank of ${title}, in ${category}.`,
      calls: [
        {
          fn: 'local_mcpbridge_import_questions',
          args: {
            cmid: input.cmid,
            format: input.format,
            content: input.content,
            categoryname: input.category,
          },
        },
      ],
    };
  },
  async report([result], _input, ctx) {
    const { questions, notices } = result as {
      questions: { id: number; name: string; qtype: string }[];
      notices: string;
    };
    const rows = questions.map(({ id, name, qtype }) => ({ id, name, type: qtype }));
    // Half the space, so that the ids of the rest fit as well.
    const { items } = page(rows, { offset: 0, hasMore: false }, ctx.maxResultChars / 2);
    const rest = rows.slice(items.length).map(({ id }) => id);
    return {
      questions: items,
      ...(rest.length > 0 && { more_question_ids: rest }),
      ...(notices && { notices }),
    };
  },
});

function countQuestions(format: 'gift' | 'xml', content: string): number {
  if (format === 'xml') return content.match(/<question\s+type=["'](?!category)/g)?.length ?? 0;
  const isText = (line: string): boolean => /^\s*(?!\/\/|\$CATEGORY:)\S/.test(line);
  return content.split(/\n\s*\n/).filter((block) => block.split('\n').some(isText)).length;
}

const addQuizQuestions = writeTool({
  name: 'moodle_add_quiz_questions',
  title: 'Add questions to a quiz',
  description:
    'Puts existing questions into a quiz, in the given order. Questions the quiz already has are left as they are. Create questions with moodle_import_questions, which returns their ids. Moodle refuses this once a student has attempted the quiz.',
  risk: 'write',
  input: z.strictObject({
    cmid: z.int().positive().describe('The quiz'),
    question_ids: z
      .array(z.int().positive())
      .min(1)
      .max(500)
      .describe('In the order they should appear'),
    mark: z
      .number()
      .min(0)
      .optional()
      .describe('Mark for each of them; left out: the default mark of each question'),
    page: z.int().min(1).optional().describe('Quiz page to add them to; left out: at the end'),
  }),
  output: z.strictObject({
    added: z.array(z.int()),
    already_present: z.array(z.int()).describe('Were in the quiz before; nothing changed for them'),
  }),
  requires: [...DESCRIBE_ACTIVITY, 'local_mcpbridge_add_quiz_questions'],
  async plan(input, ctx) {
    const { title, modname } = await describeActivity(ctx, input.cmid);
    if (modname !== 'quiz') {
      throw new MoodleError('invalid_arguments', `Questions cannot be added to ${title}.`, {
        hint: 'Give the cmid of a quiz.',
      });
    }
    const count = input.question_ids.length;
    const mark =
      input.mark === undefined ? 'with their default marks' : `for ${input.mark} marks each`;
    const place = input.page === undefined ? 'at the end' : `on page ${input.page}`;
    return {
      summary: `Add ${count} question${count === 1 ? '' : 's'} (ids ${input.question_ids.join(', ')}) to ${title}, ${place}, ${mark}. This changes the marks that students can reach.`,
      calls: [
        {
          fn: 'local_mcpbridge_add_quiz_questions',
          args: {
            cmid: input.cmid,
            questionids: input.question_ids,
            page: input.page,
            maxmark: input.mark,
          },
        },
      ],
    };
  },
  async report([result]) {
    const { added, alreadypresent } = result as { added: number[]; alreadypresent: number[] };
    return { added, already_present: alreadypresent };
  },
});

export const toolset: Toolset = {
  name: 'authoring',
  description: 'Create and configure activities and questions (needs the companion plugin)',
  default: false,
  tools: [createActivity, updateActivity, importQuestions, addQuizQuestions],
};
