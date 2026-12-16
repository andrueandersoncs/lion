// The original host is an input to migration. The compiler receives the
// remaining context and three ordered obligations, never the erased rules.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { paired } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { demandCosts, measure, sum } from "../parity/cost.mjs";
import { checkLean } from "../parity/exact.mjs";
import { migrate, name } from "./migrate.mjs";
import { generate, rules } from "./program/modes.mjs";

const read = (path) => readFileSync(path, "utf8");
export function candidate() {
  const frame = migrate();
  for (const token of [
    "invMask[idx]",
    "invMask[u]",
    "invMask[i] && !propMask[i]",
    "verifyFiniteSafety",
    "consecution: {\n          edges: indexed.edges",
  ]) {
    invariant.ok(!frame.includes(token), token);
  }
  const text = generate(frame);
  const edge = rules[1];
  const mutant = generate(
    frame,
    rules.with(1, { ...edge, given: edge.require, require: edge.given })
  );
  const fault = "invMask[u] && !invMask[v]";
  invariant.equal(text.split(fault).length, 3);
  invariant.equal(mutant, text.replaceAll(fault, "invMask[v] && !invMask[u]"));
  // Renaming the phase does not alter the predicate. It must affect all
  // routes, including the certificate key and dispatch, at once.
  const renamed = generate(frame, rules.with(1, { ...edge, phase: "advance" }));
  invariant.equal(
    renamed,
    text
      .replaceAll("verifyFiniteConsecution", "verifyFiniteAdvance")
      .replace(
        '    case "consecution":\n      return verifyFiniteAdvance',
        '    case "advance":\n      return verifyFiniteAdvance'
      )
      .replace(
        'phase: "consecution",\n        proved: false,\n      };\n    }\n  }\n  if (propMask',
        'phase: "advance",\n        proved: false,\n      };\n    }\n  }\n  if (propMask'
      )
      .replace(
        "        consecution: {\n          edges: indexed.edges,",
        "        advance: {\n          edges: indexed.edges,"
      )
      .replace('phase: "consecution" as const,', 'phase: "advance" as const,')
  );
  return { text, mutant, frame };
}

export function cost({ text, frame }) {
  const {
    written: { reference },
  } = demandCosts();
  const original = measure(name, text);
  const retained = measure(name, frame);
  const compiler = measure(
    "modes.mjs",
    read(join(import.meta.dirname, "program/modes.mjs"))
  );
  const migration = measure(
    "migrate.mjs",
    read(join(import.meta.dirname, "migrate.mjs"))
  );
  const fresh = sum(retained, compiler);
  const written = {};
  for (const key of [
    "files",
    "bytes",
    "nodes",
    "branches",
    "lines",
    "cognitive",
  ]) {
    written[key] = reference[key] - original[key] + fresh[key];
  }
  return { original, retained, compiler, migration, reference, written };
}

export function certify({ text }) {
  const packageProof = paired({ [name]: text }, closure, checkLean);
  const pinned = JSON.parse(read(".lion/proofs/parity/builds.json"));
  invariant.equal(packageProof.revision, pinned.revision);
  invariant.deepEqual(packageProof.input, pinned.input);
  invariant.deepEqual(packageProof.all, pinned.present);
  return packageProof;
}

if (import.meta.main) {
  const product = candidate();
  console.log(
    JSON.stringify({ cost: cost(product), packageProof: certify(product) })
  );
}
