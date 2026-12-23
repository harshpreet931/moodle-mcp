import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/courses.ts';
import { textPart } from '../../../src/tools/shared/text-part.ts';
import { decodeText } from '../../../src/tools/toolsets/courses-text.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext, fakeSite, NO_PLAN } from '../../support/fakes.ts';

type Result = Record<string, unknown>;
type Rows = Record<string, unknown>[];

function toolNamed(name: string) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool);
  return tool;
}

/** What a client receives. */
async function run(name: string, input: Result, ctx: ToolContext): Promise<Result> {
  const tool = toolNamed(name);
  assert.ok(tool.risk === 'read');
  const output = tool.output.parse(await tool.run(tool.input.parse(input), ctx));
  return JSON.parse(JSON.stringify(output)) as Result;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const file = (over: Result): Result => ({
  type: 'file',
  filename: 'a.txt',
  filepath: '/',
  filesize: 3,
  fileurl: 'https://moodle.example/pluginfile.php/1/a.txt',
  ...over,
});

const module = (over: Result): Result => ({
  id: 17,
  name: 'Essay',
  modname: 'assign',
  visible: 1,
  visibleoncoursepage: 1,
  uservisible: true,
  dates: [],
  ...over,
});

const section = (over: Result): Result => ({
  id: 100,
  section: 0,
  name: 'General',
  summary: '',
  visible: 1,
  uservisible: true,
  modules: [],
  ...over,
});

const course = {
  id: 2,
  fullname: 'Tests &amp; proofs',
  shortname: 'T1',
  categoryname: 'Maths',
  summary: '<p>All <b>about</b> it</p>',
  contacts: [{ fullname: 'Ada Lovelace' }],
};

const enrolled = (id: number): Result => ({
  id,
  fullname: `Course ${id}`,
  shortname: `C${id}`,
  visible: true,
  startdate: 0,
  enddate: 0,
  hasprogress: false,
  progress: 0,
  courseimage: 'data:image/svg+xml;base64,AAAA',
});

const TIMELINE = 'core_course_get_enrolled_courses_by_timeline_classification';

test('list_courses pages through enrolled courses without the images', async () => {
  const ctx = fakeContext({
    [TIMELINE]: ({ offset }: { offset: number }) => ({
      courses: Array.from({ length: offset ? 1 : 51 }, (_, index) => enrolled(offset + index + 1)),
    }),
  });
  const first = await run('moodle_list_courses', {}, ctx);
  assert.equal((first.items as Rows).length, 50);
  assert.deepEqual((first.items as Rows)[0], { id: 1, name: 'Course 1', short_name: 'C1' });
  assert.equal(first.next_cursor, '50');
  const second = await run('moodle_list_courses', { cursor: '50' }, ctx);
  assert.deepEqual(second, { items: [{ id: 51, name: 'Course 51', short_name: 'C51' }] });
  assert.equal(ctx.reads[0]?.args.classification, 'allincludinghidden');
});

test('list_courses says what to try when somebody is enrolled in nothing', async () => {
  const ctx = fakeContext({ [TIMELINE]: { courses: [] } });
  const result = await run('moodle_list_courses', { query: 'algebra' }, ctx);
  assert.match(String(result.note), /algebra.*Try scope "all"/);
  assert.equal(ctx.reads[0]?.args.searchvalue, 'algebra');
});

test('list_courses continues a site search in the middle of a page of Moodle', async () => {
  const ctx = fakeContext({
    core_course_search_courses: {
      total: 53,
      courses: [1, 2, 3].map((id) => ({ ...course, id })),
    },
  });
  const result = await run('moodle_list_courses', { scope: 'all', cursor: '51' }, ctx);
  assert.deepEqual(
    (result.items as Rows).map(({ id }) => id),
    [2, 3],
  );
  assert.equal(result.next_cursor, undefined);
  assert.equal(result.total, 53);
  assert.equal(ctx.reads[0]?.args.page, 1);
});

const inCourse = (sections: Result[]) =>
  fakeContext({
    core_course_get_courses_by_field: { courses: [{ ...course, visible: 1, startdate: 86_400 }] },
    core_course_get_contents: sections,
  });

test('get_course shows dates, visibility, restrictions and completion', async () => {
  const ctx = inCourse([
    section({
      modules: [
        module({
          dates: [{ label: 'Due:', timestamp: 86_400, dataid: 'duedate' }],
          visible: 0,
          completiondata: {
            state: 0,
            isautomatic: true,
            istrackeduser: true,
            details: [
              { rulevalue: { status: 1, description: 'View' } },
              { rulevalue: { status: 0, description: 'Make a submission' } },
            ],
          },
        }),
        module({
          id: 18,
          name: 'Later',
          uservisible: false,
          availabilityinfo: 'Available from <strong>1 May</strong>',
          visibleoncoursepage: 0,
          completiondata: { state: 0, isautomatic: false, istrackeduser: false, details: [] },
        }),
      ],
    }),
  ]);
  const result = await run('moodle_get_course', { course_id: 2 }, ctx);
  assert.deepEqual(result, {
    course: {
      id: 2,
      name: 'Tests & proofs',
      short_name: 'T1',
      category: 'Maths',
      url: 'https://moodle.example/course/view.php?id=2',
      starts: '1970-01-02T00:00:00.000Z',
      teachers: ['Ada Lovelace'],
      summary: 'All **about** it',
    },
    sections: [{ number: 0, name: 'General' }],
    items: [
      {
        cmid: 17,
        name: 'Essay',
        type: 'assign',
        section: 0,
        hidden: true,
        dates: { duedate: '1970-01-02T00:00:00.000Z' },
        completion: {
          tracking: 'automatic',
          status: 'incomplete',
          still_to_do: ['Make a submission'],
        },
      },
      {
        cmid: 18,
        name: 'Later',
        type: 'assign',
        section: 0,
        locked: true,
        unlisted: true,
        restriction: 'Available from **1 May**',
        completion: { tracking: 'manual' },
      },
    ],
    total: 2,
  });
});

test('get_course connects a subsection to the section it contains', async () => {
  const ctx = inCourse([
    section({ modules: [module({ modname: 'subsection', customdata: '{"sectionid":"112"}' })] }),
    section({ id: 112, section: 5, name: 'Extra' }),
  ]);
  const { items } = await run('moodle_get_course', { course_id: 2 }, ctx);
  assert.equal((items as Rows)[0]?.contains_section, 5);
});

test('get_course gives a very large course in parts, each activity once', async () => {
  const ids = Array.from({ length: 400 }, (_, index) => index + 1);
  const ctx = inCourse([
    section({ modules: ids.map((id) => module({ id, name: `Activity number ${id}` })) }),
  ]);
  const seen: unknown[] = [];
  let cursor: string | undefined;
  do {
    const part = await run('moodle_get_course', { course_id: 2, cursor }, ctx);
    assert.ok(JSON.stringify(part).length <= ctx.maxResultChars);
    assert.equal(part.sections !== undefined, seen.length === 0);
    seen.push(...(part.items as Rows).map(({ cmid }) => cmid));
    cursor = part.next_cursor as string | undefined;
  } while (cursor);
  assert.deepEqual(seen, ids);
});

test('get_course gives a section introduction only for the section asked for', async () => {
  const ctx = inCourse([section({ section: 3, summary: '<p>Week three</p>' })]);
  const all = await run('moodle_get_course', { course_id: 2 }, ctx);
  assert.equal((all.sections as Rows)[0]?.summary, undefined);
  const one = await run('moodle_get_course', { course_id: 2, section: 3 }, ctx);
  assert.equal((one.sections as Rows)[0]?.summary, 'Week three');
  assert.deepEqual(ctx.reads.at(-1)?.args.options, [
    { name: 'excludecontents', value: '1' },
    { name: 'sectionnumber', value: '3' },
  ]);
  await assert.rejects(
    run('moodle_get_course', { course_id: 2, section: 9 }, inCourse([])),
    /no section 9/,
  );
});

test('get_course describes a course that cannot be entered, and refuses an unknown one', async () => {
  const outside = fakeContext({ core_course_get_courses_by_field: { courses: [course] } });
  const result = await run('moodle_get_course', { course_id: 2 }, outside);
  assert.match(String(result.note), /cannot enter/);
  assert.deepEqual(result.items, []);
  const nowhere = fakeContext({ core_course_get_courses_by_field: { courses: [] } });
  await assert.rejects(run('moodle_get_course', { course_id: 9 }, nowhere), /no course 9/);
});

function withActivity(
  modname: string,
  over: Result,
  downloads: Record<string, string> = {},
  context: Partial<ToolContext> = {},
) {
  return fakeContext(
    {
      core_course_get_course_module: {
        cm: { course: 2, modname, name: 'It', intro: '<p>Read <i>this</i></p>' },
      },
      core_course_get_contents: [section({ modules: [module({ modname, ...over })] })],
    },
    {
      download: async (url) => {
        const text = downloads[url];
        assert.ok(text !== undefined, `unexpected download of ${url}`);
        const mimeType = url.endsWith('.html') ? 'text/html' : 'text/plain';
        return { filename: url.split('/').at(-1) ?? '', mimeType, data: bytes(text) };
      },
      ...context,
    },
  );
}

test('read_activity gives a page as Markdown with links that work', async () => {
  const index = 'https://moodle.example/pluginfile.php/5/index.html';
  const image = 'https://moodle.example/pluginfile.php/5/0/a%20b.png';
  const ctx = withActivity(
    'page',
    {
      contents: [
        file({ filename: 'index.html', fileurl: 'https://moodle.example/attached.html' }),
        file({ filename: 'a b.png', fileurl: image }),
        file({ filename: 'index.html', fileurl: index }),
      ],
    },
    { [index]: '<h2>Title</h2><img src="a%20b.png" alt="x"><a href="https://e.org/">e</a>' },
  );
  const result = await run('moodle_read_activity', { cmid: 17 }, ctx);
  assert.equal(result.text, `## Title\n\n![x](${image})[e](https://e.org/)`);
  assert.equal(result.description, 'Read _this_');
});

const book = {
  contents: [
    file({
      type: 'content',
      filename: 'structure',
      fileurl: null,
      content: JSON.stringify([
        {
          title: 'One &amp; only',
          href: '31/index.html',
          level: 0,
          hidden: '0',
          subitems: [
            { title: 'Inner', href: '32/index.html', level: 1, hidden: '1', subitems: [] },
          ],
        },
      ]),
    }),
    file({ filename: 'index.html', filepath: '/31/', fileurl: 'https://m/31/index.html' }),
    file({ filename: 'index.html', filepath: '/32/', fileurl: 'https://m/32/index.html' }),
  ],
};

test('read_activity lists the chapters of a book and reads one', async () => {
  const ctx = withActivity('book', book, { 'https://m/32/index.html': '<p>Deep</p>' });
  const contents = await run('moodle_read_activity', { cmid: 17 }, ctx);
  assert.deepEqual(contents.chapters, [
    { chapter_id: 31, title: 'One & only' },
    { chapter_id: 32, title: 'Inner', subchapter: true, hidden: true },
  ]);
  const chapter = await run('moodle_read_activity', { cmid: 17, chapter_id: 32 }, ctx);
  assert.equal(chapter.text, 'Deep');
  await assert.rejects(
    run('moodle_read_activity', { cmid: 17, chapter_id: 99 }, ctx),
    /no chapter 99/,
  );
});

test('read_activity refuses a chapter of something that is not a book', async () => {
  const ctx = withActivity('page', {});
  await assert.rejects(
    run('moodle_read_activity', { cmid: 17, chapter_id: 1 }, ctx),
    /a page, not a book/,
  );
});

test('read_activity gives labels, links, text files and folders', async () => {
  const label = await run('moodle_read_activity', { cmid: 17 }, withActivity('label', {}));
  assert.equal(label.text, 'Read _this_');
  assert.equal(label.description, undefined);

  const target = file({ type: 'url', fileurl: 'https://example.org/a?b=1' });
  const url = withActivity('url', { contents: [target] });
  const link = await run('moodle_read_activity', { cmid: 17 }, url);
  assert.equal(link.link, 'https://example.org/a?b=1');
  const unknown = await run('moodle_read_activity', { cmid: 17 }, withActivity('url', {}));
  assert.match(String(unknown.note), /did not give the target of this link/);

  const notes = file({ mimetype: 'text/plain', fileurl: 'https://m/a.txt' });
  const resource = withActivity('resource', { contents: [notes] }, { 'https://m/a.txt': 'Hello' });
  const text = await run('moodle_read_activity', { cmid: 17 }, resource);
  assert.equal(text.text, 'Hello');

  const slides = file({ filename: 's.pdf', mimetype: 'application/pdf', filepath: '/week 1/' });
  const pdf = withActivity('resource', { contents: [slides] });
  const listed = await run('moodle_read_activity', { cmid: 17 }, pdf);
  assert.equal(listed.text, undefined);
  assert.equal((listed.files as Rows)[0]?.folder, '/week 1/');

  const many = Array.from({ length: 300 }, (_, index) => file({ filename: `${index}.txt` }));
  const folder = withActivity('folder', { contents: many });
  const first = await run('moodle_read_activity', { cmid: 17 }, folder);
  const shown = (first.files as Rows).length;
  assert.ok(shown < 300);
  assert.equal(first.next_cursor, String(shown));
});

test('read_activity finds the description on versions of Moodle that keep it elsewhere', async () => {
  const describe = async (modname: string, answers: Result, over: Result = {}) => {
    const ctx = fakeContext({
      core_course_get_course_module: { cm: { course: 2, modname, name: 'It' } },
      core_course_get_contents: [section({ modules: [module({ modname, ...over })] })],
      ...answers,
    });
    return run('moodle_read_activity', { cmid: 17 }, ctx);
  };
  const row = { coursemodule: 17, intro: '<b>Do</b> it' };
  const other = { coursemodule: 18, intro: 'Other' };

  const choice = { choices: [other, row], warnings: [] };
  const listed = await describe('choice', { mod_choice_get_choices_by_courses: choice });
  assert.equal(listed.description, '**Do** it');
  const bare = await describe('forum', { mod_forum_get_forums_by_courses: [{ ...row, cmid: 17 }] });
  assert.equal(bare.description, '**Do** it');
  const courses = [{ assignments: [{ cmid: 17, intro: 'Write' }] }];
  const assign = await describe('assign', { mod_assign_get_assignments: { courses } });
  assert.equal(assign.description, 'Write');
  const label = await describe('label', {}, { description: '<p>Hello</p>' });
  assert.equal(label.text, 'Hello');

  const unknown = await describe('survey', {});
  assert.equal(unknown.description, undefined);
  assert.match(String(unknown.note), /description/);
  assert.equal((await describe('subsection', {})).note, undefined);
});

test('read_activity names only tools this server has', async () => {
  const everything = await run('moodle_read_activity', { cmid: 17 }, withActivity('assign', {}));
  assert.deepEqual(everything.continue_with, ['moodle_get_submission', 'moodle_list_submissions']);
  const hidden = [{ tool: 'moodle_find_functions', reason: 'toolset' as const }];
  const ctx = withActivity(
    'glossary',
    {},
    {},
    { surface: { access: 'read', toolsets: [], hidden, missingFunctions: {} } },
  );
  const alone = await run('moodle_read_activity', { cmid: 17 }, ctx);
  assert.equal(alone.continue_with, undefined);
});

const download = (mimeType: string, data: Uint8Array, over: Partial<ToolContext> = {}) =>
  fakeContext({}, { download: async () => ({ filename: 'f', mimeType, data }), ...over });

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1]);

