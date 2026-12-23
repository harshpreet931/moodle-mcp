import { nearestName } from '../catalog/nearest.ts';
import type { Catalog, Risk } from '../catalog/types.ts';
import type { SurfaceConfig } from '../config/types.ts';
import { exceeds } from '../policy/policy.ts';
import type { Availability } from '../policy/types.ts';
import { functionTools } from './full.ts';
import { gateway } from './gateway.ts';
import type { AnyTool, CuratedTool, HiddenTool, Surface, Toolset } from './types.ts';

export interface RegistryOptions {
  toolsets: readonly Toolset[];
  surface: SurfaceConfig;
  access: Risk;
  hasFilesRoot: boolean;
  catalog: Catalog;
  availability: (fn: string) => Availability;
}

export interface Registry {
  tools: AnyTool[];
  /** Names of the selected toolsets. */
  toolsets: string[];
  hidden: HiddenTool[];
  missingFunctions: Surface['missingFunctions'];
}

const NOT_ASKED_FOR = new Set<HiddenTool['reason'] | undefined>(['toolset', 'surface', 'policy']);

/** The gateway is no toolset that could be named in the settings: `surface` brings it in. */
function whyNotChosen(tool: CuratedTool): HiddenTool['reason'] {
  return gateway.tools.includes(tool) ? 'surface' : 'toolset';
}

/** Decides once, at start, which tools exist. A misspelt name in the settings is an error. */
export function buildRegistry(options: RegistryOptions): Registry {
  const { toolsets, surface, catalog, availability } = options;
  const selected = selectToolsets(toolsets, surface.toolsets);
  const functions = surface.surface === 'full' ? functionTools(catalog, availability) : [];

  const curated = [...toolsets, gateway];
  const known = [...curated.flatMap((set) => set.tools), ...functions].map((tool) => tool.name);
  for (const name of [...surface.tools, ...surface.excludeTools]) requireKnown('tool', name, known);

  const chosen = new Set(selected.flatMap((set) => set.tools));
  if (surface.surface !== 'curated') for (const tool of gateway.tools) chosen.add(tool);

  const tools: AnyTool[] = [];
  const hidden: HiddenTool[] = [];
  const missingFunctions: Registry['missingFunctions'] = {};
  for (const tool of curated.flatMap((set) => set.tools)) {
    const wanted = chosen.has(tool) || surface.tools.includes(tool.name);
    const reason = wanted ? reasonToHide(tool, options) : whyNotChosen(tool);
    if (reason) hidden.push({ tool: tool.name, reason });
    else tools.push(tool);
    // Nothing about tools the operator did not choose or has forbidden: adding functions is no help.
    const missing = NOT_ASKED_FOR.has(reason) ? [] : findMissing(tool, options);
    if (missing.length > 0) missingFunctions[tool.name] = missing;
  }
  tools.push(...functions.filter((tool) => !surface.excludeTools.includes(tool.name)));
  return { tools, toolsets: selected.map((set) => set.name), hidden, missingFunctions };
}

function selectToolsets(toolsets: readonly Toolset[], names: string[]): Toolset[] {
  const known = ['default', 'all', ...toolsets.map((set) => set.name)];
  for (const name of names) {
    requireKnown('toolset', name, known, ` The toolsets are: ${known.join(', ')}.`);
  }
  return toolsets.filter(
    (set) =>
      names.includes('all') ||
      names.includes(set.name) ||
      (set.default && names.includes('default')),
  );
}

function requireKnown(kind: string, name: string, known: string[], help = ''): void {
  if (known.includes(name)) return;
  const nearest = nearestName(name, known);
  throw new Error(
    `Unknown ${kind} "${name}".${nearest ? ` Did you mean "${nearest}"?` : ''}${help}`,
  );
}

function reasonToHide(
  tool: CuratedTool,
  { surface, access, hasFilesRoot, availability }: RegistryOptions,
): HiddenTool['reason'] | undefined {
  if (surface.excludeTools.includes(tool.name)) return 'policy';
  if (exceeds(tool.risk, access)) return 'access';
  if (tool.needsFilesRoot && !hasFilesRoot) return 'files';
  const obstacles = tool.requires.map(availability).filter((status) => !status.available);
  if (obstacles.some((status) => status.why === 'policy')) return 'policy';
  return obstacles.length > 0 ? 'not_in_service' : undefined;
}

function findMissing({ requires, uses = [] }: CuratedTool, options: RegistryOptions): string[] {
  return [...requires, ...uses].filter((fn) => {
    const status = options.availability(fn);
    return !status.available && status.why === 'not_in_service';
  });
}
