import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toolset } from '../../src/tools/toolsets/assignments.ts';
import type { Activity } from './assessment-course.ts';
import { createActivity, createCourse, uploadFile } from './assessment-course.ts';
import { personasOf } from './personas.ts';
import { manifest } from './manifest.ts';
import { deleteCourse, moodle } from './site.ts';

const { refusal, use } = personasOf(toolset);

const { student1: ALICE = 0, student2: BOB = 0, student3: OUTSIDER = 0 } = manifest.users;
const DAY = 86_400;
const DUE = Math.floor(Date.now() / 1000) + 7 * DAY;
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

const OPTIONS = {
  assignsubmission_onlinetext_enabled: 1,
  assignsubmission_file_enabled: 1,
  assignsubmission_file_maxfiles: 2,
  assignfeedback_comments_enabled: 1,
  submissiondrafts: 1,
  duedate: DUE,
  grade: 100,
};

interface Work {
  state: string;
  text?: string;
  files?: (string | { name: string })[];
  note?: string;
}

interface Graded {
  state?: string;
  grade?: string;
  feedback?: string;
  workflow_state?: string;
  note?: string;
  extended_until?: string;
  results?: { criterion_id: number; level_id?: number; score?: number; remark?: string }[];
}

interface Status {
  lastattempt: {
    submission: {
      status: string;
      plugins: {
        type: string;
        editorfields?: { text: string }[];
        fileareas?: { files: { filename: string }[] }[];
      }[];
    };
    gradingstatus: string;
  };
  feedback?: { grade: { grade: string }; plugins: Status['lastattempt']['submission']['plugins'] };
}

