import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import type { UploadedFile } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { textPart } from '../shared/text-part.ts';
import { toMarkdown } from '../shared/text.ts';
import { readTool, writeTool } from '../types.ts';
import { decodeText } from './courses-text.ts';

export const readFile = readTool({
  name: 'moodle_read_file',
  title: 'Read a file',
  description:
    'Opens a file of this Moodle site by the URL that other moodle_* tools return, such as a handout or a submitted file. Text comes back directly, web pages as Markdown, long files in parts. Other files, such as PDF or images, are saved in the files directory of this server, if it has one. For a page or book in a course, use moodle_read_activity.',
  input: z.strictObject({
    url: z.string().max(2_000).describe('File URL containing /pluginfile.php/'),
    cursor,
  }),
  output: z.strictObject({
    filename: z.string(),
    mime_type: z.string(),
    size: z.int().describe('Bytes'),
    text: z.string().optional(),
    next_cursor: z.string().optional().describe('Present when there is more text'),
    saved_to: z.string().optional().describe('Path on the machine of this server'),
    note: z.string().optional(),
  }),
  requires: [],
  async run({ url, cursor }, ctx) {
    const file = await ctx.download(url);
    const about = { filename: file.filename, mime_type: file.mimeType, size: file.data.length };
    const text = decodeText(file);
    if (text !== undefined) {
      const readable = file.mimeType === 'text/html' ? toMarkdown(text) : text;
      return { ...about, ...textPart(readable, cursor, ctx.maxResultChars) };
    }
    if (!ctx.saveFile) {
      return {
        ...about,
        note: 'This file is not text, so it cannot be shown here. The user can open the URL in a browser, or the operator can set "files-root" so that files are saved.',
      };
    }
    const { path } = await ctx.saveFile(file.filename, file.data);
    return { ...about, saved_to: path };
  },
});

export const uploadFile = writeTool({
  name: 'moodle_upload_file',
  title: 'Upload a file',
  risk: 'write',
  description:
    'Uploads one file from the files directory of this server to your private draft area in Moodle and returns its draft_item_id. Nobody else sees the file until another tool uses that id: pass it to moodle_save_submission to hand the file in. To hand in several files together, give the draft_item_id of the first upload with each further one. Moodle deletes unused drafts after a few days.',
  input: z.strictObject({
    path: z.string().min(1).describe('Path inside the files directory, relative or absolute'),
    draft_item_id: z
      .int()
      .positive()
      .optional()
      .describe('Adds the file to this earlier upload; left out, a new draft area is started'),
  }),
  output: z.strictObject({
    draft_item_id: z.int(),
    filename: z.string().describe('Differs from yours if the draft area already had that name'),
    size: z.int().describe('Bytes'),
  }),
  requires: [],
  needsFilesRoot: true,
  async plan({ path, draft_item_id: itemId }, { site }) {
    if (!site.canUpload) {
      throw new MoodleError('permission', 'This token may not upload files.', {
        hint: 'A Moodle administrator can tick "Can upload files" in the settings of its web service.',
      });
    }
    const where = itemId === undefined ? 'a new private draft area' : `draft area ${itemId}`;
    return {
      summary: `Upload the file "${path}" to ${where} in Moodle. Nobody else can see it until it is handed in or attached.`,
      calls: [{ upload: { path, ...(itemId !== undefined && { itemId }) } }],
    };
  },
  async report([result]) {
    const { itemId, filename, size } = result as UploadedFile;
    return { draft_item_id: itemId, filename, size };
  },
});
