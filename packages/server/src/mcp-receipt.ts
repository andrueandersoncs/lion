/**
 * Unforgeable HMAC-SHA256 MCP Tool-Receipt Provenance Kernel (`Workstream W3: TrustClosure`).
 * Mirrors Section 3 of `.lion/proofs/kernel-v2/TrustClosure.lean`: canonical sorted unique
 * `ReceiptCapMask`, `capMaskSubset`, key-sorted SHA-256 `canonicalReceiptDigest`, injective
 * length-prefixed HMAC-SHA256 mint/verify (`timingSafeEqual`), and `issuedTags` `ReceiptWorld`.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type ReceiptCapMask = readonly string[];

export interface ReceiptPayload {
  readonly argsDigest: string;
  readonly callId: string;
  readonly capMask: ReceiptCapMask;
  readonly epoch: number;
  readonly resultDigest: string;
  readonly toolName: string;
}

export interface ToolReceipt extends ReceiptPayload {
  readonly hmacTag: string;
}

export interface VerifyToolReceiptOptions {
  readonly allowedCaps: readonly string[];
  readonly argsDigest: string;
  readonly callId: string;
  readonly expectedEpoch: number;
  readonly resultDigest: string;
  readonly toolName: string;
}

export type ReceiptVerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export interface ReceiptClaim {
  readonly argsDigest: string;
  readonly callId: string;
  readonly resultDigest: string;
  readonly toolName: string;
}

export interface ReceiptWorld {
  readonly allowedCaps: ReceiptCapMask;
  readonly expectedEpoch: number;
  readonly issuedTags: ReadonlySet<string>;
  readonly secretKey: string;
}

const DOMAIN_TAG = "lion.mcp.receipt.v1";
const HEX_64_RE = /^[0-9a-f]{64}$/;
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.isWellFormed();
const isNat = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const normEpoch = (n: number) => (n === 0 ? 0 : n);
const isValidCap = (v: unknown): v is string => isNonEmpty(v) && v.trim() === v;
const fail = (reason: string): ReceiptVerifyResult => ({ ok: false, reason });

const isDenseCapArray = (caps: unknown): caps is readonly string[] => {
  if (!Array.isArray(caps)) {
    return false;
  }
  for (let i = 0; i < caps.length; i += 1) {
    if (!(Object.hasOwn(caps, i) && isValidCap(caps[i]))) {
      return false;
    }
  }
  return true;
};

/** Canonicalizes a capability list into a strictly sorted, deduplicated `ReceiptCapMask`. */
export const canonicalizeCapMask = (
  caps: readonly string[]
): ReceiptCapMask => {
  if (!Array.isArray(caps)) {
    throw new RangeError("capMask must be an array");
  }
  const unique = new Set<string>();
  for (let i = 0; i < caps.length; i += 1) {
    if (!(Object.hasOwn(caps, i) && isValidCap(caps[i]))) {
      throw new RangeError(`invalid cap at [${i}]`);
    }
    unique.add(caps[i] as string);
  }
  return [...unique].sort(cmpStr);
};

const isCanonicalCapMask = (caps: unknown): caps is ReceiptCapMask => {
  if (!isDenseCapArray(caps)) {
    return false;
  }
  for (let i = 1; i < caps.length; i += 1) {
    if (cmpStr(caps[i - 1] as string, caps[i] as string) >= 0) {
      return false;
    }
  }
  return true;
};

/** Constructive capability containment predicate (`capSetSubB_iff_le`): true iff `sub ⊆ sup`. */
export const capMaskSubset = (
  sub: ReceiptCapMask,
  sup: ReceiptCapMask
): boolean => {
  if (!(isDenseCapArray(sub) && isDenseCapArray(sup))) {
    return false;
  }
  const supSet = new Set(sup);
  for (const cap of sub) {
    if (!supSet.has(cap)) {
      return false;
    }
  }
  return true;
};

