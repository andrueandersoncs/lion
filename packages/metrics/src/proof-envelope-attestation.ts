/**
 * Signed Ed25519 ProofEnvelope and summary attestation helpers using ephemeral or env-provided keys (zero committed private keys) for release, policy, and quality runs.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  canonicalSortedJson,
  createProofEnvelope,
  createReleaseCertificate,
  type EnvelopeVerification,
  generateSigningKeyPair,
  isPlainObject,
  type LogicDatabase,
  type ProofEnvelope,
  type PublicKeyJwk,
  type SigningKeyPair,
  sha256Hex,
  verifyProofEnvelope,
} from "@lionlang/core/logic";
import { Effect } from "effect";
import {
  decideAttestationGate,
  selectAttestationSigningMode,
  shouldPersistKeyMaterial,
} from "./proof-envelope-attestation-kernel.ts";

export interface AttestationCertEntry {
  readonly codeHash: string;
  readonly interfaceHash: string;
  readonly name: string;
  readonly proof?: unknown;
  readonly verdict: string;
}

export interface ResolvedAttestationKey {
  readonly keyPair: SigningKeyPair;
  readonly mode: "env-jwk" | "ephemeral-ed25519";
}

export interface SignedAttestationInput {
  readonly artifactPayload: unknown;
  readonly claim?: unknown;
  readonly database: LogicDatabase;
  readonly entries: readonly AttestationCertEntry[];
  readonly envVarName?: string;
  readonly issuer: string;
  readonly keyPair?: SigningKeyPair;
  readonly kind: "policy" | "quality" | "release";
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly proof?: unknown;
  readonly query: unknown;
  readonly result: unknown;
}

export interface CertificateCheckResult {
  readonly attested: number;
  readonly checked: number;
  readonly failures: readonly string[];
  readonly valid: boolean;
}

export interface SignedAttestationBundle {
  readonly artifactText: string;
  readonly certificate: Readonly<Record<string, unknown>>;
  readonly certVerification: CertificateCheckResult;
  readonly envelope: ProofEnvelope;
  readonly envelopeVerification: EnvelopeVerification;
  readonly gateVerdict:
    | "accept"
    | "reject-unsigned"
    | "reject-envelope"
    | "reject-certificate";
  readonly kind: "policy" | "quality" | "release";
  readonly ok: boolean;
  readonly publicKeyJwk: PublicKeyJwk;
  readonly signingMode: "env-jwk" | "ephemeral-ed25519";
}

export interface WrittenAttestationFiles {
  readonly artifactPath: string;
  readonly certificatePath: string;
  readonly checkCertificate: CertificateCheckResult;
  readonly envelopePath: string;
  readonly ok: boolean;
}

export const DEFAULT_ATTESTATION_KEY_ENV: string =
  "LION_ATTESTATION_PRIVATE_JWK";

/** Imports an Ed25519 signing key pair from a JSON-encoded JWK string supplied via environment variable, deriving a private-key-free publicKeyJwk. */
const importEnvEd25519KeyPair = (
  rawJwk: string
): Effect.Effect<SigningKeyPair, Error> => {
  return Effect.tryPromise({
    catch: (err) => new Error(`Invalid Ed25519 env JWK: ${String(err)}`),
    try: async () => {
      const parsed = JSON.parse(rawJwk) as Record<string, unknown>;
      const pubObj = Object.fromEntries(
        Object.entries(parsed).filter((entry) => entry[0] !== "d")
      ) as Record<string, unknown>;
      pubObj.key_ops = ["verify"];
      const privateKey = await globalThis.crypto.subtle.importKey(
        "jwk",
        parsed as never,
        { name: "Ed25519" },
        false,
        ["sign"]
      );
      const publicKey = await globalThis.crypto.subtle.importKey(
        "jwk",
        pubObj as never,
        { name: "Ed25519" },
        true,
        ["verify"]
      );
      const publicKeyJwk = (await globalThis.crypto.subtle.exportKey(
        "jwk",
        publicKey
      )) as unknown as PublicKeyJwk;
      return { privateKey, publicKey, publicKeyJwk };
    },
  });
};

