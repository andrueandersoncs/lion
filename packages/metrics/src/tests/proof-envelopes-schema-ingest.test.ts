import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { ModelAdapter } from "@lionlang/agent/runtime";
import { checkCertificateFile } from "@lionlang/cli/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  generateSigningKeyPair,
  verifyProofEnvelope,
} from "@lionlang/core/logic/envelope";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { parseProjectPrimeArgs } from "../../project-prime.ts";
import { parseQualityArgs } from "../../quality.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import { createPolicyProofEnvelope, type PolicyReport } from "../policy.ts";
import {
  DEFAULT_ATTESTATION_KEY_ENV,
  resolveAttestationKeyPair,
} from "../proof-envelope-attestation.ts";
import {
  decideAttestationGate,
  decideIngestCollectVerdict,
  selectAttestationSigningMode,
  shouldPersistKeyMaterial,
} from "../proof-envelope-attestation-kernel.ts";
import { createQualityProofEnvelope, type QualityReport } from "../quality.ts";
import {
  createReleaseProofEnvelope,
  type PublicPackageInfo,
  parseReleaseArgs,
} from "../release.ts";
import {
  parseRunnerArgs,
  runQuarantinedResearchExtraction,
} from "../research-runner.ts";
import { REPOSITORY } from "../sources.ts";
import {
  exportAndVerifyProjectOssie,
  ingestFrictionLedgersWithLion,
  ingestResearchInboxWithLion,
} from "../typed-ingest-collectors.ts";
import { between, word } from "./generators.ts";

const boolArb = Schema.Boolean;

