import type { DownloadedFile } from '../../moodle/types.ts';

/** The text of a file; undefined when it is not text. Moodle's MIME types come from file names. */
export function decodeText({ mimeType, data }: DownloadedFile): string | undefined {
  if (mimeType === 'application/pdf') return undefined;
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  if (data.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return mimeType.startsWith('text/') ? new TextDecoder('windows-1252').decode(data) : undefined;
  }
}
