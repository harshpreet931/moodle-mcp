import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MoodleError } from '../../../src/moodle/types.ts';
import { toolset } from '../../../src/tools/toolsets/assignments.ts';
import type { Plan } from '../../../src/tools/types.ts';
import type { Responses } from '../../support/fakes.ts';
import { fakeContext, NO_PLAN } from '../../support/fakes.ts';

const DUE = 1_900_000_000;
const PLUGINS = [
  ['assignsubmission', 'onlinetext'],
  ['assignsubmission', 'file'],
  ['assignfeedback', 'comments'],
].map(([subtype, plugin]) => ({ subtype, plugin, name: 'enabled', value: '1' }));

const ASSIGNMENT = {
  id: 5,
  cmid: 50,
  name: 'Essay &amp; plan',
  allowsubmissionsfromdate: 0,
  duedate: DUE,
  cutoffdate: 0,
  grade: 100,
  submissiondrafts: 1,
  teamsubmission: 0,
  requireallteammemberssubmit: 0,
  preventsubmissionnotingroup: 0,
  blindmarking: 0,
  revealidentities: 0,
  markingworkflow: 0,
  attemptreopenmethod: 'untilpass',
  maxattempts: 1,
  requiresubmissionstatement: 0,
  configs: PLUGINS,
};

const LAST = {
  locked: false,
  canedit: true,
  caneditowner: true,
  cansubmit: true,
  extensionduedate: null,
  gradingstatus: 'notgraded',
};

const text = (value: string) => ({
  type: 'onlinetext',
  editorfields: [{ name: 'onlinetext', text: value, format: 1 }],
});
const files = (...names: string[]) => ({
  type: 'file',
  fileareas: [
    {
      area: 'submission_files',
      files: names.map((filename) => ({ filename, filesize: 1, fileurl: `https://x/${filename}` })),
    },
  ],
});
const comments = (value: string) => ({
  type: 'comments',
  editorfields: [{ name: 'comments', text: value, format: 0 }],
});
const submission = (status: string, ...plugins: object[]) => ({
  attemptnumber: 0,
  timemodified: 1,
  status,
  plugins,
});

const RUBRIC = {
  areas: [
    {
      activemethod: 'rubric',
      definitions: [
        {
          id: 9,
          method: 'rubric',
          status: 20,
          rubric: {
            rubric_criteria: [1, 2].map((id) => ({
              id,
              description: `C${id}`,
              levels: [0, 5].map((score) => ({
                id: id * 10 + score,
                score,
                definition: `L${score}`,
              })),
            })),
          },
        },
      ],
    },
  ],
  warnings: [],
};

/** A course with one assignment, seen by its teacher or, for the caller's own work, a student. */
function site(assignment: object = {}, responses: Responses = {}) {
  return fakeContext({
    core_course_get_course_module: {
      cm: { id: 50, course: 2, instance: 5, modname: 'assign', name: 'Essay' },
    },
    mod_assign_get_assignments: {
      courses: [{ id: 2, fullname: 'C', assignments: [{ ...ASSIGNMENT, ...assignment }] }],
    },
    mod_assign_get_participant: ({ userid }: { userid: number }) => ({
      id: userid,
      fullname: `Student ${userid}`,
      duedate: DUE,
    }),
    mod_assign_get_submission_status: { lastattempt: LAST },
    mod_assign_get_grades: { assignments: [] },
    mod_assign_get_user_flags: { assignments: [] },
    core_grading_get_definitions: {
      areas: [{ activemethod: null, definitions: [] }],
      warnings: [],
    },
    core_competency_get_scale_values: [{ name: 'Poor' }, { name: 'Good' }],
    ...responses,
  });
}

type Context = ReturnType<typeof site>;

function writer(name: string) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk !== 'read');
  return tool;
}

async function planOf(name: string, input: object, ctx: Context): Promise<Plan> {
  const tool = writer(name);
  return tool.plan(tool.input.parse({ cmid: 50, ...input }), ctx);
}

/** The result as the agent receives it. */
async function run<T>(name: string, input: object, ctx: Context): Promise<T> {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool?.risk === 'read');
  const target = 'cmid' in tool.input.shape ? { cmid: 50 } : {};
  const result = await tool.run(tool.input.parse({ ...target, ...input }), ctx);
  return JSON.parse(JSON.stringify(result)) as T;
}

const graded = (grade: string) => ({
  assignments: [{ grades: [{ id: 77, userid: 6, grade, timemodified: 5 }] }],
});

function argsOf(plan: Plan): Record<string, unknown> {
  const [call] = plan.calls;
  assert.ok(call && 'args' in call);
  return call.args as Record<string, unknown>;
}

/** Matches the message and the hint of a refusal. */
const says = (pattern: RegExp) => (error: unknown) => {
  assert.ok(error instanceof MoodleError, String(error));
  assert.match(`${error.message} ${error.hint ?? ''}`, pattern);
  return true;
};

