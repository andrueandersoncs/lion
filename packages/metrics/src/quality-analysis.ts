// Generated from specs/metrics/quality-analysis.lion.json by `bun run extract`. Do not edit by hand.
/**
 * AST, spec, dependency-graph, modularity, functional-LCOM4, and symbolic conceptual-cohesion collectors for the @lionlang/metrics quality suite.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createSourceFile, forEachChild, isArrowFunction, isExportDeclaration, isFunctionDeclaration, isFunctionExpression, isIdentifier, isImportDeclaration, isNamedImports, isNamespaceImport, isNoSubstitutionTemplateLiteral, isNumericLiteral, isStringLiteral, isVariableDeclaration, type Node, ScriptTarget, type SourceFile } from "typescript";
import { clampedModularity, componentCohesion, localityScore } from "./quality-metrics-kernel.ts";
import { detectGravityWells, detectSplitClusters, extractExposedFilesFromModel, type GravityWellDiagnostic, type SplitClusterDiagnostic } from "./component-cohesion.ts";

export { analyzeMirrorsRestatements, type HandListRestatement, handListSurprisalBits, type MirrorsRestatementReport, surprisalOfValue, tokenSurprisalBits } from "./mirrors-restatements.ts";
export { computeLcaFolder, type MigrationArrow, migrationArrowLabel, mineGitMigrationArrows } from "./mirrors-migrations.ts";

export interface CloneItem {
  readonly location: string;
  readonly name: string;
  readonly nodes: number;
}

export interface CloneGroup {
  readonly count: number;
  readonly distinctFiles: number;
  readonly hash: string;
  readonly items: readonly CloneItem[];
  readonly nodes: number;
}

export interface DuplicateExportGroup {
  readonly count: number;
  readonly name: string;
  readonly owners: readonly string[];
}

export interface SpecCohesionEntry {
  readonly components: number;
  readonly functionalCohesion: number;
  readonly functions: number;
  readonly naiveCohesion: number;
  readonly naiveComponents: number;
  readonly spec: string;
  readonly target: string;
}

export interface SpecCorpusAnalysis {
  readonly cloneGroups: readonly CloneGroup[];
  readonly conformingSpecs: number;
  readonly duplicateExports: readonly DuplicateExportGroup[];
  readonly meanFunctionalCohesion: number;
  readonly meanNaiveCohesion: number;
  readonly nonBarrelSpecs: number;
  readonly nonTrivialFunctions: number;
  readonly redundantExportOwners: number;
  readonly redundantFunctions: number;
  readonly totalExportedFunctions: number;
  readonly totalFunctions: number;
  readonly totalSpecs: number;
  readonly worstCohesion: readonly SpecCohesionEntry[];
}

export interface TypeScriptCorpusAnalysis {
  readonly cloneGroups: readonly CloneGroup[];
  readonly generatedFiles: number;
  readonly gravityWells: readonly GravityWellDiagnostic[];
  readonly handwrittenFiles: number;
  readonly importEdges: readonly (readonly [string, string])[];
  readonly importedSymbolsByTarget: ReadonlyMap<string, readonly (readonly string[])[]>;
  readonly internalEdgeRatio: number;
  readonly modularityQ: number;
  readonly modularityScore: number;
  readonly nonTestFiles: number;
  readonly nonTrivialFunctions: number;
  readonly packages: readonly string[];
  readonly redundantFunctions: number;
  readonly splitClusters: readonly SplitClusterDiagnostic[];
  readonly undirectedEdges: number;
}

export interface TopicSplit {
  readonly canonical: string;
  readonly topics: readonly string[];
}

export interface TopicScattering {
  readonly fileCount: number;
  readonly locality: number;
  readonly topic: string;
}

export interface FileTopicMixing {
  readonly file: string;
  readonly purity: number;
  readonly topicCount: number;
  readonly topics: readonly string[];
}

export interface ConceptualCorpusAnalysis {
  readonly asymmetricVerbStems: readonly string[];
  readonly docsQuadrantsCovered: number;
  readonly docsQuadrantsTotal: number;
  readonly fileTopicMixing: readonly FileTopicMixing[];
  readonly meanFilePurity: number;
  readonly meanNamespaceUnity: number;
  readonly meanTopicLocality: number;
  readonly messageReadingsTotal: number;
  readonly messageRulesStated: number;
  readonly messageTopicsTotal: number;
  readonly stdlibFunctionsTotal: number;
  readonly stdlibInconsistencies: readonly string[];
  readonly topicScattering: readonly TopicScattering[];
  readonly topicSplits: readonly TopicSplit[];
  readonly unqPredicates: readonly string[];
}

const BOOL_PREDICATE_RE = /^(is[A-Z]|has[A-Z]|startsWith|endsWith|includes|contains|matches|equals|greaterThan|lessThan|between|empty|finite|nan|valid)$/;

const KEBAB_MODULE_RE = /^[a-z0-9][a-z0-9-]*$/;

const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

const LINE_COMMENT_RE = /(^|[^:\\])\/\/[^\n]*/gm;

