/**
 * Shared property generators, WAL fixture builders, temp SQLite session helpers,
 * and policy evaluation wrappers for `policy-wal-relation-arity-evolution.test.ts`.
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
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import { SqliteObjectStore } from "../../../cli/src/storage.ts";
import type { Lion } from "../lion.ts";
import { openRepoBrain } from "../mcp-repo.ts";
import {
  collectWalRelationArityEvolutionAtoms,
  REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS,
} from "../policy/wal-relation-arity-evolution.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const SLUG_RE = /^[a-z][a-z0-9]{2,7}$/;

export const walSlugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);

export const walArityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 1 }))
);

export const walDeltaArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 3, minimum: 1 }))
);

export const walNonNegArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 0 }))
);

export const walEntryIdxArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 512, minimum: 0 }))
);

export const walOntologyFileArb = Arbitrary.schema(
  Schema.Literals([
    "policy/work-queue.json",
    "policy/project-db.json",
    "packages/agent/src/board-ontology.json",
    "packages/metrics/src/message-rules.json",
  ])
);

export const walInlineSchemaArb = Arbitrary.schema(
  Schema.Literals(["SESSION_MEMORY_PROGRAM", "LEGACY_SUMMARY_SCHEMA"])
);

export const walGuardTokenArb = Arbitrary.schema(
  Schema.Literals([
    "stripDeclaredAndIncompatibleForms",
    "filterCompatibleFactAtoms",
    "detectSchemaArityMismatches",
  ])
);

export const makeWalCols = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `c${i}`);

export const makeWalVars = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `?v${i}`);

export const makeWalVals = (count: number, seed: string): unknown[] =>
  Array.from({ length: count }, (_, i) => ["quote", `${seed}_${i}`]);

export const buildArityMismatchSchemaForms = (
  existingRel: string,
  freshRel: string,
  baseArity: number,
  mutatedArity: number,
  seed: string
): readonly unknown[] => [
  [
    "begin",
    ["relation", existingRel, makeWalCols(mutatedArity)],
    ["relation", freshRel, ["id", "note"]],
    [
      "rule",
      ["policy_violation", "mutated-kind", "?v0", "detail"],
      [existingRel, ...makeWalVars(mutatedArity)],
    ],
    [
      "rule",
      ["policy_violation", "nested-not-kind", "?v0", "detail"],
      ["not", [existingRel, ...makeWalVars(mutatedArity)]],
    ],
    [
      "rule",
      ["policy_violation", "compatible-kind", "?v0", "detail"],
      [existingRel, ...makeWalVars(baseArity)],
    ],
    [
      "rule",
      ["policy_violation", "quoted-mention-kind", "?id", "?note"],
      [freshRel, "?id", "?note"],
      ["=", "?note", ["quote", [existingRel, "quoted-not-a-call"]]],
    ],
    [
      "fact",
      [existingRel, ...makeWalVals(mutatedArity, seed)],
      [existingRel, ...makeWalVals(baseArity, seed)],
      [freshRel, ["quote", seed], ["quote", "ok"]],
    ],
  ],
];

export const formatInlineMcpRepoSchemaConst = (
  name: string,
  forms: readonly unknown[]
): string => {
  const payload =
    name === "SESSION_MEMORY_PROGRAM" ? ["begin", ...forms] : forms;
  const prefix = name === "SESSION_MEMORY_PROGRAM" ? "export const" : "const";
  return `${prefix} ${name}: readonly unknown[] = (${JSON.stringify(payload)} as readonly unknown[]);\n`;
};

export const readLockedPolicyRelationArities = (): Map<string, number> => {
  const invariantProgram = JSON.parse(
    readFileSync(
      join(REPOSITORY, "policy/invariants/wal-relation-arity-evolution.json"),
      "utf8"
    )
  ) as readonly unknown[];
  const lockedArities = new Map<string, number>();
  for (const form of invariantProgram) {
    if (Array.isArray(form) && form[0] === "fact") {
      for (const atom of form.slice(1)) {
        if (Array.isArray(atom) && atom[0] === "locked_policy_relation_arity") {
          const rawName = atom[1];
          const name =
            Array.isArray(rawName) && rawName[0] === "quote"
              ? String(rawName[1])
              : String(rawName);
          lockedArities.set(name, Number(atom[2]));
        }
      }
    }
  }
  return lockedArities;
};

export const withTempWalDir = <A, E, R>(
  prefix: string,
  body: (tmpRoot: string) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const tmpRoot = mkdtempSync(join(tmpdir(), prefix));
    try {
      return yield* body(tmpRoot);
    } finally {
      rmSync(tmpRoot, { force: true, recursive: true });
    }
  });

export const seedTempWalPolicyRepo = (
  tmpRoot: string,
  relName: string,
  initialArity: number,
  seed: string
): void => {
  mkdirSync(join(tmpRoot, "policy/friction"), { recursive: true });
  mkdirSync(join(tmpRoot, "policy/invariants"), { recursive: true });
  mkdirSync(join(tmpRoot, "history/notes"), { recursive: true });
  mkdirSync(join(tmpRoot, "research/steps"), { recursive: true });
  writeFileSync(
    join(tmpRoot, "policy/repo-invariants.json"),
    JSON.stringify(["begin", ["relation", "policy_violation", ["k", "s", "d"]]])
  );
  writeFileSync(
    join(tmpRoot, "policy/project-db.json"),
    readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
  );
  writeFileSync(
    join(tmpRoot, "policy/work-queue.json"),
    readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
  );
  writeFileSync(
    join(tmpRoot, `policy/invariants/custom-${seed}.json`),
    JSON.stringify([
      "begin",
      ["relation", relName, makeWalCols(initialArity)],
      [
        "rule",
        ["policy_violation", `kind-${seed}`, "?v0", "initial"],
        [relName, ...makeWalVars(initialArity)],
      ],
      ["fact", [relName, ...makeWalVals(initialArity, seed)]],
    ])
  );
};

export const mutateTempWalPolicyRepo = (
  tmpRoot: string,
  relName: string,
  freshRel: string,
  mutatedArity: number,
  seed: string
): void => {
  writeFileSync(
    join(tmpRoot, `policy/invariants/custom-${seed}.json`),
    JSON.stringify([
      "begin",
      ["relation", relName, makeWalCols(mutatedArity)],
      [
        "rule",
        ["policy_violation", `kind-${seed}`, "?v0", "mutated"],
        [relName, ...makeWalVars(mutatedArity)],
      ],
      ["fact", [relName, ...makeWalVals(mutatedArity, seed)]],
    ])
  );
  writeFileSync(
    join(tmpRoot, `policy/invariants/fresh-${seed}.json`),
    JSON.stringify([
      "begin",
      ["relation", freshRel, ["id"]],
      ["fact", [freshRel, ["quote", `fresh-${seed}`]]],
    ])
  );
};

type TempWalBrainSession = Effect.Success<ReturnType<typeof openRepoBrain>>;

export const withTempWalRepoBrain = <A, E, R>(
  dbPath: string,
  repoRoot: string,
  mode: "writer" | "replica" | "skip-refresh",
  body: (session: TempWalBrainSession) => Effect.Effect<A, E, R>
): Effect.Effect<A, E | unknown, R> =>
  Effect.gen(function* () {
    const sqlite = yield* SqliteObjectStore.open(dbPath);
    try {
      const journal = yield* openObjectStoreJournal(sqlite, "project-db/");
      const session = yield* openRepoBrain({
        fast: true,
        includeMessageRules: false,
        includePolicyFacts: false,
        mcpOptions:
          mode === "replica"
            ? { objectStoreJournal: journal, replica: true, store: journal }
            : { objectStoreJournal: journal, store: journal },
        ...(mode === "replica" ? { readOnly: true } : {}),
        repoRoot,
        ...(mode === "skip-refresh" ? { skipRefreshIfInitialized: true } : {}),
      });
      return yield* body(session);
    } finally {
      sqlite.close();
    }
  });

export const writeBrokenWalGuardFixture = (
  tmpRoot: string,
  seed: string,
  missingToken: string
): void => {
  mkdirSync(join(tmpRoot, "policy/invariants"), { recursive: true });
  mkdirSync(join(tmpRoot, "packages/metrics/src"), { recursive: true });
  writeFileSync(
    join(tmpRoot, `policy/invariants/broken-${seed}.json`),
    JSON.stringify([
      "begin",
      ["relation", `local_rel_${seed}`, ["a", "b"]],
      [
        "rule",
        ["policy_violation", "broken", "?a", "?b"],
        [`local_rel_${seed}`, "?a", "?b", "?extra"],
      ],
    ])
  );
  const partialTokens = REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS.filter(
    (t) => t !== missingToken
  ).join(" ");
  writeFileSync(
    join(tmpRoot, "packages/metrics/src/mcp-repo.ts"),
    `// ${seed} ${partialTokens}\n`,
    "utf8"
  );
};

export const writeOntologyMutationFixture = (
  tmpRoot: string,
  ontologyFile: string,
  relName: string,
  mutatedArity: number,
  seed: string
): void => {
  mkdirSync(join(tmpRoot, ontologyFile, ".."), { recursive: true });
  writeFileSync(
    join(tmpRoot, ontologyFile),
    JSON.stringify([
      "begin",
      ["relation", relName, makeWalCols(mutatedArity)],
      [
        "rule",
        [`derived_${seed}`, "?v0"],
        [relName, ...makeWalVars(mutatedArity + 1)],
      ],
    ])
  );
};

export const writeCrossOntologyConflictFixture = (
  tmpRoot: string,
  ontologyFile: string,
  sharedRel: string,
  delta: number
): void => {
  const peerOntology =
    ontologyFile === "policy/work-queue.json"
      ? "packages/metrics/src/message-rules.json"
      : "policy/work-queue.json";
  mkdirSync(join(tmpRoot, peerOntology, ".."), { recursive: true });
  writeFileSync(
    join(tmpRoot, ontologyFile),
    JSON.stringify(["begin", ["relation", sharedRel, makeWalCols(2)]])
  );
  writeFileSync(
    join(tmpRoot, peerOntology),
    JSON.stringify(["begin", ["relation", sharedRel, makeWalCols(2 + delta)]])
  );
};

export const evaluateWalArityPolicy = (
  lion: Lion,
  extraAtoms: readonly unknown[]
) => evaluateRepoPolicy(lion, policyProgram, emptyFacts({ extraAtoms }));

export const evaluateWalArityPolicyAt = (lion: Lion, repoRoot: string) =>
  evaluateWalArityPolicy(lion, collectWalRelationArityEvolutionAtoms(repoRoot));
