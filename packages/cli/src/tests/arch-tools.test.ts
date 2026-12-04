/**
 * Property-based tests for Wave 1 & Wave 2 living-architecture tooling in `@lionlang/cli`:
 * - Symlink/case/self-ref safe code-snippet anchor verification & credential linting
 * - Two-sided Reflexion static-import divergence checking
 * - Canonical declarative Lion JSON formatting (idempotence, commutativity, imperative order)
 * - Separated model.json + evidence.json formatting & Markdown PR diff reports
 * - Zero-server #deflate-raw fragment encode/decode round-trip & allowlist validation
 * - Recursive skill installation (including lion-arch) & runnable arch-rules.json kernel
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { runFmtCli } from "../arch-commands.ts";
import {
  exceedsShareUrlBudget,
  SHARE_LINK_FORMAT,
  SHARE_LINK_MAX_BYTES,
  SNIPPET_MAX_CHARS,
} from "../arch-kernel.ts";
import {
  canonicalizeDeclarativeForm,
  cleanGitEnv,
  containsCredentialSecret,
  decodeShareFragment,
  encodeShareFragment,
  formatCanonicalLionJson,
  loadGitRefFile,
  renderMarkdownPrDiffReport,
  resolveAnchorFileSafe,
  scrubCredentialSnippet,
  splitModelAndEvidence,
  verifyAnchorsInRepo,
} from "../arch-ops.ts";
import { installSkills } from "../ast-tools.ts";

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const OPTIONS = { arbitrary: { runs: 25 } };
const FAST_OPTIONS = { arbitrary: { runs: 60 } };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const identArb = Arbitrary.map(
  Arbitrary.array(int(0, 25), { maxLength: 8, minLength: 3 }),
  (codes) => codes.map((c) => String.fromCharCode(97 + c)).join("")
);

describe("@lionlang/cli architecture anchor verification & reflexion", () => {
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

        // 1. Valid anchor + matching modeled edge passes Reflexion cleanly
        const okRes = verifyAnchorsInRepo({
          evidence: [{ path: aFile, snippet, subject: aName }],
          modeledEdges: [{ kind: "import", src: aFile, tgt: `./${bName}.ts` }],
          reflexion: true,
          repoRoot: repoDir,
        });
        expect(okRes.ok).toBe(true);
        expect(okRes.checkedAnchors).toBe(1);
        expect(
          okRes.reflexion.some(
            (r) => r.src === aFile && r.status === "convergent"
          )
        ).toBe(true);

        // 2. Missing modeled edge triggers reflexion_divergence
        const divRes = verifyAnchorsInRepo({
          evidence: [{ path: aFile, snippet, subject: aName }],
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

describe("@lionlang/cli canonical formatter & separated evidence", () => {
  it.prop(
    "formatCanonicalLionJson is idempotent, permutation-invariant on declarative facts, and preserves imperative order",
    {
      names: Arbitrary.array(identArb, { maxLength: 6, minLength: 2 }),
    },
    ({ names }) => {
      const uniq = [...new Set(names)];
      const factsForward = uniq.map((n) => ["node", n, "service"]);
      const factsReverse = [...factsForward].reverse();
      const progA = [
        "begin",
        ["relation", "node", ["id", "kind"]],
        ["fact", ...factsForward],
      ];
      const progB = [
        "begin",
        ["fact", ...factsReverse],
        ["relation", "node", ["id", "kind"]],
      ];

      const fmtA = formatCanonicalLionJson(progA);
      const fmtB = formatCanonicalLionJson(progB);
      expect(fmtA).toBe(fmtB);
      // Idempotence
      expect(formatCanonicalLionJson(JSON.parse(fmtA))).toBe(fmtA);

      // Imperative define/set! order MUST be strictly preserved
      const imperative = [
        "begin",
        ["define", "x", 1],
        ["set!", "x", 2],
        ["define", "y", "x"],
      ];
      const canonImp = canonicalizeDeclarativeForm(imperative) as unknown[];
      expect(canonImp).toEqual(imperative);
    },
    FAST_OPTIONS
  );

  it.prop(
    "splitModelAndEvidence and runFmtCli --separate-evidence cleanly isolate anchor facts into evidence.json",
    {
      nodeName: identArb,
      snippet: identArb,
    },
    ({ nodeName, snippet }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-fmt-ev-"));
      try {
        const combined = [
          "begin",
          ["relation", "node", ["id", "kind"]],
          [
            "fact",
            ["node", nodeName, "service"],
            ["anchor", nodeName, "src/index.ts", snippet],
            ["known_anchor", "stripe", "external SaaS"],
          ],
        ];
        const split = splitModelAndEvidence(combined);
        expect(JSON.stringify(split.model)).not.toContain("anchor");
        expect(JSON.stringify(split.evidence)).toContain(snippet);

        const modelPath = join(dir, "model.json");
        writeFileSync(modelPath, JSON.stringify(combined), "utf8");
        const first = runFmtCli({
          check: false,
          files: [modelPath],
          separateEvidence: true,
        });
        expect(first.changed.length).toBeGreaterThan(0);
        expect(existsSync(join(dir, "evidence.json"))).toBe(true);

        // Second check run is clean
        const second = runFmtCli({
          check: true,
          files: [modelPath],
          separateEvidence: true,
        });
        expect(second.ok).toBe(true);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    OPTIONS
  );
});

describe("@lionlang/cli Markdown PR diff & #deflate-raw share links", () => {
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
          JSON.stringify(["begin", ["fact", ["node", svc]]]),
          "utf8"
        );
        execFileSync("git", ["add", "model.json"], { cwd: repoDir, env });
        execFileSync("git", ["commit", "-q", "-m", "init"], {
          cwd: repoDir,
          env,
        });

        const baseText = loadGitRefFile(repoDir, "HEAD", "model.json");
        expect(baseText).toContain(svc);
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

  it.prop(
    "encodeShareFragment / decodeShareFragment round-trips allowlisted pages and rejects XSS words",
    {
      ch: element(["same", "add", "del", "mod"]),
      kind: element(["service", "store", "queue", "external", "library", "ui"]),
      nodeId: identArb,
      presence: element(["observed", "planned", "removed"]),
    },
    ({ ch, kind, nodeId, presence }) => {
      const page = {
        edges: [],
        nodes: [{ ch, id: nodeId, kind, label: nodeId, presence }],
        title: `Diff ${nodeId}`,
      };
      const enc = encodeShareFragment(
        page,
        "https://lionlang.org/view.html",
        "0.25.0",
        "change"
      );
      expect(enc.url).toContain(`#${enc.fragment}~change`);
      expect(enc.exceedsBudget).toBe(exceedsShareUrlBudget(enc.bytes));
      expect(enc.bytes).toBeLessThan(SHARE_LINK_MAX_BYTES);

      const dec = decodeShareFragment(`${enc.fragment}~change`);
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.format).toBe(SHARE_LINK_FORMAT);
        expect(dec.page).toEqual(page);
      }

      // Injected XSS kind must be rejected by strict allowlist validation
      const evil = encodeShareFragment(
        {
          nodes: [{ ch: "add", id: nodeId, kind: "<script>alert(1)</script>" }],
        },
        "https://lionlang.org/view.html",
        "0.25.0"
      );
      const decEvil = decodeShareFragment(evil.fragment);
      expect(decEvil.ok).toBe(false);
    },
    FAST_OPTIONS
  );
});

describe("@lionlang/cli recursive skill install & lion-arch rule kernel", () => {
  it.prop(
    "installSkills copies all runtime skill trees (references/, assets/, scripts/) excluding evals/",
    {
      subName: identArb,
    },
    ({ subName }) => {
      const targetRoot = mkdtempSync(join(tmpdir(), `lion-skills-${subName}-`));
      try {
        const res = installSkills({
          dir: targetRoot,
          force: true,
          repoRoot: REPO_ROOT,
        });
        const names = res.map((r) => r.skill);
        expect(names).toContain("lion-arch");
        expect(names).toContain("lion-research");
        expect(names).toContain("lion-reasoning");
        expect(res.every((r) => r.files >= 1)).toBe(true);
        // Runtime assets & references are copied
        expect(
          existsSync(join(targetRoot, "lion-arch", "references", "schema.md"))
        ).toBe(true);
        expect(
          existsSync(join(targetRoot, "lion-arch", "assets", "arch-rules.json"))
        ).toBe(true);
        expect(
          existsSync(join(targetRoot, "lion-research", "scripts", "replay.mjs"))
        ).toBe(true);
        // Evals are excluded
        expect(existsSync(join(targetRoot, "lion-research", "evals"))).toBe(
          false
        );
      } finally {
        rmSync(targetRoot, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "skills/lion-arch/assets/arch-rules.json derives transitive reachability, cycles, via hops, and layer violations",
    {
      a: identArb,
      b: identArb,
      c: identArb,
    },
    ({ a, b, c }) =>
      Effect.gen(function* () {
        const nA = `svc_${a}`;
        const nB = `svc_${b}`;
        const nC = `db_${c}`;
        const rulesProg = JSON.parse(
          readFileSync(
            join(REPO_ROOT, "skills", "lion-arch", "assets", "arch-rules.json"),
            "utf8"
          )
        );
        const db = new LogicDatabase();
        yield* run(rulesProg, stdlib, { database: db });
        const modelProg = [
          "begin",
          [
            "fact",
            ["node", nA, nA, "ui", "observed"],
            ["node", nB, nB, "service", "observed"],
            ["node", nC, nC, "store", "observed"],
            ["group", "frontend", "Frontend", ""],
            ["group", "data", "Data", ""],
            ["member", nA, "frontend"],
            ["member", nC, "data"],
            ["forbidden_edge", "frontend", "data", "UI cannot touch DB"],
            ["edge", nA, nB, "call", "observed", "gateway"],
            ["edge", nB, nA, "call", "observed", ""],
            ["edge", nA, nC, "read", "observed", ""],
          ],
        ];
        yield* run(modelProg, stdlib, { database: db });
        const cycles = (yield* run(["find", "?n", ["in_cycle", "?n"]], stdlib, {
          database: db,
        })) as unknown[];
        const viaHops = (yield* run(
          [
            "find",
            ["array/make", "?s", "?v", "?t"],
            ["via_hop", "?s", "?v", "?t"],
          ],
          stdlib,
          { database: db }
        )) as unknown[];
        const violations = (yield* run(
          [
            "find",
            ["array/make", "?s", "?t", "?r"],
            ["layer_violation", "?s", "?t", "?r"],
          ],
          stdlib,
          { database: db }
        )) as unknown[];

        expect(cycles).toContain(nA);
        expect(cycles).toContain(nB);
        expect(viaHops).toContainEqual([nA, "gateway", nB]);
        expect(violations).toContainEqual([nA, nC, "UI cannot touch DB"]);
      }),
    OPTIONS
  );
});
