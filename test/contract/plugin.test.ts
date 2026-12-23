import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { manifest } from './manifest.ts';
import { deleteCourse } from './site.ts';

interface Failure {
  exception: string;
  errorcode: string;
  message: string;
}

interface Setting {
  name: string;
  kind: string;
  value?: string | string[];
  locked?: boolean;
}

interface Settings {
  name: string;
  intro: string;
  visible: boolean;
  options: Setting[];
}

const root = new URL('../../', import.meta.url);
const run = promisify(execFile);

function* formFields(value: unknown, name: string): Generator<[string, string]> {
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) yield* formFields(child, `${name}[${key}]`);
  } else {
    yield [name, String(value)];
  }
}

async function request(user: string, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const body = new URLSearchParams({
    wstoken: manifest.tokens[user] ?? '',
    wsfunction: fn,
    moodlewsrestformat: 'json',
  });
  for (const [key, value] of Object.entries(args)) {
    for (const [name, text] of formFields(value, key)) body.append(name, text);
  }
  const response = await fetch(`${manifest.url}/webservice/rest/server.php`, {
    method: 'POST',
    body,
  });
  return response.json();
}

const isFailure = (result: unknown): result is Failure =>
  typeof result === 'object' && result !== null && 'exception' in result;

async function call<T>(user: string, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await request(user, fn, args);
  if (isFailure(result)) throw new Error(`${fn}: ${result.errorcode}: ${result.message}`);
  return result as T;
}

async function refusal(user: string, fn: string, args: Record<string, unknown>): Promise<Failure> {
  const result = await request(user, fn, args);
  assert.ok(isFailure(result), `${fn} as ${user} was not refused: ${JSON.stringify(result)}`);
  return result;
}

const options = (values: Record<string, string | number>): { name: string; value: string }[] =>
  Object.entries(values).map(([name, value]) => ({ name, value: String(value) }));

/** Rows of a table as they are stored, which no web service shows in full. */
async function rows(table: string, where: string): Promise<Record<string, unknown>[]> {
  const sql = `select coalesce(json_agg(t order by t.id), '[]') from mdl_${table} t where ${where}`;
  const compose = new URL('docker/compose.yml', root).pathname;
  const psql = ['exec', '-T', 'db', 'psql', '-U', 'moodle', '-tAc', sql];
  const { stdout } = await run('docker', ['compose', '-f', compose, ...psql]);
  return JSON.parse(stdout) as Record<string, unknown>[];
}

async function storedState(modname: string, activity: Activity): Promise<unknown> {
  const { cmid, instance } = activity;
  const tables: [string, string][] = [
    [modname, `id = ${instance}`],
    ['course_modules', `id = ${cmid}`],
    ['grade_items', `itemmodule = '${modname}' and iteminstance = ${instance}`],
    ['tag_instance', `itemtype = 'course_modules' and itemid = ${cmid}`],
  ];
  if (modname === 'assign') tables.push(['assign_plugin_config', `assignment = ${instance}`]);
  if (modname === 'quiz') {
    tables.push(['quiz_slots', `quizid = ${instance}`]);
    tables.push(['quiz_sections', `quizid = ${instance}`]);
  }
  const state: Record<string, unknown> = {};
  for (const [table, where] of tables) {
    state[table] = (await rows(table, where)).map((row) => ({ ...row, timemodified: undefined }));
  }
  return state;
}

/** The same state with one column of the module's own table replaced. */
function withColumn(state: unknown, table: string, column: string, value: unknown): unknown {
  const tables = state as Record<string, Record<string, unknown>[]>;
  return { ...tables, [table]: tables[table]?.map((row) => ({ ...row, [column]: value })) };
}

interface Activity {
  cmid: number;
  instance: number;
  url: string;
}

const DUE = 1_900_000_123;
const LATER = 1_900_086_461;

