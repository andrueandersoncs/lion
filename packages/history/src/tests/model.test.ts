/**
 * What the model leaves out when a document changes: a claim that quotes a
 * document, such as the README, in words it no longer holds waits until
 * someone reads the new words, and nothing fails. Checked against a plain
 * model: such a claim is unsaid exactly when its source is a document and
 * its words are not in the document's text.
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  EVALUATOR_COMMANDS,
  ensureBuiltPackagesFresh,
  REEXEC_ENV_VAR,
  shouldReexecAfterAutoBuild,
} from "../../history.ts";
import {
  checkCachedPages,
  discoverDistBuiltPackages,
  distFreshnessDigest,
  findStaleBuiltPackages,
  historyFingerprint,
  probeFingerprint,
  probeInputPaths,
  shouldCacheProbeObservation,
  writeHistoryFileAtomic,
} from "../cache.ts";
import { ownEnvironment } from "../git.ts";
import { buildModel, pruneStaleSteps, unsaidClaims } from "../model.ts";
import { reportTextsOf } from "../pages.ts";
import { DOCS as RECORD_DOCS, REPOSITORY } from "../record.ts";
import { skillScripts } from "../research.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const pick = <A>(items: readonly A[]) =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const WORDS = ["lion", "rule", "fact", "a", "key", "merge", "row"];
/** A word no document holds, so a quote with it is never said. */
const GONE = "unwritten";
const DOCS = ["doc-readme", "doc-agents"];
const SOURCES = [...DOCS, "notes/own", "abc1234"];

interface Quote {
  readonly from: number;
  /** Whether the quote holds a word the document never had. */
  readonly gone: boolean;
  readonly length: number;
  readonly source: string;
}

const docText = Arbitrary.array(pick(WORDS), { maxLength: 12, minLength: 1 });

const quote = Arbitrary.map(
  Arbitrary.all([
    int(0, 11),
    int(1, 4),
    Arbitrary.schema(Schema.Boolean),
    pick(SOURCES),
  ]),
  ([from, length, gone, source]): Quote => ({ from, gone, length, source })
);

const scripts = Effect.promise(() => skillScripts(REPOSITORY));

describe("unsaidClaims", () => {
  it.effect.prop(
    "leaves out a claim exactly when it quotes a document in words the document no longer holds",
    {
      files: Arbitrary.array(Arbitrary.array(quote, { maxLength: 4 }), {
        maxLength: 3,
      }),
      readme: docText,
      agents: docText,
    },
    ({ agents, files, readme }) =>
      Effect.gen(function* () {
        const { problemsOf } = yield* scripts;
        const texts = new Map([
          ["doc-readme", readme],
          ["doc-agents", agents],
        ]);
        const wordsOf = (q: Quote) => {
          const words = texts.get(q.source) ?? WORDS;
          const from = q.from % words.length;
          const taken = words.slice(from, from + q.length);
          return [...taken, ...(q.gone ? [GONE] : [])].join(" ");
        };
        const entries = files.map((quotes, at) => ({
          data: {
            claims: quotes.map((q) => ({
              quote: wordsOf(q),
              says: {},
              source: q.source,
            })),
          },
          path: `history/notes/f${at}.json`,
        }));
        const expected = files.flatMap((quotes, at) =>
          quotes.flatMap((q, n) =>
            DOCS.includes(q.source) && q.gone ? [`f${at}-${n + 1}`] : []
          )
        );
        const unsaid = unsaidClaims(
          entries,
          new Map([...texts].map(([id, words]) => [id, words.join(" ")])),
          problemsOf
        );
        expect([...unsaid].sort()).toEqual(expected.sort());
      })
  );
});

