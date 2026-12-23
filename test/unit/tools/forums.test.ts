import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CRASH, MoodleError } from '../../../src/moodle/types.ts';
import { toolset } from '../../../src/tools/toolsets/forums.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';

const [list, read, create, reply] = toolset.tools;
assert.ok(list?.risk === 'read' && read?.risk === 'read');
assert.ok(create?.risk === 'write' && reply?.risk === 'write');

const forumRow = (over = {}) => ({
  id: 7,
  cmid: 29,
  name: 'Q &amp; A',
  type: 'general',
  forcesubscribe: 2,
  ...over,
});
const news = forumRow({ id: 8, cmid: 30, name: 'Announcements', type: 'news', forcesubscribe: 1 });

const forum = {
  core_course_get_course_module: {
    cm: { id: 29, course: 2, instance: 7, modname: 'forum', name: 'Q &amp; A' },
  },
  mod_forum_get_forums_by_courses: [forumRow(), news],
};

const row = (discussion: number, over = {}) => ({
  id: discussion + 1000,
  discussion,
  subject: `Topic ${discussion}`,
  message: '<p>Hello <b>you</b></p>',
  userfullname: 'Ann',
  usermodifiedfullname: 'Bob',
  created: 1_800_000_000,
  timemodified: 1_800_000_060,
  numreplies: 1,
  numunread: 0,
  pinned: false,
  locked: false,
  ...over,
});

interface Listing {
  items: { discussion_id: number }[];
  next_cursor?: string;
  not_readable?: number;
  note?: string;
}

const listWith = async (ctx: ToolContext, input: object) =>
  list.output.parse(await list.run(list.input.parse(input), ctx)) as unknown as Listing;

test('a discussion is listed by its own id, not by that of its first post', async () => {
  const ctx = fakeContext({
    ...forum,
    mod_forum_get_forum_discussions: {
      discussions: [row(5, { userfullname: null })],
      warnings: [],
    },
  });
  assert.deepEqual(await listWith(ctx, { cmid: 29 }), {
    forum: { cmid: 29, name: 'Q & A', type: 'general' },
    items: [
      {
        discussion_id: 5,
        subject: 'Topic 5',
        author: '(anonymous)',
        created: '2027-01-15T08:00:00.000Z',
        preview: 'Hello **you**',
        replies: 1,
        last_post: { author: 'Bob', time: '2027-01-15T08:01:00.000Z' },
      },
    ],
  });
});

test('every discussion is listed once when some are unreadable and answers are cut short', async () => {
  const total = 47;
  const unreadable = new Set([3, 4, 21, 40]);
  const ctx = fakeContext(
    {
      ...forum,
      mod_forum_get_forum_discussions: ({ page, perpage }: { page: number; perpage: number }) => {
        const all = Array.from({ length: total }, (_, i) => i);
        const ids = all.slice(page * perpage, (page + 1) * perpage);
        return {
          discussions: ids.filter((id) => !unreadable.has(id)).map((id) => row(id)),
          warnings: ids.filter((id) => unreadable.has(id)),
        };
      },
    },
    { maxResultChars: 2_200 },
  );
  const seen: number[] = [];
  let cursor: string | undefined;
  do {
    const listing = await listWith(ctx, { cmid: 29, cursor });
    seen.push(...listing.items.map((item) => item.discussion_id));
    cursor = listing.next_cursor;
  } while (cursor);
  const readable = Array.from({ length: total }, (_, i) => i).filter((id) => !unreadable.has(id));
  assert.deepEqual(seen, readable);
});

test('a forum is named by cmid or by the course of its announcements', async () => {
  const ctx = fakeContext({
    ...forum,
    mod_forum_get_forum_discussions: { discussions: [], warnings: [] },
  });
  await listWith(ctx, { course_id: 2 });
  assert.equal(ctx.reads.at(-1)?.args.forumid, 8);
  await assert.rejects(listWith(ctx, {}), /either cmid/);
  await assert.rejects(listWith(ctx, { cmid: 29, course_id: 2 }), /either cmid/);

  const without = fakeContext({ mod_forum_get_forums_by_courses: [forumRow()] });
  await assert.rejects(listWith(without, { course_id: 2 }), /no announcements forum/);
});

const post = (over = {}) => ({
  id: 51,
  subject: 'Why?',
  replysubject: 'Why?',
  message: '<p>Explain</p>',
  author: { id: 6, fullname: 'Ann' },
  discussionid: 9,
  parentid: null,
  timecreated: 1_800_000_000,
  isdeleted: false,
  isprivatereply: false,
  capabilities: { reply: true, canreplyprivately: false },
  attachments: [],
  ...over,
});

