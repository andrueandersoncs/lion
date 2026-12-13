import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { writeAndCheckAttestationBundle } from "../proof-envelope-attestation.ts";
import { createReleaseProofEnvelope } from "../release.ts";

it.effect.prop(
  "keeps authentic failures and missing package coverage out of the release gate",
  { v: Schema.Int },
  ({ v }) =>
    Effect.gen(function* () {
      const pkg = { dir: "pkg", name: "demo", deps: [], version: String(v) };
      for (const [packages, errors] of [
        [[pkg], ["bad"]],
        [[], []],
        [[pkg, pkg], []],
      ] as const) {
        const { bundle } = yield* createReleaseProofEnvelope(
          packages,
          [],
          errors
        );
        expect(bundle.envelopeVerification.valid).toBe(true);
        expect(bundle.ok).toBe(false);
        expect(bundle.certVerification.checked).toBe(0);
      }
      const { bundle } = yield* createReleaseProofEnvelope([pkg], [], []);
      expect(bundle.ok).toBe(true);
      const dir = mkdtempSync(join(tmpdir(), "lion-summary-"));
      try {
        expect(
          (yield* writeAndCheckAttestationBundle(dir, "report", bundle)).ok
        ).toBe(true);
        const forged = {
          ...bundle,
          envelope: { ...bundle.envelope, signature: "invalid" },
        };
        expect(
          (yield* writeAndCheckAttestationBundle(dir, "report", forged)).ok
        ).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(bundle.certVerification).toMatchObject({
        attested: 1,
        checked: 0,
      });
    }),
  { arbitrary: { runs: 3 } }
);
