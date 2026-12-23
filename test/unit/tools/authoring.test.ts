import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MoodleError } from '../../../src/moodle/types.ts';
import { toolset } from '../../../src/tools/toolsets/authoring.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext, NO_PLAN } from '../../support/fakes.ts';

function toolNamed(name: string) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk !== 'read');
  return tool;
}

async function plan(name: string, input: object, ctx: ToolContext) {
  const tool = toolNamed(name);
  const { summary, calls } = await tool.plan(tool.input.parse(input), ctx);
  const [call] = calls;
  assert.ok(call && 'fn' in call && calls.length === 1);
  return { summary, args: call.args };
}

const explained = (pattern: RegExp) => (error: MoodleError) =>
  pattern.test(`${error.message} ${error.hint}`);

const settings = {
  modname: 'quiz',
  name: 'A & B',
  intro: '',
  visible: true,
  options: [
    { name: 'timeclose', label: 'Close the quiz', kind: 'time', value: '1800000000' },
    { name: 'timelimit', label: 'Time limit', kind: 'seconds', value: '0' },
    {
      name: 'attempts',
      label: 'Attempts',
      kind: 'choice',
      value: '0',
      choices: { 0: 'Any', 2: '2' },
    },
    { name: 'shuffle', label: '', kind: 'bool', value: '1' },
    { name: 'quizpassword', label: 'Password', kind: 'secret' },
    { name: 'subnet', label: 'Network', kind: 'text', value: '' },
    { name: 'files', label: 'Files', kind: 'files', value: ['/a.pdf', '/b.pdf'] },
    { name: 'blind', label: 'Anonymous', kind: 'choice', value: '0', locked: true },
  ],
};

const course = (modname = 'quiz') =>
  fakeContext({
    core_course_get_course_module: {
      cm: { id: 30, course: 9, instance: 2, modname, name: 'A &amp; B' },
    },
    core_course_get_courses_by_field: { courses: [{ fullname: 'Physics' }] },
    core_course_get_contents: [
      { id: 100, section: 0, name: 'General', visible: 1, modules: [] },
      { id: 101, section: 1, name: 'Week 1', visible: 0, modules: [] },
    ],
    local_mcpbridge_get_activity_settings: { json: JSON.stringify(settings) },
  });

const create = (more: object) =>
  plan(
    'moodle_create_activity',
    { course_id: 9, section: 0, modname: 'quiz', name: 'Test', ...more },
    course(),
  );

test('options of a new activity are sent as the form takes them', async () => {
  const { summary, args } = await create({
    options: { timeopen: '2030-01-01T05:30:00+05:30', shuffle: false, grade: 7.5, password: 'abc' },
  });
  assert.equal(
    summary,
    'Create the quiz "Test" in section 0 "General" of the course "Physics", visible to students. Settings: timeopen = 2030-01-01T05:30:00+05:30; shuffle = false; grade = 7.5; password (not shown).',
  );
  assert.deepEqual(args, {
    courseid: 9,
    sectionnum: 0,
    modname: 'quiz',
    name: 'Test',
    visible: true,
    options: [
      { name: 'timeopen', value: '1893456000' },
      { name: 'shuffle', value: '0' },
      { name: 'grade', value: '7.5' },
      { name: 'password', value: 'abc' },
    ],
  });
});

test('empty options are left out, because Moodle cannot be sent an empty list', async () => {
  assert.ok(!('options' in (await create({})).args));
});

test('the plan says when students will not see the activity', async () => {
  assert.match((await create({ visible: false })).summary, /hidden from students\./);
  assert.match((await create({ section: 1 })).summary, /hidden from students with its section/);
  await assert.rejects(create({ section: 5 }), explained(/no section number 5.*1 "Week 1"/));
});

const update = (input: object) => plan('moodle_update_activity', { cmid: 30, ...input }, course());

