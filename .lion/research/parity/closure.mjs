// GF.EXACT. Independently bound the static module graph. Whole-file equality
// in build.mjs also covers behavior outside these edges, including host calls.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import ts from "typescript";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";

const read = (f) => readFileSync(f, "utf8");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const audit = (name) => read(join(import.meta.dir, "../../kernel-audit", name));
const pins = JSON.parse(audit("transcript.jsonl").split("\n")[0]).generated;
function historical(name) {
  const text = audit(name);
  invariant.equal(sha(text), pins[`.lion/kernel-audit/${name}`]);
  return JSON.parse(text);
}
const { publicJS, regs } = historical("inventory.json");
const core = publicJS.filter((p) => p.path.split("/")[0] === "core");
const entry = (p) =>
  p.dest.replace("packages/core/dist/", "src/").replace(/\.mjs$/, ".ts");
const parse = (file, code) => {
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  invariant.equal(ast.parseDiagnostics.length, 0, file);
  return ast;
};
const scanner = new Bun.Transpiler({ loader: "ts" });

// No indirect module loader is part of this build profile. Reject dynamic
// syntax even where the scanner cannot produce a static path.
function staticOnly(node) {
  if (
    ts.isImportEqualsDeclaration(node) ||
    ts.isMetaProperty(node) ||
    node.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node) &&
      /^(require|Function|eval|Bun|process)$/.test(node.text) &&
      (node.parent.name !== node ||
        ts.isPropertyAccessExpression(node.parent))) ||
    (ts.isElementAccessExpression(node) &&
      /^(globalThis|module)$/.test(node.expression.getText()))
  ) {
    throw new Error(`unsupported loader in ${node.getSourceFile().fileName}`);
  }
  ts.forEachChild(node, staticOnly);
}

function local(from, spec, root) {
  const base = spec.startsWith("@/")
    ? join("src", spec.slice(2))
    : join(dirname(from), spec);
  invariant(base.startsWith("src/"), `outside src: ${spec}`);
  const candidates = [base, `${base}.ts`, `${base}/index.ts`].filter(
    (p) => /\.(ts|json)$/.test(p) && existsSync(join(root, p))
  );
  invariant.equal(candidates.length, 1, `missing or ambiguous module: ${base}`);
  return candidates[0];
}