const SKIP_DIRS = new Set(["node_modules", "dist", ".turbo", ".git"]);

/** Recursively lists POSIX relative file paths under dir, skipping node_modules, dist, .turbo, and .git. */
export const walkRepoFiles = (repoRoot: string, relDir: string): string[] => {
  const out: string[] = [];
  const start = join(repoRoot, relDir);
  if (!(existsSync(start))) {
    return out;
  }
  const stack: string[] = [start];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (cur === undefined) {
        continue;
      }
      for (const entry of readdirSync(cur, { "withFileTypes": true })) {
        {
          if (SKIP_DIRS.has(entry.name)) {
            continue;
          }
          const full = join(cur, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else {
            out.push((relative(repoRoot, full)).replaceAll("\\", "/"));
          }
        }
      }
    }
  }
  out.sort();
  return out;
};

/** Counts total JSON AST nodes in a Lion expression. */
export const countJsonNodes = (node: unknown): number => {
  if (Array.isArray(node)) {
    {
      let sum: number = 1;
      for (const item of node) {
        sum += countJsonNodes(item);
      }
      return sum;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      let sum: number = 1;
      for (const val of Object.values((node as Record<string, unknown>))) {
        sum += countJsonNodes(val);
      }
      return sum;
    }
  }
  return 1;
};

/** Alpha-normalizes a Lion spec expression by renaming bound parameters to positional placeholders. */
export const normalizeSpecExpr = (node: unknown, paramMap: ReadonlyMap<string, string>): unknown => {
  if ((typeof node) === "string") {
    return paramMap.has(node) ? paramMap.get(node) : node;
  }
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return node;
      }
      if ((node[0] === "lambda") && Array.isArray(node[1])) {
        {
          const next = new Map<string, string>(paramMap);
          const rawParams = node[1] as readonly unknown[];
          const normParams: string[] = [];
          let idx: number = 0;
          for (const p of rawParams) {
            {
              const key = (typeof p) === "string" ? p : (Array.isArray(p) ? String(p[0]) : String(p));
              const alias = `$l${paramMap.size + idx}`;
              next.set(key, alias);
              normParams.push(alias);
              idx += 1;
            }
          }
          const rest: unknown[] = ["lambda", normParams];
          for (const part of node.slice(2)) {
            rest.push(normalizeSpecExpr(part, next));
          }
          return rest;
        }
      }
      return node.map(((x) => normalizeSpecExpr(x, paramMap)));
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      const entries = (Object.entries((node as Record<string, unknown>))).sort(((a, b) => a[0].localeCompare(b[0])));
      const outObj: Record<string, unknown> = {  };
      for (const pair of entries) {
        outObj[pair[0]] = normalizeSpecExpr(pair[1], paramMap);
      }
      return outObj;
    }
  }
  return node;
};

const collectIdentifiers = (node: unknown, out: Set<string>): void => {
  if ((typeof node) === "string") {
    {
      out.add(node);
      return;
    }
  }
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return;
      }
      for (const item of node) {
        collectIdentifiers(item, out);
      }
      return;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectIdentifiers(val, out);
    }
  }
};

/** Counts connected components of an undirected graph over nodes and edges. */
export const connectedComponentsCount = (nodes: readonly string[], edges: readonly (readonly [string, string])[]): number => {
  if (nodes.length <= 1) {
    return nodes.length;
  }
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) {
    adj.set(n, new Set<string>());
  }
  for (const edge of edges) {
    {
      const a = edge[0];
      const b = edge[1];
      const sa = adj.get(a);
      const sb = adj.get(b);
      if ((a !== b) && (sa !== undefined) && (sb !== undefined)) {
        {
          sa.add(b);
          sb.add(a);
        }
      }
    }
  }
  const visited = new Set<string>();
  let components: number = 0;
  for (const n of nodes) {
    {
      if (visited.has(n)) {
        continue;
      }
      components += 1;
      const stack: string[] = [n];
      visited.add(n);
      while (stack.length > 0) {
        {
          const cur = stack.pop();
          if (cur === undefined) {
            continue;
          }
          for (const nxt of adj.get(cur) ?? new Set<string>()) {
            if (!(visited.has(nxt))) {
              {
                visited.add(nxt);
                stack.push(nxt);
              }
            }
          }
        }
      }
    }
  }
  return components;
};