const encodeCanonicalJson = (value: unknown, active: Set<object>): string => {
  if (value === null) {
    return "null";
  }
  const kind = typeof value;
  if (kind === "boolean") {
    return value ? "true" : "false";
  }
  if (kind === "string") {
    if (!(value as string).isWellFormed()) {
      throw new RangeError("lone UTF-16 surrogate in string");
    }
    return JSON.stringify(value);
  }
  if (kind === "number") {
    if (!Number.isFinite(value as number)) {
      throw new RangeError(`non-finite number ${String(value)}`);
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (kind !== "object") {
    throw new TypeError(`unsupported JSON value type "${kind}"`);
  }
  const obj = value as object;
  if (active.has(obj)) {
    throw new TypeError("circular reference");
  }
  active.add(obj);
  try {
    if (Array.isArray(obj)) {
      const items: string[] = [];
      for (let i = 0; i < obj.length; i += 1) {
        if (!Object.hasOwn(obj, i) || obj[i] === undefined) {
          throw new TypeError(`sparse or undefined element at array[${i}]`);
        }
        items.push(encodeCanonicalJson(obj[i], active));
      }
      return `[${items.join(",")}]`;
    }
    const proto: unknown = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError("non-plain object unsupported in canonical digest");
    }
    const rec = obj as Record<string, unknown>;
    const pairs: string[] = [];
    for (const k of Object.keys(rec).sort(cmpStr)) {
      if (!k.isWellFormed()) {
        throw new RangeError("lone UTF-16 surrogate in object key");
      }
      if (rec[k] !== undefined) {
        pairs.push(
          `${JSON.stringify(k)}:${encodeCanonicalJson(rec[k], active)}`
        );
      }
    }
    return `{${pairs.join(",")}}`;
  } finally {
    active.delete(obj);
  }
};

/** Computes a deterministic key-sorted canonical JSON SHA-256 lowercase hex digest. */
export const canonicalReceiptDigest = (value: unknown): string =>
  createHash("sha256")
    .update(encodeCanonicalJson(value, new Set<object>()), "utf8")
    .digest("hex");

const u32be = (n: number): Buffer => {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n, 0);
  return b;
};

const pushField = (parts: Buffer[], value: string): void => {
  const bytes = Buffer.from(value, "utf8");
  parts.push(u32be(bytes.byteLength), bytes);
};

/** Injective length-prefixed encoding of all 6 `ReceiptPayload` fields (`MacInjective`). */
const encodeReceiptPreimage = (p: ReceiptPayload): Buffer => {
  const parts: Buffer[] = [];
  for (const f of [
    DOMAIN_TAG,
    p.callId,
    p.toolName,
    p.argsDigest,
    p.resultDigest,
  ]) {
    pushField(parts, f);
  }
  parts.push(u32be(p.capMask.length));
  for (const cap of p.capMask) {
    pushField(parts, cap);
  }
  pushField(parts, String(p.epoch));
  return Buffer.concat(parts);
};

const hmacBytes = (secretKey: string, payload: ReceiptPayload): Buffer =>
  createHmac("sha256", Buffer.from(secretKey, "utf8"))
    .update(encodeReceiptPreimage(payload))
    .digest();

const reqStr = (v: string, label: string): void => {
  if (!isNonEmpty(v)) {
    throw new RangeError(`${label} must be non-empty well-formed UTF-16`);
  }
};

/** Mints a canonical, length-prefixed HMAC-SHA256 signed `ToolReceipt`. */
export const mintToolReceipt = (
  secretKey: string,
  p: ReceiptPayload
): ToolReceipt => {
  reqStr(secretKey, "secretKey");
  reqStr(p.callId, "callId");
  reqStr(p.toolName, "toolName");
  reqStr(p.argsDigest, "argsDigest");
  reqStr(p.resultDigest, "resultDigest");
  if (!isNat(p.epoch)) {
    throw new RangeError(`invalid epoch ${String(p.epoch)}`);
  }
  const canonical: ReceiptPayload = {
    argsDigest: p.argsDigest,
    callId: p.callId,
    capMask: canonicalizeCapMask(p.capMask),
    epoch: normEpoch(p.epoch),
    resultDigest: p.resultDigest,
    toolName: p.toolName,
  };
  return {
    ...canonical,
    hmacTag: hmacBytes(secretKey, canonical).toString("hex"),
  };
};