export function closure(root, detail = false) {
  invariant(isAbsolute(root));
  const directory = realpathSync(root);
  const load = (f) => {
    const abs = join(directory, f);
    invariant.equal(realpathSync(abs), abs, `redirected module: ${f}`);
    return read(abs);
  };
  const pkg = JSON.parse(load("package.json"));
  invariant.equal(pkg.name, "@lionlang/core");
  invariant.deepEqual(Object.keys(pkg.dependencies), ["effect"]);
  invariant.deepEqual(
    pkg.exports,
    {
      "./package.json": "./package.json",
      ...Object.fromEntries(
        core.map((p) => [
          `.${p.path.slice(4)}`,
          p.dest.replace("packages/core/", "./"),
        ])
      ),
    },
    "package roots"
  );
  const build = load("tsdown.config.ts");
  const config = parse("tsdown.config.ts", build).statements.at(-1).expression
    .arguments[0];
  const entries = config.properties
    .find((p) => p.name.text === "entry")
    .initializer.elements.map((e) => e.text);
  invariant.deepEqual(
    [...entries].sort(),
    core.map(entry).sort(),
    "build roots"
  );
  // Lock loader options too. In particular @/* resolves only through ./src/*.
  invariant.equal(
    sha(build),
    "259bee22a289ed3cb2a8cb36d6e704cc2ec4e991f41718e0331cc98c339670be"
  );
  invariant.equal(
    sha(load("tsconfig.json")),
    "d2174e1fc2e480157b69e14d9953138c1567c52805cf3bc9e4a0b5566f675131"
  );

  const files = new Set(entries),
    graph = {},
    externals = { effect: [] },
    names = {},
    stars = {},
    links = {};
  let data = 0;
  for (const f of files) {
    const code = load(f);
    if (f.endsWith(".json")) {
      JSON.parse(code);
      data++;
      continue;
    }
    const ast = parse(f, code);
    staticOnly(ast);
    names[f] = scanner.scan(code).exports;
    links[f] = [];
    stars[f] = [];
    const deps = new Set();
    for (const d of ast.statements) {
      if (
        !(ts.isImportDeclaration(d) || ts.isExportDeclaration(d)) ||
        d.isTypeOnly ||
        d.importClause?.isTypeOnly ||
        !d.moduleSpecifier
      ) {
        continue;
      }
      const spec = d.moduleSpecifier.text;
      links[f].push(d.getText());
      if (spec === "effect") {
        externals.effect.push(f);
        continue;
      }
      invariant(
        spec.startsWith(".") || spec.startsWith("@/"),
        `unknown external: ${spec}`
      );
      const target = local(f, spec, directory);
      files.add(target);
      deps.add(target);
      if (ts.isExportDeclaration(d) && !d.exportClause) {
        stars[f].push(target);
      }
    }
    graph[f] = [...deps].sort();
  }
  const collect = (f) => [...names[f], ...stars[f].flatMap(collect)].sort();
  const bindings = {};
  for (const p of core) {
    const actual = collect(entry(p));
    invariant.deepEqual(
      actual,
      [...p.names].sort(),
      `runtime bindings: ${p.path}`
    );
    bindings[p.path] = actual;
  }
  const complete = { entries, bindings, graph, externals, links, names };
  const summary = {
    roots: entries.length,
    exports: Object.values(bindings).flat().length,
    typescript: files.size - data,
    data,
    edges: Object.values(graph).flat().length,
    external: { effect: externals.effect.length },
    digest: sha(JSON.stringify(complete)),
  };
  // Pin the graph of 377bac0c4. Include internal bindings and link spellings
  // to catch a missing implementation behind an unchanged public alias.
  invariant.equal(
    summary.digest,
    "c8584ff2ff35f2e36b878525330cfd9e4957a771124ad936d57df7ae29a8a17b",
    "module graph"
  );
  return detail ? complete : summary;
}

