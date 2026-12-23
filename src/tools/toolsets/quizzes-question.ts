import { convert, createTurndown } from '../shared/html.ts';
import type { Element } from '../shared/html.ts';

/** Parts of a rendered question that are for the page only, or repeated by other fields. */
const CHROME = ['info', 'history', 'commentlink', 'accesshide', 'visually-hidden'];
/** Blocks around one answer option, which belongs on one line. */
const INLINE = ['answernumber', 'flex-fill', 'd-flex'];

const turndown = createTurndown({ bulletListMarker: '-' });

// Rules rather than remove(), which cannot take out headings.
turndown.addRule('chrome', { filter: hasOneOf(CHROME), replacement: () => '' });
turndown.addRule('option', {
  filter: hasOneOf(INLINE),
  replacement: (content) => `${content.trim()} `,
});
// The answer of the student is often only in the state of a form field, which Markdown lacks.
turndown.addRule('field', {
  filter: 'input',
  replacement: (_content, node) => describeField(node as unknown as Element),
});
turndown.addRule('choice', {
  filter: 'select',
  replacement: (_content, node) => {
    const chosen = (node as unknown as Element).querySelector('option[selected]');
    return `[answer: ${chosen?.textContent.trim() || 'none'}]`;
  },
});

function hasOneOf(names: string[]): (node: unknown) => boolean {
  return (node) => names.some((name) => (node as Element).classList.contains(name));
}

function describeField(field: Element): string {
  const type = field.getAttribute('type');
  if (type === 'hidden' || type === 'submit' || type === 'button') return '';
  if (type === 'radio' || type === 'checkbox') {
    return field.hasAttribute('checked') ? '[x] ' : '[ ] ';
  }
  return `[answer: ${field.getAttribute('value') || 'none'}]`;
}

/** A question as Moodle renders it for review: its text, the answer given and any feedback. */
export function questionToMarkdown(html: string): string {
  return convert(turndown, html)
    .replace(/(\[[x ]\]) +/g, '$1 ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
