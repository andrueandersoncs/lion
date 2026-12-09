import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { evaluate, load, newDatabase } from "../lion.ts";
import {
  detectSchemaArityMismatches,
  filterCompatibleFactAtoms,
  filterNewSchemaForms,
  stripDeclaredRelations,
} from "../mcp-repo.ts";
import {
  auditWalRelationArityEvolution,
  formatWalRelationArityEvolutionHint,
  REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS,
} from "../policy/wal-relation-arity-evolution.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  hasIncompatibleRelationCall,
  stripDeclaredAndIncompatibleForms,
  WAL_INLINE_MCP_REPO_FILE,
  WAL_INLINE_MCP_REPO_SCHEMAS,
  WAL_LOCKED_ONTOLOGY_FILES,
} from "../wal-schema-evolution.ts";
import {
  classifyPolicyArityCheck,
  classifyRelationEvolution,
  isCompatibleArity,
  shouldAcceptFactAtom,
  shouldAcceptSchemaForm,
  UNKNOWN_PERSISTED_ARITY,
} from "../wal-schema-evolution-kernel.ts";
import { violationsOfKind } from "./policy-test-helpers.ts";
import {
  buildArityMismatchSchemaForms,
  evaluateWalArityPolicy,
  evaluateWalArityPolicyAt,
  formatInlineMcpRepoSchemaConst,
  makeWalCols,
  makeWalVals,
  makeWalVars,
  mutateTempWalPolicyRepo,
  readLockedPolicyRelationArities,
  seedTempWalPolicyRepo,
  walArityArb,
  walDeltaArb,
  walEntryIdxArb,
  walGuardTokenArb,
  walInlineSchemaArb,
  walNonNegArb,
  walOntologyFileArb,
  walSlugArb,
  withTempWalDir,
  withTempWalRepoBrain,
  writeBrokenWalGuardFixture,
  writeCrossOntologyConflictFixture,
  writeOntologyMutationFixture,
} from "./policy-wal-relation-arity-evolution-helpers.ts";

