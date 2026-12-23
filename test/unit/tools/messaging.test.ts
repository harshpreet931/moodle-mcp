import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/messaging.ts';
import { fakeContext, NO_PLAN } from '../../support/fakes.ts';

const send = toolset.tools.find((tool) => tool.name === 'moodle_send_message');
assert.ok(send && send.risk !== 'read');
const context = () =>
  fakeContext({ core_user_get_users_by_field: [{ id: 1, fullname: 'Ann Lee' }] });

test('each person gets one message, as escaped HTML', async () => {
  const { calls, summary } = await send.plan({ user_ids: [1, 1], text: 'a < b' }, context());
  assert.match(summary, /to one person: Ann Lee \(id 1\)\./);
  assert.deepEqual(calls, [
    {
      fn: 'core_message_send_instant_messages',
      args: { messages: [{ touserid: 1, text: '<p>a &lt; b</p>', textformat: 1 }] },
    },
  ]);
});

test('one call for each person, because Moodle 4.5 hides who got a message once one fails', async () => {
  const { calls } = await send.plan({ user_ids: [1, 2], text: 'a' }, context());
  const recipients = calls.map((call) => {
    assert.ok('fn' in call);
    return (call.args.messages as { touserid: number }[]).map(({ touserid }) => touserid);
  });
  assert.deepEqual(recipients, [[1], [2]]);
});

test('a message Moodle would refuse for everyone is refused before asking anyone', async () => {
  const long = { user_ids: [1], text: 'é'.repeat(3_000) };
  await assert.rejects(send.plan(long, context()), /too long/);
});

test('says who got the message and why others did not', async () => {
  const reason = "You can't message Bob";
  const results = [
    [{ msgid: -1, errormessage: reason }],
    [{ msgid: 5, conversationid: 9 }],
    [{ msgid: -1 }],
  ];
  const report = await send.report(results, { user_ids: [2, 1, 3], text: 'x' }, context(), NO_PLAN);
  assert.deepEqual(report, {
    sent: [{ user_id: 1, conversation_id: 9 }],
    failed: [
      { user_id: 2, reason },
      { user_id: 3, reason: 'Moodle did not say why.' },
    ],
  });
});

test('a group conversation is shown by its name, without a person', async () => {
  const list = toolset.tools.find((tool) => tool.name === 'moodle_list_conversations');
  assert.ok(list?.risk === 'read');
  const ctx = fakeContext({
    core_message_get_conversations: {
      conversations: [
        {
          id: 3,
          type: 2,
          name: 'Team &amp; co',
          unreadcount: null,
          members: [{ id: 1, fullname: 'Ann Lee' }],
          messages: [{ useridfrom: 1, text: '<b>Hi</b>', timecreated: 1 }],
        },
      ],
    },
  });
  assert.deepEqual(list.output.parse(await list.run({}, ctx)), {
    items: [
      {
        conversation_id: 3,
        with: 'group',
        group: 'Team & co',
        unread: 0,
        last_message: {
          from: { id: 1, name: 'Ann Lee' },
          text: '**Hi**',
          sent: '1970-01-01T00:00:01.000Z',
        },
      },
    ],
  });
});