test('posts show what differs from the usual', async () => {
  const answer = post({
    id: 52,
    subject: 'Re: Why?',
    parentid: 51,
    author: { id: null, fullname: null },
    isprivatereply: true,
    capabilities: { reply: false },
    attachments: [{ filename: 'a.pdf', url: 'https://moodle.example/a.pdf', filesize: 3 }],
  });
  const ctx = fakeContext({
    mod_forum_get_discussion_posts: { posts: [post(), answer], courseid: 2 },
  });
  const result = await read.run({ discussion_id: 9 }, ctx);
  assert.deepEqual(read.output.parse(result), {
    course_id: 2,
    subject: 'Why?',
    items: [
      {
        post_id: 51,
        author: 'Ann',
        author_id: 6,
        created: '2027-01-15T08:00:00.000Z',
        message: 'Explain',
      },
      {
        post_id: 52,
        reply_to: 51,
        author: '(anonymous)',
        created: '2027-01-15T08:00:00.000Z',
        message: 'Explain',
        private: true,
        cannot_reply: true,
        attachments: [{ name: 'a.pdf', url: 'https://moodle.example/a.pdf' }],
      },
    ],
    total: 2,
  });
});

test('only a crash of Moodle is taken for a missing discussion', async () => {
  const failing = (error: MoodleError) =>
    fakeContext({
      mod_forum_get_discussion_posts: () => {
        throw error;
      },
    });
  const crash = failing(new MoodleError('moodle', 'Internal error', { code: CRASH }));
  await assert.rejects(
    async () => read.run({ discussion_id: 9 }, crash),
    (error: MoodleError) =>
      /discussion 9.*may not exist/.test(error.message) && /server log/.test(error.hint ?? ''),
  );
  const outage = failing(new MoodleError('moodle', 'The site failed with HTTP 500.'));
  await assert.rejects(async () => read.run({ discussion_id: 9 }, outage), /HTTP 500/);
  const denied = failing(new MoodleError('permission', 'No access', { code: 'nopermissions' }));
  await assert.rejects(async () => read.run({ discussion_id: 9 }, denied), /No access/);
});

test('a discussion without posts is one that may not be read', async () => {
  const ctx = fakeContext({ mod_forum_get_discussion_posts: { posts: [], courseid: 2 } });
  await assert.rejects(async () => read.run({ discussion_id: 9 }, ctx), {
    kind: 'permission',
    message: 'You may not read discussion 9.',
  });
});

