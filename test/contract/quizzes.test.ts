import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toolset } from '../../src/tools/toolsets/quizzes.ts';
import type { Activity } from './assessment-course.ts';
import { createActivity, createCourse } from './assessment-course.ts';
import { personasOf } from './personas.ts';
import { manifest } from './manifest.ts';
import { deleteCourse, moodle } from './site.ts';

const { refusal, use } = personasOf(toolset);

const { student1: ALICE = 0, student2: BOB = 0 } = manifest.users;

const QUESTIONS = `::Sum::Two plus <b>two</b>?{=4 ~5#No, sorry}

::Capital::Capital of France?{=Paris}

::Why::Explain it.{}`;

interface Attempt {
  attempt_id: number;
  state: string;
  grade?: string;
  ungraded?: boolean;
}

interface AttemptList {
  items: { user_id: number; name: string; attempts: Attempt[] }[];
  total?: number;
  note?: string;
}

interface Review extends Attempt {
  quiz: string;
  cmid: number;
  user_id: number;
  items: { number: string; type: string; status?: string; mark?: string; content: string }[];
  total: number;
  next_cursor?: string;
}

describe('quizzes', () => {
  let course = 0;
  let quiz: Activity;
  let easy: Activity;

  before(async () => {
    course = await createCourse('quizzes');
    quiz = await createActivity(course, 'quiz', 'Mixed & open', { timelimit: 1800, attempts: 2 });
    easy = await createActivity(course, 'quiz', 'Easy');
    await addQuestions(quiz, QUESTIONS);
    await addQuestions(easy, '::T::Is it?{T}\n\n::U::Is it not?{F}\n\n::V::Really?{T}');
    await attempt('student1', easy, ['1', '0', '0'], true);
    await attempt('student2', easy, [], false);
  });
  after(async () => {
    if (course) await deleteCourse(course);
  });

  it('lists quizzes with their limits', async () => {
    const { items } = await use<{ items: object[] }>('student1', 'moodle_list_quizzes', {
      course_id: course,
    });
    assert.deepEqual(items[0], {
      cmid: quiz.cmid,
      name: 'Mixed & open',
      course_id: course,
      course: 'Contract test of quizzes',
      time_limit_minutes: 30,
      attempts_allowed: 2,
      max_grade: 10,
      has_questions: true,
    });
    await refusal('student3', 'moodle_list_quizzes', { course_id: course });
  });

  it('shows a teacher every student with an attempt, with grades on the scale of the quiz', async () => {
    const list = await use<AttemptList>('teacher1', 'moodle_list_quiz_attempts', {
      cmid: easy.cmid,
    });
    assert.equal(list.total, 2);
    const [alice, bob] = list.items;
    assert.deepEqual([alice?.user_id, alice?.name], [ALICE, 'Student Example 1']);
    assert.equal(alice?.attempts[0]?.grade, '6.67 / 10');
    assert.equal(bob?.user_id, BOB);
    assert.deepEqual([bob?.attempts[0]?.state, bob?.attempts[0]?.grade], ['inprogress', undefined]);
    assert.doesNotMatch(JSON.stringify(list), /@/);
  });

  it('shows students their own attempts only', async () => {
    const own = await use<AttemptList>('student1', 'moodle_list_quiz_attempts', {
      cmid: easy.cmid,
    });
    assert.deepEqual(
      own.items.map(({ user_id }) => user_id),
      [ALICE],
    );
    const other = { cmid: easy.cmid, user_id: BOB };
    assert.match(await refusal('student1', 'moodle_list_quiz_attempts', other), /permission/i);
    const none = await use<AttemptList>('student2', 'moodle_list_quiz_attempts', {
      cmid: quiz.cmid,
    });
    assert.match(none.note ?? '', /No attempts yet/);
  });

  it('reviews the answers and says what still needs grading', async () => {
    const id = await attempt('student1', quiz, ['1', 'Paris', '<p>Because.</p>'], true);
    const { items } = await use<AttemptList>('teacher1', 'moodle_list_quiz_attempts', {
      cmid: quiz.cmid,
      user_id: ALICE,
    });
    assert.equal(items[0]?.attempts[0]?.ungraded, true);

    const review = await use<Review>('teacher1', 'moodle_get_quiz_attempt', { attempt_id: id });
    assert.deepEqual(
      [review.quiz, review.cmid, review.user_id, review.ungraded, review.total],
      ['Mixed & open', quiz.cmid, ALICE, true, 3],
    );
    const [sum, capital, why] = review.items;
    assert.match(sum?.content ?? '', /^Two plus \*\*two\*\*\?/);
    assert.equal(sum?.content.match(/\[x\]/g)?.length, 1);
    assert.equal(sum?.content.match(/\[ \]/g)?.length, 1);
    assert.match(sum?.content ?? '', /The correct answer is: 4/);
    assert.match(capital?.content ?? '', /\[answer: Paris\]/);
    assert.deepEqual([capital?.status, capital?.mark], ['Correct', '1.00 / 1']);
    assert.match(why?.content ?? '', /Because\./);
    assert.doesNotMatch(
      JSON.stringify(review),
      /<div|require\(|sesskey|Flag question|Make comment/,
    );

    const rest = await use<Review>('student1', 'moodle_get_quiz_attempt', {
      attempt_id: id,
      cursor: '2',
    });
    assert.deepEqual(
      rest.items.map(({ number }) => number),
      ['3'],
    );
    assert.match(await refusal('student2', 'moodle_get_quiz_attempt', { attempt_id: id }), /./);
  });

  it('explains that an open attempt cannot be reviewed by its student', async () => {
    const { items } = await use<AttemptList>('student2', 'moodle_list_quiz_attempts', {
      cmid: easy.cmid,
    });
    const answer = await refusal('student2', 'moodle_get_quiz_attempt', {
      attempt_id: items[0]?.attempts[0]?.attempt_id,
    });
    assert.match(answer, /not finished yet/);
  });
});

async function addQuestions({ cmid }: Activity, content: string): Promise<void> {
  const { questions } = await moodle<{ questions: { id: number }[] }>(
    'teacher1',
    'local_mcpbridge_import_questions',
    { cmid, format: 'gift', content },
  );
  const questionids = questions.map(({ id }) => id);
  await moodle('teacher1', 'local_mcpbridge_add_quiz_questions', { cmid, questionids });
}

/** Takes a quiz as a student, giving the answers in the order of the questions. */
async function attempt(
  persona: 'student1' | 'student2',
  { instance }: Activity,
  answers: string[],
  finish: boolean,
): Promise<number> {
  const { attempt: started } = await moodle<{ attempt: { id: number } }>(
    persona,
    'mod_quiz_start_attempt',
    { quizid: instance },
  );
  if (!finish) return started.id;
  const { questions } = await moodle<{ questions: { html: string }[] }>(
    persona,
    'mod_quiz_get_attempt_summary',
    { attemptid: started.id },
  );
  const data = questions.flatMap(({ html }, index) => {
    const [, prefix = ''] = /name="(q\d+:\d+_):sequencecheck"/.exec(html) ?? [];
    const [, check = ''] = /:sequencecheck" value="(\d+)"/.exec(html) ?? [];
    return [
      { name: `${prefix}:sequencecheck`, value: check },
      { name: `${prefix}answer`, value: answers[index] ?? '' },
      ...(html.includes('answerformat') ? [{ name: `${prefix}answerformat`, value: '1' }] : []),
    ];
  });
  await moodle(persona, 'mod_quiz_process_attempt', {
    attemptid: started.id,
    data,
    finishattempt: true,
  });
  return started.id;
}
