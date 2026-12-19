import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/server";
import {
  MemoryObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import { Effect, Schema } from "effect";
import {
  buildExecutionLimits,
  isPositiveLimitValue,
  validateExecutionLimits,
} from "../execution-limits-kernel.ts";

const intRange = (min: number, max: number) =>
  Schema.Int.pipe(
    Schema.check(Schema.isBetween({ maximum: max, minimum: min }))
  );

const CLI_BIN = resolve(import.meta.dirname, "../bin.ts");

describe("CLI execution-limits-kernel and cooperative --max-ms / --fuel enforcement", () => {
  it.prop(
    "isPositiveLimitValue and validateExecutionLimits reject non-positive budgets and map --max-ms to maxDurationMs",
    {
      maxFacts: intRange(-10, 500),
      maxMs: intRange(-10, 500),
      maxSteps: intRange(-10, 500),
    },
    ({ maxFacts, maxMs, maxSteps }) => {
      expect(isPositiveLimitValue(maxMs)).toBe(maxMs > 0);
      const err = validateExecutionLimits(maxSteps, maxMs, maxFacts);
      if (maxSteps > 0 && maxMs > 0 && maxFacts > 0) {
        expect(err).toBeUndefined();
        const limits = buildExecutionLimits(maxSteps, maxMs, maxFacts);
        expect(limits).toEqual({
          maxDurationMs: maxMs,
          maxFacts,
          maxSteps,
        });
      } else {
        expect(err).toBeDefined();
      }
    }
  );

  it("returns undefined limits when no flags are provided and validates single flags", () => {
    expect(
      buildExecutionLimits(undefined, undefined, undefined)
    ).toBeUndefined();
    expect(buildExecutionLimits(undefined, 250, undefined)).toEqual({
      maxDurationMs: 250,
    });
    expect(validateExecutionLimits(undefined, 0, undefined)).toContain(
      "--max-ms"
    );
    expect(validateExecutionLimits(-1, undefined, undefined)).toContain(
      "--fuel"
    );
    expect(validateExecutionLimits(undefined, undefined, 0)).toContain(
      "--max-facts"
    );
  });

  it("enforces --max-ms and canonical --fuel (rejecting removed --max-steps) on the live lion CLI", () => {
    const okRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "1000", "--eval", '["+", 20, 22]'],
      { encoding: "utf8" }
    );
    expect(okRun.status).toBe(0);
    expect(okRun.stdout.trim()).toBe("42");

    const invalidRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "0", "--eval", '["+", 1, 1]'],
      { encoding: "utf8" }
    );
    expect(invalidRun.status).not.toBe(0);
    expect(invalidRun.stderr + invalidRun.stdout).toContain("--max-ms");

    const heavyProgram = JSON.stringify([
      "let",
      [
        [
          "fib",
          [
            "fn",
            ["n"],
            [
              "if",
              ["<", "n", 2],
              "n",
              ["+", ["fib", ["-", "n", 1]], ["fib", ["-", "n", 2]]],
            ],
          ],
        ],
      ],
      ["fib", 28],
    ]);

    const interruptedRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-ms", "1", "--eval", heavyProgram],
      { encoding: "utf8" }
    );
    expect(interruptedRun.status).not.toBe(0);
    expect(
      (interruptedRun.stderr + interruptedRun.stdout).toLowerCase()
    ).toContain("duration");

    const fuelRun = spawnSync(
      "bun",
      [CLI_BIN, "--fuel", "20", "--eval", heavyProgram],
      { encoding: "utf8" }
    );
    expect(fuelRun.status).not.toBe(0);
    expect((fuelRun.stderr + fuelRun.stdout).toLowerCase()).toContain("fuel");

    const removedAliasRun = spawnSync(
      "bun",
      [CLI_BIN, "--max-steps", "20", "--eval", '["+", 1, 1]'],
      { encoding: "utf8" }
    );
    expect(removedAliasRun.status).not.toBe(0);
    expect(removedAliasRun.stderr + removedAliasRun.stdout).toContain(
      "max-steps"
    );
  });

  it.effect.prop(
    "LionRuntimeSession enforces maxFacts, maxDurationMs, and surfaces scopeDomain",
    { maxFacts: intRange(1, 4) },
    ({ maxFacts }) =>
      Effect.promise(async () => {
        const session = await LionRuntimeSession.create({
          fuelBudget: 10_000_000,
          maxDurationMs: 2,
          maxFacts,
          scopeDomain: "audit-scope",
        });
        const inspected = await session.inspect();
        expect(inspected.scopeDomain).toBe("audit-scope");

        const withinProg = [
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ...Array.from({ length: maxFacts }, (_, i) => ["fact", "item", i]),
        ];
        const okRes = await session.commit(withinProg);
        expect(okRes.changed).toBe(true);

        await expect(
          session.commit(["fact", "item", maxFacts + 1])
        ).rejects.toThrow(/maxFacts/);

        const heavy = [
          "let",
          [
            [
              "fib",
              [
                "fn",
                ["n"],
                [
                  "if",
                  ["<", "n", 2],
                  "n",
                  ["+", ["fib", ["-", "n", 1]], ["fib", ["-", "n", 2]]],
                ],
              ],
            ],
          ],
          ["fib", 28],
        ];
        expect(() => session.evalReadOnly(heavy)).toThrow(/duration/i);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "enforces atomic maxFacts on branch merge, transient eval maxFacts, and real scopeDomain storage + metadata isolation",
    { maxFacts: intRange(2, 4) },
    ({ maxFacts }) =>
      Effect.promise(async () => {
        // 1. Atomic branch merge maxFacts rejection leaves target branch & source branch unchanged
        const mergeSess = await LionRuntimeSession.create({
          maxFacts,
          scopeDomain: "merge-scope",
        });
        await mergeSess.commit([
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ["fact", "item", 1],
        ]);
        const baseHead = mergeSess.headCommitId;
        await mergeSess.manageBranch({ action: "fork", name: "exp" });
        // Add maxFacts - 1 facts on main (total = maxFacts) and maxFacts - 1 distinct facts on exp (total = maxFacts)
        for (let i = 2; i <= maxFacts; i++) {
          await mergeSess.commit(["fact", "item", i]);
          await mergeSess.commit(["fact", "item", 100 + i], { branch: "exp" });
        }
        const mainHeadBefore = mergeSess.headCommitId;
        expect(mainHeadBefore).not.toBe(baseHead);
        await expect(
          mergeSess.manageBranch({
            action: "merge",
            name: "exp",
            target: "main",
          })
        ).rejects.toThrow(/maxFacts/);
        // Main branch head & baseFactCount MUST remain unchanged on rejected merge
        expect(mergeSess.headCommitId).toBe(mainHeadBefore);
        expect(mergeSess.merkle("main").baseFactCount).toBe(maxFacts);
        // Source branch MUST NOT have been deleted on failed merge
        const branches = (await mergeSess.manageBranch({ action: "list" }))
          .branches as readonly { readonly name: string }[];
        expect(branches.some((b) => b.name === "exp")).toBe(true);

        // 2. Transient maxFacts violation inside a single eval (assert past limit then retract) is rejected!
        const transientSess = await LionRuntimeSession.create({ maxFacts });
        const transientProg = [
          "begin",
          ["rel", "t", ["quote", ["int"]]],
          ...Array.from({ length: maxFacts + 1 }, (_, i) => ["fact", "t", i]),
          ["retract", "t", 0],
        ];
        await expect(transientSess.commit(transientProg)).rejects.toThrow(
          /maxFacts/
        );

        // 3. scopeDomain physically isolates sessions sharing one ObjectStore, stamps metadata, and rejects spoofing/invalid format
        await expect(
          LionRuntimeSession.create({ scopeDomain: "../escape" })
        ).rejects.toThrow(/scopeDomain/);
        await expect(
          LionRuntimeSession.create({ scopeDomain: "" })
        ).rejects.toThrow(/scopeDomain/);

        const sharedObjStore = new MemoryObjectStore();
        const sessA = await LionRuntimeSession.create({
          objectStore: sharedObjStore,
          scopeDomain: "tenant-a",
        });
        const sessB = await LionRuntimeSession.create({
          objectStore: sharedObjStore,
          scopeDomain: "tenant-b",
        });
        const cA = await sessA.commit([
          "begin",
          ["rel", "secret", ["quote", ["int"]]],
          ["fact", "secret", maxFacts],
        ]);
        const commitRec = await sessA.distributedStore.getCommit(
          cA.commitId as string
        );
        expect(commitRec?.metadata?.scopeDomain).toBe("tenant-a");
        // Re-opening tenant-b against the same ObjectStore MUST NOT see tenant-a's data!
        const sessBReopened = await LionRuntimeSession.create({
          objectStore: sharedObjStore,
          scopeDomain: "tenant-b",
        });
        expect(sessB.merkle("main").baseFactCount).toBe(0);
        expect(sessBReopened.merkle("main").baseFactCount).toBe(0);
        // Conflicting commit metadata scopeDomain MUST be rejected!
        await expect(
          sessA.commit(["fact", "secret", maxFacts + 1], {
            meta: { scopeDomain: "tenant-b" },
          })
        ).rejects.toThrow(/scopeDomain/);

        // 4. Round-2 Blocker 5: evalReadOnly(["assuming", ...]) MUST enforce maxFacts on fresh AND post-merge sessions!
        const freshCapped = await LionRuntimeSession.create({ maxFacts });
        const overAssuming = [
          "assuming",
          Array.from({ length: maxFacts + 2 }, (_, i) => ["p", i]),
          ["query", ["p", "?x"]],
        ];
        expect(() => freshCapped.evalReadOnly(overAssuming)).toThrow(
          /maxFacts/
        );
        // Round-7 Risk 2: incomplete:true MUST also surface maxFacts as ResourceLimitError (HTTP 429), not 200!
        expect(() =>
          freshCapped.evalReadOnly(overAssuming, "main", { incomplete: true })
        ).toThrow(/maxFacts/);
        // Post-merge session also preserves maxBaseFacts on branch.db
        await freshCapped.commit([
          "begin",
          ["rel", "p", ["quote", ["int"]]],
          ["fact", "p", 0],
        ]);
        await freshCapped.manageBranch({ action: "fork", name: "f1" });
        await freshCapped.commit(["fact", "p", 1], { branch: "f1" });
        await freshCapped.manageBranch({
          action: "merge",
          name: "f1",
          target: "main",
        });
        expect(() => freshCapped.evalReadOnly(overAssuming)).toThrow(
          /maxFacts/
        );

        // 5. Round-2 Blocker 6: unscoped commits on a shared DistributedStore MUST NOT hydrate into a scoped session!
        const sharedDist = openDistributedStore(new MemoryObjectStore());
        await sharedDist.commit("main", [
          "begin",
          ["rel", "unscoped", ["quote", ["int"]]],
          ["fact", "unscoped", maxFacts],
        ]);
        await expect(
          LionRuntimeSession.create({
            distributedStore: sharedDist,
            scopeDomain: "tenant-a",
          })
        ).rejects.toThrow(/scopeDomain/);

        // 6. Round-3 Blocker 4: maxFacts MUST be enforced on session hydration AND replica.syncReplica()!
        const overStore = openDistributedStore(new MemoryObjectStore());
        const writer = await LionRuntimeSession.create({
          distributedStore: overStore,
        });
        await writer.commit([
          "begin",
          ["rel", "k", ["quote", ["int"]]],
          ...Array.from({ length: maxFacts + 2 }, (_, i) => ["fact", "k", i]),
        ]);
        await expect(
          LionRuntimeSession.create({
            distributedStore: overStore,
            maxFacts,
            replica: true,
          })
        ).rejects.toThrow(/maxFacts/);

        const liveStore = openDistributedStore(new MemoryObjectStore());
        const liveWriter = await LionRuntimeSession.create({
          distributedStore: liveStore,
        });
        const liveReplica = await LionRuntimeSession.create({
          distributedStore: liveStore,
          maxFacts,
          replica: true,
        });
        await liveWriter.commit([
          "begin",
          ["rel", "k", ["quote", ["int"]]],
          ...Array.from({ length: maxFacts + 2 }, (_, i) => ["fact", "k", i]),
        ]);
        await expect(liveReplica.syncReplica()).rejects.toThrow(/maxFacts/);
        expect(liveReplica.merkle("main").baseFactCount).toBe(0);
      }),
    { arbitrary: { runs: 4 } }
  );
});
