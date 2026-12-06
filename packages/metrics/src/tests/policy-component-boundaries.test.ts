import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { load } from "../lion.ts";
import {
  collectComponentBoundariesAtoms,
  componentBoundariesExtension,
} from "../policy/component-boundaries.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("component-boundaries modular policy invariant", () => {
  it.effect.prop(
    "Datalog policy rules flag component_surface_violation and component_new_cycle with valid proofs and hints",
    {
      compA: identArb,
      compB: identArb,
      fileSlug: identArb,
    },
    ({ compA, compB, fileSlug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const srcFile = `packages/demo/src/${compA}/${fileSlug}.ts`;
        const tgtFile = `packages/demo/src/${compB}/internal.ts`;
        const tgtComp = `demo/${compB}`;
        const cycComp = `demo/cyc${compA}`;
        const staleComp = `demo/stale${compB}`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "component_surface_violation",
                ["quote", srcFile],
                ["quote", tgtFile],
                ["quote", tgtComp],
              ],
              [
                "component_new_cycle",
                ["quote", cycComp],
                ["quote", `${cycComp} <-> demo/cyc${compB}`],
              ],
              ["component_stale_cycle_baseline", ["quote", staleComp]],
            ],
          })
        );

        const surfaceHit = report.violations.find(
          (v) =>
            v.kind === "component-surface-violation" && v.subject === srcFile
        );
        expect(surfaceHit).toBeDefined();
        if (surfaceHit !== undefined) {
          expect(surfaceHit.proofValid).toBe(true);
          expect(surfaceHit.detail).toContain(tgtFile);
          expect(
            componentBoundariesExtension.formatHint?.(surfaceHit)
          ).toContain("file_exposed");
        }

        const cycleHit = report.violations.find(
          (v) => v.kind === "component-new-cycle" && v.subject === cycComp
        );
        expect(cycleHit).toBeDefined();
        if (cycleHit !== undefined) {
          expect(cycleHit.proofValid).toBe(true);
          expect(cycleHit.detail).toContain(cycComp);
          expect(componentBoundariesExtension.formatHint?.(cycleHit)).toContain(
            cycComp
          );
        }

        const staleHit = report.violations.find(
          (v) =>
            v.kind === "component-stale-cycle-baseline" &&
            v.subject === staleComp
        );
        expect(staleHit).toBeDefined();
        if (staleHit !== undefined) {
          expect(staleHit.proofValid).toBe(true);
          expect(staleHit.detail).toContain("comp_cycle_baseline");
          expect(componentBoundariesExtension.formatHint?.(staleHit)).toContain(
            staleComp
          );
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "collector catches unexposed reach-ins and unbaselined split-file component cycles while keeping advisory cohesion non-blocking",
    {
      pkgSlug: identArb,
    },
    ({ pkgSlug }) => {
      const pkg = `p${pkgSlug}`;
      const tmp = mkdtempSync(join(tmpdir(), "lion-comp-bound-"));
      try {
        for (const sub of ["alpha", "beta", "gamma", "delta"]) {
          mkdirSync(join(tmp, "packages", pkg, "src", sub), {
            recursive: true,
          });
        }
        mkdirSync(join(tmp, ".lion"), { recursive: true });
        writeFileSync(
          join(tmp, "packages", pkg, "package.json"),
          JSON.stringify({ name: `@demo/${pkg}` }),
          "utf8"
        );
        // Split-file component cycle between alpha and beta (0 file-level cycles!):
        // alpha/one.ts -> beta/two.ts, beta/three.ts -> alpha/four.ts
        writeFileSync(
          join(tmp, "packages", pkg, "src", "alpha", "one.ts"),
          'import { b2 } from "../beta/two.ts";\nexport const a1 = b2;\n',
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", pkg, "src", "alpha", "four.ts"),
          "export const a4 = 4;\n",
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", pkg, "src", "beta", "two.ts"),
          "export const b2 = 2;\n",
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", pkg, "src", "beta", "three.ts"),
          'import { a4 } from "../alpha/four.ts";\nexport const b3 = a4;\n',
          "utf8"
        );
        // gamma declares file_exposed for gamma/public.ts only; delta reaches into gamma/secret.ts
        writeFileSync(
          join(tmp, "packages", pkg, "src", "gamma", "public.ts"),
          "export const pub = 1;\n",
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", pkg, "src", "gamma", "secret.ts"),
          "export const sec = 2;\n",
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages", pkg, "src", "delta", "consumer.ts"),
          'import { sec } from "../gamma/secret.ts";\nexport const d = sec;\n',
          "utf8"
        );

        const model = [
          "begin",
          [
            "fact",
            [
              "file_exposed",
              `${pkg}/gamma`,
              `packages/${pkg}/src/gamma/public.ts`,
            ],
          ],
        ];
        writeFileSync(
          join(tmp, ".lion", "model.json"),
          JSON.stringify(model),
          "utf8"
        );

        const atoms = collectComponentBoundariesAtoms(
          tmp
        ) as readonly (readonly unknown[])[];
        const surfaceAtoms = atoms.filter(
          (a) => a[0] === "component_surface_violation"
        );
        const cycleAtoms = atoms.filter((a) => a[0] === "component_new_cycle");
        expect(surfaceAtoms.length).toBe(1);
        expect(cycleAtoms.length).toBe(2);

        // Baselining only alpha still fails closed on beta (true set inclusion)
        const partialModel = [
          "begin",
          [
            "fact",
            ["comp_cycle_baseline", `${pkg}/alpha`],
            [
              "file_exposed",
              `${pkg}/gamma`,
              `packages/${pkg}/src/gamma/public.ts`,
            ],
          ],
        ];
        writeFileSync(
          join(tmp, ".lion", "model.json"),
          JSON.stringify(partialModel),
          "utf8"
        );
        const partialCycles = (
          collectComponentBoundariesAtoms(
            tmp
          ) as readonly (readonly unknown[])[]
        ).filter((a) => a[0] === "component_new_cycle");
        expect(partialCycles.length).toBe(1);

        // Fixing the reach-in to public.ts + baselining both cycle members yields 0 policy atoms
        writeFileSync(
          join(tmp, "packages", pkg, "src", "delta", "consumer.ts"),
          'import { pub } from "../gamma/public.ts";\nexport const d = pub;\n',
          "utf8"
        );
        const cleanModel = [
          "begin",
          [
            "fact",
            ["comp_cycle_baseline", `${pkg}/alpha`],
            ["comp_cycle_baseline", `${pkg}/beta`],
            [
              "file_exposed",
              `${pkg}/gamma`,
              `packages/${pkg}/src/gamma/public.ts`,
            ],
          ],
        ];
        writeFileSync(
          join(tmp, ".lion", "model.json"),
          JSON.stringify(cleanModel),
          "utf8"
        );
        expect(collectComponentBoundariesAtoms(tmp)).toEqual([]);

        // Breaking the alpha <-> beta cycle while leaving both in comp_cycle_baseline flags both as stale
        writeFileSync(
          join(tmp, "packages", pkg, "src", "beta", "three.ts"),
          "export const b3 = 3;\n",
          "utf8"
        );
        const staleAtoms = (
          collectComponentBoundariesAtoms(
            tmp
          ) as readonly (readonly unknown[])[]
        ).filter((a) => a[0] === "component_stale_cycle_baseline");
        expect(staleAtoms.length).toBe(2);

        // Removing the broken entries from comp_cycle_baseline tightens the baseline back to 0 atoms
        writeFileSync(
          join(tmp, ".lion", "model.json"),
          JSON.stringify(model),
          "utf8"
        );
        expect(collectComponentBoundariesAtoms(tmp)).toEqual([]);
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it("live repository passes component file_exposed surfaces and shrink-only component cycle baseline with zero violations", () => {
    expect(collectComponentBoundariesAtoms(REPOSITORY)).toEqual([]);
  });
});
