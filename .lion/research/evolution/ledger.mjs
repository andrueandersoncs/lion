// First-parent changes of a fixed path inventory. A touch is one changed
// (mode, blob) at a path, irrespective of patch size, cause or human effort.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { inventory } from "../implicit/inventory.mjs";
import { revision } from "../parity/build.mjs";
import { testFile } from "../parity/cost.mjs";
import { retired } from "../seed/boot.mjs";

export const spec = "specs/lion-compiler.lion.json";
export const output = "packages/metrics/src/lion-compiler.ts";
const focus = [spec, output, ...retired].sort();
const git = (args, input) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    env: cleanGitEnv(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    input,
  });

// Compare explicit pairs, including merges against parent 1 only. Never use
// path-filtered history simplification. An unchanged commit gets an empty map.
function history(files) {
  invariant.equal(
    git(["rev-parse", "--is-shallow-repository"]).trim(),
    "false"
  );
  const rows = new Map();
  const pairs = [];
  let previous;
  for (const line of git([
    "rev-list",
    "--first-parent",
    "--parents",
    "--reverse",
    revision,
  ])
    .trim()
    .split("\n")) {
    const [id, parent, ...others] = line.split(" ");
    invariant.equal(parent, previous);
    rows.set(id, { id, parent, merge: others.length > 0, diff: new Map() });
    pairs.push(parent ? `${id} ${parent}` : id);
    previous = id;
  }
  invariant.equal(previous, revision);
  const fields = git(
    [
      "diff-tree",
      "--stdin",
      "--root",
      "--raw",
      "--no-abbrev",
      "-r",
      "-z",
      "--no-renames",
    ],
    `${pairs.join("\n")}\n`
  ).split("\0");
  invariant.equal(fields.pop(), "");
  const tip = new Map();
  let diff;
  const stream = fields.values();
  for (const field of stream) {
    if (!field.startsWith(":")) {
      diff = rows.get(field).diff;
      continue;
    }
    const [a, b, old, next, status] = field.slice(1).split(" ");
    invariant.ok(["A", "D", "M", "T"].includes(status));
    const path = stream.next().value;
    invariant.ok(path);
    const before = a === "000000" ? null : a + old;
    const after = b === "000000" ? null : b + next;
    invariant.equal(tip.get(path) ?? null, before, path);
    invariant.notEqual(before, after);
    invariant.ok(!diff.has(path));
    diff.set(path, { before, after });
    tip.set(path, after);
  }
  // The inventory comes from the working copy. Refuse a drifted input.
  for (const [name, text] of Object.entries(files)) {
    const oid = createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0`)
      .update(text)
      .digest("hex");
    invariant.equal(tip.get(name)?.slice(6), oid, name);
  }
  return [...rows.values()];
}

const sample = () => ({ commits: 0, touches: 0, removed: 0, fraction: null });
function add(group, touched, removed) {
  group.commits++;
  group.touches += touched;
  group.removed += removed;
  if (group.touches) {
    group.fraction = group.removed / group.touches;
  }
}
const nearby =
  /^(?:packages\/(?:core|metrics)\/src\/.*\.(?:ts|json)|specs\/.*\.lion\.json)$/;

// Treat every old module touch as free to remove, even though the new
// contracts partly reuse two of these paths. This is an optimistic bound.
export function account(authored, generated, rows) {
  invariant.ok(generated.has(output));
  for (const path of authored) {
    invariant.ok(!generated.has(path));
  }
  const start = rows.findIndex((r) => r.diff.has(spec));
  invariant.ok(start >= 0);
  invariant.equal(rows[start].diff.get(spec).before, null);
  const changes = [];
  const all = sample();
  const joint = sample();
  const merges = sample();
  const scope = Object.fromEntries(focus.map((path) => [path, 0]));
  const excluded = new Set();
  const returns = new Map();
  const diagnostics = {
    unchangedScope: 0,
    generated: 0,
    generatedOnly: 0,
    restored: 0,
    restoredFocus: 0,
    exactMoveEndpoints: 0,
    retiredMoveEndpoints: 0,
    retiredAdded: 0,
    retiredDeleted: 0,
    added: 0,
    deleted: 0,
    outside: 0,
    outsideDeleted: 0,
  };
  for (const [index, { id, parent, merge, diff }] of rows
    .slice(start)
    .entries()) {
    const paths = focus.filter((p) => diff.has(p));
    if (paths.length) {
      changes.push({ id, parent, paths });
    }
    if (index === 0) {
      continue;
    }
    const cochange = diff.has(spec) && retired.some((p) => diff.has(p));
    for (const path of paths) {
      scope[path]++;
    }
    const added = new Set();
    const deleted = new Set();
    for (const { before, after } of diff.values()) {
      if (before === null) {
        added.add(after);
      }
      if (after === null) {
        deleted.add(before);
      }
    }
    let n = 0,
      removed = 0,
      targets = 0;
    for (const [path, { before, after }] of diff) {
      if (generated.has(path)) {
        targets++;
      } else if (authored.has(path)) {
        n++;
        const oldModule = retired.includes(path);
        removed += Number(oldModule);
        diagnostics.added += Number(before === null);
        diagnostics.deleted += Number(after === null);
        const candidate =
          (before === null && deleted.has(after)) ||
          (after === null && added.has(before));
        diagnostics.exactMoveEndpoints += Number(candidate);
        if (oldModule) {
          diagnostics.retiredMoveEndpoints += Number(candidate);
          diagnostics.retiredAdded += Number(before === null);
          diagnostics.retiredDeleted += Number(after === null);
        }
      } else if (nearby.test(path) && !testFile.test(path)) {
        // Neighboring paths include unrelated tools and former outputs.
        // They expose exclusion by fixed scope, not another authorship count.
        excluded.add(path);
        diagnostics.outside++;
        diagnostics.outsideDeleted += Number(after === null);
      }
      if (authored.has(path) || path === output) {
        // Count a return to any earlier nonmissing value since creation,
        // including the initial value of paths unchanged during creation.
        const seen = returns.get(path) ?? new Set([before]);
        if (after !== null && seen.has(after)) {
          diagnostics.restored += Number(authored.has(path));
          diagnostics.restoredFocus += Number(focus.includes(path));
        }
        seen.add(after);
        returns.set(path, seen);
      }
    }
    add(all, n, removed);
    if (merge) {
      add(merges, n, removed);
    }
    if (cochange) {
      add(joint, n, removed);
    }
    diagnostics.unchangedScope += Number(n === 0);
    diagnostics.generated += targets;
    diagnostics.generatedOnly += Number(targets > 0 && n === 0);
  }
  invariant.equal(
    all.removed,
    retired.reduce((n, p) => n + scope[p], 0)
  );
  return {
    changes,
    scope,
    all,
    joint,
    merges,
    paired: changes.length - 1,
    jointShareOfAll: all.touches ? joint.removed / all.touches : null,
    jointShareOfRemoved: all.removed ? joint.removed / all.removed : null,
    diagnostics: { ...diagnostics, outsidePaths: excluded.size },
  };
}

export function ledger() {
  const { core, tool, specs, other } = inventory();
  const files = { ...core, ...tool, ...specs, ...other };
  const authored = new Set(Object.keys(files));
  const generated = new Set(
    Object.values(specs).map((s) => JSON.parse(s).target)
  );
  invariant.equal(authored.size, 255);
  invariant.equal(generated.size, 52);
  for (const path of [spec, ...retired]) {
    invariant.ok(authored.has(path));
  }
  const rows = history(files);
  return {
    revision,
    firstParents: rows.length,
    authored: authored.size,
    generated: generated.size,
    ...account(authored, generated, rows),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(ledger(), null, 2));
}
