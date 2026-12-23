import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseUrl } from '../../../src/moodle/url.ts';

test('reads absolute and relative addresses, and gives null for anything else', () => {
  assert.equal(parseUrl('https://moodle.example.org/a')?.pathname, '/a');
  assert.equal(
    parseUrl('../b', 'https://moodle.example.org/a/')?.href,
    'https://moodle.example.org/b',
  );
  assert.equal(parseUrl('/b'), null);
  assert.equal(parseUrl('http://'), null);
});