/** Fail-closed constant-time MCP tool-receipt verifier (`TrustClosure.verifyReceipt`). */
export const verifyToolReceipt = (
  secretKey: string,
  o: VerifyToolReceiptOptions,
  r: ToolReceipt
): ReceiptVerifyResult => {
  if (!isNonEmpty(secretKey)) {
    return fail("invalid secretKey");
  }
  if (
    o === null ||
    typeof o !== "object" ||
    r === null ||
    typeof r !== "object"
  ) {
    return fail("malformed receipt or options");
  }
  const lazyChecks: readonly (readonly [() => boolean, string])[] = [
    [
      () => isNonEmpty(o.toolName) && isNonEmpty(r.toolName),
      "invalid toolName",
    ],
    [() => isNonEmpty(o.callId) && isNonEmpty(r.callId), "invalid callId"],
    [
      () => isNonEmpty(o.argsDigest) && isNonEmpty(o.resultDigest),
      "invalid digest",
    ],
    [() => isNat(o.expectedEpoch) && isNat(r.epoch), "invalid epoch"],
    [() => isDenseCapArray(o.allowedCaps), "invalid allowedCaps"],
    [() => isCanonicalCapMask(r.capMask), "non-canonical capMask"],
    [
      () => r.callId === o.callId && r.toolName === o.toolName,
      "header mismatch",
    ],
    [
      () => r.argsDigest === o.argsDigest && r.resultDigest === o.resultDigest,
      "digest mismatch",
    ],
    [() => normEpoch(r.epoch) === normEpoch(o.expectedEpoch), "epoch mismatch"],
    [() => capMaskSubset(r.capMask, o.allowedCaps), "capability escalation"],
    [
      () => isNonEmpty(r.hmacTag) && HEX_64_RE.test(r.hmacTag),
      "malformed hmacTag",
    ],
  ];
  for (const [pred, reason] of lazyChecks) {
    if (!pred()) {
      return fail(reason);
    }
  }
  const expected = hmacBytes(secretKey, {
    argsDigest: o.argsDigest,
    callId: o.callId,
    capMask: r.capMask,
    epoch: normEpoch(o.expectedEpoch),
    resultDigest: o.resultDigest,
    toolName: o.toolName,
  });
  return timingSafeEqual(Buffer.from(r.hmacTag, "hex"), expected)
    ? { ok: true }
    : fail("hmacTag mismatch");
};

/** Constructs a validated, defensively copied `ReceiptWorld`. */
export const createReceiptWorld = (opts: {
  readonly allowedCaps: readonly string[];
  readonly expectedEpoch: number;
  readonly issuedTags?: Iterable<string>;
  readonly secretKey: string;
}): ReceiptWorld => {
  reqStr(opts.secretKey, "secretKey");
  if (!isNat(opts.expectedEpoch)) {
    throw new RangeError(`invalid expectedEpoch ${String(opts.expectedEpoch)}`);
  }
  const issuedTags = new Set<string>();
  for (const tag of opts.issuedTags ?? []) {
    if (!(isNonEmpty(tag) && HEX_64_RE.test(tag))) {
      throw new RangeError(`invalid issued hmacTag "${String(tag)}"`);
    }
    issuedTags.add(tag);
  }
  return {
    allowedCaps: canonicalizeCapMask(opts.allowedCaps),
    expectedEpoch: normEpoch(opts.expectedEpoch),
    issuedTags,
    secretKey: opts.secretKey,
  };
};

/** Mints a receipt under `world` and returns it alongside an updated `ReceiptWorld` recording its tag. */
export const issueWorldReceipt = (
  world: ReceiptWorld,
  payload: Omit<ReceiptPayload, "epoch"> & { readonly epoch?: number }
): { readonly receipt: ToolReceipt; readonly world: ReceiptWorld } => {
  const receipt = mintToolReceipt(world.secretKey, {
    ...payload,
    epoch: payload.epoch ?? world.expectedEpoch,
  });
  return {
    receipt,
    world: {
      ...world,
      issuedTags: new Set([...world.issuedTags, receipt.hmacTag]),
    },
  };
};

/** Authoritative ProofKernel checker (`TrustClosure.checkReceiptClaim`) requiring `verifyToolReceipt` AND `issuedTags`. */
export const checkReceiptClaim = (
  world: ReceiptWorld,
  receipt: ToolReceipt,
  claim: ReceiptClaim
): ReceiptVerifyResult => {
  if (
    world === null ||
    typeof world !== "object" ||
    claim === null ||
    typeof claim !== "object"
  ) {
    return fail("malformed world or claim");
  }
  if (!(world.issuedTags instanceof Set)) {
    return fail("invalid issuedTags");
  }
  const res = verifyToolReceipt(
    world.secretKey,
    {
      ...claim,
      allowedCaps: world.allowedCaps,
      expectedEpoch: world.expectedEpoch,
    },
    receipt
  );
  return res.ok
    ? world.issuedTags.has(receipt.hmacTag)
      ? { ok: true }
      : fail("unissued receipt: hmacTag not in world.issuedTags")
    : res;
};
