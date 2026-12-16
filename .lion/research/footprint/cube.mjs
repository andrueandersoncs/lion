import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { holds } from "../conflict/language.mjs";
import { derive } from "./derive.mjs";

const masks = [0, 1, 2, 3, 4, 5, 6, 7];
export const coordinates = [0, 1, 2];
export const inputs = (worlds) =>
  worlds.map((w) => coordinates.map((i) => Boolean(w & (1 << i))));
const fields = (mask) => coordinates.filter((i) => mask & (1 << i));

function neighbors(w, S, worlds) {
  return [1, 2, 4]
    .filter((bit) => !(S & bit))
    .map((bit) => w ^ bit)
    .filter((u) => worlds.includes(u));
}
function connected(worlds, S) {
  for (const origin of worlds) {
    const reached = new Set([origin]);
    for (const w of reached) {
      for (const t of neighbors(w, S, worlds)) {
        reached.add(t);
      }
    }
    if (worlds.some((t) => !((t ^ origin) & S || reached.has(t)))) {
      return false;
    }
  }
  return true;
}
// Direct projection oracle. It never calls derive or constructs a family of differences.
export function projects(worlds, outputs, S, base) {
  const table = new Map();
  for (const [i, w] of worlds.entries()) {
    const key = w & S;
    if (base !== undefined && key !== (base & S)) {
      continue;
    }
    if (table.has(key) && !same(table.get(key), outputs[i])) {
      return false;
    }
    table.set(key, outputs[i]);
  }
  return true;
}
function exact(worlds, output, supports, base) {
  const hit = masks.map((S) => projects(worlds, output, S, base));
  let count = 0;
  for (const S of masks) {
    invariant.equal(holds(supports, fields(S)), hit[S]);
    if (hit[S] && fields(S).every((i) => !hit[S ^ (1 << i)])) {
      count++;
    }
  }
  invariant.equal(supports.length, count);
  return hit;
}
export function cube() {
  let tried = 0,
    tables = 0,
    disconnected = 0,
    unsafe = 0,
    tied = 0,
    full = 0,
    choices = 0;
  let example;
  for (let domain = 1; domain < 256; domain++) {
    const worlds = masks.filter((w) => domain & (1 << w));
    const bits = inputs(worlds);
    const edges = masks.map((S) =>
      worlds.map((x) => neighbors(x, S, worlds).map((w) => worlds.indexOf(w)))
    );
    const protectedByLocal = masks.map(() => true);
    for (let assignment = 0; assignment < 1 << worlds.length; assignment++) {
      const outputs = worlds.map((_, i) => Boolean(assignment & (1 << i)));
      const { global, local } = derive(bits, outputs);
      const hit = exact(worlds, outputs, global);
      for (const [i, base] of worlds.entries()) {
        exact(worlds, outputs, local[i], base);
      }
      tables++;
      if (global.length > 1) {
        tied++;
      }
      if (domain === 255) {
        invariant.equal(global.length, 1);
        full++;
      }
      for (const S of masks) {
        const single = edges[S].every((ns, i) =>
          ns.every((j) => outputs[i] === outputs[j])
        );
        tried++;
        if (hit[S]) {
          invariant.ok(single);
        }
        if (single && !hit[S]) {
          unsafe++;
          protectedByLocal[S] = false;
          if (!example && worlds.length === 2 && global.length === 2) {
            example = { worlds, outputs, S, global };
          }
        }
      }
    }
    for (const S of masks) {
      const ok = connected(worlds, S);
      invariant.equal(protectedByLocal[S], ok);
      choices++;
      if (!ok) {
        disconnected++;
      }
    }
  }
  invariant.ok(example);
  return { tried, tables, choices, disconnected, unsafe, tied, full, example };
}

// Check every proof of sufficiency by grouping independently on concrete
// observations. A deleted input must make at least two results disagree.
export function summarize(outputs) {
  invariant.equal(outputs.length, 8);
  const { global, local } = derive(inputs(masks), outputs);
  exact(masks, outputs, global);
  let localReuse = 0,
    fixedReuse = 0,
    sameAnswer = 0,
    conflicts = 0,
    ambiguous = 0;
  for (const [i, sets] of local.entries()) {
    exact(masks, outputs, sets, i);
    for (const j of masks) {
      const kept = fields(7 ^ (i ^ j));
      const possible = masks.filter((w) => !((i ^ w) & (7 ^ (i ^ j))));
      const required = possible.every((w) => same(outputs[w], outputs[i]));
      invariant.equal(holds(sets, kept), required);
      invariant.ok(!holds(global, kept) || required);
      if (i === j) {
        continue;
      }
      if (required) {
        localReuse++;
      }
      if (holds(global, kept)) {
        fixedReuse++;
      }
      if (same(outputs[i], outputs[j])) {
        sameAnswer++;
      } else {
        conflicts++;
      }
      if (!required && same(outputs[i], outputs[j])) {
        ambiguous++;
      }
    }
  }
  return {
    global,
    local,
    fixedReuse,
    localReuse,
    sameAnswer,
    conflicts,
    ambiguous,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(cube()));
}
