/** Project authorized extractions inside Lion core. No filesystem write port.
 * Move complete, lazy top-level declarations and their private dependencies.
 * Compile and inspect the actual resulting source tree before accepting it. */
import { strict as ensure } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  approveRealization,
  type MakeTrueProblem,
  type Realization,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "@lionlang/core";
import ts from "typescript";
import {
  compilerVersion,
  diagnose,
  validateProjection,
} from "./check-core-overlay.ts";
import { runtimeImports } from "./quality-analysis.ts";
import { resolveTsImport, walkRepoFiles } from "./quality-analysis-helpers.ts";
import { collectLocalSpecifiersFromSourceFile } from "./ts-module-graph.ts";

const hash = (s: unknown) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
const prefix = "packages/core/src/";
type Corpus = Map<string, string>;
const source = (file: string, code: string) =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
const read = (tree: Corpus, name: string) => {
  const text = tree.get(name);
  ensure(text, `Missing Lion module ${name}`);
  return text;
};
const identifier = (s: ts.Statement) => {
  if (
    ts.isVariableStatement(s) &&
    s.declarationList.declarations.length === 1
  ) {
    const d = s.declarationList.declarations[0];
    if (d && ts.isIdentifier(d.name)) {
      return d.name.text;
    }
  }
  if (
    ts.isInterfaceDeclaration(s) ||
    ts.isTypeAliasDeclaration(s) ||
    ts.isFunctionDeclaration(s)
  ) {
    return s.name?.text;
  }
  return undefined;
};
const namesIn = (nodes: readonly ts.Node[]) => {
  const result = new Set<string>();
  function walk(n: ts.Node) {
    if (ts.isIdentifier(n)) {
      result.add(n.text);
    }
    ts.forEachChild(n, walk);
  }
  for (const n of nodes) {
    walk(n);
  }
  return result;
};
const isPublic = (node: ts.Statement) =>
  ts.canHaveModifiers(node) &&
  ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const lazy = (s: ts.Statement) => {
  if (!ts.isVariableStatement(s)) {
    return (
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isFunctionDeclaration(s)
    );
  }
  const init = s.declarationList.declarations[0]?.initializer;
  return (
    Boolean(s.declarationList.flags & ts.NodeFlags.Const) &&
    init &&
    ts.isArrowFunction(init)
  );
};
function closure(sf: ts.SourceFile, roots: readonly string[]) {
  const declared = new Map<string, ts.Statement>();
  for (const s of sf.statements) {
    const name = identifier(s);
    if (name) {
      ensure(!declared.has(name), "Overloaded declaration");
      declared.set(name, s);
    }
  }
  const moved = new Map<string, ts.Statement>();
  function include(name: string) {
    if (moved.has(name)) {
      return;
    }
    const s = declared.get(name);
    ensure(s && lazy(s), `Expected a lazy declaration: ${name}`);
    moved.set(name, s);
    for (const dep of namesIn([s])) {
      if (declared.has(dep)) {
        include(dep);
      }
    }
  }
  for (const name of roots) {
    const d = declared.get(name);
    ensure(d && isPublic(d), `Undeclared root ${name}`);
    include(name);
  }
  return moved;
}
function renderImport(s: ts.ImportDeclaration, used: Set<string>) {
  const clause = s.importClause;
  const spec = clause?.namedBindings;
  ensure(
    clause &&
      !clause.name &&
      spec &&
      ts.isNamedImports(spec) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      !s.moduleSpecifier.text.startsWith("."),
    "Expected absolute named imports"
  );
  const names = spec.elements
    .filter((e) => used.has(e.name.text))
    .map((e) => e.getText());
  return names.length
    ? [named("import", clause.isTypeOnly, names, s.moduleSpecifier.text)]
    : [];
}
function named(
  kind: string,
  types: boolean,
  names: readonly string[],
  from: string
) {
  return `${kind + (types ? " type" : "")} { ${names.join(", ")} } from ${JSON.stringify(from)};`;
}
function redirect(
  sf: ts.SourceFile,
  from: string,
  to: string,
  moved: Set<string>
) {
  let code = sf.text;
  for (const s of [...sf.statements].reverse()) {
    if (
      !(
        (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) &&
        s.moduleSpecifier &&
        ts.isStringLiteral(s.moduleSpecifier)
      )
    ) {
      continue;
    }
    const path = s.moduleSpecifier.text;
    const target = path.startsWith(".")
      ? relative(prefix, join(dirname(sf.fileName), path)).replace(/\.ts$/, "")
      : path.slice(2);
    const next = relative(dirname(sf.fileName), prefix + to);
    const dest =
      target === from
        ? path.startsWith("@/")
          ? `@/${to}`
          : (next.startsWith(".") ? "" : "./") +
            next +
            (path.endsWith(".ts") ? ".ts" : "")
        : null;
    if (!dest) {
      continue;
    }
    const imp = ts.isImportDeclaration(s);
    const spec = imp ? s.importClause?.namedBindings : s.exportClause;
    ensure(
      spec &&
        (ts.isNamedImports(spec) || ts.isNamedExports(spec)) &&
        !(imp && s.importClause?.name),
      "Unsupported consumer"
    );
    const kept: string[] = [],
      changed: string[] = [];
    for (const item of spec.elements) {
      (moved.has((item.propertyName ?? item.name).text) ? changed : kept).push(
        item.getText()
      );
    }
    if (!changed.length) {
      continue;
    }
    const emit = (names: string[], mod: string) =>
      named(
        imp ? "import" : "export",
        imp ? Boolean(s.importClause?.isTypeOnly) : s.isTypeOnly,
        names,
        mod
      );
    code =
      code.slice(0, s.getStart()) +
      (kept.length ? `${emit(kept, path)}\n` : "") +
      emit(changed, dest) +
      code.slice(s.end);
  }
  return code;
}
export interface Extraction {
  readonly from: string;
  readonly into: string;
  readonly roots: readonly { name: string; cost: number }[];
  readonly share: readonly string[];
}
function extract(
  tree: Corpus,
  { from, into, share }: Extraction,
  roots: string[]
) {
  const file = `${prefix + from}.ts`,
    dest = `${prefix + into}.ts`;
  const sf = source(file, read(tree, file));
  ensure(!(tree.has(dest) || sf.text.includes("Generated from specs/")));
  const moved = closure(sf, roots);
  const selected = new Set(moved.values());
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const body = sf.statements.filter((s) => !ts.isImportDeclaration(s));
  const retained = body.filter((s) => !selected.has(s));
  const uses = namesIn(retained);
  const incoming = namesIn([...selected]);
  const shared: string[] = [];
  const expose: string[] = [];
  for (const [name, node] of moved) {
    if (!uses.has(name)) {
      continue;
    }
    ensure(
      isPublic(node) || share.includes(name),
      `Extraction would expose a private dependency: ${name}`
    );
    if (!isPublic(node)) {
      expose.push(name);
    }
    shared.push(
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
        ? "type "
        : "") + name
    );
  }
  const preamble = sf.text.slice(0, sf.statements[0]?.getStart() ?? 0);
  const render = (
    deps: Set<string>,
    rest: readonly ts.Statement[],
    extra: string[]
  ) =>
    `${[...imports.flatMap((s) => renderImport(s, deps)), ...extra].join("\n")}\n\n${rest
      .map((s) => s.getFullText())
      .join("")
      .trim()}\n`;
  tree.set(
    file,
    preamble +
      render(
        uses,
        retained,
        shared.length ? [named("import", false, shared, `@/${into}`)] : []
      )
  );
  tree.set(
    dest,
    render(
      incoming,
      body.filter((s) => selected.has(s)),
      expose.length ? [`export { ${expose.join(", ")} };`] : []
    )
  );
  const names = new Set(moved.keys());
  for (const [client, text] of tree) {
    if (
      client === file ||
      client === dest ||
      !text.includes(from.split("/").at(-1) ?? from)
    ) {
      continue;
    }
    const after = redirect(source(client, text), from, into, names);
    ensure(
      after === text || !text.includes("Generated from specs/"),
      "Unexpected generated consumer"
    );
    tree.set(client, after);
  }
  return [...names].sort();
}
interface Edges {
  all: readonly string[];
  runtime: readonly string[];
}
function cyclic(
  root: string,
  tree: Corpus,
  cache: Map<string, Edges>,
  mode: keyof Edges = "runtime",
  omitted = new Set<string>()
) {
  const paths = new Set(
    [...tree.keys()].filter(
      (f) =>
        !(omitted.has(f) || f.includes("/tests/") || f.endsWith(".test.ts"))
    )
  );
  const edges = new Map<string, string[]>();
  for (const file of paths) {
    const code = read(tree, file);
    let pathsForFile = cache.get(code);
    if (!pathsForFile) {
      const sf = source(file, code);
      pathsForFile = {
        all: collectLocalSpecifiersFromSourceFile(sf),
        runtime: [...runtimeImports(sf)].map((x) => x.spec),
      };
      cache.set(code, pathsForFile);
    }
    const links = pathsForFile[mode];
    edges.set(
      file,
      links.flatMap((link) => resolveTsImport(root, file, link, paths) ?? [])
    );
  }
  const loops: string[][] = [];
  for (const [file, targets] of edges) {
    for (const t of targets) {
      const seen = new Set<string>();
      function reaches(x: string): boolean {
        if (x === file) {
          return true;
        }
        if (seen.has(x)) {
          return false;
        }
        seen.add(x);
        return edges.get(x)?.some(reaches) ?? false;
      }
      if (reaches(t)) {
        loops.push([file, t]);
      }
    }
  }
  return loops;
}
export function projectExtractions(
  base: Corpus,
  permissions: readonly Extraction[],
  enabled: readonly boolean[]
) {
  const tree = new Map(base);
  let i = 0;
  const moved = permissions.map((p) => {
    const names = p.roots.filter(() => enabled[i++]).map((x) => x.name);
    return names.length ? extract(tree, p, names) : [];
  });
  ensure.equal(i, enabled.length);
  return { tree, moved };
}
function inputs(root: string) {
  const files = walkRepoFiles(root, prefix)
    .filter((f) => f.endsWith(".ts"))
    .sort();
  return new Map(files.map((f) => [f, readFileSync(join(root, f), "utf8")]));
}
function domain(where: string, input: readonly Extraction[]) {
  const root = resolve(where);
  const permissions = structuredClone(input);
  const base = inputs(root);
  const cache = new Map<string, Edges>();
  const before = cyclic(root, base, cache);
  const all = new Set(
    cyclic(root, base, cache, "all").map((e) => JSON.stringify(e))
  );
  ensure(
    before.length && permissions.length,
    "A cycle and explicit permissions are required"
  );
  const names = new Set<string>();
  for (const p of permissions) {
    ensure.deepEqual(Object.keys(p).sort(), ["from", "into", "roots", "share"]);
    ensure(
      Array.isArray(p.share) && p.share.every((s) => typeof s === "string")
    );
    for (const declaration of p.roots) {
      ensure.deepEqual(Object.keys(declaration).sort(), ["cost", "name"]);
    }

    for (const m of [p.from, p.into]) {
      ensure(/^logic\/[a-z][a-z0-9-]*$/.test(m) && !names.has(m));
      names.add(m);
    }
    ensure(
      p.roots.length > 0 && before.some(([a]) => a === `${prefix + p.from}.ts`)
    );
    ensure(!base.has(`${prefix + p.into}.ts`));
    closure(
      source(p.from, read(base, `${prefix + p.from}.ts`)),
      p.roots.map((x) => x.name)
    );
  }
  const actions = permissions.flatMap((p) =>
    p.roots.map(({ name, cost }) => ({
      id: `${p.from}/${name}`,
      cost,
      edit: ["fact", ["lift", p.from, name]] as const,
    }))
  );
  const fingerprint = (current: Corpus) =>
    hash([
      permissions,
      [...current],
      compilerVersion,
      ts.version,
      ...[
        ...walkRepoFiles(root, "packages/core").filter(
          (f) => f.endsWith(".json") || f.endsWith(".config.ts")
        ),
        "vitest.shared.ts",
        "bun.lock",
      ].map((f) => [f, readFileSync(join(root, f), "utf8")]),
    ]);
  const problem: MakeTrueProblem = {
    revision: fingerprint(base),
    actions,
    budget: 2048,
    preserve: [],
    observe: actions.map((a) => a.edit[1]),
    program: [
      "begin",
      ["relation", "lift", ["file", "name"]],
      ["relation", "ready", []],
      ["fact", ["ready"]],
    ],
    goal: ["ready"],
  };
  const baseline = diagnose(root, base);
  ensure.deepEqual(baseline.diagnostics, [], "Invalid TypeScript baseline");
  const checks: Requirement[] = [
    ...permissions.map(
      (owner): Requirement => ({
        name: owner.from,
        version: "1",
        inspect: (readBit) => {
          // Every other move rewrites edges incident to its own source or
          // destination only. A cycle avoiding those vertices survives them all.
          const omitted = new Set(
            permissions
              .filter((p) => p !== owner)
              .flatMap((p) => [p.from, p.into].map((m) => `${prefix + m}.ts`))
          );
          const { tree } = projectExtractions(
            base,
            permissions,
            actions.map((a, i) => a.edit[1][1] === owner.from && readBit(i))
          );
          const remaining = cyclic(root, tree, cache, "runtime", omitted);
          return {
            verdict: remaining.length ? "fail" : "pass",
            evidence: { remaining, omitted: [...omitted] },
          };
        },
      })
    ),
    {
      name: "acyclic-core",
      version: "1",
      inspect: (readBit) => {
        const enabled = actions.map((_, i) => readBit(i));
        const { tree, moved } = projectExtractions(base, permissions, enabled);
        const remaining = cyclic(root, tree, cache);
        return {
          verdict: remaining.length ? "fail" : "pass",
          evidence: { before, remaining, moved },
        };
      },
    },
    {
      name: "typescript",
      version: compilerVersion,
      inspect: (readBit) => {
        const { tree } = projectExtractions(
          base,
          permissions,
          actions.map((_, i) => readBit(i))
        );
        const preserved = validateProjection(base, tree);
        const runtime = cyclic(root, tree, cache);
        const typeInclusive = cyclic(root, tree, cache, "all");
        const addedCycles = typeInclusive.filter(
          (e) => !all.has(JSON.stringify(e))
        );
        const { diagnostics, api } = diagnose(root, tree);
        const sameExports = hash(api) === hash(baseline.api);
        return {
          verdict:
            runtime.length ||
            !sameExports ||
            diagnostics.length ||
            addedCycles.length
              ? "fail"
              : "pass",
          evidence: {
            diagnostics,
            sameExports,
            preserved,
            runtime,
            publicNames: api.length,
            addedCycles,
            typeInclusiveBefore: all.size,
            typeInclusiveAfter: typeInclusive.length,
            projection: hash([...tree]),
          },
        };
      },
    },
  ];
  function project(q: Realization) {
    ensure.deepEqual(permissions, input, "Stale permissions");
    ensure.equal(
      fingerprint(inputs(root)),
      problem.revision,
      "Stale Lion source"
    );
    ensure(q.witness && q.status === "optimal");
    const { tree, moved } = projectExtractions(
      base,
      permissions,
      q.witness.steps.at(-1)?.observed ?? q.witness.initial
    );
    validateProjection(base, tree);
    ensure.equal(
      q.refinement.checks.at(-1)?.evidence.projection,
      hash([...tree]),
      "Projection changed"
    );
    const changes = [...tree].flatMap(([name, text]) =>
      base.get(name) === text
        ? []
        : [{ name, text, prior: base.get(name) ?? null }]
    );
    return { changes, moved };
  }
  return { problem, checks, project };
}
export const planExtractions = async (
  root: string,
  input: readonly Extraction[]
) => {
  const { problem, checks, project } = domain(root, input);
  const proposal = await realizeChange(problem, checks);
  return {
    proposal,
    projection: proposal.status === "optimal" ? project(proposal) : null,
  };
};
export const checkExtractions = async (
  root: string,
  input: readonly Extraction[],
  q: Realization
) => {
  const { problem, checks, project } = domain(root, input);
  const copy = structuredClone(q);
  return (await verifyRealization(problem, checks, copy)) &&
    copy.status === "optimal"
    ? project(copy)
    : null;
};
export const approveExtractions = async (
  root: string,
  input: readonly Extraction[],
  q: Realization,
  approval: string
) => {
  const { problem, checks, project } = domain(root, input);
  const copy = structuredClone(q);
  await approveRealization(problem, checks, copy, approval);
  return project(copy);
};
