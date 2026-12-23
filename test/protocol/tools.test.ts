import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallToolResult, Client } from '@modelcontextprotocol/client';
import { connectOverHttp, connectOverStdio, ERAS } from './clients.ts';

for (const era of ERAS) {
  test(`${era}: tools state their schemas and every annotation`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    const course = byName.get('moodle_get_course');
    assert.equal(course?.title, 'Get a course');
    assert.equal(course?.inputSchema['additionalProperties'], false);
    assert.equal(course?.outputSchema?.['type'], 'object');
    assert.deepEqual(course?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    assert.deepEqual(byName.get('moodle_send_message')?.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    assert.equal(byName.get('moodle_delete_activity')?.annotations?.destructiveHint, true);
    assert.equal(byName.get('core_course_get_contents')?.outputSchema, undefined);
  });

  test(`${era}: a function whose arguments choose its effect is announced as destructive`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === 'core_courseformat_update_course');
    assert.equal(tool?.annotations?.readOnlyHint, false);
    assert.equal(tool?.annotations?.destructiveHint, true);
  });

  test(`${era}: results carry data and a readable copy, and transforms run once`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const result = await call(client, 'moodle_get_course', {
      course_id: 7,
      since: '1970-01-01T00:00:01Z',
    });
    const expected = { id: 7, name: 'Biology', added_by_moodle: 1000 };
    assert.deepEqual(result.structuredContent, expected);
    assert.deepEqual(JSON.parse(textOf(result)), expected);
  });

  test(`${era}: a function tool passes its arguments through`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const result = await call(client, 'core_course_get_contents', { id: 3 });
    assert.deepEqual(result.structuredContent, {
      function: 'core_course_get_contents',
      result: { id: 3 },
    });
  });

  test(`${era}: unknown and mistyped arguments come back as errors the model can read`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const unknown = await call(client, 'moodle_get_course', { course_id: 7, colour: 'red' });
    assert.equal(unknown.isError, true);
    assert.match(textOf(unknown), /colour/);

    const mistyped = await call(client, 'moodle_get_course', { course_id: 'seven' });
    assert.equal(mistyped.isError, true);
    assert.match(textOf(mistyped), /course_id/);
  });

  test(`${era}: errors say what to do, and warn when something may have changed`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const unknown = textOf(await call(client, 'moodle_send_message', { text: 'hello' }));
    assert.match(unknown, /The connection dropped\.\nMoodle may be restarting\.\n/);
    assert.match(unknown, /may or may not have been made\. Do not retry blindly/);

    const partly = textOf(await call(client, 'moodle_send_message', { text: 'partly' }));
    assert.match(partly, /already changed\. Do not retry blindly/);

    const plain = textOf(await call(client, 'moodle_get_course', { course_id: 404 }));
    assert.equal(plain, 'There is no course 404.');
  });

  test(`${era}: progress reaches a client that asked for it`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const seen: unknown[] = [];
    await client.callTool(
      { name: 'moodle_get_course', arguments: { course_id: 7 } },
      { onprogress: (progress) => seen.push(progress) },
    );
    assert.deepEqual(seen, [{ progress: 1, total: 2, message: 'Reading' }]);
  });
}

test('lists and reads are cacheable only for the same user', async (t) => {
  const { client } = await connectOverHttp(t, 'modern');
  const results = [
    await client.listTools(),
    await client.listResourceTemplates(),
    await client.readResource({ uri: 'moodle://course/7' }),
  ];
  for (const result of results) assert.equal(result['cacheScope'], 'private');
});

test('cancelling a call aborts the work behind it', async (t) => {
  const { client, app } = await connectOverHttp(t, 'modern');
  const controller = new AbortController();
  const pending = client.callTool(
    { name: 'moodle_get_course', arguments: { course_id: 999 } },
    { signal: controller.signal, onprogress: () => controller.abort() },
  );
  await assert.rejects(pending);
  await app.aborted;
});

for (const era of ERAS) {
  test(`${era} over stdio: calls work and stdout carries nothing else`, async (t) => {
    const client = await connectOverStdio(t, era);
    const strayOutput: Error[] = [];
    client.onerror = (error) => strayOutput.push(error);
    const result = await call(client, 'moodle_get_course', { course_id: 7 });
    assert.deepEqual(result.structuredContent, { id: 7, name: 'Biology', added_by_moodle: true });
    assert.deepEqual(strayOutput, []);
  });
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  return client.callTool({ name, arguments: args });
}

function textOf(result: CallToolResult): string {
  const [block] = result.content;
  assert.equal(block?.type, 'text');
  return block.text;
}
