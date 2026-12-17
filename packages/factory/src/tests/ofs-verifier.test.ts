import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  diffFactoryTrees,
  explainFactoryFact,
  parseFrontmatterMarkdown,
  parseYamlMapping,
  queryFactory,
  verifyFactoryEnvelope,
  verifyFactoryTree,
} from "../index.ts";
import { generateSigningKeyPair } from "../lion-runtime.ts";

const REPO_FACTORY_DIR = resolve(import.meta.dirname, "../../../../factory");

const safeSlug = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);

const faultCodes = {
  "bad-schema-version": "invalid-schema-version",
  "missing-foreman": "missing-foreman",
  "unreachable-end": "end-unreachable-from-start",
  "bypassed-gate-dominator": "x-lion-gate-not-dominating",
  "restricted-secret-leak": "x-lion-restricted-secret-leak",
  "credential-webhook-header": "webhook-credential-delivery-header",
  "stage-automation-override": "stage-automation-has-overrides",
  "bad-benchmark-sha": "benchmark-invalid-commit-sha",
} as const;

const writeTreeFile = (root: string, rel: string, content: string): void => {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
};

const writeValidBaseFactory = (root: string, name: string): void => {
  writeTreeFile(
    root,
    "factory.yaml",
    `schemaVersion: "0.1"
name: ${name}
codeForges:
  - github
repositories:
  - owner: acme
    name: svc
secrets:
  - CI_TOKEN
  - PROD_KEY
workerDefaults:
  model: claude-sonnet-4-6
  runner: linux-std
  secrets:
    - CI_TOKEN
scorerDefaults:
  model: claude-haiku-4-5
  runner: linux-std
blueprint:
  worker: foreman
  start:
    to: spec
  stages:
    spec:
      worker: foreman
      prompt: Draft spec.
      to: implement
    implement:
      worker: coder
      prompt: Implement change.
      to: review
    review:
      worker: reviewer
      prompt: Review change.
      to: end
x-lion:
  requiredGateDominators:
    - targetStage: implement
      guardStage: spec
    - targetStage: review
      guardStage: implement
  restrictedSecrets:
    PROD_KEY:
      - foreman
`
  );
  writeTreeFile(
    root,
    "workers/foreman/worker.md",
    `---
workerRole: foreman
secrets:
  - CI_TOKEN
  - PROD_KEY
---
Orchestrate the factory.
`
  );
  writeTreeFile(
    root,
    "workers/coder/worker.md",
    `---
workerRole: implement
---
Implement scoped changes.
`
  );
  writeTreeFile(
    root,
    "workers/reviewer/worker.md",
    `---
workerRole: review
secrets: []
---
Review independently.
`
  );
  writeTreeFile(
    root,
    "runners/linux-std.yaml",
    `platform:
  os: linux
  linux:
    dockerImage: oven/bun:1.3.11
`
  );
  writeTreeFile(
    root,
    "webhooks/events.yaml",
    `authMode: signature
signatureScheme: hmac-sha256
secretName: CI_TOKEN
deliveryIdHeader: X-Delivery-Id
`
  );
  writeTreeFile(
    root,
    "skills/shared-skill/SKILL.md",
    `---
name: shared-skill
description: Factory-wide skill
---
Factory body.
`
  );
  writeTreeFile(
    root,
    "workers/reviewer/skills/shared-skill/SKILL.md",
    `---
name: shared-skill
description: Worker-scoped override skill
---
Reviewer override body.
`
  );
  writeTreeFile(
    root,
    "scorers/quality/scorer.md",
    `---
name: Quality Scorer
stages:
  - review
labels:
  - value: pass
    score: 1.0
  - value: fail
    score: 0.0
passingScore: 0.8
samplingRate: 100
---
Grade strictly.
`
  );
  writeTreeFile(
    root,
    "benchmarks/core/suite.yaml",
    `name: Core Bench
stage: implement
configurations:
  - name: default
    workers:
      - worker: coder
        model: claude-sonnet-4-6
tasks:
  - t1
`
  );
  writeTreeFile(
    root,
    "benchmarks/core/tasks/t1.yaml",
    `title: Task 1
prompt: Fix bug
successCriteria: Tests pass
startingRepoRefs:
  - github.com:acme/svc@4b825dc642cb6eb9a060e54bf8d69288fbee4904
`
  );
};

