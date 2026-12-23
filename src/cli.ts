#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createApplication } from './app/application.ts';
import type { Application } from './app/types.ts';
import { ConfigError, describeSettings, loadConfig } from './config/load.ts';
import type { AppConfig } from './config/types.ts';
import { serveOverHttp } from './mcp/http.ts';
import { createServerFactory } from './mcp/server.ts';
import { serveOverStdio } from './mcp/stdio.ts';
import { MoodleError } from './moodle/types.ts';
import { toolsets } from './tools/toolsets/index.ts';

const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;

const NO_BEARER = 'No bearer is set: every program on this machine can use this server.';

type Command = (settings: string[]) => Promise<void>;

const COMMANDS: Record<string, Command> = { serve, doctor, config: showConfig };

const USAGE = `Usage: moodle-mcp [command] [settings]

Commands
  serve    Run the MCP server (default)
  doctor   Check the connection to Moodle and explain which tools are available
  config   Show every setting in use and where it came from

  --help, --version

Example
  MOODLE_URL=https://moodle.example.org MOODLE_TOKEN_FILE=~/.moodle-token moodle-mcp doctor
`;

async function main(argv: string[]): Promise<void> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`${USAGE}\n${describeSettings()}`);
    return;
  }
  if (argv.includes('--version')) {
    console.log(version());
    return;
  }
  const named = argv[0] !== undefined && !argv[0].startsWith('-');
  const name = named ? argv[0] : 'serve';
  const command = Object.entries(COMMANDS).find(([known]) => known === name)?.[1];
  if (!command) {
    console.error(`There is no command "${name}".\n\n${USAGE}`);
    process.exitCode = EXIT_USAGE;
    return;
  }
  await command(named ? argv.slice(1) : argv);
}

/** Over stdio, stdout belongs to the protocol, so everything meant for people goes to stderr. */
async function serve(settings: string[]): Promise<void> {
  const { config } = await loadConfig({ argv: settings, env: process.env });
  const app = await createApplication(config);
  const factory = createServerFactory(app, { version: version() });
  if (config.transport.kind === 'stdio') {
    closeOnSignal(serveOverStdio(factory));
    return;
  }
  const server = await serveOverHttp(factory, config.transport);
  closeOnSignal(server);
  if (!config.transport.bearer) console.error(NO_BEARER);
  console.error(`Serving ${app.site.siteName} as ${app.site.username} at ${server.url}`);
}

function closeOnSignal(server: { close: () => Promise<void> }): void {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    // Once: a second signal ends the process at once.
    process.once(signal, () => {
      server.close().catch(fail);
    });
  }
}

async function showConfig(settings: string[]): Promise<void> {
  const { config, sources } = await loadConfig({ argv: settings, env: process.env });
  for (const [place, source] of Object.entries(sources)) {
    const value = valueAt(config, place);
    // Some settings only choose where others are read from and are not part of the result.
    if (value !== undefined) console.log(`${place} = ${JSON.stringify(value)}  (${source})`);
  }
}

function valueAt(config: AppConfig, place: string): unknown {
  let value: unknown = config;
  for (const key of place.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = Object.entries(value).find(([name]) => name === key)?.[1];
  }
  return value;
}

async function doctor(settings: string[]): Promise<void> {
  const { config } = await loadConfig({ argv: settings, env: process.env });
  const app = await createApplication(config);
  const { site } = app;
  const info = await readSiteInfo(app);
  const hidden = info.hidden_tools.flatMap(({ reason, tools }) =>
    tools.map((name) => ({ name, reason })),
  );
  const report = [
    `Site      ${site.siteName}, ${config.site.url}`,
    `Moodle    ${site.release}`,
    `User      ${site.fullName} (${site.username})`,
    `Service   ${site.functions.size} functions available to this token`,
    `Access    ${config.policy.access}; approval by a person: ${config.policy.confirm}`,
    `Tools     ${app.tools.length} listed`,
    '',
    'Toolsets',
    ...describeToolsets(app, hidden),
    ...section(
      'Why tools are missing',
      info.hidden_tools.map((group) => `${group.reason}: ${group.how_to_enable}`),
    ),
    ...section(
      'Functions that tools would use and the token lacks',
      Object.entries(info.missing_functions ?? {}).map(
        ([tool, fns]) => `${tool}: ${fns.join(', ')}`,
      ),
    ),
    ...section('Warnings', [
      ...findWarnings(app, config),
      ...(info.version_note === undefined ? [] : [info.version_note]),
    ]),
  ];
  console.log(report.join('\n'));
}

