import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as z from 'zod/v4';
import { readTool } from '../../src/tools/types.ts';
import { connectOverHttp, ERAS } from './clients.ts';
import { fakeApplication } from './fake-application.ts';

function toolsNamed(...names: string[]) {
  return names.map((name) =>
    readTool({
      name,
      title: name,
      description: name,
      input: z.object({}),
      output: z.object({}),
      requires: [],
      run: () => Promise.resolve({}),
    }),
  );
}

for (const era of ERAS) {
  test(`${era}: only prompts whose tools all exist are offered`, async (t) => {
    const app = fakeApplication(toolsNamed('moodle_get_course', 'moodle_list_discussions'));
    const { client } = await connectOverHttp(t, era, { app });
    const { prompts } = await client.listPrompts();
    assert.deepEqual(
      prompts.map(({ name }) => name),
      ['draft_announcement'],
    );
  });

  test(`${era}: a prompt includes what the person typed`, async (t) => {
    const app = fakeApplication(toolsNamed('moodle_get_course', 'moodle_list_discussions'));
    const { client } = await connectOverHttp(t, era, { app });
    const { messages } = await client.getPrompt({
      name: 'draft_announcement',
      arguments: { course: 'Biology 101', topic: 'the lab is closed on Friday' },
    });
    const text = JSON.stringify(messages);
    assert.match(text, /Biology 101/);
    assert.match(text, /the lab is closed on Friday/);
  });

  test(`${era}: a course resource holds what the course tool returns`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    const { resourceTemplates } = await client.listResourceTemplates();
    assert.deepEqual(
      resourceTemplates.map(({ uriTemplate }) => uriTemplate),
      ['moodle://course/{course_id}'],
    );
    const { contents } = await client.readResource({ uri: 'moodle://course/7' });
    const [content] = contents;
    assert.ok(content && 'text' in content);
    assert.equal(content.mimeType, 'application/json');
    assert.equal(JSON.parse(content.text).name, 'Biology');
  });

  test(`${era}: a course that does not exist is reported as not found`, async (t) => {
    const { client } = await connectOverHttp(t, era);
    for (const uri of ['moodle://course/404', 'moodle://course/biology']) {
      await assert.rejects(client.readResource({ uri }), /not found/i);
    }
  });

  test(`${era}: there is no course resource without the course tool`, async (t) => {
    const app = fakeApplication(toolsNamed('moodle_list_courses'));
    const { client } = await connectOverHttp(t, era, { app });
    assert.equal(client.getServerCapabilities()?.resources, undefined);
  });
}