describe('moodle_grade_submission', () => {
  const plan = async (input: object, ctx = site()) =>
    planOf('moodle_grade_submission', { user_id: 6, ...input }, ctx);

  it('says who gets what, and that they are told', async () => {
    const result = await plan({ grade: 70, feedback: 'Good' });
    assert.equal(
      result.summary,
      'Grade Student 6 (id 6) for "Essay & plan". Nothing has been handed in for this attempt. Grade: 70 / 100. Feedback: "Good". Student 6 can see this and is notified, unless the grade is hidden in the gradebook.',
    );
    assert.deepEqual(argsOf(result), {
      assignmentid: 5,
      userid: 6,
      attemptnumber: 0,
      addattempt: false,
      applytoall: false,
      workflowstate: '',
      grade: 70,
      plugindata: { assignfeedbackcomments_editor: { text: '<p>Good</p>', format: 1 } },
    });
  });

  it('names the attempt, so that the grade cannot land on another', async () => {
    const third = { ...submission('submitted'), attemptnumber: 2 };
    const ctx = site(
      {},
      { mod_assign_get_submission_status: { lastattempt: { ...LAST, submission: third } } },
    );
    assert.equal(argsOf(await plan({ grade: 1 }, ctx)).attemptnumber, 2);
  });

  it('replaces formatted feedback only when that is agreed', async () => {
    const ctx = site(
      {},
      {
        mod_assign_get_submission_status: {
          lastattempt: LAST,
          feedback: {
            gradefordisplay: '',
            gradeddate: 1,
            plugins: [comments('<ul><li>a</li></ul>')],
          },
        },
      },
    );
    await assert.rejects(plan({ feedback: 'x' }, ctx), says(/has formatting.*drop_formatting/));
    await plan({ feedback: 'x', drop_formatting: true }, ctx);
    await plan({ grade: 1 }, ctx);
  });

  it('sends the current feedback, grade and workflow state when they are left out', async () => {
    const ctx = site(
      { markingworkflow: 1 },
      {
        mod_assign_get_grades: graded('42.50000'),
        mod_assign_get_submission_status: {
          lastattempt: { ...LAST, gradingstatus: 'released' },
          feedback: { gradefordisplay: '', gradeddate: 1, plugins: [comments('<b>Old</b>')] },
        },
      },
    );
    const result = await plan({ workflow_state: 'inmarking' }, ctx);
    const args = argsOf(result);
    assert.equal(args.grade, 42.5);
    assert.equal(args.workflowstate, 'inmarking');
    assert.deepEqual(args.plugindata, {
      assignfeedbackcomments_editor: { text: '<b>Old</b>', format: 1 },
    });
    assert.match(result.summary, /The grade stays 42\.5 \/ 100.*cannot see this before release/);
    assert.equal(
      argsOf(await plan({ feedback: 'x', drop_formatting: true }, ctx)).workflowstate,
      'released',
    );
    await assert.rejects(plan({ grade: 50 }, ctx), says(/at "released"/));
  });

  describe('for a group member whose grade Moodle does not list', () => {
    const TEAM = { teamsubmission: 1 };
    const status = (last: object, feedback?: object) => ({
      mod_assign_get_submission_status: { lastattempt: { ...LAST, ...last }, feedback },
    });
    const shown = {
      gradefordisplay: '70',
      gradeddate: 1,
      grade: { id: 77, attemptnumber: 0, grade: '70.00000' },
      plugins: [comments('<p>Ok</p>')],
    };

    it('keeps the grade that the status shows', async () => {
      const result = await plan({ feedback: 'x' }, site(TEAM, status({}, shown)));
      assert.equal(argsOf(result).grade, 70);
      assert.match(result.summary, /The grade stays 70 \/ 100/);
    });

    it('asks for the grade when nothing shows it', async () => {
      const workflow = site(
        { ...TEAM, markingworkflow: 1 },
        status({ gradingstatus: 'inmarking' }),
      );
      await assert.rejects(plan({ feedback: 'x' }, workflow), says(/Give the grade too/));
      await assert.rejects(plan({ grade: 5 }, workflow), says(/Give feedback too/));
      assert.equal(argsOf(await plan({ grade: 5, feedback: 'x' }, workflow)).grade, 5);
      const blind = site({ ...TEAM, blindmarking: 1 }, status({}));
      await assert.rejects(plan({ feedback: 'x' }, blind), says(/Give the grade too/));
      const none = site(TEAM, status({}));
      assert.equal(argsOf(await plan({ feedback: 'x' }, none)).grade, -1);
    });

    it('reports what it could not verify, not a failure', async () => {
      const tool = writer('moodle_grade_submission');
      const input = tool.input.parse({ cmid: 50, user_id: 6, grade: 70 });
      const known = await tool.report?.([null], input, site(TEAM, status({}, shown)), NO_PLAN);
      assert.equal((known as { grade?: string }).grade, '70 / 100');
      const hidden = site({ ...TEAM, blindmarking: 1 }, status({}));
      const unknown = await tool.report?.([null], input, hidden, NO_PLAN);
      assert.match((unknown as { note: string }).note, /grade could not be verified/);
    });
  });

  it('does not promise that the student sees anonymous marking', async () => {
    const { summary } = await plan({ grade: 1 }, site({ blindmarking: 1 }));
    assert.match(summary, /cannot see this until the identities of the students are revealed/);
    const revealed = site({ blindmarking: 1, revealidentities: 1 });
    assert.match((await plan({ grade: 1 }, revealed)).summary, /can see this/);
  });

  it('names every reason for which Moodle hides a student', async () => {
    const filtered = () => {
      throw new MoodleError('moodle', 'x', { code: 'userisfilteredout' });
    };
    const ctx = site({}, { mod_assign_get_participant: filtered });
    await assert.rejects(plan({ grade: 1 }, ctx), says(/group.*another marker.*filter/));
  });

  it('does not erase feedback that Moodle hides until release', async () => {
    const ctx = site(
      { markingworkflow: 1 },
      {
        mod_assign_get_grades: graded('42'),
        mod_assign_get_submission_status: { lastattempt: { ...LAST, gradingstatus: 'inmarking' } },
      },
    );
    await assert.rejects(plan({ grade: 50 }, ctx), says(/Give feedback too/));
    assert.equal(argsOf(await plan({ grade: 50, feedback: '' }, ctx)).grade, 50);
  });

  it('leaves out a state that Moodle does not take as a value', async () => {
    const ctx = site(
      { markingworkflow: 1 },
      {
        mod_assign_get_submission_status: { lastattempt: { ...LAST, gradingstatus: 'notmarked' } },
      },
    );
    assert.equal(argsOf(await plan({ grade: 1 }, ctx)).workflowstate, '');
  });

  it('refuses grades that do not fit', async () => {
    await assert.rejects(plan({}), says(/at least one/));
    await assert.rejects(plan({ grade: 100.5 }), says(/from 0 to 100/));
    await assert.rejects(plan({ grade: '70' }), says(/from 0 to 100/));
    await assert.rejects(plan({ grade: 1 }, site({ grade: 0 })), says(/only takes feedback/));
    await assert.rejects(plan({ grade: 'Great' }, site({ grade: -3 })), says(/"Poor", "Good"/));
    assert.equal(argsOf(await plan({ grade: ' good' }, site({ grade: -3 }))).grade, 2);
    const mute = site({ configs: [] });
    await assert.rejects(plan({ feedback: 'x' }, mute), says(/does not take feedback/));
    assert.equal('plugindata' in argsOf(await plan({ grade: 1 }, mute)), false);
  });

  it('refuses a grade the gradebook would ignore, but takes feedback', async () => {
    for (const [flag, word] of [
      ['gradeislocked', 'locked'],
      ['gradeisoverridden', 'overridden'],
    ] as const) {
      const ctx = site(
        {},
        {
          gradereport_user_get_grade_items: {
            usergrades: [{ gradeitems: [{ cmid: 50, [flag]: true }] }],
          },
        },
      );
      await assert.rejects(plan({ grade: 1 }, ctx), says(new RegExp(`${word} in the gradebook`)));
      await plan({ feedback: 'x' }, ctx);
    }
  });

  describe('with a rubric', () => {
    const filled = (...criteria: object[]) => ({
      core_grading_get_definitions: RUBRIC,
      mod_assign_get_grades: graded('50'),
      core_grading_get_gradingform_instances: {
        instances: [{ itemid: 77, rubric: { criteria } }],
      },
    });

    it('sends every criterion, also for feedback alone', async () => {
      const current = [
        { criterionid: 1, levelid: 10, remark: 'r' },
        { criterionid: 2, levelid: 25 },
      ];
      const ctx = site({}, filled(...current));
      const levels = async (input: object) => {
        const data = argsOf(await plan(input, ctx)).advancedgradingdata as {
          rubric: { criteria: { fillings: object[] }[] };
        };
        return data.rubric.criteria.flatMap(({ fillings }) => fillings);
      };
      assert.deepEqual(await levels({ criteria: [{ criterion_id: 1, level_id: 15 }] }), [
        { criterionid: 1, levelid: 15 },
        { criterionid: 2, levelid: 25 },
      ]);
      assert.deepEqual(await levels({ feedback: 'x' }), [
        { criterionid: 1, levelid: 10 },
        { criterionid: 2, levelid: 25 },
      ]);
    });

    it('explains the criteria when they are wrong, twice or missing', async () => {
      const ctx = site({}, filled());
      const criteria = (...given: object[]) => plan({ criteria: given }, ctx);
      const first = { criterion_id: 1, level_id: 15 };
      await assert.rejects(plan({ grade: 5 }, ctx), says(/level_id 15 = 5 "L5"/));
      await assert.rejects(criteria(first), says(/Criterion 2 "C2" is missing/));
      await assert.rejects(criteria(first, first), says(/given twice/));
      await assert.rejects(criteria({ criterion_id: 3 }), says(/no criterion 3/));
      await assert.rejects(criteria({ criterion_id: 1, score: 5 }), says(/one of its levels/));
    });

    it('takes feedback before there is a grade', async () => {
      const ungraded = { ...filled(), mod_assign_get_grades: graded('-1.00000') };
      const args = argsOf(await plan({ feedback: 'x' }, site({}, ungraded)));
      assert.equal(args.grade, -1);
      assert.equal('advancedgradingdata' in args, false);
    });

    it('accepts scores that Moodle rounds', async () => {
      const tool = writer('moodle_grade_submission');
      const guide = {
        areas: [
          {
            activemethod: 'guide',
            definitions: [
              {
                id: 9,
                method: 'guide',
                status: 20,
                guide: {
                  guide_criteria: [{ id: 1, shortname: 'C', description: '', maxscore: 10 }],
                },
              },
            ],
          },
        ],
        warnings: [],
      };
      const ctx = site(
        {},
        {
          core_grading_get_definitions: guide,
          mod_assign_get_grades: graded('33.33333'),
          core_grading_get_gradingform_instances: {
            instances: [{ itemid: 77, guide: { criteria: [{ criterionid: 1, score: 3.33333 }] } }],
          },
        },
      );
      const criteria = [{ criterion_id: 1, score: 10 / 3 }];
      const input = tool.input.parse({ cmid: 50, user_id: 6, criteria });
      const report = await tool.report?.([null], input, ctx, NO_PLAN);
      assert.equal((report as { grade: string }).grade, '33.33333 / 100');
    });

    it('does not guess when Moodle hides the current choices', async () => {
      const denied = () => {
        throw new MoodleError('permission', 'No');
      };
      const responses = { ...filled(), core_grading_get_gradingform_instances: denied };
      await assert.rejects(plan({ feedback: 'x' }, site({}, responses)), (error: MoodleError) => {
        // No list of levels to choose from: that would invite a made-up rubric.
        assert.equal(error.kind, 'permission');
        assert.match(error.message, /does not show you the current choices.*all criteria/);
        assert.match(error.hint ?? '', /Do not guess/);
        return !/level_id/.test(`${error.message} ${error.hint}`);
      });
      const hidden = {
        core_grading_get_definitions: {
          areas: [{ activemethod: 'rubric', definitions: [] }],
          warnings: [{}],
        },
      };
      await assert.rejects(plan({ grade: 1 }, site({}, hidden)), says(/does not show you/));
    });
  });

  it('reports what is stored, and fails when Moodle ignored something', async () => {
    const tool = writer('moodle_grade_submission');
    const report = async (input: object, ctx: Context) =>
      tool.report?.([null], tool.input.parse({ cmid: 50, user_id: 6, ...input }), ctx, NO_PLAN);
    const ctx = site(
      {},
      {
        mod_assign_get_grades: graded('70.00000'),
        mod_assign_get_submission_status: {
          lastattempt: LAST,
          feedback: { gradefordisplay: '', gradeddate: 1, plugins: [comments('<p>Ok</p>')] },
        },
      },
    );
    assert.deepEqual(await report({ grade: 70, feedback: 'Ok' }, ctx), {
      user_id: 6,
      name: 'Student 6',
      grade: '70 / 100',
      feedback: 'Ok',
      note: 'Nothing has been handed in for this attempt.',
    });
    const ignored = report({ grade: 80, feedback: 'New' }, ctx);
    await assert.rejects(ignored, says(/did not store the grade or the feedback/));
  });
});