test('read_file shows text and saves or explains other files', async () => {
  const input = { url: 'https://moodle.example/pluginfile.php/1/f' };
  const html = await run('moodle_read_file', input, download('text/html', bytes('<b>Hi</b>')));
  assert.equal(html.text, '**Hi**');

  const explained = await run('moodle_read_file', input, download('image/png', PNG));
  assert.match(String(explained.note), /files-root/);

  const saveFile = async (name: string) => ({ path: `/files/${name}` });
  const saved = await run('moodle_read_file', input, download('image/png', PNG, { saveFile }));
  assert.deepEqual(saved, { filename: 'f', mime_type: 'image/png', size: 6, saved_to: '/files/f' });
});

test('text is recognised by its content, whatever the declared type', () => {
  const decode = (mimeType: string, data: Uint8Array) =>
    decodeText({ filename: 'f', mimeType, data });
  assert.equal(decode('application/octet-stream', bytes('print("é")')), 'print("é")');
  assert.equal(decode('text/plain', new Uint8Array([0x63, 0xe9])), 'cé');
  assert.equal(decode('text/plain', new Uint8Array([0xff, 0xfe, 0x68, 0])), 'h');
  assert.equal(decode('application/zip', new Uint8Array([0x50, 0x4b, 0xe9])), undefined);
  assert.equal(decode('application/pdf', bytes('%PDF-1.4')), undefined);
  assert.equal(decode('image/png', PNG), undefined);
});

