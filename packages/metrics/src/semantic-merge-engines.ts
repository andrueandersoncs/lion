// Generated from specs/metrics/semantic-merge-engines.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure zero-I/O 3-way semantic merge engines and compact Lion JSON formatter extracted from merge-driver.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] latticeJoinNumber is commutative, idempotent, and monotone for ceilings (min) and floors (max) (proved: true, proof/valid?: true)
 */

import { classifyThreeWayMergeConflict } from "./tooling-spine-kernel.ts";

export interface LionFactDocMergeSpec {
  readonly keyOf: (atom: unknown) => string | undefined;
  readonly label: string;
  readonly preferOursOnConflict?: boolean | undefined;
  readonly rejectDuplicateKeys?: boolean | undefined;
  readonly requireEmptyPrefix?: boolean | undefined;
}

export interface LionProgramMergeOptions {
  readonly factKeyOf?: ((atom: unknown) => string | undefined) | undefined;
  readonly label?: string | undefined;
  readonly latticeRatchets?: boolean | undefined;
  readonly onConflict?: ((base: unknown, ours: unknown, theirs: unknown) => unknown | undefined) | undefined;
  readonly preferOursOnConflict?: boolean | undefined;
  readonly singletonFactRelations?: ReadonlySet<string> | undefined;
}

interface FactDocEntry {
  readonly item: unknown;
  readonly key: string;
}

interface ParsedLionFactDoc {
  readonly entries: readonly FactDocEntry[];
  readonly prefix: readonly unknown[];
}

interface ResearchReadmeRow {
  readonly item: string;
  readonly key: string;
}

interface ParsedResearchReadme {
  readonly prefix: string;
  readonly rows: readonly ResearchReadmeRow[];
  readonly suffix: string | null;
}

interface ProgramFactBlock {
  readonly atoms: readonly unknown[];
  readonly group: string;
}

interface ProgramNonFact {
  readonly form: unknown;
  readonly key: string;
  readonly section: ProgramSection;
}

interface ProgramTrailing {
  readonly present: boolean;
  readonly value?: unknown;
}

interface ParsedLionProgram {
  readonly factBlocks: readonly ProgramFactBlock[];
  readonly keyIndices: ReadonlyMap<string, readonly number[]>;
  readonly nonFacts: readonly ProgramNonFact[];
  readonly trailing: ProgramTrailing;
}

export type SemanticMergeResult = | {
      readonly conflicts: readonly [];
      readonly merged: string;
      readonly ok: true;
    }
  | {
      readonly conflicts: readonly string[];
      readonly merged?: undefined;
      readonly ok: false;
      readonly reason: string;
    };

export type FrictionMergeResult = SemanticMergeResult;

export type MessageRulesMergeResult = SemanticMergeResult;

export type PolicyInvariantsMergeResult = SemanticMergeResult;

type ProgramSection = "define" | "invariant" | "relation" | "rule" | "schema";

const MARKDOWN_TABLE_SEP_RE: RegExp = /^\|(?:\s*:?-+:?\s*\|)+$/;

