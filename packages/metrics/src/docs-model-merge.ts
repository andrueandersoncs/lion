// Generated from specs/metrics/docs-model-merge.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Fail-closed 3-way semantic merger for docs-model/repo/*.json Lion fact documents (guidelines.json, agents.json, readme.json) with LCS alignment for quoted line arrays and Markdown text.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

interface DiffHunk {
  readonly baseEnd: number;
  readonly baseStart: number;
  readonly replacement: readonly string[];
}

interface ParsedDocsModelFact {
  readonly atom: readonly unknown[];
  readonly key: string;
  readonly wrappedInOwnFact: boolean;
}

export type DocsModelMergeOutcome = | { readonly conflicts: readonly []; readonly merged: string; readonly ok: true }
  | { readonly conflicts: readonly string[]; readonly merged?: undefined; readonly ok: false; readonly reason: string };

export const DOCS_MODEL_REPO_PREFIX: string = "docs-model/repo/";

/** True for any top-level JSON file under docs-model/repo/*.json. */
export const isDocsModelRepoPath = (repoPath: string): boolean => {
  if (!(repoPath.startsWith(DOCS_MODEL_REPO_PREFIX)) || !(repoPath.endsWith(".json"))) {
    return false;
  }
  const rest = repoPath.slice(DOCS_MODEL_REPO_PREFIX.length);
  return (rest.length > 5) && !(rest.includes("/"));
};

const stringArraysEqual = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    {
      if (a[i] !== b[i]) {
        return false;
      }
    }
  }
  return true;
};

/** Computes minimal base-anchored diff hunks between base and target via LCS dynamic programming. */
const computeDiffHunks = (base: readonly string[], target: readonly string[]): readonly DiffHunk[] => {
  const n = base.length;
  const m = target.length;
  const dp = [] as number[][];
  for (let i = 0; i < n + 1; i += 1) {
    {
      const row = [] as number[];
      for (let j = 0; j < m + 1; j += 1) {
        {
          row.push(0);
        }
      }
      dp.push(row);
    }
  }
  let i = n - 1;
  while (i >= 0) {
    {
      const rowCur = dp[i] as number[];
      const rowNext = dp[(i + 1)] as number[];
      let j = m - 1;
      while (j >= 0) {
        {
          if (base[i] === target[j]) {
            (rowCur)[j] = ((rowNext[(j + 1)] ?? 0) + 1);
          } else {
            {
              const down = rowNext[j] ?? 0;
              const right = rowCur[(j + 1)] ?? 0;
              (rowCur)[j] = (down >= right ? down : right);
            }
          }
          j -= 1;
        }
      }
      i -= 1;
    }
  }
  const matches = [] as (readonly [number, number])[];
  let bi = 0;
  let ti = 0;
  while ((bi < n) && (ti < m)) {
    {
      if (base[bi] === target[ti]) {
        {
          matches.push([bi, ti]);
          bi += 1;
          ti += 1;
        }
      } else {
        {
          const downVal = ((dp[(bi + 1)] as number[]))[ti] ?? 0;
          const rightVal = ((dp[bi] as number[]))[(ti + 1)] ?? 0;
          if (downVal >= rightVal) {
            bi += 1;
          } else {
            ti += 1;
          }
        }
      }
    }
  }
  const hunks = [] as DiffHunk[];
  let prevB = 0;
  let prevT = 0;
  for (const pair of matches) {
    {
      const mb = pair[0];
      const mt = pair[1];
      if ((mb > prevB) || (mt > prevT)) {
        hunks.push({ "baseEnd": mb, "baseStart": prevB, "replacement": target.slice(prevT, mt) });
      }
      prevB = mb + 1;
      prevT = mt + 1;
    }
  }
  if ((prevB < n) || (prevT < m)) {
    hunks.push({ "baseEnd": n, "baseStart": prevB, "replacement": target.slice(prevT, m) });
  }
  return hunks;
};

const hunksOverlap = (a: DiffHunk, b: DiffHunk): boolean => {
  const aIns = a.baseStart === a.baseEnd;
  const bIns = b.baseStart === b.baseEnd;
  if (aIns && bIns) {
    return a.baseStart === b.baseStart;
  }
  if (aIns) {
    return (b.baseStart < a.baseStart) && (a.baseStart < b.baseEnd);
  }
  if (bIns) {
    return (a.baseStart < b.baseStart) && (b.baseStart < a.baseEnd);
  }
  return (a.baseStart < b.baseEnd) && (b.baseStart < a.baseEnd);
};

