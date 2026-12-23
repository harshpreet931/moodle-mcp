import type { MoodleError, SiteInfo } from '../moodle/types.ts';
import type { AnyTool } from '../tools/types.ts';

export interface InvokeOptions {
  signal: AbortSignal;
  progress(done: number, total: number, message?: string): Promise<void>;
  /** Digest of the plan a human approved, taken from an earlier `confirm` outcome. */
  approved?: string;
}

export type Outcome =
  | { kind: 'ok'; data: Record<string, unknown> }
  /**
   * Nothing has happened yet. Ask a human to approve `message`, then invoke again with
   * `approved: digest`. If the plan changed meanwhile, the answer is a new `confirm`.
   */
  | { kind: 'confirm'; message: string; digest: string }
  | {
      kind: 'error';
      error: MoodleError;
      /** A change was made before this error. */ changed: boolean;
    };

/** The whole server minus the protocol. `mcp/` adapts this; tests drive it directly. */
export interface Application {
  site: SiteInfo;
  /** Fixed for the life of the process. */
  tools: readonly AnyTool[];
  instructions: string;
  /** Validates input (unknown keys rejected) and never throws. */
  invoke(tool: AnyTool, input: unknown, options: InvokeOptions): Promise<Outcome>;
}