export const sha16 = (text: string): string =>
  (((createHash("sha256")).update(text)).digest("hex")).slice(0, 16);

/** Analyzes all Lion spec files for AST clones, duplicate exports, schema conformance, and functional-LCOM4 cohesion. */
export const analyzeSpecCorpus = (repoRoot: string, specRelPaths: readonly string[], importedSymbolsByTarget: ReadonlyMap<string, readonly (readonly string[])[]>): SpecCorpusAnalysis => {
  const cloneMap = new Map<string, CloneItem[]>();
  const exportOwners = new Map<string, string[]>();
  const cohesionRows: SpecCohesionEntry[] = [];
  let totalFunctions: number = 0;
  let nonTrivialFunctions: number = 0;
  let totalExportedFunctions: number = 0;
  let conformingSpecs: number = 0;
  for (const specRel of specRelPaths) {
    {
      const spec = JSON.parse(readFileSync(join(repoRoot, specRel), "utf8")) as Record<string, unknown>;
      const modName = (typeof spec["module"]) === "string" ? (spec["module"] as string) : "";
      const tier = (typeof spec["tier"]) === "string" ? (spec["tier"] as string) : "";
      const target = (typeof spec["target"]) === "string" ? (spec["target"] as string) : "";
      const desc = (typeof spec["description"]) === "string" ? (spec["description"] as string) : "";
      const fns = Array.isArray(spec["functions"]) ? (spec["functions"] as readonly Record<string, unknown>[]) : ([] as readonly Record<string, unknown>[]);
      const consts = Array.isArray(spec["constants"]) ? (spec["constants"] as readonly Record<string, unknown>[]) : ([] as readonly Record<string, unknown>[]);
      const classes = Array.isArray(spec["classes"]) ? (spec["classes"] as readonly Record<string, unknown>[]) : ([] as readonly Record<string, unknown>[]);
      const theorems = Array.isArray(spec["theorems"]) ? (spec["theorems"] as readonly Record<string, unknown>[]) : ([] as readonly Record<string, unknown>[]);
      const isBarrel = spec["barrel"] !== undefined;
      const targetPath = join(repoRoot, target);
      const headerOk = (target.length > 0) && existsSync(targetPath) && (readFileSync(targetPath, "utf8")).startsWith("// Generated from specs/");
      const kernelOk = (tier !== "verified-kernel") || ((theorems.length > 0) && fns.every(((f) => f["runtimeOnly"] !== true)));
      if (KEBAB_MODULE_RE.test(modName) && ((tier === "verified-kernel") || (tier === "compiled-module")) && (desc.length > 0) && headerOk && kernelOk) {
        conformingSpecs += 1;
      }
      const fnNames: string[] = [];
      const constNames = new Set<string>();
      const classNames = new Set<string>();
      for (const cl of classes) {
        if ((typeof cl["name"]) === "string") {
          classNames.add((cl["name"] as string));
        }
      }
      for (const c of consts) {
        if ((typeof c["name"]) === "string") {
          constNames.add((c["name"] as string));
        }
      }
      for (const f of fns) {
        if ((typeof f["name"]) === "string") {
          fnNames.push((f["name"] as string));
        }
      }
      const fnSet = new Set<string>(fnNames);
      const naiveEdges: (readonly [string, string])[] = [];
      const funcEdges: (readonly [string, string])[] = [];
      const constUsers = new Map<string, string[]>();
      const classUsers = new Map<string, string[]>();
      for (const f of fns) {
        {
          totalFunctions += 1;
          const fname = (typeof f["name"]) === "string" ? (f["name"] as string) : "";
          if ((f["export"] !== false) && (fname.length > 0)) {
            {
              totalExportedFunctions += 1;
              const owners = exportOwners.get(fname) ?? [];
              owners.push(specRel);
              exportOwners.set(fname, owners);
            }
          }
          const body = f["body"];
          const nodes = countJsonNodes(body);
          if (nodes >= 15) {
            {
              nonTrivialFunctions += 1;
              const pmap = new Map<string, string>();
              const params = Array.isArray(f["params"]) ? (f["params"] as readonly unknown[]) : ([] as readonly unknown[]);
              let pidx: number = 0;
              for (const p of params) {
                {
                  const pn = Array.isArray(p) ? p[0] : p;
                  if ((typeof pn) === "string") {
                    pmap.set(pn, `$p${pidx}`);
                  }
                  pidx += 1;
                }
              }
              const h = sha16(JSON.stringify(normalizeSpecExpr(body, pmap)));
              const bucket = cloneMap.get(h) ?? [];
              bucket.push({ "location": specRel, "name": fname, nodes });
              cloneMap.set(h, bucket);
            }
          }
          const refs = new Set<string>();
          collectIdentifiers(body, refs);
          for (const r of refs) {
            {
              if (fnSet.has(r) && (r !== fname)) {
                {
                  naiveEdges.push([fname, r]);
                  funcEdges.push([fname, r]);
                }
              }
              if (constNames.has(r)) {
                {
                  const us = constUsers.get(r) ?? [];
                  us.push(fname);
                  constUsers.set(r, us);
                }
              }
              if (classNames.has(r)) {
                {
                  const cus = classUsers.get(r) ?? [];
                  cus.push(fname);
                  classUsers.set(r, cus);
                }
              }
            }
          }
        }
      }
      for (const us of constUsers.values()) {
        for (let i = 0; i < us.length; i += 1) {
          for (let j = i + 1; j < us.length; j += 1) {
            {
              const u1 = us[i] as string;
              const u2 = us[j] as string;
              naiveEdges.push([u1, u2]);
              funcEdges.push([u1, u2]);
            }
          }
        }
      }
      for (const c of consts) {
        {
          const cname = (typeof c["name"]) === "string" ? (c["name"] as string) : "";
          const crefs = new Set<string>();
          collectIdentifiers(c["value"], crefs);
          const touching = new Set<string>((constUsers.get(cname) ?? []));
          for (const r of crefs) {
            if (fnSet.has(r)) {
              touching.add(r);
            }
          }
          const matched = [...(touching)];
          for (let i = 0; i < matched.length; i += 1) {
            for (let j = i + 1; j < matched.length; j += 1) {
              funcEdges.push([(matched[i] as string), (matched[j] as string)]);
            }
          }
        }
      }
      for (const cl of classes) {
        {
          const clname = (typeof cl["name"]) === "string" ? (cl["name"] as string) : "";
          const clrefs = new Set<string>();
          collectIdentifiers(cl["fields"], clrefs);
          collectIdentifiers(cl["methods"], clrefs);
          const touching = new Set<string>((classUsers.get(clname) ?? []));
          for (const r of clrefs) {
            if (fnSet.has(r)) {
              touching.add(r);
            }
          }
          const matched = [...(touching)];
          for (let i = 0; i < matched.length; i += 1) {
            for (let j = i + 1; j < matched.length; j += 1) {
              funcEdges.push([(matched[i] as string), (matched[j] as string)]);
            }
          }
        }
      }
      for (const th of theorems) {
        {
          const trefs = new Set<string>();
          collectIdentifiers(th["goal"], trefs);
          const matched = ([...(trefs)]).filter(((r) => fnSet.has(r)));
          for (let i = 0; i < matched.length; i += 1) {
            for (let j = i + 1; j < matched.length; j += 1) {
              funcEdges.push([(matched[i] as string), (matched[j] as string)]);
            }
          }
        }
      }
      for (const consumerSyms of importedSymbolsByTarget.get(target) ?? []) {
        {
          const matched = consumerSyms.filter(((s) => fnSet.has(s)));
          for (let i = 0; i < matched.length; i += 1) {
            for (let j = i + 1; j < matched.length; j += 1) {
              funcEdges.push([(matched[i] as string), (matched[j] as string)]);
            }
          }
        }
      }
      if (!(isBarrel) && (fnNames.length > 0)) {
        {
          const naiveComp = connectedComponentsCount(fnNames, naiveEdges);
          const funcComp = connectedComponentsCount(fnNames, funcEdges);
          cohesionRows.push({ "components": funcComp, "functionalCohesion": componentCohesion(fnNames.length, funcComp), "functions": fnNames.length, "naiveCohesion": componentCohesion(fnNames.length, naiveComp), "naiveComponents": naiveComp, "spec": specRel, target });
        }
      }
    }
  }
  const cloneGroups: CloneGroup[] = [];
  let redundantFunctions: number = 0;
  for (const entry of cloneMap.entries()) {
    {
      const h = entry[0];
      const items = entry[1];
      const distinct = (new Set<string>(items.map(((x) => x.location)))).size;
      if (distinct >= 2) {
        {
          redundantFunctions += (items.length - 1);
          cloneGroups.push({ "count": items.length, "distinctFiles": distinct, "hash": h, items, "nodes": ((items[0] as CloneItem)).nodes });
        }
      }
    }
  }
  cloneGroups.sort(((a, b) => (b.count * b.nodes) - (a.count * a.nodes)));
  const duplicateExports: DuplicateExportGroup[] = [];
  let redundantExportOwners: number = 0;
  for (const entry of exportOwners.entries()) {
    {
      let name = entry[0];
      const owners = [...(new Set<string>(entry[1]))];
      if (owners.length >= 2) {
        {
          redundantExportOwners += (owners.length - 1);
          duplicateExports.push({ "count": owners.length, name, owners });
        }
      }
    }
  }
  duplicateExports.sort(((a, b) => b.count - a.count));
  let sumFuncCoh: number = 0;
  let sumNaiveCoh: number = 0;
  for (const row of cohesionRows) {
    {
      sumFuncCoh += row.functionalCohesion;
      sumNaiveCoh += row.naiveCohesion;
    }
  }
  const nonBarrelSpecs = cohesionRows.length;
  const worstCohesion = (([...(cohesionRows)]).sort(((a, b) => a.functionalCohesion !== b.functionalCohesion ? (a.functionalCohesion - b.functionalCohesion) : (b.components - a.components)))).slice(0, 15);
  return { cloneGroups, conformingSpecs, duplicateExports, "meanFunctionalCohesion": (nonBarrelSpecs === 0 ? 1 : (sumFuncCoh / nonBarrelSpecs)), "meanNaiveCohesion": (nonBarrelSpecs === 0 ? 1 : (sumNaiveCoh / nonBarrelSpecs)), nonBarrelSpecs, nonTrivialFunctions, redundantExportOwners, redundantFunctions, totalExportedFunctions, totalFunctions, "totalSpecs": specRelPaths.length, worstCohesion };
};