describe('assignments', () => {
  let course = 0;
  /** Without groups, and with few enough assignments for one page of counts. */
  let small = 0;
  before(async () => {
    course = await createCourse('assignments');
    small = await createCourse('few_assignments');
  });
  after(async () => {
    for (const each of [course, small].filter(Boolean)) await deleteCourse(each);
  });

  const create = (name: string, options: Record<string, string | number> = {}): Promise<Activity> =>
    createActivity(course, 'assign', name, { ...OPTIONS, ...options });

  /** What Moodle itself has stored. */
  async function stored({ instance }: Activity, userid = ALICE) {
    const { lastattempt, feedback } = await moodle<Status>(
      'teacher1',
      'mod_assign_get_submission_status',
      { assignid: instance, userid },
      'edit',
    );
    const { status, plugins } = lastattempt.submission;
    const plugin = (type: string) => plugins.find((each) => each.type === type);
    return {
      status,
      text: plugin('onlinetext')?.editorfields?.[0]?.text,
      files: plugin('file')?.fileareas?.[0]?.files.map(({ filename }) => filename),
      grade: feedback && Number(feedback.grade.grade),
      feedback: feedback?.plugins.find(({ type }) => type === 'comments')?.editorfields?.[0]?.text,
      gradingstatus: lastattempt.gradingstatus,
    };
  }

  const grade = (cmid: number, input: object, persona: 'teacher1' | 'tutor1' = 'teacher1') =>
    use<Graded>(persona, 'moodle_grade_submission', { cmid, user_id: ALICE, ...input });
  const gradeRefusal = (
    cmid: number,
    input: object,
    persona: 'teacher1' | 'student1' = 'teacher1',
  ) => refusal(persona, 'moodle_grade_submission', { cmid, user_id: ALICE, ...input });

  describe('handing in work', () => {
    it('keeps whichever of text and files is left out, and submits only when asked', async () => {
      const essay = await create('Essay', { requiresubmissionstatement: 1 });
      const { cmid } = essay;
      const save = (input: object) =>
        use<Work>('student1', 'moodle_save_submission', { cmid, ...input });

      const first = await save({ text: 'One < two\n\nThree' });
      assert.equal(first.state, 'draft');
      assert.match(first.note ?? '', /moodle_submit_for_grading/);

      const upload = await uploadFile('student1', 'plan.txt', 'A plan');
      const second = await save({ draft_item_id: upload });
      assert.deepEqual(second.files, ['plan.txt']);
      assert.equal((await stored(essay)).text, '<p>One &lt; two</p><p>Three</p>');

      await save({ text: 'Better' });
      assert.deepEqual((await stored(essay)).files, ['plan.txt']);

      const wrong = await refusal('student1', 'moodle_save_submission', { cmid, draft_item_id: 7 });
      assert.match(wrong, /no uploaded files/);
      assert.deepEqual((await stored(essay)).files, ['plan.txt']);

      const submit = { cmid };
      const unaccepted = await refusal('student1', 'moodle_submit_for_grading', submit);
      assert.match(unaccepted, /has to accept this statement: ".+"/);
      assert.equal((await stored(essay)).status, 'draft');

      const accepted = { cmid, accept_submission_statement: true };
      const done = await use<Work>('student1', 'moodle_submit_for_grading', accepted);
      assert.equal(done.state, 'submitted');
      assert.equal((await stored(essay)).status, 'submitted');

      for (const [tool, input] of [
        ['moodle_save_submission', { cmid, text: 'Too late' }],
        ['moodle_submit_for_grading', accepted],
      ] as const) {
        assert.match(await refusal('student1', tool, input), /already handed in/);
      }
      assert.equal((await stored(essay)).text, '<p>Better</p>');
    });

    it('keeps addresses and smileys through reading, saving and reading again', async () => {
      const links = await create('Links');
      const { cmid } = links;
      const text = 'See https://example.org/a_b?c=1&d (y) for my *notes*.';
      const html = '<p>See https://example.org/a_b?c=1&amp;d (y) for my *notes*.</p>';
      const read = () => use<Graded & Work>('student1', 'moodle_get_submission', { cmid });

      await use('student1', 'moodle_save_submission', { cmid, text });
      const written = (await read()).text ?? '';
      assert.equal(written, text);
      await use('student1', 'moodle_save_submission', { cmid, text: written });
      assert.equal((await stored(links)).text, html);

      await grade(cmid, { grade: 50, feedback: text });
      const feedback = (await read()).feedback ?? '';
      assert.equal(feedback, text);
      await grade(cmid, { feedback });
      assert.equal((await stored(links)).feedback, html);
    });

    it('keeps the images inside a text that stays', async () => {
      const { cmid, instance } = await create('Images');
      const itemid = await uploadFile('student1', 'plot.txt', 'an image');
      const { files } = await moodle<{ files: { url: string }[] }>(
        'student1',
        'core_files_get_files',
        {
          contextid: -1,
          contextlevel: 'user',
          instanceid: ALICE,
          component: 'user',
          filearea: 'draft',
          itemid,
          filepath: '/',
          filename: '',
        },
      );
      await moodle('student1', 'mod_assign_save_submission', {
        assignmentid: instance,
        plugindata: {
          onlinetext_editor: { text: `<p>See <img src="${files[0]?.url}"></p>`, format: 1, itemid },
        },
      });
      const images = async () => {
        const { lastattempt } = await moodle<Status>(
          'student1',
          'mod_assign_get_submission_status',
          {
            assignid: instance,
          },
        );
        const text = lastattempt.submission.plugins.find(({ type }) => type === 'onlinetext');
        return text?.fileareas?.[0]?.files.map(({ filename }) => filename);
      };
      assert.deepEqual(await images(), ['plot.txt']);
      const upload = await uploadFile('student1', 'data.txt', 'x');
      await use('student1', 'moodle_save_submission', { cmid, draft_item_id: upload });
      assert.deepEqual(await images(), ['plot.txt']);
    });

    it('saves and submits for the whole group', async () => {
      await groupTogether();
      const team = await create('Team', { teamsubmission: 1 });
      const { cmid } = team;
      const saved = await use<Work>('student1', 'moodle_save_submission', { cmid, text: 'Ours' });
      assert.equal(saved.state, 'draft');
      const seen = await use<Work>('student2', 'moodle_get_submission', { cmid });
      assert.equal(seen.text, 'Ours');
      const done = await use<Work>('student2', 'moodle_submit_for_grading', { cmid });
      assert.equal(done.state, 'submitted');
      const { items } = await use<{ items: { state: string }[] }>(
        'teacher1',
        'moodle_list_submissions',
        { cmid },
      );
      assert.deepEqual(
        items.map(({ state }) => state),
        ['submitted', 'submitted'],
      );
      assert.equal((await grade(cmid, { grade: 40 })).grade, '40 / 100');
      const other = await use<Graded>('student2', 'moodle_get_submission', { cmid });
      assert.equal(other.grade, undefined);
    });

    it('keeps the grade of members for whom Moodle has no record', async () => {
      await groupTogether();
      const team = await create('Nobody handed in', { teamsubmission: 1 });
      const { cmid } = team;
      assert.equal((await grade(cmid, { grade: 55 })).grade, '55 / 100');
      const kept = await grade(cmid, { feedback: 'Only words' });
      assert.deepEqual([kept.grade, kept.feedback], ['55 / 100', 'Only words']);
      const { items } = await use<{ items: { user_id: number; grade_unknown?: boolean }[] }>(
        'teacher1',
        'moodle_list_submissions',
        { cmid },
      );
      assert.equal(items.find(({ user_id }) => user_id === ALICE)?.grade_unknown, true);
      const released = await create('Unreleased', { teamsubmission: 1, markingworkflow: 1 });
      const first = await grade(released.cmid, { grade: 5, feedback: 'x' });
      assert.match(first.note ?? '', /could not be verified/);
      assert.match(await gradeRefusal(released.cmid, { feedback: 'y' }), /Give the grade too/);
    });

    it('refuses work of someone in no group, which would replace the work of others', async () => {
      const { cmid } = await createActivity(small, 'assign', 'Groups only', {
        ...OPTIONS,
        teamsubmission: 1,
        preventsubmissionnotingroup: 1,
      });
      const save = { cmid, text: 'Mine' };
      assert.match(await refusal('student1', 'moodle_save_submission', save), /in no group/);
    });

    it('names the limits of the text and the files', async () => {
      const { cmid } = await create('Limited', {
        assignsubmission_onlinetext_wordlimit: 2,
        assignsubmission_onlinetext_wordlimit_enabled: 1,
        assignsubmission_file_filetypes: '.pdf',
      });
      const save = (input: object) =>
        refusal('student1', 'moodle_save_submission', { cmid, ...input });
      assert.match(await save({ text: 'one two three' }), /3 words.*at most 2/);
      const upload = await uploadFile('student1', 'plan.txt', 'A plan');
      assert.match(await save({ draft_item_id: upload }), /takes only \.pdf/);
    });

    it('refuses a file that Moodle would drop without a word', async () => {
      const small = await create('Small files', { assignsubmission_file_maxsizebytes: 10_240 });
      const { cmid } = small;
      const save = (draft_item_id: number) => ({ cmid, draft_item_id });
      const large = await uploadFile('student1', 'large.txt', 'x'.repeat(20_000));
      assert.match(await refusal('student1', 'moodle_save_submission', save(large)), /large\.txt/);
      const fits = await uploadFile('student1', 'fits.txt', 'x');
      await use('student1', 'moodle_save_submission', save(fits));
      assert.deepEqual((await stored(small)).files, ['fits.txt']);
    });

    it('does not submit nothing', async () => {
      const { cmid, instance } = await create('Empty');
      const answer = await refusal('student2', 'moodle_submit_for_grading', { cmid });
      assert.match(answer, /Nothing is saved .* moodle_save_submission/);
      const participants = await moodle<{ id: number; submitted: boolean }[]>(
        'teacher1',
        'mod_assign_list_participants',
        { assignid: instance, groupid: 0, filter: '' },
      );
      assert.equal(participants.find(({ id }) => id === BOB)?.submitted, false);
    });

    it('says that saving hands in when there are no drafts, and asks for the statement', async () => {
      const direct = await create('Direct', { submissiondrafts: 0, requiresubmissionstatement: 1 });
      const input = { cmid: direct.cmid, text: 'Done' };
      assert.match(
        await refusal('student1', 'moodle_save_submission', input),
        /accept this statement/,
      );
      const saved = await use<Work>('student1', 'moodle_save_submission', {
        ...input,
        accept_submission_statement: true,
      });
      assert.equal(saved.state, 'submitted');
      assert.equal((await stored(direct)).status, 'submitted');
      const submit = await refusal('student1', 'moodle_submit_for_grading', { cmid: direct.cmid });
      assert.match(submit, /no drafts/);
    });

    it('explains why work is not accepted', async () => {
      const closed = await create('Closed', { duedate: DUE - 9 * DAY, cutoffdate: DUE - 8 * DAY });
      const answer = await refusal('student1', 'moodle_save_submission', {
        cmid: closed.cmid,
        text: 'Late',
      });
      assert.match(answer, new RegExp(`closes ${iso(DUE - 8 * DAY)}`));
    });

    it('tells students in the list whether they have handed in', async () => {
      const { cmid, instance } = await createActivity(small, 'assign', 'Mine', OPTIONS);
      await use('student1', 'moodle_save_submission', { cmid, text: 'x' });
      await moodle('teacher1', 'mod_assign_save_user_extensions', {
        assignmentid: instance,
        userids: [ALICE],
        dates: [DUE + DAY],
      });
      const { items } = await use<{ items: { cmid: number; own_work?: object }[] }>(
        'student1',
        'moodle_list_assignments',
        { course_id: small, include_status: true },
      );
      assert.deepEqual(items.find((item) => item.cmid === cmid)?.own_work, {
        state: 'draft',
        extended_until: iso(DUE + DAY),
      });
    });

    it('is for students of the course only', async () => {
      const { cmid } = await create('Private');
      const input = { cmid, text: 'x' };
      assert.match(
        await refusal('teacher1', 'moodle_save_submission', input),
        /not a student here/,
      );
      assert.match(
        await refusal('teacher1', 'moodle_submit_for_grading', { cmid }),
        /not a student/,
      );
      await refusal('student3', 'moodle_save_submission', input);
      await refusal('student3', 'moodle_submit_for_grading', { cmid });
    });
  });

  describe('grading', () => {
    it('keeps the feedback or the grade when it is left out', async () => {
      const points = await create('Points');
      const { cmid } = points;
      const first = await grade(cmid, { grade: 70.5, feedback: 'Good & short\n\nMore' });
      assert.equal(first.grade, '70.5 / 100');
      assert.equal(first.feedback, 'Good & short\n\nMore');

      assert.equal((await grade(cmid, { grade: 80 })).feedback, 'Good & short\n\nMore');
      assert.equal((await stored(points)).feedback, '<p>Good &amp; short</p><p>More</p>');

      assert.equal((await grade(cmid, { feedback: 'New' })).grade, '80 / 100');
      assert.deepEqual(
        { ...(await stored(points)), status: undefined, text: undefined, files: undefined },
        {
          grade: 80,
          feedback: '<p>New</p>',
          gradingstatus: 'graded',
          status: undefined,
          text: undefined,
          files: undefined,
        },
      );
      assert.equal((await grade(cmid, { grade: 0, feedback: '' })).feedback, undefined);
      assert.equal((await stored(points)).grade, 0);
    });

    it('gives feedback without a grade', async () => {
      const { cmid } = await create('Comment only');
      const saved = await grade(cmid, { feedback: 'Start here' });
      assert.equal(saved.grade, undefined);
      assert.equal(saved.feedback, 'Start here');
    });

    it('refuses what Moodle would silently ignore', async () => {
      const points = await create('Limits');
      const { cmid } = points;
      await grade(cmid, { grade: 50 });
      assert.match(await gradeRefusal(cmid, { grade: 101 }), /from 0 to 100/);
      assert.match(await gradeRefusal(cmid, { grade: 'Good' }), /from 0 to 100/);
      assert.match(await gradeRefusal(cmid, { workflow_state: 'released' }), /no marking workflow/);
      assert.match(await gradeRefusal(cmid, { criteria: [{ criterion_id: 1 }] }), /no rubric/);
      assert.match(await gradeRefusal(cmid, {}), /at least one/);

      assert.equal((await stored(points)).grade, 50);
    });

    it('is refused to students and for people outside the course', async () => {
      const { cmid } = await create('Denied');
      assert.match(await gradeRefusal(cmid, { grade: 100 }, 'student1'), /permission/i);
      const outsider = { cmid, user_id: OUTSIDER, grade: 1 };
      assert.match(
        await refusal('teacher1', 'moodle_grade_submission', outsider),
        /not one of the students/,
      );
    });

    it('takes a scale by the names of its items', async () => {
      const scale = await create('Scale', { grade: -1 });
      const { cmid } = scale;
      const work = await use<{ grading: { method: string; options: string[] } }>(
        'tutor1',
        'moodle_get_submission',
        { cmid, user_id: ALICE },
      );
      assert.equal(work.grading.method, 'scale');
      const [, second = ''] = work.grading.options;
      assert.equal((await grade(cmid, { grade: second.toUpperCase() }, 'tutor1')).grade, second);
      assert.equal((await stored(scale)).grade, 2);
      assert.match(await gradeRefusal(cmid, { grade: 2 }), new RegExp(`one of .*"${second}"`));
    });

    it('fills in a rubric, changes one criterion and keeps the rest', async () => {
      const rubric = await create('Rubric');
      const { cmid } = rubric;
      await defineGrading(cmid, 'rubric', {
        rubric_criteria: ['Style', 'Facts'].map((description, i) => ({
          sortorder: i + 1,
          description,
          descriptionformat: 1,
          levels: [0, 5].map((score) => ({
            score,
            definition: `${description} ${score}`,
            definitionformat: 1,
          })),
        })),
      });
      const { grading } = await use<{
        grading: { criteria: { criterion_id: number; levels: { level_id: number }[] }[] };
      }>('tutor1', 'moodle_get_submission', { cmid, user_id: ALICE });
      const [style, facts] = grading.criteria;
      assert.ok(style && facts);
      const choose = (criterion: typeof style, index: number, remark?: string) => ({
        criterion_id: criterion.criterion_id,
        level_id: criterion.levels[index]?.level_id,
        ...(remark !== undefined && { remark }),
      });

      assert.match(
        await gradeRefusal(cmid, { grade: 90 }),
        /rubric.*criterion_id.*"Style".*level_id/,
      );
      const early = await grade(cmid, { feedback: 'Hi' });
      assert.deepEqual([early.grade, early.feedback], [undefined, 'Hi']);
      assert.match(
        await gradeRefusal(cmid, { criteria: [choose(style, 1)] }),
        /"Facts" is missing/,
      );
      const foreign = { criterion_id: style.criterion_id, level_id: facts.levels[0]?.level_id };
      assert.match(
        await gradeRefusal(cmid, { criteria: [foreign, choose(facts, 0)] }),
        /one of its levels/,
      );

      const criteria = [choose(style, 1, 'Clear & <short>'), choose(facts, 0)];
      assert.equal((await grade(cmid, { criteria }, 'tutor1')).grade, '50 / 100');
      assert.equal((await grade(cmid, { criteria: [choose(facts, 1)] })).grade, '100 / 100');
      assert.equal((await grade(cmid, { feedback: 'Well done' })).grade, '100 / 100');
      assert.equal((await stored(rubric)).grade, 100);

      const read = await use<Graded>('teacher1', 'moodle_get_submission', { cmid, user_id: ALICE });
      assert.equal(read.feedback, 'Well done');
      assert.deepEqual(read.results, [
        { ...choose(style, 1, 'Clear & <short>'), score: 5 },
        { ...choose(facts, 1), score: 5 },
      ]);
    });

    it('fills in a marking guide', async () => {
      const guide = await create('Guide');
      const { cmid } = guide;
      await defineGrading(cmid, 'guide', {
        guide_criteria: ['Method', 'Result'].map((shortname, i) => ({
          sortorder: i + 1,
          shortname,
          description: '',
          descriptionformat: 1,
          descriptionmarkers: '',
          descriptionmarkersformat: 1,
          maxscore: 10,
        })),
      });
      const { grading } = await use<{
        grading: { method: string; criteria: { criterion_id: number; max_score: number }[] };
      }>('teacher1', 'moodle_get_submission', { cmid, user_id: ALICE });
      assert.equal(grading.method, 'guide');
      const [method, result] = grading.criteria.map(({ criterion_id }) => ({ criterion_id }));
      const scores = (first: number, second: number) => [
        { ...method, score: first, remark: 'ok' },
        { ...result, score: second },
      ];
      assert.match(await gradeRefusal(cmid, { criteria: scores(11, 1) }), /score from 0 to 10/);
      assert.equal((await grade(cmid, { criteria: scores(7.5, 0) })).grade, '37.5 / 100');
      assert.equal(
        (await grade(cmid, { criteria: [{ ...result, score: 10 }] })).grade,
        '87.5 / 100',
      );
      assert.equal((await stored(guide)).grade, 87.5);
    });

    it('keeps the workflow state and never erases feedback it cannot see', async () => {
      const workflow = await create('Workflow', { markingworkflow: 1 });
      const { cmid } = workflow;
      const first = await grade(cmid, {
        grade: 60,
        feedback: 'Draft',
        workflow_state: 'inmarking',
      });
      assert.equal(first.workflow_state, 'inmarking');
      assert.match(first.note ?? '', /only after release/);

      assert.match(await gradeRefusal(cmid, { grade: 65 }), /Give feedback too/);
      const second = await grade(cmid, { grade: 65, feedback: 'Draft 2' });
      assert.equal(second.workflow_state, 'inmarking');
      assert.equal(second.grade, '65 / 100');

      const seen = await use<Graded>('student1', 'moodle_get_submission', { cmid });
      assert.equal(seen.grade, undefined);
      const unreleased = { cmid, user_id: ALICE };
      const read = await use<Graded>('teacher1', 'moodle_get_submission', unreleased);
      assert.equal(read.grade, '65 / 100');

      const forbidden = { ...unreleased, feedback: 'x', workflow_state: 'released' };
      const answer = await refusal('tutor1', 'moodle_grade_submission', forbidden);
      assert.match(answer, /did not store the workflow state/);

      await grade(cmid, { feedback: 'Final', workflow_state: 'released' });
      const visible = await use<Graded>('student1', 'moodle_get_submission', { cmid });
      assert.match(visible.grade ?? '', /^65(\.00)? \/ 100/);

      const locked = await gradeRefusal(cmid, { grade: 66, workflow_state: 'inmarking' });
      assert.match(locked, /at "released".*First call this with workflow_state "inmarking"/);
      const reopened = await grade(cmid, { workflow_state: 'inmarking' });
      assert.deepEqual([reopened.workflow_state, reopened.grade], ['inmarking', '65 / 100']);
      await grade(cmid, { grade: 66, feedback: 'Final', workflow_state: 'released' });
      const { feedback, gradingstatus, grade: value } = await stored(workflow);
      assert.deepEqual([feedback, gradingstatus, value], ['<p>Final</p>', 'released', 66]);
    });

    it('reports on the graded attempt when Moodle opens another', async () => {
      const again = await create('Again', { attemptreopenmethod: 'automatic', maxattempts: 3 });
      const { cmid } = again;
      await use('student1', 'moodle_save_submission', { cmid, text: 'First try' });
      await use('student1', 'moodle_submit_for_grading', { cmid });
      const saved = await grade(cmid, { grade: 20, feedback: 'Try again' });
      assert.deepEqual([saved.grade, saved.feedback], ['20 / 100', 'Try again']);
      assert.match(saved.note ?? '', /new attempt/);
      const work = await use<{ attempt: number; previous_attempts: object[] }>(
        'student1',
        'moodle_get_submission',
        { cmid },
      );
      assert.equal(work.attempt, 2);
      assert.equal(work.previous_attempts.length, 1);
    });
  });

  describe('extensions', () => {
    const extend = (cmid: number, until: string | null, user_ids = [ALICE, BOB]) => ({
      cmid,
      user_ids,
      until,
    });

    it('grants, replaces and removes', async () => {
      const { cmid, instance } = await create('Extended');
      const extensions = async () => {
        const { assignments } = await moodle<{
          assignments: { userflags: { userid: number; extensionduedate: number }[] }[];
        }>('teacher1', 'mod_assign_get_user_flags', { assignmentids: [instance] });
        const flags = assignments.flatMap(({ userflags }) => userflags);
        return [ALICE, BOB].map(
          (id) => flags.find(({ userid }) => userid === id)?.extensionduedate,
        );
      };
      const tool = 'moodle_grant_extension';
      const result = await use<{ students: object[] }>(
        'tutor1',
        tool,
        extend(cmid, iso(DUE + DAY)),
      );
      assert.deepEqual(result.students, [
        { user_id: ALICE, extended_until: iso(DUE + DAY) },
        { user_id: BOB, extended_until: iso(DUE + DAY) },
      ]);
      await use('teacher1', tool, extend(cmid, iso(DUE + 2 * DAY), [BOB]));
      assert.deepEqual(await extensions(), [DUE + DAY, DUE + 2 * DAY]);

      assert.match(
        await refusal('teacher1', tool, extend(cmid, iso(DUE - DAY))),
        /cannot end before/,
      );
      const outsider = extend(cmid, iso(DUE + 3 * DAY), [ALICE, OUTSIDER]);
      assert.match(await refusal('teacher1', tool, outsider), /not one of the students/);
      assert.match(
        await refusal('student1', tool, extend(cmid, iso(DUE + 3 * DAY), [ALICE])),
        /permission/i,
      );
      assert.deepEqual(await extensions(), [DUE + DAY, DUE + 2 * DAY]);

      const own = await use<Graded>('student1', 'moodle_get_submission', { cmid });
      assert.equal(own.extended_until, iso(DUE + DAY));

      await use('teacher1', tool, extend(cmid, null, [ALICE]));
      assert.deepEqual(await extensions(), [0, DUE + 2 * DAY]);
    });
  });

  describe('reading', () => {
    interface List {
      items: { user_id: number; name: string; state: string; grade?: string }[];
      total: number;
      note?: string;
    }

    it('shows who is missing and what is left to mark', async () => {
      const { cmid } = await createActivity(small, 'assign', 'Overview', {
        ...OPTIONS,
        submissiondrafts: 0,
      });
      await use('student1', 'moodle_save_submission', { cmid, text: 'Mine' });
      const ids = async (status: string) => {
        const list = await use<List>('tutor1', 'moodle_list_submissions', { cmid, status });
        return list.items.map(({ user_id }) => user_id);
      };
      assert.deepEqual(await ids('all'), [ALICE, BOB]);
      assert.deepEqual(await ids('missing'), [BOB]);
      assert.deepEqual(await ids('needs_grading'), [ALICE]);

      const { items } = await use<{ items: { cmid: number; counts: object }[] }>(
        'teacher1',
        'moodle_list_assignments',
        { course_id: small, include_status: true },
      );
      assert.deepEqual(items.find((item) => item.cmid === cmid)?.counts, {
        students: 2,
        drafts: 0,
        submitted: 1,
        needs_grading: 1,
      });

      // Moodle compares whole seconds: work saved in the second of its grade counts as newer.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await grade(cmid, { grade: 90 });
      const none = await use<List>('tutor1', 'moodle_list_submissions', {
        cmid,
        status: 'needs_grading',
      });
      assert.match(none.note ?? '', /None of the 2 students/);
      const [first] = (await use<List>('tutor1', 'moodle_list_submissions', { cmid })).items;
      assert.deepEqual([first?.name, first?.grade], ['Student Example 1', '90 / 100']);
    });

    it('names the groups to someone who sees only their own', async () => {
      const group = await groupTogether();
      const { cmid } = await create('Separate', { groupmode: 1 });
      const all = await use<List>('tutor1', 'moodle_list_submissions', { cmid });
      assert.deepEqual(all.items, []);
      assert.match(all.note ?? '', new RegExp(`Give group_id: ${group} "Pair"`));
      const own = await use<List>('tutor1', 'moodle_list_submissions', { cmid, group_id: group });
      assert.equal(own.total, 2);
    });

    it('never shows contact details', async () => {
      const { cmid } = await create('Names');
      const list = await use('teacher1', 'moodle_list_submissions', { cmid });
      assert.doesNotMatch(JSON.stringify(list), /@/);
    });

    it('shows people only what they may see', async () => {
      const { cmid } = await create('Secret');
      assert.match(await refusal('student1', 'moodle_list_submissions', { cmid }), /permission/i);
      const other = { cmid, user_id: BOB };
      assert.match(await refusal('student1', 'moodle_get_submission', other), /permission/i);
      assert.match(await refusal('teacher1', 'moodle_get_submission', { cmid }), /user_id/);
      await refusal('student3', 'moodle_list_assignments', { course_id: course });
      const quizCmid = (await createActivity(course, 'quiz', 'Not an assignment')).cmid;
      assert.match(
        await refusal('teacher1', 'moodle_get_submission', { cmid: quizCmid }),
        /a quiz, not an assignment/,
      );
    });

    it('works for an administrator who is not enrolled', async () => {
      const { cmid } = await create('Admin');
      const { items } = await use<{ items: object[] }>('admin', 'moodle_list_assignments', {
        course_id: course,
        include_status: true,
      });
      assert.ok(items.length > 0);
      await use('admin', 'moodle_get_submission', { cmid, user_id: ALICE });
    });
  });

  let pair: Promise<number> | undefined;

  /** The students and the tutor in one group. */
  function groupTogether(): Promise<number> {
    pair ??= (async () => {
      const [group] = await moodle<{ id: number }[]>('teacher1', 'core_group_create_groups', {
        groups: [{ courseid: course, name: 'Pair', description: '' }],
      });
      assert.ok(group);
      const members = [ALICE, BOB, manifest.users.tutor1].map((userid) => ({
        groupid: group.id,
        userid,
      }));
      await moodle('teacher1', 'core_group_add_group_members', { members });
      return group.id;
    })();
    return pair;
  }

  /** Moodle's own page for this has no web service of its own; the general one does it. */
  async function defineGrading(cmid: number, method: 'rubric' | 'guide', form: object) {
    const { areas } = await moodle<{ areas: { contextid: number }[] }>(
      'teacher1',
      'core_grading_get_definitions',
      { cmids: [cmid], areaname: 'submissions' },
    );
    const now = Math.floor(Date.now() / 1000);
    const teacher = manifest.users.teacher1;
    await moodle('teacher1', 'core_grading_save_definitions', {
      areas: [
        {
          cmid,
          contextid: areas[0]?.contextid,
          component: 'mod_assign',
          areaname: 'submissions',
          activemethod: method,
          definitions: [
            {
              method,
              name: method,
              status: 20,
              timecreated: now,
              usercreated: teacher,
              timemodified: now,
              usermodified: teacher,
              [method]: form,
            },
          ],
        },
      ],
    });
  }
});
