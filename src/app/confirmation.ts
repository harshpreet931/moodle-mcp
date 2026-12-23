import { createHash } from 'node:crypto';
import { MoodleError } from '../moodle/types.ts';
import type { SiteInfo } from '../moodle/types.ts';
import type { CheckedStep } from './steps.ts';

/** More than this nobody reads before approving. It holds the longest private message, twice. */
const MAX_MESSAGE_CHARS = 20_000;
/** Longer texts are shown once, even if several calls send them. */
const REPEATABLE_CHARS = 200;

export interface Proposal {
  tool: string;
  input: unknown;
  summary: string;
  steps: CheckedStep[];
}

/** Identifies exactly what was approved: any difference gives another digest. */
export function digestOf({ tool, input, summary, steps }: Proposal): string {
  const calls = steps.map((step) =>
    step.kind === 'call' ? step.call : { ...step.upload, sha256: hash(step.file.data) },
  );
  return hash(JSON.stringify({ tool, input, summary, calls }));
}

function hash(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * What a person reads before approving: the summary, and what will really run. Nothing is cut,
 * because whatever is left out could hold what they would have refused.
 */
export function confirmMessage(proposal: Proposal, site: SiteInfo, siteUrl: string): string {
  const shown = new Set<string>();
  const steps = proposal.steps.map((step, i) => `${i + 1}. ${describe(step, shown)}`);
  const message = [
    `${plain(site.siteName)} (${siteUrl}), as ${plain(site.fullName)}`,
    plain(proposal.summary),
    ['This will run:', ...steps].join('\n'),
  ].join('\n\n');
  if (message.length <= MAX_MESSAGE_CHARS) return message;
  throw new MoodleError(
    'invalid_arguments',
    `This is too long for a person to check: ${message.length} characters, at most ${MAX_MESSAGE_CHARS}.`,
    { hint: 'Nothing was changed. Make several smaller changes, each approved on its own.' },
  );
}

/** `shown` collects the long texts that earlier steps have already shown. */
function describe(step: CheckedStep, shown: Set<string>): string {
  if (step.kind === 'upload') {
    return `upload ${plain(step.file.name)} (${step.file.data.length} bytes)`;
  }
  const args = JSON.stringify(step.call.args, (_key, value: unknown) => {
    if (typeof value !== 'string' || value.length <= REPEATABLE_CHARS) return value;
    if (shown.has(value)) return '(same text as above)';
    shown.add(value);
    return value;
  });
  return `${step.call.fn} (${step.risk}) ${plain(revealHidden(args))}`;
}

/** Writes characters that a screen does not show as codes: they are sent like all others. */
function revealHidden(text: string): string {
  return text.replaceAll(
    /\p{Cf}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
}

/** Names come from site users. Line breaks or hidden characters could imitate this message. */
function plain(text: string): string {
  return text
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replaceAll(/\p{Cf}/gu, '')
    .trim();
}