export const countTsNodes = (node: Node): number => {
  let count: number = 1;
  forEachChild(node, ((child) => {
  count += countTsNodes(child);
}));
  return count;
};

export const normalizeTsNode = (node: Node, localMap: ReadonlyMap<string, string>): unknown => {
  if (isIdentifier(node)) {
    {
      const t = node.text;
      return localMap.has(t) ? localMap.get(t) : `ID:${t}`;
    }
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return `STR:${node.text}`;
  }
  if (isNumericLiteral(node)) {
    return `NUM:${node.text}`;
  }
  const children: unknown[] = [];
  forEachChild(node, ((ch) => {
  children.push(normalizeTsNode(ch, localMap));
}));
  if (children.length === 0) {
    return `K:${node.kind}`;
  }
  return [node.kind, ...(children)];
};

const resolveTsImport = (repoRoot: string, fromRel: string, spec: string, fileSet: ReadonlySet<string>): string | undefined => {
  const parts = fromRel.split("/");
  const pkg = parts[1] ?? "";
  let base: string = "";
  if (spec.startsWith("@/")) {
    base = `packages/${pkg}/src/${spec.slice(2)}`;
  } else if (spec.startsWith(".")) {
    base = ((relative(repoRoot, resolve(repoRoot, dirname(fromRel), spec))).replaceAll("\\", "/")).replace(/\.(m?js|cjs)$/, "");
  } else if (spec.startsWith("@lionlang/")) {
    {
      const sp = (spec.slice(10)).split("/");
      const tpkg = sp[0] ?? "";
      const sub = (sp.slice(1)).join("/");
      base = sub.length > 0 ? `packages/${tpkg}/src/${sub}` : `packages/${tpkg}/src/index`;
    }
  } else {
    return undefined;
  }
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  for (const c of candidates) {
    if (fileSet.has(c)) {
      return c;
    }
  }
  return undefined;
};