/** Resolves an Ed25519 SigningKeyPair from an explicit runtime keyPair, an environment JWK variable, or fresh ephemeral Ed25519 keygen (never reads committed key files). */
export const resolveAttestationKeyPair = (
  options: {
    readonly envVarName?: string;
    readonly keyPair?: SigningKeyPair;
  } = {}
): Effect.Effect<ResolvedAttestationKey, unknown> => {
  if (options.keyPair !== undefined) {
    return Effect.succeed({
      keyPair: options.keyPair,
      mode: "ephemeral-ed25519",
    });
  }
  const envName = options.envVarName ?? DEFAULT_ATTESTATION_KEY_ENV;
  const rawEnv = process.env[envName] ?? "";
  const trimmedEnv = rawEnv.trim();
  const mode = selectAttestationSigningMode(trimmedEnv.length > 0, true);
  if (mode === "env-jwk") {
    return Effect.map(importEnvEd25519KeyPair(trimmedEnv), (kp) => ({
      keyPair: kp,
      mode: "env-jwk",
    }));
  }
  return Effect.map(generateSigningKeyPair(), (kp) => ({
    keyPair: kp,
    mode: "ephemeral-ed25519",
  }));
};

/** Constructs a SHA-256 content-addressed release-certificate entry suitable for summary replay. */
export const buildAttestationCertEntry = (
  name: string,
  payload: unknown,
  verdict: string,
  proof: unknown = undefined
): Effect.Effect<AttestationCertEntry, unknown> => {
  return Effect.map(sha256Hex(canonicalSortedJson(payload)), (digest) => ({
    codeHash: digest,
    interfaceHash: digest,
    name,
    verdict,
    ...(proof === undefined ? {} : { proof }),
  }));
};

const summaryNames = {
  release: "release-verify",
  policy: "policy-invariants",
  quality: "quality-6-cell-proof",
};
const summaryPassed = (
  kind: SignedAttestationInput["kind"],
  result: unknown
) => {
  if (!isPlainObject(result)) {
    return false;
  }
  if (kind === "quality") {
    return (
      result.allProofsHold === true &&
      typeof result.metricCount === "number" &&
      result.metricCount > 0
    );
  }
  if (result.ok !== true) {
    return false;
  }
  if (kind === "policy") {
    return (
      result.violationCount === 0 &&
      typeof result.factCount === "number" &&
      result.factCount > 0
    );
  }
  const pkgs = result.packages;
  return (
    result.lockDriftCount === 0 &&
    result.tarballErrorCount === 0 &&
    Array.isArray(pkgs) &&
    pkgs.length > 0 &&
    pkgs.every(
      (p) =>
        isPlainObject(p) &&
        typeof p.name === "string" &&
        p.name.trim() &&
        typeof p.version === "string" &&
        p.version.trim()
    ) &&
    new Set(pkgs.map((p) => p.name)).size === pkgs.length
  );
};
// A signature authenticates the report. These records count as attestations only.
// Keep the separate proof-certificate verifier exclusively for replayable proofs.
const checkSummary = (
  kind: SignedAttestationInput["kind"],
  cert: unknown,
  text: string
): CertificateCheckResult => {
  const expected = createReleaseCertificate(text, []).artifactHash;
  const entries =
    isPlainObject(cert) &&
    cert.kind === "lion-summary-attestation" &&
    cert.version === 1 &&
    cert.artifactHash === expected
      ? cert.entries
      : null;
  const entry =
    Array.isArray(entries) && entries.length === 1 ? entries[0] : null;
  const valid =
    isPlainObject(entry) &&
    entry.name === summaryNames[kind] &&
    entry.codeHash === expected &&
    entry.interfaceHash === expected &&
    entry.verdict === "attested" &&
    !("proof" in entry) &&
    summaryPassed(kind, JSON.parse(text));
  return {
    attested: valid ? 1 : 0,
    checked: 0,
    valid,
    failures: valid ? [] : ["Missing or failed summary check"],
  };
};