const availability = JSON.stringify({
  op: '&',
  c: [{ type: 'date', d: '>=', t: 1_700_000_000 }],
  showc: [true],
});
// Odd seconds on purpose: Moodle's form shows only minutes and would drop them.
const common = {
  availabilityconditionsjson: availability,
  completion: 2,
  completionview: 1,
  completionexpected: DUE + 7,
  groupmode: 1,
  tags: 'alpha,beta',
};
const rich: Record<string, Record<string, string | number>> = {
  assign: {
    ...common,
    duedate: DUE,
    cutoffdate: LATER + 13,
    gradingduedate: LATER + 17,
    activityeditor: '<p>Do it</p>',
    grade: 40,
    gradepass: 20,
    maxattempts: 3,
    assignsubmission_onlinetext_enabled: 1,
    assignsubmission_onlinetext_wordlimit_enabled: 1,
    assignsubmission_onlinetext_wordlimit: 250,
    assignsubmission_file_enabled: 1,
    assignsubmission_file_maxfiles: 2,
    assignsubmission_file_filetypes: '.pdf',
    assignfeedback_comments_enabled: 1,
  },
  quiz: {
    ...common,
    timeopen: DUE - 1000,
    timeclose: DUE,
    timelimit: 3661,
    quizpassword: 'open sesame',
    attempts: 2,
    questionsperpage: 3,
    shuffleanswers: 0,
    'feedbacktext[0]': '<p>Good</p>',
    'feedbackboundaries[0]': '50%',
    'feedbacktext[1]': '<p>Again</p>',
  },
  forum: {
    ...common,
    type: 'qanda',
    duedate: DUE,
    cutoffdate: LATER + 13,
    assessed: 1,
    scale: 10,
    blockperiod: 86_400,
    blockafter: 5,
    warnafter: 3,
  },
};

