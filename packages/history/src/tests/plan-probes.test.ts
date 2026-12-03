import { tmpdir } from "node:os";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  evaluatePlan,
  findAtRiskProbes,
  findDirectAtRiskProbes,
  findUnquotedProbeBindingErrors,
  formatPlanReport,
  PROBE_ALIAS_SUGGESTIONS,
  PROBE_BUILTIN_CHEATSHEET,
  parseAtRiskArgs,
  probeFailureHint,
  probePathsOf,
} from "../plan.ts";
import type { Probe } from "../probes.ts";
import type { Notes } from "../record.ts";
import {
  globBaseDir,
  REPO_PATH_OPS,
  REPO_READ_OPS,
  repositoryFunctions,
} from "../repo.ts";

const LESSON_ID_RE = /^[a-z][a-z0-9-]{2,10}$/;
const flagArb = Arbitrary.schema(Schema.Boolean);

describe("plan probe lints, diagnostics, and at-risk path analysis", () => {
  it.prop(
    "findUnquotedProbeBindingErrors flags unquoted non-string env bindings inside string ops while allowing quoted literals and shadowed locals",
    {
      envSymbol: Arbitrary.schema(
        Schema.Literals([
          "repo/includes-normalized?",
          "repo/includes-tokens?",
          "string/includes",
          "number/add",
        ])
      ),
      op: Arbitrary.schema(
        Schema.Literals([
          "string/includes",
          "repo/includes-normalized?",
          "string/startsWith",
        ])
      ),
      quoted: flagArb,
      shadowed: flagArb,
    },
    ({ envSymbol, op, quoted, shadowed }) => {
      const env: Record<string, unknown> = {
        [envSymbol]: () => true,
        plainText: "ok",
      };
      const arg = quoted ? ["quote", envSymbol] : envSymbol;
      const program = shadowed
        ? ["begin", ["define", envSymbol, ["quote", "local"]], [op, "src", arg]]
        : ["begin", ["define", "src", ["quote", "hello"]], [op, "src", arg]];
      const probe: Probe = {
        area: "record",
        case: "lint-binding-case",
        program,
      };
      const errors = findUnquotedProbeBindingErrors([probe], env);
      const shouldFlag = !(quoted || shadowed);
      expect(errors.length === 1).toBe(shouldFlag);
      if (shouldFlag) {
        expect(errors[0]).toContain(`["quote", "${envSymbol}"]`);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "findUnquotedProbeBindingErrors scans cond test clauses across all string-arg builtins",
    {
      envSymbol: Arbitrary.schema(
        Schema.Literals(["object/get", "repo/read", "string/includes"])
      ),
      op: Arbitrary.schema(
        Schema.Literals([
          "string/includes",
          "string/indexOf",
          "string/split",
          "string/matches?",
        ])
      ),
      quoted: flagArb,
    },
    ({ envSymbol, op, quoted }) => {
      const env: Record<string, unknown> = {
        [envSymbol]: () => true,
      };
      const arg = quoted ? ["quote", envSymbol] : envSymbol;
      const probe: Probe = {
        area: "record",
        case: "cond-test-clause-lint",
        program: [
          "begin",
          ["define", "src", ["quote", "sample"]],
          [
            "cond",
            [
              ["and", [op, "src", arg]],
              ["quote", "supported"],
            ],
            ["else", ["quote", "missing"]],
          ],
        ],
      };
      const errors = findUnquotedProbeBindingErrors([probe], env);
      expect(errors.length === 1).toBe(!quoted);
      if (!quoted) {
        expect(errors[0]).toContain(`["quote", "${envSymbol}"]`);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "surfaces runtime probe error lines and literal-substring string/includes hints on failing probes in evaluatePlan and formatPlanReport",
    {
      badFn: Arbitrary.schema(
        Schema.Literals(["missing-fn-a", "missing-fn-b", "nope/op"])
      ),
      usesRegex: flagArb,
    },
    ({ badFn, usesRegex }) =>
      Effect.gen(function* () {
        const prose = "The plan surfaces probe error lines and regex hints.";
        const notes: Notes = {
          claims: [
            {
              quote: prose,
              says: {
                area: "record",
                because: "test fixture records a decision",
                chose: "surface-probe-hints",
                decision: "probe-hint-decision",
                over: ["hide-probe-hints"],
              },
            },
            {
              quote: prose,
              says: {
                area: "record",
                behavior: "err-probe-case",
                is: "works",
              },
            },
          ],
          context: prose,
          decision: prose,
          title: "Probe hint test",
        };
        const errProbe: Probe = {
          area: "record",
          case: "err-probe-case",
          program: [badFn, 1],
        };
        const report = yield* evaluatePlan(notes, [errProbe]);
        expect(report.complete).toBe(false);
        expect(report.pending).toHaveLength(1);
        expect(report.pending[0]?.actual).toBe("error");
        expect(report.pending[0]?.hint).toContain("error:");
        expect(formatPlanReport("probe-hint-test", report)).toContain(
          "hint: error:"
        );

        const fileProbe: Probe = {
          area: "record",
          case: "file-probe-case",
          program: [
            "begin",
            ["define", "txt", ["repo/read", ".gitattributes"]],
            [
              usesRegex ? "string/matches?" : "string/includes",
              "txt",
              ["quote", "policy/friction.json"],
            ],
          ],
        };
        const hint = probeFailureHint(fileProbe, "missing");
        if (usesRegex) {
          expect(hint).toContain("string/includes");
        } else {
          expect(hint).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "probeFailureHint maps every PROBE_ALIAS_SUGGESTIONS mistake to its canonical stdlib builtin, hints variadic and/or on binary arity errors, and appends PROBE_BUILTIN_CHEATSHEET on generic unbound names",
    {
      aliasKey: Arbitrary.schema(
        Schema.Literals(
          Object.keys(PROBE_ALIAS_SUGGESTIONS) as [string, ...string[]]
        )
      ),
      boolOp: Arbitrary.schema(Schema.Literals(["boolean/and", "boolean/or"])),
    },
    ({ aliasKey, boolOp }) => {
      const replacement = PROBE_ALIAS_SUGGESTIONS[aliasKey];
      const aliasProbe: Probe = {
        area: "record",
        case: "alias-case",
        program: ["begin", [aliasKey, 1, 2]],
      };
      const aliasHint = probeFailureHint(
        aliasProbe,
        "error",
        `error: Nothing is bound to "${aliasKey}".`
      );
      expect(aliasHint).toContain(replacement);
      expect(aliasHint).toContain(aliasKey);

      const quotedProbe: Probe = {
        area: "record",
        case: "quoted-case",
        program: ["begin", ["quote", [aliasKey, 1, 2]], ["foo/missing", 1]],
      };
      const genericHint = probeFailureHint(
        quotedProbe,
        "error",
        'error: Nothing is bound to "foo/missing".'
      );
      expect(genericHint).toContain(PROBE_BUILTIN_CHEATSHEET);

      const arityProbe: Probe = {
        area: "record",
        case: "arity-case",
        program: [boolOp, true, true, true],
      };
      const arityHint = probeFailureHint(
        arityProbe,
        "error",
        `error: "${boolOp}" takes 2 arguments but got 3.`
      );
      expect(arityHint).toContain('["and", ...]');
      expect(arityHint).toContain('["or", ...]');

      const tokensProbe: Probe = {
        area: "record",
        case: "tokens-case",
        program: ["repo/includes-tokens?", "src", "export const x"],
      };
      const tokensHint = probeFailureHint(
        tokensProbe,
        "error",
        'error: "repo/includes-tokens?" takes a list of strings as argument 2 but got "export const x".'
      );
      expect(tokensHint).toContain('["quote", ["export", "const", "name"]]');
    },
    { arbitrary: { runs: 28 } }
  );

  it.prop(
    "REPO_READ_OPS matches repositoryFunctions keys and probePathsOf / findAtRiskProbes match exact files and repo/files globs",
    {
      stem: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      touchesTarget: flagArb,
    },
    ({ stem, touchesTarget }) => {
      const fns = repositoryFunctions(tmpdir(), {});
      expect(Object.keys(fns).sort()).toEqual([...REPO_READ_OPS].sort());
      for (const op of REPO_PATH_OPS) {
        expect(REPO_READ_OPS).toContain(op);
      }

      const targetFile = `packages/metrics/src/${stem}.ts`;
      const globFile = `policy/friction/${stem}.json`;
      const probes = [
        {
          file: "history/research/probes/a.json",
          probe: {
            area: "metrics",
            case: "exact-probe",
            program: ["repo/read", targetFile],
          } satisfies Probe,
        },
        {
          file: "history/research/probes/b.json",
          probe: {
            area: "metrics",
            case: "glob-probe",
            program: ["repo/files", "policy/friction/*.json"],
          } satisfies Probe,
        },
      ];
      expect(probePathsOf(probes[0]?.probe.program)).toEqual([targetFile]);
      expect(probePathsOf(probes[1]?.probe.program)).toEqual([
        "policy/friction",
      ]);

      const changed = touchesTarget
        ? [targetFile, globFile]
        : ["packages/core/src/unrelated.ts"];
      const hit = findAtRiskProbes(probes, changed);
      expect(hit.map((h) => h.file)).toEqual(
        touchesTarget
          ? ["history/research/probes/a.json", "history/research/probes/b.json"]
          : []
      );
    }
  );

  it.prop(
    "findDirectAtRiskProbes selects only non-repo/run probes directly reading changedFiles, respects excludeKeys, deduplicates by probeKey, and formatPlanReport prints [AT-RISK]",
    {
      excludeDirect: flagArb,
      targetFile: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/merge-generated.ts",
          "packages/history/src/plan.ts",
        ])
      ),
      touchesTarget: flagArb,
    },
    ({ excludeDirect, targetFile, touchesTarget }) => {
      const directProbe: Probe = {
        area: "metrics",
        case: "direct-file-probe",
        program: ["string/includes", ["repo/read", targetFile], "export"],
      };
      const repoRunProbe: Probe = {
        area: "metrics",
        case: "slow-run-probe",
        program: [
          "begin",
          ["repo/read", targetFile],
          ["repo/run", "docs-check"],
        ],
      };
      const globProbe: Probe = {
        area: "metrics",
        case: "repo-wide-glob",
        program: ["repo/files", "*.json"],
      };
      const located = [
        { file: "history/research/probes/a.json", probe: directProbe },
        { file: "history/research/probes/dup.json", probe: directProbe },
        { file: "history/research/probes/run.json", probe: repoRunProbe },
        { file: "history/research/probes/glob.json", probe: globProbe },
      ];
      const changed = touchesTarget ? [targetFile] : ["unrelated.ts"];
      const exclude = new Set<string>(
        excludeDirect ? ["behavior:direct-file-probe"] : []
      );
      const selected = findDirectAtRiskProbes(located, changed, exclude);
      const expectHit = touchesTarget && !excludeDirect;
      expect(selected.map((s) => s.file)).toEqual(
        expectHit ? ["history/research/probes/a.json"] : []
      );

      const formatted = formatPlanReport("demo-plan", {
        atRiskErrors: ["behavior:direct-file-probe (a.json): regressed"],
        complete: false,
        pending: [],
        quoteErrors: [],
        satisfied: [],
        schemaErrors: [],
        unprobed: [],
      });
      expect(formatted).toContain("[AT-RISK] behavior:direct-file-probe");
      expect(formatted).toContain("1 at-risk regressions");
    },
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "parseAtRiskArgs selects staged vs ref mode and globBaseDir normalizes leading ./ and glob suffixes identically",
    {
      dir: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(LESSON_ID_RE))
      ),
      hasLeadingDot: flagArb,
      ref: Arbitrary.schema(Schema.Literals(["HEAD", "main", "HEAD~1"])),
      staged: flagArb,
    },
    ({ dir, hasLeadingDot, ref, staged }) => {
      expect(parseAtRiskArgs(staged ? ["--staged"] : [ref])).toEqual(
        staged ? { kind: "staged" } : { kind: "ref", ref }
      );
      expect(parseAtRiskArgs([])).toEqual({ kind: "ref", ref: "HEAD" });
      const prefix = hasLeadingDot ? "./" : "";
      expect(globBaseDir(`${prefix}policy/${dir}/*.json`)).toBe(
        `policy/${dir}`
      );
      expect(globBaseDir(`${prefix}*.json`)).toBe(".");
      expect(globBaseDir(`${prefix}packages/${dir}`)).toBe(`packages/${dir}`);
    },
    { arbitrary: { runs: 25 } }
  );
});
