import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { proof } from "./audit.mjs";
import { compare } from "./compare.mjs";
import { cost } from "./cost.mjs";
import { controls, exhaustive } from "./trials.mjs";

const hash = createHash("sha256")
  .update(readFileSync(new URL("../signed/language.mjs", import.meta.url)))
  .digest("hex");
const binary = exhaustive(),
  faults = controls(),
  grant = await compare(),
  sizes = cost(),
  law = proof();
invariant.equal(binary.tested, 131_072);
invariant.equal(binary.tied, 1273);
invariant.equal(grant.leaves, 1148);
invariant.equal(grant.extra, 30);
invariant.equal(faults.attacks.length, 20);
invariant.equal(binary.beats, binary.tested);
const metrics = {
  unmodified:
    hash === "5370345f8b46ba723caf4f124de1368b0f4cd0c4fd90d97e20868fccc0fb481f",
  binary: binary.failures === 0,
  grant: grant.families === 421 && grant.must === 20 && grant.may === 210,
  local: binary.illegal === 0 && new Set(faults.attacks).size === 20,
  merged: faults.cert.rows[0][1] === 1 && faults.no.rows[0][1] === null,
  bytes: binary.rows < binary.trace,
  law: law.proof.length === 25 && law.rejected >= 15,
};
console.log(
  JSON.stringify({ metrics, hash, binary, faults, grant, sizes, law })
);