/** Signs an Ed25519 ProofEnvelope and a summary release certificate, verifies both offline, and gates via kernel-proved decideAttestationGate. */
export const createAndVerifyAttestationBundle = (
  input: SignedAttestationInput
): Effect.Effect<SignedAttestationBundle, unknown> => {
  return Effect.gen(function* () {
    const resolvedKey = yield* resolveAttestationKeyPair({
      ...(input.envVarName === undefined
        ? {}
        : { envVarName: input.envVarName }),
      ...(input.keyPair === undefined ? {} : { keyPair: input.keyPair }),
    });
    const artifactText = canonicalSortedJson(input.artifactPayload);
    const envelope = yield* createProofEnvelope({
      ...(input.claim === undefined ? {} : { claim: input.claim }),
      database: input.database,
      issuer: input.issuer,
      keyPair: resolvedKey.keyPair,
      ...(input.meta === undefined ? {} : { meta: input.meta }),
      ...(input.proof === undefined ? {} : { proof: input.proof }),
      query: input.query,
      result: input.result,
    });
    const certificate = {
      ...createReleaseCertificate(artifactText, input.entries),
      kind: "lion-summary-attestation",
      version: 1,
    };
    const envelopeVerification = yield* verifyProofEnvelope(
      envelope,
      resolvedKey.keyPair.publicKeyJwk
    );
    const certVerification = checkSummary(
      input.kind,
      certificate,
      artifactText
    );
    const gateVerdict = decideAttestationGate(
      envelopeVerification.valid,
      certVerification.valid &&
        canonicalSortedJson(input.result) === artifactText,
      true,
      envelope.algorithm === "Ed25519"
    );
    return {
      artifactText,
      certVerification,
      certificate,
      envelope,
      envelopeVerification,
      gateVerdict,
      kind: input.kind,
      ok: gateVerdict === "accept",
      publicKeyJwk: resolvedKey.keyPair.publicKeyJwk,
      signingMode: resolvedKey.mode,
    };
  });
};

/** Writes public-only ProofEnvelope, release certificate, and canonical artifact files to outDir and rechecks the persisted summary. */
export const writeAndCheckAttestationBundle = (
  outDir: string,
  basename: string,
  bundle: SignedAttestationBundle
): Effect.Effect<WrittenAttestationFiles, unknown> =>
  Effect.gen(function* () {
    if (!shouldPersistKeyMaterial(false)) {
      throw new Error("Refused to persist key material");
    }
    mkdirSync(outDir, { recursive: true });
    const artifactPath = join(outDir, `${basename}.artifact.json`);
    const certificatePath = join(outDir, `${basename}.certificate.json`);
    const envelopePath = join(outDir, `${basename}.envelope.json`);
    writeFileSync(artifactPath, bundle.artifactText, "utf8");
    writeFileSync(
      certificatePath,
      `${JSON.stringify(bundle.certificate, null, 2)}\n`,
      "utf8"
    );
    writeFileSync(
      envelopePath,
      `${JSON.stringify(bundle.envelope, null, 2)}\n`,
      "utf8"
    );
    const persisted = JSON.parse(
      readFileSync(envelopePath, "utf8")
    ) as ProofEnvelope;
    const signature = yield* verifyProofEnvelope(
      persisted,
      bundle.publicKeyJwk
    );
    const artifact = readFileSync(artifactPath, "utf8");
    const checkCertificate = checkSummary(
      bundle.kind,
      JSON.parse(readFileSync(certificatePath, "utf8")),
      artifact
    );
    return {
      artifactPath,
      certificatePath,
      checkCertificate,
      envelopePath,
      ok:
        bundle.ok &&
        checkCertificate.valid &&
        persisted.algorithm === "Ed25519" &&
        signature.valid &&
        canonicalSortedJson(persisted.payload.result) === artifact &&
        artifact === bundle.artifactText,
    };
  });