function section(title: string, lines: string[]): string[] {
  return lines.length > 0 ? ['', title, ...lines.map((line) => `  ${line}`)] : [];
}

interface SiteReport {
  hidden_tools: { reason: string; tools: string[]; how_to_enable: string }[];
  missing_functions?: Record<string, string[]>;
  version_note?: string;
}

interface Hidden {
  name: string;
  reason: string;
}

/** `moodle_get_site_info` already explains this to agents; it answers even when not listed. */
async function readSiteInfo(app: Application): Promise<SiteReport> {
  const siteInfo = toolsets
    .flatMap((set) => set.tools)
    .find((tool) => tool.name === 'moodle_get_site_info');
  if (!siteInfo) return { hidden_tools: [] };
  const outcome = await app.invoke(
    siteInfo,
    {},
    { signal: new AbortController().signal, progress: async () => {} },
  );
  if (outcome.kind === 'error') throw outcome.error;
  if (outcome.kind !== 'ok') return { hidden_tools: [] };
  return outcome.data as unknown as SiteReport;
}

function describeToolsets(app: Application, hidden: Hidden[]): string[] {
  const listed = new Set(app.tools.map((tool) => tool.name));
  const reasons = new Map(hidden.map(({ name, reason }) => [name, reason]));
  return toolsets.map((set) => {
    const working = set.tools.filter((tool) => listed.has(tool.name)).length;
    const missing = set.tools
      .filter((tool) => !listed.has(tool.name))
      .map((tool) => `${tool.name} (${reasons.get(tool.name) ?? 'hidden'})`);
    const count = `${working} of ${set.tools.length}`.padEnd(8);
    const rest = missing.length > 0 ? `  missing: ${missing.join(', ')}` : '';
    return `  ${set.name.padEnd(12)} ${count}${rest}`.trimEnd();
  });
}

function findWarnings({ site }: Application, config: AppConfig): string[] {
  const { policy, transport } = config;
  const warnings: string[] = [];
  if (site.isSiteAdmin) {
    warnings.push(
      'The token belongs to a site administrator, so Moodle itself will refuse almost nothing. Use an account that has only the rights this work needs.',
    );
  }
  if (policy.confirm === 'never' && policy.access !== 'read') {
    warnings.push('"confirm" is "never": an agent can change this site without asking anyone.');
  }
  if (transport.kind === 'http' && !transport.bearer) warnings.push(NO_BEARER);
  if (!site.canDownload) {
    warnings.push(
      'The web service of the token does not allow downloads, so pages, books and files cannot be read. Tick "Can download files" in its settings.',
    );
  }
  if (!site.canUpload && config.filesRoot !== undefined) {
    warnings.push(
      'The web service of the token does not allow uploads. Tick "Can upload files" in its settings.',
    );
  }
  return warnings;
}

function version(): string {
  const file = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(file) as { version: string }).version;
}

function fail(error: unknown): void {
  console.error(explain(error));
  process.exitCode = error instanceof ConfigError ? EXIT_USAGE : EXIT_FAILURE;
}

function explain(error: unknown): string {
  if (error instanceof ConfigError) {
    return `${error.message}\n\nRun moodle-mcp --help for all settings.`;
  }
  if (error instanceof MoodleError) {
    return [error.message, error.hint].filter((line) => line !== undefined).join('\n');
  }
  if (!(error instanceof Error)) return String(error);
  if ('code' in error && error.code === 'EADDRINUSE') {
    return 'The port is already in use. Choose another with --http-port.';
  }
  return error.message;
}

main(process.argv.slice(2)).catch(fail);
