import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  type ClientCapabilities,
  createRequestStateCodec,
  inputRequired,
  type InputRequiredResult,
  inputResponse,
  type ServerContext,
} from '@modelcontextprotocol/server';

const QUESTION = 'approval';

/** The SDK waits this long for a person on older protocols; approval must not expire sooner. */
const APPROVAL_SECONDS = 600;

/** What a person was asked to approve. It travels through the client, so it is signed. */
interface ApprovalState {
  id: string;
  tool: string;
  input: string;
  digest: string;
}

export type Answer =
  | { kind: 'none' }
  | { kind: 'refused' }
  /** `digest` identifies the plan that was shown; undefined when it was for another call. */
  | { kind: 'approved'; digest: string | undefined };

export interface Approvals {
  /** For the SDK's `requestState` option: rejects forged and expired state before a tool runs. */
  verify: (state: string, ctx: ServerContext) => Promise<ApprovalState>;
  /**
   * The person's answer carried by this request, if it is an answer to this very call. Each approval
   * counts once.
   */
  answer(ctx: ServerContext, tool: string, input: unknown): Answer;
  ask(request: {
    tool: string;
    input: unknown;
    digest: string;
    message: string;
  }): Promise<InputRequiredResult>;
}

/** The key lives as long as the process, so approvals do not survive a restart. */
export function createApprovals(): Approvals {
  const codec = createRequestStateCodec<ApprovalState>({
    key: randomBytes(32),
    ttlSeconds: APPROVAL_SECONDS,
  });
  /** Ids of approvals already acted on. A person makes each entry, so the set stays small. */
  const used = new Set<string>();

  return {
    verify: (state, ctx) => codec.verify(state, ctx),

    answer(ctx, tool, input) {
      const response = inputResponse(ctx.mcpReq.inputResponses, QUESTION);
      if (response.kind !== 'elicit') return { kind: 'none' };
      if (response.action !== 'accept') return { kind: 'refused' };
      const state = ctx.mcpReq.requestState<ApprovalState>();
      if (state) {
        // A client that repeats a request after a dropped connection must not repeat the change.
        if (used.has(state.id)) return { kind: 'none' };
        used.add(state.id);
      }
      const sameCall = state?.tool === tool && state.input === fingerprint(input);
      return { kind: 'approved', digest: sameCall ? state.digest : undefined };
    },

    async ask({ tool, input, digest, message }) {
      return inputRequired({
        inputRequests: {
          // No fields: accepting the request is the approval, declining it is the refusal.
          [QUESTION]: inputRequired.elicit({
            message,
            requestedSchema: { type: 'object', properties: {} },
          }),
        },
        requestState: await codec.mint({
          id: randomUUID(),
          tool,
          input: fingerprint(input),
          digest,
        }),
      });
    },
  };
}

/** A bare `elicitation: {}` predates modes and means forms. */
export function canAskPerson(client: ClientCapabilities | undefined): boolean {
  const elicitation = client?.elicitation;
  if (!elicitation) return false;
  return elicitation.form !== undefined || elicitation.url === undefined;
}

export const REFUSED =
  'The person declined, so nothing was changed. Do not try again unless they ask for it.';

export function cannotAsk(message: string): string {
  return [
    'Nothing was changed. This needs approval from a person, and this client has no way to ask for it.',
    `Requested: ${message}`,
    'Do not retry. Tell the user that they can use a client that supports MCP elicitation ' +
      '(on protocol 2025-11-25 or older, over stdio only), or that the operator of this server ' +
      'can choose which calls need approval with the MOODLE_CONFIRM setting.',
  ].join('\n');
}

function fingerprint(input: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(input) ?? '')
    .digest('base64url');
}
