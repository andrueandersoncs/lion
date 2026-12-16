// Empirical costs of the comparison path. Separate from the deterministic receipt.

import invariant from "node:assert/strict";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import {
  old,
  prepare,
  run as prototype,
  scenarios,
} from "../../observations/cases.mjs";
import { controls, read } from "./grant.mjs";
import { evaluate, program, run } from "./language.mjs";
import { compare } from "./metrics.mjs";
import { prepareMuseum } from "./museum.mjs";

export async function costs() {
  const rows = {};
  for (const k of [...Object.keys(scenarios), "grant", "museum"]) {
    const x = scenarios[k]?.[0][1] ?? (await read(`${k}.input.json`));
    const adapt = scenarios[k]
      ? (v) => prepare(k, v)
      : k === "museum"
        ? prepareMuseum
        : (v) => v;
    const systems = scenarios[k]
      ? {
          lion: () => old(k, x),
          observation: () => prototype(k, adapt(x)),
          candidate: () => run(k, adapt(x)),
        }
      : Object.fromEntries(
          Object.entries(
            await controls(k, k === "museum" ? ["n", "pairs"] : ["worlds"])
          ).map(([name, f]) => [name, () => f(adapt(x))])
        );
    const row = { work: evaluate(program(k), adapt(x)).work };
    for (const [name, f] of Object.entries(systems)) {
      const expected = await f();
      const times = [];
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        const output = await f();
        times.push(Math.round((performance.now() - t) * 1000));
        invariant.deepEqual(output, expected);
      }
      row[name] = {
        microseconds: times,
        median: times.toSorted((a, b) => a - b)[2],
      };
    }
    rows[k] = row;
  }
  const consensus = [];
  for (const depth of [1, 2, 4, 8, 16]) {
    const { value, work } = evaluate(
      program("consensus"),
      prepare("consensus", { depth, fault: false })
    );
    consensus.push({ depth, states: value.perEntry.states, work });
  }
  const sizes = await compare();
  for (const size of [sizes.total, ...Object.values(sizes.rows)]) {
    for (const base of ["lion", "observation"]) {
      size[`${base}IncludingLibraryDelta`] = Object.fromEntries(
        Object.entries(size.withLibrary).map(([k, v]) => [k, v - size[base][k]])
      );
    }
  }
  const trust = {};
  for (const f of [
    "language.mjs",
    "certificates.mjs",
    "../../observations/language.mjs",
  ]) {
    const src = await Bun.file(`${import.meta.dir}/${f}`).text();
    trust[f] = {
      bytes: Buffer.byteLength(src),
      lines: src.trimEnd().split("\n").length,
    };
  }
  return {
    bun: Bun.version,
    host: cpus()[0].model,
    rows,
    consensus,
    trust,
    sizes,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await costs(), null, 2));
}
