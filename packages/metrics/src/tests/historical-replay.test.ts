import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checkReplay } from "../historical-replay.ts";

it.prop(
  "replay binds the verifier, source, approval, projection and negative control even when cost still agrees",
  { n: Schema.Int },
  ({ n }) => {
    const historical = JSON.parse(
      readFileSync(
        new URL("../../../../.lion/proofs/realize/arch2.log", import.meta.url),
        "utf8"
      ).split("\n")[1] ?? ""
    );
    const { before, approval, expected, files, injectedTypeError } = historical;
    const data = {
      before,
      approval,
      expected,
      files,
      injectedTypeError,
      projection: historical.typescript.projection,
      verifier: "3d4a91d4bb4427b7ca4b773c18e12877be51ea9e",
    };
    for (const field of Object.keys(data) as (keyof typeof data)[]) {
      const change = { ...data, [field]: `${data[field]}${n}` };
      expect(() => checkReplay(change)).toThrow();
      const missing = { ...data } as Partial<typeof data>;
      delete missing[field];
      expect(() => checkReplay(missing)).toThrow();
    }
    expect(() => checkReplay({ ...data, planMs: n })).not.toThrow();
  }
);
