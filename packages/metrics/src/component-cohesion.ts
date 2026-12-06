// Generated from specs/metrics/component-cohesion.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Component-level public file_exposed surface violation detector, intra-package component Tarjan SCC cycle detector, advisory gravity-well fan-in (>= 3) detector, and deterministic Clauset-Newman-Moore (CNM) greedy modularity split-cluster (Q >= 0.30) diagnostics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { cnmModularityDelta, GRAVITY_WELL_FAN_IN, isGravityWell, isStaleCycleBaselineMember, isSurfaceViolation, isUnbaselinedCycleMember, qualifiesForSplitCluster, SPLIT_MIN_CLUSTER, SPLIT_MIN_FILES } from "./component-boundaries-kernel.ts";

export interface SurfaceViolation {
  readonly srcComp: string;
  readonly srcFile: string;
  readonly tgtComp: string;
  readonly tgtFile: string;
}

export interface GravityWellDiagnostic {
  readonly callerCount: number;
  readonly callers: readonly string[];
  readonly component: string;
  readonly file: string;
}

export interface SplitClusterGroup {
  readonly members: readonly string[];
  readonly size: number;
}

export interface SplitClusterDiagnostic {
  readonly clusters: readonly SplitClusterGroup[];
  readonly component: string;
  readonly edges: number;
  readonly files: number;
  readonly modularityQ: number;
}

export interface ComponentCohesionAnalysis {
  readonly componentCycles: readonly (readonly string[])[];
  readonly gravityWells: readonly GravityWellDiagnostic[];
  readonly splitClusters: readonly SplitClusterDiagnostic[];
  readonly staleCycleBaselineComponents: readonly string[];
  readonly surfaceViolations: readonly SurfaceViolation[];
  readonly unbaselinedCycleComponents: readonly string[];
}

const unwrapLionQuote = (val: unknown): string => {
  if (Array.isArray(val) && (val.length === 2) && (val[0] === "quote")) {
    return String(val[1]);
  }
  return String(val);
};

/** Maps a workspace-relative source file path to its logical component identifier (<pkg>/<subdir>, <pkg>/(root), or <pkg>/(top)). */
export const componentOfFile = (relPath: string): string => {
  const norm = relPath.replaceAll("\\", "/");
  const parts = norm.split("/");
  if ((parts[0] === "packages") && (parts[2] === "src")) {
    return parts.length >= 5 ? `${parts[1]}/${parts[3]}` : `${parts[1]}/(root)`;
  }
  if (parts.length >= 2) {
    return `${parts[1]}/(top)`;
  }
  return "(root)";
};

/** Extracts component -> exposed file set mappings from file_exposed(comp, file) facts in a parsed .lion/model.json program. */
export const extractExposedFilesFromModel = (modelJson: unknown): ReadonlyMap<string, ReadonlySet<string>> => {
  const out = new Map<string, Set<string>>();
  if (!(Array.isArray(modelJson)) || (modelJson[0] !== "begin")) {
    return out;
  }
  for (const form of modelJson.slice(1)) {
    if (Array.isArray(form) && (form[0] === "fact")) {
      for (const atom of form.slice(1)) {
        if (Array.isArray(atom) && (atom[0] === "file_exposed") && (atom.length >= 3)) {
          {
            const comp = unwrapLionQuote(atom[1]);
            const file = unwrapLionQuote(atom[2]);
            const bucket = out.get(comp) ?? new Set<string>();
            bucket.add(file);
            out.set(comp, bucket);
          }
        }
      }
    }
  }
  return out;
};

/** Extracts frozen shrink-only component cycle baseline names from comp_cycle_baseline(comp) facts in a parsed .lion/model.json program. */
export const extractCycleBaselineFromModel = (modelJson: unknown): ReadonlySet<string> => {
  const out = new Set<string>();
  if (!(Array.isArray(modelJson)) || (modelJson[0] !== "begin")) {
    return out;
  }
  for (const form of modelJson.slice(1)) {
    if (Array.isArray(form) && (form[0] === "fact")) {
      for (const atom of form.slice(1)) {
        if (Array.isArray(atom) && (atom[0] === "comp_cycle_baseline") && (atom.length >= 2)) {
          out.add(unwrapLionQuote(atom[1]));
        }
      }
    }
  }
  return out;
};

