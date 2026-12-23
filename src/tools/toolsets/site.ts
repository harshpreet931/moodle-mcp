import * as z from 'zod/v4';
import type { HiddenTool, Toolset } from '../types.ts';
import { readTool } from '../types.ts';

const HOW_TO_ENABLE: Record<HiddenTool['reason'], string> = {
  access: 'The operator can raise the "access" setting of this server.',
  surface: 'The operator can set "surface" to "hybrid", or add the tool to "tools".',
  toolset: 'The operator can add the toolset to "toolsets", or the tool to "tools".',
  not_in_service:
    'A Moodle administrator can add the functions in missing_functions to the web service of this token. Those that begin with local_mcpbridge come with the companion plugin; an older Moodle may lack others.',
  policy: 'The operator has forbidden this with "deny", "allow" or "exclude-tools".',
  files: 'The operator can set "files-root" to a directory for uploads and downloads.',
};

/**
 * Verified against Moodle 5.3 in docs/research/moodle-api-inventory.md. `solvedBy` is the companion
 * plugin's function that fills the gap.
 */
const CORE_GAPS: { gap: string; solvedBy?: string }[] = [
  {
    gap: 'create activities other than subsections; duplicating an existing one works',
    solvedBy: 'local_mcpbridge_create_activity',
  },
  {
    gap: 'change the settings of an activity; renaming, moving and hiding work',
    solvedBy: 'local_mcpbridge_update_activity',
  },
  { gap: 'import questions', solvedBy: 'local_mcpbridge_import_questions' },
  { gap: 'add chosen questions to a quiz', solvedBy: 'local_mcpbridge_add_quiz_questions' },
  { gap: 'list roles', solvedBy: 'local_mcpbridge_list_roles' },
  { gap: 'back up or restore courses' },
  { gap: 'read or change site settings, or run scheduled tasks' },
  { gap: 'read activity logs' },
];

const getSiteInfo = readTool({
  name: 'moodle_get_site_info',
  title: 'Get site information',
  description:
    'Tells which Moodle site this is, which user you act as, what this server may do (access level and toolsets), which tools are hidden and how to enable them, and what Moodle cannot do over web services. Use it first when a tool seems to be missing or a request is refused.',
  input: z.strictObject({}),
  output: z.strictObject({
    site: z.strictObject({ name: z.string(), url: z.string(), release: z.string() }),
    user: z.strictObject({
      id: z.int(),
      username: z.string(),
      name: z.string(),
      is_site_admin: z.boolean(),
    }),
    access: z.enum(['read', 'write', 'destructive']),
    toolsets: z.array(z.string()),
    hidden_tools: z.array(
      z.strictObject({ reason: z.string(), tools: z.array(z.string()), how_to_enable: z.string() }),
    ),
    missing_functions: z
      .record(z.string(), z.array(z.string()))
      .optional()
      .describe('By tool, what the web service of the token lacks. A tool not hidden does less'),
    version_note: z.string().optional(),
    not_possible: z.array(z.string()).describe('Moodle offers no web service for these here'),
  }),
  requires: [],
  async run(_input, { site, siteUrl, surface, catalog }) {
    const byReason = Map.groupBy(surface.hidden, (entry) => entry.reason);
    return {
      site: { name: site.siteName, url: siteUrl, release: site.release },
      user: {
        id: site.userId,
        username: site.username,
        name: site.fullName,
        is_site_admin: site.isSiteAdmin,
      },
      access: surface.access,
      toolsets: surface.toolsets,
      hidden_tools: [...byReason].map(([reason, entries]) => ({
        reason,
        tools: entries.map((entry) => entry.tool),
        how_to_enable: HOW_TO_ENABLE[reason],
      })),
      ...(Object.keys(surface.missingFunctions).length > 0 && {
        missing_functions: surface.missingFunctions,
      }),
      version_note: versionNote(site.release, catalog.release),
      not_possible: CORE_GAPS.filter(
        ({ solvedBy }) => solvedBy === undefined || !site.functions.has(solvedBy),
      ).map(({ gap }) => gap),
    };
  },
});

function versionNote(site: string, catalog: string): string | undefined {
  const [here, described] = [branchOf(site), branchOf(catalog)];
  if (here === described) return undefined;
  return `This site runs Moodle ${here}, but the descriptions of its functions come from ${described}: some functions may be absent or take other arguments. The operator can export the site's own with docker/export-functions.php and set "catalog".`;
}

/** "5.3.2 (Build: 20261012)" is of branch 5.3; functions change only between branches. */
function branchOf(release: string): string {
  return /^\d+\.\d+/.exec(release)?.[0] ?? release;
}

export const toolset: Toolset = {
  name: 'site',
  description: 'The site, the user and what this server may do',
  default: true,
  tools: [getSiteInfo],
};
