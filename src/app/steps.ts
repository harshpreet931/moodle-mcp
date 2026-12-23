import type { Risk } from '../catalog/types.ts';
import type { MoodleTransport } from '../moodle/types.ts';
import { MoodleError } from '../moodle/types.ts';
import { audited } from '../policy/audit.ts';
import type { Audit } from '../policy/audit.ts';
import type { Files } from '../policy/files.ts';
import type { Caller, Dispatcher } from '../policy/types.ts';
import type { PlannedCall } from '../tools/types.ts';

type FunctionCall = Extract<PlannedCall, { fn: string }>;
type Upload = Extract<PlannedCall, { upload: unknown }>['upload'];

/** A planned call that passed every check. An upload holds the bytes that were checked. */
export type CheckedStep =
  | { kind: 'call'; call: FunctionCall; risk: Risk; needsConfirmation: boolean }
  | {
      kind: 'upload';
      upload: Upload;
      file: { name: string; data: Uint8Array };
      risk: 'write';
      needsConfirmation: boolean;
    };

export interface StepRunner {
  /** Refuses whatever `perform` would refuse, before anything has happened. */
  check(planned: PlannedCall, caller: Caller): Promise<CheckedStep>;
  /** For steps that a person approved or that need no approval. */
  perform(step: CheckedStep, caller: Caller): Promise<unknown>;
}

export function createStepRunner(deps: {
  dispatcher: Dispatcher;
  transport: MoodleTransport;
  files: Files | undefined;
  audit: Audit;
  confirmUploads: boolean;
}): StepRunner {
  const { dispatcher, transport, files, audit, confirmUploads } = deps;

  function upload(step: Extract<CheckedStep, { kind: 'upload' }>, caller: Caller) {
    const { itemId } = step.upload;
    const call = {
      tool: caller.tool,
      function: 'upload',
      risk: step.risk,
      ids: itemId === undefined ? {} : { itemid: [itemId] },
    };
    const file = { ...step.file, ...(itemId !== undefined && { itemId }) };
    return audited(audit, call, () => transport.upload(file, { signal: caller.signal }));
  }

  return {
    async check(planned, caller) {
      if ('fn' in planned) {
        const { risk, needsConfirmation } = dispatcher.check(planned.fn, planned.args, caller);
        return { kind: 'call', call: planned, risk, needsConfirmation };
      }
      if (!files) {
        throw new MoodleError(
          'policy_denied',
          'This server has no files directory to upload from.',
          {
            hint: 'The operator can set "files-root".',
          },
        );
      }
      return {
        kind: 'upload',
        upload: planned.upload,
        file: await files.read(planned.upload.path),
        risk: 'write',
        needsConfirmation: confirmUploads,
      };
    },

    perform(step, caller) {
      if (step.kind === 'upload') return upload(step, caller);
      const { fn, args } = step.call;
      return dispatcher.call(fn, args, caller, { confirmed: true });
    },
  };
}
