import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  canonicalizeCapMask,
  canonicalReceiptDigest,
  capMaskSubset,
  checkReceiptClaim,
  createReceiptWorld,
  issueWorldReceipt,
  mintToolReceipt,
  type ReceiptClaim,
  type ToolReceipt,
  type VerifyToolReceiptOptions,
  verifyToolReceipt,
} from "../mcp-receipt.ts";

const ALL_CAPS = [
  "pure",
  "read-db",
  "write-db",
  "state",
  "eval",
  "prove",
  "clock",
] as const;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const tokenArb = Arbitrary.schema(
  Schema.Literals([
    "alpha",
    "beta",
    "db.query",
    "db.read",
    "shell.exec",
    "a|b",
    "b|c",
    "call-01",
    "call-99",
  ])
);

const capsFromBits = (bits: number): readonly string[] =>
  ALL_CAPS.filter((_, idx) => ((bits >> idx) & 1) === 1);

const flipHex = (hex: string): string =>
  `${hex[0] === "0" ? "1" : "0"}${hex.slice(1)}`;

describe("W3 MCP Tool-Receipt Provenance Kernel (`TrustClosure.lean` Section 3)", () => {
  it.prop(
    "satisfies mint/verify round-trip soundness, canonical JSON digest invariance, and capMaskSubset laws",
    {
      allowedBits: intBetween(0, 127),
      argA: intBetween(-500, 500),
      argB: tokenArb,
      callId: tokenArb,
      epoch: intBetween(0, 10_000),
      resA: intBetween(-500, 500),
      secretKey: tokenArb,
      subBits: intBetween(0, 127),
      toolName: tokenArb,
    },
    ({
      allowedBits,
      argA,
      argB,
      callId,
      epoch,
      resA,
      secretKey,
      subBits,
      toolName,
    }) => {
      const allowedCaps = capsFromBits(allowedBits);
      const unsortedMask = capsFromBits(allowedBits & subBits).toReversed();
      const capMask = canonicalizeCapMask(unsortedMask);
      expect(capMaskSubset(capMask, allowedCaps)).toBe(true);
      expect(capMaskSubset(capMask, capMask)).toBe(true);

      const argsDigest1 = canonicalReceiptDigest({
        nested: { x: argA, y: argB },
        z: -0,
      });
      const argsDigest2 = canonicalReceiptDigest({
        nested: { y: argB, x: argA },
        z: 0,
      });
      expect(argsDigest1).toBe(argsDigest2);
      expect(argsDigest1).toMatch(/^[0-9a-f]{64}$/);
      const resultDigest = canonicalReceiptDigest({ ok: true, value: resA });

      const receipt = mintToolReceipt(secretKey, {
        argsDigest: argsDigest1,
        callId,
        capMask: unsortedMask,
        epoch,
        resultDigest,
        toolName,
      });
      expect(receipt.capMask).toEqual(capMask);
      expect(receipt.hmacTag).toMatch(/^[0-9a-f]{64}$/);
      expect(
        verifyToolReceipt(
          secretKey,
          {
            allowedCaps,
            argsDigest: argsDigest2,
            callId,
            expectedEpoch: epoch,
            resultDigest,
            toolName,
          },
          receipt
        )
      ).toEqual({ ok: true });
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "rejects tampering with ANY field (callId, toolName, argsDigest, resultDigest, epoch, capMask, hmacTag, secretKey) and non-canonical masks",
    {
      argVal: intBetween(0, 1000),
      callId: tokenArb,
      epoch: intBetween(0, 1000),
      resVal: intBetween(0, 1000),
      secretKey: tokenArb,
      toolName: tokenArb,
    },
    ({ argVal, callId, epoch, resVal, secretKey, toolName }) => {
      const allowedCaps = ["pure", "read-db"] as const;
      const argsDigest = canonicalReceiptDigest({ a: argVal });
      const resultDigest = canonicalReceiptDigest({ r: resVal });
      const receipt = mintToolReceipt(secretKey, {
        argsDigest,
        callId,
        capMask: allowedCaps,
        epoch,
        resultDigest,
        toolName,
      });
      const base: VerifyToolReceiptOptions = {
        allowedCaps,
        argsDigest,
        callId,
        expectedEpoch: epoch,
        resultDigest,
        toolName,
      };
      const badArgs = canonicalReceiptDigest({ a: argVal + 1 });
      const badRes = canonicalReceiptDigest({ r: resVal + 1 });
      const wide = mintToolReceipt(secretKey, {
        argsDigest,
        callId,
        capMask: ["pure", "read-db", "write-db"],
        epoch,
        resultDigest,
        toolName,
      });

      const reject = (k: string, o: VerifyToolReceiptOptions, r: ToolReceipt) =>
        expect(verifyToolReceipt(k, o, r).ok).toBe(false);
      reject(secretKey, base, { ...receipt, callId: `${callId}-x` });
      for (const patch of [
        { callId: `${callId}-x` },
        { toolName: `${toolName}-x` },
        { toolName: "" },
        { argsDigest: badArgs },
        { resultDigest: badRes },
      ]) {
        reject(secretKey, { ...base, ...patch }, { ...receipt, ...patch });
      }
      reject(secretKey, { ...base, expectedEpoch: epoch + 1 }, receipt);
      reject(
        secretKey,
        { ...base, expectedEpoch: epoch + 1 },
        { ...receipt, epoch: epoch + 1 }
      );
      for (const badR of [
        wide,
        { ...wide, capMask: [...allowedCaps] },
        { ...receipt, capMask: ["read-db", "pure"] },
        { ...receipt, capMask: ["pure", "pure"] },
        { ...receipt, hmacTag: flipHex(receipt.hmacTag) },
        { ...receipt, hmacTag: receipt.hmacTag.slice(0, 32) },
        { ...receipt, hmacTag: receipt.hmacTag.toUpperCase() },
      ]) {
        reject(secretKey, base, badR);
      }
      reject(`${secretKey}-wrong`, base, receipt);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "prevents length-prefix boundary collisions across delimiter-containing fields",
    {
      epoch: intBetween(0, 100),
      prefix: tokenArb,
      secretKey: tokenArb,
      suffix: tokenArb,
    },
    ({ epoch, prefix, secretKey, suffix }) => {
      const digest = canonicalReceiptDigest({ p: prefix, s: suffix });
      const r1 = mintToolReceipt(secretKey, {
        argsDigest: digest,
        callId: `${prefix}|${suffix}`,
        capMask: ["a,b"],
        epoch,
        resultDigest: digest,
        toolName: "z",
      });
      const r2 = mintToolReceipt(secretKey, {
        argsDigest: digest,
        callId: prefix,
        capMask: ["a", "b"],
        epoch,
        resultDigest: digest,
        toolName: `${suffix}|z`,
      });
      expect(r1.hmacTag).not.toBe(r2.hmacTag);
      expect(
        verifyToolReceipt(
          secretKey,
          {
            allowedCaps: ["a", "b", "a,b"],
            argsDigest: digest,
            callId: r2.callId,
            expectedEpoch: epoch,
            resultDigest: digest,
            toolName: r2.toolName,
          },
          { ...r2, hmacTag: r1.hmacTag }
        ).ok
      ).toBe(false);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "enforces authoritative ReceiptWorld issuedTags soundness & Control 7 unissued claim rejection",
    {
      argVal: intBetween(0, 500),
      epoch: intBetween(0, 500),
      resVal: intBetween(0, 500),
      secretKey: tokenArb,
    },
    ({ argVal, epoch, resVal, secretKey }) => {
      const baseWorld = createReceiptWorld({
        allowedCaps: ["pure", "read-db"],
        expectedEpoch: epoch,
        secretKey,
      });
      const argsDigest = canonicalReceiptDigest({ argVal });
      const resultDigest = canonicalReceiptDigest({ resVal });
      const realClaim: ReceiptClaim = {
        argsDigest,
        callId: "call-real",
        resultDigest,
        toolName: "db.read",
      };
      const fakeClaim: ReceiptClaim = {
        argsDigest,
        callId: "call-unissued",
        resultDigest,
        toolName: "db.read",
      };

      const { receipt: realReceipt, world } = issueWorldReceipt(baseWorld, {
        ...realClaim,
        capMask: ["pure", "read-db"],
      });
      expect(checkReceiptClaim(world, realReceipt, realClaim)).toEqual({
        ok: true,
      });

      // Control 7: Even with real secretKey, unissued claim is rejected by checkReceiptClaim!
      const forgedWithKey = mintToolReceipt(secretKey, {
        ...fakeClaim,
        capMask: ["pure", "read-db"],
        epoch,
      });
      expect(
        verifyToolReceipt(
          secretKey,
          {
            allowedCaps: world.allowedCaps,
            expectedEpoch: world.expectedEpoch,
            ...fakeClaim,
          },
          forgedWithKey
        )
      ).toEqual({ ok: true });
      expect(checkReceiptClaim(world, forgedWithKey, fakeClaim).ok).toBe(false);
      expect(
        checkReceiptClaim(
          world,
          { ...forgedWithKey, hmacTag: realReceipt.hmacTag },
          fakeClaim
        ).ok
      ).toBe(false);
      expect(
        checkReceiptClaim(
          { ...world, allowedCaps: ["pure"] },
          realReceipt,
          realClaim
        ).ok
      ).toBe(false);
      expect(
        checkReceiptClaim(
          { ...world, expectedEpoch: epoch + 1 },
          realReceipt,
          realClaim
        ).ok
      ).toBe(false);
    },
    { arbitrary: { runs: 35 } }
  );

  it("reproduces Lean Controls 3, 4, and 6 against weakened verifiers", () => {
    const [key, ruleSafe] = ["secret-777", ["pure", "read-db"] as const];
    const [d111, d222, d999] = [111, 222, 999].map(canonicalReceiptDigest) as [
      string,
      string,
      string,
    ];
    const mk = (
      callId: string,
      toolName: string,
      capMask: readonly string[],
      epoch: number
    ) =>
      mintToolReceipt(key, {
        argsDigest: d111,
        callId,
        capMask,
        epoch,
        resultDigest: d222,
        toolName,
      });

    // Control 3: unsigned verifier accepts tampered resultDigest; verifyToolReceipt rejects
    const tampered: ToolReceipt = {
      ...mk("1", "db.query", ruleSafe, 5),
      resultDigest: d999,
    };
    expect(
      tampered.callId === "1" &&
        tampered.resultDigest === d999 &&
        capMaskSubset(tampered.capMask, ruleSafe)
    ).toBe(true);
    expect(
      verifyToolReceipt(
        key,
        {
          allowedCaps: ruleSafe,
          argsDigest: d111,
          callId: "1",
          expectedEpoch: 5,
          resultDigest: d999,
          toolName: "db.query",
        },
        tampered
      ).ok
    ).toBe(false);

    // Control 4: epoch-blind accepts stale epoch-1 replay at epoch 2; verifyToolReceipt rejects
    const stale = mk("1", "db.read", ruleSafe, 1);
    const sOpts = {
      allowedCaps: ruleSafe,
      argsDigest: d111,
      callId: "1",
      resultDigest: d222,
      toolName: "db.read",
    };
    expect(
      verifyToolReceipt(key, { ...sOpts, expectedEpoch: stale.epoch }, stale).ok
    ).toBe(true);
    expect(
      verifyToolReceipt(key, { ...sOpts, expectedEpoch: 2 }, stale).ok
    ).toBe(false);

    // Control 6: cap-blind accepts hostAll under pureOnly; verifyToolReceipt rejects
    const wide = mk("9", "shell.exec", ALL_CAPS, 3);
    const wOpts = {
      argsDigest: d111,
      callId: "9",
      expectedEpoch: 3,
      resultDigest: d222,
      toolName: "shell.exec",
    };
    expect(
      verifyToolReceipt(key, { ...wOpts, allowedCaps: wide.capMask }, wide).ok
    ).toBe(true);
    expect(
      verifyToolReceipt(key, { ...wOpts, allowedCaps: ["pure"] }, wide).ok
    ).toBe(false);
  });

  it("fails closed on lone surrogates, non-array/sparse capMask, non-plain digest inputs, -0 epoch, and scales to 500 receipts", () => {
    // Blocker 3: non-plain objects, sparse arrays, non-finite, undefined, bigint, cycles rejected
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    const sparseArr = new Array<number>(2);
    sparseArr[0] = 1;
    for (const badRange of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "bad-\uD800",
      { "k-\uDFFF": 1 },
    ]) {
      expect(() => canonicalReceiptDigest(badRange)).toThrow(RangeError);
    }
    for (const badType of [
      undefined,
      [1, undefined],
      1n,
      cyc,
      new Array(1),
      sparseArr,
      new Date(0),
      new Map([["a", 1]]),
      new Set([1]),
      /abc/,
      new Error("boom"),
      new Uint8Array([1, 2]),
      new Object("hi"),
      new Object(1),
      new Object(true),
    ]) {
      expect(() => canonicalReceiptDigest(badType)).toThrow(TypeError);
    }
    // Null-prototype plain objects and valid surrogate pairs (emoji) succeed identically
    const nullProto = Object.assign(
      Object.create(null) as Record<string, unknown>,
      { a: "🚀" }
    );
    expect(canonicalReceiptDigest(nullProto)).toBe(
      canonicalReceiptDigest({ a: "🚀" })
    );

    const d = canonicalReceiptDigest({ ok: true });
    const basePay = {
      argsDigest: d,
      callId: "1",
      capMask: ["pure"],
      epoch: 0,
      resultDigest: d,
      toolName: "t",
    };

    // Blocker 1: lone UTF-16 surrogates rejected across all receipt fields & secretKey
    const lone = "x-\uD800";
    for (const [k, p] of [
      ["", basePay],
      [lone, basePay],
      ["k", { ...basePay, callId: lone }],
      ["k", { ...basePay, toolName: lone }],
      ["k", { ...basePay, argsDigest: lone }],
      ["k", { ...basePay, resultDigest: lone }],
      ["k", { ...basePay, capMask: [lone] }],
      ["k", { ...basePay, epoch: -1 }],
      ["k", { ...basePay, capMask: [""] }],
    ] as const) {
      expect(() => mintToolReceipt(k, p)).toThrow(RangeError);
    }
    const sparseMask = new Array<string>(2);
    sparseMask[0] = "pure";
    expect(() =>
      mintToolReceipt("k", { ...basePay, capMask: sparseMask })
    ).toThrow(RangeError);
    expect(capMaskSubset(sparseMask, ["pure"])).toBe(false);
    expect(capMaskSubset(["pure"], sparseMask)).toBe(false);

    // Risk 2: mintToolReceipt normalizes -0 epoch to +0 and drops stray properties
    const mintedZero = mintToolReceipt("k", {
      ...basePay,
      epoch: -0,
      ...({ extra: "ignored" } as Record<string, unknown>),
    });
    expect(Object.is(mintedZero.epoch, 0)).toBe(true);
    expect("extra" in mintedZero).toBe(false);

    // Blocker 1 & 2: verifyToolReceipt & checkReceiptClaim return { ok: false } (never throw!)
    const valid = mintToolReceipt("k", basePay);
    const baseOpts: VerifyToolReceiptOptions = {
      allowedCaps: ["pure"],
      argsDigest: d,
      callId: "1",
      expectedEpoch: 0,
      resultDigest: d,
      toolName: "t",
    };
    const badVerifyCases: readonly (readonly [
      string,
      VerifyToolReceiptOptions,
      ToolReceipt,
    ])[] = [
      [
        "k",
        baseOpts,
        { ...valid, capMask: null as unknown as readonly string[] },
      ],
      [
        "k",
        baseOpts,
        { ...valid, capMask: "pure" as unknown as readonly string[] },
      ],
      ["k", baseOpts, { ...valid, capMask: sparseMask }],
      ["k", { ...baseOpts, allowedCaps: sparseMask }, valid],
      ["k", baseOpts, null as unknown as ToolReceipt],
      [lone, baseOpts, valid],
      ...(["callId", "toolName", "argsDigest", "resultDigest"] as const).map(
        (field) =>
          [
            "k",
            { ...baseOpts, [field]: lone },
            { ...valid, [field]: lone },
          ] as const
      ),
    ];
    for (const [k, o, r] of badVerifyCases) {
      expect(verifyToolReceipt(k, o, r).ok).toBe(false);
    }

    expect(() =>
      createReceiptWorld({
        allowedCaps: ["pure"],
        expectedEpoch: 0,
        issuedTags: ["not-hex"],
        secretKey: "k",
      })
    ).toThrow(RangeError);

    let world = createReceiptWorld({
      allowedCaps: ["pure", "read-db", "prove"],
      expectedEpoch: 7,
      secretKey: "scale-secret-key",
    });
    const issued: {
      readonly claim: ReceiptClaim;
      readonly receipt: ToolReceipt;
    }[] = [];
    for (let i = 0; i < 500; i += 1) {
      const claim: ReceiptClaim = {
        argsDigest: canonicalReceiptDigest({ i, q: "select" }),
        callId: `call-${i}`,
        resultDigest: canonicalReceiptDigest({ rows: [i, i * 2] }),
        toolName: i % 2 === 0 ? "db.query" : "prove.sat",
      };
      const step = issueWorldReceipt(world, {
        ...claim,
        capMask: i % 2 === 0 ? ["pure", "read-db"] : ["pure", "prove"],
      });
      world = step.world;
      issued.push({ claim, receipt: step.receipt });
    }
    expect(world.issuedTags.size).toBe(500);
    for (const { claim, receipt } of issued) {
      expect(checkReceiptClaim(world, receipt, claim)).toEqual({ ok: true });
    }
    const unissued = mintToolReceipt("scale-secret-key", {
      argsDigest: canonicalReceiptDigest({ i: 501 }),
      callId: "call-501",
      capMask: ["pure"],
      epoch: 7,
      resultDigest: canonicalReceiptDigest({ rows: [] }),
      toolName: "db.query",
    });
    expect(checkReceiptClaim(world, unissued, unissued).ok).toBe(false);
    expect(
      checkReceiptClaim(
        world,
        { ...unissued, callId: lone },
        { ...unissued, callId: lone }
      ).ok
    ).toBe(false);
    for (const badTags of [null, {}, [], { has: () => true }]) {
      expect(
        checkReceiptClaim(
          { ...world, issuedTags: badTags as unknown as ReadonlySet<string> },
          unissued,
          unissued
        ).ok
      ).toBe(false);
    }
  });
});
