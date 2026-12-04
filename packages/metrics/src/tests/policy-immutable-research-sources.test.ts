import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  collectCitedResearchSources,
  emitOrSnapshot,
} from "../../../../research/probes/safe-runner.mjs";
import { load } from "../lion.ts";
import {
  auditResearchProbeScript,
  collectImmutableResearchSourcesAtoms,
  immutableResearchSourcesExtension,
} from "../policy/immutable-research-sources.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const IMMUTABLE_LEDGER_ERR_RE = /immutable evidence ledger/i;
const EXISTING_SNAPSHOT_ERR_RE =
  /Refusing to overwrite existing research snapshot/i;

describe("immutable-research-sources modular policy invariant & safe-runner.mjs", () => {
  it.prop(
    "auditResearchProbeScript flags unguarded research/sources writes, accepts safe-runner.mjs scripts, and emitOrSnapshot refuses overwriting cited sources",
    {
      probeSlug: identArb,
      sourceSlug: identArb,
    },
    ({ probeSlug, sourceSlug }) => {
      const relScript = `research/probes/${probeSlug}/run.mjs`;
      const unguardedCode = `import { writeFileSync } from "node:fs";\nwriteFileSync("research/sources/${sourceSlug}.txt", "data");\n`;
      const badAudit = auditResearchProbeScript(relScript, unguardedCode);
      expect(badAudit.writesSources).toBe(true);
      expect(badAudit.guarded).toBe(false);

      const safeCode = `import { emitOrSnapshot } from "../safe-runner.mjs";\nemitOrSnapshot(process.cwd(), "research/sources/${sourceSlug}.txt", "data");\n`;
      const goodAudit = auditResearchProbeScript(relScript, safeCode);
      expect(goodAudit.writesSources).toBe(true);
      expect(goodAudit.guarded).toBe(true);

      // Verify runtime immutability ledger in safe-runner.mjs on a synthetic repo
      const dir = mkdtempSync(join(tmpdir(), "lion-safe-runner-"));
      mkdirSync(join(dir, "research", "steps"), { recursive: true });
      mkdirSync(join(dir, "research", "sources"), { recursive: true });
      const citedRel = `research/sources/${sourceSlug}.txt`;
      writeFileSync(join(dir, citedRel), "ORIGINAL_BASELINE\n", "utf8");
      writeFileSync(
        join(dir, "research", "steps", "01-step.json"),
        JSON.stringify({ source: citedRel }),
        "utf8"
      );
      expect(collectCitedResearchSources(dir).has(citedRel)).toBe(true);

      // Default mode (no flags): strictly read-only, never overwrites
      const origWrite = process.stdout.write.bind(process.stdout);
      let captured = "";
      process.stdout.write = ((chunk: string | Uint8Array) => {
        captured += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      try {
        const ro = emitOrSnapshot(dir, citedRel, "MUTATED\n", []);
        expect(ro.written).toBe(false);
      } finally {
        process.stdout.write = origWrite;
      }
      expect(captured).toBe("MUTATED\n");
      expect(readFileSync(join(dir, citedRel), "utf8")).toBe(
        "ORIGINAL_BASELINE\n"
      );

      // Explicit --write targeting a cited source MUST throw (fail closed)
      expect(() =>
        emitOrSnapshot(dir, citedRel, "MUTATED\n", ["--write"])
      ).toThrow(IMMUTABLE_LEDGER_ERR_RE);

      // Explicit --snapshot to a fresh filename writes cleanly and refuses overwrite on 2nd run
      const snapName = `${sourceSlug}-after.txt`;
      const snapRes = emitOrSnapshot(dir, citedRel, "FRESH_SNAPSHOT\n", [
        "--snapshot",
        snapName,
      ]);
      expect(snapRes.written).toBe(true);
      expect(
        readFileSync(join(dir, "research", "sources", snapName), "utf8")
      ).toBe("FRESH_SNAPSHOT\n");
      expect(() =>
        emitOrSnapshot(dir, citedRel, "SECOND\n", ["--snapshot", snapName])
      ).toThrow(EXISTING_SNAPSHOT_ERR_RE);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Datalog rules flag mutable-research-probe-write and missing-cited-research-source on synthetic facts and pass cleanly on live repo",
    {
      slug: identArb,
    },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const badScript = `research/probes/${slug}/run.mjs`;
        const missingSrc = `research/sources/${slug}.txt`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              ["research_probe_write_guard", ["quote", badScript], false],
              ["cited_research_source_exists", ["quote", missingSrc], false],
            ],
          })
        );
        const wHit = report.violations.find(
          (v) =>
            v.kind === "mutable-research-probe-write" && v.subject === badScript
        );
        const mHit = report.violations.find(
          (v) =>
            v.kind === "missing-cited-research-source" &&
            v.subject === missingSrc
        );
        expect(wHit).toBeDefined();
        expect(mHit).toBeDefined();
        if (wHit !== undefined) {
          expect(
            immutableResearchSourcesExtension.formatHint?.(wHit)
          ).toContain("safe-runner.mjs");
        }
        if (mHit !== undefined) {
          expect(
            immutableResearchSourcesExtension.formatHint?.(mHit)
          ).toContain(missingSrc);
        }

        // Live repo must have all research probe writers guarded and all cited sources present
        const liveAtoms = collectImmutableResearchSourcesAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(10);
        for (const atom of liveAtoms) {
          const tuple = atom as readonly unknown[];
          expect(tuple[2]).toBe(true);
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
