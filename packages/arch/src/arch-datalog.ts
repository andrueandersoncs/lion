/**
 * Canonical 5-in-1 `@lionlang/core` Datalog architecture rule kernel,
 * fact tuple extraction, and invariant evaluation (`in_cycle`, `layer_violation`, `via_hop`).
 */

import {
  createKernel,
  type DatalogEngine,
  type JsonExpr,
  type KernelSession,
  objGet,
  vStr,
} from "@lionlang/core";

export interface ArchLayerViolation {
  readonly reason: string;
  readonly src: string;
  readonly tgt: string;
}

export interface ArchViaHop {
  readonly src: string;
  readonly tgt: string;
  readonly via: string;
}

export interface ArchEdgeInput {
  readonly kind?: string | undefined;
  readonly presence?: string | undefined;
  readonly src: string;
  readonly tgt: string;
  readonly via?: string | undefined;
}

export interface ArchInvariantSummary {
  readonly cycles: readonly string[];
  readonly kernel: KernelSession;
  readonly layerViolations: readonly ArchLayerViolation[];
  readonly ok: boolean;
  readonly viaHops: readonly ArchViaHop[];
}

/** Canonical 5-in-1 Datalog architecture rule kernel (group hierarchy, active edges, reachability, cycles, via hops, layer violations). */
export const ARCH_RULES_PROGRAM: JsonExpr = [
  "begin",
  ["rel", "node", ["quote", ["str", "str", "str", "str"]]],
  ["rel", "group", ["quote", ["str", "str", "str"]]],
  ["rel", "member", ["quote", ["str", "str"]]],
  ["rel", "edge", ["quote", ["str", "str", "str", "str", "str"]]],
  ["rel", "forbidden_edge", ["quote", ["str", "str", "str"]]],
  ["rel", "in_group", ["quote", ["str", "str"]]],
  ["rel", "active_edge", ["quote", ["str", "str"]]],
  ["rel", "reaches", ["quote", ["str", "str"]]],
  ["rel", "in_cycle", ["quote", ["str"]]],
  ["rel", "via_hop", ["quote", ["str", "str", "str"]]],
  ["rel", "layer_violation", ["quote", ["str", "str", "str"]]],
  ["rule", "in_group_direct", ["in_group", "?n", "?g"], ["member", "?n", "?g"]],
  [
    "rule",
    "in_group_parent",
    ["in_group", "?n", "?parent"],
    ["in_group", "?n", "?child"],
    ["group", "?child", "?_", "?parent"],
    ["when", ["not", ["=", "?parent", ["quote", ""]]]],
  ],
  [
    "rule",
    "active_edge_observed",
    ["active_edge", "?s", "?t"],
    ["edge", "?s", "?t", "?_", ["quote", "observed"], "?_"],
  ],
  [
    "rule",
    "active_edge_planned",
    ["active_edge", "?s", "?t"],
    ["edge", "?s", "?t", "?_", ["quote", "planned"], "?_"],
  ],
  [
    "rule",
    "via_hop_observed",
    ["via_hop", "?s", "?v", "?t"],
    ["edge", "?s", "?t", "?_", ["quote", "observed"], "?v"],
    ["when", ["not", ["=", "?v", ["quote", ""]]]],
  ],
  [
    "rule",
    "reaches_base",
    ["reaches", "?s", "?t"],
    ["active_edge", "?s", "?t"],
  ],
  [
    "rule",
    "reaches_step",
    ["reaches", "?s", "?t"],
    ["active_edge", "?s", "?m"],
    ["reaches", "?m", "?t"],
  ],
  ["rule", "in_cycle_self", ["in_cycle", "?n"], ["reaches", "?n", "?n"]],
  [
    "rule",
    "layer_violation_rule",
    ["layer_violation", "?s", "?t", "?reason"],
    ["active_edge", "?s", "?t"],
    ["in_group", "?s", "?gs"],
    ["in_group", "?t", "?gt"],
    ["forbidden_edge", "?gs", "?gt", "?reason"],
  ],
];

const unwrapQuote = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 2 && value[0] === "quote"
    ? value[1]
    : value;

/**
 * Extracts `[rel, ...unwrappedArgs]` fact tuples from a Lion JSON program.
 * Supports canonical 5-in-1 single-atom forms `["fact", rel, ...args]` as well
 * as multi-atom `["fact", [rel, ...args], ...]` blocks in existing `.lion/` files.
 */
export const extractFactTuples = (
  parsed: unknown
): readonly (readonly [string, ...unknown[]])[] => {
  const forms: unknown[] =
    Array.isArray(parsed) && parsed[0] === "begin"
      ? parsed.slice(1)
      : Array.isArray(parsed) && parsed[0] === "fact"
        ? [parsed]
        : [];
  const tuples: [string, ...unknown[]][] = [];
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    if (typeof form[1] === "string") {
      tuples.push([form[1], ...form.slice(2).map(unwrapQuote)]);
      continue;
    }
    for (const atom of form.slice(1)) {
      if (Array.isArray(atom) && typeof atom[0] === "string") {
        tuples.push([atom[0], ...atom.slice(1).map(unwrapQuote)]);
      }
    }
  }
  return tuples;
};

