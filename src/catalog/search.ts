import type { JsonSchema } from '../json-schema.ts';
import { ASKING, CHANGING, PARTICLES, SYNONYMS } from './synonyms.ts';
import type { FunctionSearch, FunctionSpec, Risk } from './types.ts';
import { parameterStems, toStems } from './words.ts';

const DEFAULT_LIMIT = 10;

const WEIGHTS = { name: 3, operation: 3, description: 1.5, domain: 1, parameter: 0.5 };
const SYNONYM_WEIGHT = 0.7;
/** How much of the score depends on the query accounting for the whole name of the function. */
const NAME_SHARE = 0.5;
/** For functions that change something when the request only asks, and the other way round. */
const WRONG_INTENT_WEIGHT = 0.6;
/** Logging a page view and deprecated functions are rarely what was meant. */
const SECONDARY_WEIGHT = 0.5;

interface Entry {
  spec: FunctionSpec;
  /** Weight of each stem, summed over the places it occurs in. */
  stems: Map<string, number>;
  /** The part of the name that says what the function does, not where it lives. */
  nameStems: string[];
}

/** One idea in a query: stems that express it, each with how well it does so. */
type Concept = Map<string, number>;

interface Request {
  concepts: Concept[];
  wantsChange: boolean;
}

const phrases = Object.entries(SYNONYMS).map(([phrase, meanings]) => ({
  words: toStems(phrase),
  meanings: meanings.flatMap(toStems),
}));
const synonymsOfWord = new Map(
  phrases.filter(({ words }) => words.length === 1).map((entry) => [entry.words[0], entry.meanings]),
);
const longPhrases = phrases.filter(({ words }) => words.length > 1);
const particles = new Set(PARTICLES);
const asking = new Set(ASKING.flatMap(toStems));
const changing = new Set(CHANGING.flatMap(toStems));

export function createSearch(
  functions: readonly FunctionSpec[],
): (search: FunctionSearch) => FunctionSpec[] {
  const entries = functions.map(toEntry);
  const rarity = measureRarity(entries);

  function score({ spec, stems, nameStems }: Entry, { concepts, wantsChange }: Request): number {
    const points = concepts.map((concept) => bestMatch(stems, concept, rarity));
    const coverage = points.filter((value) => value > 0).length / concepts.length;
    const nameMatch = shareExplained(nameStems, concepts, rarity);
    return (
      points.reduce((sum, value) => sum + value, 0) *
      coverage *
      (1 - NAME_SHARE + NAME_SHARE * nameMatch) *
      (isSecondary(spec) ? SECONDARY_WEIGHT : 1) *
      ((spec.risk !== 'read') === wantsChange ? 1 : WRONG_INTENT_WEIGHT)
    );
  }

  return ({ query, domain, risk, includeInternal = false, limit = DEFAULT_LIMIT }) => {
    const candidates = entries.filter(
      ({ spec }) =>
        (includeInternal || !spec.flags.includes('internal')) &&
        (domain === undefined || spec.domain === domain) &&
        (risk === undefined || canHaveRisk(spec, risk)),
    );
    const wanted = query.trim().toLowerCase();
    const request = toRequest(wanted);
    if (request.concepts.length === 0) {
      return domain === undefined ? [] : firstByName(candidates, limit);
    }
    return candidates
      .map((entry) => ({
        spec: entry.spec,
        score: entry.spec.name === wanted ? Infinity : score(entry, request),
      }))
      .filter((result) => result.score > 0)
      .toSorted((a, b) => b.score - a.score || compareNames(a.spec, b.spec))
      .slice(0, limit)
      .map((result) => result.spec);
  };
}

