// The caller supplies every admissible world and the semantic result there.
// Use the same operation that distinguishes a claim from every rival in GF.CONFLICT.
import { isDeepStrictEqual as same } from "node:util";
import { requireFor } from "../conflict/language.mjs";

export function derive(worlds, output) {
  if (
    !(Array.isArray(worlds) && worlds.length && Array.isArray(output)) ||
    output.length !== worlds.length
  ) {
    throw new TypeError("Expected a result for each possible world");
  }
  if (
    !Array.isArray(worlds[0]) ||
    Array.from(worlds.keys()).some(
      (i) => !(Object.hasOwn(worlds, i) && Object.hasOwn(output, i))
    )
  ) {
    throw new TypeError("Missing world or result");
  }
  const fields = Array.from(worlds[0].keys());
  if (
    !worlds.every(
      (w) =>
        Array.isArray(w) &&
        w.length === fields.length &&
        fields.every((i) => Object.hasOwn(w, i))
    )
  ) {
    throw new TypeError("Missing coordinate or observation");
  }
  const clashes = worlds.map(() => []);
  for (const [i, w] of worlds.entries()) {
    for (let j = 0; j < i; j++) {
      if (!same(output[i], output[j])) {
        const difference = fields.filter((k) => !same(w[k], worlds[j][k]));
        clashes[i].push(difference);
        clashes[j].push(difference);
      }
    }
  }
  const separate = (xs) => requireFor(xs, (x) => x);
  return { global: separate(clashes.flat()), local: clashes.map(separate) };
}