/** Fail-closed 3-way line-array merger using LCS alignment. Merges non-overlapping edits and concurrent insertions at the same anchor cleanly; returns undefined on conflicting overlapping edits. */
export const mergeStringArraysThreeWay = (base: readonly string[], ours: readonly string[], theirs: readonly string[]): readonly string[] | undefined => {
  if (stringArraysEqual(ours, theirs) || stringArraysEqual(theirs, base)) {
    return ours;
  }
  if (stringArraysEqual(ours, base)) {
    return theirs;
  }
  const oursHunks = computeDiffHunks(base, ours);
  const theirsHunks = computeDiffHunks(base, theirs);
  const out = [] as string[];
  let oi = 0;
  let ti = 0;
  let pos = 0;
  while ((oi < oursHunks.length) || (ti < theirsHunks.length)) {
    {
      const oh = oursHunks[oi];
      const th = theirsHunks[ti];
      if ((oh !== undefined) && (th !== undefined) && (oh.baseStart === oh.baseEnd) && (th.baseStart === th.baseEnd) && (oh.baseStart === th.baseStart)) {
        {
          for (let k = pos; k < oh.baseStart; k += 1) {
            {
              out.push((base[k] as string));
            }
          }
          for (const line of oh.replacement) {
            {
              out.push(line);
            }
          }
          if (!(stringArraysEqual(oh.replacement, th.replacement))) {
            for (const line of th.replacement) {
              {
                out.push(line);
              }
            }
          }
          pos = oh.baseStart;
          oi += 1;
          ti += 1;
          continue;
        }
      }
      if ((oh !== undefined) && (th !== undefined) && hunksOverlap(oh, th)) {
        {
          if ((oh.baseStart === th.baseStart) && (oh.baseEnd === th.baseEnd) && stringArraysEqual(oh.replacement, th.replacement)) {
            {
              for (let k = pos; k < oh.baseStart; k += 1) {
                {
                  out.push((base[k] as string));
                }
              }
              for (const line of oh.replacement) {
                {
                  out.push(line);
                }
              }
              pos = oh.baseEnd;
              oi += 1;
              ti += 1;
              continue;
            }
          }
          return undefined;
        }
      }
      const takeOurs = (th === undefined) || ((oh !== undefined) && ((oh.baseStart < th.baseStart) || ((oh.baseStart === th.baseStart) && (oh.baseEnd <= th.baseEnd))));
      if (takeOurs) {
        {
          const h = oh as DiffHunk;
          for (let k = pos; k < h.baseStart; k += 1) {
            {
              out.push((base[k] as string));
            }
          }
          for (const line of h.replacement) {
            {
              out.push(line);
            }
          }
          pos = h.baseEnd;
          oi += 1;
        }
      } else {
        {
          const h = th as DiffHunk;
          for (let k = pos; k < h.baseStart; k += 1) {
            {
              out.push((base[k] as string));
            }
          }
          for (const line of h.replacement) {
            {
              out.push(line);
            }
          }
          pos = h.baseEnd;
          ti += 1;
        }
      }
    }
  }
  for (let k = pos; k < base.length; k += 1) {
    {
      out.push((base[k] as string));
    }
  }
  return out;
};

const docsModelFactKey = (atom: unknown): string | undefined => {
  if (!(Array.isArray(atom)) || (atom.length < 2) || ((typeof atom[0]) !== "string")) {
    return undefined;
  }
  const rel = atom[0] as string;
  if ((rel === "readme_section") && (atom.length >= 3) && ((typeof atom[2]) === "string")) {
    return `readme_section:${atom[2]}`;
  }
  if ((typeof atom[1]) === "string") {
    return `${rel}:${atom[1]}`;
  }
  return `${rel}:${JSON.stringify(atom[1])}`;
};

const parseDocsModelRepoDoc = (text: string): readonly ParsedDocsModelFact[] | undefined => {
  let parsed = undefined as unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    {
      return undefined;
    }
  }
  if (!(Array.isArray(parsed)) || (parsed.length < 2) || (parsed[0] !== "begin")) {
    return undefined;
  }
  const facts = [] as ParsedDocsModelFact[];
  const seen = new Set<string>();
  for (let i = 1; i < parsed.length; i += 1) {
    {
      const block = parsed[i];
      if (!(Array.isArray(block)) || (block.length < 2) || (block[0] !== "fact")) {
        return undefined;
      }
      const wrappedInOwnFact = block.length === 2;
      for (let j = 1; j < block.length; j += 1) {
        {
          const atom = block[j];
          const key = docsModelFactKey(atom);
          if ((key === undefined) || seen.has(key) || !(Array.isArray(atom))) {
            return undefined;
          }
          seen.add(key);
          facts.push({ atom, key, wrappedInOwnFact });
        }
      }
    }
  }
  return facts;
};

const isQuotedStringArray = (val: unknown): boolean => {
  if (!(Array.isArray(val)) || (val.length !== 2) || (val[0] !== "quote") || !(Array.isArray(val[1]))) {
    return false;
  }
  const arr = val[1] as readonly unknown[];
  return arr.every(((item) => (typeof item) === "string"));
};

const isQuotedString = (val: unknown): boolean => {
  return Array.isArray(val) && (val.length === 2) && (val[0] === "quote") && ((typeof val[1]) === "string");
};