describe("Dogfooding Ed25519 ProofEnvelope, lion check-certificate, lionProgramJsonSchema, and lion ingest/ossie", () => {
  it.prop(
    "proof-envelope-attestation-kernel enforces fail-closed gating, ephemeral/env key precedence, and zero private-key persistence",
    {
      allowEphemeral: boolArb,
      allowRejects: boolArb,
      certValid: boolArb,
      envValid: boolArb,
      hasEnvKey: boolArb,
      isSigned: boolArb,
      lossCount: between(0, 5),
      rejectCount: between(0, 5),
      requireSigned: boolArb,
    },
    ({
      allowEphemeral,
      allowRejects,
      certValid,
      envValid,
      hasEnvKey,
      isSigned,
      lossCount,
      rejectCount,
      requireSigned,
    }) => {
      const keyMode = selectAttestationSigningMode(hasEnvKey, allowEphemeral);
      if (hasEnvKey) {
        expect(keyMode).toBe("env-jwk");
      } else if (allowEphemeral) {
        expect(keyMode).toBe("ephemeral-ed25519");
      } else {
        expect(keyMode).toBe("unsigned");
      }

      expect(shouldPersistKeyMaterial(true)).toBe(false);
      expect(shouldPersistKeyMaterial(false)).toBe(true);

      const gate = decideAttestationGate(
        envValid,
        certValid,
        requireSigned,
        isSigned
      );
      if (gate === "accept") {
        expect(envValid).toBe(true);
        expect(certValid).toBe(true);
        expect(!requireSigned || isSigned).toBe(true);
      }

      const ingestVerdict = decideIngestCollectVerdict(
        lossCount,
        rejectCount,
        allowRejects
      );
      if (lossCount > 0) {
        expect(ingestVerdict).toBe("failed-loss");
      } else if (rejectCount > 0 && !allowRejects) {
        expect(ingestVerdict).toBe("failed-rejects");
      } else if (rejectCount > 0) {
        expect(ingestVerdict).toBe("accepted-with-rejects");
      } else {
        expect(ingestVerdict).toBe("clean");
      }
    }
  );

  it.effect.prop(
    "createPolicyProofEnvelope, createReleaseProofEnvelope, and createQualityProofEnvelope sign with ephemeral Ed25519 keys, pass lion check-certificate, never persist private key material, and fail closed on tampering",
    {
      factCount: between(1, 5000),
      pkgSlug: word,
      unifiedHealthPct: between(50, 100),
    },
    ({ factCount, pkgSlug, unifiedHealthPct }) =>
      Effect.gen(function* () {
        const tmp = mkdtempSync(join(tmpdir(), "lion-attest-prop-"));
        try {
          const policyReport: PolicyReport = {
            factCount,
            ok: true,
            violations: [],
          };
          const polAtt = yield* createPolicyProofEnvelope(policyReport, {
            writeDir: tmp,
          });
          expect(polAtt.bundle.ok).toBe(true);
          expect(polAtt.bundle.envelope.algorithm).toBe("Ed25519");
          expect(polAtt.bundle.gateVerdict).toBe("accept");
          expect(polAtt.written?.ok).toBe(true);
          expect(polAtt.written?.checkCertificate.valid).toBe(true);

          const verifiedEnv = yield* verifyProofEnvelope(
            polAtt.bundle.envelope,
            polAtt.bundle.publicKeyJwk
          );
          expect(verifiedEnv.valid).toBe(true);

          const writtenEnvelopeText = readFileSync(
            polAtt.written?.envelopePath ?? "",
            "utf8"
          );
          expect(writtenEnvelopeText).not.toContain('"d":');

          const tamperedPath = join(tmp, "tampered.artifact.json");
          writeFileSync(tamperedPath, '{"tampered":true}', "utf8");
          const tamperedCheck = checkCertificateFile(
            polAtt.written?.certificatePath ?? "",
            tamperedPath
          );
          expect(tamperedCheck.valid).toBe(false);

          const pkgs: readonly PublicPackageInfo[] = [
            {
              deps: [],
              dir: `packages/${pkgSlug}`,
              name: `@lionlang/${pkgSlug}`,
              version: "0.27.0",
            },
          ];
          const relAtt = yield* createReleaseProofEnvelope(pkgs, [], [], {
            writeDir: tmp,
          });
          expect(relAtt.bundle.ok).toBe(true);
          expect(relAtt.written?.checkCertificate.valid).toBe(true);

          const fakeQuality = {
            metrics: [
              {
                axis: "literal",
                id: "m1",
                quality: "cohesion",
                value: unifiedHealthPct / 100,
              },
            ],
            proof: {
              proofs: {
                completeness: { holds: true, obligations: [] },
                comprehensiveness: { holds: true, obligations: [] },
                correctness: { holds: true, obligations: [] },
              },
            },
            unifiedHealth: unifiedHealthPct / 100,
          } as unknown as QualityReport;
          const qualAtt = yield* createQualityProofEnvelope(fakeQuality, {
            writeDir: tmp,
          });
          expect(qualAtt.bundle.ok).toBe(true);
          expect(qualAtt.written?.checkCertificate.valid).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "resolveAttestationKeyPair loads an env-supplied Ed25519 JWK without reading committed key files and strips private key material from publicKeyJwk",
    () =>
      Effect.gen(function* () {
        const pair = yield* generateSigningKeyPair();
        const privJwk = (yield* Effect.promise(() =>
          globalThis.crypto.subtle.exportKey("jwk", pair.privateKey)
        )) as Record<string, unknown>;
        const envName = `${DEFAULT_ATTESTATION_KEY_ENV}_TEST`;
        process.env[envName] = JSON.stringify(privJwk);
        try {
          const resolved = yield* resolveAttestationKeyPair({
            envVarName: envName,
          });
          expect(resolved.mode).toBe("env-jwk");
          expect(resolved.keyPair.publicKeyJwk.d).toBeUndefined();
          expect(resolved.keyPair.publicKeyJwk.kty).toBe("OKP");
        } finally {
          delete process.env[envName];
        }
      })
  );

  it.effect.prop(
    "typed lion ingest collector cleanly ingests valid research inbox rows and fails closed on missing required columns while recording queryable ingest_reject rows",
    {
      badId: word,
      goodId: word,
    },
    ({ badId, goodId }) =>
      Effect.gen(function* () {
        const uniqueGood = `good-${goodId}`;
        const uniqueGood2 = `good2-${badId}`;
        const cleanInbox = JSON.stringify({
          items: [
            {
              domain: "pl_compilers",
              id: uniqueGood,
              status: "pending",
              title: "Valid Lead 1",
              url: `https://example.com/${uniqueGood}`,
            },
            {
              domain: "pl_compilers",
              id: uniqueGood2,
              status: "pending",
              title: "Valid Lead 2",
              url: `https://example.com/${uniqueGood2}`,
            },
          ],
        });
        const cleanRes = yield* ingestResearchInboxWithLion(
          REPOSITORY,
          cleanInbox,
          true
        );
        expect(cleanRes.ok).toBe(true);
        expect(cleanRes.verdict).toBe("clean");
        expect(cleanRes.rowCount).toBe(2);
        expect(cleanRes.rejectCount).toBe(0);
        expect(cleanRes.lossCount).toBe(0);
        expect(cleanRes.lionProgram.length).toBeGreaterThan(0);

        const missingUrlInbox = JSON.stringify({
          items: [
            {
              domain: "pl_compilers",
              id: uniqueGood,
              status: "pending",
              title: "Valid Lead",
              url: `https://example.com/${uniqueGood}`,
            },
            {
              domain: "pl_compilers",
              id: `bad-${badId}`,
              status: "pending",
              title: "Missing URL Row",
            },
          ],
        });
        const lossRes = yield* ingestResearchInboxWithLion(
          REPOSITORY,
          missingUrlInbox,
          true
        );
        expect(lossRes.rowCount).toBe(1);
        expect(lossRes.rejectCount).toBe(1);
        expect(lossRes.lossCount).toBeGreaterThan(0);
        expect(lossRes.verdict).toBe("failed-loss");
        expect(lossRes.ok).toBe(false);
      })
  );

  it.effect(
    "typed lion ingest processes live policy/friction ledgers and exportAndVerifyProjectOssie round-trips Project DB ontology",
    () =>
      Effect.gen(function* () {
        const frictionRes = yield* ingestFrictionLedgersWithLion(
          REPOSITORY,
          true
        );
        expect(frictionRes.ok).toBe(true);
        expect(frictionRes.rowCount).toBeGreaterThan(0);
        expect(frictionRes.lossCount).toBe(0);

        const database = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "work_item", ["id", "status"]],
            ["fact", ["work_item", "w1", "open"]],
          ] as never,
          stdlib,
          { database }
        );
        const tmp = mkdtempSync(join(tmpdir(), "lion-ossie-rt-"));
        try {
          const ossieRes = exportAndVerifyProjectOssie({ database }, tmp);
          expect(ossieRes.ok).toBe(true);
          expect(ossieRes.importedFormCount).toBeGreaterThan(0);
          expect(ossieRes.writtenFiles.length).toBe(3);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it("wires opt-in constrainedLionSchema into research-runner quarantined extraction and parses new CLI options", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-qextract-schema-"));
    try {
      const sourceText =
        "Ed25519 ProofEnvelope signatures bind query verdicts to model hashes.";
      writeFileSync(join(tmp, "src-1.txt"), sourceText, "utf8");
      const fakeAdapter: ModelAdapter = {
        generate: () =>
          Effect.succeed({
            text: JSON.stringify([
              {
                id: "c1",
                quote: "Ed25519 ProofEnvelope signatures bind query verdicts",
                says: { has: true },
                source: "src-1",
              },
            ]),
          }),
        summarize: () => Effect.succeed(""),
      };

      const optedIn = await runQuarantinedResearchExtraction({
        constrainedLionSchema: true,
        modelAdapter: fakeAdapter,
        provider: "agy",
        repoRoot: REPOSITORY,
        sourceId: "src-1",
        sourcesDir: tmp,
        sourceText,
        url: "https://example.com/src-1",
      });
      expect(optedIn.ok).toBe(true);
      expect(optedIn.constrainedSchema?.enabled).toBe(true);
      expect(optedIn.constrainedSchema?.dialect).toBe("query");

      const optedOut = await runQuarantinedResearchExtraction({
        constrainedLionSchema: false,
        modelAdapter: fakeAdapter,
        provider: "agy",
        repoRoot: REPOSITORY,
        sourceId: "src-1",
        sourcesDir: tmp,
        sourceText,
        url: "https://example.com/src-1",
      });
      expect(optedOut.ok).toBe(true);
      expect(optedOut.constrainedSchema?.enabled).toBe(false);
      expect(optedOut.constrainedSchema?.mode).toBe("disabled-opt-out");

      expect(parseReleaseArgs(["verify", "--attest", tmp]).attestDir).toBe(tmp);
      expect(parseQualityArgs(["--attest", tmp]).attestDir).toBe(tmp);
      expect(parseProjectPrimeArgs(["--ossie-dir", tmp]).ossieDir).toBe(tmp);
      expect(
        parseRunnerArgs([
          "quarantined-extract",
          "--id",
          "src-1",
          "--constrained-schema",
        ]).constrainedSchema
      ).toBe(true);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  it("evaluates Mission Control modular formal spec and TLA+ model with 12/12 proof/valid? = true", () => {
    const formalPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/proof-envelopes-schema-ingest.formal.lion.json"
    );
    const tlaPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/proof-envelopes-schema-ingest.tla.lion.json"
    );
    const formalProg = JSON.parse(readFileSync(formalPath, "utf8")) as unknown;
    const tlaProg = JSON.parse(readFileSync(tlaPath, "utf8")) as unknown;

    const formalOut = Effect.runSync(
      run(formalProg as never, stdlib, { database: new LogicDatabase() })
    ) as readonly {
      readonly holds: boolean;
      readonly name: string;
      readonly valid: boolean;
    }[];
    const tlaOut = Effect.runSync(
      run(tlaProg as never, stdlib, { database: new LogicDatabase() })
    ) as readonly {
      readonly holds: boolean;
      readonly name: string;
      readonly valid: boolean;
    }[];

    expect(formalOut.length).toBe(8);
    expect(tlaOut.length).toBe(4);
    for (const row of [...formalOut, ...tlaOut]) {
      expect(row.holds).toBe(true);
      expect(row.valid).toBe(true);
    }

    const opsVerify = runOpsFormalVerification();
    expect(opsVerify.length).toBeGreaterThan(0);
    for (const o of opsVerify) {
      expect(o.holds).toBe(true);
      expect(o.valid).toBe(true);
    }
    expect(
      opsVerify.some((o) => o.name.includes("proof-envelopes-schema-ingest:"))
    ).toBe(true);
    expect(
      opsVerify.some((o) =>
        o.name.includes("tla:attestation_envelope_cert_and_zero_key_safety")
      )
    ).toBe(true);
  });
});
