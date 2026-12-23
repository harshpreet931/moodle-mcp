import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { manifest } from './manifest.ts';
import { createCourse, toolsOf } from './reading-course.ts';
import type { Result } from './reading-course.ts';
import { deleteCourse, transportOf } from './site.ts';

type Rows = Record<string, unknown>[];
type Tools = Awaited<ReturnType<typeof toolsOf>>;

const COMPOSE = fileURLToPath(new URL('../../docker/compose.yml', import.meta.url));
const NEXT_YEAR = Math.floor(Date.now() / 1000) + 365 * 86_400;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0]);

const shortname = `CT_courses_${Date.now()}`;
const teacher = transportOf('teacher1');

async function createActivity(
  courseid: number,
  modname: string,
  name: string,
  { visible = true, intro = '', ...options }: Result = {},
): Promise<{ cmid: number; instance: number }> {
  const settings = Object.entries(options).map(([key, value]) => ({
    name: key,
    value: String(value),
  }));
  return (await teacher.call('local_mcpbridge_create_activity', {
    courseid,
    sectionnum: 1,
    modname,
    name,
    intro,
    visible,
    ...(settings.length > 0 && { options: settings }),
  })) as { cmid: number; instance: number };
}

async function uploadDraft(name: string, data: Uint8Array): Promise<number> {
  return (await teacher.upload({ name, data })).itemId;
}

/** No web service writes the chapters of a book. */
async function addChapters(bookId: number): Promise<void> {
  const sql = `insert into mdl_book_chapters (bookid, pagenum, subchapter, title, content, contentformat, hidden)
    values (${bookId}, 1, 0, 'First', '<p>Once <b>upon</b></p>', 1, 0),
           (${bookId}, 2, 1, 'Secret', '<p>Hidden</p>', 1, 1)`;
  const psql = ['exec', '-T', 'db', 'psql', '-U', 'moodle', '-c', sql];
  await promisify(execFile)('docker', ['compose', '-f', COMPOSE, ...psql]);
}

