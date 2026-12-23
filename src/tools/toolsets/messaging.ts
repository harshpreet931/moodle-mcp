import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { findPeople, listPeople, person } from '../shared/people.ts';
import { FORMAT_HTML, toHtml, toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { Toolset } from '../types.ts';
import { readTool, writeTool } from '../types.ts';

const CONVERSATIONS_PER_PAGE = 25;
const MESSAGES_PER_PAGE = 50;
const MAX_RECIPIENTS = 50;
/** core_message\api::MESSAGE_MAX_LENGTH, counted in bytes of the text as it is stored. */
const MAX_MESSAGE_BYTES = 4_096;

const KINDS: Record<number, 'person' | 'group' | 'yourself'> = {
  1: 'person',
  2: 'group',
  3: 'yourself',
};

interface Message {
  useridfrom: number;
  text: string;
  timecreated: number;
}

interface Member {
  id: number;
  fullname: string;
}

interface Conversation {
  id: number;
  type: number;
  name?: string | null;
  unreadcount?: number | null;
  members: Member[];
  messages: Message[];
}

const message = z.strictObject({
  from: person,
  text: z.string(),
  sent: z.string().optional(),
});

function shapeMessage(from: Message, members: Member[]): z.input<typeof message> {
  const sender = members.find(({ id }) => id === from.useridfrom);
  return {
    from: { id: from.useridfrom, name: sender?.fullname },
    text: toMarkdown(from.text),
    sent: toIso(from.timecreated),
  };
}

const listConversations = readTool({
  name: 'moodle_list_conversations',
  title: 'List conversations',
  description:
    'Lists your private conversations, the most recent first, with the last message and how many are unread. Read a whole one with moodle_read_conversation. Course discussions are not here; use moodle_list_discussions. Nothing is marked as read.',
  input: z.strictObject({
    cursor,
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        conversation_id: z.int(),
        with: z.enum(['person', 'group', 'yourself']),
        person: person.optional().describe('Whom you are talking to, unless it is a group'),
        group: z.string().optional(),
        unread: z.int(),
        last_message: message.optional(),
      }),
    ),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_message_get_conversations'],
  async run({ cursor }, ctx) {
    const offset = readCursor(cursor);
    const { conversations } = await ctx.read<{ conversations: Conversation[] }>(
      'core_message_get_conversations',
      { userid: ctx.site.userId, limitfrom: offset, limitnum: CONVERSATIONS_PER_PAGE },
    );
    const rows = conversations.map(shapeConversation);
    const hasMore = conversations.length === CONVERSATIONS_PER_PAGE;
    return {
      ...page(rows, { offset, hasMore }, ctx.maxResultChars),
      ...(offset === 0 && rows.length === 0 && { note: 'You have no conversations yet.' }),
    };
  },
});

function shapeConversation({ id, type, name, unreadcount, members, messages }: Conversation) {
  const [last] = messages;
  const [other] = members;
  const kind = KINDS[type] ?? 'group';
  return {
    conversation_id: id,
    with: kind,
    ...(kind === 'group'
      ? { group: plainName(name ?? '') }
      : other && { person: { id: other.id, name: other.fullname } }),
    unread: unreadcount ?? 0,
    ...(last && { last_message: shapeMessage(last, members) }),
  };
}

const readConversation = readTool({
  name: 'moodle_read_conversation',
  title: 'Read a conversation',
  description:
    'Gives the messages of one of your private conversations, the newest first. Find its id with moodle_list_conversations. Nothing is marked as read, so the other person cannot tell.',
  input: z.strictObject({
    conversation_id: z.int().positive(),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(message),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_message_get_conversation_messages'],
  async run({ conversation_id, cursor }, ctx) {
    const offset = readCursor(cursor);
    const { members, messages } = await ctx.read<{ members: Member[]; messages: Message[] }>(
      'core_message_get_conversation_messages',
      {
        currentuserid: ctx.site.userId,
        convid: conversation_id,
        limitfrom: offset,
        limitnum: MESSAGES_PER_PAGE,
        newest: true,
      },
    );
    const rows = messages.map((each) => shapeMessage(each, members));
    const hasMore = messages.length === MESSAGES_PER_PAGE;
    return {
      ...page(rows, { offset, hasMore }, ctx.maxResultChars),
      ...(offset === 0 && rows.length === 0 && { note: 'This conversation has no messages.' }),
    };
  },
});

const sendMessage = writeTool({
  name: 'moodle_send_message',
  title: 'Send a private message',
  risk: 'write',
  description:
    'Sends the same private message to one or more people, each in a conversation of their own. Check "failed" afterwards: Moodle refuses people who blocked you or share no course with you. To reach a whole course, start a discussion in its announcements forum with moodle_create_discussion. Everyone is notified, and a message cannot be recalled.',
  input: z.strictObject({
    user_ids: z.array(z.int().positive()).min(1).max(MAX_RECIPIENTS),
    text: z.string().trim().min(1).describe('Plain text; blank lines separate paragraphs'),
  }),
  output: z.strictObject({
    sent: z.array(z.strictObject({ user_id: z.int(), conversation_id: z.int().optional() })),
    failed: z.array(z.strictObject({ user_id: z.int(), reason: z.string() })),
  }),
  requires: ['core_message_send_instant_messages', 'core_user_get_users_by_field'],
  async plan({ user_ids, text }, ctx) {
    const recipients = [...new Set(user_ids)];
    const html = toHtml(text);
    if (Buffer.byteLength(html) > MAX_MESSAGE_BYTES) {
      throw new MoodleError('invalid_arguments', 'The message is too long for Moodle.', {
        hint: `Keep it under ${MAX_MESSAGE_BYTES} characters, fewer if they are not plain English letters.`,
      });
    }
    const names = listPeople(await findPeople(ctx, recipients));
    const count = recipients.length === 1 ? 'one person' : `${recipients.length} people`;
    return {
      summary: `Send a private message to ${count}: ${names}. They are notified. The message: ${text}`,
      // One call each: when one of several fails, Moodle 4.5 ends in an error after sending the rest.
      calls: recipients.map((touserid) => ({
        fn: 'core_message_send_instant_messages',
        args: { messages: [{ touserid, text: html, textformat: FORMAT_HTML }] },
      })),
    };
  },
  async report(results, { user_ids }) {
    const recipients = [...new Set(user_ids)];
    const outcomes = recipients.map((user_id, i) => {
      const [result] = results[i] as SendResult[];
      return { user_id, ...outcomeOf(result) };
    });
    return {
      sent: outcomes.flatMap(({ user_id, reason, conversation_id }) =>
        reason === undefined ? [{ user_id, conversation_id }] : [],
      ),
      failed: outcomes.flatMap(({ user_id, reason }) =>
        reason === undefined ? [] : [{ user_id, reason }],
      ),
    };
  },
});

interface SendResult {
  /** -1 when it was not sent. */
  msgid: number;
  conversationid?: number;
  errormessage?: string;
}

function outcomeOf(result: SendResult | undefined): { reason?: string; conversation_id?: number } {
  if (!result || result.msgid <= 0) {
    return { reason: result?.errormessage || 'Moodle did not say why.' };
  }
  return result.conversationid === undefined ? {} : { conversation_id: result.conversationid };
}

export const toolset: Toolset = {
  name: 'messaging',
  description: 'Private messages',
  default: false,
  tools: [listConversations, readConversation, sendMessage],
};
