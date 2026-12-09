import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectResearchComprehensivenessProofAtoms,
  independentUniverseGap,
  isUniverseReadable,
  isValidComprehensivenessCounts,
  researchComprehensivenessProofExtension,
  stepRequiresComprehensivenessProof,
  universeItemPairs,
} from "../policy/research-comprehensiveness-proof.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const VALID_FRAME = [
  "begin",
  [
    "relation",
    "comprehensiveness_proof",
    ["run", "universe_size", "covered_size", "probe_id"],
    { key: ["run"] },
  ],
  [
    "relation",
    "incomplete_comprehensiveness",
    ["run", "universe_size", "covered_size"],
  ],
  "framed",
];

const VALID_PROOF_FILE = JSON.stringify([
  "begin",
  ["define", "p", ["proof/prove", ["=", 1, 1]]],
  ["define", "c", ["assuming", ["fact"], 1]],
  { valid: ["proof/valid?", "p"], caught: "c" },
]);

const boundIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 500, minimum: -20 })
);
const posIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 200, minimum: 1 })
);

/**
 * A comprehensiveness probe over a hand-picked universe: every picked item is
 * audited, so its own proof/prove obligation holds whatever it left out.
 */
const handPickedProbe = (picked: readonly string[]) => [
  "begin",
  ["relation", "scope_item", ["id"]],
  ["relation", "scope_audit", ["item", "status"]],
  ["relation", "unaccounted_item", ["id"]],
  [
    "rule",
    ["unaccounted_item", "?id"],
    ["scope_item", "?id"],
    ["not", ["scope_audit", "?id", "?_"]],
  ],
  ["relation", "accounted", ["kind", "id"]],
  [
    "rule",
    ["accounted", ["quote", "item"], "?id"],
    ["scope_audit", "?id", "?_"],
  ],
  [
    "fact",
    ...picked.map((id) => ["scope_item", ["quote", id]]),
    ...picked.map((id) => ["scope_audit", ["quote", id], ["quote", "covered"]]),
  ],
  [
    "define",
    "omissionCaught",
    [
      "assuming",
      ["retract", ["scope_audit", ["quote", picked[0]], ["quote", "covered"]]],
      ["array/length", ["find", "?id", ["unaccounted_item", "?id"]]],
    ],
  ],
  ["proof/valid?", ["proof/prove", ["not", ["unaccounted_item", "?id"]]]],
];

/** A universe built only from disk: one item per file under things/. */
const DISK_UNIVERSE = [
  "begin",
  [
    "define",
    "names",
    [
      "array/map",
      ["repo/files", "things"],
      [
        "lambda",
        ["f"],
        [
          "array/at",
          ["string/split", ["array/at", ["string/split", "f", "/"], -1], "."],
          0,
        ],
      ],
    ],
  ],
  { item: "names" },
];

const universeCaseArb = Arbitrary.all({
  drop: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 0 }))
  ),
  ids: Arbitrary.array(identArb, { maxLength: 8, minLength: 1 }),
  omit: Arbitrary.schema(Schema.Boolean),
});

/** Distinct ids, and the hand-picked subset a probe author kept (one dropped when omit). */
const pickUniverse = (c: {
  readonly drop: number;
  readonly ids: readonly string[];
  readonly omit: boolean;
}) => {
  // Files name the universe's items, and macOS file names ignore case.
  const ids = [...new Map(c.ids.map((id) => [id.toLowerCase(), id])).values()];
  const dropped = c.omit && ids.length > 1 ? [ids[c.drop % ids.length]] : [];
  return { dropped, ids, picked: ids.filter((id) => !dropped.includes(id)) };
};

const core = await Effect.runPromise(load(join(REPOSITORY, CORE)));

