import * as z from 'zod/v4';
import { CRASH, MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { courseName, plainName } from '../shared/names.ts';
import { newName } from '../shared/new-name.ts';
import { page, readCursor } from '../shared/page.ts';
import { shorten, toHtml, toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { readTool, writeTool } from '../types.ts';
import {
  chooseAudience,
  FIND_FORUM,
  findForum,
  READ_GROUPS,
  seesOwnGroupsOnly,
} from './forums-target.ts';

const DISCUSSIONS_PER_PAGE = 20;
const PREVIEW_CHARS = 200;
const QUOTE_CHARS = 500;

const forumTarget = {
  cmid: z.int().positive().optional().describe('The forum. Give this or course_id'),
  course_id: z
    .int()
    .positive()
    .optional()
    .describe('Instead of cmid: the announcements forum of this course'),
};

const message = z
  .string()
  .trim()
  .min(1)
  .describe('Plain text. An empty line starts a new paragraph; HTML and Markdown are not rendered');

const subject = newName(255);

const NOBODY = '(anonymous)';

interface DiscussionRow {
  /** The discussion; `id` is its first post. */
  discussion: number;
  subject: string;
  message: string;
  userfullname: string | null;
  usermodifiedfullname: string | null;
  created: number;
  timemodified: number;
  numreplies: number;
  numunread: number;
  pinned: boolean;
  locked: boolean;
}

const listDiscussions = readTool({
  name: 'moodle_list_discussions',
  title: 'List forum discussions',
  description:
    'Lists the discussions of a forum, or the announcements of a course, with who wrote them, how many replies they have and the latest activity; pinned ones first, then the most recent. Give course_id for announcements, or the cmid of any forum, which moodle_get_course shows. Read the posts with moodle_read_discussion.',
  input: z.strictObject({ ...forumTarget, cursor }),
  output: z.strictObject({
    forum: z.strictObject({ cmid: z.int(), name: z.string(), type: z.string() }),
    items: z.array(
      z.strictObject({
        discussion_id: z.int(),
        subject: z.string(),
        author: z.string(),
        created: z.string().optional(),
        preview: z.string().describe('Start of the first post'),
        replies: z.int(),
        last_post: z.strictObject({ author: z.string(), time: z.string().optional() }),
        unread: z.int().optional().describe('Unread posts, if the user tracks this forum'),
        pinned: z.literal(true).optional(),
        locked: z.literal(true).optional().describe('Closed to new replies'),
      }),
    ),
    next_cursor: z.string().optional(),
    not_readable: z
      .int()
      .optional()
      .describe('Discussions that Moodle refused to show you; those of other groups do not count'),
    note: z.string().optional(),
  }),
  requires: [...FIND_FORUM, 'mod_forum_get_forum_discussions'],
  uses: READ_GROUPS,
  async run(input, ctx) {
    const forum = await findForum(ctx, input);
    const start = readCursor(input.cursor);
    const pageNumber = Math.floor(start / DISCUSSIONS_PER_PAGE);
    const { discussions, warnings } = await ctx.read<{
      discussions: DiscussionRow[];
      warnings: unknown[];
    }>('mod_forum_get_forum_discussions', {
      forumid: forum.id,
      page: pageNumber,
      perpage: DISCUSSIONS_PER_PAGE,
    });

    // Moodle leaves out what the user may not read, one warning each. Counting those as the first
    // of the page keeps the cursor in step with Moodle's own pages.
    const unreadable = warnings.length;
    const skip = Math.max(0, (start % DISCUSSIONS_PER_PAGE) - unreadable);
    const position = {
      offset: pageNumber * DISCUSSIONS_PER_PAGE + unreadable + skip,
      hasMore: discussions.length + unreadable === DISCUSSIONS_PER_PAGE,
    };
    const rows = discussions.slice(skip).map(describeDiscussion);
    return {
      forum: { cmid: forum.cmid, name: forum.name, type: forum.type },
      ...page(rows, position, ctx.maxResultChars),
      ...(unreadable > 0 && { not_readable: unreadable }),
      ...((await seesOwnGroupsOnly(ctx, forum)) && {
        note: 'This forum has separate groups: discussions of groups you are not in exist without being listed or counted here.',
      }),
    };
  },
});

function describeDiscussion(row: DiscussionRow) {
  return {
    discussion_id: row.discussion,
    subject: plainName(row.subject),
    author: authorName(row.userfullname),
    created: toIso(row.created),
    preview: shorten(toMarkdown(row.message), PREVIEW_CHARS),
    replies: row.numreplies,
    last_post: { author: authorName(row.usermodifiedfullname), time: toIso(row.timemodified) },
    ...(row.numunread > 0 && { unread: row.numunread }),
    ...(row.pinned && { pinned: true as const }),
    ...(row.locked && { locked: true as const }),
  };
}

/** Unlike other functions, those of the forum escape names. */
function authorName(name: string | null | undefined): string {
  return name ? plainName(name) : NOBODY;
}

interface Post {
  id: number;
  subject: string;
  replysubject: string;
  message: string;
  author: { id?: number | null; fullname?: string | null };
  discussionid: number;
  parentid: number | null;
  timecreated: number | null;
  isdeleted: boolean;
  isprivatereply: boolean;
  capabilities: { reply: boolean; canreplyprivately: boolean };
  attachments: { filename: string; url: string }[];
}

const readDiscussion = readTool({
  name: 'moodle_read_discussion',
  title: 'Read a forum discussion',
  description:
    'Reads the posts of one forum discussion from the first to the latest, as Markdown, with their authors and attachments. Find discussion_id with moodle_list_discussions. In a Q&A forum, students see the replies only after posting their own. Where Moodle tracks reading, the posts become read.',
  input: z.strictObject({ discussion_id: z.int().positive(), cursor }),
  output: z.strictObject({
    course_id: z.int(),
    subject: z.string(),
    items: z.array(
      z.strictObject({
        post_id: z.int(),
        reply_to: z.int().optional().describe('post_id of the post this one answers'),
        subject: z.string().optional().describe('Only if it differs from the usual "Re: ..."'),
        author: z.string(),
        author_id: z.int().optional(),
        created: z.string().optional(),
        message: z.string(),
        private: z.literal(true).optional().describe('Only its recipient and teachers see it'),
        cannot_reply: z.literal(true).optional().describe('You may not reply to this post'),
        attachments: z.array(z.strictObject({ name: z.string(), url: z.string() })).optional(),
      }),
    ),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
  }),
  requires: ['mod_forum_get_discussion_posts'],
  async run(input, ctx) {
    const { posts, courseid } = await readPosts(ctx, input.discussion_id);
    const topic = plainName(posts[0]?.subject ?? '');
    const start = readCursor(input.cursor);
    const rows = posts.slice(start).map((post) => describePost(post, topic));
    const position = { offset: start, hasMore: false, total: posts.length };
    return { course_id: courseid, subject: topic, ...page(rows, position, ctx.maxResultChars) };
  },
});

async function readPosts(ctx: ToolContext, discussionId: number) {
  const answer = await askForPosts(ctx, discussionId);
  if (answer.posts.length > 0) return answer;
  // Moodle does not refuse the discussion of another group: it leaves out every post.
  throw new MoodleError('permission', `You may not read discussion ${discussionId}.`, {
    hint: 'It may belong to a group you are not in, or not be open to you yet.',
  });
}

async function askForPosts(ctx: ToolContext, discussionId: number) {
  try {
    return await ctx.read<{ posts: Post[]; courseid: number }>('mod_forum_get_discussion_posts', {
      discussionid: discussionId,
      sortby: 'created',
      sortdirection: 'ASC',
    });
  } catch (error) {
    // Moodle crashes on a discussion that does not exist, but not only then.
    if (!(error instanceof MoodleError && error.code === CRASH)) throw error;
    throw new MoodleError(
      'not_found',
      `Moodle failed to read discussion ${discussionId}. It may not exist.`,
      {
        hint: "Use a discussion_id from moodle_list_discussions, not a post_id or a cmid. If it is right, the cause is in the site's server log.",
        cause: error,
      },
    );
  }
}

function describePost(post: Post, topic: string) {
  const title = plainName(post.subject);
  const attachments = post.attachments.map(({ filename, url }) => ({ name: filename, url }));
  return {
    post_id: post.id,
    ...(post.parentid && { reply_to: post.parentid }),
    ...(title.replace(/^Re: /, '') !== topic && { subject: title }),
    author: authorName(post.author.fullname),
    ...(post.author.id && { author_id: post.author.id }),
    created: toIso(post.timecreated),
    message: post.isdeleted ? '(deleted)' : toMarkdown(post.message),
    ...(post.isprivatereply && { private: true as const }),
    ...(!post.capabilities.reply && { cannot_reply: true as const }),
    ...(attachments.length > 0 && { attachments }),
  };
}

/** Moodle's `forcesubscribe`: whether participants can choose not to follow a forum. */
const NOTIFIED: Record<number, string> = {
  0: 'Those who subscribed to the forum are notified.',
  1: 'All of them are subscribed and will be notified.',
  2: 'Those who have not unsubscribed from the forum are notified.',
  3: 'The forum allows no subscriptions, so nobody is notified.',
};

const createDiscussion = writeTool({
  name: 'moodle_create_discussion',
  title: 'Start a discussion or announcement',
  description:
    'Posts an announcement to a course, or starts a discussion in a forum. Give course_id for an announcement, or the cmid of any forum. To answer an existing discussion use moodle_reply_to_post. Moodle notifies the subscribers, which for announcements is everyone in the course.',
  risk: 'write',
  input: z.strictObject({
    ...forumTarget,
    subject,
    message,
    group_id: z
      .int()
      .positive()
      .optional()
      .describe(
        'Only this group sees it, in forums that use groups. Left out: everyone if you may post to all groups, otherwise your own group',
      ),
  }),
  output: z.strictObject({ discussion_id: z.int(), url: z.string() }),
  requires: [
    ...FIND_FORUM,
    'core_course_get_courses_by_field',
    'core_group_get_activity_groupmode',
    'core_group_get_activity_allowed_groups',
    'core_group_get_course_user_groups',
    'mod_forum_can_add_discussion',
    'mod_forum_add_discussion',
  ],
  async plan(input, ctx) {
    const forum = await findForum(ctx, input);
    const audience = await chooseAudience(ctx, forum, input.group_id);
    const target = {
      forumid: forum.id,
      ...(audience.groupId !== undefined && { groupid: audience.groupId }),
    };
    const { status } = await ctx.read<{ status: boolean }>('mod_forum_can_add_discussion', target);
    if (!status) {
      throw new MoodleError(
        'permission',
        `You may not start a discussion in the forum "${forum.name}".`,
        { hint: 'Only teachers can post announcements. Other forums may be closed or full.' },
      );
    }
    const course = await courseName(ctx, forum.courseId);
    const notified = NOTIFIED[forum.forcesubscribe] ?? '';
    return {
      summary: `Post "${input.subject}" in the forum "${forum.name}" of the course "${course}", for ${audience.description}. ${notified} The message: ${shorten(input.message, QUOTE_CHARS)}`,
      calls: [
        {
          fn: 'mod_forum_add_discussion',
          args: { ...target, subject: input.subject, message: toHtml(input.message) },
        },
      ],
    };
  },
  async report([result], _input, ctx) {
    const { discussionid } = result as { discussionid: number };
    return {
      discussion_id: discussionid,
      url: `${ctx.siteUrl}/mod/forum/discuss.php?d=${discussionid}`,
    };
  },
});

const replyToPost = writeTool({
  name: 'moodle_reply_to_post',
  title: 'Reply to a forum post',
  description:
    'Replies to a post in a forum discussion, for everyone who can read it or privately to its author. Find post_id with moodle_read_discussion. To start a new discussion use moodle_create_discussion. Moodle notifies the subscribers of the discussion.',
  risk: 'write',
  input: z.strictObject({
    post_id: z.int().positive().describe('The post to answer, not the discussion_id'),
    message,
    subject: subject.optional().describe('Left out: "Re: " and the subject of the post'),
    private: z
      .boolean()
      .default(false)
      .describe('Only the author of the post and teachers see the reply. For teachers'),
  }),
  output: z.strictObject({
    post_id: z.int(),
    discussion_id: z.int(),
    private: z.boolean(),
    url: z.string(),
  }),
  requires: ['mod_forum_get_discussion_post', 'mod_forum_add_discussion_post'],
  async plan(input, ctx) {
    const post = await readPost(ctx, input.post_id);
    requireReply(post, input.private);
    const { fullname } = post.author;
    const author = fullname ? plainName(fullname) : 'an anonymous author';
    const audience = input.private
      ? `privately: only ${author} and teachers will see it`
      : 'for everyone who can read the discussion. Its subscribers are notified';
    return {
      summary: `Reply to the post "${plainName(post.subject)}" by ${author}, ${audience}. The reply: ${shorten(input.message, QUOTE_CHARS)}`,
      calls: [
        {
          fn: 'mod_forum_add_discussion_post',
          args: {
            postid: post.id,
            subject: input.subject ?? replySubject(post),
            message: toHtml(input.message),
            ...(input.private && { options: [{ name: 'private', value: '1' }] }),
          },
        },
      ],
    };
  },
  async report([result], _input, ctx) {
    const { post } = result as { post: Post };
    return {
      post_id: post.id,
      discussion_id: post.discussionid,
      private: post.isprivatereply,
      url: `${ctx.siteUrl}/mod/forum/discuss.php?d=${post.discussionid}#p${post.id}`,
    };
  },
});

async function readPost(ctx: ToolContext, id: number): Promise<Post> {
  try {
    const { post } = await ctx.read<{ post: Post }>('mod_forum_get_discussion_post', {
      postid: id,
    });
    return post;
  } catch (error) {
    if (!(error instanceof MoodleError) || error.kind !== 'not_found') throw error;
    throw new MoodleError('not_found', `There is no post ${id} that you can see.`, {
      hint: 'Find post_id with moodle_read_discussion; a discussion_id is another number.',
      cause: error,
    });
  }
}

function requireReply(post: Post, privately: boolean): void {
  if (!post.capabilities.reply) {
    throw new MoodleError('permission', `You may not reply to post ${post.id}.`, {
      hint: 'It is a private reply, its discussion is locked, or you may not post in this forum.',
    });
  }
  // Moodle would ignore the wish and publish the reply for everyone.
  if (privately && !post.capabilities.canreplyprivately) {
    throw new MoodleError('permission', 'You may not reply privately in this forum.', {
      hint: 'Nothing was posted. Ask the user before replying for everyone instead.',
    });
  }
}

function replySubject(post: Post): string {
  const title = plainName(post.replysubject);
  return (title.startsWith('Re:') ? title : `Re: ${title}`).slice(0, 255);
}

export const toolset: Toolset = {
  name: 'forums',
  description: 'Forum discussions and announcements',
  default: true,
  tools: [listDiscussions, readDiscussion, createDiscussion, replyToPost],
};