test('an update shows the old and the new value of everything it changes', async () => {
  const { summary, args } = await update({
    name: 'C',
    description: '<p>New</p>',
    visible: false,
    options: {
      timeclose: 0,
      timelimit: 60,
      attempts: 2,
      shuffle: false,
      quizpassword: 'sesame',
      subnet: '2030-01-01T00:00:00Z',
      files: 77,
    },
  });
  assert.equal(
    summary,
    `Change the quiz "A & B" in the course "Physics". ${[
      'Name: A & B → C',
      'Description: (empty) → <p>New</p>',
      'For students: visible → hidden',
      'Close the quiz: 2027-01-15T08:00:00.000Z → none',
      'Time limit: 0 seconds → 60 seconds',
      'Attempts: Any → 2',
      'shuffle: on → off',
      'Password: (not shown) → (not shown)',
      'Network: (empty) → 2030-01-01T00:00:00Z',
      'Files: /a.pdf, /b.pdf → the uploaded files (draft item 77)',
    ].join('; ')}.`,
  );
  assert.deepEqual(args.options, [
    { name: 'timeclose', value: '0' },
    { name: 'timelimit', value: '60' },
    { name: 'attempts', value: '2' },
    { name: 'shuffle', value: '0' },
    { name: 'quizpassword', value: 'sesame' },
    { name: 'subnet', value: '2030-01-01T00:00:00Z' },
    { name: 'files', value: '77' },
  ]);
});

test('mistakes in an update are explained before anybody is asked', async () => {
  await assert.rejects(
    update({ options: { timeclosed: 0 } }),
    explained(/no option "timeclosed"\. Did you mean "timeclose"\?.*options are: timeclose, /),
  );
  await assert.rejects(update({ options: { blind: 1 } }), /does not allow a change of "blind"/);
  await assert.rejects(
    update({ options: { timeclose: '2030-01-01 17:00' } }),
    explained(/not a time.*ISO 8601 with an offset/),
  );
  await assert.rejects(update({}), explained(/Say what to change.*timeclose, timelimit/));
});

test('the report of an update shows the stored values', async () => {
  const tool = toolNamed('moodle_update_activity');
  const input = tool.input.parse({ cmid: 30, options: { timeclose: 0, quizpassword: 'x' } });
  assert.deepEqual(tool.output.parse(await tool.report([{ cmid: 30 }], input, course(), NO_PLAN)), {
    cmid: 30,
    name: 'A & B',
    visible: true,
    options: { timeclose: '2027-01-15T08:00:00.000Z', quizpassword: '(not shown)' },
    note: 'Moodle did not take over timeclose. Another setting may have to be switched on first, such as one of the same name that ends in "enabled".',
  });
});

test('a setting that Moodle did not take over is named', async () => {
  const tool = toolNamed('moodle_create_activity');
  const given = { attempts: 2, timelimit: '0', shuffle: true, quizpassword: 'x' };
  const input = tool.input.parse({
    course_id: 9,
    section: 0,
    modname: 'quiz',
    name: 'T',
    options: given,
  });
  const report = await tool.report([{ cmid: 30, url: 'u' }], input, course(), NO_PLAN);
  const { options, note } = tool.output.parse(report) as { options: object; note: string };
  assert.deepEqual(options, {
    attempts: 'Any',
    timelimit: '0 seconds',
    shuffle: 'on',
    quizpassword: '(not shown)',
  });
  assert.match(note, /did not take over attempts\./);
});

const importing = (format: string, content: string, modname?: string) =>
  plan('moodle_import_questions', { cmid: 30, format, content }, course(modname));

test('the plan of an import counts the questions', async () => {
  const gift = '// Week 1\n\n$CATEGORY: x\n\n::a::Yes?{T}\r\n\r\n// note\n::b::No?{F}\n\n\n';
  assert.match((await importing('gift', gift)).summary, /^Import 2 questions into .* "A & B"/);
  const xml = `<quiz><question type="category"/><question type='essay'><questiontext/></question></quiz>`;
  assert.match((await importing('xml', xml)).summary, /^Import 1 question into/);
  await assert.rejects(importing('gift', gift, 'forum'), /cannot be imported into the forum/);
});