/** Runs deterministic Tarjan SCC over cross-component import edges to find all strongly-connected component cycles of size >= 2. */
export const detectComponentCycles = (files: readonly string[], importEdges: readonly (readonly [string, string])[]): readonly (readonly string[])[] => {
  const fileSet = new Set<string>(files);
  const adj = new Map<string, Set<string>>();
  const allComps = new Set<string>();
  for (const edge of importEdges) {
    {
      const u = edge[0];
      const v = edge[1];
      if (!(fileSet.has(u)) || !(fileSet.has(v))) {
        continue;
      }
      const cu = componentOfFile(u);
      const cv = componentOfFile(v);
      if (cu !== cv) {
        {
          allComps.add(cu);
          allComps.add(cv);
          const bucket = adj.get(cu) ?? new Set<string>();
          bucket.add(cv);
          adj.set(cu, bucket);
        }
      }
    }
  }
  let nextIdx: number = 0;
  const indexMap = new Map<string, number>();
  const lowMap = new Map<string, number>();
  const onStack = new Set<string>();
  const stack = [] as string[];
  const sccs = [] as (readonly string[])[];
  const dfs = (v: string) => {
  indexMap.set(v, nextIdx);
  lowMap.set(v, nextIdx);
  nextIdx += 1;
  stack.push(v);
  onStack.add(v);
  const nb = adj.get(v);
  if (nb !== undefined) {
    {
      const sortedNb = (Array.from(nb)).sort();
      for (const w of sortedNb) {
        if (!(indexMap.has(w))) {
          {
            dfs(w);
            const lv = lowMap.get(v) ?? 0;
            const lw = lowMap.get(w) ?? 0;
            if (lw < lv) {
              lowMap.set(v, lw);
            }
          }
        } else if (onStack.has(w)) {
          {
            const lv = lowMap.get(v) ?? 0;
            const iw = indexMap.get(w) ?? 0;
            if (iw < lv) {
              lowMap.set(v, iw);
            }
          }
        }
      }
    }
  }
  if (lowMap.get(v) === indexMap.get(v)) {
    {
      const comp = [] as string[];
      while (stack.length > 0) {
        {
          const w = stack.pop();
          if (w === undefined) {
            break;
          }
          onStack.delete(w);
          comp.push(w);
          if (w === v) {
            break;
          }
        }
      }
      if (comp.length >= 2) {
        {
          comp.sort();
          sccs.push(comp);
        }
      }
    }
  }
};
  const sortedNodes = (Array.from(allComps)).sort();
  for (const node of sortedNodes) {
    if (!(indexMap.has(node))) {
      dfs(node);
    }
  }
  sccs.sort(((a, b) => (a.join("|")).localeCompare(b.join("|"))));
  return sccs;
};

/** Finds every cross-component import targeting an unexposed file inside a component that declares a public file_exposed surface. */
export const detectSurfaceViolations = (files: readonly string[], importEdges: readonly (readonly [string, string])[], exposedByComp: ReadonlyMap<string, ReadonlySet<string>>): readonly SurfaceViolation[] => {
  const fileSet = new Set<string>(files);
  const seen = new Set<string>();
  const out = [] as SurfaceViolation[];
  for (const edge of importEdges) {
    {
      const srcFile = edge[0];
      const tgtFile = edge[1];
      if (!(fileSet.has(srcFile)) || !(fileSet.has(tgtFile))) {
        continue;
      }
      const srcComp = componentOfFile(srcFile);
      const tgtComp = componentOfFile(tgtFile);
      const exposedSet = exposedByComp.get(tgtComp);
      const hasExposes = (exposedSet !== undefined) && (exposedSet.size > 0);
      const isExposed = (exposedSet !== undefined) && exposedSet.has(tgtFile);
      if (isSurfaceViolation((srcComp === tgtComp), hasExposes, isExposed)) {
        {
          const key = `${srcFile}->${tgtFile}`;
          if (!(seen.has(key))) {
            {
              seen.add(key);
              out.push({ srcComp, srcFile, tgtComp, tgtFile });
            }
          }
        }
      }
    }
  }
  out.sort(((a, b) => {
  if (a.tgtComp !== b.tgtComp) {
    return a.tgtComp.localeCompare(b.tgtComp);
  }
  if (a.tgtFile !== b.tgtFile) {
    return a.tgtFile.localeCompare(b.tgtFile);
  }
  return a.srcFile.localeCompare(b.srcFile);
}));
  return out;
};

