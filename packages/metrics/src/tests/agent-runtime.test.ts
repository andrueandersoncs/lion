/**
 * Property-based tests for `@lionlang/agent`'s upgraded Lion runtime host:
 * - Atomic `JournaledDatabase` commits with `active_decision` / `supersedes`
 * - Counterfactual `assuming` previews that leave `journal.revision` untouched
 * - `checkLion` static analysis, declarative join-fanout lint, and RFC 6902 auto-fix
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { createAgentHost } from "../../../agent/src/runtime.ts";

const idArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);

describe("@lionlang/agent journaled memory, lion check, and assuming preview", () => {
  it.effect.prop(
    "commits decisions, previews counterfactual supersedes via assuming without mutating revision, and auto-fixes Lion programs",
    { id: idArb },
    ({ id }) =>
      Effect.gen(function* () {
        const host = yield* createAgentHost();
        const rev0 = host.journal.revision;
        expect(rev0).toBe(1);

        // Commit an initial agent_decision
        const c1 = host.commitMemory(
          JSON.stringify([
            "fact",
            ["agent_decision", ["quote", `${id}_v1`], "engine", "old"],
          ])
        );
        expect(c1.ok).toBe(true);
        expect(c1.revision).toBe(rev0 + 1);

        // Preview superseding it via `assuming` — MUST NOT mutate revision or stored facts!
        const preview = host.previewAssuming(
          JSON.stringify([
            [
              "fact",
              ["agent_decision", ["quote", `${id}_v2`], "engine", "new"],
              ["supersedes", ["quote", `${id}_v2`], ["quote", `${id}_v1`]],
            ],
          ]),
          JSON.stringify([
            "find",
            { choice: "?c", id: "?id" },
            ["active_decision", "?id", "engine", "?c"],
          ])
        );
        expect(preview.ok).toBe(true);
        expect(preview.revision).toBe(c1.revision);
        expect(preview.value).toEqual([{ choice: "new", id: `${id}_v2` }]);

        // Confirm real journal still holds v1 untouched!
        const real = host.queryMemory([
          "query",
          ["active_decision", "?id", "engine", "?c"],
        ]);
        expect(real.ok).toBe(true);
        expect(real.value).toEqual([{ c: "old", id: `${id}_v1` }]);

        // Check & auto-fix a misspelled stdlib call + verify join-fanout lint
        const typo = host.checkLion(JSON.stringify(["number/ad", 2, 3]), true);
        expect(typo.ok).toBe(false);
        expect(typo.patches.length).toBeGreaterThan(0);
        expect(typo.patched).toEqual(["number/add", 2, 3]);

        const fanout = host.checkLion([
          "begin",
          ["relation", "ord", ["id", "amt"], { key: ["id"] }],
          ["relation", "line", ["id", "ord_id"], { key: ["id"] }],
          ["relation", "tot", ["s"]],
          [
            "rule",
            ["tot", ["aggregate/sum", "?a"]],
            ["ord", "?o", "?a"],
            ["line", "?l", "?o"],
          ],
        ]);
        expect(fanout.ok).toBe(false);
        expect(
          fanout.diagnostics.some(
            (d) => d.source === "lint" && d.message.includes("inflated")
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
