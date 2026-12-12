import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { transpile } from "typescript";
import { generateDiffMutationsForSource } from "../diff-mutator.ts";

it.prop(
  "prices only executable Boolean flips against the runtime test budget",
  { value: Schema.Boolean },
  ({ value }) => {
    const code = `type Tag = {ok:${value}};\nexport const accept = ():Tag=>({ok:${value}});`;
    const edits = generateDiffMutationsForSource(
      "packages/core/src/a.ts",
      code,
      new Set([1, 2])
    );
    expect(transpile(code.replace(String(value), String(!value)))).toEqual(
      transpile(code)
    );
    expect(edits).toHaveLength(1);
    for (const edit of edits) {
      expect(transpile(code.replace(edit.find, edit.replace))).not.toEqual(
        transpile(code)
      );
    }
  },
  { arbitrary: { runs: 3 } }
);
