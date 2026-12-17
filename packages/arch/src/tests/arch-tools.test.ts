/**
 * Property-based tests for living-architecture tooling in `@lionlang/arch`:
 * - Symlink/case/self-ref safe code-snippet anchor verification & credential linting
 * - Two-sided Reflexion static-import divergence checking & kernel invariants
 * - Canonical 5-in-1 Lion JSON formatting (idempotence & statement/fact order)
 * - Separated model.json + evidence.json splitting & Markdown PR diff reports
 * - Sanitized git ref loading & 5-in-1 `@lionlang/core` Datalog architecture rules
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  BEL_T,
  createKernel,
  type JsonExpr,
  objGet,
  vBel,
  vStr,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  ARCH_RULES_PROGRAM,
  classifyReflexionEdgeStatus,
  cleanGitEnv,
  containsCredentialSecret,
  effectiveSnippetCap,
  evaluateArchModelInvariants,
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  formatCanonicalLionJson,
  loadGitRefFile,
  renderMarkdownPrDiffReport,
  resolveAnchorFileSafe,
  SNIPPET_MAX_CHARS,
  scrubCredentialSnippet,
  splitModelAndEvidence,
  verifyAnchorsInRepo,
} from "../index.ts";

const OPTIONS = { arbitrary: { runs: 25 } };
const FAST_OPTIONS = { arbitrary: { runs: 60 } };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const identArb = Arbitrary.map(
  Arbitrary.array(int(0, 25), { maxLength: 8, minLength: 3 }),
  (codes) => codes.map((c) => String.fromCharCode(97 + c)).join("")
);

describe("@lionlang/arch anchor verification, reflexion & kernel", () => {
  it.prop(
    "classifyReflexionEdgeStatus and effectiveSnippetCap satisfy verified kernel bounds",
    {
      inCode: Arbitrary.schema(Schema.Boolean),
      inModel: Arbitrary.schema(Schema.Boolean),
      requested: int(-200, 400),
    },
    ({ inCode, inModel, requested }) => {
      const status = classifyReflexionEdgeStatus(inModel, inCode);
      if (inModel && inCode) {
        expect(status).toBe("convergent");
      } else if (!inModel && inCode) {
        expect(status).toBe("divergent");
      } else if (inModel && !inCode) {
        expect(status).toBe("absent");
      } else {
        expect(status).toBe("none");
      }

      const cap = effectiveSnippetCap(requested);
      expect(cap).toBeGreaterThanOrEqual(20);
      if (requested <= 0) {
        expect(cap).toBe(SNIPPET_MAX_CHARS);
      } else if (requested < 20) {
        expect(cap).toBe(20);
      } else {
        expect(cap).toBe(requested);
      }
    },
    FAST_OPTIONS
  );

  it.prop(
    "verifyAnchorsInRepo verifies verbatim anchors and flags symlinks, case mismatches, self-refs, credentials, and unmodeled static edges",
    {
      modA: identArb,
      modB: identArb,
      secretSuffix: identArb,
    },
    ({ modA, modB, secretSuffix }) => {
      const aName = `a_${modA}`;
      const bName = `b_${modB}`;
      const base = mkdtempSync(join(tmpdir(), "lion-anchor-prop-"));
      try {
        const repoDir = join(base, "repo");
        const outsideDir = join(base, "outside");
        mkdirSync(join(repoDir, "src"), { recursive: true });
        mkdirSync(join(repoDir, ".lion"), { recursive: true });
        mkdirSync(outsideDir, { recursive: true });

        const aFile = `src/${aName}.ts`;
        const bFile = `src/${bName}.ts`;
        const snippet = `import { x } from "./${bName}.ts";`;
        writeFileSync(
          join(repoDir, aFile),
          `${snippet}\nexport const y = x;\n`,
          "utf8"
        );
        writeFileSync(join(repoDir, bFile), "export const x = 1;\n", "utf8");
        writeFileSync(join(repoDir, ".lion", "model.json"), '["begin"]\n');
        writeFileSync(join(outsideDir, "leak.txt"), "secret\n", "utf8");
        symlinkSync(
          join(outsideDir, "leak.txt"),
          join(repoDir, "src", "escape.txt")
        );

        // Extract from canonical 5-in-1 single-atom fact forms
        const canonicalEvidenceProg: JsonExpr = [
          "begin",
          ["rel", "anchor", ["quote", ["str", "str", "str"]]],
          [
            "fact",
            "anchor",
            ["quote", aName],
            ["quote", aFile],
            ["quote", snippet],
          ],
          [
            "fact",
            "known_anchor",
            ["quote", "external_api"],
            ["quote", "third-party SaaS"],
          ],
        ];
        const canonicalModelProg: JsonExpr = [
          "begin",
          ["rel", "edge", ["quote", ["str", "str", "str", "str", "str"]]],
          [
            "fact",
            "edge",
            ["quote", aFile],
            ["quote", `./${bName}.ts`],
            ["quote", "import"],
            ["quote", "observed"],
            ["quote", ""],
          ],
        ];
        const extractedEvidence = extractAnchorsFromJson(canonicalEvidenceProg);
        const extractedEdges = extractModeledEdgesFromJson(canonicalModelProg);
        expect(extractedEvidence).toHaveLength(2);
        expect(extractedEdges).toEqual([
          { kind: "import", src: aFile, tgt: `./${bName}.ts` },
        ]);

        // 1. Valid anchor + matching modeled edge passes Reflexion cleanly
        const okRes = verifyAnchorsInRepo({
          evidence: extractedEvidence,
          modeledEdges: extractedEdges,
          reflexion: true,
          repoRoot: repoDir,
        });
        expect(okRes.ok).toBe(true);
        expect(okRes.checkedAnchors).toBe(1);
        expect(okRes.knownAnchors).toBe(1);
        expect(
          okRes.reflexion.some(
            (r) => r.src === aFile && r.status === "convergent"
          )
        ).toBe(true);

        // 2. Missing modeled edge triggers reflexion_divergence
        const divRes = verifyAnchorsInRepo({
          evidence: extractedEvidence,
          modeledEdges: [],
          reflexion: true,
          repoRoot: repoDir,
        });
        expect(divRes.ok).toBe(false);
        expect(
          divRes.problems.some((p) => p.kind === "reflexion_divergence")
        ).toBe(true);

        // 3. Symlink, case mismatch, self-reference, and credential secret are all rejected
        const sym = resolveAnchorFileSafe(repoDir, "src/escape.txt");
        expect(sym.ok).toBe(false);
        if (!sym.ok) {
          expect(sym.kind).toBe("symlink_rejected");
        }
        const badCase = resolveAnchorFileSafe(
          repoDir,
          `src/${aName.toUpperCase()}.ts`
        );
        expect(badCase.ok).toBe(false);
        if (!badCase.ok) {
          expect(badCase.kind).toBe("case_mismatch");
        }
        const selfRef = resolveAnchorFileSafe(repoDir, ".lion/model.json");
        expect(selfRef.ok).toBe(false);
        if (!selfRef.ok) {
          expect(selfRef.kind).toBe("self_reference");
        }

        const secretText = `postgres://admin:pass${secretSuffix}@db.internal/app`;
        expect(containsCredentialSecret(secretText)).toBe(true);
        const placeholderUri = `postgres://${"$"}{DB_USER}:${"$"}{DB_PASS}@db/app`;
        expect(containsCredentialSecret(placeholderUri)).toBe(false);
        const scrubbed = scrubCredentialSnippet(
          `${secretText} ${"x".repeat(200)}`,
          SNIPPET_MAX_CHARS
        );
        expect(scrubbed).not.toContain(`pass${secretSuffix}`);
        expect(scrubbed.length).toBeLessThanOrEqual(SNIPPET_MAX_CHARS);
      } finally {
        rmSync(base, { force: true, recursive: true });
      }
    },
    OPTIONS
  );
});

describe("@lionlang/arch canonical formatter & separated evidence", () => {
  it.prop(
    "formatCanonicalLionJson is idempotent and preserves both declarative fact and let-binding order",
    {
      names: Arbitrary.array(identArb, { maxLength: 6, minLength: 2 }),
    },
    ({ names }) => {
      const uniq = [...new Set(names)];
      const factsForward: JsonExpr[] = uniq.map((n) => [
        "fact",
        "node",
        ["quote", n],
        ["quote", "service"],
      ]);
      const factsReverse = [...factsForward].reverse();
      const progA: JsonExpr = [
        "begin",
        ["rel", "node", ["quote", ["str", "str"]]],
        ...factsForward,
      ];
      const progB: JsonExpr = [
        "begin",
        ...factsReverse,
        ["rel", "node", ["quote", ["str", "str"]]],
      ];

      const fmtA = formatCanonicalLionJson(progA);
      const fmtB = formatCanonicalLionJson(progB);
      expect(JSON.parse(fmtA)).toEqual(progA);
      expect(JSON.parse(fmtB)).toEqual(progB);
      expect(fmtA).not.toBe(fmtB);
      expect(formatCanonicalLionJson(JSON.parse(fmtA) as JsonExpr)).toBe(fmtA);

      // Lexical binding order MUST be strictly preserved
      const lexical: JsonExpr = [
        "let",
        [
          ["x", 1],
          ["y", ["+", "x", 2]],
        ],
        ["*", "x", "y"],
      ];
      expect(JSON.parse(formatCanonicalLionJson(lexical))).toEqual(lexical);
    },
    FAST_OPTIONS
  );

  it.prop(
    "splitModelAndEvidence cleanly isolates anchor facts in both canonical 5-in-1 and multi-atom programs",
    {
      nodeName: identArb,
      snippet: identArb,
    },
    ({ nodeName, snippet }) => {
      // Canonical 5-in-1 single-atom form
      const canonicalCombined: JsonExpr = [
        "begin",
        ["rel", "node", ["quote", ["str", "str"]]],
        ["fact", "node", ["quote", nodeName], ["quote", "service"]],
        [
          "fact",
          "anchor",
          ["quote", nodeName],
          ["quote", "src/index.ts"],
          ["quote", snippet],
        ],
        [
          "fact",
          "known_anchor",
          ["quote", "stripe"],
          ["quote", "external SaaS"],
        ],
      ];
      const canonicalSplit = splitModelAndEvidence(canonicalCombined);
      expect(JSON.stringify(canonicalSplit.model)).not.toContain("anchor");
      expect(JSON.stringify(canonicalSplit.evidence)).toContain(snippet);
      expect(extractAnchorsFromJson(canonicalSplit.evidence)).toEqual([
        { path: "src/index.ts", snippet, subject: nodeName },
        { known: "external SaaS", subject: "stripe" },
      ]);
      // Both split outputs are idempotently formattable
      const fmtModel = formatCanonicalLionJson(
        canonicalSplit.model as JsonExpr
      );
      const fmtEv = formatCanonicalLionJson(
        canonicalSplit.evidence as JsonExpr
      );
      expect(formatCanonicalLionJson(JSON.parse(fmtModel) as JsonExpr)).toBe(
        fmtModel
      );
      expect(formatCanonicalLionJson(JSON.parse(fmtEv) as JsonExpr)).toBe(
        fmtEv
      );

      // Transitional multi-atom fact block form
      const legacyCombined = [
        "begin",
        ["relation", "node", ["id", "kind"]],
        [
          "fact",
          ["node", nodeName, "service"],
          ["anchor", nodeName, "src/index.ts", snippet],
          ["known_anchor", "stripe", "external SaaS"],
        ],
      ];
      const legacySplit = splitModelAndEvidence(legacyCombined);
      expect(JSON.stringify(legacySplit.model)).not.toContain("anchor");
      expect(extractAnchorsFromJson(legacySplit.evidence)).toEqual([
        { path: "src/index.ts", snippet, subject: nodeName },
        { known: "external SaaS", subject: "stripe" },
      ]);
    },
    OPTIONS
  );
});

describe("@lionlang/arch Markdown PR diff & git-ref loading", () => {
  it.prop(
    "renderMarkdownPrDiffReport separates semantic+derived impact from collapsed anchor churn and scrubs credentials",
    {
      addedNode: identArb,
      derivedRule: identArb,
      secretTok: identArb,
    },
    ({ addedNode, derivedRule, secretTok }) => {
      const md = renderMarkdownPrDiffReport(
        {
          derived: {
            layer_violation: { added: [[addedNode, derivedRule]], removed: [] },
          },
          facts: {
            node: {
              added: [[addedNode, `sk-live_${secretTok}1234567890`, "service"]],
              removed: [],
            },
          },
        },
        {
          afterEvidence: [
            { path: "src/b.ts", snippet: "const b = 2;", subject: addedNode },
          ],
          beforeEvidence: [
            { path: "src/a.ts", snippet: "const a = 1;", subject: addedNode },
          ],
          shareUrl: "https://lionlang.org/view.html#abc~change",
        }
      );
      expect(md).toContain("## Facts");
      expect(md).toContain("## Derived & Rule Impact");
      expect(md).toContain("## Anchors moved");
      expect(md).toContain("<details>");
      expect(md).toContain("[Open in the viewer]");
      expect(md).not.toContain(`sk-live_${secretTok}`);

      // Anchor-only change reports zero semantic change
      const anchorOnly = renderMarkdownPrDiffReport(
        { derived: {}, facts: {} },
        {
          afterEvidence: [
            { path: "src/b.ts", snippet: "new line", subject: addedNode },
          ],
          beforeEvidence: [
            { path: "src/a.ts", snippet: "old line", subject: addedNode },
          ],
        }
      );
      expect(anchorOnly).toContain("No semantic architecture change");
      expect(anchorOnly).toContain("Anchors moved");
    },
    FAST_OPTIONS
  );

  it.prop(
    "loadGitRefFile reads committed git files with sanitized env and returns undefined for adoption PRs",
    {
      svc: identArb,
    },
    ({ svc }) => {
      const repoDir = mkdtempSync(join(tmpdir(), "lion-git-base-"));
      try {
        const env = cleanGitEnv();
        execFileSync("git", ["init", "-q"], { cwd: repoDir, env });
        execFileSync("git", ["config", "user.email", "test@lionlang.org"], {
          cwd: repoDir,
          env,
        });
        execFileSync("git", ["config", "user.name", "Lion Test"], {
          cwd: repoDir,
          env,
        });
        writeFileSync(
          join(repoDir, "model.json"),
          JSON.stringify(["begin", ["fact", "node", ["quote", svc]]]),
          "utf8"
        );
        execFileSync("git", ["add", "model.json"], { cwd: repoDir, env });
        execFileSync("git", ["commit", "-q", "-m", "init"], {
          cwd: repoDir,
          env,
        });

        const baseText = loadGitRefFile(repoDir, "HEAD", "model.json");
        expect(baseText).toContain(svc);
        expect(() =>
          loadGitRefFile(repoDir, `missing-${svc}`, "model.json")
        ).toThrow();
        // Adoption PR: file absent at base returns undefined cleanly
        expect(
          loadGitRefFile(repoDir, "HEAD", "nonexistent-model.json")
        ).toBeUndefined();
      } finally {
        rmSync(repoDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );
});

describe("@lionlang/arch 5-in-1 Datalog architecture rule kernel", () => {
  it.prop(
    "ARCH_RULES_PROGRAM derives transitive reachability, cycles, via hops, layer violations, and why provenance in @lionlang/core",
    {
      a: identArb,
      b: identArb,
      c: identArb,
    },
    ({ a, b, c }) => {
      const nA = `svc_${a}`;
      const nB = `svc_${b}`;
      const nC = `db_${c}`;
      const modelProg: JsonExpr = [
        "begin",
        [
          "fact",
          "node",
          ["quote", nA],
          ["quote", nA],
          ["quote", "ui"],
          ["quote", "observed"],
        ],
        [
          "fact",
          "node",
          ["quote", nB],
          ["quote", nB],
          ["quote", "service"],
          ["quote", "observed"],
        ],
        [
          "fact",
          "node",
          ["quote", nC],
          ["quote", nC],
          ["quote", "store"],
          ["quote", "observed"],
        ],
        [
          "fact",
          "group",
          ["quote", "frontend"],
          ["quote", "Frontend"],
          ["quote", ""],
        ],
        ["fact", "group", ["quote", "data"], ["quote", "Data"], ["quote", ""]],
        ["fact", "member", ["quote", nA], ["quote", "frontend"]],
        ["fact", "member", ["quote", nC], ["quote", "data"]],
        [
          "fact",
          "forbidden_edge",
          ["quote", "frontend"],
          ["quote", "data"],
          ["quote", "UI cannot touch DB"],
        ],
        [
          "fact",
          "edge",
          ["quote", nA],
          ["quote", nB],
          ["quote", "call"],
          ["quote", "observed"],
          ["quote", "gateway"],
        ],
        [
          "fact",
          "edge",
          ["quote", nB],
          ["quote", nA],
          ["quote", "call"],
          ["quote", "observed"],
          ["quote", ""],
        ],
        [
          "fact",
          "edge",
          ["quote", nA],
          ["quote", nC],
          ["quote", "read"],
          ["quote", "observed"],
          ["quote", ""],
        ],
      ];

      // 1. Direct evaluation in a fresh 5-in-1 kernel session
      const kernel = createKernel();
      expect(kernel.eval(ARCH_RULES_PROGRAM).tag).toBe("ok");
      expect(kernel.eval(modelProg).tag).toBe("ok");
      expect(
        kernel.eval([
          "truth",
          [
            "layer_violation",
            ["quote", nA],
            ["quote", nC],
            ["quote", "UI cannot touch DB"],
          ],
        ])
      ).toEqual({ tag: "ok", value: vBel(BEL_T) });

      const whyRes = kernel.eval([
        "why",
        [
          "layer_violation",
          ["quote", nA],
          ["quote", nC],
          ["quote", "UI cannot touch DB"],
        ],
      ]);
      expect(whyRes.tag).toBe("ok");
      if (whyRes.tag === "ok" && whyRes.value.tag === "obj") {
        expect(objGet(whyRes.value, "kind")).toEqual(vStr("derived"));
      }

      // 2. High-level evaluateArchModelInvariants matches direct query output
      const summary = evaluateArchModelInvariants(modelProg);
      expect(summary.ok).toBe(false);
      expect(summary.cycles).toContain(nA);
      expect(summary.cycles).toContain(nB);
      expect(summary.viaHops).toContainEqual({
        src: nA,
        tgt: nB,
        via: "gateway",
      });
      expect(summary.layerViolations).toContainEqual({
        reason: "UI cannot touch DB",
        src: nA,
        tgt: nC,
      });
    },
    OPTIONS
  );
});