describe("research-comprehensiveness-proof modular policy invariant", () => {
  it.prop(
    "isValidComprehensivenessCounts holds iff universe > 0 and covered >= universe",
    {
      covered: boundIntArb,
      universe: boundIntArb,
    },
    ({ universe, covered }) => {
      expect(isValidComprehensivenessCounts(universe, covered)).toBe(
        universe > 0 && covered >= universe
      );
    }
  );

  it.prop(
    "stepRequiresComprehensivenessProof enforces cutoff on timestamp-slug steps only",
    {
      slug: identArb,
    },
    ({ slug }) => {
      expect(stepRequiresComprehensivenessProof(`99-${slug}.json`)).toBe(false);
      expect(
        stepRequiresComprehensivenessProof(`20261205-091500-${slug}.json`)
      ).toBe(false);
      expect(
        stepRequiresComprehensivenessProof(`20261205-094500-${slug}.json`)
      ).toBe(true);
      expect(
        stepRequiresComprehensivenessProof(`20261206-000000-${slug}.json`)
      ).toBe(true);
    }
  );

  it.prop(
    "flags missing or invalid comprehensiveness proofs for mandated research runs and accepts valid Lion proofs",
    {
      runSlug: identArb,
      universe: posIntArb,
    },
    ({ runSlug, universe }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-comp-policy-"));
      try {
        mkdirSync(join(dir, "research", "steps"), { recursive: true });
        mkdirSync(join(dir, "research", "probes"), { recursive: true });
        writeFileSync(
          join(dir, "research", "steps", "01-frame.src.json"),
          JSON.stringify(VALID_FRAME),
          "utf8"
        );
        writeFileSync(
          join(dir, "research", "steps", "01-frame.json"),
          JSON.stringify(VALID_FRAME),
          "utf8"
        );
        const stepPath = join(
          dir,
          "research",
          "steps",
          `20261205-120000-${runSlug}-frame.json`
        );
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            ["fact", ["weighed_in", `cand-${runSlug}`, runSlug]],
            "framed",
          ]),
          "utf8"
        );

        // 1. Missing comprehensiveness_proof must trigger violation
        const missingAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const missingRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: missingAtoms })
          )
        );
        expect(
          missingRes.violations.some(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" &&
              v.subject === runSlug
          )
        ).toBe(true);

        // 2. Incomplete count (covered = universe - 1) must trigger violation
        const probeRel = `research/probes/${runSlug}-comp.json`;
        writeFileSync(join(dir, probeRel), VALID_PROOF_FILE, "utf8");
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            [
              "fact",
              ["weighed_in", `cand-${runSlug}`, runSlug],
              [
                "comprehensiveness_proof",
                runSlug,
                universe,
                universe - 1,
                probeRel,
              ],
            ],
            "framed",
          ]),
          "utf8"
        );
        const partialAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const partialRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: partialAtoms })
          )
        );
        expect(
          partialRes.violations.some(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" &&
              v.subject === runSlug
          )
        ).toBe(true);

        // 3. Complete count + valid Lion proof file (proof/prove + proof/valid? + assuming) passes
        writeFileSync(
          stepPath,
          JSON.stringify([
            "begin",
            [
              "fact",
              ["weighed_in", `cand-${runSlug}`, runSlug],
              [
                "comprehensiveness_proof",
                runSlug,
                universe,
                universe,
                probeRel,
              ],
            ],
            "framed",
          ]),
          "utf8"
        );
        const validAtoms = collectResearchComprehensivenessProofAtoms(dir);
        const validRes = Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({ extraAtoms: validAtoms })
          )
        );
        expect(
          validRes.violations.filter(
            (v) =>
              v.kind === "research-comprehensiveness-proof-missing" ||
              v.kind === "research-comprehensiveness-frame-drift"
          )
        ).toEqual([]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "a hand-picked universe missing an item proves itself yet fails against the independent universe",
    { c: universeCaseArb },
    ({ c }) => {
      const { dropped, ids, picked } = pickUniverse(c);
      const probe = handPickedProbe(picked);
      const selfProof = Effect.runSync(
        run(probe as never, stdlib, { database: new LogicDatabase() })
      );
      expect(selfProof).toBe(true);
      const gap = independentUniverseGap(
        probe,
        ids.map((id) => ["item", id] as const)
      );
      expect(gap.proved).toBe(dropped.length === 0);
      expect([...gap.missing].sort()).toEqual(
        dropped.map((id) => `item:${id}`).sort()
      );
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "policy counts a mandated proof only when it holds against a disk-built universe it cannot see past",
    { c: universeCaseArb, runSlug: identArb },
    ({ c, runSlug }) => {
      const { dropped, ids, picked } = pickUniverse(c);
      const dir = mkdtempSync(join(tmpdir(), "lion-comp-universe-"));
      const violated = () =>
        Effect.runSync(
          evaluateRepoPolicy(
            core,
            policyProgram,
            emptyFacts({
              extraAtoms: collectResearchComprehensivenessProofAtoms(dir),
            })
          )
        ).violations.some(
          (v) =>
            v.kind === "research-comprehensiveness-proof-missing" &&
            v.subject === runSlug
        );
      try {
        for (const sub of [
          "research/steps",
          "research/probes",
          "research/universes",
          "things",
        ]) {
          mkdirSync(join(dir, sub), { recursive: true });
        }
        for (const id of ids) {
          writeFileSync(join(dir, "things", `${id}.txt`), id, "utf8");
        }
        const probeRel = `research/probes/${runSlug}-comp.json`;
        writeFileSync(
          join(dir, probeRel),
          JSON.stringify(handPickedProbe(picked)),
          "utf8"
        );
        writeFileSync(
          join(
            dir,
            "research",
            "steps",
            `20261210-000000-${runSlug}-frame.json`
          ),
          JSON.stringify([
            "begin",
            [
              "fact",
              ["weighed_in", `cand-${runSlug}`, runSlug],
              [
                "comprehensiveness_proof",
                runSlug,
                picked.length,
                picked.length,
                probeRel,
              ],
            ],
            "framed",
          ]),
          "utf8"
        );
        // No independent universe: a run framed after the cutoff does not count.
        expect(violated()).toBe(true);
        const universeFile = join(
          dir,
          "research",
          "universes",
          `${runSlug}.json`
        );
        writeFileSync(universeFile, JSON.stringify(DISK_UNIVERSE), "utf8");
        expect(violated()).toBe(dropped.length > 0);
        // A universe that reads the proof is not independent.
        writeFileSync(
          universeFile,
          JSON.stringify({ item: ["repo/files", "research/probes"] }),
          "utf8"
        );
        expect(violated()).toBe(true);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "an independent universe can read neither the proofs nor the run's steps, nor escape the repository",
    { name: identArb },
    ({ name }) => {
      expect(isUniverseReadable(`research/probes/${name}.json`)).toBe(false);
      expect(isUniverseReadable(`research/steps/${name}.json`)).toBe(false);
      expect(isUniverseReadable("research/probes")).toBe(false);
      expect(isUniverseReadable(`${name}/../research/probes`)).toBe(false);
      expect(isUniverseReadable(`/${name}`)).toBe(false);
      expect(isUniverseReadable(`packages/${name}/node_modules/x.json`)).toBe(
        false
      );
      expect(isUniverseReadable(`packages/${name}/package.json`)).toBe(true);
      expect(isUniverseReadable(`research/universes/${name}.json`)).toBe(true);
    }
  );

  it.prop(
    "universeItemPairs reads a record of kind -> ids as one pair per id, and anything else as none",
    { ids: Arbitrary.array(identArb, { maxLength: 6 }), kind: identArb },
    ({ ids, kind }) => {
      expect(universeItemPairs({ [kind]: ids })).toEqual(
        ids.map((id) => [kind, id])
      );
      expect(universeItemPairs(ids)).toEqual([]);
      expect(universeItemPairs({ [kind]: [...ids, 1] })).toEqual([]);
    }
  );

  it("exports a valid PolicyExtensionSpec and passes on the live repository", () => {
    expect(researchComprehensivenessProofExtension.name).toBe(
      "research-comprehensiveness-proof"
    );
    const atoms = collectResearchComprehensivenessProofAtoms(REPOSITORY);
    const res = Effect.runSync(
      evaluateRepoPolicy(core, policyProgram, emptyFacts({ extraAtoms: atoms }))
    );
    expect(
      res.violations.filter(
        (v) =>
          v.kind === "research-comprehensiveness-proof-missing" ||
          v.kind === "research-comprehensiveness-frame-drift"
      )
    ).toEqual([]);
  });
});