test('names of authors are plain text, unlike what the forum gives', async () => {
  const author = { id: 6, fullname: 'Ann O&#039;Neil &amp; Co' };
  const ctx = fakeContext({
    ...forum,
    mod_forum_get_discussion_posts: { posts: [post({ author })], courseid: 2 },
    mod_forum_get_forum_discussions: {
      discussions: [row(5, { userfullname: author.fullname })],
      warnings: [],
    },
    mod_forum_get_discussion_post: { post: post({ author }) },
  });
  const discussion = await read.run({ discussion_id: 9 }, ctx);
  assert.match(JSON.stringify(discussion), /"author":"Ann O'Neil & Co"/);
  assert.match(JSON.stringify(await listWith(ctx, { cmid: 29 })), /"author":"Ann O'Neil & Co"/);
  const input = reply.input.parse({ post_id: 51, message: 'x' });
  assert.match((await reply.plan(input, ctx)).summary, /by Ann O'Neil & Co,/);
});

test('a missing post is named in the refusal', async () => {
  const ctx = fakeContext({
    mod_forum_get_discussion_post: () => {
      throw new MoodleError('not_found', 'Moodle refused this: invalidrecord.');
    },
  });
  const input = reply.input.parse({ post_id: 51, message: 'x' });
  await assert.rejects(reply.plan(input, ctx), /no post 51 that you can see/);
});

interface GroupSetup {
  groupmode: number;
  seesAll?: boolean;
  own?: number[];
}

const RED = { id: 4, name: 'Red &amp; x' };
const BLUE = { id: 5, name: 'Blue' };

function posting({ groupmode, seesAll = false, own = [] }: GroupSetup, status = true) {
  return fakeContext({
    ...forum,
    core_course_get_courses_by_field: { courses: [{ fullname: 'Physics &amp; Co' }] },
    core_group_get_activity_groupmode: { groupmode },
    core_group_get_activity_allowed_groups: { groups: [RED, BLUE], canaccessallgroups: seesAll },
    core_group_get_course_user_groups: {
      groups: [RED, BLUE].filter(({ id }) => own.includes(id)),
    },
    mod_forum_can_add_discussion: { status },
  });
}

test('a list says that other groups have discussions of their own', async () => {
  const noteFor = async (setup: GroupSetup) => {
    const ctx = fakeContext({
      ...forum,
      mod_forum_get_forum_discussions: { discussions: [], warnings: [] },
      core_group_get_activity_groupmode: { groupmode: setup.groupmode },
      core_group_get_activity_allowed_groups: {
        groups: [],
        canaccessallgroups: setup.seesAll ?? false,
      },
    });
    return (await listWith(ctx, { cmid: 29 })).note;
  };
  assert.match((await noteFor({ groupmode: 1 })) ?? '', /separate groups/);
  assert.equal(await noteFor({ groupmode: 1, seesAll: true }), undefined);
  assert.equal(await noteFor({ groupmode: 2 }), undefined);
});

const planPost = (ctx: ToolContext, more = {}) =>
  create.plan(create.input.parse({ cmid: 29, subject: 'S', message: 'a < b\n\nc', ...more }), ctx);

test('the plan of a discussion says who sees it and who is notified', async () => {
  const plan = await planPost(posting({ groupmode: 0 }), { cmid: undefined, course_id: 2 });
  assert.equal(
    plan.summary,
    'Post "S" in the forum "Announcements" of the course "Physics & Co", for all participants. All of them are subscribed and will be notified. The message: a < b\n\nc',
  );
  assert.deepEqual(plan.calls, [
    {
      fn: 'mod_forum_add_discussion',
      args: { forumid: 8, subject: 'S', message: '<p>a &lt; b</p><p>c</p>' },
    },
  ]);
});

const audiences: [string, GroupSetup, object, number | RegExp][] = [
  ['everyone, stated outright', { groupmode: 1, seesAll: true }, {}, -1],
  ['a chosen group', { groupmode: 1, seesAll: true }, { group_id: 4 }, 4],
  ['the only group of the author', { groupmode: 2, own: [5] }, {}, 5],
  [
    'a choice between own groups',
    { groupmode: 2, own: [4, 5] },
    {},
    /say which group.*4 "Red & x"/,
  ],
  ['a group of others', { groupmode: 2, own: [5] }, { group_id: 4 }, /cannot post for group 4/],
  ['no group at all', { groupmode: 1 }, {}, /in none that may post/],
  ['a group where none are used', { groupmode: 0 }, { group_id: 4 }, /does not use groups/],
];
for (const [what, setup, input, expected] of audiences) {
  test(`posting for ${what}`, async () => {
    const plan = planPost(posting(setup), input);
    if (typeof expected === 'number') {
      const [call] = (await plan).calls;
      assert.ok(call && 'fn' in call);
      assert.equal(call.args.groupid, expected);
    } else {
      await assert.rejects(plan, (error: MoodleError) =>
        expected.test(`${error.message} ${error.hint}`),
      );
    }
  });
}

test('nobody is asked to approve a discussion that Moodle would refuse', async () => {
  await assert.rejects(planPost(posting({ groupmode: 0 }, false)), /may not start a discussion/);
});

const planReply = (parent: object, input = {}) =>
  reply.plan(
    reply.input.parse({ post_id: 51, message: 'Because', ...input }),
    fakeContext({ mod_forum_get_discussion_post: { post: parent } }),
  );

test('a reply takes its subject from the post', async () => {
  const plan = await planReply(post({ replysubject: 'You &amp; I' }));
  assert.match(plan.summary, /by Ann, for everyone who can read the discussion/);
  assert.deepEqual(plan.calls, [
    {
      fn: 'mod_forum_add_discussion_post',
      args: { postid: 51, subject: 'Re: You & I', message: '<p>Because</p>' },
    },
  ]);
  const again = await planReply(post({ replysubject: 'Re: Why?' }));
  assert.ok(again.calls[0] && 'fn' in again.calls[0]);
  assert.equal(again.calls[0].args.subject, 'Re: Why?');
});

test('a private reply is never sent where Moodle would publish it', async () => {
  await assert.rejects(planReply(post(), { private: true }), /may not reply privately/);
  const capabilities = { reply: true, canreplyprivately: true };
  const plan = await planReply(post({ capabilities }), { private: true });
  assert.match(plan.summary, /privately: only Ann and teachers/);
  await assert.rejects(
    planReply(post({ capabilities: { reply: false } })),
    /may not reply to post/,
  );
});