const mergeSingleFactAtom = (baseAtom: readonly unknown[] | undefined, oursAtom: readonly unknown[] | undefined, theirsAtom: readonly unknown[] | undefined): { readonly atom?: readonly unknown[] | undefined; readonly ok: boolean } => {
  const baseS = baseAtom === undefined ? undefined : JSON.stringify(baseAtom);
  const oursS = oursAtom === undefined ? undefined : JSON.stringify(oursAtom);
  const theirsS = theirsAtom === undefined ? undefined : JSON.stringify(theirsAtom);
  if ((oursS === theirsS) || (theirsS === baseS)) {
    return { "atom": oursAtom, "ok": true };
  }
  if (oursS === baseS) {
    return { "atom": theirsAtom, "ok": true };
  }
  if ((baseAtom === undefined) || (oursAtom === undefined) || (theirsAtom === undefined) || (baseAtom.length !== oursAtom.length) || (baseAtom.length !== theirsAtom.length)) {
    return { "ok": false };
  }
  const merged = [] as unknown[];
  for (let i = 0; i < baseAtom.length; i += 1) {
    {
      const bv = baseAtom[i];
      const ov = oursAtom[i];
      const tv = theirsAtom[i];
      const bs = JSON.stringify(bv);
      const os = JSON.stringify(ov);
      const ts = JSON.stringify(tv);
      if ((os === ts) || (ts === bs)) {
        {
          merged.push(ov);
          continue;
        }
      }
      if (os === bs) {
        {
          merged.push(tv);
          continue;
        }
      }
      if (isQuotedStringArray(bv) && isQuotedStringArray(ov) && isQuotedStringArray(tv)) {
        {
          const mergedLines = mergeStringArraysThreeWay((((bv as readonly unknown[]))[1] as readonly string[]), (((ov as readonly unknown[]))[1] as readonly string[]), (((tv as readonly unknown[]))[1] as readonly string[]));
          if (mergedLines === undefined) {
            return { "ok": false };
          }
          merged.push(["quote", mergedLines]);
          continue;
        }
      }
      if (isQuotedString(bv) && isQuotedString(ov) && isQuotedString(tv)) {
        {
          const mergedLines = mergeStringArraysThreeWay(((((bv as readonly unknown[]))[1] as string)).split("\n"), ((((ov as readonly unknown[]))[1] as string)).split("\n"), ((((tv as readonly unknown[]))[1] as string)).split("\n"));
          if (mergedLines === undefined) {
            return { "ok": false };
          }
          merged.push(["quote", mergedLines.join("\n")]);
          continue;
        }
      }
      return { "ok": false };
    }
  }
  return { "atom": merged, "ok": true };
};

/** Fail-closed 3-way semantic merger for docs-model/repo/*.json files. Merges keyed facts and quoted line/Markdown bodies via LCS alignment; fails closed on genuine same-line conflicts. */
export const mergeDocsModelRepoJson = (baseText: string | undefined, oursText: string, theirsText: string): DocsModelMergeOutcome => {
  const base = baseText === undefined ? undefined : parseDocsModelRepoDoc(baseText);
  const ours = parseDocsModelRepoDoc(oursText);
  const theirs = parseDocsModelRepoDoc(theirsText);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": "invalid docs-model/repo JSON structure" };
  }
  const baseList = base ?? [];
  const baseMap = new Map<string, readonly unknown[]>();
  for (const f of baseList) {
    {
      baseMap.set(f.key, f.atom);
    }
  }
  const oursMap = new Map<string, readonly unknown[]>();
  for (const f of ours) {
    {
      oursMap.set(f.key, f.atom);
    }
  }
  const theirsMap = new Map<string, readonly unknown[]>();
  for (const f of theirs) {
    {
      theirsMap.set(f.key, f.atom);
    }
  }
  const orderedKeys = [] as string[];
  const seenKeys = new Set<string>();
  for (const f of [...(baseList), ...(ours), ...(theirs)]) {
    {
      if (!(seenKeys.has(f.key))) {
        {
          seenKeys.add(f.key);
          orderedKeys.push(f.key);
        }
      }
    }
  }
  const mergedAtoms = [] as (readonly unknown[])[];
  const conflicts = [] as string[];
  for (const key of orderedKeys) {
    {
      const res = mergeSingleFactAtom(baseMap.get(key), oursMap.get(key), theirsMap.get(key));
      if (!(res.ok)) {
        conflicts.push(key);
      } else if (res.atom !== undefined) {
        mergedAtoms.push(res.atom);
      }
    }
  }
  if (conflicts.length > 0) {
    return { conflicts, "ok": false, "reason": `conflicting edits to docs-model/repo fact(s): ${conflicts.join(", ")}` };
  }
  const separateBlocks = (ours.length === 0) || ((ours[0] as ParsedDocsModelFact)).wrappedInOwnFact;
  const mergedDoc = separateBlocks ? ["begin", ...(mergedAtoms.map(((a) => ["fact", a])))] : ["begin", ["fact", ...(mergedAtoms)]];
  return { "conflicts": ([] as readonly []), "merged": `${JSON.stringify(mergedDoc, null, 2)}\n`, "ok": true };
};
