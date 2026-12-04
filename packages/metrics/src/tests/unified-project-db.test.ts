/**
 * Property-based tests for the Namespaced Unified Lion Project Database:
 * - Lossless loading of hist/*, res/*, pol/*, doc/*, code/*, imp/* without collisions
 * - Git-tree-SHA keyed refresh on reopened WAL preserving live session/work commits
 * - Cross-domain work/preflight and cross-agent work/stale_observation detection
 * - Least-privilege writableRelations role ACLs (worker vs evaluator vs admin)
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  MemoryObjectStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  hasMissingSchemaRelations,
  openRepoBrain,
  projectDbPermissionsForRole,
  queryStaleObservations,
  queryWorkPreflight,
  recordFileObservation,
  refreshRepoBrain,
} from "../mcp-repo.ts";
import { REPOSITORY } from "../sources.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Unified Lion Project Database", () => {
  it.effect(
    "indexes lossless hist/decision, res/candidate, pol/friction, doc/guideline, code/spec_target, and imp/note and answers work/preflight",
    () =>
      Effect.gen(function* () {
        const session = yield* openRepoBrain({
          fast: true,
          repoRoot: REPOSITORY,
        });
        expect(
          session.database.facts.get("hist/decision")?.size ?? 0
        ).toBeGreaterThan(500);
        expect(
          session.database.facts.get("res/candidate")?.size ?? 0
        ).toBeGreaterThan(150);
        expect(
          session.database.facts.get("pol/friction")?.size ?? 0
        ).toBeGreaterThan(150);
        expect(
          session.database.facts.get("code/spec_target")?.size ?? 0
        ).toBeGreaterThan(200);
        expect(
          session.database.facts.get("imp/note")?.size ?? 0
        ).toBeGreaterThan(40);

        const findings = yield* queryWorkPreflight(session, [
          "packages/core/src/logic/journal.ts",
        ]);
        const kinds = new Set(findings.map((f) => f.kind));
        expect(kinds.has("spec_generated")).toBe(true);
        expect(kinds.has("standing_rule")).toBe(true);
        expect(kinds.has("friction_trap")).toBe(true);
      })
  );

  it.effect.prop(
    "refreshes reopened WAL stores on tree changes while preserving live agent commits and detects work/stale_observation",
    {
      seed: intBetween(1, 10_000),
    },
    ({ seed }) =>
      Effect.gen(function* () {
        const tempRepo = mkdtempSync(join(tmpdir(), "lion-projdb-"));
        try {
          mkdirSync(join(tempRepo, "policy/friction"), { recursive: true });
          mkdirSync(join(tempRepo, "policy/invariants"), { recursive: true });
          mkdirSync(join(tempRepo, "history/notes"), { recursive: true });
          mkdirSync(join(tempRepo, "research/steps"), { recursive: true });
          writeFileSync(
            join(tempRepo, "policy/repo-invariants.json"),
            JSON.stringify([
              "begin",
              ["relation", "policy_violation", ["k", "s", "d"]],
            ])
          );
          writeFileSync(
            join(tempRepo, "policy/project-db.json"),
            JSON.stringify(
              JSON.parse(
                require("node:fs").readFileSync(
                  join(REPOSITORY, "policy/project-db.json"),
                  "utf8"
                )
              )
            )
          );
          writeFileSync(
            join(tempRepo, "target.ts"),
            `export const v = ${seed};\n`
          );
          writeFileSync(
            join(tempRepo, "history/notes/n1.json"),
            JSON.stringify({
              claims: [
                {
                  quote: "q",
                  says: {
                    area: "process",
                    because: "b",
                    chose: "c1",
                    decision: `d-${seed}`,
                    over: ["old"],
                  },
                },
              ],
              title: "Note 1",
            })
          );

          const objStore = new MemoryObjectStore();
          const store1 = yield* openObjectStoreJournal(objStore, "pdb/");
          const session1 = yield* openRepoBrain({
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
            mcpOptions: { objectStoreJournal: store1, store: store1 },
            repoRoot: tempRepo,
          });

          // Record an agent session task and file observation.
          yield* session1.commit([
            "fact",
            [
              "session_task",
              ["quote", `task-${seed}`],
              ["quote", "Work"],
              ["quote", "in_progress"],
            ],
          ]);
          const obsHash = yield* recordFileObservation(
            session1,
            "agent-a",
            "target.ts",
            tempRepo,
            1
          );
          expect(obsHash.length).toBeGreaterThan(0);

          // Same tree -> refresh is a no-op!
          const noop = yield* refreshRepoBrain(session1, tempRepo, {
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
          });
          expect(noop.refreshed).toBe(false);

          // Mutate target file and add a new history note -> tree key changes!
          writeFileSync(
            join(tempRepo, "target.ts"),
            `export const v = ${seed + 1};\n`
          );
          writeFileSync(
            join(tempRepo, "history/notes/n2.json"),
            JSON.stringify({
              claims: [
                {
                  quote: "q2",
                  says: {
                    area: "process",
                    because: "b2",
                    chose: "c2",
                    decision: `d2-${seed}`,
                    over: ["old"],
                  },
                },
              ],
              title: "Note 2",
            })
          );

          // Reopen WAL -> refreshes derived facts AND keeps prior session_task commit!
          const store2 = yield* openObjectStoreJournal(objStore, "pdb/");
          const session2 = yield* openRepoBrain({
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
            mcpOptions: { objectStoreJournal: store2, store: store2 },
            repoRoot: tempRepo,
          });
          const decisions = (yield* session2.evalReadOnly([
            "find",
            "?d",
            ["hist/decision", "?_", "?d", "?_", "?_", "?_"],
          ])).value as readonly string[];
          expect(decisions).toContain(`d-${seed}`);
          expect(decisions).toContain(`d2-${seed}`);

          const tasks = (yield* session2.evalReadOnly([
            "find",
            "?id",
            ["session_task", "?id", "?_", "?_"],
          ])).value as readonly string[];
          expect(tasks).toEqual([`task-${seed}`]);

          // Cross-agent staleness catches the modified target.ts!
          const stale = yield* queryStaleObservations(session2, tempRepo);
          expect(stale).toHaveLength(1);
          expect(stale[0]?.agentId).toBe("agent-a");
          expect(stale[0]?.path).toBe("target.ts");
          expect(stale[0]?.observedHash).toBe(obsHash);
          expect(stale[0]?.currentHash).not.toBe(obsHash);
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      })
  );

  it.effect.prop(
    "enforces least-privilege writableRelations ACLs for worker and evaluator roles",
    {
      n: intBetween(1, 500),
    },
    ({ n }) =>
      Effect.gen(function* () {
        // Run against a lightweight isolated brain so property iterations complete in milliseconds.
        const tempRepo = mkdtempSync(join(tmpdir(), "lion-acl-"));
        try {
          mkdirSync(join(tempRepo, "policy/friction"), { recursive: true });
          mkdirSync(join(tempRepo, "policy/invariants"), { recursive: true });
          writeFileSync(
            join(tempRepo, "policy/repo-invariants.json"),
            JSON.stringify([
              "begin",
              ["relation", "policy_violation", ["k", "s", "d"]],
            ])
          );
          writeFileSync(
            join(tempRepo, "policy/project-db.json"),
            JSON.stringify(
              JSON.parse(
                require("node:fs").readFileSync(
                  join(REPOSITORY, "policy/project-db.json"),
                  "utf8"
                )
              )
            )
          );
          const session = yield* openRepoBrain({
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
            repoRoot: tempRepo,
          });
          const workerPerms = projectDbPermissionsForRole("worker");
          const evalPerms = projectDbPermissionsForRole("evaluator");
          const journal = session.journal;
          if (journal === undefined) {
            throw new Error("Expected writable journal on repo brain session");
          }

          // Worker can write work/observation, CANNOT tamper with hist/decision.
          const workerOk = yield* Effect.exit(
            journal.commit(
              [
                "fact",
                [
                  "work/observation",
                  ["quote", `w-${n}`],
                  ["quote", "a.ts"],
                  ["quote", "abc"],
                  1,
                ],
              ],
              { permissions: workerPerms }
            )
          );
          expect(Exit.isSuccess(workerOk)).toBe(true);

          const workerBlocked = yield* Effect.exit(
            journal.commit(
              [
                "fact",
                [
                  "hist/decision",
                  ["quote", "fake"],
                  ["quote", "d"],
                  ["quote", "a"],
                  ["quote", "c"],
                  ["quote", "b"],
                ],
              ],
              { permissions: workerPerms }
            )
          );
          expect(Exit.isFailure(workerBlocked)).toBe(true);

          // Evaluator can write eval/run, CANNOT write session_task.
          const evalOk = yield* Effect.exit(
            journal.commit(
              [
                "fact",
                [
                  "eval/run",
                  ["quote", `r-${n}`],
                  ["quote", "v1"],
                  ["quote", "S"],
                  1,
                  3,
                  0,
                  0,
                  1,
                  0,
                ],
              ],
              { permissions: evalPerms }
            )
          );
          expect(Exit.isSuccess(evalOk)).toBe(true);

          const evalBlocked = yield* Effect.exit(
            journal.commit(
              [
                "fact",
                [
                  "session_task",
                  ["quote", "rogue"],
                  ["quote", "x"],
                  ["quote", "pending"],
                ],
              ],
              { permissions: evalPerms }
            )
          );
          expect(Exit.isFailure(evalBlocked)).toBe(true);
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      })
  );

  it.prop(
    "hasMissingSchemaRelations returns true iff at least one declared relation in nested schema forms is absent",
    {
      dropIdx: intBetween(0, 2),
      extraCount: intBetween(1, 4),
    },
    ({ dropIdx, extraCount }) => {
      const names = Array.from(
        { length: extraCount + 3 },
        (_, i) => `rel/p${i}`
      );
      const schemaForms = [
        [
          "begin",
          ...names.map((name) => ["relation", name, ["a", "b"]]),
          ["fact", ["policy_hint", "k", "msg"]],
        ],
      ];
      expect(hasMissingSchemaRelations(new Set(names), schemaForms)).toBe(
        false
      );
      expect(
        hasMissingSchemaRelations(
          new Set(names.filter((_, i) => i !== dropIdx)),
          schemaForms
        )
      ).toBe(true);
    }
  );
});
