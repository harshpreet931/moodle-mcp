import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toolset } from '../../src/tools/toolsets/messaging.ts';
import { createCourse } from './assessment-course.ts';
import { manifest } from './manifest.ts';
import { personasOf } from './personas.ts';
import { deleteCourse, moodle } from './site.ts';

interface Sent {
  sent: { user_id: number; conversation_id?: number }[];
  failed: { user_id: number; reason: string }[];
}

interface Listed {
  items: {
    conversation_id: number;
    with: string;
    person?: { id: number; name: string };
    last_message?: { from: { id: number }; text: string };
  }[];
}

const { use, refusal, question } = personasOf(toolset);
const teacher = manifest.users.teacher1 ?? 0;
const NOBODY = 999_999_999;
const TEXT = 'Please hand in <today>\n\nThanks & regards';

describe('messaging tools', () => {
  let course = 0;
  let classmate = 0;
  let stranger = 0;
  const conversations: number[] = [];

  before(async () => {
    course = await createCourse('messaging');
    const suffix = Date.now();
    const users = await moodle<{ id: number }[]>('admin', 'core_user_create_users', {
      users: ['Classmate', 'Stranger'].map((lastname) => ({
        username: `ct_messaging_${lastname.toLowerCase()}_${suffix}`,
        createpassword: false,
        password: `Aa1!${crypto.randomUUID()}`,
        firstname: 'CT',
        lastname,
        email: `ct_${lastname.toLowerCase()}_${suffix}@example.com`,
      })),
    });
    [classmate = 0, stranger = 0] = users.map(({ id }) => id);
    const roles = await moodle<{ id: number; shortname: string }[]>(
      'admin',
      'local_mcpbridge_list_roles',
      { courseid: course },
    );
    const roleid = roles.find(({ shortname }) => shortname === 'student')?.id;
    await moodle('admin', 'enrol_manual_enrol_users', {
      enrolments: [{ courseid: course, userid: classmate, roleid }],
    });
  });

  after(async () => {
    if (conversations.length > 0) {
      await moodle('teacher1', 'core_message_delete_conversations_by_id', {
        userid: teacher,
        conversationids: conversations,
      });
    }
    const users = [classmate, stranger].filter(Boolean);
    if (users.length > 0) await moodle('admin', 'core_user_delete_users', { userids: users });
    if (course) await deleteCourse(course);
  });

  it('names the recipients to whoever approves', async () => {
    const input = { user_ids: [classmate, NOBODY, classmate], text: TEXT };
    const text = await question('teacher1', 'moodle_send_message', input);
    assert.match(
      text,
      /to 2 people: CT Classmate \(id \d+\), user 999999999 \(name not visible to you\)/,
    );
    assert.match(text, /They are notified/);
  });

  it('sends, reports every failure, and the text can be read back', async () => {
    const { sent, failed } = await use<Sent>('teacher1', 'moodle_send_message', {
      user_ids: [stranger, classmate, NOBODY],
      text: TEXT,
    });
    const [message] = sent;
    assert.ok(message?.conversation_id);
    conversations.push(message.conversation_id);
    assert.equal(message.user_id, classmate);
    assert.deepEqual(
      failed.map(({ user_id }) => user_id),
      [stranger, NOBODY],
    );
    assert.match(failed[0]?.reason ?? '', /CT Stranger/);
    assert.match(failed[1]?.reason ?? '', /999999999/);

    const { items } = await use<Listed>('teacher1', 'moodle_list_conversations', {});
    const listed = items.find((item) => item.conversation_id === message.conversation_id);
    assert.equal(listed?.with, 'person');
    assert.deepEqual(listed?.person, { id: classmate, name: 'CT Classmate' });
    assert.equal(listed?.last_message?.from.id, teacher);

    const read = await use<{ items: { from: { name?: string }; text: string }[] }>(
      'teacher1',
      'moodle_read_conversation',
      { conversation_id: message.conversation_id },
    );
    assert.deepEqual(
      read.items.map(({ from, text }) => [from.name, text]),
      [['Teacher Example 1', TEXT]],
    );
  });

  it('sends nothing for a student to someone they share no course with', async () => {
    const { sent, failed } = await use<Sent>('student3', 'moodle_send_message', {
      user_ids: [stranger],
      text: 'Hello',
    });
    assert.deepEqual(sent, []);
    assert.equal(failed.length, 1);
  });

  it('does not open the conversation of others', async () => {
    const [conversation_id] = conversations;
    assert.ok(conversation_id);
    const text = await refusal('student1', 'moodle_read_conversation', { conversation_id });
    assert.match(text, /not part of conversation/);
  });
});
