import assert from 'node:assert/strict';
import { test } from 'node:test';
import { courseName, plainName } from '../../../src/tools/shared/names.ts';
import { fakeContext } from '../../support/fakes.ts';

test('names lose the escaping of Moodle, once', () => {
  assert.equal(plainName('A &amp; B &#38; C &quot;x&quot;'), 'A & B & C "x"');
  assert.equal(plainName('&amp;lt;'), '&lt;');
  assert.equal(plainName('R&D &unknown;'), 'R&D &unknown;');
});

test('a course that cannot be seen is an error', async () => {
  const ctx = fakeContext({ core_course_get_courses_by_field: { courses: [] } });
  await assert.rejects(courseName(ctx, 9), /no course 9 that you can see/);
});
