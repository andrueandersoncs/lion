/**
 * Signed and hash-chained proof envelopes: canonical JSON hashing, HMAC/Ed25519 signing, and independent verification.
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import type { LogicDatabase } from "@/logic/database";
import {
  envelopeFailureReason,
  envelopeIsValid,
  selectEnvelopeHashMode,
  sortCanonicalValue,
} from "@/logic/envelope-kernel";
import { verifyProof } from "@/logic/proof";
import { saveDatabase } from "@/logic/snapshot";
import { proofSpecLogicError } from "@/logic/solver";
import {
  base64ToBytes,
  bytesToBase64,
  sha256HexBytes,
  sha256Utf8,
} from "@/modules/lib/encoding";

export interface SigningKeyPair {
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicKeyJwk: PublicKeyJwk;
}

export interface EnvelopePayload {
  readonly claim?: unknown;
  readonly issuer?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** SHA-256 hex digest of the canonical snapshot of the database at evaluation time. */
  readonly modelHash: string;
  /** Optional wire-encoded proof certificate, `proof/prove` result, or `why` tree. */
  readonly proof?: unknown;
  readonly query: unknown;
  readonly result: unknown;
  readonly timestampMs: number;
}

export interface ProofEnvelope {
  readonly algorithm: "Ed25519" | "unsigned";
  readonly payload: EnvelopePayload;
  readonly payloadHash: string;
  readonly publicKeyJwk?: PublicKeyJwk;
  readonly signature?: string;
  readonly version: 1 | 2;
}

export interface CreateEnvelopeOptions {
  readonly claim?: unknown;
  readonly database: LogicDatabase;
  readonly issuer?: string;
  readonly keyPair?: SigningKeyPair;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Optional precomputed Merkle root hash (e.g. from `snapshotDatabaseToProlly`). */
  readonly modelHash?: string;
  readonly proof?: unknown;
  readonly query: unknown;
  readonly result: unknown;
  readonly timestampMs?: number;
}

export interface EnvelopeVerification {
  readonly hashValid: boolean;
  readonly payloadHash: string;
  readonly proofValid: boolean | null;
  readonly reason?: string;
  readonly signatureValid: boolean | null;
  readonly valid: boolean;
}

export type PublicKeyJwk = Readonly<Record<string, unknown>>;

const envelopeError = (op: string, error: unknown): LogicError =>
  proofSpecLogicError("envelope", op, errorMessage(error));

/** Canonical JSON serialization with recursively sorted object keys for already wire-encoded JSON values (no extra encodeWire pass). */
export const canonicalSortedJson = (value: unknown): string =>
  JSON.stringify(sortCanonicalValue(value === undefined ? null : value));

/** Single-pass canonical wire JSON serialization: encodes Lion values via encodeWire, recursively sorts object keys, and stringifies deterministically. */
export const canonicalWireJson = (value: unknown): string =>
  canonicalSortedJson(encodeWire(value === undefined ? null : value));

/** Canonical JSON serialization with recursively sorted object keys (alias of canonicalWireJson; already applies encodeWire). */
export const canonicalJson = (value: unknown): string =>
  canonicalWireJson(value);

const bytesToBase64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(TRAILING_EQUALS, "");

const base64UrlToBytes = (text: string): Uint8Array =>
  base64ToBytes(
    text
      .replaceAll("-", "+")
      .replaceAll("_", "/")
      .padEnd(Math.ceil(text.length / 4) * 4, "=")
  );

/** Computes the lowercase hex SHA-256 digest of a UTF-8 string or raw binary bytes using Lion's unified byte-safe FIPS 180-4 SHA-256 implementation. */
export const sha256Hex = (
  input: string | Uint8Array
): Effect.Effect<string, LogicError> =>
  Effect.sync(() =>
    typeof input === "string" ? sha256Utf8(input) : sha256HexBytes(input)
  );

/** Generates an Ed25519 key pair for signing Lion proof envelopes. */
export const generateSigningKeyPair = (): Effect.Effect<
  SigningKeyPair,
  LogicError
> =>
  Effect.tryPromise({
    catch: (error) => envelopeError("Ed25519 keygen", error),
    try: async () => {
      const pair = (await globalThis.crypto.subtle.generateKey(
        { name: "Ed25519" },
        true,
        ["sign", "verify"]
      )) as unknown as CryptoKeyPair;
      const publicKeyJwk = (await globalThis.crypto.subtle.exportKey(
        "jwk",
        pair.publicKey
      )) as unknown as PublicKeyJwk;
      return {
        privateKey: pair.privateKey,
        publicKey: pair.publicKey,
        publicKeyJwk,
      };
    },
  });