test('all ids of a large import are returned', async () => {
  const questions = Array.from({ length: 300 }, (_, id) => ({
    id,
    name: `Q ${id}`,
    qtype: 'essay',
  }));
  const tool = toolNamed('moodle_import_questions');
  const ctx = fakeContext({}, { maxResultChars: 10_000 });
  const result = await tool.report([{ questions, notices: '' }], {}, ctx, NO_PLAN);
  const { questions: named, more_question_ids: others = [] } = tool.output.parse(result) as {
    questions: { id: number }[];
    more_question_ids?: number[];
  };
  assert.deepEqual(
    [...named.map(({ id }) => id), ...others],
    questions.map(({ id }) => id),
  );
  assert.ok(JSON.stringify(result).length < 10_000);
});

test('adding questions leaves out what was not given', async () => {
  const add = (input: object, modname?: string) =>
    plan('moodle_add_quiz_questions', { cmid: 30, ...input }, course(modname));
  const { summary, args } = await add({ question_ids: [3, 1] });
  assert.match(summary, /^Add 2 questions \(ids 3, 1\) to the quiz "A & B".*default marks/);
  assert.deepEqual(args.questionids, [3, 1]);
  assert.equal(args.maxmark, undefined);
  await assert.rejects(add({ question_ids: [1] }, 'page'), /cannot be added to the page/);
});

test('a name longer than Moodle stores is refused', async () => {
  const name = 'x'.repeat(1334);
  await assert.rejects(create({ name }), /1333/);
  await assert.rejects(update({ name }), /1333/);
});

const withOption = (...given: object[]) =>
  fakeContext({
    core_course_get_course_module: {
      cm: { id: 30, course: 9, instance: 2, modname: 'choice', name: 'Lunch' },
    },
    core_course_get_courses_by_field: { courses: [{ fullname: 'Physics' }] },
    local_mcpbridge_get_activity_settings: {
      json: JSON.stringify({ ...settings, options: given }),
    },
  });

const noteOf = async (setting: object, options: object) => {
  const tool = toolNamed('moodle_update_activity');
  const input = tool.input.parse({ cmid: 30, options });
  const report = await tool.report([{ cmid: 30 }], input, withOption(setting), NO_PLAN);
  return (tool.output.parse(report) as { note?: string }).note;
};

test('tags that Moodle gives back in another order were taken over', async () => {
  const tags = { name: 'tags', label: 'Tags', kind: 'choice', value: 'alpha,beta' };
  assert.equal(await noteOf(tags, { tags: 'beta, alpha' }), undefined);
  assert.match((await noteOf(tags, { tags: 'beta, gamma' })) ?? '', /did not take over tags/);
});

test('the number of repeated fields is not expected to be stored', async () => {
  const repeats = { name: 'option_repeats', label: '', kind: 'count', value: '5' };
  assert.equal(await noteOf(repeats, { option_repeats: 7 }), undefined);
});

test('an update can use the fields that it makes room for', async () => {
  const first = { name: 'limit[0]', label: 'Limit', kind: 'count', value: '3' };
  const change = (options: object) =>
    plan('moodle_update_activity', { cmid: 30, options }, withOption(first));
  await assert.rejects(change({ 'limit[7]': 4 }), /no option "limit\[7\]"/);
  const repeats = { name: 'option_repeats', label: '', kind: 'count', value: '5' };
  const both = withOption(first, repeats);
  const options = { option_repeats: 8, 'limit[7]': 4 };
  const { summary, args } = await plan('moodle_update_activity', { cmid: 30, options }, both);
  assert.match(summary, /\(empty\) → 4/);
  assert.deepEqual(args.options, [
    { name: 'option_repeats', value: '8' },
    { name: 'limit[7]', value: '4' },
  ]);
});
