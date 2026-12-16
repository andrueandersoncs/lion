// GF.UNIT. Use the original adapters and programs unchanged. Each execution
// gets a new module graph and a copy of exactly one core package.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";

const root = resolve(import.meta.dirname, "../../..");
const reference = join(root, "packages/core");
const here = ".lion/research/unit/client.mjs";
const adapters = ".lion/observations";
const finite = ".lion/research/greenfield";
const tasks = ["engineering", "ontology", "bisim", "consensus"];

function validate(path) {
  invariant(
    isAbsolute(path) && basename(path) === "core",
    "expected an absolute core package path"
  );
  invariant(lstatSync(path).isDirectory(), "redirected core");
  const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  invariant.equal(manifest.name, "@lionlang/core");
  invariant.equal(manifest.exports["."], "./dist/index.mjs");
  for (const file of [
    "src/index.ts",
    "tsconfig.json",
    ...Object.values(manifest.exports),
  ]) {
    invariant(lstatSync(join(path, file)).isFile(), file);
  }
}

// Copy only plain files. A linked source, linked dist or fallback to the
// checkout's workspace resolution would invalidate the comparison.
function copy(from, to) {
  const stat = lstatSync(from);
  if (stat.isDirectory()) {
    for (const item of readdirSync(from)) {
      copy(join(from, item), join(to, item));
    }
    return;
  }
  invariant(stat.isFile(), from);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

function run(path) {
  validate(path);
  const dir = mkdtempSync(join(tmpdir(), "lion-unit-client-"));
  try {
    const core = join(dir, "packages/core");
    for (const f of ["package.json", "tsconfig.json", "src", "dist"]) {
      copy(join(path, f), join(core, f));
    }
    const modules = join(dir, "node_modules");
    mkdirSync(join(modules, "@lionlang"), { recursive: true });
    symlinkSync(core, join(modules, "@lionlang/core"), "dir");
    symlinkSync(
      join(root, "node_modules/effect"),
      join(modules, "effect"),
      "dir"
    );
    for (const f of [
      here,
      "packages/ui/src/bindings.ts",
      "packages/ui/src/types.ts",
      ...[
        "engineering-dev-graph",
        "governed-enterprise-ontology",
        "bisimulation-cofix",
        "consensus-liveness-refinement",
      ].map((s) => `packages/examples/${s}.json`),
      ...[
        "cases.mjs",
        "language.mjs",
        "programs",
        ...tasks.map((t) => `${t}-source.mjs`),
      ].map((s) => join(adapters, s)),
      ...[
        "ports.mjs",
        "grant.mjs",
        "museum.mjs",
        "certificates.mjs",
        "language.mjs",
        "library.json",
        "programs",
        "grant.input.json",
        "museum.input.json",
      ].map((s) => join(finite, s)),
    ]) {
      copy(join(root, f), join(dir, f));
    }
    const bytes = execFileSync(
      process.execPath,
      ["--no-install", here, "--worker"],
      {
        cwd: dir,
        env: { PATH: process.env.PATH },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    return deserialize(bytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function worker() {
  const core = join(root, "packages/core");
  const entry = join(core, "dist/index.mjs");
  for (const from of [adapters, finite]) {
    invariant.equal(
      realpathSync(Bun.resolveSync("@lionlang/core", join(root, from))),
      entry
    );
  }
  const source = Bun.resolveSync(
    "../../packages/core/src/index.ts",
    join(root, adapters)
  );
  invariant.equal(realpathSync(source), join(core, "src/index.ts"));
  const api = await import("@lionlang/core");
  invariant.equal(api.evalLionSync, (await import(entry)).evalLionSync);
  const direct = await import(source);
  invariant.notEqual(api.evalLionSync, direct.evalLionSync);
  invariant.notEqual(api.LogicDatabase, direct.LogicDatabase);

  const { scenarios, src } = await import("../../observations/cases.mjs");
  const { ports, sideBySide } = await import("../greenfield/ports.mjs");
  const { controls, grants, read } = await import("../greenfield/grant.mjs");
  const { museum, prepareMuseum } = await import("../greenfield/museum.mjs");
  const { grantClaim, verifyGrant } = await import(
    "../greenfield/certificates.mjs"
  );
  // The original suites check all variant families and the negative evidence
  // controls. Also retain full presets and the unprojected Lion certificates.
  const totals = {
    ports: await ports(),
    grant: await grants(),
    museum: await museum(),
  };
  invariant.deepEqual(Object.keys(scenarios), tasks);
  const presets = {};
  for (const name of tasks) {
    presets[name] = [];
    for (const [label, input] of scenarios[name]) {
      presets[name].push({ label, input, ...(await sideBySide(name, input)) });
    }
  }
  const reports = [];
  for (let depth = 1; depth <= 6; depth++) {
    for (const fault of [true, false]) {
      for (const observe of ["c", "pairs"]) {
        const request = { depth, fault, observe };
        const report = src.consensus.current(request);
        invariant.equal(report.valid, !(fault && observe === "c"));
        invariant.equal(report.refines, report.valid);
        invariant.equal(report.result.kind, "refinement");
        if (report.valid) {
          invariant.equal(
            report.result.edges.length,
            report.result.checkedTransitions
          );
        } else {
          invariant.equal(report.result.counterexample.action, "crash_skip");
        }
        reports.push({ request, report });
      }
    }
  }
  const compare = async (name, params, inputs) => {
    const systems = await controls(name, params);
    return inputs.map((input) => {
      const lion = systems.lion(input);
      invariant.deepEqual(lion, systems.candidate(input));
      invariant.deepEqual(lion, systems.observation(input));
      return { input, lion };
    });
  };
  const initial = await read("grant.input.json");
  const variant = (reports) => ({
    worlds: initial.worlds.map((w) => ({ ...w, reports })),
  });
  presets.grant = await compare(
    "grant",
    ["worlds"],
    [initial, variant(["A"]), variant(["A", "B"])]
  );
  for (const { input, lion } of presets.grant) {
    invariant.equal(
      verifyGrant(input, grantClaim, {
        basis: input,
        claim: grantClaim,
        leaves: lion.leaves,
      }),
      lion.must
    );
  }
  presets.museum = await compare(
    "museum",
    ["n", "pairs"],
    [prepareMuseum(await read("museum.input.json"))]
  );
  // Keep undefined fields on failed projections intact across processes.
  const capture = { totals, presets, reports };
  const bytes = serialize(capture);
  invariant.deepEqual(deserialize(bytes), capture);
  await Bun.write(Bun.stdout, bytes);
}

export function examples(path) {
  invariant(isAbsolute(path));
  invariant.notEqual(
    realpathSync(path),
    realpathSync(reference),
    "candidate is the checkout"
  );
  const fresh = run(path);
  const original = run(reference);
  invariant.deepEqual(fresh, original);
  const { totals, presets, reports } = fresh;
  const { graphs, splits, pairs, projections } = totals.ports;
  const split = presets.ontology[0].lion;
  const log = presets.consensus[0].candidate;
  return {
    examples: 6,
    presets:
      totals.ports.presets + presets.grant.length + presets.museum.length,
    cases: {
      engineering: {
        graphs,
        ...presets.engineering[0].lion,
        sufficient: presets.engineering[0].candidate.sufficient.verdict,
      },
      ontology: {
        splits,
        budget: split.before.budget,
        units: split.before.units,
        records: [split.before.detail.length, split.after.detail.length],
        naiveBudget: [split.before.naiveBudget, split.after.naiveBudget],
      },
      bisim: {
        pairs,
        related: presets.bisim.map((p) => p.lion.pairs.length),
        difference: presets.bisim[1].candidate.anyDepth,
      },
      consensus: {
        projections,
        validated: reports.filter((r) => r.report.valid).length,
        perEntry: log.perEntry,
        perPair: log.perPair,
        future: log.future,
      },
      grant: { ...totals.grant, initial: presets.grant[0].lion },
      museum: { ...totals.museum, initial: presets.museum[0].lion },
    },
    mismatches: 0,
    sha256: createHash("sha256").update(serialize(fresh)).digest("hex"),
    scope:
      "Two independent Bun processes run the unchanged ports, grants and museum checks. Full preset outputs and all 24 native refinement reports are compared directly. Other variants use the original observation projections and evidence checks. No general equivalence or liveness claim.",
  };
}

if (import.meta.main) {
  if (process.argv[2] === "--worker") {
    await worker();
  } else {
    console.log(JSON.stringify(examples(process.argv[2])));
  }
}