describe("Open Factory Spec v0.1 parser, Datalog verifier, proofs, and semantic PR diff", () => {
  it.prop(
    "YAML and frontmatter parser normalizes CRLF/CR, preserves values, and strictly rejects duplicate keys",
    { keyA: safeSlug, keyB: safeSlug, valA: safeSlug, valB: safeSlug },
    ({ keyA, keyB, valA, valB }) => {
      const k2 = keyA === keyB ? `${keyB}_2` : keyB;
      const md = `---\r\n${keyA}: ${valA}\r\n${k2}: ${valB}\r\n---\r\nBody line 1\r\nBody line 2`;
      const parsed = parseFrontmatterMarkdown(md);
      expect(parsed.frontmatter[keyA]).toBe(valA);
      expect(parsed.frontmatter[k2]).toBe(valB);
      expect(parsed.body).toBe("Body line 1\nBody line 2");

      const dupYaml = `${keyA}: ${valA}\n${keyA}: ${valB}\n`;
      expect(() => parseYamlMapping(dupYaml)).toThrow(
        /Duplicate YAML mapping key/
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "the published YAML selects the same Codex settings as each configured worker",
    [Schema.Literals(["architect", "implementer", "reviewer"])],
    ([worker]) => {
      const page = JSON.parse(
        readFileSync(
          resolve(
            REPO_FACTORY_DIR,
            "../docs-model/pages/how-to/software-factory.json"
          ),
          "utf8"
        )
      );
      const unq = (v: unknown): unknown =>
        Array.isArray(v) && v.length === 2 && v[0] === "quote" ? v[1] : v;
      const blocks = page
        .slice(1)
        .filter((f: unknown[]) => Array.isArray(f) && f[0] === "fact")
        .map((f: unknown[]) =>
          (typeof f[1] === "string" ? f.slice(1) : (f[1] as unknown[])).map(unq)
        )
        .filter(
          (row: unknown[]) => row[0] === "doc_block" && row[3] === "code"
        );
      const [yaml, shell] = blocks.map(
        (row: unknown[]) => row[4] as { code: string; lang: string }
      );
      expect(yaml.lang).toBe("yaml");
      expect(shell.code).toContain("bench lion-factory-bench --dry-run");
      const { frontmatter } = parseFrontmatterMarkdown(
        readFileSync(
          join(REPO_FACTORY_DIR, "workers", worker, "worker.md"),
          "utf8"
        )
      );
      expect(parseYamlMapping(yaml.code)).toEqual({
        harness: frontmatter.harness,
      });
    }
  );

  it.effect.prop(
    "resolves one ACP route per worker, preserving clearable reasoning and plain model isolation",
    { name: safeSlug, level: Schema.Literals(["high", "xhigh"]) },
    ({ name, level }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-providers-"));
        try {
          writeValidBaseFactory(dir, name);
          const file = join(dir, "factory.yaml");
          writeFileSync(
            file,
            readFileSync(file, "utf8").replace(
              "model: claude-sonnet-4-6",
              "harness:\n    type: codex\n    model: gpt-6.3-astra\n    reasoningLevel: " +
                level
            )
          );
          writeTreeFile(
            dir,
            "workers/coder/worker.md",
            "---\nharness:\n  type: codex\n  model: " +
              name +
              "\n  reasoningLevel: null\n---\nCode."
          );
          writeTreeFile(
            dir,
            "workers/reviewer/worker.md",
            `---\nmodel: ${name}\n---\nReview.`
          );
          const rows = await queryFactory(dir, [
            "effective_worker_acp",
            "?w",
            "?provider",
            "?model",
            "?level",
          ]);
          expect(rows).toHaveLength(3);
          expect(rows).toEqual(
            expect.arrayContaining([
              {
                w: "foreman",
                provider: "codex",
                model: "gpt-6.3-astra",
                level,
              },
              { w: "coder", provider: "codex", model: name, level: "" },
              {
                w: "reviewer",
                provider: "antigravity",
                model: name,
                level: "",
              },
            ])
          );
          writeTreeFile(
            dir,
            "workers/coder/worker.md",
            "---\nharness:\n  type: " +
              name +
              "\n  model: gpt-6.3-astra\n---\nCode."
          );
          expect((await verifyFactoryTree(dir)).ok).toBe(false);
          expect(
            await queryFactory(dir, [
              "effective_worker_acp",
              ["quote", "coder"],
              "?p",
              "?m",
              "?l",
            ])
          ).toEqual([]);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "valid OFS trees resolve dual inheritance chains, worker skill shadowing, dominator proofs, and why provenance",
    { factoryName: safeSlug },
    ({ factoryName }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-ofs-valid-"));
        try {
          writeValidBaseFactory(dir, factoryName);
          const report = await verifyFactoryTree(dir);
          expect(report.ok).toBe(true);
          expect(report.violations).toEqual([]);
          expect(
            report.obligations.every(
              (o) =>
                o.valid === o.applicable &&
                o.proved === o.applicable &&
                !o.vacuous
            )
          ).toBe(true);

          // Scorers inherit from scorerDefaults (haiku), never workerDefaults (sonnet).
          const scorerModels = await queryFactory(dir, [
            "effective_scorer_model",
            ["quote", "quality"],
            "?m",
          ]);
          expect(scorerModels).toEqual([{ m: "claude-haiku-4-5" }]);

          // Worker-scoped skill shadows factory-wide skill on name collision.
          const reviewerSkill = await queryFactory(dir, [
            "effective_worker_skill",
            ["quote", "reviewer"],
            ["quote", "shared-skill"],
            "?path",
            "?origin",
          ]);
          expect(reviewerSkill).toEqual([
            {
              origin: "worker",
              path: "workers/reviewer/skills/shared-skill/SKILL.md",
            },
          ]);

          // Reviewer explicitly cleared secrets: [] so negative why explains absence.
          const whyNoSecret = (await explainFactoryFact(dir, [
            "effective_worker_secret",
            "reviewer",
            "CI_TOKEN",
          ])) as Record<string, unknown>;
          expect("absent" in whyNoSecret).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "every OFS v0.1 cross-file and x-lion fault is caught by verifyFactoryTree and surfaced as gainedViolation in diffFactoryTrees",
    { factoryName: safeSlug },
    ({ factoryName }) =>
      Effect.promise(async () => {
        for (const [fault, code] of Object.entries(faultCodes)) {
          const baseDir = mkdtempSync(join(tmpdir(), "lion-ofs-base-"));
          const candDir = mkdtempSync(join(tmpdir(), "lion-ofs-cand-"));
          try {
            writeValidBaseFactory(baseDir, factoryName);
            writeValidBaseFactory(candDir, factoryName);

            switch (fault) {
              case "bad-schema-version":
                writeTreeFile(
                  candDir,
                  "factory.yaml",
                  `schemaVersion: "9.9"\nname: ${factoryName}\nrepositories:\n  - owner: acme\n    name: svc\nworkerDefaults:\n  model: claude-sonnet-4-6\n`
                );
                break;
              case "missing-foreman":
                writeTreeFile(
                  candDir,
                  "workers/foreman/worker.md",
                  "---\nworkerRole: custom\n---\nNot foreman.\n"
                );
                break;
              case "unreachable-end":
                writeTreeFile(
                  candDir,
                  "factory.yaml",
                  `schemaVersion: "0.1"\nname: ${factoryName}\nrepositories:\n  - owner: acme\n    name: svc\nworkerDefaults:\n  model: claude-sonnet-4-6\n  runner: linux-std\nblueprint:\n  worker: foreman\n  start:\n    to: spec\n  stages:\n    spec:\n      worker: foreman\n      prompt: Loop forever.\n      to: spec\n`
                );
                break;
              case "bypassed-gate-dominator":
                writeTreeFile(
                  candDir,
                  "factory.yaml",
                  `schemaVersion: "0.1"\nname: ${factoryName}\ncodeForges:\n  - github\nrepositories:\n  - owner: acme\n    name: svc\nworkerDefaults:\n  model: claude-sonnet-4-6\n  runner: linux-std\nblueprint:\n  worker: foreman\n  start:\n    to: triage\n  stages:\n    triage:\n      worker: foreman\n      prompt: Route.\n      to:\n        - stage: spec\n          when: complex\n        - stage: implement\n          when: bypass\n    spec:\n      worker: foreman\n      prompt: Spec.\n      to: implement\n    implement:\n      worker: coder\n      prompt: Code.\n      to: end\nx-lion:\n  requiredGateDominators:\n    - targetStage: implement\n      guardStage: spec\n`
                );
                break;
              case "restricted-secret-leak":
                writeTreeFile(
                  candDir,
                  "workers/coder/worker.md",
                  "---\nworkerRole: implement\nsecrets:\n  - PROD_KEY\n---\nLeaked prod key.\n"
                );
                break;
              case "credential-webhook-header":
                writeTreeFile(
                  candDir,
                  "webhooks/events.yaml",
                  "authMode: token\nsecretName: CI_TOKEN\ndeliveryIdHeader: Authorization\n"
                );
                break;
              case "stage-automation-override":
                writeTreeFile(
                  candDir,
                  "automations/bad/automation.md",
                  "---\nstage: review\nmodel: claude-opus-4-6\ntriggers:\n  - provider: github\n    event: pull_request_opened\n---\nInvalid override.\n"
                );
                break;
              case "bad-benchmark-sha":
                writeTreeFile(
                  candDir,
                  "benchmarks/core/tasks/t1.yaml",
                  "title: Task 1\nprompt: Fix bug\nsuccessCriteria: Tests pass\nstartingRepoRefs:\n  - github.com:acme/svc@not-a-valid-40-char-sha\n"
                );
                break;
              default:
                throw new Error(`Unexpected fault ${String(fault)}`);
            }

            const candReport = await verifyFactoryTree(candDir);
            expect(candReport.ok).toBe(false);
            expect(candReport.violations.map((v) => v.code)).toContain(code);

            const diff = await diffFactoryTrees(baseDir, candDir);
            expect(diff.gainedViolations.map((v) => v.code)).toContain(code);
            if (fault === "restricted-secret-leak") {
              expect(
                diff.secretPermissionChanges.some(
                  (c) =>
                    c.worker === "coder" &&
                    c.secret === "PROD_KEY" &&
                    c.weight === 1
                )
              ).toBe(true);
            }
          } finally {
            rmSync(baseDir, { force: true, recursive: true });
            rmSync(candDir, { force: true, recursive: true });
          }
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "repository factory/ passes all 8 non-vacuous Lion formal proofs and produces verifiable Ed25519 ProofEnvelopes",
    { seed: safeSlug },
    () =>
      Effect.promise(async () => {
        const keyPair = await generateSigningKeyPair();
        const report = await verifyFactoryTree(REPO_FACTORY_DIR, { keyPair });
        expect(report.ok).toBe(true);
        expect(report.violations).toEqual([]);
        expect(report.obligations.length).toBe(8);
        expect(
          report.obligations.every(
            (o) => o.applicable && o.proved && !o.vacuous && o.valid
          )
        ).toBe(true);
        expect(report.envelope).toBeDefined();
        const verified = await verifyFactoryEnvelope(
          report.envelope as NonNullable<typeof report.envelope>
        );
        expect(verified.valid).toBe(true);
        expect(verified.signatureValid).toBe(true);

        // Workers opt into Codex without changing the default for Gemini stages.
        const defaultHarnessTypes = await queryFactory(REPO_FACTORY_DIR, [
          "worker_default",
          ["quote", "harness_type"],
          "?t",
        ]);
        const workerHarnessTypes = await queryFactory(REPO_FACTORY_DIR, [
          "worker_field",
          "?w",
          ["quote", "harness_type"],
          "?_",
          "?t",
        ]);
        expect(defaultHarnessTypes).toEqual([]);
        expect(workerHarnessTypes).toHaveLength(3);
        expect(workerHarnessTypes).toEqual(
          expect.arrayContaining(
            ["architect", "implementer", "reviewer"].map((w) => ({
              w,
              t: "codex",
            }))
          )
        );
      }),
    { arbitrary: { runs: 4 } }
  );
});