describe('the report of moodle_grade_submission', () => {
  const reportOf = async (input: object, assignment: object, status: object, attempt = 0) => {
    const tool = writer('moodle_grade_submission');
    const ctx = site(assignment, {
      mod_assign_get_grades: { assignments: [] },
      mod_assign_get_submission_status: status,
    });
    const plan: Plan = {
      summary: '',
      calls: [{ fn: 'mod_assign_save_grade', args: { attemptnumber: attempt } }],
    };
    const parsed = tool.input.parse({ cmid: 50, user_id: 6, ...input });
    return tool.report([null], parsed, ctx, plan) as Promise<{ grade?: string; note?: string }>;
  };
  const reopened = {
    lastattempt: { ...LAST, submission: { ...submission('reopened'), attemptnumber: 1 } },
    feedback: {
      gradefordisplay: '80.00',
      gradeddate: 1,
      grade: { id: 78, attemptnumber: 1, grade: '80' },
    },
    previousattempts: [
      { attemptnumber: 0, submission: submission('submitted'), grade: { id: 77, grade: '20' } },
    ],
  };

  it('is about the attempt that was graded, also when that one is still open', async () => {
    const later = await reportOf({ grade: 80 }, {}, reopened, 1);
    assert.equal(later.grade, '80 / 100');
    assert.doesNotMatch(later.note ?? '', /new attempt/);
    const earlier = await reportOf({ grade: 20 }, {}, reopened, 0);
    assert.equal(earlier.grade, '20 / 100');
    assert.match(earlier.note ?? '', /opened a new attempt/);
  });

  it('says what the approval said about drafts, groups and the gradebook', async () => {
    const draft = {
      lastattempt: { ...LAST, submission: submission('draft') },
      feedback: {
        gradefordisplay: '63.00&nbsp;/&nbsp;100.00',
        gradeddate: 1,
        grade: { id: 7, attemptnumber: 0, grade: '70' },
      },
    };
    const { note } = await reportOf({ grade: 70 }, {}, draft);
    assert.match(note ?? '', /still a draft.*gradebook has 63\.00 \/ 100\.00/);
    const team = { ...draft.lastattempt, teamsubmission: submission('submitted') };
    const shared = await reportOf(
      { grade: 70 },
      { teamsubmission: 1 },
      { lastattempt: team, feedback: { ...draft.feedback, gradefordisplay: '70.00' } },
    );
    assert.equal(shared.note, 'Other members of the group were not graded.');
  });
});