/** Analyzes all non-test TS/TSX files across all packages for handwritten AST clones, runtime import edges, co-imported symbols, and Newman-Girvan modularity Q. */
export const analyzeTypeScriptCorpus = (repoRoot: string, nonTestRelPaths: readonly string[]): TypeScriptCorpusAnalysis => {
  const fileSet = new Set<string>(nonTestRelPaths);
  const pkgSet = new Set<string>();
  const importEdges: (readonly [string, string])[] = [];
  const importedSymbolsByTarget = new Map<string, (readonly string[])[]>();
  const cloneMap = new Map<string, CloneItem[]>();
  let generatedFiles: number = 0;
  let handwrittenFiles: number = 0;
  let nonTrivialFunctions: number = 0;
  for (const relPath of nonTestRelPaths) {
    {
      const seg = (relPath.split("/"))[1];
      if (seg !== undefined) {
        pkgSet.add(seg);
      }
      const text = readFileSync(join(repoRoot, relPath), "utf8");
      const isGen = text.startsWith("// Generated from specs/");
      if (isGen) {
        generatedFiles += 1;
      } else {
        handwrittenFiles += 1;
      }
      const sf = createSourceFile(relPath, text, ScriptTarget.Latest, true);
      for (const stmt of sf.statements) {
        {
          if (isImportDeclaration(stmt) && ((stmt.importClause === undefined) || !(stmt.importClause.isTypeOnly))) {
            {
              const clause = stmt.importClause;
              const specNode = stmt.moduleSpecifier;
              if (!(isStringLiteral(specNode))) {
                continue;
              }
              const syms: string[] = [];
              let hasValue: boolean = clause === undefined;
              if (clause !== undefined) {
                {
                  if (clause.name !== undefined) {
                    hasValue = true;
                  }
                  const nb = clause.namedBindings;
                  if ((nb !== undefined) && isNamespaceImport(nb)) {
                    hasValue = true;
                  } else if ((nb !== undefined) && isNamedImports(nb)) {
                    for (const el of nb.elements) {
                      if (!(el.isTypeOnly)) {
                        {
                          hasValue = true;
                          const orig = el.propertyName ?? el.name;
                          syms.push(orig.text);
                        }
                      }
                    }
                  }
                }
              }
              if (!(hasValue)) {
                continue;
              }
              const target = resolveTsImport(repoRoot, relPath, specNode.text, fileSet);
              if ((target !== undefined) && (target !== relPath)) {
                {
                  importEdges.push([relPath, target]);
                  if (syms.length > 0) {
                    {
                      const prev = importedSymbolsByTarget.get(target) ?? [];
                      prev.push(syms);
                      importedSymbolsByTarget.set(target, prev);
                    }
                  }
                }
              }
            }
          }
          if (isExportDeclaration(stmt) && !(stmt.isTypeOnly) && (stmt.moduleSpecifier !== undefined) && isStringLiteral(stmt.moduleSpecifier)) {
            {
              const target = resolveTsImport(repoRoot, relPath, ((stmt.moduleSpecifier as any)).text, fileSet);
              if ((target !== undefined) && (target !== relPath)) {
                importEdges.push([relPath, target]);
              }
            }
          }
        }
      }
      if (!(isGen)) {
        {
          const visit = (node: Node) => {
  if ((isFunctionDeclaration(node) || isArrowFunction(node) || isFunctionExpression(node)) && (node.body !== undefined)) {
    {
      const body = node.body as Node;
      const nodes = countTsNodes(body);
      if (nodes >= 18) {
        {
          nonTrivialFunctions += 1;
          let name: string = "(anonymous)";
          if (isFunctionDeclaration(node) && (node.name !== undefined)) {
            name = node.name.text;
          } else if (isVariableDeclaration(node.parent) && isIdentifier(node.parent.name)) {
            name = node.parent.name.text;
          }
          const lmap = new Map<string, string>();
          let pidx: number = 0;
          for (const p of node.parameters) {
            {
              if (isIdentifier(p.name)) {
                lmap.set(p.name.text, `$p${pidx}`);
              }
              pidx += 1;
            }
          }
          const h = sha16(JSON.stringify(normalizeTsNode(body, lmap)));
          const bucket = cloneMap.get(h) ?? [];
          bucket.push({ "location": relPath, name, nodes });
          cloneMap.set(h, bucket);
        }
      }
    }
  }
  forEachChild(node, visit);
};
          visit(sf);
        }
      }
    }
  }
  const cloneGroups: CloneGroup[] = [];
  let redundantFunctions: number = 0;
  for (const entry of cloneMap.entries()) {
    {
      const h = entry[0];
      const items = entry[1];
      if (items.length >= 2) {
        {
          const distinct = (new Set<string>(items.map(((x) => x.location)))).size;
          redundantFunctions += (items.length - 1);
          cloneGroups.push({ "count": items.length, "distinctFiles": distinct, "hash": h, items, "nodes": ((items[0] as CloneItem)).nodes });
        }
      }
    }
  }
  cloneGroups.sort(((a, b) => (b.count * b.nodes) - (a.count * a.nodes)));
  const undirected = new Set<string>();
  for (const edge of importEdges) {
    {
      const u = edge[0];
      const v = edge[1];
      const key = u < v ? `${u}\u0000${v}` : `${v}\u0000${u}`;
      undirected.add(key);
    }
  }
  const m = undirected.size;
  const degByPkg = new Map<string, number>();
  const intByPkg = new Map<string, number>();
  let intTotal: number = 0;
  for (const key of undirected) {
    {
      const uv = key.split("\u0000");
      const pu = (((uv[0] as string)).split("/"))[1] ?? "other";
      const pv = (((uv[1] as string)).split("/"))[1] ?? "other";
      degByPkg.set(pu, ((degByPkg.get(pu) ?? 0) + 1));
      degByPkg.set(pv, ((degByPkg.get(pv) ?? 0) + 1));
      if (pu === pv) {
        {
          intTotal += 1;
          intByPkg.set(pu, ((intByPkg.get(pu) ?? 0) + 1));
        }
      }
    }
  }
  let q: number = 0;
  if (m > 0) {
    for (const pkg of degByPkg.keys()) {
      {
        const ecc = (intByPkg.get(pkg) ?? 0) / m;
        const ac = (degByPkg.get(pkg) ?? 0) / (2 * m);
        q += (ecc - (ac * ac));
      }
    }
  }
  const internalRatio = m === 0 ? 1 : (intTotal / m);
  const modScore = (clampedModularity(q) + internalRatio) / 2;
  let exposedByComp: ReadonlyMap<string, ReadonlySet<string>> = new Map<string, ReadonlySet<string>>();
  const modelPath = join(repoRoot, ".lion/model.json");
  if (existsSync(modelPath)) {
    try {
      exposedByComp = extractExposedFilesFromModel(JSON.parse(readFileSync(modelPath, "utf8")));
    } catch (_err) {
      {

      }
    }
  }
  const gravityWells = detectGravityWells(nonTestRelPaths, importEdges, exposedByComp, true);
  const splitClusters = detectSplitClusters(nonTestRelPaths, importEdges);
  return { cloneGroups, generatedFiles, gravityWells, handwrittenFiles, importEdges, importedSymbolsByTarget, "internalEdgeRatio": internalRatio, "modularityQ": q, "modularityScore": modScore, "nonTestFiles": nonTestRelPaths.length, nonTrivialFunctions, "packages": ([...(pkgSet)]).sort(), redundantFunctions, splitClusters, "undirectedEdges": m };
};