// Compare current registrations, built subpaths and tracked files. The original
// rows' source and prose are pinned, not inferred from a matching name.
async function census(files) {
  const rows = historical("rows.json");
  const expected = Object.groupBy(rows, (r) => r.area);
  let count = 0;
  const check = (area, items, render = (r) => r.name) => {
    invariant.deepEqual(
      [...items].sort(),
      expected[area].map(render).sort(),
      area
    );
    count += expected[area].length;
    delete expected[area];
  };
  const { l, stdlib, safeStdlib } = await import("@lionlang/core");
  const { collectLiveCapabilityInventory } = await import(
    "../../../packages/site-runtime/src/capability-atlas-sync.ts"
  );
  const { FORM_OPTIONS } = await import(
    "../../../packages/core/src/logic/query-options.ts"
  );
  const { EXPRESSIONS, POSITIONS } = await import(
    "../../../packages/metrics/src/grid-cases.ts"
  );
  const { LOCAL_GATES } = await import(
    "../../../packages/metrics/src/local-gates.ts"
  );
  const { makeUiBindings } = await import("@lionlang/ui/bindings");
  const { makeTypeSafeBindings } = await import("@lionlang/typesafe-ai");
  const { lintProgram } = await import(
    "../../../packages/core/src/analysis/lint.ts"
  );
  const cli = await import("../../../packages/cli/src/mcp-protocol.ts");
  const server = await import("../../../packages/server/src/mcp-protocol.ts");
  const names = (xs) => xs.map((x) => x.name);
  const live = collectLiveCapabilityInventory(process.cwd());
  const json = (f) => JSON.parse(read(f));
  const paths = (re) => files.filter((f) => re.test(f));
  const keys = (module, name) => {
    const f = `packages/core/src/${module}.ts`;
    const d = parse(f, read(f))
      .statements.flatMap((s) => s.declarationList?.declarations ?? [])
      .find((n) => n.name.text === name);
    return d.initializer.properties.flatMap((p) => {
      if (!ts.isSpreadAssignment(p)) {
        return [p.name.text];
      }
      invariant.equal(name, "KINDED_PROOF_VERIFIERS");
      invariant.equal(p.expression.text, "THEORY_CERT_VERIFIERS");
      return keys("logic/smt", p.expression.text);
    });
  };
  check("Forms", live.specialForms);
  const excluded = Object.keys(stdlib).filter(
    (n) => !Object.hasOwn(safeStdlib, n)
  );
  invariant.deepEqual(excluded.sort(), [...regs.unsafe].sort());
  check(
    "Library",
    Object.keys(stdlib).filter((x) => typeof stdlib[x] === "function")
  );
  check(
    "Symbols",
    Object.keys(stdlib).filter((x) => typeof stdlib[x] !== "function")
  );
  check(
    "Options",
    Object.entries(FORM_OPTIONS).flatMap(([n, r]) =>
      r.names.map((k) => `${n}.${k}`)
    )
  );
  check("Proof modes", keys("modules/proof", "PROVE_MODE_HANDLERS"));
  check("Certificate keys", keys("logic/proof", "KINDED_PROOF_VERIFIERS"));
  check(
    "Lints",
    Object.values(lintProgram(null).at(-1)).map((x) => x[2][0])
  );
  check("DSL", Object.keys(l));
  check("UI bindings", Object.keys(makeUiBindings()));
  check(
    "TypeSafe",
    Object.keys(makeTypeSafeBindings({ apiKey: "local-only" }))
  );
  check("Commands", live.cliCommands);
  check("UI skills", live.uiSkills);
  check("Policy", live.policyInvariants);
  check("Examples", names(live.showcaseExamples));
  check("Grid expressions", names(EXPRESSIONS));
  check("Grid positions", names(POSITIONS));
  check(
    "Local gates",
    LOCAL_GATES.map((g) => `bun ${g.join(" ")}`)
  );
  invariant.deepEqual(
    names(cli.TOOL_DEFINITIONS),
    names(server.TOOL_DEFINITIONS)
  );
  check("MCP", names(cli.TOOL_DEFINITIONS));
  check(
    "Lion specs",
    paths(/^specs\/.*\.lion\.json$/).map((f) => json(f).module)
  );
  check(
    "Workloads",
    paths(/^packages\/metrics\/(corpus|suites\/[^/]+)\/tasks\/.*\.json$/).map(
      (f) => json(f).id
    )
  );
  check(
    "API spec",
    paths(/^api_spec\/v1\/modules\//).flatMap((f) =>
      json(f).symbols.map((s) => `${s.name} ${f} • ${s.subpath}`)
    ),
    (r) => `${r.name} ${r.source}`
  );
  const atlas = json("packages/examples/capability-atlas.json")
    .filter((x) => x[0] === "fact")
    .flatMap((x) => x.slice(1));
  check(
    "Atlas",
    atlas
      .filter((x) => x[0] === "cap_family")
      .flatMap((x) => x[13][1].map((s) => `${x[1]}/${s.title}`)),
    (r) => `${r.source}/${r.name}`
  );
  check(
    "Systems",
    new Set(
      historical("host-files.json")
        .filter((x) => files.includes(x.file))
        .map((x) => x.family)
    ),
    (r) => r.name.slice(0, 2)
  );
  const current = [],
    grouped = new Set();
  for (const manifest of paths(/^packages\/[^/]+\/package\.json$/)) {
    for (const [sub, target] of Object.entries(json(manifest).exports ?? {})) {
      if (!target.endsWith(".mjs")) {
        continue;
      }
      const pkg = manifest.split("/")[1];
      for (const name of Object.keys(
        await import(resolve(dirname(manifest), target))
      )) {
        current.push(`${pkg + sub.slice(1)} / ${name}`);
        grouped.add(`${pkg} / ${name}`);
      }
    }
  }
  invariant.deepEqual(
    current.sort(),
    publicJS.flatMap((m) => m.names.map((n) => `${m.path} / ${n}`)).sort()
  );
  check("JS exports", grouped);
  invariant.deepEqual(Object.keys(expected), []);
  invariant.equal(count, 1668);
  return {
    rows: count,
    exclusions: excluded.length,
    subpaths: publicJS.length,
    occurrences: current.length,
    packageNames: grouped.size,
  };
}

