import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { toolset } from '../../src/tools/toolsets/forums.ts';
import type { Activity } from './assessment-course.ts';
import { createActivity, createCourse } from './assessment-course.ts';
import { manifest } from './manifest.ts';
import { personasOf } from './personas.ts';
import { deleteCourse, moodle } from './site.ts';

const { refusal, use } = personasOf(toolset);

interface Listing {
  forum: { cmid: number; type: string };
  items: { discussion_id: number; subject: string; author: string; replies: number }[];
  next_cursor?: string;
  not_readable?: number;
}

interface Discussion {
  subject: string;
  items: { post_id: number; reply_to?: number; author: string; message: string; private?: true }[];
}

const SEPARATE_GROUPS = 1;

let courseId = 0;

before(async () => {
  courseId = await createCourse('forums');
});

after(() => deleteCourse(courseId));

const newForum = (name: string, options: Record<string, number> = {}): Promise<Activity> =>
  createActivity(courseId, 'forum', name, { type: 'general', ...options });

const start = async (persona: 'teacher1' | 'student1' | 'student2', input: object) =>
  (await use<{ discussion_id: number }>(persona, 'moodle_create_discussion', input)).discussion_id;

test('a teacher announces something and a student reads it', async () => {
  const id = await start('teacher1', {
    course_id: courseId,
    subject: 'Lab & lecture',
    message: 'No lab on <Friday>.\n\nSee you Monday.',
  });
  const announcements = { course_id: courseId };
  const listing = await use<Listing>('student1', 'moodle_list_discussions', announcements);
  assert.equal(listing.forum.type, 'news');
  assert.deepEqual(
    listing.items.map((item) => [item.discussion_id, item.subject, item.author, item.replies]),
    [[id, 'Lab & lecture', 'Teacher Example 1', 0]],
  );
  const read = await use<Discussion>('student1', 'moodle_read_discussion', { discussion_id: id });
  assert.equal(read.subject, 'Lab & lecture');
  assert.equal(read.items[0]?.message, 'No lab on <Friday>.\n\nSee you Monday.');
});

test('a student may not announce', async () => {
  const input = { course_id: courseId, subject: 'Party', message: 'At mine' };
  assert.match(
    await refusal('student1', 'moodle_create_discussion', input),
    /may not start a discussion in the forum "Announcements"/,
  );
});

test('students discuss, and only teachers can answer privately', async () => {
  const { cmid } = await newForum('Questions');
  const id = await start('student1', { cmid, subject: 'Help', message: 'How?' });
  const read = (persona: 'student1' | 'student2') =>
    use<Discussion>(persona, 'moodle_read_discussion', { discussion_id: id });
  const [question] = (await read('student2')).items;
  assert.ok(question);
  const reply = { post_id: question.post_id, message: 'Like this' };

  assert.match(
    await refusal('student2', 'moodle_reply_to_post', { ...reply, private: true }),
    /may not reply privately/,
  );
  assert.equal((await read('student2')).items.length, 1);

  await use('student2', 'moodle_reply_to_post', reply);
  const secret = { ...reply, message: 'Your grade', private: true };
  const sent = await use<{ private: boolean }>('teacher1', 'moodle_reply_to_post', secret);
  assert.equal(sent.private, true);

  const messages = async (persona: 'student1' | 'student2') =>
    (await read(persona)).items.map(({ message }) => message);
  assert.deepEqual(await messages('student1'), ['How?', 'Like this', 'Your grade']);
  assert.deepEqual(await messages('student2'), ['How?', 'Like this']);
});

test('somebody outside the course reads and posts nothing', async () => {
  const { cmid } = await newForum('Closed');
  const id = await start('teacher1', { cmid, subject: 'Inside', message: 'Hello' });
  const { items } = await use<Discussion>('teacher1', 'moodle_read_discussion', {
    discussion_id: id,
  });
  const postId = items[0]?.post_id;
  await refusal('student3', 'moodle_list_discussions', { cmid });
  await refusal('student3', 'moodle_read_discussion', { discussion_id: id });
  await refusal('student3', 'moodle_create_discussion', { cmid, subject: 'x', message: 'x' });
  await refusal('student3', 'moodle_reply_to_post', { post_id: postId, message: 'x' });
});

test('with separate groups a post reaches everyone or the chosen group', async () => {
  const groups = await moodle<{ id: number }[]>('admin', 'core_group_create_groups', {
    groups: ['Red', 'Blue'].map((name) => ({ courseid: courseId, name, description: '' })),
  });
  const [red, blue] = groups.map(({ id }) => id);
  assert.ok(red && blue);
  await moodle('admin', 'core_group_add_group_members', {
    members: [
      { groupid: red, userid: manifest.users.student1 },
      { groupid: blue, userid: manifest.users.student2 },
    ],
  });
  const { cmid } = await newForum('Groups', { groupmode: SEPARATE_GROUPS });
  await start('teacher1', { cmid, subject: 'For all', message: 'x' });
  await start('teacher1', { cmid, subject: 'For red', message: 'x', group_id: red });
  await start('student2', { cmid, subject: 'From blue', message: 'x' });

  const subjects = async (persona: 'student1' | 'student2') => {
    const { items } = await use<Listing>(persona, 'moodle_list_discussions', { cmid });
    return items.map(({ subject }) => subject).sort();
  };
  assert.deepEqual(await subjects('student1'), ['For all', 'For red']);
  assert.deepEqual(await subjects('student2'), ['For all', 'From blue']);
  assert.match(
    await refusal('student2', 'moodle_create_discussion', {
      cmid,
      subject: 'x',
      message: 'x',
      group_id: red,
    }),
    /cannot post for group/,
  );
});

test('paging returns every discussion once', async () => {
  const { cmid } = await newForum('Busy');
  const expected = Array.from({ length: 23 }, (_, i) => `Topic ${i}`);
  for (const subject of expected) await start('teacher1', { cmid, subject, message: 'x' });
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const listing: Listing = await use('student1', 'moodle_list_discussions', { cmid, cursor });
    seen.push(...listing.items.map(({ subject }) => subject));
    cursor = listing.next_cursor;
  } while (cursor);
  assert.deepEqual(seen.sort(), expected.sort());
});

test('says so when a discussion does not exist', async () => {
  const answer = await refusal('teacher1', 'moodle_read_discussion', { discussion_id: 99999999 });
  assert.match(answer, /not a post_id/);
});