describe('moodle_grant_extension', () => {
  const plan = async (until: string | null, ctx = site()) =>
    planOf('moodle_grant_extension', { user_ids: [6, 7], until }, ctx);

  it('names the students and the extensions they have', async () => {
    const flags = { userflags: [{ userid: 7, extensionduedate: DUE + 60 }] };
    const ctx = site({}, { mod_assign_get_user_flags: { assignments: [flags] } });
    const result = await plan('2031-01-01T00:00:00Z', ctx);
    assert.equal(
      result.summary,
      'Let Student 6 (id 6), Student 7 (id 7) (now until 2030-03-17T17:47:40.000Z) hand in "Essay & plan" until 2031-01-01T00:00:00.000Z. It is due 2030-03-17T17:46:40.000Z.',
    );
    const until = Date.parse('2031-01-01T00:00:00Z') / 1000;
    assert.deepEqual(argsOf(result), { assignmentid: 5, userids: [6, 7], dates: [until, until] });
    assert.deepEqual(argsOf(await plan(null, ctx)).dates, [0, 0]);
  });

  it('refuses dates before the assignment is due or opens', async () => {
    await assert.rejects(plan('2029-01-01T00:00:00Z'), says(/before the assignment is due/));
    const later = site({ duedate: 0, allowsubmissionsfromdate: DUE });
    await assert.rejects(plan('2029-01-01T00:00:00Z', later), says(/assignment opens/));
  });
});

