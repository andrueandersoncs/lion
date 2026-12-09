import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { cleanGitEnv, resolveGitCommonDir } from "../git-env.ts";
import { readResearchInbox } from "../ops-snapshot-readers.ts";
import { writeInboxItems } from "../ops-ui.ts";
import {
  canAdvanceTargetRefCasWithInboxMutation,
  mergeResearchInboxRecords,
  readMergedResearchInboxRecords,
  readRuntimeResearchInboxState,
  resolveResearchInboxItemSource,
  resolveSharedResearchInboxPath,
  SHARED_RESEARCH_INBOX_FILE,
  selectResearchInboxStorageKind,
  shouldTombstoneSeedInboxId,
  updateInboxLeadStatus,
} from "../research-execute-helpers.ts";
import { loadFrontierLocalData } from "../research-scout.ts";
import { resolveSharedResearchRunsDir } from "../research-self-review.ts";
import { reconcileZombieResearchRuns } from "../research-watchdog.ts";

const intRange = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{4,8}$/));

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const buildInboxRuntimeStorageTlaProgram = (initialSeedCount: number) => [
  "begin",
  [
    "define",
    "p_runtime_inbox_invariant",
    [
      "proof/invariant",
      {
        init: [
          "lambda",
          ["s"],
          [
            "and",
            ["=", ["object/get", "s", "seedDirty"], 0],
            ["=", ["object/get", "s", "mainWorktreeDirty"], 0],
            ["=", ["object/get", "s", "casDeadlocked"], 0],
            ["=", ["object/get", "s", "casPending"], 0],
            ["=", ["object/get", "s", "casSucceeded"], 0],
            ["=", ["object/get", "s", "runtimeAdded"], 0],
            ["=", ["object/get", "s", "runtimeWrites"], 0],
            ["=", ["object/get", "s", "tombstonedSeeds"], 0],
            ["=", ["object/get", "s", "seedItems"], initialSeedCount],
          ],
        ],
        invariant: [
          "lambda",
          ["s"],
          [
            "and",
            ["=", ["object/get", "s", "seedDirty"], 0],
            ["=", ["object/get", "s", "mainWorktreeDirty"], 0],
            ["=", ["object/get", "s", "casDeadlocked"], 0],
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "casPending"],
              0,
            ],
            ["number/lessThanOrEqualTo", ["object/get", "s", "casPending"], 1],
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "casSucceeded"],
              0,
            ],
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "runtimeAdded"],
              0,
            ],
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "runtimeWrites"],
              0,
            ],
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "tombstonedSeeds"],
              0,
            ],
            [
              "number/lessThanOrEqualTo",
              ["object/get", "s", "tombstonedSeeds"],
              ["object/get", "s", "seedItems"],
            ],
          ],
        ],
        next: [
          "lambda",
          ["s", "s2"],
          [
            "or",
            // Mission Control adds a runtime inbox lead in <git-common-dir>
            [
              "and",
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              [
                "=",
                ["object/get", "s2", "casPending"],
                ["object/get", "s", "casPending"],
              ],
              [
                "=",
                ["object/get", "s2", "casSucceeded"],
                ["object/get", "s", "casSucceeded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeAdded"],
                ["number/add", ["object/get", "s", "runtimeAdded"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["number/add", ["object/get", "s", "runtimeWrites"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "seedItems"],
                ["object/get", "s", "seedItems"],
              ],
              [
                "=",
                ["object/get", "s2", "tombstonedSeeds"],
                ["object/get", "s", "tombstonedSeeds"],
              ],
            ],
            // Mission Control removes an immutable seed lead via tombstone
            [
              "and",
              [
                "number/lessThan",
                ["object/get", "s", "tombstonedSeeds"],
                ["object/get", "s", "seedItems"],
              ],
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              [
                "=",
                ["object/get", "s2", "casPending"],
                ["object/get", "s", "casPending"],
              ],
              [
                "=",
                ["object/get", "s2", "casSucceeded"],
                ["object/get", "s", "casSucceeded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeAdded"],
                ["object/get", "s", "runtimeAdded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["number/add", ["object/get", "s", "runtimeWrites"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "seedItems"],
                ["object/get", "s", "seedItems"],
              ],
              [
                "=",
                ["object/get", "s2", "tombstonedSeeds"],
                ["number/add", ["object/get", "s", "tombstonedSeeds"], 1],
              ],
            ],
            // Research-runner / watchdog updates status, runId, qualityScore, branchName in runtime storage
            [
              "and",
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              [
                "=",
                ["object/get", "s2", "casPending"],
                ["object/get", "s", "casPending"],
              ],
              [
                "=",
                ["object/get", "s2", "casSucceeded"],
                ["object/get", "s", "casSucceeded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeAdded"],
                ["object/get", "s", "runtimeAdded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["number/add", ["object/get", "s", "runtimeWrites"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "seedItems"],
                ["object/get", "s", "seedItems"],
              ],
              [
                "=",
                ["object/get", "s2", "tombstonedSeeds"],
                ["object/get", "s", "tombstonedSeeds"],
              ],
            ],
            // Merge-queue requests advanceTargetRefCas on main
            [
              "and",
              ["=", ["object/get", "s", "casPending"], 0],
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              ["=", ["object/get", "s2", "casPending"], 1],
              [
                "=",
                ["object/get", "s2", "casSucceeded"],
                ["object/get", "s", "casSucceeded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeAdded"],
                ["object/get", "s", "runtimeAdded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["object/get", "s", "runtimeWrites"],
              ],
              [
                "=",
                ["object/get", "s2", "seedItems"],
                ["object/get", "s", "seedItems"],
              ],
              [
                "=",
                ["object/get", "s2", "tombstonedSeeds"],
                ["object/get", "s", "tombstonedSeeds"],
              ],
            ],
            // Merge-queue completes advanceTargetRefCas cleanly when mainWorktreeDirty = 0
            [
              "and",
              ["=", ["object/get", "s", "casPending"], 1],
              ["=", ["object/get", "s", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "mainWorktreeDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              ["=", ["object/get", "s2", "casPending"], 0],
              [
                "=",
                ["object/get", "s2", "casSucceeded"],
                ["number/add", ["object/get", "s", "casSucceeded"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeAdded"],
                ["object/get", "s", "runtimeAdded"],
              ],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["object/get", "s", "runtimeWrites"],
              ],
              [
                "=",
                ["object/get", "s2", "seedItems"],
                ["object/get", "s", "seedItems"],
              ],
              [
                "=",
                ["object/get", "s2", "tombstonedSeeds"],
                ["object/get", "s", "tombstonedSeeds"],
              ],
            ],
          ],
        ],
        vars: {
          casDeadlocked: "value/integer?",
          casPending: "value/integer?",
          casSucceeded: "value/integer?",
          mainWorktreeDirty: "value/integer?",
          runtimeAdded: "value/integer?",
          runtimeWrites: "value/integer?",
          seedDirty: "value/integer?",
          seedItems: "value/integer?",
          tombstonedSeeds: "value/integer?",
        },
      },
    ],
  ],
  [
    "define",
    "p_runtime_inbox_bmc_safe",
    [
      "proof/bmc",
      {
        bound: 6,
        init: [
          "lambda",
          ["s"],
          [
            "and",
            ["=", ["object/get", "s", "seedDirty"], 0],
            ["=", ["object/get", "s", "casDeadlocked"], 0],
            ["=", ["object/get", "s", "runtimeWrites"], 0],
          ],
        ],
        next: [
          "lambda",
          ["s", "s2"],
          [
            "or",
            [
              "and",
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["number/add", ["object/get", "s", "runtimeWrites"], 1],
              ],
            ],
            [
              "and",
              ["=", ["object/get", "s", "seedDirty"], 0],
              ["=", ["object/get", "s2", "seedDirty"], 0],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
              [
                "=",
                ["object/get", "s2", "runtimeWrites"],
                ["object/get", "s", "runtimeWrites"],
              ],
            ],
          ],
        ],
        property: [
          "lambda",
          ["s"],
          [
            "and",
            ["=", ["object/get", "s", "seedDirty"], 0],
            ["=", ["object/get", "s", "casDeadlocked"], 0],
          ],
        ],
        vars: {
          casDeadlocked: "value/integer?",
          runtimeWrites: "value/integer?",
          seedDirty: "value/integer?",
        },
      },
    ],
  ],
  [
    "define",
    "p_legacy_tracked_inbox_deadlock_bmc",
    [
      "proof/bmc",
      {
        bound: 4,
        init: [
          "lambda",
          ["s"],
          [
            "and",
            ["=", ["object/get", "s", "seedDirty"], 0],
            ["=", ["object/get", "s", "casDeadlocked"], 0],
          ],
        ],
        next: [
          "lambda",
          ["s", "s2"],
          [
            "or",
            // Legacy bug: mutating git-tracked research/inbox.json dirties main worktree
            [
              "and",
              ["=", ["object/get", "s", "seedDirty"], 0],
              ["=", ["object/get", "s2", "seedDirty"], 1],
              ["=", ["object/get", "s2", "casDeadlocked"], 0],
            ],
            // Merge-queue advanceTargetRefCas deadlocks on dirty tracked research/inbox.json
            [
              "and",
              ["=", ["object/get", "s", "seedDirty"], 1],
              ["=", ["object/get", "s2", "seedDirty"], 1],
              ["=", ["object/get", "s2", "casDeadlocked"], 1],
            ],
          ],
        ],
        property: [
          "lambda",
          ["s"],
          ["=", ["object/get", "s", "casDeadlocked"], 0],
        ],
        vars: {
          casDeadlocked: "value/integer?",
          seedDirty: "value/integer?",
        },
      },
    ],
  ],
  [
    "define",
    "cas_liveness_step",
    [
      "lambda",
      ["s", "action"],
      [
        "cond",
        [["=", "action", ["quote", "stutter"]], "s"],
        [
          [
            "and",
            ["=", "action", ["quote", "mutate_runtime_inbox"]],
            ["number/lessThan", ["object/get", "s", "runtimeOps"], 2],
          ],
          {
            casDone: ["object/get", "s", "casDone"],
            casPending: ["object/get", "s", "casPending"],
            mainDirty: 0,
            runtimeOps: ["number/add", ["object/get", "s", "runtimeOps"], 1],
          },
        ],
        [
          [
            "and",
            ["=", "action", ["quote", "cas_advance"]],
            ["=", ["object/get", "s", "casPending"], 1],
            ["=", ["object/get", "s", "mainDirty"], 0],
          ],
          {
            casDone: 1,
            casPending: 0,
            mainDirty: 0,
            runtimeOps: ["object/get", "s", "runtimeOps"],
          },
        ],
        ["else", null],
      ],
    ],
  ],
  [
    "define",
    "p_cas_progress_liveness",
    [
      "proof/liveness",
      {
        actions: [
          "array/make",
          ["quote", "stutter"],
          ["quote", "mutate_runtime_inbox"],
          ["quote", "cas_advance"],
        ],
        init: [
          "array/make",
          { casDone: 0, casPending: 1, mainDirty: 0, runtimeOps: 0 },
        ],
        p: ["lambda", ["s"], ["=", ["object/get", "s", "casPending"], 1]],
        q: ["lambda", ["s"], ["=", ["object/get", "s", "casDone"], 1]],
        step: "cas_liveness_step",
        wf: ["array/make", ["quote", "cas_advance"]],
      },
    ],
  ],
  {
    bmcSafeHolds: ["object/get", "p_runtime_inbox_bmc_safe", "proved"],
    bmcSafeValid: ["proof/valid?", "p_runtime_inbox_bmc_safe"],
    invHolds: ["object/get", "p_runtime_inbox_invariant", "proved"],
    invValid: ["proof/valid?", "p_runtime_inbox_invariant"],
    legacyDeadlockCaught: [
      "boolean/not",
      ["object/get", "p_legacy_tracked_inbox_deadlock_bmc", "proved"],
    ],
    legacyDeadlockTraceLen: [
      "array/length",
      [
        "object/get",
        "p_legacy_tracked_inbox_deadlock_bmc",
        "trace",
        ["array/make"],
      ],
    ],
    livenessHolds: ["object/get", "p_cas_progress_liveness", "holds"],
    livenessValid: ["proof/valid?", "p_cas_progress_liveness"],
  },
];

describe("untracked shared runtime research inbox storage (<git-common-dir>)", () => {
  it.prop(
    "verified inbox storage/merge kernel enforces untracked routing, tombstone non-resurrection, runtime override precedence, and CAS safety",
    {
      hasCommonDir: Schema.Boolean,
      inNext: Schema.Boolean,
      inRuntime: Schema.Boolean,
      inSeed: Schema.Boolean,
      isTombstoned: Schema.Boolean,
      otherDirtyFiles: intRange(-2, 5),
      runtimeInCommonDir: Schema.Boolean,
      seedCount: intRange(0, 6),
      wasTombstoned: Schema.Boolean,
      writesTrackedSeed: Schema.Boolean,
    },
    ({
      hasCommonDir,
      inNext,
      inRuntime,
      inSeed,
      isTombstoned,
      otherDirtyFiles,
      runtimeInCommonDir,
      seedCount,
      wasTombstoned,
      writesTrackedSeed,
    }) => {
      // 1. Storage target never routes to git_tracked_seed
      const target = selectResearchInboxStorageKind(hasCommonDir);
      expect(target).toBe(hasCommonDir ? "git_common_dir" : "local_cache");

      // 2. Seed vs runtime vs tombstone provenance algebra
      const source = resolveResearchInboxItemSource(
        inSeed,
        inRuntime,
        isTombstoned
      );
      if (isTombstoned) {
        expect(source).toBe("absent");
      } else if (inSeed && inRuntime) {
        expect(source).toBe("runtime_override");
      } else if (inRuntime) {
        expect(source).toBe("runtime_added");
      } else if (inSeed) {
        expect(source).toBe("seed_only");
      } else {
        expect(source).toBe("absent");
      }

      // 3. Tombstone write rule prevents seed resurrection and clears on re-add
      const nextTomb = shouldTombstoneSeedInboxId(
        inSeed,
        inNext,
        wasTombstoned
      );
      if (inNext) {
        expect(nextTomb).toBe(false);
      } else if (inSeed) {
        expect(nextTomb).toBe(true);
        expect(resolveResearchInboxItemSource(true, false, nextTomb)).toBe(
          "absent"
        );
      } else {
        expect(nextTomb).toBe(wasTombstoned);
      }

      // 4. Merge-queue CAS non-blocking predicate
      expect(
        canAdvanceTargetRefCasWithInboxMutation(
          writesTrackedSeed,
          runtimeInCommonDir,
          otherDirtyFiles
        )
      ).toBe(!writesTrackedSeed && runtimeInCommonDir && otherDirtyFiles <= 0);

      // 5. Concrete mergeResearchInboxRecords preserves unique IDs, applies overrides, suppresses tombstones, and appends runtime additions
      const seeds = Array.from({ length: seedCount }, (_, i) => ({
        id: `seed-${i}`,
        status: "queued",
        title: `Seed ${i}`,
        url: `https://example.org/seed/${i}`,
      }));
      const removedIds = seedCount > 0 ? ["seed-0"] : [];
      const runtimeOverrides =
        seedCount > 1
          ? [
              {
                branchName: "research/auto/20261208-seed-1",
                id: "seed-1",
                qualityScore: "12/12",
                runId: "seed-1",
                status: "landed",
                title: "Seed 1 Updated",
                url: "https://example.org/seed/1",
              },
            ]
          : [];
      const runtimeAdded = [
        {
          id: "rt-added-1",
          status: "pending",
          title: "Runtime Added Lead",
          url: "https://example.org/runtime/1",
        },
      ];
      const merged = mergeResearchInboxRecords(
        seeds,
        [...runtimeOverrides, ...runtimeAdded],
        removedIds
      );
      const ids = merged.map((it) => String(it.id));
      expect(new Set(ids).size).toBe(ids.length);
      if (seedCount > 0) {
        expect(ids).not.toContain("seed-0");
      }
      if (seedCount > 1) {
        const s1 = merged.find((it) => it.id === "seed-1");
        expect(s1?.status).toBe("landed");
        expect(s1?.qualityScore).toBe("12/12");
        expect(s1?.branchName).toBe("research/auto/20261208-seed-1");
      }
      expect(ids).toContain("rt-added-1");
    }
  );

  it.effect.prop(
    "shared <git-common-dir> runtime inbox shares additions, status/runId/qualityScore/branchName updates, tombstones, and zombie recovery across worktrees without dirtying main or blocking ref advances",
    { slug: slugArb },
    ({ slug }) =>
      Effect.sync(() => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-inbox-rt-${slug}-`));
        const mainRepo = join(tmp, "main-repo");
        const linkedWt = join(tmp, "linked-wt");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", mainRepo]);
          git(mainRepo, ["config", "user.email", "test@lion.dev"]);
          git(mainRepo, ["config", "user.name", "Lion Test"]);
          mkdirSync(join(mainRepo, "research"), { recursive: true });

          const seedPath = join(mainRepo, "research/inbox.json");
          writeFileSync(join(mainRepo, ".gitignore"), ".cache/\n", "utf8");
          const initialSeedText = `${JSON.stringify(
            {
              description: "Immutable seed inbox",
              items: [
                {
                  addedAt: "2026-12-08T00:00:00.000Z",
                  domain: "formal_methods",
                  id: `seed-keep-${slug}`,
                  level: "system",
                  notes: "seed keep",
                  status: "queued",
                  title: `Seed Keep ${slug}`,
                  url: `https://example.org/seed-keep/${slug}`,
                },
                {
                  addedAt: "2026-12-08T00:01:00.000Z",
                  domain: "pl_compilers",
                  id: `seed-drop-${slug}`,
                  level: "system",
                  notes: "seed drop",
                  status: "queued",
                  title: `Seed Drop ${slug}`,
                  url: `https://example.org/seed-drop/${slug}`,
                },
              ],
              version: 1,
            },
            null,
            2
          )}\n`;
          writeFileSync(seedPath, initialSeedText, "utf8");
          git(mainRepo, ["add", "-A"]);
          git(mainRepo, ["commit", "-m", "init seed inbox"]);
          git(mainRepo, [
            "worktree",
            "add",
            "-b",
            `worker/test-${slug}`,
            linkedWt,
            "main",
          ]);

          // 1. Main checkout and linked worktree resolve to the EXACT same <git-common-dir>/lion-research-inbox.json
          const commonDir = resolveGitCommonDir(mainRepo);
          expect(commonDir).toBeDefined();
          const mainRuntimePath = resolveSharedResearchInboxPath(mainRepo);
          const wtRuntimePath = resolveSharedResearchInboxPath(linkedWt);
          expect(mainRuntimePath).toBe(wtRuntimePath);
          expect(mainRuntimePath).toBe(
            join(commonDir ?? "", SHARED_RESEARCH_INBOX_FILE)
          );

          // 2. Mission Control adds a runtime lead and removes seed-drop from mainRepo
          const initial = readResearchInbox(mainRepo);
          expect(initial.map((i) => i.id)).toEqual([
            `seed-keep-${slug}`,
            `seed-drop-${slug}`,
          ]);
          const addedId = `rt-add-${slug}`;
          const nextItems = [
            ...initial.filter((i) => i.id !== `seed-drop-${slug}`),
            {
              addedAt: "2026-12-08T01:00:00.000Z",
              domain: "ai_agents_neurosymbolic",
              id: addedId,
              level: "system",
              notes: "Added in Mission Control",
              status: "pending",
              title: `Runtime Added ${slug}`,
              url: `https://example.org/rt-add/${slug}`,
            },
          ];
          writeInboxItems(mainRepo, nextItems);

          // Runtime state is persisted under <git-common-dir>, NEVER in research/inbox.json
          expect(existsSync(mainRuntimePath)).toBe(true);
          expect(readFileSync(seedPath, "utf8")).toBe(initialSeedText);
          expect(git(mainRepo, ["status", "--porcelain"])).toBe("");
          expect(git(linkedWt, ["status", "--porcelain"])).toBe("");

          // Tombstone recorded and visible from BOTH mainRepo and linkedWt
          const rtState = readRuntimeResearchInboxState(linkedWt);
          expect(rtState.removedIds).toContain(`seed-drop-${slug}`);
          const wtItems = readResearchInbox(linkedWt);
          expect(wtItems.map((i) => i.id)).toEqual([
            `seed-keep-${slug}`,
            addedId,
          ]);

          // 3. Research runner updates status/runId/qualityScore/branchName from linkedWt
          const branchName = `research/auto/20261208-${slug}`;
          updateInboxLeadStatus(
            linkedWt,
            `seed-keep-${slug}`,
            `https://example.org/seed-keep/${slug}`,
            {
              abstract: "",
              arxivId: "",
              authors: "",
              categories: "",
              domain: "formal_methods",
              htmlUrl: `https://example.org/seed-keep/${slug}`,
              level: "system",
              publishedCompact: "20261208",
              slug: `run-${slug}`,
              title: `Seed Keep Hydrated ${slug}`,
              url: `https://example.org/seed-keep/${slug}`,
            },
            "running",
            branchName,
            "9/12"
          );
          expect(readFileSync(seedPath, "utf8")).toBe(initialSeedText);
          expect(git(mainRepo, ["status", "--porcelain"])).toBe("");
          expect(git(linkedWt, ["status", "--porcelain"])).toBe("");

          const mainSeenRunning = readResearchInbox(mainRepo).find(
            (i) => i.id === `seed-keep-${slug}`
          );
          expect(mainSeenRunning?.status).toBe("running");
          expect(mainSeenRunning?.branchName).toBe(branchName);
          expect(mainSeenRunning?.runId).toBe(`run-${slug}`);
          expect(mainSeenRunning?.qualityScore).toBe("9/12");

          // research-scout loadFrontierLocalData skips running lead and includes runtime-added lead
          const scoutData = loadFrontierLocalData(mainRepo);
          expect(scoutData.leads.some((l) => l.id === addedId)).toBe(true);
          expect(
            scoutData.leads.some((l) => l.id === `seed-keep-${slug}`)
          ).toBe(false);
          expect(
            scoutData.leads.some((l) => l.id === `seed-drop-${slug}`)
          ).toBe(false);

          // 4. Watchdog recovers zombie run -> transitions seed-keep back to retrying in runtime storage only
          const runsDir = resolveSharedResearchRunsDir(mainRepo, storePath);
          mkdirSync(runsDir, { recursive: true });
          const zombieRunId = `20261208-${slug}`;
          writeFileSync(
            join(runsDir, `${zombieRunId}.json`),
            JSON.stringify(
              {
                branchName,
                domain: "formal_methods",
                id: zombieRunId,
                leadId: `seed-keep-${slug}`,
                level: "system",
                ok: false,
                phase: "agent",
                pid: 999_999,
                slug: `run-${slug}`,
                startedAt: "2026-12-08T01:00:00.000Z",
                updatedAt: "2026-12-08T01:00:00.000Z",
                url: `https://example.org/seed-keep/${slug}`,
              },
              null,
              2
            ),
            "utf8"
          );
          const wd = reconcileZombieResearchRuns(
            mainRepo,
            storePath,
            Date.now(),
            () => false
          );
          expect(wd.recoveredRuns).toContain(zombieRunId);
          expect(readFileSync(seedPath, "utf8")).toBe(initialSeedText);
          expect(git(mainRepo, ["status", "--porcelain"])).toBe("");
          const recoveredItem = readResearchInbox(linkedWt).find(
            (i) => i.id === `seed-keep-${slug}`
          );
          expect(recoveredItem?.status).toBe("retrying");
          expect(recoveredItem?.retryCount).toBe(1);

          // 5. Advancing main (simulating merge-queue advanceTargetRefCas + new seed commit) succeeds cleanly without dirty-tree conflict
          const headBefore = git(mainRepo, ["rev-parse", "main"]);
          git(linkedWt, ["checkout", "-B", `merge-advance-${slug}`, "main"]);
          const expandedSeed = JSON.parse(initialSeedText) as {
            readonly description: string;
            readonly items: Record<string, unknown>[];
            readonly version: number;
          };
          expandedSeed.items.push({
            addedAt: "2026-12-08T02:00:00.000Z",
            domain: "pl_compilers",
            id: `seed-new-${slug}`,
            level: "system",
            notes: "newly committed seed",
            status: "queued",
            title: `Seed New ${slug}`,
            url: `https://example.org/seed-new/${slug}`,
          });
          writeFileSync(
            join(linkedWt, "research/inbox.json"),
            `${JSON.stringify(expandedSeed, null, 2)}\n`,
            "utf8"
          );
          git(linkedWt, ["add", "research/inbox.json"]);
          git(linkedWt, ["commit", "-m", "add new immutable seed lead"]);
          const nextSha = git(linkedWt, ["rev-parse", "HEAD"]);

          // Clean fast-forward / CAS advance on main succeeds with zero dirty-file conflict!
          git(mainRepo, ["merge", "--ff-only", nextSha]);
          expect(git(mainRepo, ["rev-parse", "main"])).toBe(nextSha);
          expect(git(mainRepo, ["rev-parse", "main"])).not.toBe(headBefore);
          expect(git(mainRepo, ["status", "--porcelain"])).toBe("");

          // Newly committed seed automatically appears while tombstone, runtime override, and runtime addition are all preserved!
          const afterAdvance = readMergedResearchInboxRecords(mainRepo);
          const afterIds = afterAdvance.map((i) => String(i.id));
          expect(afterIds).toEqual([
            `seed-keep-${slug}`,
            `seed-new-${slug}`,
            addedId,
          ]);
          expect(
            afterAdvance.find((i) => i.id === `seed-keep-${slug}`)?.status
          ).toBe("retrying");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "TLA+ model check (proof/invariant, positive & negative proof/bmc, and proof/liveness) proves zero main-worktree dirtying and deadlock-free advanceTargetRefCas",
    { initialSeedCount: intRange(0, 8) },
    ({ initialSeedCount }) => {
      const db = new LogicDatabase();
      const prog = buildInboxRuntimeStorageTlaProgram(initialSeedCount);
      const res = Effect.runSync(
        run(prog as never, stdlib, { database: db })
      ) as {
        readonly bmcSafeHolds: boolean;
        readonly bmcSafeValid: boolean;
        readonly invHolds: boolean;
        readonly invValid: boolean;
        readonly legacyDeadlockCaught: boolean;
        readonly legacyDeadlockTraceLen: number;
        readonly livenessHolds: boolean;
        readonly livenessValid: boolean;
      };

      expect(res.invHolds).toBe(true);
      expect(res.invValid).toBe(true);
      expect(res.bmcSafeHolds).toBe(true);
      expect(res.bmcSafeValid).toBe(true);
      expect(res.legacyDeadlockCaught).toBe(true);
      expect(res.legacyDeadlockTraceLen).toBeGreaterThan(0);
      expect(res.livenessHolds).toBe(true);
      expect(res.livenessValid).toBe(true);
    },
    { arbitrary: { runs: 4 } }
  );
});
