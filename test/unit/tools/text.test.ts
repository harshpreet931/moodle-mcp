import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireNoFormatting, toHtml, toMarkdown } from '../../../src/tools/shared/text.ts';

test('a table keeps its rows, its columns and its empty cells', () => {
  const html = `<p>Plan</p><table><caption>Weeks</caption>
    <thead><tr><th>Week</th><th>Topic</th><th></th></tr></thead>
    <tbody><tr><td>1</td><td></td><td><p>a|b</p><p>c</p></td></tr>
    <tr><td>2</td><td><b>Heat</b></td><td>&nbsp;</td></tr></tbody></table><p>End</p>`;
  assert.deepEqual(toMarkdown(html).split('\n'), [
    'Plan',
    '',
    'Weeks',
    '',
    '| Week | Topic |  |',
    '| --- | --- | --- |',
    '| 1 |  | a\\|b c |',
    '| 2 | **Heat** |  |',
    '',
    'End',
  ]);
});

test('a table with merged cells stays one line for each row', () => {
  const html = '<table><tr><td colspan="2">All</td></tr><tr><td>a</td><td>b</td></tr></table>';
  assert.equal(toMarkdown(html), '| All |\n| a | b |');
});

test('HTML that would block the server becomes plain text at once', () => {
  const hostile = {
    nested: '<ul><li>a<br>'.repeat(3_000),
    unclosed: '<b>a'.repeat(50_000),
    scripts: `<p>a</p>${'<script>'.repeat(50_000)}`,
    brackets: `a${'<'.repeat(400_000)}`,
    rows: `a<table>${'<tr><td>a'.repeat(20_000)}</table>`,
    long: '<p>a &amp; b</p>'.repeat(20_000),
  };
  for (const [name, html] of Object.entries(hostile)) {
    const start = performance.now();
    assert.match(toMarkdown(html), /^a/, name);
    assert.ok(performance.now() - start < 1_000, name);
  }
  assert.match(toMarkdown(hostile.long), /^a & b\n\na & b\n/);
  assert.equal(toMarkdown(`${'<div>'.repeat(40)}x<style>y</style>`), 'x');
});

test('plain text comes back exactly as it was written', () => {
  for (const text of [
    '2 * 3 * 4, a_b_c and [1] # 5',
    '1. one\n2. two\n\n- three',
    'a < b && c > "d" \\ `e`',
    '# not a heading\n\n    ',
  ]) {
    assert.equal(toMarkdown(toHtml(text)), text.trim());
    assert.equal(toMarkdown(toHtml(toMarkdown(toHtml(text)))), text.trim());
  }
  assert.equal(toMarkdown('<p>2 * 3 <b>x</b></p>'), '2 \\* 3 **x**');
});

test('an address that a filter made a link reads as it was written', () => {
  const link = (href: string, text = href) => `<a href="${href}" class="_blanktarget">${text}</a>`;
  assert.equal(
    toMarkdown(`<p>See ${link('https://example.org/a_b?c=1&amp;d')} for *notes*</p>`),
    'See https://example.org/a_b?c=1&d for *notes*',
  );
  assert.equal(toMarkdown(link('http://www.example.org', 'www.example.org')), 'www.example.org');
  assert.equal(
    toMarkdown(link('https://evil.test', 'https://a.test')),
    '[https://a.test](https://evil.test)',
  );
  const start = performance.now();
  toMarkdown(`<a ${'href="x" '.repeat(50_000)}`);
  toMarkdown('<a href="x">'.repeat(20_000));
  assert.ok(performance.now() - start < 1_000);
});

test('only real formatting counts as formatting', () => {
  for (const html of [
    undefined,
    '',
    'a',
    '<p dir="ltr">a<br />b</p>',
    '<div><span>a</span></div>',
  ]) {
    requireNoFormatting(html, false);
  }
  for (const html of ['<p><b>a</b></p>', '<h3>a</h3>', '<p><img src="x"></p>', '<ol><li>a</ol>']) {
    assert.throws(() => requireNoFormatting(html, false), /formatting/);
    requireNoFormatting(html, true);
  }
});
