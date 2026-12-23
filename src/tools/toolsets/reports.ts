import * as z from 'zod/v4';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { page, pageAt, readCursor } from '../shared/page.ts';
import { toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { Toolset } from '../types.ts';
import { readTool } from '../types.ts';

const REPORTS_PER_PAGE = 50;
const ROWS_PER_PAGE = 100;

interface Report {
  id: number;
  name: string;
  sourcename: string;
  timemodified: number;
}

/** Declared as text, but numbers keep their type. */
type Cell = string | number | null;

const listReports = readTool({
  name: 'moodle_list_reports',
  title: 'List custom reports',
  description:
    'Lists the custom reports of this site that you may see, with what each one is about. Get the rows of one with moodle_run_report. Reports are built by administrators in the browser; they are not the grades or progress of a course, for which there are moodle_get_grades and moodle_get_progress.',
  input: z.strictObject({
    cursor,
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        report_id: z.int(),
        name: z.string(),
        about: z.string().describe('What the rows are, such as users or courses'),
        changed: z.string().optional(),
      }),
    ),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_reportbuilder_list_reports'],
  async run({ cursor }, ctx) {
    const offset = readCursor(cursor);
    const { page: number, skip } = pageAt(offset, REPORTS_PER_PAGE);
    const { reports } = await ctx.read<{ reports: Report[] }>('core_reportbuilder_list_reports', {
      page: number,
      perpage: REPORTS_PER_PAGE,
    });
    const rows = reports.slice(skip).map(({ id, name, sourcename, timemodified }) => ({
      report_id: id,
      name: plainName(name),
      about: plainName(sourcename),
      changed: toIso(timemodified),
    }));
    const hasMore = reports.length === REPORTS_PER_PAGE;
    return {
      ...page(rows, { offset, hasMore }, ctx.maxResultChars),
      ...(offset === 0 &&
        rows.length === 0 && {
          note: 'There is no custom report, or none has you in its audience.',
        }),
    };
  },
});

const runReport = readTool({
  name: 'moodle_run_report',
  title: 'Run a custom report',
  description:
    'Gives the current rows of a custom report, found with moodle_list_reports. Filters that you last set on the page of the report in the browser still apply, so rows may be missing for that reason.',
  input: z.strictObject({
    report_id: z.int().positive(),
    cursor,
  }),
  output: z.strictObject({
    name: z.string(),
    columns: z.array(z.string()),
    items: z.array(z.array(z.string().nullable())).describe('Rows, in the order of "columns"'),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_reportbuilder_retrieve_report'],
  async run({ report_id, cursor }, ctx) {
    const offset = readCursor(cursor);
    const { page: number, skip } = pageAt(offset, ROWS_PER_PAGE);
    const { details, data } = await ctx.read<{
      details: { name: string };
      data: { headers: string[]; rows: { columns: Cell[] }[]; totalrowcount: number };
    }>('core_reportbuilder_retrieve_report', {
      reportid: report_id,
      page: number,
      perpage: ROWS_PER_PAGE,
    });
    const rows = data.rows.slice(skip).map(({ columns }) => columns.map(cellText));
    const total = data.totalrowcount;
    return {
      name: plainName(details.name),
      columns: data.headers.map(plainName),
      ...page(rows, { offset, hasMore: offset + rows.length < total, total }, ctx.maxResultChars),
      ...(total === 0 && {
        note: 'No rows. Check the filters set on the page of the report in the browser.',
      }),
    };
  },
});

/** Cells hold links and icons as HTML, but converting plain values would escape "_" and "*". */
function cellText(value: Cell): string | null {
  if (value === null) return null;
  const text = String(value);
  return /<[a-z]/i.test(text) ? toMarkdown(text) : plainName(text);
}

export const toolset: Toolset = {
  name: 'reports',
  description: 'Custom reports',
  default: false,
  tools: [listReports, runReport],
};