const own = (last: object) => ({
  mod_assign_get_submission_status: { lastattempt: { ...LAST, ...last } },
});
const STATEMENT = { requiresubmissionstatement: 1, submissionstatement: '<p>My own work</p>' };

describe('moodle_save_submission', () => {
  const plan = async (input: object, ctx = site()) => planOf('moodle_save_submission', input, ctx);
  const draftFiles = (...names: string[]) => ({
    core_files_get_files: {
      files: names.map((filename) => ({ filename, filesize: 100, isdir: false })),
    },
  });
  const saved = own({ submission: submission('draft', text('<p>Old</p>'), files('a.txt')) });

  it('keeps what is left out and says so', async () => {
    const onlyText = await plan({ text: 'New' }, site({}, saved));
    assert.match(
      onlyText.summary,
      /New text, replacing .*"New"\. Files kept: a\.txt\..*stays a draft/,
    );
    assert.deepEqual(argsOf(onlyText).plugindata, {
      onlinetext_editor: { text: '<p>New</p>', format: 1, itemid: 0 },
    });

    const ctx = site({}, { ...saved, ...draftFiles('b.txt') });
    const onlyFiles = await plan({ draft_item_id: 9 }, ctx);
    assert.match(onlyFiles.summary, /current text stays\. Files: b\.txt, replacing a\.txt/);
    assert.deepEqual(argsOf(onlyFiles).plugindata, {
      onlinetext_editor: { text: '<p>Old</p>', format: 1, itemid: 0 },
      files_filemanager: 9,
    });
  });

  it('plans the same before and after Moodle creates an empty record', async () => {
    const empty = {
      type: 'onlinetext',
      editorfields: [{ name: 'onlinetext', text: '', format: 0 }],
    };
    const after = own({ submission: submission('new', empty) });
    const plans = await Promise.all(
      [{}, after].map((status) =>
        plan({ draft_item_id: 9 }, site({}, { ...status, ...draftFiles('a.txt') })),
      ),
    );
    assert.deepEqual(plans[0], plans[1]);
  });

  it('refuses files that Moodle would drop', async () => {
    const empty = site({}, { ...saved, ...draftFiles() });
    await assert.rejects(plan({ draft_item_id: 9 }, empty), says(/no uploaded files with id 9/));
    const most = {
      subtype: 'assignsubmission',
      plugin: 'file',
      name: 'maxfilesubmissions',
      value: '1',
    };
    const strict = site({ configs: [...PLUGINS, most] }, draftFiles('a', 'b'));
    await assert.rejects(plan({ draft_item_id: 9 }, strict), says(/at most 1 files, not 2/));
  });

  const setting = (plugin: string, name: string, value: string) => ({
    subtype: 'assignsubmission',
    plugin,
    name,
    value,
  });

  it('checks the types of files, and shows them when only Moodle can tell', async () => {
    const taking = (types: string, name: string) =>
      plan(
        { draft_item_id: 9 },
        site(
          { configs: [...PLUGINS, setting('file', 'filetypeslist', types)] },
          draftFiles('a.PDF', name),
        ),
      );
    await assert.rejects(taking('.pdf,*.docx', 'b.txt'), says(/b\.txt.*takes only .*\.pdf/));
    await taking('.pdf, docx', 'b.docx');
    assert.match((await taking('document', 'b.txt')).summary, /takes only document/);
    assert.doesNotMatch((await taking('*', 'b.txt')).summary, /takes only/);
  });

  it('refuses files over the size limit, which Moodle would drop without a word', async () => {
    const limited = (bytes: string) =>
      plan(
        { draft_item_id: 9 },
        site(
          { configs: [...PLUGINS, setting('file', 'maxsubmissionsizebytes', bytes)] },
          { ...saved, ...draftFiles('big.bin') },
        ),
      );
    await assert.rejects(limited('99'), says(/big\.bin \(100 bytes\).*at most 99 bytes/));
    await limited('100');
    // The limit of the site, which Moodle does not tell.
    await limited('0');
  });

  it('reports files that Moodle did not keep', async () => {
    const tool = writer('moodle_save_submission');
    const input = tool.input.parse({ cmid: 50, draft_item_id: 9 });
    const ctx = site({}, { ...saved, ...draftFiles('a.txt', 'big.bin') });
    const { note } = (await tool.report([null], input, ctx, NO_PLAN)) as { note: string };
    assert.match(note, /did not keep big\.bin,/);
  });

  it('does not flatten formatted text unless the student agrees', async () => {
    const rich = own({ submission: submission('draft', text('<h3>T</h3><p><b>x</b></p>')) });
    await assert.rejects(plan({ text: 'New' }, site({}, rich)), says(/has formatting/));
    await plan({ text: 'New', drop_formatting: true }, site({}, rich));
  });

  it('counts the words as Moodle does before anything is saved', async () => {
    const limited = (enabled: string) =>
      site({
        configs: [
          ...PLUGINS,
          setting('onlinetext', 'wordlimit', '3'),
          setting('onlinetext', 'wordlimitenabled', enabled),
        ],
      });
    await assert.rejects(plan({ text: 'one\ntwo—three  4' }, limited('1')), says(/4 words.*3/));
    await plan({ text: 'one <two> \n\n three' }, limited('1'));
    await plan({ text: 'one two three 4' }, limited('0'));
  });

  it('asks for the statement when saving is final', async () => {
    const final = site({ submissiondrafts: 0, ...STATEMENT });
    await assert.rejects(plan({ text: 'x' }, final), says(/accept this statement: "My own work"/));
    const accepted = await plan({ text: 'x', accept_submission_statement: true }, final);
    assert.match(
      accepted.summary,
      /hands the work in at once.*accepts this statement: "My own work"/,
    );
    await plan({ text: 'x' }, site(STATEMENT));
  });

  it('explains why work cannot be saved', async () => {
    const refused = (last: object, assignment: object = {}) =>
      plan({ text: 'x' }, site(assignment, own({ canedit: false, caneditowner: false, ...last })));
    await assert.rejects(plan({}), says(/text, draft_item_id, or both/));
    await assert.rejects(refused({ locked: true }), says(/locked your submission/));
    await assert.rejects(refused({}, { cutoffdate: DUE }), says(/closes 2030-03-17/));
    await assert.rejects(
      refused({ submission: submission('submitted') }),
      says(/already handed in/),
    );
    const team = { teamsubmission: 1, preventsubmissionnotingroup: 1 };
    const outside = { caneditowner: true };
    await assert.rejects(refused({ ...outside, usergroups: [] }, team), says(/in no group/));
    await assert.rejects(
      refused({ ...outside, usergroups: [1, 2] }, team),
      says(/more than one group/),
    );
    await assert.rejects(plan({ text: 'x' }, site({ configs: [] })), says(/does not take text/));
    await assert.rejects(plan({ text: 'x' }, site({ timelimit: 600 })), says(/10 minutes/));
    const teacher = site({}, { mod_assign_get_submission_status: {} });
    await assert.rejects(plan({ text: 'x' }, teacher), says(/not a student here/));
  });
});

