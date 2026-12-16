// GF.STAGE. Reconcile overlapping historical identities with a freshly checked
// package. A matching name alone supplies no implementation or correctness proof.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { compare, isolated, reference, revision } from "./build.mjs";
import { closure } from "./closure.mjs";
import { exact } from "./exact.mjs";
import { forms } from "./forms/generate.mjs";
import { profile } from "./profile.mjs";
import { generate } from "./stage/generate.mjs";

const here = import.meta.dirname;
const file = join(here, "coverage.json");
const read = (path) => readFileSync(path, "utf8");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const audit = ".lion/kernel-audit";
const archive = JSON.parse(
  read(join(audit, "transcript.jsonl")).split("\n")[0]
);
const pin = "18117e9ef9b2ac03b4dd4a3a45c11f24a974f3aa52d193428b7bd1de532399d5";
function historical(name) {
  const path = join(audit, name);
  const data = read(path);
  invariant.equal(hash(data), archive.generated[path]);
  return JSON.parse(data);
}
const inventory = historical("rows.json");
const old = historical("coverage.json");
const { publicJS, regs, rev } = historical("inventory.json");
const families = Object.groupBy(historical("host-files.json"), (r) => r.family);
const identity = ({ area, name, source }) => [area, name, source];
const tally = (values) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(values, (x) => x)).map(([k, v]) => [
      k,
      v.length,
    ])
  );
invariant.equal(archive.generated[join(audit, "rows.json")], pin);
invariant.equal(archive.rev, rev);
invariant.equal(old.rev, rev);
invariant.equal(
  new Set(inventory.map((r) => JSON.stringify(identity(r)))).size,
  1668
);
invariant.deepEqual(tally(inventory.map((r) => r.area)), old.areas);

// The caller runs paired + checkLean. Check its receipt against independently
// pinned successful values, including the published subset and theorem log.
// A serialized receipt alone cannot authenticate a past execution.
function checkedPackage(proof, scope) {
  const pins = JSON.parse(read(".lion/proofs/parity/builds.json"));
  invariant.equal(pins.revision, revision);
  const { forms: count, wrongTargetRejected, ...core } = proof;
  if (count !== undefined || wrongTargetRejected !== undefined) {
    invariant.equal(count, 31);
    invariant.equal(wrongTargetRejected, true);
  }
  const published = {
    files: 57,
    bytes: 6_573_312,
    sha256: "7b072468fd50d36dba2165c210f57c125f707126de63e312c86700e143f15ee3",
  };
  const { axioms } = core.checked;
  invariant.equal(
    hash(JSON.stringify(axioms)),
    "612db1e33cfeb9398b6506a6eb21b1c1cbd2e5f2e070c6f0e7c19c01b6d551b1"
  );
  const expected = {
    revision,
    input: pins.input,
    all: pins.present,
    published,
    checked: { files: pins.present.files, axioms, corruptRejected: true },
    scope,
  };
  invariant.deepEqual(core, expected);
  return expected;
}