const singularStem = (topic: string): string => {
  const low = topic.toLowerCase();
  if ((low.length > 4) && low.endsWith("ies")) {
    return `${low.slice(0, -3)}y`;
  }
  if ((low.length > 3) && low.endsWith("s") && !(low.endsWith("ss"))) {
    return low.slice(0, -1);
  }
  return low;
};

/** Analyzes stdlib predicate naming symmetry, morphological topic splits, topic-to-file locality, file conceptual purity, and namespace-to-spec unity. */
export const analyzeConceptualCorpus = (repoRoot: string, coreSources: readonly { readonly path: string; readonly text: string }[], stdlib: Readonly<Record<string, unknown>>, specRelPaths: readonly string[]): ConceptualCorpusAnalysis => {
  const fnNames = ((Object.entries(stdlib)).filter(((e) => (typeof e[1]) === "function"))).map(((e) => e[0] as string));
  fnNames.sort();
  const verbStems = new Map<string, Set<boolean>>();
  const namespaces = new Set<string>();
  const unqPredicates: string[] = [];
  for (const full of fnNames) {
    {
      if (!(full.includes("/"))) {
        continue;
      }
      const parts = full.split("/");
      const ns = parts[0] as string;
      const fn = parts[1] as string;
      namespaces.add(ns);
      const hasQ = fn.endsWith("?");
      const stem = hasQ ? fn.slice(0, -1) : fn;
      const seen = verbStems.get(stem) ?? new Set<boolean>();
      seen.add(hasQ);
      verbStems.set(stem, seen);
      if (!(hasQ) && BOOL_PREDICATE_RE.test(fn)) {
        unqPredicates.push(full);
      }
    }
  }
  const asymmetricVerbStems: string[] = [];
  for (const entry of verbStems.entries()) {
    if (entry[1].size === 2) {
      asymmetricVerbStems.push(entry[0]);
    }
  }
  asymmetricVerbStems.sort();
  const inconsistencies: string[] = [...(unqPredicates)];
  for (const stem of asymmetricVerbStems) {
    inconsistencies.push(`asymmetric-stem:${stem}`);
  }
  const msgRaw = JSON.parse(readFileSync(join(repoRoot, "packages/metrics/src/message-rules.json"), "utf8")) as readonly unknown[];
  const ruleTopic = new Map<string, string>();
  const topicsSet = new Set<string>();
  const readings: (readonly [string, string])[] = [];
  for (const form of msgRaw) {
    {
      if (!(Array.isArray(form)) || (form[0] !== "fact")) {
        continue;
      }
      for (const atom of form.slice(1)) {
        {
          if (!(Array.isArray(atom))) {
            continue;
          }
          if (atom[0] === "stated") {
            {
              const ruleId = String(atom[1]);
              const topic = String(atom[2]);
              ruleTopic.set(ruleId, topic);
              topicsSet.add(topic);
            }
          }
          if (atom[0] === "reads") {
            {
              const rawText = atom[1];
              const text = Array.isArray(rawText) && (rawText[0] === "quote") ? String(rawText[1]) : String(rawText);
              readings.push([text, String(atom[2])]);
            }
          }
        }
      }
    }
  }
  const stemBuckets = new Map<string, string[]>();
  for (const t of topicsSet) {
    {
      const st = singularStem(t);
      const arr = stemBuckets.get(st) ?? [];
      arr.push(t);
      stemBuckets.set(st, arr);
    }
  }
  const topicSplits: TopicSplit[] = [];
  for (const entry of stemBuckets.entries()) {
    if (entry[1].length >= 2) {
      topicSplits.push({ "canonical": entry[0], "topics": entry[1].sort() });
    }
  }
  const codeSources = coreSources.map(((src) => ({ "path": src.path, "text": (src.text.replace(BLOCK_COMMENT_RE, "")).replace(LINE_COMMENT_RE, "$1") })));
  const topicToFiles = new Map<string, Set<string>>();
  const fileToTopics = new Map<string, Set<string>>();
  for (const pair of readings) {
    {
      const text = pair[0];
      const topic = ruleTopic.get(pair[1]);
      if (topic === undefined) {
        continue;
      }
      const parts = (text.split("…")).sort(((a, b) => b.length - a.length));
      const anchor = parts[0] ?? "";
      if (anchor.length < 8) {
        continue;
      }
      for (const src of codeSources) {
        if (src.text.includes(anchor)) {
          {
            const fset = topicToFiles.get(topic) ?? new Set<string>();
            fset.add(src.path);
            topicToFiles.set(topic, fset);
            const tset = fileToTopics.get(src.path) ?? new Set<string>();
            tset.add(topic);
            fileToTopics.set(src.path, tset);
          }
        }
      }
    }
  }
  const topicScattering: TopicScattering[] = [];
  let locSum: number = 0;
  for (const entry of topicToFiles.entries()) {
    {
      const fc = entry[1].size;
      const loc = localityScore(fc);
      locSum += loc;
      topicScattering.push({ "fileCount": fc, "locality": loc, "topic": entry[0] });
    }
  }
  topicScattering.sort(((a, b) => b.fileCount - a.fileCount));
  const fileTopicMixing: FileTopicMixing[] = [];
  let purSum: number = 0;
  for (const entry of fileToTopics.entries()) {
    {
      const ts = ([...(entry[1])]).sort();
      const pur = localityScore(ts.length);
      purSum += pur;
      fileTopicMixing.push({ "file": entry[0], "purity": pur, "topicCount": ts.length, "topics": ts });
    }
  }
  fileTopicMixing.sort(((a, b) => b.topicCount - a.topicCount));
  let nsUnitySum: number = 0;
  let nsCount: number = 0;
  for (const ns of namespaces) {
    {
      const matching = specRelPaths.filter(((sp) => (sp === `specs/mod-${ns}.lion.json`) || sp.startsWith(`specs/mod-${ns}-`)));
      const cnt = matching.length > 0 ? matching.length : 1;
      nsUnitySum += localityScore(cnt);
      nsCount += 1;
    }
  }
  const quadrants = ["tutorials", "how-to", "reference", "explanation"];
  let quadCovered: number = 0;
  for (const qname of quadrants) {
    if (existsSync(join(repoRoot, "docs-model", qname)) || existsSync(join(repoRoot, "docs-model/pages", qname))) {
      quadCovered += 1;
    }
  }
  return { asymmetricVerbStems, "docsQuadrantsCovered": quadCovered, "docsQuadrantsTotal": quadrants.length, fileTopicMixing, "meanFilePurity": (fileTopicMixing.length === 0 ? 1 : (purSum / fileTopicMixing.length)), "meanNamespaceUnity": (nsCount === 0 ? 1 : (nsUnitySum / nsCount)), "meanTopicLocality": (topicScattering.length === 0 ? 1 : (locSum / topicScattering.length)), "messageReadingsTotal": readings.length, "messageRulesStated": ruleTopic.size, "messageTopicsTotal": topicsSet.size, "stdlibFunctionsTotal": fnNames.length, "stdlibInconsistencies": inconsistencies, topicScattering, topicSplits, unqPredicates };
};
