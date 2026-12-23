import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cmid, cursor } from '../shared/inputs.ts';
import { kindOf, readModule, withArticle } from '../shared/modules.ts';
import { plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { roomBeside, textPart } from '../shared/text-part.ts';
import { toMarkdown } from '../shared/text.ts';
import type { ToolContext } from '../types.ts';
import { readTool } from '../types.ts';
import { activityState, readContents, shapeState } from './courses-contents.ts';
import type { MoodleFile, MoodleModule } from './courses-contents.ts';
import { descriptionReaders, readDescription } from './courses-description.ts';
import { decodeText } from './courses-text.ts';

const file = z.strictObject({
  name: z.string(),
  folder: z.string().optional(),
  size: z.int().describe('Bytes'),
  mime_type: z.string().optional(),
  url: z.string().describe('For moodle_read_file'),
});

const chapter = z.strictObject({
  chapter_id: z.int(),
  title: z.string(),
  subchapter: z.literal(true).optional(),
  hidden: z.literal(true).optional().describe('Hidden from students'),
});

const content = {
  text: z.string().optional().describe('Markdown; for a file, its own text'),
  chapters: z.array(chapter).optional().describe('Of a book'),
  files: z.array(file).optional(),
  link: z.string().optional().describe('Where a URL activity leads'),
  next_cursor: z.string().optional().describe('Present when there is more text or more files'),
  note: z.string().optional(),
};

type Content = { [K in keyof typeof content]?: z.input<(typeof content)[K]> };

interface Request {
  module: MoodleModule;
  intro: string;
  chapterId: number | undefined;
  cursor: string | undefined;
  /** Characters the content may use. */
  room: number;
}

type Reader = (request: Request, ctx: ToolContext) => Promise<Content>;

const READERS: Record<string, Reader> = {
  page: readPage,
  book: readBook,
  resource: readResource,
  folder: async ({ module, cursor, room }) => listFiles(module, cursor, room),
  imscp: async ({ module, cursor, room }) => listFiles(module, cursor, room),
  label: async ({ intro, cursor, room }) => textPart(intro, cursor, room),
  url: async ({ module }) => {
    const link = module.contents?.[0]?.fileurl;
    if (link) return { link };
    return {
      note: 'Moodle did not give the target of this link. The user can open it at the url.',
    };
  },
};

/** Where to go on with activities whose substance is what people do in them. */
const TOOLS: Record<string, string[]> = {
  assign: ['moodle_get_submission', 'moodle_list_submissions'],
  quiz: ['moodle_list_quiz_attempts'],
  forum: ['moodle_list_discussions'],
};

export const readActivity = readTool({
  name: 'moodle_read_activity',
  title: 'Read an activity',
  description:
    'Shows what one activity or resource of a course contains: the text of a page, text area or text file, the chapters of a book, the files of a folder, the target of a link. For assignments, quizzes, forums and other types it gives the description, dates and your completion, and names the tools that show more; the closing date of an assignment is in moodle_list_assignments. Find the cmid with moodle_get_course. Reading here does not mark the activity as viewed.',
  input: z.strictObject({
    cmid,
    chapter_id: z
      .int()
      .positive()
      .optional()
      .describe('Chapter of a book to read; without it a book gives its table of contents'),
    cursor,
  }),
  output: z.strictObject({
    cmid: z.int(),
    name: z.string(),
    type: z.string(),
    course_id: z.int(),
    url: z.string().optional().describe('For the user, in a browser'),
    ...activityState,
    description: z.string().optional(),
    ...content,
    continue_with: z.array(z.string()).optional().describe('Tools that show more'),
  }),
  requires: ['core_course_get_course_module', 'core_course_get_contents'],
  uses: descriptionReaders,
  async run({ cmid, chapter_id: chapterId, cursor }, ctx) {
    const cm = await readModule(ctx, cmid);
    if (chapterId !== undefined && cm.modname !== 'book') {
      throw new MoodleError(
        'invalid_arguments',
        `"${plainName(cm.name)}" is ${withArticle(kindOf(cm.modname))}, not a book.`,
        {
          hint: 'Leave out chapter_id.',
        },
      );
    }
    const sections = await readContents(ctx, cm.course, { cmid });
    const module = sections.flatMap((section) => section.modules).find(({ id }) => id === cmid);
    if (!module) throw notListed(cmid);

    const reader = READERS[cm.modname];
    const description = cm.intro ?? (await readDescription(ctx, cm, module));
    const intro = toMarkdown(description);
    const about = {
      cmid,
      name: plainName(module.name),
      type: cm.modname,
      course_id: cm.course,
      url: module.url,
      ...shapeState(module),
      ...(intro && cm.modname !== 'label' && { description: intro }),
      // Subsections are the only type that has none.
      ...(description === undefined &&
        cm.modname !== 'subsection' && {
          note: 'This site did not give the description of the activity. The user can read it at the url.',
        }),
      ...(!reader && { continue_with: toolsFor(cm.modname, ctx) }),
    };
    if (!reader) return about;
    const room = roomBeside(about, ctx.maxResultChars);
    return { ...about, ...(await reader({ module, intro, chapterId, cursor, room }, ctx)) };
  },
});

/** Without its name: who cannot see an activity should not learn about it here. */
function notListed(cmid: number): MoodleError {
  return new MoodleError(
    'not_found',
    `The activity with cmid ${cmid} is not shown on the course page.`,
    {
      hint: 'It may be hidden, in a hidden section, or in the middle of being deleted.',
    },
  );
}

function toolsFor(modname: string, { surface }: ToolContext): string[] | undefined {
  const names = TOOLS[modname] ?? ['moodle_find_functions'];
  const usable = names.filter((name) => !surface.hidden.some(({ tool }) => tool === name));
  return usable.length > 0 ? usable : undefined;
}

async function readPage({ module, cursor, room }: Request, ctx: ToolContext): Promise<Content> {
  const files = module.contents ?? [];
  // Moodle puts the text last, after the attached files, one of which may have the same name.
  const text = files.findLast(({ filename }) => filename === 'index.html');
  if (!text?.fileurl) return {};
  return textPart(await readHtml(text.fileurl, files, '/', ctx), cursor, room);
}

async function readBook(
  { module, chapterId, cursor, room }: Request,
  ctx: ToolContext,
): Promise<Content> {
  const files = module.contents ?? [];
  const chapters = tableOfContents(files);
  if (chapterId === undefined) return { chapters };

  const folder = `/${chapterId}/`;
  const text = files.find(
    ({ filepath, filename }) => filepath === folder && filename === 'index.html',
  );
  if (!text?.fileurl) {
    throw new MoodleError('not_found', `This book has no chapter ${chapterId}.`, {
      hint: 'Leave out chapter_id to list the chapters.',
    });
  }
  return textPart(await readHtml(text.fileurl, files, folder, ctx), cursor, room);
}

interface MoodleChapter {
  title: string;
  /** "<chapter id>/index.html" */
  href: string;
  level: number;
  hidden: string | number;
  subitems: MoodleChapter[];
}

function tableOfContents(files: MoodleFile[]): z.input<typeof chapter>[] {
  const structure = files.find(({ type }) => type === 'content')?.content ?? '[]';
  const chapters = JSON.parse(structure) as MoodleChapter[];
  return chapters
    .flatMap((main) => [main, ...main.subitems])
    .map(({ title, href, level, hidden }) => ({
      chapter_id: Number.parseInt(href, 10),
      title: plainName(title),
      ...(level > 0 && { subchapter: true as const }),
      ...(Number(hidden) === 1 && { hidden: true as const }),
    }));
}

/** Moodle names the files of a page or chapter relative to it; here only full URLs are of use. */
async function readHtml(
  url: string,
  files: MoodleFile[],
  folder: string,
  ctx: ToolContext,
): Promise<string> {
  const { data } = await ctx.download(url);
  const urls = new Map(
    files.map(({ filepath, filename, fileurl }) => [`${filepath}${filename}`, fileurl]),
  );
  const html = new TextDecoder()
    .decode(data)
    .replaceAll(/\b(src|href)="([^":?#]+)"/g, (attribute, name: string, path: string) => {
      const target = urls.get(folder + decodePath(path));
      return target ? `${name}="${target}"` : attribute;
    });
  return toMarkdown(html);
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

async function readResource({ module, cursor, room }: Request, ctx: ToolContext): Promise<Content> {
  const files = (module.contents ?? []).map(shapeFile);
  const [main] = files;
  if (!main) return { files };
  // Other types can be large and would only be thrown away.
  if (!main.mime_type?.startsWith('text/')) return { files };
  const downloaded = await ctx.download(main.url);
  const text = decodeText(downloaded) ?? '';
  const readable = downloaded.mimeType === 'text/html' ? toMarkdown(text) : text;
  return { files, ...textPart(readable, cursor, roomBeside(files, room)) };
}

function listFiles(module: MoodleModule, cursor: string | undefined, room: number): Content {
  const offset = readCursor(cursor);
  const files = (module.contents ?? []).filter(({ type }) => type === 'file').map(shapeFile);
  const { items, next_cursor } = page(files.slice(offset), { offset, hasMore: false }, room);
  return { files: items, ...(next_cursor && { next_cursor }) };
}

function shapeFile(from: MoodleFile): z.input<typeof file> {
  const folder = from.filepath === '/' ? undefined : from.filepath;
  return {
    name: from.filename,
    ...(folder && { folder }),
    size: from.filesize,
    mime_type: from.mimetype,
    url: from.fileurl ?? '',
  };
}
