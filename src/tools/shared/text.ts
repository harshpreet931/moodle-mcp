import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { convert, createTurndown } from './html.ts';
import { plainName } from './names.ts';

const turndown = createTurndown({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
});

/** Moodle rich text to Markdown, which costs a model far fewer tokens than HTML. */
export function toMarkdown(html: string | null | undefined): string {
  if (!html) return '';
  const text = html.replaceAll(BARE_LINK, '$2');
  return IS_RICH.test(text) ? convert(turndown, text).trim() : fromParagraphs(text);
}

/** An address that is its own link, as Moodle's filter makes of every address in a text. */
const BARE_LINK =
  /<a\b[^<>]{0,200}\bhref="(?:http:\/\/)?([^"<>]+)"[^<>]{0,200}>((?:http:\/\/)?\1)<\/a>/g;

/** Any tag but `p` and `br`, or a character code that `plainName` does not know. */
const IS_RICH = /<(?!\/?(?:p|br)\b[^<>]*>)|&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d{1,6});)[#a-zA-Z]/;

/**
 * The reverse of `toHtml`. Markdown would put a backslash before characters such as "*", and one
 * more each time that somebody reads the text, changes it and writes it back.
 */
function fromParagraphs(html: string): string {
  const text = html
    .replaceAll(/[ \t\r\n]+/g, ' ')
    .replaceAll(/ ?<br\b[^<>]*> ?/g, '\n')
    .replaceAll(/ ?<\/?p\b[^<>]*> ?/g, '\n\n')
    .replaceAll(/\n{3,}/g, '\n\n');
  return plainName(text).trim();
}

/** Plain text to HTML that Moodle stores as FORMAT_HTML. Empty lines separate paragraphs. */
export function toHtml(text: string): string {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return escaped
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.replaceAll('\n', '<br>')}</p>`)
    .join('');
}

/** For tools that replace a stored text by plain text. */
export const dropFormatting = z
  .boolean()
  .default(false)
  .describe('True only if the user agreed that headings, bold, links, lists and images are lost');

/** What is read as Markdown cannot be written back as such: the marks would be stored as text. */
export function requireNoFormatting(current: string | undefined, isDropped: boolean): void {
  if (isDropped || !current || !/<(?!\/?(?:p|br|div|span)\b)[a-z]/i.test(current)) return;
  throw new MoodleError(
    'user_action_required',
    'The current text has formatting, such as headings, bold, links, lists or images. Plain text would replace all of it.',
    {
      hint: 'Nothing was changed. The user can edit the text on the site, or agree to lose the formatting: only then call again with drop_formatting true.',
    },
  );
}

export function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** Moodle's FORMAT_HTML, for the many `*format` arguments. */
export const FORMAT_HTML = 1;
