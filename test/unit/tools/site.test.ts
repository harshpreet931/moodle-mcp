import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/site.ts';
import { fakeContext, fakeSite } from '../../support/fakes.ts';

test('hidden tools are grouped by reason with the way to enable them', async () => {
  const [tool] = toolset.tools;
  assert.ok(tool?.risk === 'read');
  const ctx = fakeContext(
    {},
    {
      site: fakeSite({ functions: new Set(['local_mcpbridge_list_roles']) }),
      surface: {
        access: 'read',
        toolsets: ['site'],
        hidden: [
          { tool: 'moodle_a', reason: 'access' },
          { tool: 'moodle_b', reason: 'files' },
          { tool: 'moodle_c', reason: 'access' },
        ],
        missingFunctions: { moodle_a: ['core_a'] },
      },
    },
  );
  const info = tool.output.parse(await tool.run({}, ctx)) as {
    hidden_tools: { reason: string; tools: string[]; how_to_enable: string }[];
    not_possible: string[];
    missing_functions: object;
    version_note?: string;
  };
  assert.deepEqual(
    info.hidden_tools.map(({ reason, tools }) => [reason, tools]),
    [
      ['access', ['moodle_a', 'moodle_c']],
      ['files', ['moodle_b']],
    ],
  );
  assert.deepEqual(info.missing_functions, { moodle_a: ['core_a'] });
  assert.equal(info.version_note, undefined, 'the catalogue is of the same version');
  assert.match(info.hidden_tools[0]?.how_to_enable ?? '', /"access" setting/);
  assert.ok(!info.not_possible.includes('list roles'), 'the companion plugin lists them');
  assert.ok(info.not_possible.includes('import questions'));
});

test('a site of another version than the catalogue is pointed out', async () => {
  const [tool] = toolset.tools;
  assert.ok(tool?.risk === 'read');
  const ctx = fakeContext({}, { site: fakeSite({ release: '4.5.2 (Build: 20250210)' }) });
  const { version_note: note } = tool.output.parse(await tool.run({}, ctx)) as Record<
    string,
    string
  >;
  assert.match(note ?? '', /Moodle 4\.5.*5\.3.*"catalog"/);
});