/** Builds (and optionally Ed25519-signs) a tamper-evident `ProofEnvelope` binding the database model hash, query, verdict/result, and proof certificate. */
export const createProofEnvelope = (
  options: CreateEnvelopeOptions
): Effect.Effect<ProofEnvelope, LogicError> =>
  Effect.gen(function* () {
    const modelHash =
      options.modelHash ??
      sha256Utf8(canonicalWireJson(yield* saveDatabase(options.database)));
    const payload: EnvelopePayload = {
      ...(options.claim === undefined
        ? {}
        : { claim: encodeWire(options.claim) }),
      ...(options.issuer === undefined ? {} : { issuer: options.issuer }),
      ...(options.meta === undefined ? {} : { meta: options.meta }),
      modelHash,
      ...(options.proof === undefined
        ? {}
        : { proof: encodeWire(options.proof) }),
      query: encodeWire(options.query),
      result: encodeWire(options.result),
      timestampMs: options.timestampMs ?? Date.now(),
    };
    const payloadHash = sha256Utf8(canonicalSortedJson(payload));
    const { keyPair } = options;
    if (keyPair === undefined) {
      return { algorithm: "unsigned", payload, payloadHash, version: 2 };
    }
    const signature = yield* Effect.tryPromise({
      catch: (error) => envelopeError("signing", error),
      try: async () => {
        const sig = await globalThis.crypto.subtle.sign(
          "Ed25519",
          keyPair.privateKey,
          new TextEncoder().encode(payloadHash)
        );
        return bytesToBase64Url(new Uint8Array(sig));
      },
    });
    return {
      algorithm: "Ed25519",
      payload,
      payloadHash,
      publicKeyJwk: keyPair.publicKeyJwk,
      signature,
      version: 2,
    };
  });

const verifyEd25519Signature = (
  jwk: PublicKeyJwk | undefined,
  signature: string | undefined,
  payloadHash: string
): Effect.Effect<boolean, LogicError> => {
  if (jwk === undefined || signature === undefined) {
    return Effect.succeed(false);
  }
  return Effect.tryPromise({
    catch: () => new LogicError({ message: "Signature verification failed." }),
    try: async () => {
      try {
        const key = await globalThis.crypto.subtle.importKey(
          "jwk",
          jwk as never,
          { name: "Ed25519" },
          false,
          ["verify"]
        );
        const sigBytes = base64UrlToBytes(signature);
        return await globalThis.crypto.subtle.verify(
          "Ed25519",
          key,
          sigBytes.buffer.slice(
            sigBytes.byteOffset,
            sigBytes.byteOffset + sigBytes.byteLength
          ) as ArrayBuffer,
          new TextEncoder().encode(payloadHash)
        );
      } catch {
        return false;
      }
    },
  });
};

/** Independently verifies a `ProofEnvelope` offline: 1. Recomputes and checks `payloadHash` against canonicalized payload. 2. Verifies the Ed25519 signature against `trustedPublicKeyJwk` (or the embedded key if no pinned key is given). 3. Runs Lion's trusted proof kernel (`verifyProof`) on any attached proof. */
export const verifyProofEnvelope = (
  envelope: ProofEnvelope,
  trustedPublicKeyJwk?: PublicKeyJwk
): Effect.Effect<EnvelopeVerification, LogicError> =>
  Effect.gen(function* () {
    const hashMode = selectEnvelopeHashMode(envelope.version);
    const recomputedHash =
      hashMode === "v2-single-pass"
        ? sha256Utf8(canonicalSortedJson(envelope.payload))
        : hashMode === "v1-compat"
          ? sha256Utf8(canonicalWireJson(envelope.payload))
          : "";
    const hashValid =
      hashMode !== "unsupported" && recomputedHash === envelope.payloadHash;
    let signatureValid: boolean | null = null;
    if (envelope.algorithm === "Ed25519") {
      signatureValid = yield* verifyEd25519Signature(
        trustedPublicKeyJwk ?? envelope.publicKeyJwk,
        envelope.signature,
        envelope.payloadHash
      );
    } else if (trustedPublicKeyJwk !== undefined) {
      signatureValid = false;
    }
    let proofValid: boolean | null = null;
    if (envelope.payload.proof !== undefined) {
      const decodedProof = yield* decodeWire(envelope.payload.proof);
      const decodedClaim =
        envelope.payload.claim === undefined
          ? undefined
          : yield* decodeWire(envelope.payload.claim);
      proofValid = verifyProof(decodedProof, decodedClaim);
    }
    const valid = envelopeIsValid(hashValid, signatureValid, proofValid);
    const reason = envelopeFailureReason(hashValid, signatureValid, proofValid);
    return {
      hashValid,
      payloadHash: recomputedHash,
      proofValid,
      ...(reason === undefined ? {} : { reason }),
      signatureValid,
      valid,
    };
  });

const TRAILING_EQUALS = /=+$/;
