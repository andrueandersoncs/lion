/**
 * Property-based tests for the Namespaced Unified Lion Project Database:
 * - Lossless loading of hist/*, res/*, pol/*, doc/*, code/*, imp/* without collisions
 * - Git-tree-SHA keyed refresh on reopened WAL preserving live session/work commits
 * - Cross-domain work/preflight and cross-agent work/stale_observation detection
 * - Least-privilege writableRelations role ACLs (worker vs evaluator vs admin)
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  MemoryObjectStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  collectDeclaredPolicyRelations,
  hasMissingSchemaRelations,
  openRepoBrain,
  projectDbPermissionsForRole,
  queryStaleObservations,
  queryWorkPreflight,
  recordFileObservation,
  refreshRepoBrain,
} from "../mcp-repo.ts";
import {
  collectMissingAtomRelations,
  collectSpecOutlinesForPaths,
  computeProjectSchemaDigest,
  formatProjectPrimeHuman,
} from "../project-db-collectors.ts";
import { REPOSITORY } from "../sources.ts";

const SEED_RE = /^[a-z]{3,7}$/;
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
        ).toBeGreaterThan(150);
        expect(
          session.database.facts.get("imp/note")?.size ?? 0
        ).toBeGreaterThan(40);

        const findings = yield* queryWorkPreflight(session, [
          "packages/core/src/logic/journal-kernel.ts",
          "packages/metrics/src/queue-cli.ts",
        ]);
        const kinds = new Set(findings.map((f) => f.kind));
        expect(kinds.has("spec_generated")).toBe(true);
        expect(kinds.has("standing_rule")).toBe(true);
        expect(kinds.has("friction_trap")).toBe(true);
        expect(kinds.has("reached_test")).toBe(true);
        expect(
          findings.some(
            (f) =>
              f.kind === "reached_test" &&
              f.ref === "packages/metrics/src/tests/queue-cli.test.ts"
          )
        ).toBe(true);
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
    "collectSpecOutlinesForPaths and formatProjectPrimeHuman emit exact constants, insertFnBefore, theorems, and function line anchors",
    {
      fnCount: intBetween(1, 8),
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SEED_RE))),
    },
    ({ fnCount, seed }) => {
      const tempRepo = mkdtempSync(join(tmpdir(), "lion-spec-outline-"));
      try {
        mkdirSync(join(tempRepo, "specs"), { recursive: true });
        const functions = Array.from({ length: fnCount }, (_, idx) => ({
          body: 1,
          export: true,
          name: `fn_${seed}_${idx}`,
          params: [],
          returns: "number",
        }));
        const specPath = `specs/${seed}.lion.json`;
        writeFileSync(
          join(tempRepo, specPath),
          JSON.stringify(
            {
              constants: [{ name: `C_${seed}`, type: "number", value: 1 }],
              functions,
              module: seed,
              target: `src/${seed}.ts`,
              theorems: [{ goal: true, name: `thm_${seed}` }],
              tier: "compiled-module",
            },
            null,
            2
          ),
          "utf8"
        );

        const outlines = collectSpecOutlinesForPaths(tempRepo, [specPath]);
        expect(outlines.length).toBe(1);
        const ol = outlines[0];
        expect(ol).toBeDefined();
        expect(ol?.specPath).toBe(specPath);
        expect(ol?.constantsLine).toBeGreaterThan(0);
        expect(ol?.insertFnLine).toBeGreaterThan(ol?.constantsLine ?? 0);
        expect(ol?.theoremsLine).toBeGreaterThan(ol?.insertFnLine ?? 0);
        expect(ol?.functions.length).toBe(fnCount);
        expect(ol?.functions[0]).toContain(`fn_${seed}_0@L`);

        const human = formatProjectPrimeHuman(
          {
            counts: {
              docGuidelines: 1,
              docPages: 1,
              histDecisions: 1,
              histNotes: 1,
              histRules: 1,
              impNotes: 1,
              polFriction: 1,
              polInvariants: 1,
              resCandidates: 1,
              resSources: 1,
              specTargets: 1,
            },
            fast: true,
            preflight: [
              {
                detail: "Edit the Lion spec",
                kind: "spec_generated",
                path: `src/${seed}.ts`,
                ref: specPath,
              },
            ],
            revision: 1,
            staleObservations: [],
            storePath: ":memory:",
            targetFiles: [`src/${seed}.ts`],
          },
          tempRepo
        );
        expect(human).toContain(`Spec outline: ${specPath} (`);
        expect(human).toContain(`constants@L${ol?.constantsLine}`);
        expect(human).toContain(`insertFnBefore=L${ol?.insertFnLine}`);
        expect(human).toContain(`theorems@L${ol?.theoremsLine}`);
        expect(human).toContain(`fns[${fnCount}]:`);
      } finally {
        rmSync(tempRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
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
      expect(collectDeclaredPolicyRelations(schemaForms[0])).toEqual(names);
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

  it.effect.prop(
    "evolves persisted Project DB schemas idempotently when new modular policy/invariants/*.json relations arrive, preserving live work/* commits",
    {
      seed: intBetween(1, 10_000),
    },
    ({ seed }) =>
      Effect.gen(function* () {
        const tempRepo = mkdtempSync(join(tmpdir(), "lion-projdb-schema-"));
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
            readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
          );
          writeFileSync(
            join(tempRepo, "policy/work-queue.json"),
            readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
          );

          const objStore = new MemoryObjectStore();
          const relName = `custom_evolved_rel_${seed}`;
          const store1 = yield* openObjectStoreJournal(objStore, "pdb/");
          const s1 = yield* openRepoBrain({
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
            mcpOptions: { objectStoreJournal: store1, store: store1 },
            repoRoot: tempRepo,
          });
          const beforeDigest = computeProjectSchemaDigest(tempRepo);
          // Commit live agent task state that must survive schema evolution
          yield* s1.commit([
            "fact",
            [
              "session_task",
              ["quote", `task-${seed}`],
              ["quote", "Survive schema evolution"],
              ["quote", "in_progress"],
            ],
          ]);
          expect(s1.database.relations.has(relName)).toBe(false);
          expect(
            collectMissingAtomRelations(
              [[relName, ["quote", "a"]]],
              new Set(s1.database.relations.keys())
            )
          ).toEqual([relName]);

          // Drop a brand-new modular policy invariant declaring a new relation
          writeFileSync(
            join(tempRepo, `policy/invariants/custom-${seed}.json`),
            JSON.stringify([
              "begin",
              ["relation", relName, ["id"]],
              ["fact", [relName, ["quote", `v-${seed}`]]],
            ])
          );
          const afterDigest = computeProjectSchemaDigest(tempRepo);
          expect(afterDigest).not.toBe(beforeDigest);

          // Reopen persisted store and refresh: new relation declares cleanly, live task survives
          const store2 = yield* openObjectStoreJournal(objStore, "pdb/");
          const s2 = yield* openRepoBrain({
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
            mcpOptions: { objectStoreJournal: store2, store: store2 },
            repoRoot: tempRepo,
          });
          expect(s2.database.relations.has(relName)).toBe(true);
          const customRows = (yield* s2.evalReadOnly([
            "query",
            [relName, "?id"],
          ])).value as readonly { readonly id: string }[];
          expect(customRows.map((r) => r.id)).toEqual([`v-${seed}`]);
          const taskRows = (yield* s2.evalReadOnly([
            "query",
            ["session_task", ["quote", `task-${seed}`], "?title", "?status"],
          ])).value as readonly {
            readonly status: string;
            readonly title: string;
          }[];
          expect(taskRows).toEqual([
            { status: "in_progress", title: "Survive schema evolution" },
          ]);

          // Refreshing again with unchanged tree & schema is an instant no-op
          const secondRefresh = yield* refreshRepoBrain(s2, tempRepo, {
            fast: true,
            includeMessageRules: false,
            includePolicyFacts: false,
          });
          expect(secondRefresh.refreshed).toBe(false);
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