/** Advisory cohesion diagnostic finding non-exposed files imported by >= GRAVITY_WELL_FAN_IN (3) distinct external components. */
export const detectGravityWells = (files: readonly string[], importEdges: readonly (readonly [string, string])[], exposedByComp: ReadonlyMap<string, ReadonlySet<string>>, excludeIndexBarrels = true): readonly GravityWellDiagnostic[] => {
  const fileSet = new Set<string>(files);
  const extCallers = new Map<string, Set<string>>();
  for (const edge of importEdges) {
    {
      const u = edge[0];
      const v = edge[1];
      if (!(fileSet.has(u)) || !(fileSet.has(v))) {
        continue;
      }
      const cu = componentOfFile(u);
      const cv = componentOfFile(v);
      if (cu !== cv) {
        {
          const bucket = extCallers.get(v) ?? new Set<string>();
          bucket.add(cu);
          extCallers.set(v, bucket);
        }
      }
    }
  }
  const out = [] as GravityWellDiagnostic[];
  for (const entry of extCallers.entries()) {
    {
      const file = entry[0];
      const callerSet = entry[1];
      if (excludeIndexBarrels && file.endsWith("/index.ts")) {
        continue;
      }
      const comp = componentOfFile(file);
      const exposedSet = exposedByComp.get(comp);
      const isExp = (exposedSet !== undefined) && exposedSet.has(file);
      if (isGravityWell(callerSet.size, isExp, GRAVITY_WELL_FAN_IN)) {
        {
          const callers = (Array.from(callerSet)).sort();
          out.push({ "callerCount": callers.length, callers, "component": comp, file });
        }
      }
    }
  }
  out.sort(((a, b) => a.callerCount !== b.callerCount ? (b.callerCount - a.callerCount) : a.file.localeCompare(b.file)));
  return out;
};

const detectSplitClustersForComponent = (component: string, compFiles: readonly string[], importEdges: readonly (readonly [string, string])[]): SplitClusterDiagnostic | undefined => {
  const sorted = (Array.from(new Set<string>(compFiles))).sort();
  if (sorted.length < SPLIT_MIN_FILES) {
    return undefined;
  }
  const fset = new Set<string>(sorted);
  const undir = new Set<string>();
  const deg = new Map<string, number>();
  for (const f of sorted) {
    deg.set(f, 0);
  }
  for (const edge of importEdges) {
    {
      const u = edge[0];
      const v = edge[1];
      if ((u === v) || !(fset.has(u)) || !(fset.has(v))) {
        continue;
      }
      const key = u.localeCompare(v) < 0 ? `${u}\u0000${v}` : `${v}\u0000${u}`;
      if (!(undir.has(key))) {
        {
          undir.add(key);
          deg.set(u, ((deg.get(u) ?? 0) + 1));
          deg.set(v, ((deg.get(v) ?? 0) + 1));
        }
      }
    }
  }
  const m = undir.size;
  if (m === 0) {
    return undefined;
  }
  const twoM = 2 * m;
  const comm = new Map<string, string[]>();
  const aVec = new Map<string, number>();
  const adj = new Map<string, Map<string, number>>();
  for (const f of sorted) {
    {
      comm.set(f, [f]);
      aVec.set(f, ((deg.get(f) ?? 0) / twoM));
      adj.set(f, new Map<string, number>());
    }
  }
  for (const key of undir) {
    {
      const uv = key.split("\u0000");
      const u = uv[0] as string;
      const v = uv[1] as string;
      const w = 1 / twoM;
      ((adj.get(u) as Map<string, number>)).set(v, w);
      ((adj.get(v) as Map<string, number>)).set(u, w);
    }
  }
  const eps = 1e-12;
  while (true) {
    {
      let bestDq: number = 0;
      let bestI: string = "";
      let bestJ: string = "";
      const keys = (Array.from(comm.keys())).sort();
      for (const i of keys) {
        {
          const nb = adj.get(i);
          if (nb === undefined) {
            continue;
          }
          const ai = aVec.get(i) ?? 0;
          for (const pair of nb.entries()) {
            {
              const j = pair[0];
              const eij = pair[1];
              if (i.localeCompare(j) >= 0) {
                continue;
              }
              const aj = aVec.get(j) ?? 0;
              const dq = cnmModularityDelta(eij, ai, aj);
              if ((dq > (bestDq + eps)) || ((bestDq > eps) && (Math.abs((dq - bestDq)) <= eps) && ((i.localeCompare(bestI) < 0) || ((i === bestI) && (j.localeCompare(bestJ) < 0))))) {
                {
                  bestDq = dq;
                  bestI = i;
                  bestJ = j;
                }
              }
            }
          }
        }
      }
      if ((bestDq <= eps) || (bestI.length === 0)) {
        break;
      }
      const memI = comm.get(bestI) ?? ([] as string[]);
      const memJ = comm.get(bestJ) ?? ([] as string[]);
      const merged = ([...(memI), ...(memJ)]).sort();
      comm.set(bestI, merged);
      comm.delete(bestJ);
      aVec.set(bestI, ((aVec.get(bestI) ?? 0) + (aVec.get(bestJ) ?? 0)));
      aVec.delete(bestJ);
      const nbI = adj.get(bestI) as Map<string, number>;
      const nbJ = adj.get(bestJ) as Map<string, number>;
      nbI.delete(bestJ);
      for (const entry of nbJ.entries()) {
        {
          const k = entry[0];
          const ejk = entry[1];
          if (k === bestI) {
            continue;
          }
          const sumW = (nbI.get(k) ?? 0) + ejk;
          nbI.set(k, sumW);
          const nbK = adj.get(k);
          if (nbK !== undefined) {
            {
              nbK.delete(bestJ);
              nbK.set(bestI, sumW);
            }
          }
        }
      }
      adj.delete(bestJ);
    }
  }
  const owner = new Map<string, string>();
  for (const entry of comm.entries()) {
    for (const member of entry[1]) {
      owner.set(member, entry[0]);
    }
  }
  const internalEdges = new Map<string, number>();
  for (const key of undir) {
    {
      const uv = key.split("\u0000");
      const ou = owner.get((uv[0] as string));
      const ov = owner.get((uv[1] as string));
      if ((ou !== undefined) && (ou === ov)) {
        internalEdges.set(ou, ((internalEdges.get(ou) ?? 0) + 1));
      }
    }
  }
  let exactQ: number = 0;
  const clusters = [] as SplitClusterGroup[];
  for (const entry of comm.entries()) {
    {
      const cid = entry[0];
      const members = entry[1];
      let dc: number = 0;
      for (const f of members) {
        dc += (deg.get(f) ?? 0);
      }
      const lc = internalEdges.get(cid) ?? 0;
      const ac = dc / twoM;
      exactQ += ((lc / m) - (ac * ac));
      if (members.length >= SPLIT_MIN_CLUSTER) {
        clusters.push({ members, "size": members.length });
      }
    }
  }
  const roundedQ = Math.round((exactQ * 10_000)) / 10_000;
  if (!(qualifiesForSplitCluster(sorted.length, exactQ, clusters.length))) {
    return undefined;
  }
  clusters.sort(((a, b) => a.size !== b.size ? (b.size - a.size) : ((a.members[0] ?? "")).localeCompare((b.members[0] ?? ""))));
  return { clusters, component, "edges": m, "files": sorted.length, "modularityQ": roundedQ };
};

