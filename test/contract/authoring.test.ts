import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { toolset } from '../../src/tools/toolsets/authoring.ts';
import { toolset as editing } from '../../src/tools/toolsets/editing.ts';
import { createCourse } from './assessment-course.ts';
import { personasOf } from './personas.ts';
import { deleteCourse, moodle } from './site.ts';

const { refusal, use } = personasOf(toolset, editing);

interface Created {
  cmid: number;
  url: string;
}

let courseId = 0;

before(async () => {
  courseId = await createCourse('authoring');
  await use('teacher1', 'moodle_add_section', { course_id: courseId });
});

after(() => deleteCourse(courseId));

const create = (modname: string, more: object = {}): Promise<Created> =>
  use('teacher1', 'moodle_create_activity', {
    course_id: courseId,
    section: 1,
    modname,
    name: `A ${modname}`,
    ...more,
  });

async function optionOf(cmid: number, name: string): Promise<string | undefined> {
  const { json } = await moodle<{ json: string }>(
    'teacher1',
    'local_mcpbridge_get_activity_settings',
    { cmid },
  );
  const { options } = JSON.parse(json) as { options: { name: string; value?: string }[] };
  return options.find((option) => option.name === name)?.value;
}

const seconds = (iso: string): string => String(Date.parse(iso) / 1000);

test('an assignment is created with an ISO due date', async () => {
  const due = '2030-03-01T17:00:00+05:30';
  const { cmid, url } = await create('assign', {
    description: '<p>Do it</p>',
    options: { duedate: due, grade: 20, assignsubmission_onlinetext_enabled: true },
  });
  assert.match(url, new RegExp(`id=${cmid}$`));
  assert.equal(await optionOf(cmid, 'duedate'), seconds(due));
  assert.equal(await optionOf(cmid, 'grade'), '20');
  assert.equal(await optionOf(cmid, 'assignsubmission_onlinetext_enabled'), '1');
});

test('other kinds are created from what the description says they need', async () => {
  await create('page', { options: { page: '<p>Text</p>' }, visible: false });
  await create('url', { options: { externalurl: 'https://example.org/' } });
  await create('choice', { options: { 'option[0]': 'Yes', 'option[1]': 'No' } });
  await create('label', { description: 'Read this first' });
});

test('settings that Moodle drops are named, and take effect with their switch', async () => {
  const limit = 'assignsubmission_onlinetext_wordlimit';
  const options = { assignsubmission_onlinetext_enabled: true, [limit]: 50, grade: 7 };
  const without = await create('assign', { options });
  assert.match((without as { note?: string }).note ?? '', new RegExp(`take over ${limit}\\.`));
  const complete = await create('assign', { options: { ...options, [`${limit}_enabled`]: true } });
  assert.equal((complete as { note?: string }).note, undefined);
});

test('an option that students have chosen cannot be emptied', async () => {
  const { cmid } = await create('choice', {
    options: { 'option[0]': 'Yes', 'option[1]': 'No', 'option[2]': 'Maybe' },
  });
  const { cm } = await moodle<{ cm: { instance: number } }>(
    'teacher1',
    'core_course_get_course_module',
    { cmid },
  );
  const args = { choiceid: cm.instance };
  const { options } = await moodle<{ options: { id: number; text: string }[] }>(
    'student1',
    'mod_choice_get_choice_options',
    args,
  );
  const chosen = options.find(({ text }) => text === 'No')?.id;
  await moodle('student1', 'mod_choice_submit_choice_response', { ...args, responses: [chosen] });
  const empty = (option: string) => ({ cmid, options: { [option]: '' } });
  const answer = await refusal('teacher1', 'moodle_update_activity', empty('option[1]'));
  assert.match(answer, /would delete answers/);
  await use('teacher1', 'moodle_update_activity', { cmid, options: { 'option[1]': 'Never' } });
  await use('teacher1', 'moodle_update_activity', empty('option[2]'));
  const results = await moodle<{ options: { numberofuser: number }[] }>(
    'teacher1',
    'mod_choice_get_choice_results',
    args,
  );
  assert.deepEqual(
    results.options.map(({ numberofuser }) => numberofuser),
    [0, 1],
  );
});

test('mistakes are explained and create nothing', async () => {
  const attempt = (more: object) =>
    refusal('teacher1', 'moodle_create_activity', {
      course_id: courseId,
      section: 1,
      modname: 'assign',
      name: 'x',
      ...more,
    });
  const count = async () => {
    const sections = await moodle<{ modules: unknown[] }[]>(
      'teacher1',
      'core_course_get_contents',
      { courseid: courseId },
    );
    return sections.flatMap(({ modules }) => modules).length;
  };
  const existing = await count();
  assert.match(await attempt({ options: { due: 0 } }), /"due".*\bduedate\b/);
  assert.match(await attempt({ section: 77 }), /no section number 77/);
  assert.match(await attempt({ modname: 'assignment' }), /./);
  assert.equal(await count(), existing);
});

