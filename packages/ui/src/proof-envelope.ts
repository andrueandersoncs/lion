/**
 * Lightweight WebCrypto Ed25519 cryptographic ProofEnvelope sealing & verification
 * built on `@lionlang/core`'s pure SHA-256 and Prolly/Merkle database snapshot roots.
 * Zero `node:*` imports — works identically in Bun, Node >= 20, and browsers.
 */

import {
  canonicalSortedJson,
  type DatalogEngine,
  sha256Hex,
  snapshotDatabase,
} from "@lionlang/core";

export interface SigningKeyPair {
  readonly algorithm: "Ed25519";
  readonly privateKey: string;
  readonly publicKey: string;
}

export interface ProofEnvelope {
  readonly algorithm: "Ed25519";
  readonly createdAt: string;
  readonly databaseRoot: string;
  readonly digest: string;
  readonly issuer: string;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly proof?: unknown;
  readonly publicKey: string;
  readonly query: unknown;
  readonly result: unknown;
  readonly signature: string;
  readonly version: 1;
}

export interface ProofEnvelopeVerification {
  readonly digestValid: boolean;
  readonly reason?: string;
  readonly signatureValid: boolean;
  readonly valid: boolean;
}

export interface CreateProofEnvelopeOptions {
  readonly database?: DatalogEngine;
  readonly issuer: string;
  readonly keyPair: SigningKeyPair;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly proof?: unknown;
  readonly query: unknown;
  readonly result: unknown;
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = "";
  for (const byte of bytes) {
    bin += String.fromCharCode(byte);
  }
  return btoa(bin);
};

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(text);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
};

/** Converts BigInt, Set, and Map values inside proof certificates into deterministic JSON. */
export const normalizeCertForJson = (value: unknown): unknown => {
  if (typeof value === "bigint") {
    return { $bigint: value.toString() };
  }
  if (value instanceof Set) {
    return { $set: [...value].map(normalizeCertForJson) };
  }
  if (value instanceof Map) {
    return {
      $map: [...value.entries()].map(([k, v]) => [
        normalizeCertForJson(k),
        normalizeCertForJson(v),
      ]),
    };
  }
  if (Array.isArray(value)) {
    return value.map(normalizeCertForJson);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = normalizeCertForJson(v);
      }
    }
    return out;
  }
  return value;
};

const envelopePayload = (env: {
  readonly algorithm: "Ed25519";
  readonly createdAt: string;
  readonly databaseRoot: string;
  readonly issuer: string;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly proof?: unknown;
  readonly publicKey: string;
  readonly query: unknown;
  readonly result: unknown;
  readonly version: 1;
}): string =>
  canonicalSortedJson(
    normalizeCertForJson({
      algorithm: env.algorithm,
      createdAt: env.createdAt,
      databaseRoot: env.databaseRoot,
      issuer: env.issuer,
      ...(env.meta === undefined ? {} : { meta: env.meta }),
      ...(env.proof === undefined ? {} : { proof: env.proof }),
      publicKey: env.publicKey,
      query: env.query,
      result: env.result,
      version: env.version,
    })
  );

/** Generates an Ed25519 signing key pair encoded as base64 PKCS8/SPKI strings. */
export const generateSigningKeyPair = async (): Promise<SigningKeyPair> => {
  const kp = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const privateBuf = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const publicBuf = await crypto.subtle.exportKey("spki", kp.publicKey);
  return {
    algorithm: "Ed25519",
    privateKey: toBase64(new Uint8Array(privateBuf)),
    publicKey: toBase64(new Uint8Array(publicBuf)),
  };
};

/** Seals a verification result, optional De Bruijn proof, and DB Merkle root in an Ed25519 envelope. */
export const createProofEnvelope = async (
  opts: CreateProofEnvelopeOptions
): Promise<ProofEnvelope> => {
  const createdAt = new Date().toISOString();
  const databaseRoot = opts.database
    ? snapshotDatabase(opts.database).merkleRoot
    : sha256Hex("empty");
  const normalizedProof =
    opts.proof === undefined ? undefined : normalizeCertForJson(opts.proof);
  const base = {
    algorithm: "Ed25519" as const,
    createdAt,
    databaseRoot,
    issuer: opts.issuer,
    ...(opts.meta === undefined ? {} : { meta: opts.meta }),
    ...(normalizedProof === undefined ? {} : { proof: normalizedProof }),
    publicKey: opts.keyPair.publicKey,
    query: opts.query,
    result: opts.result,
    version: 1 as const,
  };
  const digest = sha256Hex(envelopePayload(base));
  const privKey = await crypto.subtle.importKey(
    "pkcs8",
    fromBase64(opts.keyPair.privateKey),
    "Ed25519",
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign(
    "Ed25519",
    privKey,
    new TextEncoder().encode(digest)
  );
  return {
    ...base,
    digest,
    signature: toBase64(new Uint8Array(sigBuf)),
  };
};

/** Independently verifies a ProofEnvelope's canonical SHA-256 digest and Ed25519 signature. */
export const verifyProofEnvelope = async (
  envelope: ProofEnvelope
): Promise<ProofEnvelopeVerification> => {
  const expectedDigest = sha256Hex(envelopePayload(envelope));
  const digestValid = expectedDigest === envelope.digest;
  try {
    const pubKey = await crypto.subtle.importKey(
      "spki",
      fromBase64(envelope.publicKey),
      "Ed25519",
      false,
      ["verify"]
    );
    const signatureValid = await crypto.subtle.verify(
      "Ed25519",
      pubKey,
      fromBase64(envelope.signature),
      new TextEncoder().encode(envelope.digest)
    );
    return {
      digestValid,
      signatureValid,
      valid: digestValid && signatureValid,
      ...(digestValid && signatureValid
        ? {}
        : {
            reason: digestValid
              ? "Ed25519 signature mismatch"
              : "Canonical digest mismatch",
          }),
    };
  } catch (e) {
    return {
      digestValid,
      reason: e instanceof Error ? e.message : String(e),
      signatureValid: false,
      valid: false,
    };
  }
};
