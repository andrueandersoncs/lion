import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
export const name = "src/logic/bmc.ts";
export function migrate(input = readFileSync(`packages/core/${name}`, "utf8")) {
  let frame = input;
  const cut = (label, left, right, after = "") => {
    const i = frame.indexOf(left, frame.indexOf(after)),
      j = frame.indexOf(right, i + left.length);
    invariant.ok(i >= 0 && j > i, label);
    frame = `${frame.slice(0, i)}/*#${label}*/${frame.slice(j)}`;
  };
  cut(
    "replay",
    "const verifyFiniteInitiation =",
    "\n\nconst verifyFiniteBmcStep ="
  );
  cut(
    "dispatch",
    '    case "initiation":',
    '\n    case "bmc-step":',
    "export const verifyFiniteStateCheckCertificate ="
  );
  cut(
    "search",
    "  for (const idx of indexed.initIndices) {",
    "\n  return undefined;",
    "const checkIndexedInvariantMasks ="
  );
  cut(
    "record",
    "        consecution: {",
    "\n      },\n      proved: true,",
    "const proveDatalogInductiveInvariant ="
  );
  return frame;
}