describe('courses', () => {
  let courseId: number;
  let filesRoot: string;
  let asTeacher: Tools;
  let asStudent: Tools;
  let asOutsider: Tools;
  const cmids: Record<string, number> = {};

  before(async () => {
    filesRoot = await mkdtemp(join(tmpdir(), 'moodle-mcp-'));
    [asTeacher, asStudent, asOutsider] = await Promise.all([
      toolsOf('teacher1', filesRoot),
      toolsOf('student1', filesRoot),
      toolsOf('student3'),
    ]);
    courseId = await createCourse(shortname);
    const text = await uploadDraft('notes.txt', new TextEncoder().encode('Résumé of week 1'));
    const image = await uploadDraft('picture.png', PNG);
    const add = async (key: string, modname: string, options: Result) => {
      const created = await createActivity(courseId, modname, `My ${key}`, options);
      cmids[key] = created.cmid;
      return created;
    };
    await add('page', 'page', { page: '<h2>Hello</h2><p>World</p>', intro: '<p>Short</p>' });
    await addChapters((await add('book', 'book', {})).instance);
    await add('label', 'label', { intro: '<p>Read <i>this</i> first</p>' });
    await add('url', 'url', { externalurl: 'https://example.org/reading' });
    await add('resource', 'resource', { files: text });
    await add('folder', 'folder', { files: image });
    await add('assign', 'assign', { duedate: NEXT_YEAR, intro: '<p>Write</p>' });
    await add('manual', 'page', { page: 'x', completion: 1 });
    await add('hidden', 'page', { page: 'x', visible: false });
    await add('later', 'page', {
      page: 'x',
      availabilityconditionsjson: JSON.stringify({
        op: '&',
        c: [{ type: 'date', d: '>=', t: NEXT_YEAR }],
        showc: [true],
      }),
    });
  });

  after(async () => {
    if (courseId) await deleteCourse(courseId);
    await rm(filesRoot, { recursive: true, force: true });
  });

  const read = (tools: Tools, key: string, input: Result = {}) =>
    tools.use('moodle_read_activity', { cmid: cmids[key], ...input });

  it('lists a course for its student, and for others only with scope "all"', async () => {
    const mine = await asStudent.use('moodle_list_courses', { query: shortname });
    const [course, ...others] = mine.items as Rows;
    assert.equal(course?.id, courseId);
    assert.equal(course?.name, `Reading & testing ${shortname}`);
    assert.deepEqual(others, []);

    const none = await asOutsider.use('moodle_list_courses', { query: shortname });
    assert.match(String(none.note), /Try scope "all"/);
    const all = await asOutsider.use('moodle_list_courses', { scope: 'all', query: shortname });
    assert.deepEqual((all.items as Rows)[0]?.teachers, ['Teacher Example 1']);
    assert.equal(all.total, 1);
  });

  it('includes the course among all enrolled ones', async () => {
    const { items } = await asStudent.use('moodle_list_courses', {});
    assert.ok((items as Rows).some(({ id }) => id === courseId));
  });

  it('outlines the course as each person sees it', async () => {
    const outline = await asTeacher.use('moodle_get_course', { course_id: courseId });
    const byId = new Map((outline.items as Rows).map((item) => [item.cmid, item]));
    assert.equal(byId.get(cmids.hidden)?.hidden, true);
    assert.deepEqual(byId.get(cmids.assign)?.dates, {
      duedate: new Date(NEXT_YEAR * 1000).toISOString(),
    });
    assert.deepEqual(byId.get(cmids.manual)?.completion, { tracking: 'manual' });
    assert.match(String((outline.course as Result).summary), /\*\*reading\*\*/);

    const seen = await asStudent.use('moodle_get_course', { course_id: courseId });
    const forStudent = new Map((seen.items as Rows).map((item) => [item.cmid, item]));
    assert.equal(forStudent.has(cmids.hidden), false);
    assert.deepEqual(forStudent.get(cmids.manual)?.completion, {
      tracking: 'manual',
      status: 'incomplete',
    });
    assert.equal(forStudent.get(cmids.later)?.locked, true);
    assert.match(String(forStudent.get(cmids.later)?.restriction), /Available from/);
  });

  it('gives one section, and only the public description to an outsider', async () => {
    const general = await asStudent.use('moodle_get_course', { course_id: courseId, section: 0 });
    assert.equal((general.sections as Rows).length, 1);
    // Moodle adds an announcements forum to a new course.
    assert.deepEqual(
      (general.items as Rows).map(({ type }) => type),
      ['forum'],
    );
    const missing = { course_id: courseId, section: 77 };
    assert.match(await asStudent.refusal('moodle_get_course', missing), /no section 77/);
    const outside = await asOutsider.use('moodle_get_course', { course_id: courseId });
    assert.match(String(outside.note), /cannot enter/);
    assert.match(
      await asStudent.refusal('moodle_get_course', { course_id: 99_999_999 }),
      /no course/,
    );
  });

  it('reads a page, a label, a link and a text file', async () => {
    const page = await read(asStudent, 'page');
    assert.equal(page.text, '## Hello\n\nWorld');
    assert.equal(page.description, 'Short');
    assert.equal((await read(asStudent, 'label')).text, 'Read _this_ first');
    assert.equal((await read(asStudent, 'url')).link, 'https://example.org/reading');
    assert.equal((await read(asStudent, 'resource')).text, 'Résumé of week 1');
  });

  it('reads a book, with hidden chapters only for the teacher', async () => {
    const { chapters } = await read(asStudent, 'book');
    assert.deepEqual(
      (chapters as Rows).map(({ title }) => title),
      ['First'],
    );
    const { chapters: all } = await read(asTeacher, 'book');
    assert.deepEqual(
      (all as Rows).map(({ title, hidden }) => [title, hidden]),
      [
        ['First', undefined],
        ['Secret', true],
      ],
    );
    const [first, secret] = all as { chapter_id: number }[];
    const chapter = await read(asStudent, 'book', { chapter_id: first?.chapter_id });
    assert.match(String(chapter.text), /Once \*\*upon\*\*/);
    const forbidden = { cmid: cmids.book, chapter_id: secret?.chapter_id };
    assert.match(await asStudent.refusal('moodle_read_activity', forbidden), /no chapter/);
  });

  it('describes an assignment, and refuses hidden and restricted activities', async () => {
    const assign = await read(asStudent, 'assign');
    assert.equal(assign.description, 'Write');
    assert.ok((assign.dates as Result).duedate);
    for (const key of ['hidden', 'later']) {
      const told = await asStudent.refusal('moodle_read_activity', { cmid: cmids[key] });
      assert.match(told, /hidden or restricted/);
    }
  });

  it('saves a file that is not text, and explains when it cannot', async () => {
    const [picture] = (await read(asStudent, 'folder')).files as { name: string; url: string }[];
    assert.equal(picture?.name, 'picture.png');
    const saved = await asStudent.use('moodle_read_file', { url: picture?.url });
    assert.deepEqual(new Uint8Array(await readFile(String(saved.saved_to))), PNG);

    const withoutFiles = await toolsOf('student1');
    assert.ok(!withoutFiles.names.includes('moodle_upload_file'));
    const explained = await withoutFiles.use('moodle_read_file', { url: picture?.url });
    assert.match(String(explained.note), /files-root/);
  });

  it('refuses files of a course one is not in, and of other sites', async () => {
    const [notes] = (await read(asStudent, 'resource')).files as { url: string }[];
    await asOutsider.refusal('moodle_read_file', { url: notes?.url });
    const elsewhere = { url: 'https://example.org/pluginfile.php/1/a' };
    assert.match(await asStudent.refusal('moodle_read_file', elsewhere), /not the URL of a file/);
  });

  it('uploads files into one private draft area', async () => {
    await writeFile(join(filesRoot, 'essay.txt'), 'My essay');
    await writeFile(join(filesRoot, 'data.csv'), 'a,b');
    const first = await asStudent.use('moodle_upload_file', { path: 'essay.txt' });
    assert.equal(first.filename, 'essay.txt');
    const second = { path: 'data.csv', draft_item_id: first.draft_item_id };
    const added = await asStudent.use('moodle_upload_file', second);
    assert.equal(added.draft_item_id, first.draft_item_id);
    const { files } = (await transportOf('student1').call('core_files_get_files', {
      contextid: -1,
      contextlevel: 'user',
      instanceid: manifest.users.student1,
      component: 'user',
      filearea: 'draft',
      itemid: first.draft_item_id,
      filepath: '/',
      filename: '',
    })) as { files: { filename: string }[] };
    assert.deepEqual(files.map(({ filename }) => filename).sort(), ['data.csv', 'essay.txt']);
    const outside = await asStudent.refusal('moodle_upload_file', { path: '../../etc/passwd' });
    assert.match(outside, /no file/);
  });
});