describe("WAL relation-arity evolution guard & modular policy invariant", () => {
  it.prop(
    "pure verified kernel predicates satisfy exact arity compatibility and classification laws",
    {
      badCount: walNonNegArb,
      candidate: walNonNegArb,
      existing: walNonNegArb,
      existsInWal: Schema.Boolean,
    },
    ({ badCount, candidate, existing, existsInWal }) => {
      expect(isCompatibleArity(UNKNOWN_PERSISTED_ARITY, candidate)).toBe(true);
      expect(isCompatibleArity(existing, candidate)).toBe(
        existing === candidate
      );
      expect(shouldAcceptFactAtom(existing, candidate)).toBe(
        existing === candidate
      );
      expect(shouldAcceptFactAtom(UNKNOWN_PERSISTED_ARITY, candidate)).toBe(
        true
      );
      expect(shouldAcceptSchemaForm(badCount)).toBe(badCount === 0);

      const evo = classifyRelationEvolution(existsInWal, existing, candidate);
      if (!existsInWal) {
        expect(evo).toBe("declare_new");
      } else if (existing === candidate) {
        expect(evo).toBe("skip_same_arity");
      } else {
        expect(evo).toBe("guard_arity_mismatch");
      }

      expect(classifyPolicyArityCheck(UNKNOWN_PERSISTED_ARITY, candidate)).toBe(
        "untracked_new"
      );
      expect(classifyPolicyArityCheck(existing, candidate)).toBe(
        existing === candidate ? "compatible" : "mutated_arity"
      );
    }
  );

  it.prop(
    "stripDeclaredRelations, filterNewSchemaForms, and filterCompatibleFactAtoms strip arity-mismatched rules/facts/atoms while preserving new relations, compatible facts, and quoted strings",
    {
      baseArity: walArityArb,
      delta: walDeltaArb,
      expand: Schema.Boolean,
      seed: walSlugArb,
    },
    ({ baseArity, delta, expand, seed }) => {
      const existingRel = `pol_existing_${seed}`;
      const freshRel = `pol_fresh_${seed}`;
      const nextArity = expand
        ? baseArity + delta
        : Math.max(1, baseArity === 1 ? 2 : baseArity - 1);
      const mutatedArity = nextArity === baseArity ? baseArity + 1 : nextArity;

      const existingMap = new Map<
        string,
        { readonly columns: readonly string[] }
      >([
        [existingRel, { columns: makeWalCols(baseArity) }],
        ["policy_violation", { columns: ["kind", "subject", "detail"] }],
      ]);

      const schemaForms = buildArityMismatchSchemaForms(
        existingRel,
        freshRel,
        baseArity,
        mutatedArity,
        seed
      );

      const mismatches = detectSchemaArityMismatches(existingMap, schemaForms);
      expect(mismatches).toEqual([
        {
          declaredArity: mutatedArity,
          existingArity: baseArity,
          name: existingRel,
        },
      ]);

      const filtered = filterNewSchemaForms(existingMap, schemaForms);
      expect(filtered.length).toBe(1);
      const beginForm = filtered[0] as readonly unknown[];
      expect(beginForm[0]).toBe("begin");
      // Kept: freshRel relation, compatible rule, quoted-mention rule, filtered fact (2 atoms)
      expect(beginForm.length).toBe(5);
      expect(beginForm[1]).toEqual(["relation", freshRel, ["id", "note"]]);
      const keptFact = beginForm[4] as readonly unknown[];
      expect(keptFact[0]).toBe("fact");
      expect(keptFact.length).toBe(3);

      // Direct atom filtering keeps compatible + new atoms, drops mismatched arity atom
      const filteredAtoms = filterCompatibleFactAtoms(existingMap, [
        [existingRel, ...makeWalVals(mutatedArity, seed)],
        [existingRel, ...makeWalVals(baseArity, seed)],
        [freshRel, ["quote", seed], ["quote", "ok"]],
      ]);
      expect(filteredAtoms.length).toBe(2);

      // Set<string> callers retain full backward compatibility
      const existingSet = new Set<string>([existingRel]);
      expect(
        stripDeclaredRelations(existingSet, ["relation", existingRel, ["x"]])
      ).toBeUndefined();
      expect(
        stripDeclaredAndIncompatibleForms(existingSet, [
          "rule",
          ["policy_violation", "k", "?v0", "d"],
          [existingRel, "?v0"],
        ])
      ).toBeDefined();

      // Quoted relation calls inside expressions are never flagged
      const arityMap = new Map<string, number>([[existingRel, baseArity]]);
      expect(
        hasIncompatibleRelationCall(arityMap, [
          "=",
          "?x",
          ["quote", [existingRel, "only_one"]],
        ])
      ).toBe(false);
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "persisted SQLite WAL sessions survive existing policy/invariants/*.json arity mutations across writer, replica, and full refresh paths without LogicError crashes",
    {
      expand: Schema.Boolean,
      seed: walSlugArb,
    },
    ({ expand, seed }) =>
      withTempWalDir(`lion-wal-arity-${seed}-`, (tmpRoot) =>
        Effect.gen(function* () {
          const dbPath = join(tmpRoot, "shared-project.sqlite");
          const relName = `custom_arity_rel_${seed}`;
          const freshRel = `fresh_additive_rel_${seed}`;
          const initialArity = expand ? 2 : 3;
          const mutatedArity = expand ? 3 : 2;
          seedTempWalPolicyRepo(tmpRoot, relName, initialArity, seed);

          // Step 1: Seed persisted SQLite WAL and commit live session_task state
          yield* withTempWalRepoBrain(dbPath, tmpRoot, "writer", (s1) =>
            Effect.gen(function* () {
              yield* s1.commit([
                "fact",
                [
                  "session_task",
                  ["quote", `live-${seed}`],
                  ["quote", "Must survive arity mutation"],
                  ["quote", "in_progress"],
                ],
              ]);
              expect(s1.database.relations.get(relName)?.columns.length).toBe(
                initialArity
              );
            })
          );

          // Step 2: Mutate the existing relation's arity in policy/invariants/*.json AND add a brand-new relation
          mutateTempWalPolicyRepo(
            tmpRoot,
            relName,
            freshRel,
            mutatedArity,
            seed
          );

          // Step 3a: Read-only replica open must NOT crash and must declare freshRel
          yield* withTempWalRepoBrain(dbPath, tmpRoot, "replica", (sRo) =>
            Effect.gen(function* () {
              expect(sRo.database.relations.has(freshRel)).toBe(true);
              const roTasks = (yield* sRo.evalReadOnly([
                "query",
                [
                  "session_task",
                  ["quote", `live-${seed}`],
                  "?title",
                  "?status",
                ],
              ])).value as readonly { readonly status: string }[];
              expect(roTasks.map((r) => r.status)).toEqual(["in_progress"]);
            })
          );

          // Step 3b: skipRefreshIfInitialized writer open must NOT crash and must evolve freshRel cleanly
          yield* withTempWalRepoBrain(
            dbPath,
            tmpRoot,
            "skip-refresh",
            (sSkip) =>
              Effect.sync(() => {
                expect(sSkip.database.relations.has(freshRel)).toBe(true);
              })
          );

          // Step 3c: Full refreshRepoBrain open must NOT crash and must preserve live session_task + freshRel
          yield* withTempWalRepoBrain(dbPath, tmpRoot, "writer", (sFull) =>
            Effect.gen(function* () {
              expect(sFull.database.relations.has(freshRel)).toBe(true);
              const freshRows = (yield* sFull.evalReadOnly([
                "query",
                [freshRel, "?id"],
              ])).value as readonly { readonly id: string }[];
              expect(freshRows.map((r) => r.id)).toEqual([`fresh-${seed}`]);
              const liveRows = (yield* sFull.evalReadOnly([
                "query",
                [
                  "session_task",
                  ["quote", `live-${seed}`],
                  "?title",
                  "?status",
                ],
              ])).value as readonly { readonly status: string }[];
              expect(liveRows.map((r) => r.status)).toEqual(["in_progress"]);
            })
          );
        })
      ),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "modular policy invariant passes on live repo and fails closed on locked relation arity mutation, cross-file arity conflict, internal mismatch, or missing mcp-repo guard",
    {
      delta: walDeltaArb,
      entryIdx: walEntryIdxArb,
      missingToken: walGuardTokenArb,
      seed: walSlugArb,
    },
    ({ delta, entryIdx, missingToken, seed }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));

        // 1. Live repository passes with zero WAL arity-evolution violations
        const liveAudit = auditWalRelationArityEvolution(REPOSITORY);
        expect(liveAudit.issues).toEqual([]);
        expect(liveAudit.entries.length).toBeGreaterThan(295);
        expect(WAL_LOCKED_ONTOLOGY_FILES).toContain(
          "packages/metrics/src/message-rules.json"
        );
        expect(WAL_INLINE_MCP_REPO_SCHEMAS).toEqual([
          "SESSION_MEMORY_PROGRAM",
          "LEGACY_SUMMARY_SCHEMA",
        ]);
        for (const extraOntology of WAL_LOCKED_ONTOLOGY_FILES) {
          expect(
            liveAudit.entries.some((entry) => entry.file === extraOntology)
          ).toBe(true);
        }
        expect(
          liveAudit.entries.filter(
            (entry) => entry.file === WAL_INLINE_MCP_REPO_FILE
          ).length
        ).toBe(13);
        const liveReport = yield* evaluateWalArityPolicyAt(lion, REPOSITORY);
        expect(
          violationsOfKind(liveReport, "wal-relation-arity-mutation")
        ).toEqual([]);
        expect(
          violationsOfKind(liveReport, "wal-relation-arity-conflict")
        ).toEqual([]);
        expect(
          violationsOfKind(liveReport, "wal-relation-arity-guard")
        ).toEqual([]);

        // 2. Mutating ANY existing locked relation's arity fails closed with proofValid=true
        const liveEntry =
          liveAudit.entries[entryIdx % liveAudit.entries.length];
        expect(liveEntry).toBeDefined();
        const lockedRel = liveEntry?.name ?? "policy_violation";
        const mutatedArity = (liveEntry?.arity ?? 2) + delta;
        const mutatedReport = yield* evaluateWalArityPolicy(lion, [
          [
            "live_policy_relation_arity",
            ["quote", lockedRel],
            mutatedArity,
            ["quote", `policy/invariants/mutated-${seed}.json`],
          ],
        ]);
        const mutHits = violationsOfKind(
          mutatedReport,
          "wal-relation-arity-mutation"
        );
        expect(mutHits.length).toBe(1);
        expect(mutHits[0]?.subject).toBe(lockedRel);
        expect(mutHits[0]?.proofValid).toBe(true);
        expect(
          formatWalRelationArityEvolutionHint({
            detail: mutHits[0]?.detail ?? "",
            kind: "wal-relation-arity-mutation",
            subject: lockedRel,
          })
        ).toContain(lockedRel);

        // 3. Brand-new additive relation passes cleanly with zero violations
        const additiveReport = yield* evaluateWalArityPolicy(lion, [
          [
            "live_policy_relation_arity",
            ["quote", `brand_new_rel_${seed}`],
            delta + 1,
            ["quote", `policy/invariants/new-${seed}.json`],
          ],
        ]);
        expect(
          violationsOfKind(additiveReport, "wal-relation-arity-mutation")
        ).toEqual([]);
        expect(
          violationsOfKind(additiveReport, "wal-relation-arity-conflict")
        ).toEqual([]);

        // 4. Cross-file conflicting arity fails closed with wal-relation-arity-conflict
        const conflictRel = `conflict_rel_${seed}`;
        const conflictReport = yield* evaluateWalArityPolicy(lion, [
          [
            "live_policy_relation_arity",
            ["quote", conflictRel],
            2,
            ["quote", "policy/invariants/a.json"],
          ],
          [
            "live_policy_relation_arity",
            ["quote", conflictRel],
            2 + delta,
            ["quote", "policy/invariants/b.json"],
          ],
        ]);
        const conflictHits = violationsOfKind(
          conflictReport,
          "wal-relation-arity-conflict"
        );
        expect(conflictHits.length).toBe(1);
        expect(conflictHits[0]?.subject).toBe(conflictRel);
        expect(conflictHits[0]?.proofValid).toBe(true);
        expect(
          formatWalRelationArityEvolutionHint({
            detail: conflictHits[0]?.detail ?? "",
            kind: "wal-relation-arity-conflict",
            subject: conflictRel,
          })
        ).toContain(conflictRel);

        // 5. Internal arity mismatch & missing mcp-repo guard fail closed with wal-relation-arity-guard
        yield* withTempWalDir(`lion-pol-arity-${seed}-`, (tmp) =>
          Effect.gen(function* () {
            writeBrokenWalGuardFixture(tmp, seed, missingToken);
            const guardReport = yield* evaluateWalArityPolicyAt(lion, tmp);
            const guardHits = violationsOfKind(
              guardReport,
              "wal-relation-arity-guard"
            );
            expect(guardHits.length).toBe(2);
            expect(guardHits.every((h) => h.proofValid)).toBe(true);
            expect(
              guardHits.some(
                (h) =>
                  h.subject === "packages/metrics/src/mcp-repo.ts" &&
                  h.detail.includes(missingToken)
              )
            ).toBe(true);
            expect(
              formatWalRelationArityEvolutionHint({
                detail: guardHits[0]?.detail ?? "",
                kind: "wal-relation-arity-guard",
                subject: guardHits[0]?.subject ?? "",
              })
            ).toContain(guardHits[0]?.subject ?? "");
          })
        );
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "locks every relation arity in policy/work-queue.json, policy/project-db.json, packages/agent/src/board-ontology.json, and packages/metrics/src/message-rules.json and catches mutations, cross-ontology conflicts, and internal mismatches",
    {
      delta: walDeltaArb,
      entryIdx: walEntryIdxArb,
      ontologyFile: walOntologyFileArb,
      seed: walSlugArb,
    },
    ({ delta, entryIdx, ontologyFile, seed }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const liveAudit = auditWalRelationArityEvolution(REPOSITORY);

        // Every relation declared in the targeted WAL ontology is locked in wal-relation-arity-evolution.json
        const ontologyEntries = liveAudit.entries.filter(
          (entry) => entry.file === ontologyFile
        );
        expect(ontologyEntries.length).toBeGreaterThan(0);
        const picked = ontologyEntries[entryIdx % ontologyEntries.length];
        expect(picked).toBeDefined();
        const relName = picked?.name ?? "work/task";
        const baseArity = picked?.arity ?? 5;
        const mutatedArity = baseArity + delta;

        yield* withTempWalDir(`lion-wal-ont-${seed}-`, (tmp) =>
          Effect.gen(function* () {
            // 1. Mutating any relation in any locked WAL ontology fails closed
            writeOntologyMutationFixture(
              tmp,
              ontologyFile,
              relName,
              mutatedArity,
              seed
            );
            const report = yield* evaluateWalArityPolicyAt(lion, tmp);
            const mutHits = violationsOfKind(
              report,
              "wal-relation-arity-mutation"
            );
            expect(mutHits.length).toBe(1);
            expect(mutHits[0]?.subject).toBe(relName);
            expect(mutHits[0]?.detail).toContain(ontologyFile);
            expect(mutHits[0]?.proofValid).toBe(true);

            const guardHits = violationsOfKind(
              report,
              "wal-relation-arity-guard"
            );
            expect(guardHits.length).toBe(1);
            expect(guardHits[0]?.subject).toBe(ontologyFile);
            expect(guardHits[0]?.proofValid).toBe(true);

            // 2. Cross-ontology arity conflict between targeted ontology and peer ontology fails closed
            const sharedRel = `shared_wal_rel_${seed}`;
            writeCrossOntologyConflictFixture(
              tmp,
              ontologyFile,
              sharedRel,
              delta
            );
            const conflictReport = yield* evaluateWalArityPolicyAt(lion, tmp);
            const conflictHits = violationsOfKind(
              conflictReport,
              "wal-relation-arity-conflict"
            );
            expect(conflictHits.length).toBe(1);
            expect(conflictHits[0]?.subject).toBe(sharedRel);
            expect(conflictHits[0]?.proofValid).toBe(true);
          })
        );
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "locks every inline SESSION_MEMORY_PROGRAM and LEGACY_SUMMARY_SCHEMA relation arity from packages/metrics/src/mcp-repo.ts and catches mutations, cross-file conflicts, internal mismatches, and non-static initializers",
    {
      delta: walDeltaArb,
      entryIdx: walEntryIdxArb,
      schemaName: walInlineSchemaArb,
      seed: walSlugArb,
    },
    ({ delta, entryIdx, schemaName, seed }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const liveAudit = auditWalRelationArityEvolution(REPOSITORY);
        const inlineEntries = liveAudit.entries.filter(
          (entry) => entry.file === WAL_INLINE_MCP_REPO_FILE
        );
        expect(inlineEntries.length).toBe(13);

        const picked = inlineEntries[entryIdx % inlineEntries.length];
        expect(picked).toBeDefined();
        const relName = picked?.name ?? "session_task";
        const baseArity = picked?.arity ?? 3;
        const mutatedArity = baseArity + delta;
        const guardComment = `// ${REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS.join(" ")}\n`;

        yield* withTempWalDir(`lion-wal-inline-${seed}-`, (tmp) =>
          Effect.gen(function* () {
            mkdirSync(join(tmp, "packages/metrics/src"), { recursive: true });
            const mcpPath = join(tmp, WAL_INLINE_MCP_REPO_FILE);

            // 1. Mutating any locked inline relation arity + internal rule arity mismatch both fail closed
            writeFileSync(
              mcpPath,
              guardComment +
                formatInlineMcpRepoSchemaConst(schemaName, [
                  [
                    "relation",
                    relName,
                    makeWalCols(mutatedArity),
                    { key: ["c0"] },
                  ],
                  [
                    "rule",
                    [`derived_${seed}`, "?v0"],
                    [relName, ...makeWalVars(mutatedArity + 1)],
                  ],
                ]),
              "utf8"
            );
            const report = yield* evaluateWalArityPolicyAt(lion, tmp);
            const mutHits = violationsOfKind(
              report,
              "wal-relation-arity-mutation"
            );
            expect(mutHits.length).toBe(1);
            expect(mutHits[0]?.subject).toBe(relName);
            expect(mutHits[0]?.detail).toContain(WAL_INLINE_MCP_REPO_FILE);
            expect(mutHits[0]?.proofValid).toBe(true);

            const guardHits = violationsOfKind(
              report,
              "wal-relation-arity-guard"
            );
            expect(guardHits.length).toBe(1);
            expect(guardHits[0]?.subject).toBe(WAL_INLINE_MCP_REPO_FILE);
            expect(guardHits[0]?.proofValid).toBe(true);

            // 2. Cross-file arity conflict between inline mcp-repo.ts schema and policy/work-queue.json fails closed
            const sharedRel = `shared_inline_rel_${seed}`;
            mkdirSync(join(tmp, "policy"), { recursive: true });
            writeFileSync(
              mcpPath,
              guardComment +
                formatInlineMcpRepoSchemaConst(schemaName, [
                  ["relation", sharedRel, makeWalCols(2)],
                ]),
              "utf8"
            );
            writeFileSync(
              join(tmp, "policy/work-queue.json"),
              JSON.stringify([
                "begin",
                ["relation", sharedRel, makeWalCols(2 + delta)],
              ]),
              "utf8"
            );
            const conflictReport = yield* evaluateWalArityPolicyAt(lion, tmp);
            const conflictHits = violationsOfKind(
              conflictReport,
              "wal-relation-arity-conflict"
            );
            expect(conflictHits.length).toBe(1);
            expect(conflictHits[0]?.subject).toBe(sharedRel);
            expect(conflictHits[0]?.proofValid).toBe(true);

            // 3. Non-static initializer for SESSION_MEMORY_PROGRAM or LEGACY_SUMMARY_SCHEMA fails closed
            writeFileSync(
              mcpPath,
              `${guardComment}export const ${schemaName}: readonly unknown[] = makeDynamicSchema("${seed}");\n`,
              "utf8"
            );
            const nonStaticReport = yield* evaluateWalArityPolicyAt(lion, tmp);
            const nonStaticHits = violationsOfKind(
              nonStaticReport,
              "wal-relation-arity-guard"
            );
            expect(nonStaticHits.length).toBe(1);
            expect(nonStaticHits[0]?.subject).toBe(WAL_INLINE_MCP_REPO_FILE);
            expect(nonStaticHits[0]?.detail).toContain(schemaName);
            expect(nonStaticHits[0]?.proofValid).toBe(true);
          })
        );
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect(
    "verifies formal proofs and TLA+ behavioral model (invariant, injected-bug BMC counterexample, refinement, and wf liveness)",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const db = newDatabase(lion);
        const tlaProgram = JSON.parse(
          readFileSync(
            join(
              REPOSITORY,
              "packages/metrics/src/wal-schema-evolution-tla.lion.json"
            ),
            "utf8"
          )
        ) as unknown;
        const outcome = yield* evaluate(lion, tlaProgram, { database: db });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) {
          return;
        }
        const value = outcome.value as Record<string, unknown>;
        expect(value.arity_mismatch_cannot_commit_proved).toBe(true);
        expect(value.arity_mismatch_cannot_commit_valid).toBe(true);
        expect(value.additive_new_relation_allowed_proved).toBe(true);
        expect(value.additive_new_relation_allowed_valid).toBe(true);
        expect(value.arity_guard_overhead_bounds_valid).toBe(true);
        expect(value.safety_invariant_proved).toBe(true);
        expect(value.safety_invariant_valid).toBe(true);
        expect(value.injected_bug_bmc_caught).toBe(true);
        expect(Number(value.injected_bug_bmc_trace_len)).toBeGreaterThanOrEqual(
          2
        );
        expect(value.refines_proved).toBe(true);
        expect(value.refines_valid).toBe(true);
        expect(value.liveness_wf_proved).toBe(true);
        expect(value.liveness_wf_valid).toBe(true);
        expect(value.liveness_no_wf_proved).toBe(false);
      })
  );

  it.effect.prop(
    "locks every live WAL policy/ontology relation including agent_hook_schema_problem and rejects any arity mutation",
    {
      delta: walDeltaArb,
      seed: walSlugArb,
    },
    ({ delta, seed }) =>
      Effect.gen(function* () {
        const liveAudit = auditWalRelationArityEvolution(REPOSITORY);
        const lockedArities = readLockedPolicyRelationArities();

        const unlocked = liveAudit.entries.filter(
          (entry) => lockedArities.get(entry.name) !== entry.arity
        );
        expect(unlocked).toEqual([]);
        expect(lockedArities.get("agent_hook_schema_problem")).toBe(3);

        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateWalArityPolicy(lion, [
          [
            "live_policy_relation_arity",
            ["quote", "agent_hook_schema_problem"],
            3 + delta,
            ["quote", `policy/invariants/agent-hook-schema-${seed}.json`],
          ],
        ]);
        const hits = violationsOfKind(report, "wal-relation-arity-mutation");
        expect(hits.length).toBe(1);
        expect(hits[0]?.subject).toBe("agent_hook_schema_problem");
        expect(hits[0]?.proofValid).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );
});
