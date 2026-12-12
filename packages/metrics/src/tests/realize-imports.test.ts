import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { validateProjection } from "../check-core-overlay.ts";
import { projectExtractions } from "../realize-imports.ts";

it.prop(
  "moves only lazy declarations with a closed dependency set, redirecting imports and public reexports",
  { n: Schema.Int, alias: Schema.Boolean },
  ({ n, alias }) => {
    const from = "packages/core/src/logic/a.ts",
      to = "packages/core/src/logic/b.ts",
      other = "packages/core/src/logic/index.ts";
    const a = `const dep = () => ${String(n)};\nexport const publicRoot = () => dep();\nexport const other = () => dep();\n`;
    const base = new Map([
      [from, a],
      [
        other,
        `export {publicRoot${alias ? " as external" : ""},other} from "./a.ts";`,
      ],
    ]);
    const rule = {
      from: "logic/a",
      into: "logic/b",
      roots: [{ name: "publicRoot", cost: 1 }],
      share: ["dep"],
    };
    expect(projectExtractions(base, [rule], [false]).tree).toEqual(base);
    const { tree, moved } = projectExtractions(base, [rule], [true]);
    expect(moved).toEqual([["dep", "publicRoot"]]);
    expect(tree.get(from)).not.toContain("publicRoot");
    expect(tree.get(other)).toContain('from "./b.ts"');
    expect(tree.get(other)).toContain(alias ? "as external" : "publicRoot");
    expect(tree.get(to)).toContain("() => dep()");
    expect(validateProjection(base, tree)).toBe(3);
    expect(base.get(from)).toBe(a);
    expect(() =>
      projectExtractions(base, [{ ...rule, share: [] }], [true])
    ).toThrow();
    expect(() => projectExtractions(tree, [rule], [true])).toThrow();
    const eager = new Map(base).set(from, a.replace("() => dep()", "dep()"));
    expect(() => projectExtractions(eager, [rule], [true])).toThrow();
    const corrupt = new Map(tree).set(to, "export const publicRoot = () => 0;");
    expect(() => validateProjection(base, corrupt)).toThrow();
  },
  { arbitrary: { runs: 3 } }
);
