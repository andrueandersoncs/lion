/**
 * Signed Ed25519 ProofEnvelope and lion check-certificate attestation helpers using ephemeral or env-provided keys (zero committed private keys) for release, policy, and quality runs.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  canonicalSortedJson,
  createProofEnvelope,
  type EnvelopeVerification,
  generateSigningKeyPair,
  type ProofEnvelope,
  type PublicKeyJwk,
  type SigningKeyPair,
  sha256Hex,
  verifyProofEnvelope,
} from "@lionlang/core/logic/envelope";
import {
  createReleaseCertificate,
  verifyReleaseCertificate,
} from "@lionlang/core/logic/verify";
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

/** Constructs a SHA-256 content-addressed release-certificate entry suitable for lion check-certificate replay. */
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

/** Signs an Ed25519 ProofEnvelope and a lion check-certificate release certificate, verifies both offline, and gates via kernel-proved decideAttestationGate. */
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
    const certificate = createReleaseCertificate(artifactText, input.entries);
    const envelopeVerification = yield* verifyProofEnvelope(
      envelope,
      resolvedKey.keyPair.publicKeyJwk
    );
    const certVerification = verifyReleaseCertificate(
      certificate,
      artifactText
    );
    const gateVerdict = decideAttestationGate(
      envelopeVerification.valid,
      certVerification.valid,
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

/** Writes public-only ProofEnvelope, release certificate, and canonical artifact files to outDir and independently verifies them via @lionlang/cli checkCertificateFile (lion check-certificate). */
export const writeAndCheckAttestationBundle = (
  outDir: string,
  basename: string,
  bundle: SignedAttestationBundle
): WrittenAttestationFiles => {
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
  const checkCertificate = verifyReleaseCertificate(
    JSON.parse(readFileSync(certificatePath, "utf8")),
    readFileSync(artifactPath, "utf8")
  );
  return {
    artifactPath,
    certificatePath,
    checkCertificate,
    envelopePath,
    ok: bundle.ok && checkCertificate.valid,
  };
};