function toEntry(spec: FunctionSpec): Entry {
  const places: [number, string[]][] = [
    [WEIGHTS.name, toStems(spec.name)],
    [WEIGHTS.operation, Object.keys(spec.riskByArgument?.values ?? {}).flatMap(toStems)],
    [WEIGHTS.description, toStems(spec.description)],
    [WEIGHTS.domain, toStems(spec.domain)],
    [WEIGHTS.parameter, parameterNames(spec.input).flatMap(parameterStems)],
  ];
  const stems = new Map<string, number>();
  for (const [weight, words] of places) {
    for (const word of new Set(words)) stems.set(word, (stems.get(word) ?? 0) + weight);
  }
  const prefix = `${spec.component}_`;
  const action = spec.name.startsWith(prefix) ? spec.name.slice(prefix.length) : spec.name;
  return { spec, stems, nameStems: toStems(action).filter((word) => !particles.has(word)) };
}

function parameterNames(schema: JsonSchema): string[] {
  const nested = Object.entries(schema.properties ?? {}).flatMap(([name, child]) => [
    name,
    ...parameterNames(child),
  ]);
  return schema.items ? [...nested, ...parameterNames(schema.items)] : nested;
}

function measureRarity(entries: Entry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { stems } of entries) {
    for (const word of stems.keys()) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return new Map(
    [...counts].map(([word, count]) => [word, Math.log(1 + entries.length / count)]),
  );
}

function toRequest(query: string): Request {
  const stems = toStems(query);
  const wantsChange =
    stems.some((word) => changing.has(word)) && !stems.some((word) => asking.has(word));
  return { concepts: toConcepts(stems), wantsChange };
}

function toConcepts(stems: string[]): Concept[] {
  let rest = stems;
  const concepts: Concept[] = [];
  for (const { words, meanings } of longPhrases) {
    const without = removeInOrder(rest, words);
    if (!without) continue;
    rest = without;
    concepts.push(new Map(meanings.map((word) => [word, 1])));
  }
  for (const word of new Set(rest)) {
    const synonyms = synonymsOfWord.get(word) ?? [];
    if (particles.has(word) && synonyms.length === 0) continue;
    concepts.push(new Map([...synonyms.map((other) => [other, SYNONYM_WEIGHT] as const), [word, 1]]));
  }
  return concepts;
}

/** `stems` without `words`, which may have others between them ("turn a plugin off"). */
function removeInOrder(stems: string[], words: string[]): string[] | undefined {
  let found = 0;
  const rest = stems.filter((word) => {
    if (word !== words[found]) return true;
    found++;
    return false;
  });
  return found === words.length ? rest : undefined;
}

function bestMatch(
  stems: Map<string, number>,
  concept: Concept,
  rarity: Map<string, number>,
): number {
  let best = 0;
  for (const [word, fit] of concept) {
    best = Math.max(best, fit * (stems.get(word) ?? 0) * (rarity.get(word) ?? 0));
  }
  return best;
}

/** The part of `words`, weighted by rarity, that some concept stands for. */
function shareExplained(
  words: string[],
  concepts: Concept[],
  rarity: Map<string, number>,
): number {
  let explained = 0;
  let total = 0;
  for (const word of words) {
    const weight = rarity.get(word) ?? 0;
    total += weight;
    if (concepts.some((concept) => concept.has(word))) explained += weight;
  }
  return total === 0 ? 0 : explained / total;
}

function isSecondary(spec: FunctionSpec): boolean {
  return spec.deprecated || spec.flags.includes('records_view');
}

function canHaveRisk({ risk, riskByArgument }: FunctionSpec, wanted: Risk): boolean {
  if (!riskByArgument) return risk === wanted;
  // Argument values that nobody listed are destructive.
  return wanted === 'destructive' || Object.values(riskByArgument.values).includes(wanted);
}

function firstByName(entries: Entry[], limit: number): FunctionSpec[] {
  return entries
    .map(({ spec }) => spec)
    .toSorted(compareNames)
    .slice(0, limit);
}

function compareNames(a: FunctionSpec, b: FunctionSpec): number {
  return a.name < b.name ? -1 : Number(a.name > b.name);
}
