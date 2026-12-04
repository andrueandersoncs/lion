import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  isSafeStaticCandidate,
  replMimeType,
  stripTrailingSep,
  typesafeProxyMethod,
} from "../repl-server-kernel.ts";

const SEG_RE = /^[a-z][a-z0-9]{0,7}$/;
const segArb = Arbitrary.schema(Schema.String.check(Schema.isPattern(SEG_RE)));
const sepArb = Arbitrary.schema(Schema.Literals(["/", "\\"]));
const slashCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
);

describe("repl-server-kernel trailing-separator safety", () => {
  it.prop(
    "stripTrailingSep is idempotent and preserves bare root separator across POSIX and Windows separators",
    {
      a: segArb,
      b: segArb,
      sep: sepArb,
      trailing: slashCountArb,
    },
    ({ a, b, sep, trailing }) => {
      const clean = `${sep}${a}${sep}${b}`;
      const dirty = `${clean}${sep.repeat(trailing)}`;
      expect(stripTrailingSep(dirty, sep)).toBe(clean);
      expect(stripTrailingSep(clean, sep)).toBe(clean);
      expect(stripTrailingSep(sep.repeat(trailing + 1), sep)).toBe(sep);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "isSafeStaticCandidate accepts root and descendants regardless of trailing separators while rejecting sibling prefix traversal",
    {
      child: segArb,
      dir: segArb,
      parent: segArb,
      rootTrailing: slashCountArb,
      sep: sepArb,
      siblingSuffix: segArb,
    },
    ({ child, dir, parent, rootTrailing, sep, siblingSuffix }) => {
      const baseRoot = `${sep}${parent}${sep}${dir}`;
      const rawRoot = `${baseRoot}${sep.repeat(rootTrailing)}`;
      const nested = `${baseRoot}${sep}${child}.html`;
      const sibling = `${baseRoot}-${siblingSuffix}${sep}${child}.html`;
      const outside = `${sep}outside-${parent}${sep}${child}.html`;

      expect(isSafeStaticCandidate(baseRoot, rawRoot, sep)).toBe(true);
      expect(isSafeStaticCandidate(`${baseRoot}${sep}`, rawRoot, sep)).toBe(
        true
      );
      expect(isSafeStaticCandidate(nested, rawRoot, sep)).toBe(true);
      expect(isSafeStaticCandidate(sibling, rawRoot, sep)).toBe(false);
      expect(isSafeStaticCandidate(outside, rawRoot, sep)).toBe(false);
      expect(replMimeType(".html")).toBe("text/html; charset=utf-8");
      expect(typesafeProxyMethod("v1/models")).toBe("GET");
    },
    { arbitrary: { runs: 40 } }
  );
});
