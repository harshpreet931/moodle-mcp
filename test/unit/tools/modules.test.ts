import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoodleError } from '../../../src/moodle/types.ts';
import { resolveModule } from '../../../src/tools/shared/modules.ts';
import { fakeContext } from '../../support/fakes.ts';

const ctx = fakeContext({
  core_course_get_course_module: {
    cm: { id: 7, course: 2, instance: 31, modname: 'assign', name: 'Essay &amp; notes' },
  },
});

test('an activity is found by the number in its URL, with its name as text', async () => {
  assert.deepEqual(await resolveModule(ctx, 7, 'assign'), {
    cmid: 7,
    instance: 31,
    courseId: 2,
    modname: 'assign',
    name: 'Essay & notes',
  });
});

test('the wrong kind of activity is named in words, without a name that may be hidden', async () => {
  await assert.rejects(resolveModule(ctx, 7, 'quiz'), {
    kind: 'invalid_arguments',
    message: 'cmid 7 is an assignment, not a quiz.',
  });
});

test('a cmid that does not exist is named', async () => {
  const none = fakeContext({
    core_course_get_course_module: () => {
      throw new MoodleError('not_found', 'Moodle refused this: invalidrecord.');
    },
  });
  await assert.rejects(resolveModule(none, 9), {
    kind: 'not_found',
    message: 'There is no activity with cmid 9.',
  });
});
