/**
 * Continuous CI verification of Lion's own living architecture model under `.lion/`
 * (`.lion/model.json`, `.lion/evidence.json`, `.lion/conventions.md`), plus
 * property-based tests for monorepo workspace Reflexion and declarative
 * architecture-model -> GeometryScene / static-viewer projection.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import {
  extractGraphGeometryScene,
  layoutViewerGraph,
  verifyGeometryScene,
} from "@lionlang/ui/geometry-scene";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildDiffSharePayload,
  runAnchorCheckCli,
  runFmtCli,
} from "../arch-commands.ts";
import {
  decodeShareFragment,
  encodeShareFragment,
  extractStaticWorkspaceEdges,
  projectArchitectureModelToGraph,
} from "../arch-ops.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const MODEL_PATH = join(REPO_ROOT, ".lion/model.json");
const EVIDENCE_PATH = join(REPO_ROOT, ".lion/evidence.json");

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,7}$/))
);

const forbiddenPairArb = Arbitrary.schema(
  Schema.Literals([
    "@lionlang/core->@lionlang/cli",
    "@lionlang/core->@lionlang/ui",
    "@lionlang/core->@lionlang/metrics",
    "@lionlang/ui->@lionlang/cli",
    "@lionlang/ui->@lionlang/metrics",
    "@lionlang/typesafe-ai->@lionlang/repl",
    "@lionlang/cli->@lionlang/metrics",
  ])
);

const projectViewerInputs = (graph: Record<string, unknown>) => {
  const rawNodes = (graph.nodes ?? []) as readonly Record<string, unknown>[];
  const rawEdges = (graph.edges ?? []) as readonly Record<string, unknown>[];
  const rawGroups = (graph.groups ?? []) as readonly Record<string, unknown>[];

  const groupParents = new Map<string, string>();
  for (const g of rawGroups) {
    const gid = String(g.id ?? "");
    const gp = String(g.parent ?? "");
    if (gid && gp) {
      groupParents.set(gid, gp);
    }
  }
  const nodesForScene = rawNodes.map((n) => ({
    ch: String(n.ch ?? "same"),
    group: String(n.group ?? ""),
    id: String(n.id),
    kind: String(n.kind ?? "package"),
    label: String(n.label ?? n.id),
    metric: "",
    subtitle: String(n.subtitle ?? ""),
    tone: "",
  }));
  const edgesForScene = rawEdges.map((e) => ({
    broken: e.broken === true,
    ch: String(e.ch ?? "same"),
    from: String(e.from ?? e.src ?? ""),
    label: String(e.label ?? e.kind ?? ""),
    to: String(e.to ?? e.tgt ?? ""),
    tone: "",
  }));
  return {
    edgesForScene,
    groupParents,
    nodesForScene,
  };
};

describe("Lion living architecture model (.lion/) & monorepo Reflexion", () => {
  it.effect(
    "keeps .lion/model.json and .lion/evidence.json formatted, Reflexion-convergent, invariant-clean, and GeometryScene-clean",
    () =>
      Effect.gen(function* () {
        // 1. Canonical formatting idempotency
        const fmt = runFmtCli({
          check: true,
          files: [MODEL_PATH, EVIDENCE_PATH],
          separateEvidence: false,
        });
        expect(fmt.ok).toBe(true);
        expect(fmt.changed).toEqual([]);

        // 2. Verbatim code-snippet anchors + strict secret hygiene + workspace Reflexion
        const anchor = runAnchorCheckCli({
          evidencePath: EVIDENCE_PATH,
          modelPath: MODEL_PATH,
          reflexion: true,
          repoRoot: REPO_ROOT,
          strictSecrets: true,
        });
        expect(anchor.problems).toEqual([]);
        expect(anchor.ok).toBe(true);
        expect(anchor.checkedAnchors).toBeGreaterThanOrEqual(25);
        expect(anchor.reflexion.length).toBeGreaterThanOrEqual(16);
        expect(anchor.reflexion.every((r) => r.status === "convergent")).toBe(
          true
        );

        // 3. Executable Datalog invariants: 0 cycles, 0 layer violations
        const modelRaw = readFileSync(MODEL_PATH, "utf8");
        const modelExpr = yield* readJson(modelRaw);
        const db = new LogicDatabase();
        yield* run(modelExpr, stdlib, { database: db });
        const cycles = (yield* run(["query", ["in_cycle", "?n"]], stdlib, {
          database: db,
        })) as readonly unknown[];
        const violations = (yield* run(
          ["query", ["layer_violation", "?s", "?t", "?r"]],
          stdlib,
          { database: db }
        )) as readonly unknown[];
        expect(cycles).toEqual([]);
        expect(violations).toEqual([]);

        // 4. Declarative model projection + GeometryScene verification + share-link round-trip
        const parsedModel = JSON.parse(modelRaw) as unknown;
        const graph = projectArchitectureModelToGraph(
          parsedModel,
          "Lion Monorepo Architecture"
        );
        expect(
          (graph.nodes as readonly unknown[]).length
        ).toBeGreaterThanOrEqual(9);
        expect((graph.groups as readonly unknown[]).length).toBe(6);
        expect(
          (graph.edges as readonly unknown[]).length
        ).toBeGreaterThanOrEqual(16);

        const share = encodeShareFragment(
          graph,
          "https://lionlang.org/view.html",
          "0.25.0",
          "view"
        );
        expect(share.exceedsBudget).toBe(false);
        const decoded = decodeShareFragment(share.fragment);
        expect(decoded.ok).toBe(true);

        const { nodesForScene, edgesForScene, groupParents } =
          projectViewerInputs(graph);
        const laid = layoutViewerGraph(
          nodesForScene,
          edgesForScene,
          groupParents
        );
        const scene = extractGraphGeometryScene(nodesForScene, edgesForScene, {
          groupRegions: laid.regions,
          height: laid.height,
          positions: laid.pos,
          width: laid.width,
        });
        const verdict = verifyGeometryScene(scene);
        expect(verdict.violations).toEqual([]);
        expect(verdict.ok).toBe(true);
      })
  );

  it.effect.prop(
    "catches every forbidden cross-layer edge via Datalog layer_violation and marks it broken in counterfactual diff share links",
    { pair: forbiddenPairArb },
    ({ pair }) =>
      Effect.gen(function* () {
        const [src, tgt] = pair.split("->") as [string, string];
        const modelRaw = readFileSync(MODEL_PATH, "utf8");
        const modelExpr = yield* readJson(modelRaw);
        const beforeDb = new LogicDatabase();
        const afterDb = new LogicDatabase();
        yield* run(modelExpr, stdlib, { database: beforeDb });
        yield* run(modelExpr, stdlib, { database: afterDb });
        yield* run(
          ["fact", ["edge", src, tgt, "import", "planned", ""]],
          stdlib,
          { database: afterDb }
        );
        const queryViolations = [
          "query",
          ["layer_violation", "?s", "?t", "?r"],
        ];
        const beforeRowsRaw = (yield* run(queryViolations, stdlib, {
          database: beforeDb,
        })) as readonly {
          readonly r?: unknown;
          readonly s?: unknown;
          readonly t?: unknown;
        }[];
        const afterRowsRaw = (yield* run(queryViolations, stdlib, {
          database: afterDb,
        })) as readonly {
          readonly r?: unknown;
          readonly s?: unknown;
          readonly t?: unknown;
        }[];
        const toTriple = (row: {
          readonly r?: unknown;
          readonly s?: unknown;
          readonly t?: unknown;
        }): readonly [string, string, string] => [
          String(row.s ?? ""),
          String(row.t ?? ""),
          String(row.r ?? ""),
        ];
        const beforeRows = beforeRowsRaw.map(toTriple);
        const afterRows = afterRowsRaw.map(toTriple);
        const beforeSet = new Set(beforeRows.map((r) => JSON.stringify(r)));
        const afterSet = new Set(afterRows.map((r) => JSON.stringify(r)));
        const diff = {
          derived: {
            layer_violation: {
              added: afterRows
                .filter((r) => !beforeSet.has(JSON.stringify(r)))
                .map((tuple) => [...tuple]),
              removed: beforeRows
                .filter((r) => !afterSet.has(JSON.stringify(r)))
                .map((tuple) => [...tuple]),
            },
          },
          facts: {
            edge: {
              added: [[src, tgt, "import", "planned", ""]],
              removed: [],
            },
          },
        };
        const lvAdded =
          (
            diff.derived?.layer_violation as
              | { readonly added?: readonly unknown[] }
              | undefined
          )?.added ?? [];
        expect(lvAdded.length).toBeGreaterThanOrEqual(1);

        const payload = buildDiffSharePayload(
          diff as unknown as Record<string, unknown>,
          "main",
          "proposal",
          JSON.parse(modelRaw)
        );
        const edges = payload.edges as readonly Record<string, unknown>[];
        const addedEdge = edges.find(
          (e) => e.from === src && e.to === tgt && e.ch === "add"
        );
        expect(addedEdge).toBeDefined();
        expect(addedEdge?.broken).toBe(true);
        expect((payload.groups as readonly unknown[]).length).toBe(6);

        const encoded = encodeShareFragment(
          payload,
          "https://lionlang.org/view.html",
          "0.25.0",
          "change"
        );
        expect(encoded.exceedsBudget).toBe(false);
        expect(decodeShareFragment(encoded.fragment).ok).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "extractStaticWorkspaceEdges detects cross-package scoped and relative imports while ignoring intra-package and test-only imports",
    {
      pkgA: identArb,
      pkgB: identArb,
      pkgC: identArb,
    },
    ({ pkgA, pkgB, pkgC }) => {
      const a = `a${pkgA}`;
      const b = `b${pkgB}`;
      const c = `c${pkgC}`;
      const tmp = mkdtempSync(join(tmpdir(), "lion-ws-reflexion-"));
      try {
        for (const p of [a, b, c]) {
          mkdirSync(join(tmp, "packages", p, "src", "tests"), {
            recursive: true,
          });
          writeFileSync(
            join(tmp, "packages", p, "package.json"),
            JSON.stringify({ name: `@demo/${p}` }),
            "utf8"
          );
        }
        // Cross-package scoped import: a -> b
        writeFileSync(
          join(tmp, "packages", a, "src", "index.ts"),
          `import { x } from "@demo/${b}/sub";\nimport { local } from "./local.ts";\n`,
          "utf8"
        );
        // Cross-package relative import: b -> c
        writeFileSync(
          join(tmp, "packages", b, "src", "index.ts"),
          `import { y } from "../../${c}/src/index.ts";\n`,
          "utf8"
        );
        // Test-only import: c -> a (MUST be ignored!)
        writeFileSync(
          join(tmp, "packages", c, "src", "tests", "smoke.test.ts"),
          `import { z } from "@demo/${a}";\n`,
          "utf8"
        );
        const edges = extractStaticWorkspaceEdges(tmp);
        expect(edges).toEqual([
          { src: `@demo/${a}`, tgt: `@demo/${b}` },
          { src: `@demo/${b}`, tgt: `@demo/${c}` },
        ]);
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );
});