describe("history content-addressed cache", () => {
  it.prop(
    "probeFingerprint changes when a read file changes, stays invariant when unrelated files change, and returns undefined for repo/run or dynamic paths",
    {
      a1: Arbitrary.schema(Schema.String),
      a2: Arbitrary.schema(Schema.String),
      other1: Arbitrary.schema(Schema.String),
      other2: Arbitrary.schema(Schema.String),
      kind: pick(["static-read", "pure-lion", "repo-run", "dynamic-read"]),
    },
    ({ a1, a2, kind, other1, other2 }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-cache-"));
      try {
        mkdirSync(join(root, "packages/core/src"), { recursive: true });
        writeFileSync(
          join(root, "packages/core/src/core.ts"),
          "export const x = 1;\n"
        );
        writeFileSync(join(root, "watched.txt"), a1);
        writeFileSync(join(root, "unrelated.txt"), other1);

        const programs: Record<typeof kind, unknown> = {
          "dynamic-read": ["repo/read", ["string/concat", "watched", ".txt"]],
          "pure-lion": ["number/add", 1, 2],
          "repo-run": ["repo/run", "docs-check"],
          "static-read": ["repo/read", "watched.txt"],
        };
        const program = programs[kind];
        const probe = { area: "record", case: "test-case", program };

        if (kind === "repo-run" || kind === "dynamic-read") {
          expect(probeInputPaths(program)).toBeUndefined();
          expect(probeFingerprint(root, probe, new Map())).toBeUndefined();
          return;
        }

        const before = probeFingerprint(root, probe, new Map());
        expect(before).toBeDefined();

        // Changing an unrelated file never invalidates the probe fingerprint.
        writeFileSync(join(root, "unrelated.txt"), other2);
        const afterUnrelated = probeFingerprint(root, probe, new Map());
        expect(afterUnrelated).toBe(before);

        // Changing the watched file invalidates static-read iff on-disk UTF-8 bytes
        // changed (distinct lone UTF-16 surrogates encode to identical U+FFFD bytes),
        // and leaves pure-lion unchanged.
        writeFileSync(join(root, "watched.txt"), a2);
        const afterWatched = probeFingerprint(root, probe, new Map());
        const sameBytes = Buffer.from(a1, "utf8").equals(
          Buffer.from(a2, "utf8")
        );
        if (kind === "static-read" && !sameBytes) {
          expect(afterWatched).not.toBe(before);
        } else {
          expect(afterWatched).toBe(before);
        }

        // Rebuilding packages/core/dist invalidates every cacheable probe fingerprint
        // because @lionlang/core evaluates every probe.
        mkdirSync(join(root, "packages/core/dist"), { recursive: true });
        writeFileSync(
          join(root, "packages/core/dist/index.mjs"),
          `export const v = ${JSON.stringify(a1)};\n`
        );
        const afterCoreDist = probeFingerprint(root, probe, new Map());
        expect(afterCoreDist).not.toBe(afterWatched);

        // Rebuilding an unreferenced package's dist/ (e.g. packages/cli/dist) must NOT
        // cache-bust unrelated probes, while still invalidating probes reading packages/cli/...
        mkdirSync(join(root, "packages/cli"), { recursive: true });
        writeFileSync(
          join(root, "packages/cli/package.json"),
          JSON.stringify({
            name: "@lionlang/cli",
            scripts: { build: "tsdown" },
          })
        );
        const cliProbe = {
          area: "cli",
          case: "cli-probe",
          program: ["repo/read", ["quote", "packages/cli/src/index.ts"]],
        };
        const cliBefore = probeFingerprint(root, cliProbe, new Map());
        mkdirSync(join(root, "packages/cli/dist"), { recursive: true });
        writeFileSync(
          join(root, "packages/cli/dist/bin.mjs"),
          `export const cli = ${JSON.stringify(other1)};\n`
        );
        const afterCliDist = probeFingerprint(root, probe, new Map());
        const cliAfter = probeFingerprint(root, cliProbe, new Map());
        expect(afterCliDist).toBe(afterCoreDist);
        expect(cliAfter).not.toBe(cliBefore);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "shouldCacheProbeObservation refuses error or undefined-says observations and accepts valid outcomes",
    {
      isError: Arbitrary.schema(Schema.Boolean),
      hasSays: Arbitrary.schema(Schema.Boolean),
    },
    ({ isError, hasSays }) => {
      const obs = {
        is: isError ? "error" : "supported",
        says: hasSays
          ? ({ area: "process", behavior: "b", is: "supported" } as const)
          : undefined,
      };
      expect(shouldCacheProbeObservation(obs)).toBe(!isError && hasSays);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "checkCachedPages reports exactly the generated pages missing or differing on disk",
    {
      changelog: pick(["match", "stale", "missing"]),
      decisions: pick(["match", "stale", "missing"]),
      html: pick(["match", "stale", "missing"]),
    },
    ({ changelog, decisions, html }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-pages-"));
      try {
        mkdirSync(join(root, "docs"), { recursive: true });
        const pages = {
          "CHANGELOG.md": "# Changelog\nexpected\n",
          "DECISIONS.md": "# Decisions\nexpected\n",
          "docs/changelog.html": "<html>expected</html>\n",
        };
        const states: Record<string, string> = {
          "CHANGELOG.md": changelog,
          "DECISIONS.md": decisions,
          "docs/changelog.html": html,
        };
        const expectedOutOfDate: string[] = [];
        for (const [name, content] of Object.entries(pages)) {
          const state = states[name];
          if (state === "match") {
            writeFileSync(join(root, name), content);
          } else if (state === "stale") {
            writeFileSync(join(root, name), `${content}stale`);
            expectedOutOfDate.push(name);
          } else {
            expectedOutOfDate.push(name);
          }
        }
        expect([...checkCachedPages(root, pages)].sort()).toEqual(
          expectedOutOfDate.sort()
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "reportTextsOf derives both writeText and checkText idempotently from a single checkModel pass",
    {
      claims: int(1, 9999),
      hasSuffix: Schema.Boolean,
      ok: Schema.Boolean,
    },
    ({ claims, hasSuffix, ok }) => {
      const base = ok
        ? `✓ The model holds: ${claims} claims, from 7 steps.`
        : `✗ ${claims} findings.\nThe model does not hold.`;
      const suffix = " Every page is up to date.";
      const text = ok && hasSuffix ? `${base}${suffix}` : base;
      const got = reportTextsOf({ ok, outOfDate: [], text });
      if (!ok) {
        expect(got).toEqual({ checkText: text, writeText: text });
        return;
      }
      expect(got.writeText).toBe(base);
      expect(got.checkText).toBe(`${base}${suffix}`);
      expect(
        reportTextsOf({ ok: true, outOfDate: [], text: got.checkText })
      ).toEqual(got);
      expect(
        reportTextsOf({ ok: true, outOfDate: [], text: got.writeText })
      ).toEqual(got);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "discoverDistBuiltPackages, findStaleBuiltPackages, distFreshnessDigest, and ensureBuiltPackagesFresh detect missing or stale dist outputs while ignoring test-only edits and non-dist packages",
    {
      distMode: Arbitrary.schema(
        Schema.Literals([
          "fresh",
          "missing",
          "stale-pkg-json",
          "stale-src",
          "stale-test-only",
        ])
      ),
      pkgName: Arbitrary.schema(Schema.Literals(["alpha", "beta", "ui-lib"])),
    },
    ({ distMode, pkgName }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-dist-fresh-"));
      try {
        const pkgDir = join(root, "packages", pkgName);
        const viteDir = join(root, "packages", "web-app");
        mkdirSync(join(pkgDir, "src", "tests"), { recursive: true });
        mkdirSync(join(viteDir, "src"), { recursive: true });

        writeFileSync(
          join(pkgDir, "package.json"),
          JSON.stringify({
            name: `@test/${pkgName}`,
            scripts: { build: "tsdown" },
          })
        );
        writeFileSync(
          join(viteDir, "package.json"),
          JSON.stringify({
            name: "@test/web-app",
            scripts: { build: "vite build" },
          })
        );

        const srcFile = join(pkgDir, "src", "index.ts");
        const testFile = join(pkgDir, "src", "tests", "index.test.ts");
        writeFileSync(srcFile, "export const x = 1;\n");
        writeFileSync(testFile, "export const t = 1;\n");

        const tOld = new Date(1_700_000_000_000);
        const tMid = new Date(1_700_000_010_000);
        const tNew = new Date(1_700_000_020_000);
        const pkgJsonFile = join(pkgDir, "package.json");
        utimesSync(pkgJsonFile, tOld, tOld);
        utimesSync(srcFile, tOld, tOld);
        utimesSync(testFile, tOld, tOld);

        if (distMode !== "missing") {
          mkdirSync(join(pkgDir, "dist"), { recursive: true });
          const distFile = join(pkgDir, "dist", "index.mjs");
          writeFileSync(distFile, "export const x = 1;\n");
          utimesSync(distFile, tMid, tMid);
        }
        if (distMode === "stale-src") {
          utimesSync(srcFile, tNew, tNew);
        } else if (distMode === "stale-pkg-json") {
          utimesSync(pkgJsonFile, tNew, tNew);
        } else if (distMode === "stale-test-only") {
          utimesSync(testFile, tNew, tNew);
        }

        expect(discoverDistBuiltPackages(root)).toEqual([pkgName]);
        // Probes referencing packages/<pkgName>/... include its dist/, while unrelated probes stay isolated
        expect(
          probeInputPaths(
            ["repo/read", ["quote", `packages/${pkgName}/src/index.ts`]],
            root
          )
        ).toContain(`packages/${pkgName}/dist`);
        expect(probeInputPaths(["number/add", 1, 2], root)).not.toContain(
          `packages/${pkgName}/dist`
        );

        const expectedStale =
          distMode === "missing" ||
          distMode === "stale-src" ||
          distMode === "stale-pkg-json";
        expect(findStaleBuiltPackages(root)).toEqual(
          expectedStale ? [pkgName] : []
        );

        let buildCalled = 0;
        const fresh = ensureBuiltPackagesFresh(root, () => {
          buildCalled += 1;
          return true;
        });
        expect(fresh.ok).toBe(true);
        expect(buildCalled).toBe(expectedStale ? 1 : 0);
        expect(fresh.rebuilt).toEqual(expectedStale ? [pkgName] : []);

        const digestBefore = distFreshnessDigest(root);
        mkdirSync(join(pkgDir, "dist"), { recursive: true });
        const bumped = join(pkgDir, "dist", "extra.mjs");
        writeFileSync(bumped, "export const y = 2;\n");
        utimesSync(bumped, tNew, tNew);
        expect(distFreshnessDigest(root)).not.toBe(digestBefore);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "shouldReexecAfterAutoBuild returns true iff an evaluator command rebuilt at least one package and has not already re-execed",
    {
      alreadyReexeced: Arbitrary.schema(Schema.Boolean),
      command: Arbitrary.schema(
        Schema.Literals([
          "ask",
          "at-risk",
          "check",
          "merge-probes",
          "new-note",
          "plan",
          "unclaimed",
          "write",
        ])
      ),
      rebuiltCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
      ),
    },
    ({ alreadyReexeced, command, rebuiltCount }) => {
      const rebuilt = Array.from(
        { length: rebuiltCount },
        (_, i) => `pkg-${i}`
      );
      const env = alreadyReexeced ? { [REEXEC_ENV_VAR]: "1" } : {};
      const expected =
        EVALUATOR_COMMANDS.has(command) && rebuiltCount > 0 && !alreadyReexeced;
      expect(shouldReexecAfterAutoBuild(command, rebuilt, env)).toBe(expected);
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("atomic history step writes", () => {
  it.prop(
    "writeHistoryFileAtomic replaces targets via temp-file rename without altering open-reader inodes or leaving .tmp files",
    {
      first: Arbitrary.schema(Schema.String),
      second: Arbitrary.schema(Schema.String),
      stepName: pick([
        "00-core.json",
        "01-frame.json",
        "03-record.json",
        "20-runs.json",
        "30-findings.json",
      ]),
    },
    ({ first, second, stepName }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-atomic-step-"));
      try {
        const target = join(root, "steps", stepName);
        const payload1 = `${JSON.stringify({ payload: first, rev: 1 })}\n`;
        const payload2 = `${JSON.stringify({ payload: second, rev: 2 })}\n`;

        writeHistoryFileAtomic(target, payload1);
        expect(readFileSync(target, "utf8")).toBe(payload1);
        expect(
          readdirSync(join(root, "steps")).filter((f) => f.includes(".tmp."))
        ).toEqual([]);

        // Hold an open descriptor on the first inode so POSIX cannot reuse it;
        // atomic temp-file rename must install a new inode and leave the open
        // reader's bytes untouched.
        const fd = openSync(target, "r");
        try {
          const oldIno = fstatSync(fd).ino;
          writeHistoryFileAtomic(target, payload2);
          const newIno = statSync(target).ino;
          expect(newIno).not.toBe(oldIno);
          expect(readFileSync(fd, "utf8")).toBe(payload1);
          expect(readFileSync(target, "utf8")).toBe(payload2);
        } finally {
          closeSync(fd);
        }

        expect(
          readdirSync(join(root, "steps")).filter((f) => f.includes(".tmp."))
        ).toEqual([]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "pruneStaleSteps removes only stale generated .json files while preserving .src.json, kept steps, and in-flight .tmp files",
    {
      includeStaleA: Arbitrary.schema(Schema.Boolean),
      includeStaleB: Arbitrary.schema(Schema.Boolean),
      includeTmp: Arbitrary.schema(Schema.Boolean),
      keepRuns: Arbitrary.schema(Schema.Boolean),
    },
    ({ includeStaleA, includeStaleB, includeTmp, keepRuns }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-prune-steps-"));
      try {
        const stepsDir = join(root, "steps");
        mkdirSync(stepsDir, { recursive: true });

        const sources = ["01-frame.src.json", "05-links.src.json"];
        const live = ["00-core.json", "03-record.json", "30-findings.json"];
        if (keepRuns) {
          live.push("20-runs.json");
        }
        const stale: string[] = [];
        if (includeStaleA) {
          stale.push("02-obsolete.json");
        }
        if (includeStaleB) {
          stale.push("99-stale.json");
        }
        const tmpFiles = includeTmp
          ? [
              "03-record.json.tmp.1234.abcdef012345",
              "20-runs.json.tmp.5678.fedcba987654",
            ]
          : [];

        for (const name of [...sources, ...live, ...stale, ...tmpFiles]) {
          writeFileSync(join(stepsDir, name), '{"ok":true}\n');
        }

        const keep = new Set(live);
        const removed = pruneStaleSteps(stepsDir, keep);
        expect([...removed].sort()).toEqual([...stale].sort());

        // Calling a second time is idempotent and never throws ENOENT.
        expect(pruneStaleSteps(stepsDir, keep)).toEqual([]);

        const remaining = readdirSync(stepsDir).sort();
        expect(remaining).toEqual([...sources, ...live, ...tmpFiles].sort());
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "concurrent buildModel runs never race on ENOENT or truncated steps/*.json and ignore transient .tmp files in historyFingerprint",
    {
      concurrency: int(2, 4),
      staleCount: int(0, 2),
    },
    ({ concurrency, staleCount }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-concurrent-history-"));
        try {
          const git = (...args: string[]) =>
            execFileSync("git", args, {
              cwd: root,
              encoding: "utf8",
              env: ownEnvironment(),
              stdio: ["ignore", "pipe", "pipe"],
            });

          mkdirSync(join(root, "skills"), { recursive: true });
          symlinkSync(
            join(REPOSITORY, "skills", "lion-research"),
            join(root, "skills", "lion-research"),
            "dir"
          );

          for (const doc of RECORD_DOCS) {
            const p = join(root, doc.path);
            mkdirSync(dirname(p), { recursive: true });
            writeFileSync(p, `# ${doc.id}\n`);
          }

          mkdirSync(join(root, "history", "notes"), { recursive: true });
          mkdirSync(join(root, "history", "research", "probes"), {
            recursive: true,
          });
          mkdirSync(join(root, "history", "research", "steps"), {
            recursive: true,
          });

          writeFileSync(
            join(root, "history", "core.json"),
            readFileSync(join(REPOSITORY, "history", "core.json"), "utf8")
          );
          writeFileSync(
            join(root, "history", "research", "steps", "01-frame.src.json"),
            readFileSync(
              join(
                REPOSITORY,
                "history",
                "research",
                "steps",
                "01-frame.src.json"
              ),
              "utf8"
            )
          );
          writeFileSync(
            join(root, "history", "research", "probes", "record.json"),
            `${JSON.stringify([
              {
                area: "record",
                case: "atomic-smoke",
                program: ["quote", "fit"],
              },
            ])}\n`
          );

          git("init", "-q");
          git("config", "user.name", "Test");
          git("config", "user.email", "test@example.com");
          git("add", "-A");
          git("commit", "-q", "-m", "initial");

          // Pre-populate stale generated step files that must be pruned without
          // disturbing concurrent readers.
          for (let i = 0; i < staleCount; i += 1) {
            writeFileSync(
              join(root, "history", "research", "steps", `9${i}-stale.json`),
              '["begin", "stale"]\n'
            );
          }

          // Run N concurrent buildModel fibers while continuously reading all
          // generated steps/*.json files to verify zero ENOENT or partial JSON.
          const stepsDir = join(root, "history", "research", "steps");
          let readerRunning = true;
          const readerLoop = Effect.promise(async () => {
            while (readerRunning) {
              for (const name of readdirSync(stepsDir)) {
                if (name.endsWith(".json") && !name.endsWith(".src.json")) {
                  if (name.startsWith("9")) {
                    continue;
                  }
                  const raw = readFileSync(join(stepsDir, name), "utf8");
                  JSON.parse(raw);
                }
              }
              await new Promise((r) => setTimeout(r, 1));
            }
          });

          const builds = Effect.all(
            Array.from({ length: concurrency }, () => buildModel(root)),
            { concurrency: "unbounded" }
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                readerRunning = false;
              })
            )
          );

          const [results] = yield* Effect.all([builds, readerLoop], {
            concurrency: "unbounded",
          });

          const expectedSteps = [
            "00-core.json",
            "01-frame.json",
            "03-record.json",
            "20-runs.json",
            "30-findings.json",
          ];
          for (const built of results) {
            expect(built.problems).toEqual([]);
            expect(built.steps).toEqual(expectedSteps);
          }

          const finalSteps = readdirSync(stepsDir).sort();
          expect(finalSteps).toEqual(
            [...expectedSteps, "01-frame.src.json"].sort()
          );

          // Transient .tmp. files under history/research/ must not perturb
          // historyFingerprint.
          const fpBefore = historyFingerprint(root);
          const tmpFile = join(
            stepsDir,
            "03-record.json.tmp.9999.deadbeef0000"
          );
          writeFileSync(tmpFile, '{"transient":true}\n');
          const fpDuring = historyFingerprint(root);
          rmSync(tmpFile, { force: true });
          expect(fpDuring).toBe(fpBefore);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
