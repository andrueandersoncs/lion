import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { makeUiBindings } from "../bindings.ts";
import type { UiNode } from "../types.ts";
import { verifyUiTree } from "../verify.ts";

const stdlibNameArb = Arbitrary.schema(
  Schema.Literals([
    "proof/liveness",
    "proof/prove",
    "proof/bounds",
    "proof/optimize",
    "proof/valid?",
    "number/add",
    "string/trim",
    "array/map",
    "object/get",
    "boolean/and",
    "prove",
    "check-system",
    "store/commit",
    "bel/join-k",
  ])
);

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

describe("@lionlang/ui verifyUiTree stdlib-label data quoting properties", () => {
  it.effect.prop(
    "asserts string arguments as inert Val strings so labels matching Lion primitives/forms never fail as symbols",
    {
      label: stdlibNameArb,
      slug: slugArb,
    },
    ({ label, slug }) =>
      Effect.promise(async () => {
        const ui = makeUiBindings();
        const badgeFn = ui["ui/badge"] as (
          props: Record<string, unknown>,
          ...children: unknown[]
        ) => UiNode;
        const btnFn = ui["ui/button"] as (
          props: Record<string, unknown>
        ) => UiNode;
        const cardFn = ui["ui/card"] as (
          props: Record<string, unknown>,
          ...children: unknown[]
        ) => UiNode;
        const stackFn = ui["ui/stack"] as (
          props: Record<string, unknown>,
          ...children: unknown[]
        ) => UiNode;

        const tree = stackFn(
          { gap: "md", id: `root-${slug}` },
          cardFn(
            { id: `card-${slug}`, title: label },
            badgeFn({ id: `badge-${slug}`, tone: "ok" }, label),
            btnFn({
              action: { type: "inspect" },
              id: `btn-${slug}`,
              label,
            })
          )
        );
        const verified = await verifyUiTree(tree);
        expect(verified.hardPassed).toBe(true);
        expect(verified.violations).toEqual([]);
      }),
    { arbitrary: { runs: 20 } }
  );
});
