// Closed Boolean fragment. Source and output name arbitrary effectful
// operands by x, y, z. The expansion contains no callback wrappers.
import invariant from "node:assert/strict";
import { close, operators, readout, targets } from "./closure.mjs";

export function compiler(basis) {
  invariant.ok(
    Array.isArray(basis) && basis.every((op) => operators.includes(op))
  );
  const terms = close(basis, true);
  const definitions = new Map(
    targets.map((t) => [t[0], terms.get(readout(t, true))])
  );
  const expand = (t) => {
    if (["x", "y", "z", true, false].includes(t)) {
      return t;
    }
    invariant.ok(Array.isArray(t));
    const [name, ...args] = t;
    const body = definitions.get(name);
    if (!body) {
      throw new Error(`No ordered definition for ${name}`);
    }
    const pattern = targets.find((a) => a[0] === name);
    invariant.equal(args.length + 1, pattern.length);
    const children = args.map(expand);
    function plug(s) {
      if (typeof s === "boolean") {
        return s;
      }
      if (typeof s === "string") {
        const k = pattern.indexOf(s) - 1;
        invariant.ok(k >= 0);
        return children[k];
      }
      return [s[0], ...s.slice(1).map(plug)];
    }
    return plug(body);
  };
  return expand;
}

if (import.meta.main) {
  const [basis, term] = process.argv.slice(2).map((a) => JSON.parse(a));
  console.log(JSON.stringify(compiler(basis)(term)));
}
