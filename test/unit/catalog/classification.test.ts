import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Classification } from '../../../src/catalog/from-moodle.ts';
import type { CatalogFile, FunctionSpec } from '../../../src/catalog/types.ts';
import type { JsonSchema } from '../../../src/json-schema.ts';
import { riskOf } from '../../../src/policy/policy.ts';

const read = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../../../catalog/${name}`, import.meta.url), 'utf8'));

const classification = (await read('classification.json')) as Record<string, Classification>;
const catalog = (await read('catalog.json')) as CatalogFile;

test('every catalogue function has been reviewed', () => {
  const unreviewed = catalog.functions.filter((fn) => !Object.hasOwn(classification, fn.name));
  assert.deepEqual(
    unreviewed.map((fn) => fn.name),
    [],
  );
});

/** Names that sound destructive but lose nothing that matters. Each was checked in Moodle's source. */
const HARMLESS_DESPITE_NAME: Record<string, string> = {
  core_auth_request_password_reset: 'only emails a link; the password stays until the person acts',
  core_course_remove_content_item_from_user_favourites: "un-stars an item in one's own chooser",
  core_reportbuilder_filters_reset: "clears the caller's own filter values, a view preference",
  core_user_remove_user_device: "stops push notifications to one of the caller's own phones",
  mod_assign_revert_submissions_to_draft: 'changes a status; the submitted work is kept',
  tiny_autosave_reset_session: "drops the caller's own unsaved editor text",
  tool_usertours_reset_tour: 'shows a help tour again',
};

test('functions with destructive names are destructive or in the reviewed list', () => {
  const destructiveName = /delete|remove|unassign|unenrol|unlink|reset|revert|purge/;
  const exceptions = catalog.functions
    .filter((fn) => destructiveName.test(fn.name) && fn.risk !== 'destructive')
    .map((fn) => fn.name);
  assert.deepEqual(exceptions.toSorted(), Object.keys(HARMLESS_DESPITE_NAME).toSorted());
});

/** Arguments that sound as if they choose or cause a deletion, and do not. Checked in the source. */
const HARMLESS_DESPITE_ARGUMENT: Record<string, string> = {
  core_course_edit_section: 'section_action() only hides, shows, highlights and refreshes',
  core_create_userfeedback_action_record: 'records whether the person answered a survey invitation',
  tool_xmldb_invoke_move_action: 'moves a table, field or key up or down',
};

test('an argument that can delete raises the risk or is in the reviewed list', () => {
  const choosing = /^(action|deleted?|override|overwrite|reset|purge)$/;
  const unruled = catalog.functions
    .filter((fn) => fn.risk === 'write' && !fn.riskByArgument)
    .filter((fn) => propertyNames(fn.input).some((name) => choosing.test(name)))
    .map((fn) => fn.name);
  assert.deepEqual(unruled.toSorted(), Object.keys(HARMLESS_DESPITE_ARGUMENT).toSorted());
});

function propertyNames(schema: JsonSchema | undefined): string[] {
  if (!schema) return [];
  const own = Object.entries(schema.properties ?? {});
  return [
    ...own.flatMap(([name, child]) => [name, ...propertyNames(child)]),
    ...propertyNames(schema.items),
  ];
}

function specOf(name: string): FunctionSpec {
  const spec = catalog.functions.find((fn) => fn.name === name);
  assert.ok(spec, name);
  return spec;
}

test('deleting through a function that usually only changes something is destructive', () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['core_course_edit_module', { action: 'hide' }, { action: 'delete' }],
    ['core_grades_update_grades', { itemnumber: 0 }, { itemdetails: { deleted: true } }],
    ['core_grades_update_grades', { itemdetails: { hidden: 1 } }, { itemdetails: { deleted: 1 } }],
    ['core_user_update_picture', { draftitemid: 7 }, { draftitemid: 0, delete: true }],
    ['tool_dataprivacy_set_context_defaults', { override: false }, { override: true }],
  ];
  for (const [name, change, deletion] of cases) {
    assert.equal(riskOf(specOf(name), change), 'write', `${name} ${JSON.stringify(change)}`);
    assert.equal(riskOf(specOf(name), deletion), 'destructive', name);
  }
});

test('preferences can force a password change on another person, so a person is asked', () => {
  for (const name of ['core_user_set_user_preferences', 'core_user_update_user_preferences']) {
    assert.ok(specOf(name).flags.includes('privilege'), name);
  }
});

test('reading an attempt that has run out of time hands it in, so it is not a read', () => {
  for (const name of [
    'mod_quiz_get_attempt_access_information',
    'mod_quiz_get_attempt_data',
    'mod_quiz_get_attempt_summary',
  ]) {
    assert.equal(specOf(name).risk, 'write', name);
  }
});

test('joining a group or copying a course can open what others wrote, so a person is asked', () => {
  for (const name of [
    'core_group_add_group_members',
    'core_group_assign_grouping',
    'core_course_duplicate_course',
  ]) {
    assert.ok(specOf(name).flags.includes('privilege'), name);
  }
});
