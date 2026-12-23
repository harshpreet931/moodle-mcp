import assert from 'node:assert/strict';
import { test } from 'node:test';
import { functionToolName, functionTools } from '../../../src/tools/full.ts';
import { fakeCatalog, fakeSpec } from '../../support/fakes.ts';

test('long names are shortened to 64 characters and stay distinct', () => {
  const long = 'tool_lp_data_for_user_competency_summary_in_course_with_more_words';
  const names = [functionToolName(`${long}_a`), functionToolName(`${long}_b`)];
  assert.ok(names.every((name) => name.length === 64));
  assert.notEqual(names[0], names[1]);
  assert.equal(functionToolName('core_get'), 'moodle_fn_core_get');
});

test('lists only functions that can be called, by name', () => {
  const specs = ['b_get', 'c_get', 'a_get'].map((name) => fakeSpec({ name, risk: 'read' }));
  const tools = functionTools(fakeCatalog(specs), (fn) =>
    fn === 'c_get'
      ? { available: false, why: 'policy', reason: 'no' }
      : { available: true, risk: 'read' },
  );
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['moodle_fn_a_get', 'moodle_fn_b_get'],
  );
});
