/**
 * Verification of Lion's living architecture model under `.lion/`
 * (`.lion/model.json`, `.lion/evidence.json`), `@lionlang/core` Datalog
 * invariant & counterfactual checks, canonical 5-in-1 end-to-end
 * `verifyLionArchitecture` convergence, and monorepo workspace Reflexion.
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
import {
  BEL_F,
  BEL_T,
  type DatalogEngine,
  type JsonExpr,
  objGet,
  vStr,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  evaluateArchModelInvariants,
  extractStaticWorkspaceEdges,
  formatCanonicalLionJson,
  loadArchModelIntoKernel,
  renderMarkdownPrDiffReport,
  verifyLionArchitecture,
} from "../index.ts";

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

const SECURITY_PROBLEM_KINDS = new Set([
  "credential_secret",
  "symlink_rejected",
  "case_mismatch",
  "self_reference",
  "path_invalid",
]);

describe("Lion living architecture model (.lion/) & monorepo Reflexion", () => {
  it("verifies .lion/model.json and .lion/evidence.json invariants, @lionlang/arch isolation, and live workspace Datalog rules in @lionlang/core", () => {
    const parsedModel = JSON.parse(readFileSync(MODEL_PATH, "utf8")) as unknown;
    const parsedEvidence = JSON.parse(
      readFileSync(EVIDENCE_PATH, "utf8")
    ) as unknown;

    // 1. Canonical formatting round-trip & idempotence on both files
    for (const doc of [parsedModel, parsedEvidence]) {
      const formatted = formatCanonicalLionJson(doc as JsonExpr);
      expect(JSON.parse(formatted)).toEqual(doc);
      expect(formatCanonicalLionJson(JSON.parse(formatted) as JsonExpr)).toBe(
        formatted
      );
    }

    // 2. End-to-end verifyLionArchitecture checks anchors & workspace Reflexion with zero security/path hygiene problems
    const summary = verifyLionArchitecture(REPO_ROOT);
    expect(summary.checkedAnchors).toBeGreaterThanOrEqual(25);
    expect(summary.reflexion.length).toBeGreaterThanOrEqual(16);
    expect(
      summary.problems.filter((p) => SECURITY_PROBLEM_KINDS.has(p.kind))
    ).toEqual([]);

    // 3. @lionlang/arch itself depends ONLY on @lionlang/core (zero @lionlang/ui or @lionlang/contracts edges)
    const liveWorkspaceEdges = extractStaticWorkspaceEdges(REPO_ROOT);
    expect(liveWorkspaceEdges.length).toBeGreaterThanOrEqual(16);
    const archEdges = liveWorkspaceEdges.filter(
      (e) => e.src === "@lionlang/arch"
    );
    expect(archEdges).toEqual([
      { src: "@lionlang/arch", tgt: "@lionlang/core" },
    ]);

    // 4. Executable 5-in-1 Datalog invariants on modeled AND live workspace edges: 0 cycles, 0 layer violations
    const modeledInvariants = evaluateArchModelInvariants(parsedModel);
    expect(modeledInvariants.cycles).toEqual([]);
    expect(modeledInvariants.layerViolations).toEqual([]);
    expect(modeledInvariants.ok).toBe(true);

    const liveInvariants = evaluateArchModelInvariants(
      parsedModel,
      liveWorkspaceEdges
    );
    expect(liveInvariants.cycles).toEqual([]);
    expect(liveInvariants.layerViolations).toEqual([]);
    expect(liveInvariants.ok).toBe(true);
  });

  it.prop(
    "catches every forbidden cross-layer edge via 5-in-1 assuming & DatalogEngine layer_violation with derived why provenance",
    { pair: forbiddenPairArb },
    ({ pair }) => {
      const [src, tgt] = pair.split("->") as [string, string];
      const parsedModel = JSON.parse(
        readFileSync(MODEL_PATH, "utf8")
      ) as unknown;
      const kernel = loadArchModelIntoKernel(parsedModel);

      // Speculative `assuming` derives the violation without mutating the base kernel
      const specRes = kernel.eval([
        "assuming",
        [
          [
            "edge",
            ["quote", src],
            ["quote", tgt],
            ["quote", "import"],
            ["quote", "planned"],
            ["quote", ""],
          ],
        ],
        ["query", ["layer_violation", "?s", "?t", "?r"]],
      ]);
      expect(specRes.tag).toBe("ok");
      const addedViolations: [string, string, string][] = [];
      if (specRes.tag === "ok" && specRes.value.tag === "arr") {
        for (const item of specRes.value.items) {
          if (item.tag === "obj") {
            const s = objGet(item, "?s");
            const t = objGet(item, "?t");
            const r = objGet(item, "?r");
            if (s?.tag === "str" && t?.tag === "str" && r?.tag === "str") {
              addedViolations.push([s.value, t.value, r.value]);
            }
          }
        }
      }
      expect(addedViolations.some(([s, t]) => s === src && t === tgt)).toBe(
        true
      );

      // Base kernel remains untouched outside `assuming`
      const baseAfter = kernel.eval([
        "query",
        ["layer_violation", "?s", "?t", "?r"],
      ]);
      expect(baseAfter.tag).toBe("ok");
      if (baseAfter.tag === "ok" && baseAfter.value.tag === "arr") {
        expect(baseAfter.value.items).toEqual([]);
      }

      // Direct DatalogEngine check verifies BEL_T + derived `why` provenance
      const cloned: DatalogEngine = kernel.state.db.clone();
      const firstReason = addedViolations[0]?.[2] ?? "";
      expect(
        kernel.state.db.truthOf("layer_violation", [
          vStr(src),
          vStr(tgt),
          vStr(firstReason),
        ])
      ).toEqual(BEL_F);
      expect(
        cloned.assertFact("edge", [
          vStr(src),
          vStr(tgt),
          vStr("import"),
          vStr("planned"),
          vStr(""),
        ]).tag
      ).toBe("ok");
      expect(
        cloned.truthOf("layer_violation", [
          vStr(src),
          vStr(tgt),
          vStr(firstReason),
        ])
      ).toEqual(BEL_T);
      expect(
        cloned.why("layer_violation", [vStr(src), vStr(tgt), vStr(firstReason)])
          .kind
      ).toBe("derived");

      // Markdown PR diff report highlights derived layer_violation impact
      const md = renderMarkdownPrDiffReport({
        derived: {
          layer_violation: { added: addedViolations, removed: [] },
        },
        facts: {
          edge: {
            added: [[src, tgt, "import", "planned", ""]],
            removed: [],
          },
        },
      });
      expect(md).toContain("## Derived & Rule Impact");
      expect(md).toContain(src);
      expect(md).toContain(tgt);
    },
    { arbitrary: { runs: 14 } }
  );

  it.prop(
    "verifyLionArchitecture achieves full convergence on canonical 5-in-1 monorepo fixtures and flags missing edges or stale snippets",
    {
      pkgApp: identArb,
      sym: identArb,
    },
    ({ pkgApp, sym }) => {
      const appDir = `app_${pkgApp}`;
      const appPkg = `@lionlang/${appDir}`;
      const tmp = mkdtempSync(join(tmpdir(), "lion-canon-arch-"));
      try {
        mkdirSync(join(tmp, ".lion"), { recursive: true });
        mkdirSync(join(tmp, "packages", "core", "src"), { recursive: true });
        mkdirSync(join(tmp, "packages", appDir, "src"), { recursive: true });

        writeFileSync(
          join(tmp, "packages", "core", "package.json"),
          JSON.stringify({ name: "@lionlang/core" }),
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", "core", "src", "index.ts"),
          `export const ${sym} = 1;\n`,
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", appDir, "package.json"),
          JSON.stringify({ name: appPkg }),
          "utf8"
        );
        const importLine = `import { ${sym} } from "@lionlang/core";`;
        writeFileSync(
          join(tmp, "packages", appDir, "src", "index.ts"),
          `${importLine}\nexport const out = ${sym};\n`,
          "utf8"
        );

        const canonicalModel: JsonExpr = [
          "begin",
          ["rel", "edge", ["quote", ["str", "str", "str", "str", "str"]]],
          [
            "fact",
            "edge",
            ["quote", appPkg],
            ["quote", "@lionlang/core"],
            ["quote", "import"],
            ["quote", "observed"],
            ["quote", ""],
          ],
        ];
        const canonicalEvidence: JsonExpr = [
          "begin",
          ["rel", "anchor", ["quote", ["str", "str", "str"]]],
          [
            "fact",
            "anchor",
            ["quote", `${appPkg}->@lionlang/core`],
            ["quote", `packages/${appDir}/src/index.ts`],
            ["quote", importLine],
          ],
        ];
        writeFileSync(
          join(tmp, ".lion", "model.json"),
          formatCanonicalLionJson(canonicalModel),
          "utf8"
        );
        writeFileSync(
          join(tmp, ".lion", "evidence.json"),
          formatCanonicalLionJson(canonicalEvidence),
          "utf8"
        );

        const clean = verifyLionArchitecture(tmp);
        expect(clean.ok).toBe(true);
        expect(clean.problems).toEqual([]);
        expect(clean.checkedAnchors).toBe(1);
        expect(clean.reflexion).toEqual([
          {
            kind: "import",
            src: appPkg,
            status: "convergent",
            tgt: "@lionlang/core",
          },
        ]);

        // Mutating the source file invalidates the verbatim snippet anchor
        writeFileSync(
          join(tmp, "packages", appDir, "src", "index.ts"),
          `import { ${sym} as renamed } from "@lionlang/core";\nexport const out = renamed;\n`,
          "utf8"
        );
        const stale = verifyLionArchitecture(tmp);
        expect(stale.ok).toBe(false);
        expect(stale.problems.some((p) => p.kind === "snippet_missing")).toBe(
          true
        );
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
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
