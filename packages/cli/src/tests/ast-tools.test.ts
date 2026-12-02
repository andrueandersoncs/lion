import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { extractHoles } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkCertificateFile,
  checkedEdit,
  extractDefinitions,
  finalizePendingEdit,
  findDefinitions,
  findReferences,
  installSkills,
  lookupDoc,
  mergeJsonAst,
  moveDefinition,
  renameSymbol,
  STDLIB_COSTS,
  verifyProgramFile,
  viewProgram,
} from "../ast-tools.ts";

const ident = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,7}$/))
);
const intBetween = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }))
  );

const OPTIONS = { arbitrary: { runs: 25 }, timeout: 30_000 };

describe("CLI structural AST tools, verification caching, and onboarding", () => {
  it.prop(
    "viewProgram supports levels 0/1/2, slice:Name, and hides proof/* forms unless --proofs is set",
    {
      a: ident,
      b: ident,
      c: ident,
      val: intBetween(1, 50),
    },
    ({ a, b, c, val }) => {
      const n1 = `f_${a}`;
      const n2 = `g_${b}`;
      const n3 = `h_${c}`;
      const prog = [
        "begin",
        ["define", n1, ["lambda", ["x"], ["number/add", "x", val]]],
        ["define", n2, ["lambda", ["x"], [n1, "x"]]],
        ["define", n3, val],
        [
          "proof/prove",
          ["not", ["exists", ["?x"], ["and", ["=", "?x", 1], ["=", "?x", 2]]]],
        ],
      ];
      const map0 = viewProgram(prog, { level: 0 });
      expect(map0).toContain(n1);
      expect(map0).toContain(n2);
      expect(map0).toContain("@");

      const slice = viewProgram(prog, { level: 0, select: `slice:${n1}` });
      expect(slice).toContain(n1);
      expect(slice).toContain(n2);
      expect(slice).not.toContain(n3);

      const iface1 = JSON.parse(viewProgram(prog, { level: 1 })) as unknown[];
      expect(iface1.length).toBe(4);

      const srcHidden = viewProgram(prog, { level: 2, proofs: false });
      expect(srcHidden).toContain("proof/hidden");
      expect(srcHidden).not.toContain('"exists"');
      const srcShown = viewProgram(prog, { level: 2, proofs: true });
      expect(srcShown).toContain('"exists"');
    },
    OPTIONS
  );

  it.prop(
    "renameSymbol renames free occurrences while preserving quoted strings and shadowed lambda parameters",
    {
      from: ident,
      to: ident,
    },
    ({ from, to }) => {
      const oldName = `sym_${from}`;
      const newName = `ren_${to}`;
      const prog = [
        "begin",
        ["define", oldName, 10],
        ["define", "quotedData", ["quote", [oldName]]],
        [
          "define",
          "shadowed",
          ["lambda", [oldName], ["number/add", oldName, 1]],
        ],
        ["number/add", oldName, 2],
      ];
      const renamed = renameSymbol(prog, oldName, newName) as unknown[];
      expect((renamed[1] as unknown[])[1]).toBe(newName);
      expect(renamed[2]).toEqual([
        "define",
        "quotedData",
        ["quote", [oldName]],
      ]);
      expect(renamed[3]).toEqual([
        "define",
        "shadowed",
        ["lambda", [oldName], ["number/add", oldName, 1]],
      ]);
      expect(renamed[4]).toEqual(["number/add", newName, 2]);
    },
    OPTIONS
  );

  it.prop(
    "moveDefinition transfers a top-level definition cleanly between two programs",
    {
      name: ident,
      val: intBetween(1, 100),
    },
    ({ name, val }) => {
      const defName = `fn_${name}`;
      const src = ["begin", ["define", defName, val], ["define", "keep", 1]];
      const dst = ["begin", ["define", "other", 2]];
      const moved = moveDefinition(src, defName, dst);
      expect(moved.ok).toBe(true);
      expect(
        extractDefinitions(moved.src).some((d) => d.name === defName)
      ).toBe(false);
      expect(
        extractDefinitions(moved.dst).some((d) => d.name === defName)
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "mergeJsonAst merges disjoint edits cleanly and turns conflicting nodes into typed func/hole conflict_N nodes",
    {
      k1: intBetween(1, 50),
      k2: intBetween(51, 100),
      k3: intBetween(101, 150),
    },
    ({ k1, k2, k3 }) => {
      const base = ["begin", ["define", "a", k1], ["define", "b", k1]];
      const ours = ["begin", ["define", "a", k2], ["define", "b", k1]];
      const theirs = ["begin", ["define", "a", k1], ["define", "b", k3]];
      const clean = mergeJsonAst(base, ours, theirs);
      expect(clean.ok).toBe(true);
      expect(clean.conflicts.length).toBe(0);
      expect(clean.merged).toEqual([
        "begin",
        ["define", "a", k2],
        ["define", "b", k3],
      ]);

      const conflict = mergeJsonAst(
        base,
        ["begin", ["define", "a", k2], ["define", "b", k1]],
        ["begin", ["define", "a", k3], ["define", "b", k1]]
      );
      expect(conflict.ok).toBe(false);
      expect(conflict.conflicts.length).toBe(1);
      const holes = extractHoles(conflict.merged);
      expect(holes.some((h) => h.kind === "conflict")).toBe(true);
    },
    OPTIONS
  );

  it.effect.prop(
    "checkedEdit rejects malformed edits into .lion/rejected/ without touching target, and supports --pending / done / abort",
    {
      name: ident,
      v: intBetween(1, 50),
    },
    ({ name, v }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(joinPath(tmpdir(), "lion-ast-edit-"));
        try {
          const fnName = `fn_${name}`;
          const file = joinPath(dir, "prog.json");
          const initial = [
            "begin",
            ["define", fnName, ["lambda", ["x"], ["number/add", "x", v]]],
            ["define", "caller", [fnName, 1]],
          ];
          const initialText = `${JSON.stringify(initial, null, 2)}\n`;
          writeFileSync(file, initialText, "utf8");

          // Invalid edit is rejected and archived in .lion/rejected/
          const bad = yield* checkedEdit(file, ["define", fnName, ["lambda"]], {
            cwd: dir,
          });
          expect(bad.ok).toBe(false);
          expect(bad.rejectedPath && existsSync(bad.rejectedPath)).toBe(true);
          expect(readFileSync(file, "utf8")).toBe(initialText);

          // Pending arity change converts broken call site into pending_1 hole
          const pending = yield* checkedEdit(
            file,
            [
              "define",
              fnName,
              ["lambda", ["x", "y"], ["number/add", "x", "y"]],
            ],
            { cwd: dir, pending: true }
          );
          expect(pending.ok).toBe(true);
          expect(pending.pendingHoles).toBe(1);

          // done fails while pending hole exists, abort restores original
          expect(finalizePendingEdit(dir, "done").ok).toBe(false);
          expect(finalizePendingEdit(dir, "abort").ok).toBe(true);
          expect(readFileSync(file, "utf8")).toBe(initialText);

          // findDefinitions and findReferences return hash-stamped AST pointers
          const defs = findDefinitions([file], fnName);
          expect(defs.length).toBe(1);
          expect(defs[0]?.location).toContain("@");
          const refs = findReferences([file], fnName);
          expect(refs.length).toBeGreaterThanOrEqual(2);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 }, timeout: 30_000 }
  );

  it.effect.prop(
    "verifyProgramFile caches verdicts across runs and writes verifiable release certificates",
    {
      name: ident,
      n: intBetween(1, 20),
    },
    ({ name, n }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(joinPath(tmpdir(), "lion-verify-"));
        try {
          const file = joinPath(dir, "app.json");
          const cacheDir = joinPath(dir, "cache");
          const certPath = joinPath(dir, "cert.json");
          const prog = [
            "begin",
            ["define", `val_${name}`, n],
            ["define", `dbl_${name}`, ["number/multiply", `val_${name}`, 2]],
          ];
          writeFileSync(file, `${JSON.stringify(prog, null, 2)}\n`, "utf8");

          const first = yield* verifyProgramFile(file, {
            cacheDir,
            certifyOut: certPath,
            requireProven: true,
          });
          expect(first.ok).toBe(true);
          expect(first.cacheHits).toBe(0);
          expect(existsSync(certPath)).toBe(true);

          const second = yield* verifyProgramFile(file, {
            cacheDir,
            requireProven: true,
          });
          expect(second.ok).toBe(true);
          expect(second.cacheHits).toBe(first.entries.length);

          expect(checkCertificateFile(certPath, file).valid).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 }, timeout: 30_000 }
  );

  it.effect.prop(
    "lookupDoc returns Cost: O(...) annotations, installSkills copies skills cleanly, and examples/learn-lion.json passes",
    {
      topic: Arbitrary.schema(
        Schema.Literals(Object.keys(STDLIB_COSTS) as [string, ...string[]])
      ),
    },
    ({ topic }) =>
      Effect.gen(function* () {
        const repoRoot = joinPath(import.meta.dirname, "..", "..", "..", "..");
        const doc = lookupDoc(topic, repoRoot);
        expect(doc).toContain("Cost:");

        const dir = mkdtempSync(joinPath(tmpdir(), "lion-skills-"));
        try {
          const installed = installSkills({ dir, repoRoot });
          expect(installed.length).toBeGreaterThanOrEqual(2);
          expect(installed.every((r) => r.status === "installed")).toBe(true);
          const second = installSkills({ dir, repoRoot });
          expect(second.every((r) => r.status === "up-to-date")).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }

        const onboarding = JSON.parse(
          readFileSync(
            joinPath(repoRoot, "examples", "learn-lion.json"),
            "utf8"
          )
        ) as LionExpressionType;
        const result = (yield* run(onboarding, stdlib)) as Record<
          string,
          unknown
        >;
        expect(result.allPassed).toBe(true);
      }),
    { arbitrary: { runs: 6 }, timeout: 30_000 }
  );
});
