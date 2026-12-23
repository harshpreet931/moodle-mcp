import assert from 'node:assert/strict';
import { createApplication } from '../../src/app/application.ts';
import type { Application, Outcome } from '../../src/app/types.ts';
import type { AppConfig } from '../../src/config/types.ts';
import type { Toolset } from '../../src/tools/types.ts';
import { type Persona, siteOf } from './site.ts';

/** Drives toolsets against the dev site as one person, the way a server started for them would. */
export function startAs(
  persona: Persona,
  toolsets: Toolset[],
  more: { filesRoot?: string; deny?: string[] } = {},
): Promise<Application> {
  const config: AppConfig = {
    site: { ...siteOf(persona), roles: {} },
    policy: {
      access: 'destructive',
      allow: [],
      deny: more.deny ?? [],
      unblock: [],
      confirm: 'writes',
    },
    surface: {
      surface: 'curated',
      toolsets: ['all'],
      tools: [],
      excludeTools: [],
      maxResultChars: 24_000,
    },
    transport: { kind: 'stdio' },
    ...(more.filesRoot && { filesRoot: more.filesRoot }),
  };
  return createApplication(config, { audit: () => {}, toolsets });
}

export async function invoke(
  application: Application,
  name: string,
  input: unknown,
  approved?: string,
): Promise<Outcome> {
  const tool = application.tools.find((each) => each.name === name);
  assert.ok(tool, `${application.site.username} has no tool ${name}`);
  const { signal } = new AbortController();
  return application.invoke(tool, input, {
    signal,
    progress: async () => {},
    ...(approved && { approved }),
  });
}

/** Approves whatever is asked, as a person would. */
export async function approve(
  application: Application,
  name: string,
  input: unknown,
): Promise<Outcome> {
  const outcome = await invoke(application, name, input);
  if (outcome.kind !== 'confirm') return outcome;
  return invoke(application, name, input, outcome.digest);
}

/** The data as a client receives it. */
export function dataOf<T>(outcome: Outcome): T {
  assert.ok(outcome.kind === 'ok', describe(outcome));
  return JSON.parse(JSON.stringify(outcome.data)) as T;
}

/** What the agent is told: the message and the hint. */
export function refusalOf(outcome: Outcome): string {
  assert.ok(outcome.kind === 'error', JSON.stringify(outcome));
  return describe(outcome);
}

/** What a person is asked to approve. */
export function questionOf(outcome: Outcome): string {
  assert.ok(outcome.kind === 'confirm', describe(outcome));
  return outcome.message;
}

function describe(outcome: Outcome): string {
  if (outcome.kind !== 'error') return JSON.stringify(outcome);
  return `${outcome.error.message} ${outcome.error.hint ?? ''}`;
}

export interface Personas {
  use: <T>(persona: Persona, name: string, input: unknown) => Promise<T>;
  refusal: (persona: Persona, name: string, input: unknown) => Promise<string>;
  question: (persona: Persona, name: string, input: unknown) => Promise<string>;
  /** Without approving anything, unless given the digest of a question. */
  invoke: (persona: Persona, name: string, input: unknown, approved?: string) => Promise<Outcome>;
}

export function personasOf(...toolsets: Toolset[]): Personas {
  const applications = new Map<Persona, Promise<Application>>();

  function applicationFor(persona: Persona): Promise<Application> {
    const application = applications.get(persona) ?? startAs(persona, toolsets);
    applications.set(persona, application);
    return application;
  }

  return {
    use: async <T>(persona: Persona, name: string, input: unknown) =>
      dataOf<T>(await approve(await applicationFor(persona), name, input)),
    refusal: async (persona, name, input) =>
      refusalOf(await approve(await applicationFor(persona), name, input)),
    question: async (persona, name, input) =>
      questionOf(await invoke(await applicationFor(persona), name, input)),
    invoke: async (persona, name, input, approved) =>
      invoke(await applicationFor(persona), name, input, approved),
  };
}