const assertStringRow = (
  db: DatalogEngine,
  rel: string,
  cols: readonly string[]
): void => {
  const res = db.assertFact(
    rel,
    cols.map((c) => vStr(c))
  );
  if (res.tag !== "ok") {
    throw new Error(`Failed to assert ${rel}: ${res.tag}`);
  }
};

/** Loads canonical architecture rules and extracted facts from a Lion model JSON into a 5-in-1 `@lionlang/core` kernel session. */
export const loadArchModelIntoKernel = (
  parsed: unknown,
  extraEdges: readonly ArchEdgeInput[] = []
): KernelSession => {
  const kernel = createKernel({ fuelBudget: 500_000 });
  const init = kernel.eval(ARCH_RULES_PROGRAM);
  if (init.tag !== "ok") {
    throw new Error(`Failed to load ARCH_RULES_PROGRAM: ${init.tag}`);
  }
  const db: DatalogEngine = kernel.state.db;
  for (const tuple of extractFactTuples(parsed)) {
    const rel = tuple[0];
    if (rel === "node" && tuple.length >= 2) {
      const id = String(tuple[1]);
      assertStringRow(db, "node", [
        id,
        tuple.length >= 3 ? String(tuple[2]) : id,
        tuple.length >= 4 ? String(tuple[3]) : "package",
        tuple.length >= 5 ? String(tuple[4]) : "observed",
      ]);
    } else if (rel === "group" && tuple.length >= 2) {
      const id = String(tuple[1]);
      assertStringRow(db, "group", [
        id,
        tuple.length >= 3 ? String(tuple[2]) : id,
        tuple.length >= 4 ? String(tuple[3]) : "",
      ]);
    } else if (rel === "member" && tuple.length >= 3) {
      assertStringRow(db, "member", [String(tuple[1]), String(tuple[2])]);
    } else if (rel === "edge" && tuple.length >= 3) {
      assertStringRow(db, "edge", [
        String(tuple[1]),
        String(tuple[2]),
        tuple.length >= 4 ? String(tuple[3]) : "import",
        tuple.length >= 5 ? String(tuple[4]) : "observed",
        tuple.length >= 6 ? String(tuple[5]) : "",
      ]);
    } else if (rel === "forbidden_edge" && tuple.length >= 4) {
      assertStringRow(db, "forbidden_edge", [
        String(tuple[1]),
        String(tuple[2]),
        String(tuple[3]),
      ]);
    }
  }
  for (const edge of extraEdges) {
    assertStringRow(db, "edge", [
      edge.src,
      edge.tgt,
      edge.kind ?? "import",
      edge.presence ?? "observed",
      edge.via ?? "",
    ]);
  }
  return kernel;
};

const readQueryField = (row: unknown, field: string): string => {
  if (
    typeof row === "object" &&
    row !== null &&
    "tag" in row &&
    (row as { readonly tag: string }).tag === "obj"
  ) {
    const val = objGet(row as Parameters<typeof objGet>[0], field);
    if (val?.tag === "str") {
      return val.value;
    }
  }
  return "";
};

/** Evaluates architecture Datalog invariants (`in_cycle`, `layer_violation`, `via_hop`) using the 5-in-1 `@lionlang/core` kernel. */
export const evaluateArchModelInvariants = (
  parsed: unknown,
  extraEdges: readonly ArchEdgeInput[] = []
): ArchInvariantSummary => {
  const kernel = loadArchModelIntoKernel(parsed, extraEdges);

  const cycleRes = kernel.eval(["query", ["in_cycle", "?n"]]);
  const cycles: string[] = [];
  if (cycleRes.tag === "ok" && cycleRes.value.tag === "arr") {
    for (const row of cycleRes.value.items) {
      cycles.push(readQueryField(row, "?n"));
    }
  }
  cycles.sort();

  const violRes = kernel.eval(["query", ["layer_violation", "?s", "?t", "?r"]]);
  const layerViolations: ArchLayerViolation[] = [];
  if (violRes.tag === "ok" && violRes.value.tag === "arr") {
    for (const row of violRes.value.items) {
      layerViolations.push({
        reason: readQueryField(row, "?r"),
        src: readQueryField(row, "?s"),
        tgt: readQueryField(row, "?t"),
      });
    }
  }
  layerViolations.sort((a, b) =>
    `${a.src}->${a.tgt}:${a.reason}`.localeCompare(
      `${b.src}->${b.tgt}:${b.reason}`
    )
  );

  const viaRes = kernel.eval(["query", ["via_hop", "?s", "?v", "?t"]]);
  const viaHops: ArchViaHop[] = [];
  if (viaRes.tag === "ok" && viaRes.value.tag === "arr") {
    for (const row of viaRes.value.items) {
      viaHops.push({
        src: readQueryField(row, "?s"),
        tgt: readQueryField(row, "?t"),
        via: readQueryField(row, "?v"),
      });
    }
  }
  viaHops.sort((a, b) =>
    `${a.src}->${a.via}->${a.tgt}`.localeCompare(`${b.src}->${b.via}->${b.tgt}`)
  );

  return {
    cycles,
    kernel,
    layerViolations,
    ok: cycles.length === 0 && layerViolations.length === 0,
    viaHops,
  };
};