test('an update shows old and new values, keeps the rest and reports the result', async () => {
  const { cmid } = await create('assign', {
    description: 'Old text',
    options: { duedate: '2030-03-01T12:00:00Z', grade: 40 },
  });
  const input = {
    cmid,
    name: 'Essay',
    options: { duedate: '2030-03-08T12:00:00Z', maxattempts: 3 },
  };
  assert.deepEqual(await use('teacher1', 'moodle_update_activity', input), {
    cmid,
    name: 'Essay',
    visible: true,
    options: { duedate: '2030-03-08T12:00:00.000Z', maxattempts: '3' },
  });
  assert.equal(await optionOf(cmid, 'grade'), '40');

  await use('teacher1', 'moodle_update_activity', { cmid, options: { duedate: 0 } });
  assert.equal(await optionOf(cmid, 'duedate'), '0');
});

test('an unknown option of an update is refused with the nearest name', async () => {
  const { cmid } = await create('quiz');
  const answer = await refusal('teacher1', 'moodle_update_activity', {
    cmid,
    options: { timecloses: 0 },
  });
  assert.match(answer, /no option "timecloses". Did you mean "timeclose"\?.*timelimit/);
});

test('questions go from GIFT text into the bank and into the quiz', async () => {
  const { cmid } = await create('quiz');
  const { questions } = await use<{ questions: { id: number; name: string; type: string }[] }>(
    'teacher1',
    'moodle_import_questions',
    {
      cmid,
      format: 'gift',
      category: 'Week 1',
      content: '::Sky::The sky is blue.{T}\n\n::Sum::2 + 2?{=4 ~5}',
    },
  );
  assert.deepEqual(
    questions.map(({ name, type }) => [name, type]),
    [
      ['Sky', 'truefalse'],
      ['Sum', 'multichoice'],
    ],
  );
  const ids = questions.map(({ id }) => id);
  const add = () =>
    use('teacher1', 'moodle_add_quiz_questions', { cmid, question_ids: ids, mark: 2 });
  assert.deepEqual(await add(), { added: ids, already_present: [] });
  assert.deepEqual(await add(), { added: [], already_present: ids });
});

test('broken questions and wrong activities are explained', async () => {
  const quiz = await create('quiz');
  const assign = await create('assign');
  const gift = { format: 'gift', content: '::Bad::No?{~%12.345%a =b}' };
  assert.match(
    await refusal('teacher1', 'moodle_import_questions', { cmid: quiz.cmid, ...gift }),
    /No questions were imported/,
  );
  assert.match(
    await refusal('teacher1', 'moodle_import_questions', { cmid: assign.cmid, ...gift }),
    /cannot be imported into the assignment "A assign"/,
  );
  assert.match(
    await refusal('teacher1', 'moodle_add_quiz_questions', {
      cmid: assign.cmid,
      question_ids: [1],
    }),
    /cannot be added to the assign/,
  );
});

for (const persona of ['student1', 'tutor1'] as const) {
  test(`${persona} may not author`, async () => {
    const { cmid } = await create('quiz');
    const attempts: [string, object][] = [
      [
        'moodle_create_activity',
        { course_id: courseId, section: 1, modname: 'label', name: 'x', description: 'x' },
      ],
      ['moodle_update_activity', { cmid, name: 'Theirs' }],
      ['moodle_import_questions', { cmid, format: 'gift', content: '::X::X?{T}' }],
      ['moodle_add_quiz_questions', { cmid, question_ids: [1] }],
    ];
    for (const [tool, input] of attempts) {
      assert.match(await refusal(persona, tool, input), /permission/i, tool);
    }
  });
}

test('tags in any order and more repeated fields are taken over without a false alarm', async () => {
  const { cmid, note } = (await create('choice', {
    options: { 'option[0]': 'Yes', 'option[1]': 'No', tags: 'zebra, apple' },
  })) as Created & { note?: string };
  assert.equal(note, undefined);
  const names = ['Maybe', 'Later', 'Often', 'Rarely', 'Never'];
  const added = names.map((name, index) => [`option[${index + 2}]`, name]);
  const more = { option_repeats: 7, ...Object.fromEntries(added) };
  const updated = await use<{ note?: string }>('teacher1', 'moodle_update_activity', {
    cmid,
    options: more,
  });
  assert.equal(updated.note, undefined);
  assert.equal(await optionOf(cmid, 'option[6]'), 'Never');
});

test('what only the settings form can judge is refused in plain words', async () => {
  const refused = (modname: string, more: object) =>
    refusal('teacher1', 'moodle_create_activity', {
      course_id: courseId,
      section: 1,
      modname,
      name: 'x',
      ...more,
    });
  assert.match(await refused('assign', { options: { duedate: '2060-01-01T00:00:00Z' } }), /2050/);
  assert.match(await refused('qbank', {}), /only be created in section 0/);
  const restrictions = { page: 'x', availabilityconditionsjson: 'nonsense' };
  assert.match(await refused('page', { options: restrictions }), /access restrictions/);
});
