import { constants } from 'node:fs';
import { open, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MoodleError } from '../moodle/types.ts';

/** The only directory of this machine that tools can touch. */
export interface Files {
  /** Reads a file by its path in the directory, relative or absolute. */
  read(path: string): Promise<{ name: string; data: Uint8Array }>;
  /** Creates a new file; an existing one is never overwritten. */
  create(suggestedName: string, data: Uint8Array): Promise<{ path: string }>;
}

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

// File systems allow 255 bytes, and a character can take three.
const MAX_STEM_CHARS = 70;
const MAX_EXTENSION_CHARS = 12;
const MAX_ATTEMPTS = 1_000;

export async function openFiles(directory: string): Promise<Files> {
  const root = await realpath(directory).catch(() => directory);
  const isDirectory = await stat(root).then(
    (found) => found.isDirectory(),
    () => false,
  );
  if (!isDirectory) {
    throw new Error(
      `files-root: expected a directory that exists, but there is none at ${directory}`,
    );
  }

  async function locate(path: string): Promise<string> {
    const real = await realpath(resolve(root, path)).catch(() => undefined);
    // One answer for both cases: whether a file exists elsewhere is not the caller's business.
    if (real === undefined || !isInside(root, real) || !(await stat(real)).isFile()) {
      throw notFound(path);
    }
    return real;
  }

  function notFound(path: string): MoodleError {
    return new MoodleError('not_found', `There is no file "${path}" in the files directory.`, {
      hint: `Files must be inside ${root}.`,
    });
  }

  return {
    async read(path) {
      const real = await locate(path);
      const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const { size, dev, ino } = await file.stat();
        // A directory on the way may have become a link to elsewhere just before opening.
        const inside = await stat(await locate(path));
        if (inside.dev !== dev || inside.ino !== ino) throw notFound(path);
        if (size > MAX_FILE_BYTES) {
          throw new MoodleError('invalid_arguments', `"${path}" is larger than 100 MB.`);
        }
        return { name: basename(real), data: await file.readFile() };
      } finally {
        await file.close();
      }
    },

    async create(suggestedName, data) {
      const name = safeName(suggestedName);
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const path = join(root, numbered(name, attempt));
        try {
          await writeFile(path, data, { flag: 'wx', mode: 0o600 });
          return { path };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      throw new MoodleError('invalid_arguments', `Too many files are already called "${name}".`);
    },
  };
}

function isInside(root: string, path: string): boolean {
  const way = relative(root, path);
  return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** Moodle's file names are chosen by its users, so nothing but an ordinary name survives. */
export function safeName(suggested: string): string {
  const last = suggested.split(/[/\\]/).at(-1) ?? '';
  const clean = last.replace(/[\p{C}<>:"|?*]/gu, '').replace(/^[.\s]+|[.\s]+$/g, '');
  const extension = extname(clean);
  if (extension.length > MAX_EXTENSION_CHARS) return clean.slice(0, MAX_STEM_CHARS);
  const stem = clean.slice(0, clean.length - extension.length).slice(0, MAX_STEM_CHARS);
  return `${stem}${extension}` || 'file';
}

function numbered(name: string, attempt: number): string {
  if (attempt === 0) return name;
  const extension = extname(name);
  return `${name.slice(0, name.length - extension.length)} (${attempt})${extension}`;
}
