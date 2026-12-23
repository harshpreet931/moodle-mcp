import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MoodleError } from '../../../src/moodle/types.ts';
import { toolset } from '../../../src/tools/toolsets/quizzes.ts';
import { questionToMarkdown } from '../../../src/tools/toolsets/quizzes-question.ts';
import type { Responses } from '../../support/fakes.ts';
import { fakeContext } from '../../support/fakes.ts';

const QUIZ = { id: 3, coursemodule: 30, course: 2, name: 'Q &amp; A', grade: 10, sumgrades: 3 };
const ATTEMPT = {
  id: 90,
  quiz: 3,
  userid: 6,
  attempt: 1,
  state: 'finished',
  timestart: 1,
  timefinish: 2,
  sumgrades: 2,
};

const RESPONSES = {
  core_course_get_course_module: {
    cm: { id: 30, course: 2, instance: 3, modname: 'quiz', name: 'Q' },
  },
  core_course_get_course_module_by_instance: { cm: { id: 30, course: 2 } },
  core_course_get_courses_by_field: { courses: [{ id: 2, fullname: 'Course' }] },
  mod_quiz_get_quizzes_by_courses: { quizzes: [QUIZ], warnings: [] },
  mod_quiz_get_quiz_access_information: { canviewreports: true },
  mod_quiz_get_users_in_report: { users: [{ id: 6, fullname: 'Six', email: 'x@example.com' }] },
  mod_quiz_get_user_quiz_attempts: { attempts: [ATTEMPT] },
};

const site = (responses: Responses = {}) => fakeContext({ ...RESPONSES, ...responses });

/** The result as the agent receives it. */
async function run(name: string, input: object, ctx = site()): Promise<Record<string, unknown>> {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && 'run' in tool);
  return JSON.parse(JSON.stringify(await tool.run(tool.input.parse(input), ctx)));
}

describe('moodle_list_quizzes', () => {
  it('leaves out limits that are not set', async () => {
    const quiz = { ...QUIZ, timeopen: 0, timelimit: 0, attempts: 0 };
    const ctx = site({ mod_quiz_get_quizzes_by_courses: { quizzes: [quiz], warnings: [] } });
    assert.deepEqual(await run('moodle_list_quizzes', {}, ctx), {
      items: [{ cmid: 30, name: 'Q & A', course_id: 2, course: 'Course', max_grade: 10 }],
      total: 1,
    });
  });

  it('tells an empty course from one that cannot be opened', async () => {
    const ctx = (warnings: object[]) =>
      site({ mod_quiz_get_quizzes_by_courses: { quizzes: [], warnings } });
    const input = { course_id: 2 };
    assert.match(String((await run('moodle_list_quizzes', input, ctx([]))).note), /no quizzes/);
    await assert.rejects(run('moodle_list_quizzes', input, ctx([{}])), /no course 2/);
  });
});

describe('moodle_list_quiz_attempts', () => {
  const list = (input: object, ctx?: ReturnType<typeof site>) =>
    run('moodle_list_quiz_attempts', { cmid: 30, ...input }, ctx);

  it('converts marks into the grade of the quiz', async () => {
    const { items } = await list({});
    assert.deepEqual(items, [
      {
        user_id: 6,
        name: 'Six',
        attempts: [
          {
            attempt_id: 90,
            attempt: 1,
            state: 'finished',
            started: '1970-01-01T00:00:01.000Z',
            finished: '1970-01-01T00:00:02.000Z',
            grade: '6.67 / 10',
          },
        ],
      },
    ]);
  });

  it('tells only teachers that an attempt is ungraded', async () => {
    const attempts = { attempts: [{ ...ATTEMPT, sumgrades: null }] };
    const read = async (canviewreports: boolean) =>
      JSON.stringify(
        await list(
          {},
          site({
            mod_quiz_get_user_quiz_attempts: attempts,
            mod_quiz_get_quiz_access_information: { canviewreports },
          }),
        ),
      );
    assert.match(await read(true), /"ungraded":true/);
    assert.doesNotMatch(await read(false), /ungraded/);
  });

  it('asks Moodle for one page of students at a time', async () => {
    const users = Array.from({ length: 30 }, (_, id) => ({ id: id + 1, fullname: `S${id}` }));
    const ctx = site({ mod_quiz_get_users_in_report: { users } });
    const first = await list({}, ctx);
    assert.equal((first.items as object[]).length, 25);
    assert.equal(first.total, 30);
    const rest = await list({ cursor: first.next_cursor }, ctx);
    assert.equal((rest.items as object[]).length, 5);
    assert.equal(rest.next_cursor, undefined);
  });

  it('works on versions of Moodle without the newer functions', async () => {
    const {
      mod_quiz_get_user_quiz_attempts: attempts,
      mod_quiz_get_users_in_report: _,
      ...older
    } = RESPONSES;
    const ctx = fakeContext({ ...older, mod_quiz_get_user_attempts: attempts });
    const { items } = await list({ user_id: 6 }, ctx);
    assert.equal((items as { attempts: object[] }[])[0]?.attempts.length, 1);
    await assert.rejects(list({}, ctx), /cannot list who has attempts/);
  });

  it('says when nobody has an attempt', async () => {
    const { note } = await list({}, site({ mod_quiz_get_users_in_report: { users: [] } }));
    assert.match(String(note), /No student/);
  });
});

describe('moodle_get_quiz_attempt', () => {
  it('explains an attempt that is still open', async () => {
    const ctx = site({
      mod_quiz_get_attempt_review: () => {
        throw new MoodleError('moodle', 'Closed', { code: 'attemptclosed' });
      },
    });
    await assert.rejects(run('moodle_get_quiz_attempt', { attempt_id: 90 }, ctx), /not finished/);
  });

  it('shows questions with marks and files', async () => {
    const file = { filename: 'a.txt', fileurl: 'https://x/a.txt' };
    const question = { type: 'essay', questionnumber: '1', html: '<p>Why?</p>' };
    const ctx = site({
      mod_quiz_get_attempt_review: {
        attempt: ATTEMPT,
        additionaldata: [{ id: 'feedback', content: '<p>Well done</p>' }],
        questions: [
          { ...question, mark: '1.00', maxmark: 2, responsefileareas: [{ files: [file] }] },
          question,
        ],
      },
    });
    const review = await run('moodle_get_quiz_attempt', { attempt_id: 90 }, ctx);
    assert.equal(review.overall_feedback, 'Well done');
    assert.deepEqual(review.items, [
      {
        number: '1',
        type: 'essay',
        mark: '1.00 / 2',
        content: 'Why?',
        files: [{ name: 'a.txt', url: 'https://x/a.txt' }],
      },
      { number: '1', type: 'essay', content: 'Why?' },
    ]);
  });
});

describe('questionToMarkdown', () => {
  it('keeps the answers that are only in form fields', () => {
    const html = `
      <input type="hidden" value="secret"><input type="radio" checked="checked"> Yes
      <input type="checkbox"> No <input type="text" value="Paris"> <input type="text" value="">
      <select><option>Cat</option><option selected="selected">Dog</option></select>`;
    assert.equal(
      questionToMarkdown(html),
      '[x] Yes [ ] No [answer: Paris] [answer: none] [answer: Dog]',
    );
  });

  it('drops what belongs to the page', () => {
    const html = `<div class="info">Question 1</div><h4 class="accesshide">Question text</h4>
      <script>run()</script><p>Why?</p><div class="history">Step 1</div>
      <div class="commentlink"><a href="x">Make comment</a></div>`;
    assert.equal(questionToMarkdown(html), 'Why?');
  });
});
