import TurndownService from 'turndown';
import { plainName } from './names.ts';

/** What is used of a DOM element; this project does not include the types of the DOM. */
export interface Element {
  classList: { contains(name: string): boolean };
  textContent: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selector: string): Element | null;
  querySelectorAll(selector: string): Iterable<Element>;
}

/** A converter that keeps tables, which Turndown alone runs together. */
export function createTurndown(options: TurndownService.Options): TurndownService {
  const turndown = new TurndownService(options);
  turndown.remove(['script', 'style']);
  turndown.addRule('cell', {
    filter: ['td', 'th'],
    replacement: (content) =>
      `| ${content
        .trim()
        .replaceAll('|', '\\|')
        .replaceAll(/\s*\n\s*/g, ' ')} `,
  });
  turndown.addRule('row', {
    filter: 'tr',
    replacement: (content) => `\n${content.replaceAll('\n', '')}|\n`,
  });
  turndown.addRule('rows', {
    filter: ['thead', 'tbody', 'tfoot'],
    replacement: (content) => `\n${content.trim()}\n`,
  });
  turndown.addRule('caption', {
    filter: 'caption',
    replacement: (content) => `\n\n${content}\n\n`,
  });
  turndown.addRule('table', {
    filter: 'table',
    replacement: (content, node) =>
      `\n\n${hasMergedCells(node as unknown as Element) ? content : underlineFirst(content)}\n\n`,
  });
  return turndown;
}

/** Markdown cannot merge cells: such a table stays one line for each row. */
function hasMergedCells(table: Element): boolean {
  return [...table.querySelectorAll('[colspan], [rowspan]')].some((cell) =>
    ['colspan', 'rowspan'].some((name) => Number(cell.getAttribute(name) ?? 1) > 1),
  );
}

/** Markdown takes the first row for the header, whether it is one or not. */
function underlineFirst(rows: string): string {
  return rows.replace(/^\|.*\|$/m, (row) => {
    const columns = row.replaceAll('\\|', '').split('|').length - 2;
    return `${row}\n|${' --- |'.repeat(columns)}`;
  });
}

/** Beyond these the conversion can take many seconds, in which the server answers nobody. */
const MAX_HTML_CHARS = 200_000;
const MAX_DEPTH = 30;

/** Long or deeply nested HTML becomes plain text without its formatting. */
export function convert(turndown: TurndownService, html: string): string {
  const isSimple = html.length <= MAX_HTML_CHARS && depthOf(html) <= MAX_DEPTH;
  return isSimple ? turndown.turndown(html) : toPlainText(html);
}

/** Elements that hold nothing, or that a browser closes by itself. */
const UNNESTED = new Set(
  'area base br col embed hr img input link meta source track wbr p li dt dd tr td th thead tbody tfoot option'.split(
    ' ',
  ),
);

function depthOf(html: string): number {
  let depth = 0;
  let deepest = 0;
  for (const [, slash, name = ''] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)/gi)) {
    if (UNNESTED.has(name.toLowerCase())) continue;
    depth = Math.max(depth + (slash ? -1 : 1), 0);
    deepest = Math.max(deepest, depth);
  }
  return deepest;
}

/** Every step takes time in proportion to the length, whatever the HTML looks like. */
function toPlainText(html: string): string {
  const text = withoutScripts(html)
    .replaceAll(/<\/?(?:p|div|br|li|tr|h[1-6]|blockquote|pre)\b[^<>]*>/gi, '\n')
    .replaceAll(/<\/?[a-z!][^<>]*>/gi, ' ');
  const lines = plainName(text)
    .split('\n')
    .map((line) => line.trim());
  return lines.filter((line, i) => line || lines[i - 1]).join('\n');
}

function withoutScripts(html: string): string {
  return html
    .split(/(?=<(?:script|style)\b)/i)
    .map((part) => {
      if (!/^<(?:script|style)\b/i.test(part)) return part;
      const end = part.search(/<\/(?:script|style)\b/i);
      return end === -1 ? '' : part.slice(end);
    })
    .join('');
}
