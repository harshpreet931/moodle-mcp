# Adding a tool

First ask whether it should exist. Every function of Moodle can already be found and called through the
gateway. A tool earns its place when it saves calls or prevents mistakes: it joins several functions,
turns ids into names, or knows a trap. If it only renames one function, improve the catalogue instead.

## A reading tool, step by step

`moodle_list_reports` in `src/tools/toolsets/reports.ts` is a complete small one.

**1. Look at the real answer.** Read the function in Moodle's source and call it on the dev site.
Descriptions are often incomplete. This one counts pages from 0 and gives names as HTML.

**2. Write the test** in `test/unit/tools/reports.test.ts`. `fakeContext` gives canned answers by
function name and records what was asked.

**3. Write the tool.**

```ts
const listReports = readTool({
  name: 'moodle_list_reports',
  title: 'List custom reports',
  description:
    'Lists the custom reports of this site that you may see, with what each one is about. Get the rows of one with moodle_run_report. …',
  input: z.strictObject({ cursor }),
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
    return page(rows, { offset, hasMore }, ctx.maxResultChars);
  },
});
```

The real one adds a `note` when the list is empty, so that the assistant knows why.

- The description is two to four sentences: what it gives, when to use another tool, side effects.
- `requires` names every function the tool cannot do without. If the token lacks one, the tool is
  hidden and `doctor` says why. What it can do without goes in `uses`; ask `ctx.availability` first.
- Use what is in `src/tools/shared`: `cursor` and `cmid` fields, `page`, `plainName`, `toMarkdown`,
  `isoTime`, `resolveModule`, `findPeople`.
- Name things as elsewhere: `cmid`, `course_id`, `user_id`, `items`, `next_cursor`, `total`, `note`.

**4. Add it to the `tools` of its toolset.** A new toolset also goes in `src/tools/toolsets/index.ts`.

**5. Add it to `test/unit/tools/surface.json`.** That test also checks names and functions, and how
much room the default list takes. Correct the number of tools in `README.md` and `docs/settings.md`, and
add a new toolset to the table in `docs/settings.md` and in `docs/ARCHITECTURE.md`; a test checks the
first two.

**6. Test it on a real Moodle** in `test/contract/reports.test.ts`, as someone who may and someone who
may not. Create your own course and delete it with `deleteCourse`.

Run `npm run check` and `npm run test:contract`.

## A tool that changes something

Use `writeTool`. It has no `run`. `plan` reads what it needs and returns a summary and the exact calls;
the application gets approval, performs them and nothing else, and passes the answers and the plan to `report`. See
`moodle_rename_activity` in `src/tools/toolsets/editing.ts`.

- The summary is what a person reads before approving: names, numbers and consequences. People
  also get their id, because names repeat (`describePerson`); nothing else needs one.
- If a function replaces everything, read the current values with `text: 'edit'` and send them back.
- If Moodle can accept a call and still change nothing, let `report` read the result again.
- A function's risk is set in `catalog/classification.json`. After changing it, run `npm run catalog`.
  Its description is in `catalog/descriptions`; write your own, never copy Moodle's.
