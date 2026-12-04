#!/usr/bin/env node
/**
 * Empirical repository audit probe for the `cohesion-measurement` research run.
 * Measures literal and conceptual redundancy, consistency, and cohesion across
 * all 10 workspace packages, all Lion specs, core stdlib, message-rules, and docs-model.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const REPO = resolve(import.meta.dirname, "../../..");

const walk = (dir, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".turbo" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
};

const rel = (p) => relative(REPO, p).replaceAll("\\", "/");
const isTestPath = (p) =>
  p.includes("/tests/") || p.endsWith(".test.ts") || p.endsWith(".test.tsx");

// 1. Inventory all 10 packages & specs
const packages = readdirSync(join(REPO, "packages"))
  .filter((name) => statSync(join(REPO, "packages", name)).isDirectory())
  .sort();

const allTsFiles = [];
const nonTestTsFiles = [];
const generatedTsFiles = [];
const handwrittenTsFiles = [];
const packageStats = {};

for (const pkg of packages) {
  const files = walk(join(REPO, "packages", pkg)).filter(
    (f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.endsWith(".d.ts")
  );
  const nonTest = files.filter((f) => !isTestPath(rel(f)));
  const gen = nonTest.filter((f) =>
    readFileSync(f, "utf8").startsWith("// Generated from specs/")
  );
  const hand = nonTest.filter((f) => !gen.includes(f));
  allTsFiles.push(...files);
  nonTestTsFiles.push(...nonTest);
  generatedTsFiles.push(...gen);
  handwrittenTsFiles.push(...hand);
  packageStats[pkg] = {
    totalTs: files.length,
    nonTest: nonTest.length,
    generated: gen.length,
    handwritten: hand.length,
    tests: files.length - nonTest.length,
  };
}

const specFiles = walk(join(REPO, "specs"))
  .filter((f) => f.endsWith(".lion.json"))
  .sort();

// 2. Spec AST structural clone analysis + intra-spec LCOM4 cohesion
const countJsonNodes = (node) => {
  if (Array.isArray(node)) {
    return 1 + node.reduce((s, x) => s + countJsonNodes(x), 0);
  }
  if (node !== null && typeof node === "object") {
    return 1 + Object.values(node).reduce((s, x) => s + countJsonNodes(x), 0);
  }
  return 1;
};

const normalizeSpecExpr = (node, paramMap) => {
  if (typeof node === "string") {
    return paramMap.has(node) ? paramMap.get(node) : node;
  }
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return node;
    }
    if (node[0] === "lambda" && Array.isArray(node[1])) {
      const next = new Map(paramMap);
      const normParams = node[1].map((p, i) => {
        let key = String(p);
        if (typeof p === "string") {
          key = p;
        } else if (Array.isArray(p)) {
          key = p[0];
        }
        const alias = `$l${paramMap.size + i}`;
        next.set(key, alias);
        return alias;
      });
      return [
        "lambda",
        normParams,
        ...node.slice(2).map((x) => normalizeSpecExpr(x, next)),
      ];
    }
    return node.map((x) => normalizeSpecExpr(x, paramMap));
  }
  if (node !== null && typeof node === "object") {
    const entries = Object.entries(node)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, normalizeSpecExpr(v, paramMap)]);
    return Object.fromEntries(entries);
  }
  return node;
};

const collectIdentifiers = (node, out) => {
  if (typeof node === "string") {
    out.add(node);
    return;
  }
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return;
    }
    for (const item of node) {
      collectIdentifiers(item, out);
    }
    return;
  }
  if (node !== null && typeof node === "object") {
    for (const v of Object.values(node)) {
      collectIdentifiers(v, out);
    }
  }
};

const connectedComponentsCount = (nodes, edges) => {
  if (nodes.length <= 1) {
    return nodes.length;
  }
  const adj = new Map(nodes.map((n) => [n, new Set()]));
  for (const [a, b] of edges) {
    if (a !== b && adj.has(a) && adj.has(b)) {
      adj.get(a).add(b);
      adj.get(b).add(a);
    }
  }
  const visited = new Set();
  let components = 0;
  for (const n of nodes) {
    if (visited.has(n)) {
      continue;
    }
    components += 1;
    const stack = [n];
    visited.add(n);
    while (stack.length > 0) {
      const cur = stack.pop();
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
  }
  return components;
};

const specFnClones = new Map();
let totalSpecFunctions = 0;
let nonTrivialSpecFunctions = 0;
let verifiedKernelSpecs = 0;
let compiledModuleSpecs = 0;
let barrelSpecs = 0;
const specCohesionRows = [];
const specExportNameOwners = new Map();

for (const file of specFiles) {
  const rp = rel(file);
  const spec = JSON.parse(readFileSync(file, "utf8"));
  if (spec.tier === "verified-kernel") {
    verifiedKernelSpecs += 1;
  } else {
    compiledModuleSpecs += 1;
  }
  if (spec.barrel) {
    barrelSpecs += 1;
  }

  const fns = Array.isArray(spec.functions) ? spec.functions : [];
  const consts = Array.isArray(spec.constants) ? spec.constants : [];
  const fnNames = fns.map((f) => f.name).filter(Boolean);
  const constNames = new Set(consts.map((c) => c.name).filter(Boolean));
  const fnNameSet = new Set(fnNames);

  const edges = [];
  const constUsers = new Map();

  for (const fn of fns) {
    totalSpecFunctions += 1;
    if (fn.export !== false && fn.name) {
      if (!specExportNameOwners.has(fn.name)) {
        specExportNameOwners.set(fn.name, []);
      }
      specExportNameOwners.get(fn.name).push(rp);
    }
    const bodyNodes = countJsonNodes(fn.body);
    if (bodyNodes >= 8) {
      nonTrivialSpecFunctions += 1;
      const paramMap = new Map();
      const params = Array.isArray(fn.params) ? fn.params : [];
      params.forEach((p, idx) => {
        const pname = Array.isArray(p) ? p[0] : p;
        if (typeof pname === "string") {
          paramMap.set(pname, `$p${idx}`);
        }
      });
      const norm = JSON.stringify(normalizeSpecExpr(fn.body, paramMap));
      const hash = createHash("sha256").update(norm).digest("hex").slice(0, 16);
      if (!specFnClones.has(hash)) {
        specFnClones.set(hash, []);
      }
      specFnClones
        .get(hash)
        .push({ spec: rp, name: fn.name, nodes: bodyNodes });
    }
    const refs = new Set();
    collectIdentifiers(fn.body, refs);
    for (const r of refs) {
      if (fnNameSet.has(r) && r !== fn.name) {
        edges.push([fn.name, r]);
      }
      if (constNames.has(r)) {
        if (!constUsers.has(r)) {
          constUsers.set(r, []);
        }
        constUsers.get(r).push(fn.name);
      }
    }
  }
  for (const users of constUsers.values()) {
    for (let i = 0; i < users.length; i += 1) {
      for (let j = i + 1; j < users.length; j += 1) {
        edges.push([users[i], users[j]]);
      }
    }
  }

  if (!spec.barrel && fnNames.length > 0) {
    const components = connectedComponentsCount(fnNames, edges);
    const cohesion =
      fnNames.length <= 1 ? 1 : 1 - (components - 1) / (fnNames.length - 1);
    const isCore = (spec.target ?? "").startsWith("packages/core/");
    specCohesionRows.push({
      spec: rp,
      target: spec.target ?? "",
      isCore,
      functions: fnNames.length,
      components,
      cohesion: Number(cohesion.toFixed(4)),
    });
  }
}

const crossSpecCloneGroups = [...specFnClones.entries()]
  .map(([hash, items]) => ({
    hash,
    distinctSpecs: new Set(items.map((x) => x.spec)).size,
    count: items.length,
    nodes: items[0].nodes,
    items,
  }))
  .filter((g) => g.distinctSpecs >= 2)
  .sort((a, b) => b.count * b.nodes - a.count * a.nodes);

const intraSpecCloneGroups = [...specFnClones.entries()]
  .map(([hash, items]) => ({
    hash,
    distinctSpecs: new Set(items.map((x) => x.spec)).size,
    count: items.length,
    nodes: items[0].nodes,
    items,
  }))
  .filter((g) => g.count >= 2 && g.distinctSpecs === 1)
  .sort((a, b) => b.count * b.nodes - a.count * a.nodes);

const duplicateSpecExportNames = [...specExportNameOwners.entries()]
  .filter(([, owners]) => owners.length >= 2)
  .map(([name, owners]) => ({ name, count: owners.length, owners }))
  .sort((a, b) => b.count - a.count);

// 3. Handwritten TS AST structural clones + runtime import graph cycles & modularity
const normalizeTsNode = (node, source, localMap) => {
  if (ts.isIdentifier(node)) {
    const text = node.text;
    return localMap.has(text) ? localMap.get(text) : `ID:${text}`;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return `STR:${node.text}`;
  }
  if (ts.isNumericLiteral(node)) {
    return `NUM:${node.text}`;
  }
  const children = [];
  ts.forEachChild(node, (child) => {
    children.push(normalizeTsNode(child, source, localMap));
  });
  return children.length === 0 ? `K:${node.kind}` : [node.kind, ...children];
};

const countTsNodes = (node) => {
  let c = 1;
  ts.forEachChild(node, (ch) => {
    c += countTsNodes(ch);
  });
  return c;
};

const tsFnClones = new Map();
let handwrittenFunctionsScanned = 0;

for (const file of handwrittenTsFiles) {
  const rp = rel(file);
  const text = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)) &&
      node.body
    ) {
      const nodes = countTsNodes(node.body);
      if (nodes >= 18) {
        handwrittenFunctionsScanned += 1;
        let name = "(anonymous)";
        if (ts.isFunctionDeclaration(node) && node.name) {
          name = node.name.text;
        } else if (
          ts.isVariableDeclaration(node.parent) &&
          ts.isIdentifier(node.parent.name)
        ) {
          name = node.parent.name.text;
        }
        const localMap = new Map();
        node.parameters.forEach((p, idx) => {
          if (ts.isIdentifier(p.name)) {
            localMap.set(p.name.text, `$p${idx}`);
          }
        });
        const norm = JSON.stringify(normalizeTsNode(node.body, sf, localMap));
        const hash = createHash("sha256")
          .update(norm)
          .digest("hex")
          .slice(0, 16);
        if (!tsFnClones.has(hash)) {
          tsFnClones.set(hash, []);
        }
        tsFnClones.get(hash).push({ file: rp, name, nodes });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const handwrittenCloneGroups = [...tsFnClones.entries()]
  .map(([hash, items]) => ({
    hash,
    count: items.length,
    nodes: items[0].nodes,
    items,
  }))
  .filter((g) => g.count >= 2)
  .sort((a, b) => b.count * b.nodes - a.count * a.nodes);

// 4. Runtime import graph across all non-test TS files (cycles + Newman-Girvan modularity)
const fileSet = new Set(nonTestTsFiles.map(rel));
const PKG_PATH_RE = /^packages\/([^/]+)\//;
const JS_EXT_RE = /\.(m?js|cjs)$/;
const pickCandidate = (base) => {
  for (const cand of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ]) {
    if (fileSet.has(cand)) {
      return cand;
    }
  }
  return null;
};

const resolveImport = (fromRel, spec) => {
  const pkgMatch = fromRel.match(PKG_PATH_RE);
  const pkg = pkgMatch ? pkgMatch[1] : "";
  if (spec.startsWith("@/")) {
    return pickCandidate(`packages/${pkg}/src/${spec.slice(2)}`);
  }
  if (spec.startsWith(".")) {
    const base = rel(resolve(REPO, dirname(fromRel), spec)).replace(
      JS_EXT_RE,
      ""
    );
    return pickCandidate(base);
  }
  if (spec.startsWith("@lionlang/")) {
    const parts = spec.slice("@lionlang/".length).split("/");
    const targetPkg = parts[0];
    const sub = parts.slice(1).join("/");
    const base = sub
      ? `packages/${targetPkg}/src/${sub}`
      : `packages/${targetPkg}/src/index`;
    return pickCandidate(base);
  }
  return null;
};

const importEdges = [];
for (const file of nonTestTsFiles) {
  const fromRel = rel(file);
  const sf = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && !stmt.importClause?.isTypeOnly) {
      const hasValueBinding =
        !stmt.importClause ||
        Boolean(stmt.importClause.name) ||
        (stmt.importClause.namedBindings &&
          (ts.isNamespaceImport(stmt.importClause.namedBindings) ||
            stmt.importClause.namedBindings.elements.some(
              (e) => !e.isTypeOnly
            )));
      if (!hasValueBinding) {
        continue;
      }
      if (ts.isStringLiteral(stmt.moduleSpecifier)) {
        const target = resolveImport(fromRel, stmt.moduleSpecifier.text);
        if (target && target !== fromRel) {
          importEdges.push([fromRel, target]);
        }
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      !stmt.isTypeOnly &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const target = resolveImport(fromRel, stmt.moduleSpecifier.text);
      if (target && target !== fromRel) {
        importEdges.push([fromRel, target]);
      }
    }
  }
}

// Tarjan SCC on directed import edges
const findCyclicSccs = (edges) => {
  const adj = new Map();
  const nodes = new Set();
  for (const [u, v] of edges) {
    nodes.add(u);
    nodes.add(v);
    if (!adj.has(u)) {
      adj.set(u, []);
    }
    adj.get(u).push(v);
  }
  let idx = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];
  const popComponent = (root) => {
    const comp = [];
    for (;;) {
      const w = stack.pop();
      onStack.delete(w);
      comp.push(w);
      if (w === root) {
        break;
      }
    }
    if (comp.length > 1) {
      sccs.push(comp.sort());
    }
  };
  const strongconnect = (v) => {
    index.set(v, idx);
    low.set(v, idx);
    idx += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        strongconnect(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      popComponent(v);
    }
  };
  for (const v of [...nodes].sort()) {
    if (!index.has(v)) {
      strongconnect(v);
    }
  }
  return sccs;
};

const allImportSccs = findCyclicSccs(importEdges);
const coreImportEdges = importEdges.filter(
  ([u, v]) => u.startsWith("packages/core/") && v.startsWith("packages/core/")
);
const coreImportSccs = findCyclicSccs(coreImportEdges);

// Newman-Girvan Modularity Q over package partition (undirected edge set)
const undirectedEdges = new Set();
for (const [u, v] of importEdges) {
  const key = u < v ? `${u}\0${v}` : `${v}\0${u}`;
  undirectedEdges.add(key);
}
const m = undirectedEdges.size;
const pkgOf = (p) => p.split("/")[1] ?? "other";
const degreeByPkg = new Map();
const internalByPkg = new Map();
for (const key of undirectedEdges) {
  const [u, v] = key.split("\0");
  const pu = pkgOf(u);
  const pv = pkgOf(v);
  degreeByPkg.set(pu, (degreeByPkg.get(pu) ?? 0) + 1);
  degreeByPkg.set(pv, (degreeByPkg.get(pv) ?? 0) + 1);
  if (pu === pv) {
    internalByPkg.set(pu, (internalByPkg.get(pu) ?? 0) + 1);
  }
}
let modularityQ = 0;
if (m > 0) {
  for (const pkg of new Set([...degreeByPkg.keys(), ...internalByPkg.keys()])) {
    const e_cc = (internalByPkg.get(pkg) ?? 0) / m;
    const a_c = (degreeByPkg.get(pkg) ?? 0) / (2 * m);
    modularityQ += e_cc - a_c * a_c;
  }
}
const internalEdgeRatio =
  m === 0 ? 1 : [...internalByPkg.values()].reduce((s, x) => s + x, 0) / m;

// 5. Conceptual Consistency: Stdlib naming symmetry & predicate `?` audit
const coreMod = await import(
  join(REPO, "packages/core/dist/modules/index.mjs")
);
const stdlibNames = Object.keys(
  coreMod.stdlib ?? coreMod.safeStdlib ?? {}
).sort();
const byNamespace = new Map();
for (const name of stdlibNames) {
  const [ns, fn] = name.includes("/") ? name.split("/", 2) : ["(root)", name];
  if (!byNamespace.has(ns)) {
    byNamespace.set(ns, []);
  }
  byNamespace.get(ns).push(fn);
}

// Check predicate naming inconsistencies: same verb stem with `?` in one namespace and without `?` in another
const verbByStem = new Map();
for (const name of stdlibNames) {
  if (!name.includes("/")) {
    continue;
  }
  const [ns, fn] = name.split("/", 2);
  const hasQ = fn.endsWith("?");
  const stem = hasQ ? fn.slice(0, -1) : fn;
  if (!verbByStem.has(stem)) {
    verbByStem.set(stem, []);
  }
  verbByStem.get(stem).push({ ns, fn, hasQ });
}
const asymmetricVerbStems = [...verbByStem.entries()]
  .filter(([, list]) => {
    const q = new Set(list.map((x) => x.hasQ));
    return q.size === 2;
  })
  .map(([stem, list]) => ({
    stem,
    withQ: list.filter((x) => x.hasQ).map((x) => `${x.ns}/${x.fn}`),
    withoutQ: list.filter((x) => !x.hasQ).map((x) => `${x.ns}/${x.fn}`),
  }));

// Boolean-looking verbs without `?` (startsWith, endsWith, includes, has, is*, equals, greaterThan, lessThan, etc.)
const boolLookalikeRe =
  /^(is[A-Z]|has[A-Z]|startsWith|endsWith|includes|contains|matches|equals|greaterThan|lessThan|between|empty|finite|nan|valid)$/;
const unqPredicates = stdlibNames.filter((name) => {
  const fn = name.includes("/") ? name.split("/", 2)[1] : name;
  return !fn.endsWith("?") && boolLookalikeRe.test(fn);
});

// 6. Conceptual Redundancy & Conceptual Cohesion: message-rules.json topics & file scattering
const msgRulesRaw = JSON.parse(
  readFileSync(join(REPO, "packages/metrics/src/message-rules.json"), "utf8")
);
const statedRules = [];
const readsFacts = [];
const keptFacts = [];
for (const form of msgRulesRaw) {
  if (!Array.isArray(form) || form[0] !== "fact") {
    continue;
  }
  for (const atom of form.slice(1)) {
    if (!Array.isArray(atom)) {
      continue;
    }
    if (atom[0] === "stated") {
      statedRules.push({ rule: atom[1], topic: atom[2], says: atom[3] });
    } else if (atom[0] === "reads") {
      const text =
        Array.isArray(atom[1]) && atom[1][0] === "quote" ? atom[1][1] : atom[1];
      readsFacts.push({ text, rule: atom[2] });
    } else if (atom[0] === "kept") {
      keptFacts.push({ rule: atom[1], because: atom[2] });
    }
  }
}

const topics = [...new Set(statedRules.map((r) => r.topic))].sort();
// Near-duplicate topics (singular/plural or edit distance <= 2)
const editDist = (a, b) => {
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => {
      if (i === 0) {
        return j;
      }
      return j === 0 ? i : 0;
    })
  );
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
};
const nearDuplicateTopics = [];
for (let i = 0; i < topics.length; i += 1) {
  for (let j = i + 1; j < topics.length; j += 1) {
    const d = editDist(topics[i], topics[j]);
    if (d <= 2) {
      nearDuplicateTopics.push({ a: topics[i], b: topics[j], distance: d });
    }
  }
}

// Map each message text to core source files that contain it -> topic-to-file scattering
const coreSources = nonTestTsFiles
  .filter((f) => rel(f).startsWith("packages/core/src/"))
  .map((f) => ({ path: rel(f), text: readFileSync(f, "utf8") }));

const ruleTopic = new Map(statedRules.map((r) => [r.rule, r.topic]));
const topicToFiles = new Map();
const fileToTopics = new Map();
for (const { text, rule } of readsFacts) {
  const topic = ruleTopic.get(rule);
  if (!topic) {
    continue;
  }
  const anchor = text.split("…").sort((a, b) => b.length - a.length)[0] ?? "";
  if (anchor.length < 8) {
    continue;
  }
  for (const src of coreSources) {
    if (src.text.includes(anchor)) {
      if (!topicToFiles.has(topic)) {
        topicToFiles.set(topic, new Set());
      }
      topicToFiles.get(topic).add(src.path);
      if (!fileToTopics.has(src.path)) {
        fileToTopics.set(src.path, new Set());
      }
      fileToTopics.get(src.path).add(topic);
    }
  }
}
const topicScattering = [...topicToFiles.entries()]
  .map(([topic, files]) => ({ topic, fileCount: files.size }))
  .sort((a, b) => b.fileCount - a.fileCount);
const fileTopicMixing = [...fileToTopics.entries()]
  .map(([file, tsSet]) => ({
    file,
    topicCount: tsSet.size,
    topics: [...tsSet].sort(),
  }))
  .sort((a, b) => b.topicCount - a.topicCount);

const coreSpecs = specCohesionRows.filter((r) => r.isCore);
const disconnectedCoreSpecs = coreSpecs.filter((r) => r.components > 1);
const disconnectedAllSpecs = specCohesionRows.filter((r) => r.components > 1);
const meanSpecCohesion =
  specCohesionRows.length === 0
    ? 1
    : specCohesionRows.reduce((s, r) => s + r.cohesion, 0) /
      specCohesionRows.length;

const summary = {
  inventory: {
    packages: packages.length,
    totalTsFiles: allTsFiles.length,
    nonTestTsFiles: nonTestTsFiles.length,
    generatedTsFiles: generatedTsFiles.length,
    handwrittenTsFiles: handwrittenTsFiles.length,
    specFiles: specFiles.length,
    verifiedKernelSpecs,
    compiledModuleSpecs,
    barrelSpecs,
    totalSpecFunctions,
    nonTrivialSpecFunctions,
    stdlibFunctions: stdlibNames.length,
    stdlibNamespaces: byNamespace.size,
    messageRulesStated: statedRules.length,
    messageReadings: readsFacts.length,
    messageTopics: topics.length,
    keptMultiWordingRules: keptFacts.length,
    policyInvariants: walk(join(REPO, "policy/invariants")).filter((f) =>
      f.endsWith(".json")
    ).length,
    docsModelFiles: walk(join(REPO, "docs-model")).filter((f) =>
      f.endsWith(".json")
    ).length,
    historyNotes: walk(join(REPO, "history/notes")).filter((f) =>
      f.endsWith(".json")
    ).length,
  },
  literalRedundancy: {
    crossSpecCloneGroups: crossSpecCloneGroups.length,
    intraSpecCloneGroups: intraSpecCloneGroups.length,
    topCrossSpecClones: crossSpecCloneGroups.slice(0, 8),
    duplicateSpecExportNameCount: duplicateSpecExportNames.length,
    topDuplicateSpecExports: duplicateSpecExportNames.slice(0, 8),
    handwrittenFunctionsScanned,
    handwrittenCloneGroups: handwrittenCloneGroups.length,
    topHandwrittenClones: handwrittenCloneGroups.slice(0, 8),
  },
  conceptualRedundancy: {
    keptMultiWordingRules: keptFacts.length,
    nearDuplicateTopics,
    nearDuplicateTopicCount: nearDuplicateTopics.length,
  },
  literalConsistency: {
    specExtractionRatePct: Number(
      ((generatedTsFiles.length / nonTestTsFiles.length) * 100).toFixed(2)
    ),
    packageStats,
  },
  conceptualConsistency: {
    asymmetricVerbStemCount: asymmetricVerbStems.length,
    asymmetricVerbStems,
    unqPredicateCount: unqPredicates.length,
    unqPredicates,
    totalStdlibNamingInconsistencies:
      asymmetricVerbStems.length + unqPredicates.length,
  },
  literalCohesion: {
    importEdges: importEdges.length,
    undirectedImportEdges: m,
    coreImportCycles: coreImportSccs.length,
    coreImportSccs,
    allImportCycles: allImportSccs.length,
    allImportSccs,
    packageModularityQ: Number(modularityQ.toFixed(4)),
    internalEdgeRatio: Number(internalEdgeRatio.toFixed(4)),
    nonBarrelSpecsMeasured: specCohesionRows.length,
    meanSpecCohesion: Number(meanSpecCohesion.toFixed(4)),
    disconnectedCoreSpecsCount: disconnectedCoreSpecs.length,
    disconnectedAllSpecsCount: disconnectedAllSpecs.length,
    worstCohesionSpecs: [...specCohesionRows]
      .sort((a, b) => a.cohesion - b.cohesion || b.components - a.components)
      .slice(0, 10),
  },
  conceptualCohesion: {
    topicsMappedToFiles: topicScattering.length,
    mostScatteredTopics: topicScattering.slice(0, 10),
    mostTopicMixedCoreFiles: fileTopicMixing.slice(0, 10),
  },
};

console.log(JSON.stringify(summary, null, 2));