describe('moodle_submit_for_grading', () => {
  const plan = async (input: object, ctx: Context) =>
    planOf('moodle_submit_for_grading', input, ctx);
  const draft = own({ submission: submission('draft', text('<p>One two</p>'), files('a.txt')) });

  it('passes on the statement only when the student accepted it', async () => {
    const ctx = site(STATEMENT, draft);
    await assert.rejects(plan({}, ctx), says(/Show it to the student/));
    const result = await plan({ accept_submission_statement: true }, ctx);
    assert.match(result.summary, /text of 2 words and files a\.txt.*"My own work"/);
    assert.deepEqual(argsOf(result), { assignmentid: 5, acceptsubmissionstatement: true });
    const without = argsOf(await plan({}, site({}, draft)));
    assert.equal(without.acceptsubmissionstatement, false);
  });

  it('refuses when there is nothing to submit', async () => {
    const empty = site({}, own({ cansubmit: false }));
    await assert.rejects(plan({}, empty), says(/Nothing is saved/));
    await assert.rejects(plan({}, site({ submissiondrafts: 0 }, draft)), says(/has no drafts/));
    const waiting = own({
      cansubmit: false,
      submission: submission('submitted'),
      teamsubmission: submission('draft', text('x')),
    });
    const team = site({ teamsubmission: 1, requireallteammemberssubmit: 1 }, waiting);
    await assert.rejects(plan({}, team), says(/other members of your group/));
  });
});