// Reproduce just the host-index inclusion boundary. No family labels are
// assigned to new files and no previously attained coverage is carried forward.
function hosts(files) {
  const prior = new Map(
    historical("host-files.json").map((x) => [x.file, x.sha256])
  );
  const now = files.filter((f) => {
    if (/^clients\/python\/lion_client\/.*\.py$/.test(f)) {
      return true;
    }
    const m =
      /^packages\/(cli|server|contracts|arch|typesafe-ai|ui|repl|site-runtime|metrics|factory|examples)\/(.*)$/.exec(
        f
      );
    if (!m || /(?:^|\/)tests?\/|\.test\.|\.d\.ts$/.test(f)) {
      return false;
    }
    return (
      /^src\/.*\.(ts|json|mjs|css)$/.test(m[2]) ||
      (/^[^/]+\.(ts|mjs)$/.test(m[2]) && !m[2].endsWith(".config.ts")) ||
      (m[1] === "examples" &&
        /^(?!package\.|tsconfig\.)[^/]+\.json$/.test(m[2]))
    );
  });
  return {
    prior: prior.size,
    current: now.length,
    added: now.filter((f) => !prior.has(f)),
    removed: [...prior.keys()].filter((f) => !now.includes(f)),
    changed: now.filter(
      (f) => prior.has(f) && sha(readFileSync(f)) !== prior.get(f)
    ),
  };
}

function controls() {
  const tmp = mkdtempSync(join(tmpdir(), "lion-closure-"));
  try {
    for (const f of [
      "src",
      "package.json",
      "tsconfig.json",
      "tsdown.config.ts",
    ]) {
      cpSync(join("packages/core", f), join(tmp, f), { recursive: true });
    }
    const original = closure(tmp);
    const faults = [
      [
        "package.json",
        "./dist/index.mjs",
        "./dist/effect.mjs",
        /package roots/,
      ],
      ["tsdown.config.ts", "src/effect.ts", "src/dsl.ts", /build roots/],
      [
        "src/index.ts",
        "export const query =",
        "const query =",
        /runtime bindings/,
      ],
      [
        "src/index.ts",
        "{ verifyProof }",
        "{ verifyProofAt as verifyProof }",
        /module graph/,
      ],
      [
        "src/logic/proof.ts",
        "export const verifyProof =",
        "const verifyProof =",
        /module graph/,
      ],
      [
        "src/index.ts",
        "",
        "const lazy = f => import(f);\n",
        /unsupported loader/,
      ],
      ["src/index.ts", "", "import 'unregistered';\n", /unknown external/],
      [
        "src/modules/planning/make-true.json",
        null,
        null,
        /missing or ambiguous/,
      ],
    ];
    for (const [file, find, replacement, reason] of faults) {
      const f = join(tmp, file),
        before = read(f);
      if (find === null) {
        rmSync(f);
      } else {
        writeFileSync(f, before.replace(find, replacement));
      }
      invariant.throws(() => closure(tmp), reason);
      writeFileSync(f, before);
    }
    invariant.deepEqual(closure(tmp), original);
    return faults.length;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const files = execFileSync("git", ["ls-files", "-z"], {
    encoding: "utf8",
    env: cleanGitEnv(),
  })
    .split("\0")
    .filter(Boolean);
  const scope = closure(resolve("packages/core"));
  console.log(
    JSON.stringify({
      scope,
      inventory: await census(files),
      host: hosts(files),
      rejected: controls(),
    })
  );
}
