import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  collectSchemaRuleForms,
  planSchemaFormReconcile,
  SCHEMA_FORM_MANIFEST_RELATION,
} from "../mcp-repo.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { queryRows } from "../work-queue.ts";

const keyArb = Arbitrary.schema(
  Schema.Array(Schema.String.check(Schema.isPattern(/^[a-e]{1,2}$/)))
);
const modeArb = Arbitrary.schema(Schema.Literals(["b", "c", "d"]));

const allowOnly = (allowed: readonly string[]) => [
  "invariant",
  [
    "and",
    ["t/mode", "?m"],
    ...allowed.map((a) => ["not", ["=", "?m", ["quote", a]]]),
  ],
  { assert: "none" },
];
const ALIAS_RULE = ["rule", ["t/alias", "?m"], ["t/mode", "?m"]];

const writeOntology = (repoDir: string, forms: readonly unknown[]): void => {
  writeFileSync(
    join(repoDir, "policy/work-queue.json"),
    `${JSON.stringify([
      "begin",
      ["relation", "t/mode", ["mode"]],
      ["relation", "t/alias", ["mode"]],
      ...forms,
    ])}\n`,
    "utf8"
  );
};

const tryCommitMode = async (
  repoDir: string,
  storePath: string,
  mode: string
): Promise<boolean> => {
  const h = await openSharedQueueSession(repoDir, storePath, {
    forceDirect: true,
  });
  try {
    const res = await Effect.runPromise(
      Effect.result(h.session.commit(["fact", ["t/mode", ["quote", mode]]]))
    );
    return res._tag === "Success";
  } finally {
    h.close();
  }
};

describe("policy schema rule/invariant reconciliation on writer open", () => {
  it.prop(
    "planSchemaFormReconcile retracts exactly stored-not-declared and adds exactly declared-not-stored, so applying it yields the declared set",
    { desired: keyArb, stored: keyArb },
    ({ desired, stored }) => {
      const plan = planSchemaFormReconcile(desired, stored);
      const d = new Set(desired);
      const s = new Set(stored);
      expect(new Set(plan.toAdd)).toEqual(
        new Set([...d].filter((k) => !s.has(k)))
      );
      expect(new Set(plan.toRetract)).toEqual(
        new Set([...s].filter((k) => !d.has(k)))
      );
      const applied = new Set(
        [...s].filter((k) => !plan.toRetract.includes(k))
      );
      for (const k of plan.toAdd) {
        applied.add(k);
      }
      expect(applied).toEqual(d);
      expect(plan.toAdd.some((k) => plan.toRetract.includes(k))).toBe(false);
    }
  );

  it("collectSchemaRuleForms finds rules and invariants through begin blocks and form lists, and nothing else", () => {
    const inv = allowOnly(["a"]);
    const forms = collectSchemaRuleForms([
      ["begin", ["relation", "t/mode", ["mode"]], inv, ["fact", ["t/mode", 1]]],
      [ALIAS_RULE],
    ]);
    expect(forms).toEqual([inv, ALIAS_RULE]);
  });

  it.effect.prop(
    "an invariant or rule a policy file changes or drops is replaced in the stored DB on the next writer open, and a newly violated invariant is deferred without wedging the queue",
    { mode: modeArb },
    ({ mode }) =>
      Effect.promise(async () => {
        const repoDir = mkdtempSync(join(tmpdir(), "lion-schema-reconcile-"));
        const storePath = join(repoDir, "project.sqlite");
        try {
          mkdirSync(join(repoDir, "policy"), { recursive: true });

          // v1: only "a" allowed, plus a derived alias rule
          writeOntology(repoDir, [allowOnly(["a"]), ALIAS_RULE]);
          expect(await tryCommitMode(repoDir, storePath, "a")).toBe(true);
          expect(await tryCommitMode(repoDir, storePath, mode)).toBe(false);

          // v2: the file now allows `mode` too and drops the alias rule
          writeOntology(repoDir, [allowOnly(["a", mode])]);
          expect(await tryCommitMode(repoDir, storePath, mode)).toBe(true);
          expect(await tryCommitMode(repoDir, storePath, "zz")).toBe(false);

          const h = await openSharedQueueSession(repoDir, storePath, {
            forceDirect: true,
          });
          try {
            const alias = await queryRows(h.session, [
              "query",
              ["t/alias", "?m"],
            ]);
            expect(alias).toEqual([]);
            const manifest = await queryRows(h.session, [
              "query",
              [SCHEMA_FORM_MANIFEST_RELATION, "?form"],
            ]);
            const stored = manifest.map((r) => String(r.form));
            expect(stored).toContain(JSON.stringify(allowOnly(["a", mode])));
            expect(stored).not.toContain(JSON.stringify(allowOnly(["a"])));
            expect(stored).not.toContain(JSON.stringify(ALIAS_RULE));
          } finally {
            h.close();
          }

          // v3: tighten to only "a" while a `mode` row exists -> the stale v2
          // invariant is still retracted, the new one is deferred, writes keep working
          writeOntology(repoDir, [allowOnly(["a"])]);
          expect(await tryCommitMode(repoDir, storePath, "zz")).toBe(true);
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
