import type * as z from 'zod/v4';
import type { Catalog, FunctionSpec, Risk } from '../catalog/types.ts';
import type { SiteInfo, TextMode } from '../moodle/types.ts';
import type { Availability } from '../policy/types.ts';

export interface HiddenTool {
  tool: string;
  reason: 'access' | 'toolset' | 'surface' | 'not_in_service' | 'policy' | 'files';
}

export interface Surface {
  access: Risk;
  toolsets: string[];
  hidden: HiddenTool[];
  /** By tool, the functions it would use that the web service of the token lacks. */
  missingFunctions: Record<string, string[]>;
}

/** What a tool may use. Nothing here can change Moodle: writes are planned, not performed. */
export interface ToolContext {
  site: SiteInfo;
  siteUrl: string;
  roles: Readonly<Record<string, number>>;
  /** Calls a function judged a read for these arguments; anything else is refused. */
  read<T = unknown>(
    fn: string,
    args?: Record<string, unknown>,
    options?: { text?: TextMode },
  ): Promise<T>;
  /** Fetches a file of this site. */
  download(url: string): Promise<{ filename: string; mimeType: string; data: Uint8Array }>;
  /** Saves into filesRoot under a name that is not taken; undefined when filesRoot is unset. */
  saveFile?(suggestedName: string, data: Uint8Array): Promise<{ path: string }>;
  catalog: Catalog;
  availability(fn: string): Availability;
  /** What this server exposes, for moodle_get_site_info. */
  surface: Surface;
  /** Characters of JSON this result may use; lists fit themselves with `page()`. */
  maxResultChars: number;
  signal: AbortSignal;
  progress(done: number, total: number, message?: string): Promise<void>;
}

/** One change, stated in full before anything happens. */
export type PlannedCall =
  { fn: string; args: Record<string, unknown> } | { upload: { path: string; itemId?: number } };

export interface Plan {
  /**
   * What will happen, for the person approving it: names rather than ids. Must be identical when
   * planned again for unchanged data (no current time), or approval will be asked for twice.
   */
  summary: string;
  /** Performed in order, exactly as written; the first failure stops the rest. */
  calls: PlannedCall[];
}

interface ToolBase<I extends z.ZodObject, O extends z.ZodObject> {
  /** `moodle_<verb>_<noun>`, at most 40 characters. Never rename: add a new tool instead. */
  name: string;
  title: string;
  description: string;
  /** Unknown keys are rejected. Use `z.strictObject` for nested objects too. */
  input: I;
  /** Use `z.looseObject` for anything that carries Moodle data through. */
  output: O;
  /** The tool is hidden unless all of these are available. */
  requires: string[];
  /** Functions used when present; the tool must work without them. */
  uses?: string[];
  needsFilesRoot?: boolean;
}

export interface ReadTool<I extends z.ZodObject, O extends z.ZodObject> extends ToolBase<I, O> {
  risk: 'read';
  run(input: z.output<I>, ctx: ToolContext): Promise<z.input<O>>;
}

export interface WriteTool<I extends z.ZodObject, O extends z.ZodObject> extends ToolBase<I, O> {
  /** The most any planned call may do. */
  risk: 'write' | 'destructive';
  plan(input: z.output<I>, ctx: ToolContext): Promise<Plan>;
  /** Describes what happened. `results` match `plan.calls`; uploads give an `UploadedFile`. */
  report(results: unknown[], input: z.output<I>, ctx: ToolContext, plan: Plan): Promise<z.input<O>>;
}

export type CuratedTool = ReadTool<z.ZodObject, z.ZodObject> | WriteTool<z.ZodObject, z.ZodObject>;

/** One catalogue function listed as a tool of its own (`surface: full`). */
export interface FunctionTool {
  name: string;
  function: FunctionSpec;
}

export type AnyTool = CuratedTool | FunctionTool;

/** These give a tool literal full inference while letting toolsets hold mixed tools. */
export function readTool<I extends z.ZodObject, O extends z.ZodObject>(
  tool: Omit<ReadTool<I, O>, 'risk'>,
): CuratedTool {
  return { ...tool, risk: 'read' } as unknown as CuratedTool;
}

export function writeTool<I extends z.ZodObject, O extends z.ZodObject>(
  tool: WriteTool<I, O>,
): CuratedTool {
  return tool as unknown as CuratedTool;
}

export interface Toolset {
  name: string;
  description: string;
  /** Registered when the operator does not choose toolsets. */
  default: boolean;
  tools: CuratedTool[];
}