test('a long text comes in parts that fit and join up again', () => {
  const text = '"quoted"\n'.repeat(900) + '\u{1F600}'.repeat(3_000);
  let joined = '';
  let cursor: string | undefined;
  do {
    const part = textPart(text, cursor, 2_000);
    assert.ok(JSON.stringify(part).length <= 2_000);
    assert.ok(part.text.isWellFormed());
    joined += part.text;
    cursor = part.next_cursor;
  } while (cursor);
  assert.equal(joined, text);
});

test('upload_file plans one upload and reports the draft id', async () => {
  const tool = toolNamed('moodle_upload_file');
  assert.ok(tool.risk !== 'read');
  assert.equal(tool.needsFilesRoot, true);
  const ctx = fakeContext({});
  const plan = await tool.plan({ path: 'essay.pdf' }, ctx);
  assert.deepEqual(plan.calls, [{ upload: { path: 'essay.pdf' } }]);
  assert.match(plan.summary, /"essay.pdf".*Nobody else/);
  const further = await tool.plan({ path: 'b.pdf', draft_item_id: 8 }, ctx);
  assert.deepEqual(further.calls, [{ upload: { path: 'b.pdf', itemId: 8 } }]);
  assert.deepEqual(
    await tool.report([{ itemId: 8, filename: 'b.pdf', size: 3 }], {}, ctx, NO_PLAN),
    {
      draft_item_id: 8,
      filename: 'b.pdf',
      size: 3,
    },
  );
  const forbidden = fakeContext({}, { site: fakeSite({ canUpload: false }) });
  await assert.rejects(tool.plan({ path: 'a' }, forbidden), /may not upload/);
});