const tree = (rev) =>
  execFileSync("git", ["rev-parse", `${rev}:packages/core`], {
    encoding: "utf8",
    env: { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" },
  }).trim();
function provenance(proof, graph) {
  const before = isolated(reference);
  const current = new Map(
    [...before.keys()].map((path) => [
      path,
      readFileSync(join("packages/core", path)),
    ])
  );
  invariant.deepEqual(compare(before, current), proof.input);
  const { rows } = profile();
  const emitted = generate(rows);
  invariant.deepEqual(Object.keys(emitted).sort(), [
    "src/evaluation/base-forms/array.ts",
    "src/evaluation/special-forms/logic.ts",
    "src/schemas/evaluation.ts",
  ]);
  for (const [path, code] of Object.entries(emitted)) {
    invariant(Object.hasOwn(graph, path));
    invariant(before.get(path).equals(Buffer.from(code)), path);
  }
  const ops = new Set(rows.map((r) => r.op));
  invariant.equal(ops.size, 5);
  invariant.deepEqual(
    forms.map((f) => f.name).sort(),
    inventory
      .filter((r) => r.area === "Forms")
      .map((r) => r.name)
      .sort()
  );
  invariant(ops.isSubsetOf(new Set(forms.map((f) => f.name))));
  return ops;
}

// Bind the grouped JS rows to *all* their subpaths, independently checking
// each core occurrence against the source graph as well as the built census.
function exportsCheck(bindings) {
  const pairs = inventory
    .filter((r) => r.area === "JS exports")
    .flatMap(({ name, detail }) => {
      const [pkg, key] = name.split(" / ");
      return detail.split("\n").map((path) => {
        invariant.equal(path.split("/")[0], pkg);
        return `${path} / ${key}`;
      });
    });
  const expand = ({ path, names }) => names.map((key) => `${path} / ${key}`);
  invariant.deepEqual(pairs.sort(), publicJS.flatMap(expand).sort());
  invariant.deepEqual(
    pairs.filter((p) => /^core[ /]/.test(p)),
    Object.entries(bindings)
      .flatMap(([path, names]) => expand({ path, names }))
      .sort()
  );
}

const coreAreas = new Set([
  "Library",
  "Symbols",
  "Options",
  "Proof modes",
  "Certificate keys",
  "Lints",
  "DSL",
]);
function classify(
  { area, name, source, kind, detail },
  { graph, bindings },
  ops,
  changed
) {
  if (area === "Forms") {
    return ["core", ops.has(name) ? "guards" : "registration"];
  }
  if (coreAreas.has(area)) {
    const paths = source
      .split(" • ")
      .filter((p) => p.startsWith("packages/core/"));
    invariant(paths.length);
    for (const path of paths) {
      invariant(
        Object.hasOwn(graph, path.slice("packages/core/".length)),
        path
      );
    }
    if (kind === "Refused") {
      invariant.equal(name, "finite-exhaustion");
      invariant.match(
        read("packages/core/src/logic/proof.ts"),
        /"finite-exhaustion": \(\) => false/
      );
      return ["core", "refusal"];
    }
    if (area === "Library" && regs.unsafe.includes(name)) {
      return ["core", "unsafe"];
    }
    return ["core", area === "DSL" ? "builder" : "retained"];
  }
  if (area === "JS exports") {
    if (name.startsWith("core / ")) {
      return ["core", "binding"];
    }
    return [
      "context",
      changed.some((p) => p.startsWith(`packages/${name.split(" / ")[0]}/`))
        ? "editedPackage"
        : "external",
    ];
  }
  if (area === "API spec") {
    const [manifest, sub] = source.split(" • ");
    if (manifest.endsWith("/cli.json")) {
      return ["context", "external"];
    }
    invariant(bindings[`core${sub.slice(1)}`]?.includes(name), name);
    return ["core", "binding"];
  }
  if (area === "Lion specs") {
    const spec = JSON.parse(read(source));
    invariant.equal(spec.module, name);
    invariant.equal(detail.split("\n")[0], `Target ${spec.target}`);
    if (spec.target.startsWith("packages/core/")) {
      invariant(
        Object.hasOwn(graph, spec.target.slice("packages/core/".length)),
        spec.target
      );
      return ["output", "retained"];
    }
  }
  if (area === "Systems") {
    const paths = families[name.slice(0, 2)].map((f) => f.file);
    invariant.deepEqual(paths.sort(), detail.split("\n").sort());
    if (paths.some((p) => changed.includes(p))) {
      return ["context", "editedFamily"];
    }
  }
  if (area === "Atlas") {
    return ["claim", "unresolved"];
  }
  return ["context", "external"];
}

function prototypeChanges() {
  const prototype = JSON.parse(read(join(here, "../greenfield/coverage.json")));
  invariant.equal(prototype.sha256, pin);
  invariant.deepEqual(
    prototype.rows.map((r) => r.slice(0, 3)),
    inventory.map(identity)
  );
  const changes = prototype.rows
    .filter((r) => r[3] === "changed")
    .map((r) => [r[0], r[1], r[5]]);
  invariant.equal(changes.length, 5);
  return changes;
}

function controls(matrix, proof, scope) {
  const { rows } = matrix;
  const verify = (data) => {
    invariant.equal(data.rows.length, inventory.length);
    for (const [i, row] of data.rows.entries()) {
      invariant.deepEqual(row, rows[i]);
    }
    invariant.deepEqual(data, matrix);
  };
  const duplicated = rows.filter(
    ([a, n]) => a === "API spec" && n === "max-ms"
  );
  invariant.equal(duplicated.length, 2);
  const mutate = (label, value) => {
    const i = rows.findIndex((r) => r[4] === label);
    invariant(i >= 0);
    return rows.with(i, rows[i].with(4, value));
  };
  const faults = [
    rows.slice(1),
    rows.with(rows.indexOf(duplicated[0]), duplicated[1]),
    rows.with(0, rows[0].with(2, "wrong source")),
    mutate("registration", "guards"),
    mutate("refusal", "retained"),
    mutate("external", "binding"),
  ];
  for (const bad of faults) {
    invariant.throws(
      () => verify({ ...matrix, rows: bad }),
      invariant.AssertionError
    );
  }
  const stale = [
    { revision: archive.rev },
    { input: { ...proof.input, bytes: proof.input.bytes - 1 } },
    { all: { ...proof.all, sha256: proof.input.sha256 } },
    { published: { ...proof.published, files: 56 } },
    { scope: { ...scope, digest: "stale" } },
    { checked: { ...proof.checked, corruptRejected: false } },
    { checked: { ...proof.checked, axioms: proof.checked.axioms.slice(1) } },
  ];
  for (const fault of stale) {
    invariant.throws(
      () => checkedPackage({ ...proof, ...fault }, scope),
      invariant.AssertionError
    );
  }
  verify(JSON.parse(read(file)));
  return { matrix: faults.length, package: stale.length };
}

export function coverage(packageProof, write = false) {
  const {
    scope,
    inventory: census,
    host,
    rejected,
  } = JSON.parse(
    execFileSync(process.execPath, [join(here, "closure.mjs")], {
      encoding: "utf8",
    })
  );
  invariant.equal(census.rows, inventory.length);
  invariant.equal(rejected, 8);
  const proof = checkedPackage(packageProof, scope);
  const coreTree = tree(revision);
  invariant.equal(tree(archive.rev), coreTree);
  const detail = closure(resolve("packages/core"), true);
  exportsCheck(detail.bindings);
  const ops = provenance(proof, detail.graph);
  const rows = inventory.map((r) => [
    ...identity(r),
    ...classify(r, detail, ops, host.changed),
  ]);
  const summary = {
    identities: rows.length,
    scope: tally(rows.map((r) => r[3])),
    part: tally(rows.map((r) => r[4])),
    newWholeDerivations: 0,
    intrinsicProofsCredited: 0,
  };
  const header = {
    historical: { revision: archive.rev, rows: pin, coreTree },
    proof,
    census,
    host,
    summary,
    fields: ["area", "name", "source", "scope", "part"],
    basis:
      "checkedPackage in ../../proofs/parity/Compare.lean preserves observations of the same package at the same logical path under the same interpretation, dependencies, client, host inputs and schedule. Equal failures and missing evidence remain failures and gaps.",
    scope: {
      core: "Exact inherited behavior of the current package, including wrappers and rejecting routes. No independent proof of the historical recipe or of correctness.",
      output:
        "Exact inherited core target code only. Source extraction and theorem validity receive no credit.",
      context:
        "Core substitution preserves any fixed client. This does not verify a host, historical workflow, test outcome, provider or evidence claim.",
      claim:
        "Atlas sections bundle claims. No section-level implementation or correctness credit.",
    },
    part: {
      retained: "Inherited code.",
      binding:
        "Exact exported binding, including its core implementation. The name adds no correctness evidence.",
      builder:
        "Inherited DSL constructor. Building a form does not establish its semantics.",
      unsafe:
        "Inherited callable excluded from safeStdlib. Effects require a fixed host.",
      refusal:
        "Explicit refusal is preserved. This proof kind remains unsupported.",
      registration:
        "Generated form registration with inherited implementation.",
      guards:
        "Generated registration plus staged operand decisions only. Evaluation frames, effects and evidence construction remain inherited.",
      external: "Outside the package. Historical evidence is not renewed.",
      editedFamily:
        "At least one file listed by this host family changed since the audit.",
      editedPackage:
        "Host files in the exporting package changed. Effect on this binding unknown.",
      unresolved: "Inventory association only.",
    },
    historicalGaps: {
      unresolvedAtlasPaths: old.unresolvedAtlasPaths,
      registryDifferences: Object.fromEntries(
        Object.entries(old.compare).filter(
          ([, d]) => d.onlyInAtlas.length || d.onlyInRegistry.length
        )
      ),
    },
    previousPrototype: {
      scope:
        "Changed observations in GF.COVER only, indexed by area, name and experiment. No prototype evidence is promoted to stage verification.",
      changes: prototypeChanges(),
    },
  };
  const matrix = { ...header, rows };
  const bytes = `${JSON.stringify(header, null, 2).slice(0, -2)},\n  "rows": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]\n}\n`;
  if (write) {
    writeFileSync(file, bytes);
  }
  const rejectedControls = controls(matrix, proof, scope);
  invariant(read(file) === bytes, "noncanonical coverage");
  return { ...summary, rejected: rejectedControls, sha256: hash(bytes) };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(coverage(exact(), process.argv.includes("--write")))
  );
}