describe('local_mcpbridge', () => {
  let courseid = 0;

  const create = (modname: string, more: Record<string, unknown> = {}): Promise<Activity> =>
    call('teacher1', 'local_mcpbridge_create_activity', {
      courseid,
      sectionnum: 1,
      modname,
      name: `PLUGINTEST ${modname}`,
      ...more,
    });

  const settings = async (cmid: number): Promise<Settings> => {
    const { json } = await call<{ json: string }>(
      'teacher1',
      'local_mcpbridge_get_activity_settings',
      { cmid },
    );
    return JSON.parse(json) as Settings;
  };

  const option = (all: Settings, name: string): Setting['value'] =>
    all.options.find((setting) => setting.name === name)?.value;

  const importGift = async (cmid: number, content: string): Promise<number[]> => {
    const { questions } = await call<{ questions: { id: number }[] }>(
      'teacher1',
      'local_mcpbridge_import_questions',
      { cmid, format: 'gift', content },
    );
    return questions.map((question) => question.id);
  };

  before(async () => {
    const [course] = await call<{ id: number }[]>('admin', 'core_course_create_courses', {
      courses: [
        {
          fullname: 'PLUGINTEST course',
          shortname: `PLUGINTEST-${Date.now()}`,
          categoryid: 1,
          enablecompletion: 1,
          numsections: 2,
        },
      ],
    });
    assert.ok(course);
    courseid = course.id;
    const roles = await call<{ id: number; shortname: string }[]>(
      'admin',
      'local_mcpbridge_list_roles',
      { courseid },
    );
    const role = (shortname: string) => roles.find((each) => each.shortname === shortname)?.id;
    await call('admin', 'enrol_manual_enrol_users', {
      enrolments: [
        { courseid, userid: manifest.users.teacher1, roleid: role('editingteacher') },
        { courseid, userid: manifest.users.tutor1, roleid: role('teacher') },
        { courseid, userid: manifest.users.student1, roleid: role('student') },
      ],
    });
  });

  after(async () => {
    if (courseid) await deleteCourse(courseid);
  });

  describe('describe_functions', () => {
    it('describes functions exactly as the site export does', async () => {
      const raw = JSON.parse(await readFile(new URL('catalog/raw.json', root), 'utf8')) as {
        functions: { name: string }[];
      };
      const names = [
        'core_webservice_get_site_info',
        'mod_assign_save_grade',
        'local_mcpbridge_create_activity',
      ];
      const { json } = await call<{ json: string }>(
        'student1',
        'local_mcpbridge_describe_functions',
        { names: [...names, 'no_such_function'] },
      );
      const exported = raw.functions.filter((fn) => names.includes(fn.name));
      assert.equal(exported.length, names.length);
      assert.deepEqual(JSON.parse(json), exported);
    });
  });

  describe('create_activity', () => {
    const minimal: Record<string, Record<string, string>> = {
      assign: {},
      book: {},
      choice: { 'option[0]': 'Yes', 'option[1]': 'No' },
      data: {},
      feedback: {},
      folder: {},
      forum: {},
      glossary: {},
      label: {},
      lesson: {},
      page: { page: '<p>Text</p>' },
      quiz: {},
      url: { externalurl: 'https://example.org/' },
      wiki: { firstpagetitle: 'Home' },
      workshop: {},
    };
    for (const [modname, values] of Object.entries(minimal)) {
      it(`creates a ${modname}`, async () => {
        const activity = await create(modname, { intro: '<p>Hi</p>', options: options(values) });
        const { cm } = await call<{ cm: Record<string, unknown> }>(
          'teacher1',
          'core_course_get_course_module',
          { cmid: activity.cmid },
        );
        assert.equal(cm.modname, modname);
        assert.equal(cm.instance, activity.instance);
        assert.equal(cm.sectionnum, 1);
        assert.equal(cm.visible, 1);
        const saved = await settings(activity.cmid);
        assert.equal(saved.name, `PLUGINTEST ${modname}`);
        assert.equal(saved.intro, '<p>Hi</p>');
      });
    }

    it('sets no dates that were not asked for', async () => {
      const { instance } = await create('assign');
      const [assign] = await rows('assign', `id = ${instance}`);
      assert.deepEqual(
        [assign?.duedate, assign?.gradingduedate, assign?.allowsubmissionsfromdate],
        [0, 0, 0],
      );
    });

    it('can hide the new activity', async () => {
      const { cmid } = await create('page', { visible: 0, options: options({ page: 'x' }) });
      assert.equal((await settings(cmid)).visible, false);
    });

    it('takes as many choices as the caller asks for', async () => {
      const values = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`option[${n - 1}]`, n]));
      const { instance } = await create('choice', {
        options: options({ option_repeats: 7, ...values }),
      });
      assert.equal((await rows('choice_options', `choiceid = ${instance}`)).length, 7);
    });

    it('refuses a date that the form cannot show', async () => {
      const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
        courseid,
        sectionnum: 1,
        modname: 'assign',
        name: 'x',
        options: options({ duedate: Date.UTC(2060, 0, 1) / 1000 }),
      });
      assert.equal(failure.errorcode, 'invalidoptionvalue');
      assert.match(failure.message, /"duedate".*to 2050/);
    });

    it('refuses access restrictions that Moodle cannot read', async () => {
      const send = (json: string) =>
        refusal('teacher1', 'local_mcpbridge_create_activity', {
          courseid,
          sectionnum: 1,
          modname: 'page',
          name: 'x',
          options: options({ page: 'x', availabilityconditionsjson: json }),
        });
      for (const json of ['nonsense', '{"op":"?","c":[]}', '[]']) {
        const failure = await send(json);
        assert.equal(failure.errorcode, 'invalidrestrictions', json);
      }
    });

    it('keeps activities without a place on the course page in section 0', async () => {
      const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
        courseid,
        sectionnum: 1,
        modname: 'qbank',
        name: 'x',
      });
      assert.equal(failure.errorcode, 'onlysectionzero');
    });

    it('stores text unchanged', async () => {
      const text = '\n<p>a &amp; b &lt;c&gt; \u00e9\u{1f600}</p>\r\n<pre>\n  x</pre>';
      const { cmid, instance } = await create('page', { options: options({ page: text }) });
      await call('teacher1', 'local_mcpbridge_update_activity', { cmid, name: 'Renamed' });
      const [page] = await rows('page', `id = ${instance}`);
      assert.equal(page?.content, text);
      assert.equal(page?.name, 'Renamed');
    });

    it('refuses an unknown option and lists the known ones', async () => {
      const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
        courseid,
        sectionnum: 1,
        modname: 'assign',
        name: 'x',
        options: options({ due_date: DUE }),
      });
      assert.equal(failure.errorcode, 'unknownoption');
      assert.match(failure.message, /"due_date".*\bduedate\b/);
    });

    const invalid: [string, Record<string, string>, RegExp][] = [
      ['a date that is not a number', { duedate: 'tomorrow' }, /duedate.*Unix time/],
      ['a choice that does not exist', { maxattempts: '1000' }, /maxattempts.*one of/],
      ['text for a number', { gradepass: 'high' }, /gradepass/],
      ['an internal form field', { modulename: 'quiz' }, /Unknown option/],
      [
        'what the form itself refuses',
        { allowsubmissionsfromdate: `${LATER}`, duedate: `${DUE}` },
        /duedate/,
      ],
    ];
    for (const [what, values, message] of invalid) {
      it(`refuses ${what} and creates nothing`, async () => {
        const count = async () => (await rows('course_modules', `course = ${courseid}`)).length;
        const existing = await count();
        const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
          courseid,
          sectionnum: 1,
          modname: 'assign',
          name: 'x',
          options: options(values),
        });
        assert.match(failure.message, message);
        assert.equal(await count(), existing);
      });
    }

    it('names the kinds of activity when given an unknown one', async () => {
      const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
        courseid,
        sectionnum: 1,
        modname: 'assignment',
        name: 'x',
      });
      assert.match(failure.message, /"assignment"\. Expected one of: assign, .*\bquiz\b/);
    });

    it('refuses a section that does not exist instead of adding it', async () => {
      const failure = await refusal('teacher1', 'local_mcpbridge_create_activity', {
        courseid,
        sectionnum: 40,
        modname: 'label',
        name: 'x',
      });
      assert.equal(failure.errorcode, 'unknownsection');
    });
  });

  describe('update_activity', () => {
    const dates: Record<string, string> = {
      assign: 'duedate',
      quiz: 'timeclose',
      forum: 'duedate',
    };

    for (const [modname, date] of Object.entries(dates)) {
      it(`changes only ${date} of a ${modname}`, async () => {
        const activity = await create(modname, {
          intro: '<p>Read <b>this</b></p>',
          options: options(rich[modname] ?? {}),
        });
        const { cmid } = activity;
        if (modname === 'quiz') {
          const questionids = await importGift(cmid, '::Kept::Is it kept?{T}');
          await call('teacher1', 'local_mcpbridge_add_quiz_questions', { cmid, questionids });
        }
        const before = await storedState(modname, activity);
        const feedback = () => rows('quiz_feedback', `quizid = ${activity.instance}`);
        const texts = (list: Record<string, unknown>[]) =>
          list.map((row) => [row.feedbacktext, row.mingrade, row.maxgrade]);
        const feedbackBefore = texts(await feedback());

        await call('teacher1', 'local_mcpbridge_update_activity', {
          cmid,
          options: options({ [date]: LATER }),
        });

        assert.deepEqual(
          await storedState(modname, activity),
          withColumn(before, modname, date, LATER),
        );
        if (modname === 'quiz') {
          assert.equal(feedbackBefore.length, 2);
          assert.deepEqual(texts(await feedback()), feedbackBefore);
        }
      });
    }

    it('keeps grades and refuses a new maximum until told what to do with them', async () => {
      const { cmid, instance } = await create('assign', {
        options: options({ grade: 40, assignsubmission_onlinetext_enabled: 1 }),
      });
      const userid = manifest.users.student1;
      await call('teacher1', 'mod_assign_save_grade', {
        assignmentid: instance,
        userid,
        grade: 30,
        attemptnumber: -1,
        addattempt: 0,
        workflowstate: '',
        applytoall: 0,
      });
      const grade = async () => {
        const [row] = await rows('assign_grades', `assignment = ${instance}`);
        return Number(row?.grade);
      };
      const update = (values: Record<string, string | number>) =>
        request('teacher1', 'local_mcpbridge_update_activity', { cmid, options: options(values) });

      assert.deepEqual(await update({ duedate: LATER }), { cmid });
      assert.equal(await grade(), 30);

      const locked = await update({ blindmarking: 1 });
      assert.ok(isFailure(locked));
      assert.equal(locked.errorcode, 'lockedoption');

      const failure = await update({ grade: 80 });
      assert.ok(isFailure(failure), JSON.stringify(failure));
      assert.equal(await grade(), 30);

      assert.deepEqual(await update({ grade: 80, 'grade[modgrade_rescalegrades]': 'yes' }), {
        cmid,
      });
      assert.equal(await grade(), 60);
    });

    it('changes name, description and visibility when given, and can clear a date', async () => {
      const { cmid } = await create('assign', {
        intro: 'Old',
        options: options({ duedate: DUE }),
      });
      await call('teacher1', 'local_mcpbridge_update_activity', {
        cmid,
        name: 'New name',
        intro: '',
        visible: 0,
        options: options({ duedate: 0 }),
      });
      const saved = await settings(cmid);
      assert.deepEqual([saved.name, saved.intro, saved.visible], ['New name', '', false]);
      assert.equal(option(saved, 'duedate'), '0');
    });
  });

  describe('get_activity_settings', () => {
    for (const [modname, values] of Object.entries(rich)) {
      it(`returns values that update_activity takes back without effect on a ${modname}`, async () => {
        const activity = await create(modname, { options: options(values) });
        const { cmid } = activity;
        const saved = await settings(cmid);
        const before = await storedState(modname, activity);
        const echoed = saved.options.flatMap(({ name, value, locked }) =>
          typeof value === 'string' && !locked ? [{ name, value }] : [],
        );
        assert.ok(echoed.length > 20);
        await call('teacher1', 'local_mcpbridge_update_activity', { cmid, options: echoed });
        assert.deepEqual(await storedState(modname, activity), before);
      });
    }

    it('does not reveal passwords', async () => {
      const { cmid } = await create('quiz', { options: options({ quizpassword: 'open sesame' }) });
      const saved = await settings(cmid);
      const password = saved.options.find((setting) => setting.name === 'quizpassword');
      assert.equal(password?.kind, 'secret');
      assert.doesNotMatch(JSON.stringify(saved), /open sesame/);
    });
  });

  describe('questions', () => {
    it('imports GIFT into a named category and reuses it', async () => {
      const { cmid } = await create('qbank', { sectionnum: 0 });
      const send = (content: string) =>
        call<{ categoryid: number; questions: { name: string; qtype: string }[] }>(
          'teacher1',
          'local_mcpbridge_import_questions',
          { cmid, format: 'gift', content, categoryname: 'Week 1' },
        );
      const first = await send('::Sky::The sky is blue.{T}\n\n::Sum::2 + 2?{=4 ~5}');
      assert.deepEqual(
        first.questions.map(({ name, qtype }) => [name, qtype]),
        [
          ['Sky', 'truefalse'],
          ['Sum', 'multichoice'],
        ],
      );
      const second = await send('::Sea::The sea is dry.{F}');
      assert.equal(second.categoryid, first.categoryid);
    });

    it('imports Moodle XML and adds the questions to a quiz with a given mark', async () => {
      const { cmid, instance } = await create('quiz');
      const xml = `<?xml version="1.0" encoding="UTF-8"?><quiz><question type="shortanswer">
        <name><text>Capital</text></name>
        <questiontext format="html"><text>Capital of France?</text></questiontext>
        <defaultgrade>1</defaultgrade><usecase>0</usecase>
        <answer fraction="100"><text>Paris</text></answer></question></quiz>`;
      const { questions } = await call<{ questions: { id: number; name: string }[] }>(
        'teacher1',
        'local_mcpbridge_import_questions',
        { cmid, format: 'xml', content: xml },
      );
      assert.deepEqual(
        questions.map((question) => question.name),
        ['Capital'],
      );
      const questionids = questions.map((question) => question.id);
      const add = () =>
        call('teacher1', 'local_mcpbridge_add_quiz_questions', { cmid, questionids, maxmark: 2.5 });
      assert.deepEqual(await add(), { added: questionids, alreadypresent: [] });
      assert.deepEqual(await add(), { added: [], alreadypresent: questionids });
      const [quiz] = await rows('quiz', `id = ${instance}`);
      assert.equal(Number(quiz?.sumgrades), 2.5);
    });

    it('imports nothing when one question is broken', async () => {
      const { cmid } = await create('quiz');
      const count = async () =>
        (await rows('question', `name in ('PLUGINTEST good', 'PLUGINTEST bad')`)).length;
      const failure = await refusal('teacher1', 'local_mcpbridge_import_questions', {
        cmid,
        format: 'gift',
        content: '::PLUGINTEST good::Yes?{T}\n\n::PLUGINTEST bad::No?{~%12.345%a =b}',
      });
      assert.equal(failure.errorcode, 'importfailed');
      assert.doesNotMatch(failure.message, /Stop on error|Dismiss this/);
      assert.equal(await count(), 0);
    });

    it('refuses oversized content and other formats', async () => {
      const { cmid } = await create('quiz');
      const send = (format: string, content: string) =>
        refusal('teacher1', 'local_mcpbridge_import_questions', { cmid, format, content });
      assert.equal((await send('gift', 'x'.repeat(1_048_577))).errorcode, 'contenttoolarge');
      assert.equal((await send('aiken', 'x')).errorcode, 'formatnotfound');
    });

    it('names questions that do not exist and adds none', async () => {
      const { cmid, instance } = await create('quiz');
      const [first] = await importGift(cmid, '::One::One?{T}');
      const failure = await refusal('teacher1', 'local_mcpbridge_add_quiz_questions', {
        cmid,
        questionids: [first, 99_999_999],
      });
      assert.equal(failure.errorcode, 'unknownquestions');
      assert.match(failure.message, /99999999/);
      assert.equal((await rows('quiz_slots', `quizid = ${instance}`)).length, 0);
    });

    it('refuses to change a quiz that has been attempted', async () => {
      const { cmid, instance } = await create('quiz');
      const [first, second] = await importGift(cmid, '::One::One?{T}\n\n::Two::Two?{T}');
      await call('teacher1', 'local_mcpbridge_add_quiz_questions', { cmid, questionids: [first] });
      await call('student1', 'mod_quiz_start_attempt', { quizid: instance });
      const failure = await refusal('teacher1', 'local_mcpbridge_add_quiz_questions', {
        cmid,
        questionids: [second],
      });
      assert.equal(failure.errorcode, 'cannoteditafterattempts');
      assert.equal((await rows('quiz_slots', `quizid = ${instance}`)).length, 1);
    });
  });

  describe('lists', () => {
    it('tells a teacher which roles they may assign', async () => {
      const roles = await call<{ shortname: string; assignable: boolean }[]>(
        'teacher1',
        'local_mcpbridge_list_roles',
        { courseid },
      );
      const assignable = Object.fromEntries(roles.map((role) => [role.shortname, role.assignable]));
      assert.equal(assignable.student, true);
      assert.equal(assignable.manager, false);
    });

    it('includes manual enrolment', async () => {
      const methods = await call<{ type: string; enabled: boolean }[]>(
        'teacher1',
        'local_mcpbridge_list_enrolment_methods',
        { courseid },
      );
      assert.equal(methods.find((method) => method.type === 'manual')?.enabled, true);
    });
  });

  describe('permissions', () => {
    for (const user of ['student1', 'tutor1']) {
      it(`refuses ${user} every change and every look behind the scenes`, async () => {
        const { cmid } = await create('quiz');
        const questionids = await importGift(cmid, '::Q::Q?{T}');
        const calls: [string, Record<string, unknown>][] = [
          ['create_activity', { courseid, sectionnum: 1, modname: 'label', name: 'x' }],
          ['update_activity', { cmid, name: 'x' }],
          ['get_activity_settings', { cmid }],
          ['import_questions', { cmid, format: 'gift', content: '::X::X?{T}' }],
          ['add_quiz_questions', { cmid, questionids }],
          ['list_roles', { courseid }],
          ...(user === 'student1'
            ? ([['list_enrolment_methods', { courseid }]] as [string, Record<string, unknown>][])
            : []),
        ];
        for (const [name, args] of calls) {
          const failure = await refusal(user, `local_mcpbridge_${name}`, args);
          assert.equal(failure.errorcode, 'nopermissions', `${name}: ${failure.message}`);
        }
      });
    }
  });
});
