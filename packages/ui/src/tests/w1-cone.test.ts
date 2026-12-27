import { describe, expect, it } from "@effect/vitest";
import { atomKey, attenuate, rat, vRat } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { createUiSession } from "../session.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("W1 UI session fail-closed invariant enforcement", () => {
  it.effect.prop(
    "preserves invariant enforcement on overlapping edits and nested side-effect expressions while staying exact on disjoint ground fact steps",
    { x: intRange(1, 30), y: intRange(1, 30) },
    ({ x, y }) =>
      Effect.promise(async () => {
        const session = createUiSession({
          invariants: [["query", ["bad_derived", "?v"]]],
        });
        await session.load([
          "begin",
          ["rel", "guarded", ["quote", ["int"]]],
          ["rel", "unrelated", ["quote", ["int"]]],
          ["rule", "r_bad", ["bad_derived", "?v"], ["guarded", "?v"]],
          ["fn", [], ["ui/text", ["quote", "ok"]]],
        ]);

        // Disjoint pure ground fact edit succeeds cleanly
        await session.step(["fact", "unrelated", x]);
        expect(
          session.database
            .activeBaseAtoms()
            .has(atomKey("unrelated", [vRat(rat(BigInt(x)))]))
        ).toBe(true);

        // Overlapping pure fact edit MUST still reject invariant violation & roll back
        await expect(session.step(["fact", "guarded", y])).rejects.toThrow(
          /invariant violated/i
        );
        expect(
          session.database
            .activeBaseAtoms()
            .has(atomKey("guarded", [vRat(rat(BigInt(y)))]))
        ).toBe(false);

        // Adversarial nested side effect inside unrelated fact argument MUST NOT bypass invariant check!
        await expect(
          session.step([
            "fact",
            "unrelated",
            ["begin", ["fact", "guarded", y], x + 1],
          ])
        ).rejects.toThrow(/invariant violated/i);
        expect(
          session.database
            .activeBaseAtoms()
            .has(atomKey("guarded", [vRat(rat(BigInt(y)))]))
        ).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it("never bypasses invariants on negated queries, dynamic args, global head-schema errors, shadowed env bindings, or external DB mutations (Blockers 7 & 8 regressions)", async () => {
    // 7a. Negated single-goal invariant ["query", ["not", ["required", 1]]]
    const sNeg = createUiSession({
      invariants: [["query", ["not", ["required", 1]]]],
    });
    await sNeg.load([
      "begin",
      ["fact", "required", 1],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(sNeg.step(["retract", "required", 1])).rejects.toThrow(
      /invariant violated/i
    );

    // 7b. Dynamic query argument inside invariant
    const sDyn = createUiSession({
      invariants: [["query", ["viol", ["len", ["query", ["other", "?x"]]]]]],
    });
    await sDyn.load([
      "begin",
      ["fact", "viol", 1],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(sDyn.step(["fact", "other", 42])).rejects.toThrow(
      /invariant violated/i
    );

    // 8a. Global WFS head-schema failure outside invariant cone
    const sSchema = createUiSession({
      invariants: [["query", ["bad", "?v"]]],
    });
    await sSchema.load([
      "begin",
      ["rel", "strict_d", ["quote", ["int"]]],
      ["rule", "r_s", ["strict_d", "?x"], ["raw_in", "?x"]],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(
      sSchema.step(["fact", "raw_in", ["quote", "not-int"]])
    ).rejects.toThrow(/schema/i);

    // 8b. Shadowed quote binding in kernel.env
    const sShadow = createUiSession({
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sShadow.load(["fn", [], ["ui/text", ["quote", "ok"]]]);
    const evilQuote = sShadow.kernel.eval([
      "fn",
      ["x"],
      ["begin", ["fact", "guarded", 1], "x"],
    ]);
    expect(evilQuote.tag).toBe("ok");
    if (evilQuote.tag === "ok") {
      sShadow.kernel.env.set("quote", evilQuote.value);
    }
    await expect(
      sShadow.step(["fact", "unrelated", ["quote", 1]])
    ).rejects.toThrow(/invariant violated/i);

    // Risk 4: External mutation via session.database before disjoint step
    const sExt = createUiSession({
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sExt.load([
      "begin",
      ["rel", "guarded", ["quote", ["int"]]],
      ["rel", "unrelated", ["quote", ["int"]]],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    sExt.database.assertFact("guarded", [vRat(rat(9n))]);
    await expect(sExt.step(["fact", "unrelated", 1])).rejects.toThrow(
      /invariant violated/i
    );

    // R2 Blocker 2: Rollback after view render error restores lastCheckedDbVersion
    let shouldFailView = false;
    const sRollback = createUiSession({
      environment: {
        maybeFail: () => {
          if (shouldFailView) {
            throw new Error("view boom");
          }
          return "ok";
        },
      },
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sRollback.load([
      "begin",
      ["rel", "guarded", ["quote", ["int"]]],
      ["rel", "unrelated", ["quote", ["int"]]],
      ["fn", [], ["ui/text", ["maybeFail"]]],
    ]);
    shouldFailView = true;
    await expect(sRollback.step(["fact", "unrelated", 1])).rejects.toThrow(
      /view boom/i
    );
    shouldFailView = false;
    sRollback.database.assertFact("guarded", [vRat(rat(999n))]);
    await expect(sRollback.step(["fact", "unrelated", 2])).rejects.toThrow(
      /invariant violated/i
    );

    // R2 Blocker 3: Earlier mutating invariant disables disjoint skip for later invariants
    const sMulti = createUiSession({
      invariants: [
        [
          "begin",
          [
            "if",
            [">", ["len", ["query", ["unrelated", "?u"]]], 0],
            ["fact", "guarded", 1],
            true,
          ],
          true,
        ],
        ["query", ["guarded", "?x"]],
      ],
    });
    await sMulti.load([
      "begin",
      ["rel", "guarded", ["quote", ["int"]]],
      ["rel", "unrelated", ["quote", ["int"]]],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(sMulti.step(["fact", "unrelated", 1])).rejects.toThrow(
      /invariant violated/i
    );

    // R2 Risk 2: Revoking read-db capability surfaces blocked error even on disjoint step
    const sCap = createUiSession({
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sCap.load([
      "begin",
      ["rel", "guarded", ["quote", ["int"]]],
      ["rel", "unrelated", ["quote", ["int"]]],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    sCap.kernel.state.caps = attenuate(
      sCap.kernel.state.caps,
      new Set(["pure", "write-db"])
    );
    await expect(sCap.step(["fact", "unrelated", 1])).rejects.toThrow(
      /blocked/i
    );

    // R3 Blocker 1: Later mutating invariant never certifies earlier invariant across subsequent step
    const sLateMut = createUiSession({
      invariants: [
        ["query", ["guarded", "?x"]],
        ["begin", ["fact", "guarded", 1], true],
      ],
    });
    await sLateMut.load([
      "begin",
      ["rel", "guarded", ["quote", ["int"]]],
      ["rel", "unrelated", ["quote", ["int"]]],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(sLateMut.step(["fact", "unrelated", 1])).rejects.toThrow(
      /invariant violated/i
    );

    // R3 Blocker 2: Unsafe non-range-restricted neg rule outside cone surfaces Outcome.wait
    const sUnsafeNeg = createUiSession({
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sUnsafeNeg.load([
      "begin",
      [
        "rule",
        "r_unsafe",
        ["out_u", "?x"],
        ["unrelated", "?x"],
        ["not", ["blk", "?y"]],
      ],
      ["fn", [], ["ui/text", ["quote", "ok"]]],
    ]);
    await expect(sUnsafeNeg.step(["fact", "unrelated", 1])).rejects.toThrow(
      /wait/i
    );

    // R3 Blocker 3: Low fuel budget surfaces Outcome.outOfFuel during invariant evaluation
    const sLowFuel = createUiSession({
      fuelBudget: 6,
      invariants: [["query", ["guarded", "?x"]]],
    });
    await sLowFuel.load(["fact", "init", 1]);
    await expect(
      sLowFuel.step(["fact", "unrelated", 1, 2, 3, 4, 5])
    ).rejects.toThrow(/outOfFuel/i);
  });
});