describe('moodle_list_submissions', () => {
  const students = [6, 7].map((id) => ({
    id,
    fullname: `S${id}`,
    email: 'hidden@example.com',
    submitted: id === 6,
    requiregrading: false,
    submissionstatus: id === 6 ? 'submitted' : 'new',
    groupid: 3,
  }));
  const list = async (assignment: object, status: string) =>
    run<{ items: { user_id: number }[]; total: number }>(
      'moodle_list_submissions',
      { status },
      site(assignment, {
        mod_assign_list_participants: students,
        mod_assign_get_grades: graded('70'),
        mod_assign_get_submissions: {
          assignments: [
            { submissions: [{ userid: 0, groupid: 3, status: 'submitted', timemodified: 1 }] },
          ],
        },
      }),
    );

  it('shows state and grade without contact details', async () => {
    const { items, total } = await list({}, 'missing');
    assert.equal(total, 1);
    assert.deepEqual(items, [{ user_id: 7, name: 'S7', state: 'nothing', needs_grading: false }]);
  });

  it('says when the grade of a group member is not listed', async () => {
    const { items } = await list({ teamsubmission: 1 }, 'all');
    assert.deepEqual(
      items.map((item) => (item as { grade_unknown?: boolean }).grade_unknown),
      [undefined, true],
    );
  });

  it('marks students who cannot log in', async () => {
    const ctx = site(
      {},
      {
        mod_assign_list_participants: students,
        mod_assign_get_grades: graded('70'),
        mod_assign_get_submissions: { assignments: [] },
        core_user_get_users_by_field: [
          { id: 6, fullname: 'S6', suspended: false },
          { id: 7, fullname: 'S7', suspended: true },
        ],
      },
    );
    const { items } = await run<{ items: { suspended?: boolean }[] }>(
      'moodle_list_submissions',
      {},
      ctx,
    );
    assert.deepEqual(
      items.map((item) => item.suspended),
      [undefined, true],
    );
  });

  it('shows late work by the date that holds for each student', async () => {
    const students = [6, 7, 8, 9].map((id) => ({
      id,
      fullname: `S${id}`,
      submitted: true,
      requiregrading: true,
      submissionstatus: 'submitted',
    }));
    const late = (userid: number) => ({ userid, groupid: 0, timemodified: DUE + 100 });
    const ctx = site(
      { markingworkflow: 1 },
      {
        mod_assign_list_participants: students,
        // 9 handed in on time, so Moodle does not list that work.
        mod_assign_get_submissions: { assignments: [{ submissions: [6, 7, 8].map(late) }] },
        mod_assign_get_user_flags: {
          assignments: [
            {
              userflags: [
                { userid: 7, extensionduedate: DUE + 200, workflowstate: 'inmarking' },
                { userid: 6, extensionduedate: 0, workflowstate: '' },
              ],
            },
          ],
        },
        mod_assign_get_participant: ({ userid }: { userid: number }) => ({
          id: userid,
          duedate: userid === 8 ? DUE + 300 : DUE,
        }),
      },
    );
    const { items } = await run<{ items: { handed_in_late?: string; workflow_state: string }[] }>(
      'moodle_list_submissions',
      {},
      ctx,
    );
    assert.deepEqual(
      items.map((item) => item.handed_in_late !== undefined),
      [true, false, false, false],
    );
    assert.deepEqual(
      items.map((item) => item.workflow_state),
      ['notmarked', 'inmarking', 'notmarked', 'notmarked'],
    );
  });

  it('counts ungraded work in a marking workflow, which Moodle does not', async () => {
    const { items } = await list({ markingworkflow: 1 }, 'needs_grading');
    assert.equal(items.length, 0);
    const ungraded = site(
      { markingworkflow: 1 },
      {
        mod_assign_list_participants: students,
        mod_assign_get_submissions: { assignments: [] },
        mod_assign_get_submission_status: {
          gradingsummary: {
            participantcount: 2,
            submissiondraftscount: 0,
            submissionssubmittedcount: 1,
            submissionsneedgradingcount: 0,
          },
        },
      },
    );
    const listed = await run<{ items: { needs_grading: boolean }[] }>(
      'moodle_list_submissions',
      {},
      ungraded,
    );
    assert.deepEqual(
      listed.items.map((item) => item.needs_grading),
      [true, false],
    );
    const overview = await run<{ items: { counts: object }[] }>(
      'moodle_list_assignments',
      { include_status: true },
      ungraded,
    );
    assert.deepEqual(overview.items[0]?.counts, {
      students: 2,
      drafts: 0,
      submitted: 1,
      needs_grading: 1,
    });
  });

  it('gives every member the state of the group', async () => {
    const { items } = await list({ teamsubmission: 1 }, 'needs_grading');
    assert.deepEqual(
      items.map(({ user_id }) => user_id),
      [7],
    );
    const each = await list({ teamsubmission: 1, requireallteammemberssubmit: 1 }, 'missing');
    assert.equal(each.items.length, 1);
  });
});