const RESEARCH_ROW_KEY_RE: RegExp = /^\|\s*`([^`]+)`/;

const PROGRAM_SECTION_HEADS: ReadonlySet<string> = new Set<string>(["define", "invariant", "relation", "rule", "schema"]);

const PROGRAM_SECTION_ORDER: readonly ProgramSection[] = ["define", "schema", "relation", "rule", "invariant"];

const POLICY_SINGLETON_FACTS: ReadonlySet<string> = new Set<string>(["complexity_ceiling", "mutation_stale_ceiling", "spec_coverage_floor"]);

const parseLionFactDoc = (text: string, spec: LionFactDocMergeSpec): ParsedLionFactDoc | undefined => {
  try {
    {
      const parsed = JSON.parse(text);
      if (!(Array.isArray(parsed)) || (parsed[0] !== "begin") || (parsed.length < 2)) {
        return undefined;
      }
      const last = parsed.at(-1);
      const prefix = parsed.slice(1, -1);
      if (!(Array.isArray(last)) || (last[0] !== "fact") || ((spec.requireEmptyPrefix === true) && (prefix.length > 0))) {
        return undefined;
      }
      const entries = [] as FactDocEntry[];
      const seen = new Set<string>();
      for (let i = 1; i < last.length; i += 1) {
        {
          const atom = last[i];
          const key = spec.keyOf(atom);
          if ((key === undefined) || ((spec.rejectDuplicateKeys === true) && seen.has(key))) {
            return undefined;
          }
          seen.add(key);
          entries.push({ "item": atom, key });
        }
      }
      return { entries, prefix };
    }
  } catch (_err) {
    return undefined;
  }
};

const resolveThreeWayItem = <T>(baseSerialized: string | undefined, ours: T | undefined, theirs: T | undefined, preferOursOnConflict: boolean): { readonly item?: T | undefined; readonly ok: boolean } => {
  const oursSerialized = ours === undefined ? undefined : JSON.stringify(ours);
  const theirsSerialized = theirs === undefined ? undefined : JSON.stringify(theirs);
  const action = classifyThreeWayMergeConflict((oursSerialized === theirsSerialized), (theirsSerialized === baseSerialized), (oursSerialized === baseSerialized), preferOursOnConflict);
  if (action === 0) {
    return { "item": ours, "ok": true };
  }
  if (action === 1) {
    return { "item": theirs, "ok": true };
  }
  if (action === 2) {
    return { "item": (ours ?? theirs), "ok": true };
  }
  return { "ok": false };
};

/** Commutative, associative, idempotent lattice join for monotonic numeric policy ratchets: joins concurrent tightenings on *_ceiling via min and *_floor via max, while failing closed (undefined) when either side relaxes past base. */
export const mergeLatticeRatchet = (baseAtom: unknown, oursAtom: unknown, theirsAtom: unknown): unknown | undefined => {
  if (!(Array.isArray(oursAtom)) || !(Array.isArray(theirsAtom)) || (oursAtom.length !== theirsAtom.length) || (oursAtom.length < 2)) {
    return undefined;
  }
  const rel = oursAtom[0];
  if (((typeof rel) !== "string") || (rel !== theirsAtom[0])) {
    return undefined;
  }
  const isCeiling = rel.endsWith("_ceiling");
  const isFloor = rel.endsWith("_floor");
  if (!(isCeiling) && !(isFloor)) {
    return undefined;
  }
  const hasBase = Array.isArray(baseAtom) && (baseAtom.length === oursAtom.length) && (baseAtom[0] === rel);
  const out = [rel] as unknown[];
  for (let i = 1; i < oursAtom.length; i += 1) {
    {
      const ov = oursAtom[i];
      const tv = theirsAtom[i];
      if (((typeof ov) !== "number") || ((typeof tv) !== "number")) {
        {
          if (JSON.stringify(ov) === JSON.stringify(tv)) {
            {
              out.push(ov);
              continue;
            }
          }
          return undefined;
        }
      }
      if (hasBase) {
        {
          const bv = ((baseAtom as readonly unknown[]))[i];
          if ((typeof bv) === "number") {
            {
              if (isCeiling && ((ov > bv) || (tv > bv))) {
                return undefined;
              }
              if (isFloor && ((ov < bv) || (tv < bv))) {
                return undefined;
              }
            }
          }
        }
      }
      out.push((isCeiling ? Math.min(ov, tv) : Math.max(ov, tv)));
    }
  }
  return out;
};

/** Pure ACI numeric lattice join for monotonic ratchets (min for ceiling, max for floor). */
export const latticeJoinNumber = (isCeiling: boolean, a: number, b: number): number =>
  isCeiling ? Math.min(a, b) : Math.max(a, b);

const mergeOrderedKeyedEntries = <T>(baseEntries: readonly { readonly item: T; readonly key: string }[], oursEntries: readonly { readonly item: T; readonly key: string }[], theirsEntries: readonly { readonly item: T; readonly key: string }[], preferOurs: boolean, latticeJoin?: (base: T | undefined, ours: T | undefined, theirs: T | undefined) => T | undefined): { readonly conflicts: readonly string[]; readonly merged: readonly T[] } => {
  const baseMap = new Map<string, string>();
  const baseItemMap = new Map<string, T>();
  for (const entry of baseEntries) {
    {
      baseMap.set(entry.key, JSON.stringify(entry.item));
      baseItemMap.set(entry.key, entry.item);
    }
  }
  const oursMap = new Map<string, T>();
  for (const entry of oursEntries) {
    oursMap.set(entry.key, entry.item);
  }
  const theirsMap = new Map<string, T>();
  for (const entry of theirsEntries) {
    theirsMap.set(entry.key, entry.item);
  }
  const orderedKeys = new Set<string>();
  for (const entry of baseEntries) {
    orderedKeys.add(entry.key);
  }
  for (const entry of oursEntries) {
    orderedKeys.add(entry.key);
  }
  for (const entry of theirsEntries) {
    orderedKeys.add(entry.key);
  }
  const merged = [] as T[];
  const conflicts = [] as string[];
  for (const key of orderedKeys) {
    {
      const res = resolveThreeWayItem(baseMap.get(key), oursMap.get(key), theirsMap.get(key), preferOurs);
      if (!(res.ok)) {
        {
          const joined = latticeJoin === undefined ? undefined : latticeJoin(baseItemMap.get(key), oursMap.get(key), theirsMap.get(key));
          if (joined !== undefined) {
            merged.push(joined);
          } else {
            conflicts.push(key);
          }
        }
      } else if (res.item !== undefined) {
        merged.push(res.item);
      }
    }
  }
  return { conflicts, merged };
};

const formatCompactInline = (value: unknown): string => {
  if (Array.isArray(value)) {
    {
      const parts = [] as string[];
      for (const item of value) {
        parts.push(formatCompactInline(item));
      }
      return `${"["}${parts.join(", ")}${"]"}`;
    }
  }
  if (((typeof value) === "object") && (value !== null)) {
    {
      const entries = Object.entries((value as Record<string, unknown>));
      if (entries.length === 0) {
        return "{}";
      }
      const pairs = [] as string[];
      for (const entry of entries) {
        pairs.push(`${JSON.stringify(entry[0])}${": "}${formatCompactInline(entry[1])}`);
      }
      return `${"{ "}${pairs.join(", ")}${" }"}`;
    }
  }
  return JSON.stringify(value);
};

const shouldExpandLionArray = (arr: readonly unknown[], depth: number): boolean => {
  if ((depth === 0) && (arr[0] === "begin")) {
    return true;
  }
  return (arr[0] === "fact") && (arr.length > 2);
};

const formatCompactNode = (value: unknown, indent: number, maxInlineWidth: number, depth: number): string => {
  if (Array.isArray(value)) {
    {
      if (value.length === 0) {
        return "[]";
      }
      if (!(shouldExpandLionArray(value, depth))) {
        {
          const inline = formatCompactInline(value);
          if ((indent + inline.length) <= maxInlineWidth) {
            return inline;
          }
        }
      }
      const pad = (" ").repeat((indent + 2));
      const closePad = (" ").repeat(indent);
      const items = [] as string[];
      for (const item of value) {
        items.push(`${pad}${formatCompactNode(item, (indent + 2), maxInlineWidth, (depth + 1))}`);
      }
      return `${"[\n"}${items.join(",\n")}${"\n"}${closePad}${"]"}`;
    }
  }
  if (((typeof value) === "object") && (value !== null)) {
    {
      const entries = Object.entries((value as Record<string, unknown>));
      if (entries.length === 0) {
        return "{}";
      }
      const inline = formatCompactInline(value);
      if ((indent + inline.length) <= maxInlineWidth) {
        return inline;
      }
      const pad = (" ").repeat((indent + 2));
      const closePad = (" ").repeat(indent);
      const props = [] as string[];
      for (const entry of entries) {
        props.push(`${pad}${JSON.stringify(entry[0])}${": "}${formatCompactNode(entry[1], (indent + 2), maxInlineWidth, (depth + 1))}`);
      }
      return `${"{\n"}${props.join(",\n")}${"\n"}${closePad}${"}"}`;
    }
  }
  return JSON.stringify(value);
};

/** Formats a Lion JSON program compactly (matching Biome's 80-column style): short arrays and objects stay inline, while top-level ["begin", ...] and multi-atom ["fact", ...] blocks keep one entry per line without the 2x line explosion produced by JSON.stringify(doc, null, 2). */
export const formatCompactLionJson = (value: unknown, maxInlineWidth?: number): string => {
  const width = maxInlineWidth ?? 80;
  return `${formatCompactNode(value, 0, width, 0)}${"\n"}`;
};

/** Generic 3-way semantic union-merger for Lion ["begin", ...prefix, ["fact", ...]] JSON documents. Reconciles declaration/rule prefixes and merges fact atoms by spec.keyOf in deterministic order (base, then ours, then theirs), failing safely with conflicting keys when both sides diverge on the same key. */
export const mergeLionFactDocJson = (baseText: string | undefined, oursText: string, theirsText: string, spec: LionFactDocMergeSpec): SemanticMergeResult => {
  const base = baseText === undefined ? undefined : parseLionFactDoc(baseText, spec);
  const ours = parseLionFactDoc(oursText, spec);
  const theirs = parseLionFactDoc(theirsText, spec);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": `${"invalid "}${spec.label}${" JSON structure"}` };
  }
  const preferOurs = spec.preferOursOnConflict === true;
  const resolvedPrefix = spec.requireEmptyPrefix === true ? { "item": ([] as readonly unknown[]), "ok": true } : resolveThreeWayItem((base === undefined ? undefined : JSON.stringify(base.prefix)), ours.prefix, theirs.prefix, preferOurs);
  if (!(resolvedPrefix.ok) || (resolvedPrefix.item === undefined)) {
    return { "conflicts": ["<rules-prefix>"], "ok": false, "reason": `${"conflicting edits to "}${spec.label}${" relation/rule declarations"}` };
  }
  const baseEntries = base === undefined ? ([] as readonly FactDocEntry[]) : base.entries;
  const factRes = mergeOrderedKeyedEntries(baseEntries, ours.entries, theirs.entries, preferOurs);
  if (factRes.conflicts.length > 0) {
    return { "conflicts": factRes.conflicts, "ok": false, "reason": `${"conflicting edits to "}${spec.label}${" key(s): "}${factRes.conflicts.join(", ")}` };
  }
  const mergedDoc = ["begin", ...(resolvedPrefix.item), ["fact", ...(factRes.merged)]];
  return { "conflicts": [], "merged": formatCompactLionJson(mergedDoc), "ok": true };
};

const frictionLessonKey = (atom: unknown): string | undefined => {
  if (Array.isArray(atom) && (atom.length >= 7) && (atom[0] === "friction_lesson") && ((typeof atom[1]) === "string")) {
    return atom[1] as string;
  }
  return undefined;
};

/** Canonical 3-way semantic union-merger for policy/friction.json and policy/friction/*.json, keyed by friction_lesson id. */
export const mergeFrictionJson = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): FrictionMergeResult => {
  const preferOurs = options === undefined ? undefined : options.preferOursOnConflict;
  return mergeLionFactDocJson(baseText, oursText, theirsText, { "keyOf": frictionLessonKey, "label": "friction_lesson", "preferOursOnConflict": preferOurs, "rejectDuplicateKeys": true, "requireEmptyPrefix": true });
};

/** Convenience wrapper over mergeFrictionJson returning the merged JSON text or undefined on same-id conflict / malformed input. */
export const mergeFrictionLessonsJson = (baseText: string, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): string | undefined => {
  const result = mergeFrictionJson(baseText, oursText, theirsText, options);
  if (result.ok) {
    return result.merged;
  }
  return undefined;
};

/** Convenience wrapper over mergeFrictionJson that prefers ours on same-id divergence and falls back to oursText on malformed JSON. */
export const mergeFrictionJsonTexts = (baseText: string, oursText: string, theirsText: string): string => {
  return mergeFrictionLessonsJson(baseText, oursText, theirsText, { "preferOursOnConflict": true }) ?? oursText;
};

const messageRuleFactKey = (fact: unknown): string => {
  if (Array.isArray(fact) && ((typeof fact[0]) === "string")) {
    {
      const head = fact[0] as string;
      if (((head === "stated") || (head === "kept")) && ((typeof fact[1]) === "string")) {
        return `${head}${":"}${(fact[1] as string)}`;
      }
      if (head === "reads") {
        return `${"reads:"}${JSON.stringify(fact[1])}`;
      }
    }
  }
  return `${"raw:"}${JSON.stringify(fact)}`;
};

/** Canonical 3-way semantic union-merger for packages/metrics/src/message-rules.json, keyed by stated/kept rule name and reads message text. */
export const mergeMessageRulesJson = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): MessageRulesMergeResult => {
  const preferOurs = options === undefined ? undefined : options.preferOursOnConflict;
  return mergeLionFactDocJson(baseText, oursText, theirsText, { "keyOf": messageRuleFactKey, "label": "message-rules", "preferOursOnConflict": preferOurs });
};

const findRunsTableHeaderIdx = (lines: readonly string[], runsHeadingIdx: number): number => {
  for (let i = runsHeadingIdx + 1; i < lines.length - 1; i += 1) {
    {
      const line = lines[i] ?? "";
      const next = lines[(i + 1)] ?? "";
      if ((line.trimStart()).startsWith("|") && MARKDOWN_TABLE_SEP_RE.test(next.trim())) {
        return i;
      }
    }
  }
  return -1;
};

const parseResearchReadme = (text: string): ParsedResearchReadme | undefined => {
  const lines = text.split("\n");
  let runsHeadingIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    {
      const line = lines[i] ?? "";
      if (line.trim() === "## Runs") {
        {
          runsHeadingIdx = i;
          break;
        }
      }
    }
  }
  if (runsHeadingIdx === -1) {
    return undefined;
  }
  const headerIdx = findRunsTableHeaderIdx(lines, runsHeadingIdx);
  if (headerIdx === -1) {
    return undefined;
  }
  const sepIdx = headerIdx + 1;
  let rowEndIdx = sepIdx + 1;
  const rows = [] as ResearchReadmeRow[];
  const seenKeys = new Set<string>();
  while (rowEndIdx < lines.length) {
    {
      const line = lines[rowEndIdx] ?? "";
      if (!((line.trimStart()).startsWith("|"))) {
        break;
      }
      const match = RESEARCH_ROW_KEY_RE.exec(line.trimStart());
      const key = match === null ? undefined : match[1];
      if ((key === undefined) || seenKeys.has(key)) {
        return undefined;
      }
      seenKeys.add(key);
      rows.push({ "item": line, key });
      rowEndIdx += 1;
    }
  }
  const suffix = rowEndIdx < lines.length ? (lines.slice(rowEndIdx)).join("\n") : null;
  return { "prefix": (lines.slice(0, (sepIdx + 1))).join("\n"), rows, suffix };
};

/** Canonical 3-way semantic union-merger for research/README.md, keyed by Markdown run id (| `<run>` ) in the ## Runs table. */
export const mergeResearchReadmeMarkdown = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): SemanticMergeResult => {
  const base = baseText === undefined ? undefined : parseResearchReadme(baseText);
  const ours = parseResearchReadme(oursText);
  const theirs = parseResearchReadme(theirsText);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": "invalid research/README.md Runs table structure" };
  }
  const preferOurs = !(options === undefined) && (options.preferOursOnConflict === true);
  const resolvedPrefix = resolveThreeWayItem((base === undefined ? undefined : JSON.stringify(base.prefix)), ours.prefix, theirs.prefix, preferOurs);
  if (!(resolvedPrefix.ok) || (resolvedPrefix.item === undefined)) {
    return { "conflicts": ["<prefix>"], "ok": false, "reason": "conflicting edits to research/README.md prose before ## Runs" };
  }
  const resolvedSuffix = resolveThreeWayItem((base === undefined ? undefined : JSON.stringify(base.suffix)), ours.suffix, theirs.suffix, preferOurs);
  if (!(resolvedSuffix.ok) || (resolvedSuffix.item === undefined)) {
    return { "conflicts": ["<suffix>"], "ok": false, "reason": "conflicting edits to research/README.md prose after ## Runs" };
  }
  const baseRows = base === undefined ? ([] as readonly ResearchReadmeRow[]) : base.rows;
  const rowRes = mergeOrderedKeyedEntries(baseRows, ours.rows, theirs.rows, preferOurs);
  if (rowRes.conflicts.length > 0) {
    return { "conflicts": rowRes.conflicts, "ok": false, "reason": `${"conflicting edits to research/README.md run(s): "}${rowRes.conflicts.join(", ")}` };
  }
  const parts = [resolvedPrefix.item, ...(rowRes.merged)] as string[];
  if (resolvedSuffix.item !== null) {
    parts.push(resolvedSuffix.item);
  }
  return { "conflicts": [], "merged": parts.join("\n"), "ok": true };
};

const extractRelationKeyIndices = (form: readonly unknown[]): { readonly indices: readonly number[]; readonly name: string } | undefined => {
  if ((form[0] !== "relation") || ((typeof form[1]) !== "string") || !(Array.isArray(form[2])) || ((typeof form[3]) !== "object") || (form[3] === null)) {
    return undefined;
  }
  const meta = form[3] as { readonly key?: unknown };
  const metaKey = meta.key;
  if (!(Array.isArray(metaKey)) || (metaKey.length === 0)) {
    return undefined;
  }
  const cols = form[2] as readonly unknown[];
  const indices = [] as number[];
  for (const col of metaKey) {
    {
      const idx = cols.indexOf(col);
      if (idx < 0) {
        return undefined;
      }
      indices.push(idx);
    }
  }
  return { indices, "name": (form[1] as string) };
};

const nonFactKeyOf = (section: ProgramSection, form: readonly unknown[]): string => {
  if (((section === "define") || (section === "relation") || (section === "schema")) && ((typeof form[1]) === "string")) {
    return `${section}${":"}${(form[1] as string)}`;
  }
  return `${section}${":"}${JSON.stringify(form)}`;
};

const parseLionProgram = (text: string): ParsedLionProgram | undefined => {
  try {
    {
      const parsed = JSON.parse(text);
      if (!(Array.isArray(parsed)) || (parsed[0] !== "begin") || (parsed.length < 2)) {
        return undefined;
      }
      const factBlocks = [] as ProgramFactBlock[];
      const keyIndices = new Map<string, readonly number[]>();
      const nonFacts = [] as ProgramNonFact[];
      let trailing = { "present": false } as ProgramTrailing;
      for (let i = 1; i < parsed.length; i += 1) {
        {
          const form = parsed[i];
          if (!(Array.isArray(form))) {
            {
              if (i !== (parsed.length - 1)) {
                return undefined;
              }
              trailing = { "present": true, "value": form };
              continue;
            }
          }
          const head = form[0];
          if (head === "fact") {
            {
              const atoms = form.slice(1);
              const firstAtom = atoms[0];
              const group = Array.isArray(firstAtom) && ((typeof firstAtom[0]) === "string") ? (firstAtom[0] as string) : `${"block-"}${factBlocks.length.toString()}`;
              factBlocks.push({ atoms, group });
              continue;
            }
          }
          if (((typeof head) !== "string") || !(PROGRAM_SECTION_HEADS.has((head as string)))) {
            return undefined;
          }
          const section = head as ProgramSection;
          const relKey = extractRelationKeyIndices(form);
          if (relKey !== undefined) {
            keyIndices.set(relKey.name, relKey.indices);
          }
          nonFacts.push({ form, "key": nonFactKeyOf(section, form), section });
        }
      }
      return { factBlocks, keyIndices, nonFacts, trailing };
    }
  } catch (_err) {
    return undefined;
  }
};

const deriveProgramFactKey = (atom: unknown, keyIndices: ReadonlyMap<string, readonly number[]>, options?: LionProgramMergeOptions): string => {
  if ((options !== undefined) && (options.factKeyOf !== undefined)) {
    {
      const custom = options.factKeyOf(atom);
      if (custom !== undefined) {
        return custom;
      }
    }
  }
  if (Array.isArray(atom) && ((typeof atom[0]) === "string")) {
    {
      const rel = atom[0] as string;
      if ((options !== undefined) && (options.singletonFactRelations !== undefined) && options.singletonFactRelations.has(rel)) {
        return `${"threshold:"}${rel}`;
      }
      const indices = keyIndices.get(rel);
      if (indices !== undefined) {
        {
          const keyVals = [] as unknown[];
          for (const idx of indices) {
            keyVals.push(atom[(idx + 1)]);
          }
          return `${"fact:"}${rel}${":"}${JSON.stringify(keyVals)}`;
        }
      }
    }
  }
  return `${"fact:"}${JSON.stringify(atom)}`;
};

const flattenProgramFacts = (doc: ParsedLionProgram | undefined, keyIndices: ReadonlyMap<string, readonly number[]>, options?: LionProgramMergeOptions): { readonly entries: readonly FactDocEntry[]; readonly groups: ReadonlyMap<string, string> } => {
  const entries = [] as FactDocEntry[];
  const groups = new Map<string, string>();
  if (doc === undefined) {
    return { entries, groups };
  }
  for (const block of doc.factBlocks) {
    for (const atom of block.atoms) {
      {
        const key = deriveProgramFactKey(atom, keyIndices, options);
        entries.push({ "item": atom, key });
        if (!(groups.has(key))) {
          groups.set(key, block.group);
        }
      }
    }
  }
  return { entries, groups };
};

const groupMergedFacts = (mergedAtoms: readonly unknown[], keyIndices: ReadonlyMap<string, readonly number[]>, groupMaps: readonly ReadonlyMap<string, string>[], options?: LionProgramMergeOptions): unknown[] => {
  const byGroup = new Map<string, unknown[]>();
  const groupOrder = [] as string[];
  for (const atom of mergedAtoms) {
    {
      const key = deriveProgramFactKey(atom, keyIndices, options);
      let group = undefined as string | undefined;
      for (const gm of groupMaps) {
        {
          group = gm.get(key);
          if (group !== undefined) {
            break;
          }
        }
      }
      const resolvedGroup = group ?? "facts";
      const list = byGroup.get(resolvedGroup);
      if (list === undefined) {
        {
          groupOrder.push(resolvedGroup);
          byGroup.set(resolvedGroup, [atom]);
        }
      } else {
        list.push(atom);
      }
    }
  }
  const blocks = [] as unknown[];
  for (const g of groupOrder) {
    blocks.push(["fact", ...((byGroup.get(g) ?? []))]);
  }
  return blocks;
};

const pickProgramSectionEntries = (doc: ParsedLionProgram | undefined, section: ProgramSection): readonly FactDocEntry[] => {
  const entries = [] as FactDocEntry[];
  if (doc === undefined) {
    return entries;
  }
  for (const e of doc.nonFacts) {
    if (e.section === section) {
      entries.push({ "item": e.form, "key": e.key });
    }
  }
  return entries;
};

/** General 3-way semantic union-merger for declarative Lion ["begin", ...] programs containing define, schema, relation, multi-block fact, rule, invariant, and optional trailing return value forms. Uses relation "key" metadata automatically for keyed fact deduplication and fails safely with conflicting keys when both sides diverge on the same declaration or key. */
export const mergeLionProgramJson = (baseText: string | undefined, oursText: string, theirsText: string, options?: LionProgramMergeOptions): SemanticMergeResult => {
  const label = options === undefined ? "lion-program" : (options.label ?? "lion-program");
  const base = baseText === undefined ? undefined : parseLionProgram(baseText);
  const ours = parseLionProgram(oursText);
  const theirs = parseLionProgram(theirsText);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": `${"invalid "}${label}${" Lion program JSON structure"}` };
  }
  const keyIndices = new Map<string, readonly number[]>();
  if (base !== undefined) {
    for (const entry of base.keyIndices) {
      keyIndices.set(entry[0], entry[1]);
    }
  }
  for (const entry of ours.keyIndices) {
    keyIndices.set(entry[0], entry[1]);
  }
  for (const entry of theirs.keyIndices) {
    keyIndices.set(entry[0], entry[1]);
  }
  const preferOurs = !(options === undefined) && (options.preferOursOnConflict === true);
  const mergedBySection = new Map<ProgramSection, readonly unknown[]>();
  const conflicts = [] as string[];
  for (const section of PROGRAM_SECTION_ORDER) {
    {
      const res = mergeOrderedKeyedEntries(pickProgramSectionEntries(base, section), pickProgramSectionEntries(ours, section), pickProgramSectionEntries(theirs, section), preferOurs);
      conflicts.push(...(res.conflicts));
      mergedBySection.set(section, res.merged);
    }
  }
  const baseFacts = flattenProgramFacts(base, keyIndices, options);
  const oursFacts = flattenProgramFacts(ours, keyIndices, options);
  const theirsFacts = flattenProgramFacts(theirs, keyIndices, options);
  const useLattice = (options !== undefined) && (options.latticeRatchets === true);
  const conflictHook = options === undefined ? undefined : (options.onConflict !== undefined ? options.onConflict : (useLattice ? mergeLatticeRatchet : undefined));
  const factRes = mergeOrderedKeyedEntries(baseFacts.entries, oursFacts.entries, theirsFacts.entries, preferOurs, conflictHook);
  conflicts.push(...(factRes.conflicts));
  const baseTrailing = (base !== undefined) && base.trailing.present ? JSON.stringify(base.trailing.value) : undefined;
  const oursTrailing = ours.trailing.present ? ours.trailing.value : undefined;
  const theirsTrailing = theirs.trailing.present ? theirs.trailing.value : undefined;
  const trailingRes = resolveThreeWayItem(baseTrailing, oursTrailing, theirsTrailing, preferOurs);
  if (!(trailingRes.ok)) {
    conflicts.push("<trailing-value>");
  }
  if (conflicts.length > 0) {
    return { conflicts, "ok": false, "reason": `${"conflicting edits to "}${label}${" key(s): "}${conflicts.join(", ")}` };
  }
  const factBlocks = groupMergedFacts(factRes.merged, keyIndices, [baseFacts.groups, oursFacts.groups, theirsFacts.groups], options);
  const mergedDoc = ["begin", ...((mergedBySection.get("define") ?? [])), ...((mergedBySection.get("schema") ?? [])), ...((mergedBySection.get("relation") ?? [])), ...(factBlocks), ...((mergedBySection.get("rule") ?? [])), ...((mergedBySection.get("invariant") ?? []))] as unknown[];
  if (trailingRes.item !== undefined) {
    mergedDoc.push(trailingRes.item);
  }
  return { "conflicts": [], "merged": formatCompactLionJson(mergedDoc), "ok": true };
};

/** Canonical 3-way semantic merger for policy/repo-invariants.json. */
export const mergePolicyInvariantsJson = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): SemanticMergeResult => {
  const preferOurs = options === undefined ? undefined : options.preferOursOnConflict;
  return mergeLionProgramJson(baseText, oursText, theirsText, { "label": "repo-invariants", "latticeRatchets": true, "preferOursOnConflict": preferOurs, "singletonFactRelations": POLICY_SINGLETON_FACTS });
};

const docsModelPageFactKey = (atom: unknown): string | undefined => {
  if (!(Array.isArray(atom)) || (atom.length < 2)) {
    return undefined;
  }
  const head = atom[0];
  if ((head === "doc_page") && ((typeof atom[1]) === "string")) {
    return `${"doc_page:"}${(atom[1] as string)}`;
  }
  if ((head === "doc_block") && (atom.length >= 3) && ((typeof atom[1]) === "string")) {
    return `${"doc_block:"}${(atom[1] as string)}${":"}${String(atom[2])}`;
  }
  return undefined;
};

/** Canonical 3-way semantic merger for docs-model/pages/**\/*.json keyed by doc_page id and (page, block_index) doc_block coordinates. */
export const mergeDocsModelPageJson = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): SemanticMergeResult => {
  const preferOurs = options === undefined ? undefined : options.preferOursOnConflict;
  return mergeLionProgramJson(baseText, oursText, theirsText, { "factKeyOf": docsModelPageFactKey, "label": "docs-model-page", "preferOursOnConflict": preferOurs });
};

const parsePlainJsonObject = (text: string): Record<string, unknown> | undefined => {
  try {
    {
      const parsed = JSON.parse(text);
      if (((typeof parsed) === "object") && (parsed !== null) && !(Array.isArray(parsed))) {
        return parsed as Record<string, unknown>;
      }
      return undefined;
    }
  } catch (_err) {
    return undefined;
  }
};

/** Fail-closed 3-way semantic JSON merger for packages/*\/package.json: union-merges disjoint top-level exports map entries in sorted key order while failing closed on conflicting export keys or divergent edits to any other field. */
export const mergePackageJsonExports = (baseText: string | undefined, oursText: string, theirsText: string, options?: { readonly preferOursOnConflict?: boolean | undefined }): SemanticMergeResult => {
  if (oursText === theirsText) {
    return { "conflicts": [], "merged": oursText, "ok": true };
  }
  if ((baseText !== undefined) && (oursText === baseText)) {
    return { "conflicts": [], "merged": theirsText, "ok": true };
  }
  if ((baseText !== undefined) && (theirsText === baseText)) {
    return { "conflicts": [], "merged": oursText, "ok": true };
  }
  const base = baseText === undefined ? undefined : parsePlainJsonObject(baseText);
  const ours = parsePlainJsonObject(oursText);
  const theirs = parsePlainJsonObject(theirsText);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": "invalid package.json JSON structure" };
  }
  const preferOurs = !(options === undefined) && (options.preferOursOnConflict === true);
  const keyOrder = [] as string[];
  const seenKeys = new Set<string>();
  const addKeys = (obj: Record<string, unknown> | undefined) => {
  if (obj !== undefined) {
    for (const k of Object.keys(obj)) {
      if (!(seenKeys.has(k))) {
        {
          seenKeys.add(k);
          keyOrder.push(k);
        }
      }
    }
  }
};
  addKeys(base);
  addKeys(ours);
  addKeys(theirs);
  const merged = {  } as Record<string, unknown>;
  const conflicts = [] as string[];
  for (const k of keyOrder) {
    {
      const bVal = base === undefined ? undefined : base[k];
      const oVal = ours[k];
      const tVal = theirs[k];
      if ((k === "exports") && ((typeof oVal) === "object") && (oVal !== null) && !(Array.isArray(oVal)) && ((typeof tVal) === "object") && (tVal !== null) && !(Array.isArray(tVal)) && ((bVal === undefined) || (((typeof bVal) === "object") && (bVal !== null) && !(Array.isArray(bVal))))) {
        {
          const bExp = bVal as Record<string, unknown> | undefined;
          const oExp = oVal as Record<string, unknown>;
          const tExp = tVal as Record<string, unknown>;
          const expKeys = ([...(new Set<string>([...((bExp === undefined ? [] : Object.keys(bExp))), ...(Object.keys(oExp)), ...(Object.keys(tExp))]))]).sort();
          const mergedExp = {  } as Record<string, unknown>;
          for (const ek of expKeys) {
            {
              const be = bExp === undefined ? undefined : bExp[ek];
              const beSer = be === undefined ? undefined : JSON.stringify(be);
              const eRes = resolveThreeWayItem(beSer, oExp[ek], tExp[ek], preferOurs);
              if (!(eRes.ok)) {
                conflicts.push(`${"exports."}${ek}`);
              } else if (eRes.item !== undefined) {
                mergedExp[ek] = eRes.item;
              }
            }
          }
          merged[k] = mergedExp;
          continue;
        }
      }
      const bSer = bVal === undefined ? undefined : JSON.stringify(bVal);
      const kRes = resolveThreeWayItem(bSer, oVal, tVal, preferOurs);
      if (!(kRes.ok)) {
        conflicts.push(k);
      } else if (kRes.item !== undefined) {
        merged[k] = kRes.item;
      }
    }
  }
  if (conflicts.length > 0) {
    return { conflicts, "ok": false, "reason": `${"conflicting edits to package.json field(s): "}${conflicts.join(", ")}` };
  }
  return { "conflicts": [], "merged": `${JSON.stringify(merged, null, 2)}${"\n"}`, "ok": true };
};