/** Advisory Clauset-Newman-Moore (CNM) greedy modularity diagnostic across all components with >= 12 files, reporting components with Q >= 0.30 and >= 2 clusters of size >= 3. */
export const detectSplitClusters = (files: readonly string[], importEdges: readonly (readonly [string, string])[]): readonly SplitClusterDiagnostic[] => {
  const filesByComp = new Map<string, string[]>();
  for (const f of files) {
    {
      const c = componentOfFile(f);
      const bucket = filesByComp.get(c) ?? ([] as string[]);
      bucket.push(f);
      filesByComp.set(c, bucket);
    }
  }
  const out = [] as SplitClusterDiagnostic[];
  const compNames = (Array.from(filesByComp.keys())).sort();
  for (const comp of compNames) {
    {
      const cfiles = filesByComp.get(comp) ?? ([] as string[]);
      const diag = detectSplitClustersForComponent(comp, cfiles, importEdges);
      if (diag !== undefined) {
        out.push(diag);
      }
    }
  }
  out.sort(((a, b) => a.modularityQ !== b.modularityQ ? (b.modularityQ - a.modularityQ) : a.component.localeCompare(b.component)));
  return out;
};

/** Runs component-level cycle detection, file_exposed surface violation checks, advisory gravity-well detection, and CNM split-cluster diagnostics. */
export const analyzeComponentCohesion = (files: readonly string[], importEdges: readonly (readonly [string, string])[], exposedByComp: ReadonlyMap<string, ReadonlySet<string>>, cycleBaseline: ReadonlySet<string> = new Set<string>()): ComponentCohesionAnalysis => {
  const componentCycles = detectComponentCycles(files, importEdges);
  const inCycleSet = new Set<string>();
  const unbaselinedSet = new Set<string>();
  for (const scc of componentCycles) {
    for (const comp of scc) {
      {
        inCycleSet.add(comp);
        if (isUnbaselinedCycleMember(true, cycleBaseline.has(comp))) {
          unbaselinedSet.add(comp);
        }
      }
    }
  }
  const staleBaselineSet = new Set<string>();
  for (const comp of cycleBaseline) {
    if (isStaleCycleBaselineMember(inCycleSet.has(comp), true)) {
      staleBaselineSet.add(comp);
    }
  }
  const unbaselinedCycleComponents = (Array.from(unbaselinedSet)).sort();
  const staleCycleBaselineComponents = (Array.from(staleBaselineSet)).sort();
  const surfaceViolations = detectSurfaceViolations(files, importEdges, exposedByComp);
  const gravityWells = detectGravityWells(files, importEdges, exposedByComp, true);
  const splitClusters = detectSplitClusters(files, importEdges);
  return { componentCycles, gravityWells, splitClusters, staleCycleBaselineComponents, surfaceViolations, unbaselinedCycleComponents };
};