describe('moodle_get_submission', () => {
  const feedbackOf = (value: string, grade: object = {}) => ({
    gradefordisplay: null,
    gradeddate: 9,
    grade: { id: 77, attemptnumber: 0, grade: '85', ...grade },
    plugins: [comments(value)],
  });
  interface Work {
    text?: string;
    feedback?: string;
    grade?: string;
    graded_at?: string;
    next_cursor?: string;
    note?: string;
    previous_attempts?: { text: string; grade: string; graded_at: string }[];
  }
  const read = (status: object, input: object = {}, responses: Responses = {}) =>
    run<Work>(
      'moodle_get_submission',
      input,
      site({}, { mod_assign_get_submission_status: status, ...responses }),
    );

  it('gives a long text and then long feedback under one cursor', async () => {
    const [work, words] = ['work '.repeat(9_000), 'good '.repeat(9_000)];
    const status = {
      lastattempt: { ...LAST, submission: submission('submitted', text(`<p>${work}</p>`)) },
      feedback: feedbackOf(`<p>${words}</p>`),
    };
    const seen = { text: '', feedback: '' };
    let cursor: string | undefined;
    do {
      const part = await read(status, { cursor });
      seen.text += part.text ?? '';
      seen.feedback += part.feedback ?? '';
      cursor = part.next_cursor;
    } while (cursor);
    assert.deepEqual(seen, { text: work.trim(), feedback: words.trim() });
  });

  it('shortens earlier attempts, and gives one in full when asked', async () => {
    const long = 'word '.repeat(9_000).trim();
    const status = {
      lastattempt: { ...LAST, submission: { ...submission('reopened'), attemptnumber: 1 } },
      // The gradebook still has the date of the first attempt.
      feedback: feedbackOf('', { grade: '-1' }),
      previousattempts: [
        {
          attemptnumber: 0,
          submission: submission('submitted', text(`<p>${long}</p>`)),
          grade: { id: 70, grade: '40', timemodified: 5 },
        },
      ],
    };
    const latest = await read(status);
    assert.equal(latest.graded_at, undefined);
    assert.equal(latest.previous_attempts?.[0]?.graded_at, '1970-01-01T00:00:05.000Z');
    assert.ok((latest.previous_attempts[0]?.text.length ?? 0) < long.length);
    const first = await read(status, { attempt: 1 });
    assert.equal(first.grade, '40 / 100');
    assert.ok(first.text && first.next_cursor && !first.previous_attempts);
    await assert.rejects(read(status, { attempt: 3 }), says(/no attempt 3; the latest is 2/));
  });

  it('shows the grade that is stored when the gradebook has none to show', async () => {
    const lastattempt = { ...LAST, submission: submission('submitted') };
    const { grade } = await read({ lastattempt, feedback: feedbackOf('') }, { user_id: 6 });
    assert.equal(grade, '85 / 100');
  });

  it('says that the choices on a rubric exist when Moodle hides them', async () => {
    const lastattempt = { ...LAST, submission: submission('submitted') };
    const { note } = await read(
      { lastattempt, feedback: feedbackOf('') },
      { user_id: 6 },
      {
        core_grading_get_definitions: RUBRIC,
        core_grading_get_gradingform_instances: () => {
          throw new MoodleError('permission', 'No');
        },
      },
    );
    assert.match(note ?? '', /each criterion is recorded, but Moodle does not show it/);
  });

  it('gives a long text in parts', async () => {
    const long = `<p>${'word '.repeat(20_000)}</p>`;
    const ctx = site({}, own({ submission: submission('submitted', text(long)) }));
    const read = (cursor?: string) =>
      run<{ text?: string; next_cursor?: string }>(
        'moodle_get_submission',
        { user_id: 6, cursor },
        ctx,
      );
    const first = await read();
    assert.ok(JSON.stringify(first).length < ctx.maxResultChars);
    assert.ok(first.text && first.next_cursor);
    const second = await read(first.next_cursor);
    assert.ok(second.text && second.next_cursor);
    assert.notEqual(second.next_cursor, first.next_cursor);
  });
});
