import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  analyze,
  createKernel,
  encodeWire,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import {
  makeTypeSafeKernelBindings,
  runWithTypeSafeEffects,
} from "@lionlang/typesafe-ai";
import { createUiSession, makeUiKernelBindings } from "@lionlang/ui";
import { isUiNode, type UiNode } from "@lionlang/ui/types";
import { verifyUiProgram } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { LionTenantActor, makeMemoryDurableStorage } from "../cloudflare-do.ts";
import {
  classifyDoRoute,
  doTenantStoragePrefix,
  isMutatingDoAction,
} from "../cloudflare-do-kernel.ts";

const EXAMPLES_DIR = join(import.meta.dirname, "..");

const EXAMPLE_JSON_FILES = readdirSync(EXAMPLES_DIR)
  .filter(
    (name) =>
      name.endsWith(".json") &&
      name !== "package.json" &&
      name !== "tsconfig.json"
  )
  .sort();

const RUNNABLE_CORE_EXAMPLES = [
  "analytical-aggregates-and-hll.json",
  "bisimulation-cofix.json",
  "five-in-one-verification.json",
  "hypergraph-schedule.json",
  "learn-lion.json",
  "logic.json",
  "schemas.json",
  "unified-billing-and-contracts.json",
] as const;

const RUNNABLE_UI_EXAMPLES = [
  "agent-work-queue.json",
  "approval-tasks.json",
  "booking-rules.json",
  "capability-atlas.json",
  "cloud-cost-sla-optimizer.json",
  "cloud-iam-spof-auditor.json",
  "company-brain.json",
  "consensus-liveness-refinement.json",
  "deploy-policy.json",
  "engineering-dev-graph.json",
  "everyday-oracle.json",
  "governed-enterprise-ontology.json",
  "graph-as-code-agent-memory.json",
  "hardware-program.json",
  "pricing-margin-guardrail.json",
  "regulatory-compliance-prover.json",
  "research-graph.json",
  "research-stream.json",
  "service-graph.json",
  "treasury-ledger-conservation.json",
  "verified-escrow-protocol.json",
  "verified-ui-ux-studio.json",
] as const;

const uiBindings = makeUiKernelBindings();
const uiGlobalNames = Object.keys(uiBindings);
const typeSafeGlobalNames = Object.keys(makeTypeSafeKernelBindings());

const extraGlobalsFor = (file: string): readonly string[] => {
  if (file === "jev.json") {
    return typeSafeGlobalNames;
  }
  if ((RUNNABLE_UI_EXAMPLES as readonly string[]).includes(file)) {
    return uiGlobalNames;
  }
  return [];
};

const loadExampleJson = (file: string): JsonExpr =>
  JSON.parse(readFileSync(join(EXAMPLES_DIR, file), "utf8")) as JsonExpr;

const evalUiTree = (program: JsonExpr): unknown => {
  const kernel = createKernel({ bindings: uiBindings });
  const initial = kernel.eval(program);
  expect(initial.tag).toBe("ok");
  if (initial.tag !== "ok") {
    return null;
  }
  let value = initial.value;
  if (value.tag === "closure") {
    kernel.env.set("__view__", value);
    const rendered = kernel.eval(["__view__"]);
    expect(rendered.tag).toBe("ok");
    if (rendered.tag !== "ok") {
      return null;
    }
    value = rendered.value;
  }
  return isDataVal(value) ? valToJson(value) : null;
};

const collectInteractiveControls = (
  node: UiNode,
  out: Array<{
    readonly action: unknown;
    readonly kind: string;
    readonly label: string;
    readonly values: readonly unknown[];
  }> = []
) => {
  const kind = node.$ui;
  const props = node.props ?? {};
  const label = String(props.label ?? props.title ?? props.key ?? kind);
  if (kind === "toggle" || kind === "checkbox") {
    const action = props.onChange ?? props.action;
    if (action !== undefined) {
      const checked = Boolean(props.checked ?? props.value);
      out.push({ action, kind, label, values: [!checked, checked] });
    }
  } else if (kind === "slider" || kind === "number") {
    const action = props.onChange ?? props.action;
    if (action !== undefined) {
      const min = Number(props.min ?? 0);
      const max = Number(props.max ?? 100);
      const cur = Number(props.value ?? min);
      const mid = Math.round((min + max) / 2);
      out.push({ action, kind, label, values: [min, mid, max, cur] });
    }
  } else if (kind === "select") {
    const action = props.onChange ?? props.action;
    if (action !== undefined && Array.isArray(props.options)) {
      const values = props.options.map((o) =>
        typeof o === "object" && o !== null && "value" in o
          ? (o as { readonly value: unknown }).value
          : o
      );
      out.push({ action, kind, label, values });
    }
  } else if (kind === "button") {
    const action = props.onClick ?? props.action;
    if (action !== undefined) {
      out.push({ action, kind, label, values: [true] });
    }
  } else if (kind === "tabs") {
    const action = props.onChange ?? props.onSelect ?? props.action;
    const rawTabs = Array.isArray(props.tabs)
      ? props.tabs
      : Array.isArray(props.items)
        ? props.items
        : [];
    if (action !== undefined && rawTabs.length > 0) {
      const values = rawTabs.map((t) =>
        typeof t === "object" && t !== null
          ? ((t as Record<string, unknown>).id ??
            (t as Record<string, unknown>).value ??
            (t as Record<string, unknown>).label)
          : t
      );
      out.push({ action, kind, label, values });
    }
  } else if (kind === "input" || kind === "textarea") {
    const action = props.onChange ?? props.action;
    if (action !== undefined) {
      out.push({
        action,
        kind,
        label,
        values: ["test", String(props.value ?? "")],
      });
    }
  } else if (kind === "graph") {
    const action = props.onSelect ?? props.action;
    const nodes = Array.isArray(props.nodes) ? props.nodes : [];
    if (action !== undefined && nodes.length > 0) {
      const values = nodes
        .slice(0, 3)
        .map((n) =>
          typeof n === "object" && n !== null
            ? (n as Record<string, unknown>).id
            : n
        );
      out.push({ action, kind, label, values });
    }
  }
  for (const child of node.children) {
    if (isUiNode(child)) {
      collectInteractiveControls(child, out);
    }
  }
  return out;
};

const UI_TEXT_LEAK_RE =
  /"\$rat"|"\$bel"|"\$adt"|"\$hole"|\bNaN\b|\bundefined\b|\[object Object\]|\$-/;

const findUiLeaks = (
  node: UiNode,
  path = "root",
  out: string[] = []
): string[] => {
  const check = (value: unknown, where: string) => {
    if (typeof value === "string" && UI_TEXT_LEAK_RE.test(value)) {
      out.push(`${where}: ${value.slice(0, 120)}`);
    }
  };
  for (const [k, v] of Object.entries(node.props ?? {})) {
    if (
      k === "data" ||
      k === "proof" ||
      k === "derivation" ||
      k === "onChange" ||
      k === "onClick"
    ) {
      continue;
    }
    if (typeof v === "string") {
      check(v, `${path}.${node.$ui}.${k}`);
    } else if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i += 1) {
        const entry = v[i];
        if (Array.isArray(entry)) {
          for (let j = 0; j < entry.length; j += 1) {
            const cell = entry[j];
            if (typeof cell === "string") {
              check(cell, `${path}.${node.$ui}.${k}[${i}][${j}]`);
            } else if (isUiNode(cell)) {
              findUiLeaks(cell, `${path}.cell[${i}][${j}]`, out);
            }
          }
        } else if (typeof entry === "string") {
          check(entry, `${path}.${node.$ui}.${k}[${i}]`);
        }
      }
    }
  }
  for (let i = 0; i < node.children.length; i += 1) {
    const ch = node.children[i];
    if (typeof ch === "string") {
      check(ch, `${path}.${node.$ui}.ch[${i}]`);
    } else if (isUiNode(ch)) {
      findUiLeaks(ch, `${path}.ch[${i}]`, out);
    }
  }
  return out;
};

const findUiNodes = (
  node: UiNode,
  kind: string,
  out: UiNode[] = []
): UiNode[] => {
  if (node.$ui === kind) {
    out.push(node);
  }
  for (const child of node.children) {
    if (isUiNode(child)) {
      findUiNodes(child, kind, out);
    }
  }
  return out;
};

const intIndex = (length: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ maximum: length - 1, minimum: 0 }))
  );

describe("packages/examples canonical 5-in-1 verification", () => {
  it("accounts for every JSON example file in packages/examples", () => {
    const classified = new Set<string>([
      ...RUNNABLE_CORE_EXAMPLES,
      ...RUNNABLE_UI_EXAMPLES,
      "jev.json",
    ]);
    expect(EXAMPLE_JSON_FILES).toEqual([...classified].sort());
    expect(EXAMPLE_JSON_FILES).toContain("learn-lion.json");
    expect(EXAMPLE_JSON_FILES).toContain("five-in-one-verification.json");
  });

  it.prop(
    "every JSON example passes static analyze() with zero diagnostics",
    {
      index: intIndex(EXAMPLE_JSON_FILES.length),
    },
    ({ index }) => {
      const file = EXAMPLE_JSON_FILES[index];
      if (!file) {
        return;
      }
      const parsed = loadExampleJson(file);
      const report = analyze(parsed, { extraGlobals: extraGlobalsFor(file) });
      expect(
        report.diagnostics,
        `${file}: ${JSON.stringify(report.diagnostics)}`
      ).toEqual([]);
    },
    { arbitrary: { runs: EXAMPLE_JSON_FILES.length * 2 } }
  );

  it("all JSON examples pass static analyze() deterministically", () => {
    for (const file of EXAMPLE_JSON_FILES) {
      const parsed = loadExampleJson(file);
      const report = analyze(parsed, { extraGlobals: extraGlobalsFor(file) });
      expect(
        report.diagnostics,
        `${file}: ${JSON.stringify(report.diagnostics)}`
      ).toEqual([]);
    }
  });

  it.prop(
    "every standalone core JSON example evaluates cleanly via createKernel()",
    {
      index: intIndex(RUNNABLE_CORE_EXAMPLES.length),
    },
    ({ index }) => {
      const file = RUNNABLE_CORE_EXAMPLES[index];
      if (!file) {
        return;
      }
      const parsed = loadExampleJson(file);
      const out = createKernel().eval(parsed);
      const detail = out.tag === "err" ? out.error : out.tag;
      expect(out.tag, `${file}: ${detail}`).toBe("ok");
      if (out.tag !== "ok" || !isDataVal(out.value)) {
        return;
      }
      const wire = encodeWire(out.value) as Record<string, unknown>;
      if (file === "learn-lion.json") {
        expect(wire.allPassed).toBe(true);
      } else if (file === "five-in-one-verification.json") {
        expect(wire.wfsVerified).toBe(true);
        expect(wire.satVerified).toBe(true);
        expect(wire.lraVerified).toBe(true);
        expect(wire.liaVerified).toBe(true);
        expect(wire.sosVerified).toBe(true);
        expect(wire.safetyVerified).toBe(true);
        expect(wire.livenessVerified).toBe(true);
        expect(wire.refinementVerified).toBe(true);
        expect(wire.symmetrySafe).toBe(true);
        expect(wire.symmetryLivenessRejected).toBe(true);
        expect(wire.resolvedWinner).toBe("h_strict");
      } else if (file === "schemas.json") {
        expect(wire.strictIsSubschema).toBe(true);
        expect(wire.openNotSuperOfOrder).toBe(false);
        expect(wire.teaUnits).toBe(7);
      } else if (file === "logic.json") {
        expect(Array.isArray(wire.needsReview)).toBe(true);
        expect((wire.needsReview as unknown[]).length).toBe(1);
        expect((wire.untouched as unknown[]).length).toBe(1);
      }
    },
    { arbitrary: { runs: RUNNABLE_CORE_EXAMPLES.length * 2 } }
  );

  it("all 8 standalone core JSON examples evaluate cleanly deterministically", () => {
    for (const file of RUNNABLE_CORE_EXAMPLES) {
      const parsed = loadExampleJson(file);
      const out = createKernel().eval(parsed);
      const detail = out.tag === "err" ? out.error : out.tag;
      expect(out.tag, `${file}: ${detail}`).toBe("ok");
      expect(out.tag === "ok" && isDataVal(out.value), file).toBe(true);
    }
  });

  it("evaluates jev.json cleanly via runWithTypeSafeEffects()", async () => {
    const parsed = loadExampleJson("jev.json");
    const out = await runWithTypeSafeEffects(parsed, {
      models: async () => [],
      "system-one": async (req) =>
        ({
          answers: {
            department: "billing",
            frustration: 3,
            urgent: true,
          },
          model: req.model,
        }) as never,
    });
    expect(out.tag).toBe("ok");
    if (out.tag === "ok" && isDataVal(out.value)) {
      const wire = encodeWire(out.value) as {
        readonly answers: Record<string, unknown>;
      };
      expect(wire.answers.department).toBe("billing");
      expect(wire.answers.urgent).toBe(true);
    }
  });

  it("all 22 ui/* showcase JSON examples evaluate to verified UiNode trees", async () => {
    for (const file of RUNNABLE_UI_EXAMPLES) {
      const parsed = loadExampleJson(file);
      const tree = evalUiTree(parsed);
      expect(isUiNode(tree), `${file}: expected UiNode`).toBe(true);
      const { verification } = await verifyUiProgram(parsed, {
        id: file,
        title: file,
      });
      expect(
        verification.hardPassed,
        `${file}: ${JSON.stringify(verification.violations)}`
      ).toBe(true);
      expect(verification.violations).toEqual([]);
    }
  });

  it("interactive UI dispatch updates state and re-verifies live", async () => {
    const session = createUiSession({ verify: "strict" });
    const initial = await session.load(loadExampleJson("approval-tasks.json"));
    expect(isUiNode(initial)).toBe(true);
    expect(JSON.stringify(initial)).toContain("1 ready");

    const updated = await session.dispatch(
      [
        "begin",
        ["retract", "stage", ["quote", "task-1"], ["quote", "pending"]],
        ["fact", "stage", ["quote", "task-1"], ["quote", "approved"]],
      ],
      true
    );
    expect(isUiNode(updated)).toBe(true);
    expect(JSON.stringify(updated)).toContain("2 ready");

    const livenessSession = createUiSession({ verify: "strict" });
    const beforeWf = await livenessSession.load(
      loadExampleJson("consensus-liveness-refinement.json")
    );
    expect(JSON.stringify(beforeWf)).toContain("LASSO STALL");
    const afterWf = await livenessSession.dispatch(
      ["store/commit", ["store/rev"], { wf_enabled: "value" }],
      true
    );
    expect(JSON.stringify(afterWf)).toContain("PROVED LIVE");

    const oracleSession = createUiSession({ verify: "strict" });
    const oracleInitial = await oracleSession.load(
      loadExampleJson("everyday-oracle.json")
    );
    expect(isUiNode(oracleInitial)).toBe(true);
    expect(JSON.stringify(oracleInitial)).toContain("Sam can't eat it");

    const oracleDinnerSafe = await oracleSession.dispatch(
      [
        "begin",
        ["store/commit", ["store/rev"], { swap_nuts: "value" }],
        ["retract", "contains", ["quote", "pesto"], ["quote", "pine nuts"]],
        ["fact", "contains", ["quote", "pesto"], ["quote", "sunflower seeds"]],
      ],
      true
    );
    expect(JSON.stringify(oracleDinnerSafe)).toContain("everyone can eat it");

    const oracleBudget = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { tab: "value" }],
      "budget"
    );
    expect(JSON.stringify(oracleBudget)).toContain("leave you short");
    const oracleBudgetSafe = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { cap_dining: "value" }],
      true
    );
    expect(JSON.stringify(oracleBudgetSafe)).toContain("$30 to spare");

    const oracleLock = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { tab: "value" }],
      "lock"
    );
    expect(JSON.stringify(oracleLock)).toContain("locks you out in 2 steps");
    const oracleLockSafe = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { require_fob: "value" }],
      true
    );
    expect(JSON.stringify(oracleLockSafe)).toContain("never lock yourself out");

    // graph-as-code-agent-memory: speculative bypass flips commit gate to counterexample
    const memSession = createUiSession({ verify: "strict" });
    const memInit = (await memSession.load(
      loadExampleJson("graph-as-code-agent-memory.json")
    )) as UiNode;
    expect(JSON.stringify(memInit)).toContain("VERIFIED");
    const memSim = (await memSession.dispatch(
      ["store/commit", ["store/rev"], { simulate_branch: "value" }],
      true
    )) as UiNode;
    expect(JSON.stringify(memSim)).toContain("BYPASS CAUGHT");
    expect(JSON.stringify(memSim)).toContain("committed_unverified");
    expect(findUiNodes(memSim, "proof")[1]?.props.valid).toBe(false);

    // regulatory-compliance-prover: Catch-22 deadlock flips SAT proof card to rejected
    const regSession = createUiSession({ verify: "strict" });
    const regInit = (await regSession.load(
      loadExampleJson("regulatory-compliance-prover.json")
    )) as UiNode;
    expect(JSON.stringify(regInit)).toContain("CONSISTENT");
    expect(findUiNodes(regInit, "proof")[0]?.props.valid).toBe(true);
    const regDeadlock = (await regSession.dispatch(
      ["store/commit", ["store/rev"], { inject_deadlock: "value" }],
      true
    )) as UiNode;
    expect(JSON.stringify(regDeadlock)).toContain("CATCH-22 CONFLICT");
    expect(findUiNodes(regDeadlock, "proof")[0]?.props.valid).toBe(false);
  });

  it.effect.prop(
    "research-stream streams 0..5 incremental evidence events cleanly and resets to 0/5",
    {
      steps: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 }))
      ),
    },
    ({ steps }) =>
      Effect.promise(async () => {
        const session = createUiSession({ verify: "strict" });
        let ui = (await session.load(
          loadExampleJson("research-stream.json")
        )) as UiNode;
        expect(findUiLeaks(ui)).toEqual([]);
        for (let i = 0; i < steps; i += 1) {
          const nextBtn = findUiNodes(ui, "button").find((b) =>
            String(b.props.label ?? "").startsWith("Ingest next event")
          );
          expect(nextBtn).toBeDefined();
          ui = (await session.dispatch(nextBtn?.props.onClick, true)) as UiNode;
          expect(findUiLeaks(ui)).toEqual([]);
        }
        const metrics = findUiNodes(ui, "metric");
        expect(metrics[0]?.props.value).toBe(`${steps} / 5`);
        expect(metrics[1]?.props.value).toBe(
          steps === 2 || steps === 3 ? "1" : "0"
        );
        expect(metrics[2]?.props.value).toBe(
          steps < 3 ? "pending" : steps < 5 ? "auth" : "none"
        );
        expect(metrics[3]?.props.value).toBe(
          steps === 3 || steps === 4 ? "BREACHED" : "PROVED"
        );
        if (steps > 0) {
          const resetBtn = findUiNodes(ui, "button").find(
            (b) => b.props.label === "Reset stream"
          );
          expect(resetBtn).toBeDefined();
          const resetUi = (await session.dispatch(
            resetBtn?.props.onClick,
            true
          )) as UiNode;
          expect(findUiNodes(resetUi, "metric")[0]?.props.value).toBe("0 / 5");
          expect(findUiLeaks(resetUi)).toEqual([]);
        }
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "cloud-cost-sla-optimizer certifies global LIA optimality across SLA targets and catches over-provisioning",
    {
      gbIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      ha: Arbitrary.schema(Schema.Boolean),
      overProvision: Arbitrary.schema(Schema.Boolean),
      rpsIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 9, minimum: 0 }))
      ),
    },
    ({ gbIdx, ha, overProvision, rpsIdx }) =>
      Effect.promise(async () => {
        const session = createUiSession({ verify: "strict" });
        await session.load(loadExampleJson("cloud-cost-sla-optimizer.json"));
        await session.dispatch(
          ["store/commit", ["store/rev"], { target_rps: "value" }],
          600 + rpsIdx * 200
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { target_gb: "value" }],
          32 + gbIdx * 16
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { ha_mode: "value" }],
          ha
        );
        const ui = (await session.dispatch(
          ["store/commit", ["store/rev"], { over_provision: "value" }],
          overProvision
        )) as UiNode;
        expect(findUiLeaks(ui)).toEqual([]);
        const pf = findUiNodes(ui, "proof")[0];
        expect(pf?.props.valid).toBe(!overProvision);
        expect(findUiNodes(ui, "metric")[2]?.props.value).toBe(
          overProvision ? "IMPROVABLE" : "CERTIFIED"
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "verified-escrow-protocol detects deposit insolvency (< $20) and inflight cap overflow (cap = 2)",
    {
      cap: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
      ),
      depIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 18, minimum: 0 }))
      ),
    },
    ({ cap, depIdx }) =>
      Effect.promise(async () => {
        const deposit = 10 + depIdx * 5;
        const session = createUiSession({ verify: "strict" });
        await session.load(loadExampleJson("verified-escrow-protocol.json"));
        await session.dispatch(
          ["store/commit", ["store/rev"], { deposit: "value" }],
          deposit
        );
        const ui = (await session.dispatch(
          ["store/commit", ["store/rev"], { cap: "value" }],
          cap
        )) as UiNode;
        expect(findUiLeaks(ui)).toEqual([]);
        const metrics = findUiNodes(ui, "metric");
        expect(metrics[0]?.props.value).toBe(
          deposit >= 20 ? "SOLVENT" : "INSOLVENT"
        );
        expect(metrics[2]?.props.value).toBe(
          cap >= 3 ? "WITHIN CAP" : "OVERFLOW TRACE"
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "pricing-margin-guardrail formats exact rationals cleanly without $rat or $- leaks",
    {
      creditIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      mutex: Arbitrary.schema(Schema.Boolean),
      partnerIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 0 }))
      ),
      promoIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 7, minimum: 0 }))
      ),
    },
    ({ creditIdx, mutex, partnerIdx, promoIdx }) =>
      Effect.promise(async () => {
        const session = createUiSession({ verify: "strict" });
        await session.load(loadExampleJson("pricing-margin-guardrail.json"));
        await session.dispatch(
          ["store/commit", ["store/rev"], { mutex_cap: "value" }],
          mutex
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { partner_pct: "value" }],
          partnerIdx * 5
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { promo_pct: "value" }],
          promoIdx * 5
        );
        const ui = (await session.dispatch(
          ["store/commit", ["store/rev"], { credit_usd: "value" }],
          creditIdx * 5
        )) as UiNode;
        expect(findUiLeaks(ui)).toEqual([]);
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "treasury-ledger-conservation reflects transfer amount dynamically in bad-state counterexamples",
    {
      amtStep: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 1 }))
      ),
    },
    ({ amtStep }) =>
      Effect.promise(async () => {
        const amt = amtStep * 100;
        const session = createUiSession({ verify: "strict" });
        await session.load(
          loadExampleJson("treasury-ledger-conservation.json")
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { inject_bug: "value" }],
          true
        );
        const ui = (await session.dispatch(
          ["store/commit", ["store/rev"], { transfer_amt: "value" }],
          amt
        )) as UiNode;
        expect(findUiLeaks(ui)).toEqual([]);
        const expectedBad = `bal_${1000 + amt}_0`;
        expect(JSON.stringify(findUiNodes(ui, "alert")[0])).toContain(
          expectedBad
        );
        const safetyData = findUiNodes(ui, "proof")[0]?.props.data as {
          readonly trace?: readonly string[];
        };
        expect(safetyData?.trace).toContain(expectedBad);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "verified-ui-ux-studio handles arbitrary breakpoints and modal flags without certificate errors",
    {
      allowDouble: Arbitrary.schema(Schema.Boolean),
      breakpointPx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 720, minimum: 420 }))
      ),
      fairClose: Arbitrary.schema(Schema.Boolean),
    },
    ({ allowDouble, breakpointPx, fairClose }) =>
      Effect.promise(async () => {
        const session = createUiSession({ verify: "strict" });
        await session.load(loadExampleJson("verified-ui-ux-studio.json"));
        await session.dispatch(
          ["store/commit", ["store/rev"], { breakpoint_px: "value" }],
          breakpointPx
        );
        await session.dispatch(
          ["store/commit", ["store/rev"], { allow_double_modal: "value" }],
          allowDouble
        );
        const tree = await session.dispatch(
          ["store/commit", ["store/rev"], { fair_close: "value" }],
          fairClose
        );
        expect(isUiNode(tree)).toBe(true);
        const text = JSON.stringify(tree);
        expect(text).toContain(
          breakpointPx >= 528 ? "PROVED [320..2560]" : "OVERFLOW"
        );
        expect(text).toContain(allowDouble ? "DOUBLE MODAL" : "SAFE");
        expect(text).toContain(!allowDouble && fairClose ? "LIVE" : "TRAPPED");
      }),
    { arbitrary: { runs: 16 } }
  );

  it("every interactive control across all 22 UI examples dispatches cleanly without runtime or fuel errors", async () => {
    let totalDispatches = 0;
    for (const file of RUNNABLE_UI_EXAMPLES) {
      const session = createUiSession();
      const initial = await session.load(loadExampleJson(file));
      expect(isUiNode(initial), `${file}: initial load`).toBe(true);
      if (!isUiNode(initial)) {
        continue;
      }
      expect(findUiLeaks(initial), `${file}: initial leaks`).toEqual([]);
      const seen = new Set<string>();
      const queue = collectInteractiveControls(initial);
      while (queue.length > 0) {
        const ctrl = queue.shift();
        if (!ctrl) {
          continue;
        }
        const sig = `${ctrl.kind}|${ctrl.label}|${JSON.stringify(ctrl.action)}`;
        if (seen.has(sig)) {
          continue;
        }
        seen.add(sig);
        for (const value of ctrl.values) {
          totalDispatches += 1;
          const next = await session.dispatch(ctrl.action, value);
          expect(
            isUiNode(next),
            `${file} ${ctrl.kind}:${ctrl.label}=${JSON.stringify(value)}`
          ).toBe(true);
          if (isUiNode(next)) {
            expect(
              findUiLeaks(next),
              `${file} ${ctrl.kind}:${ctrl.label}=${JSON.stringify(value)} leaks`
            ).toEqual([]);
            for (const discovered of collectInteractiveControls(next)) {
              const discoveredSig = `${discovered.kind}|${discovered.label}|${JSON.stringify(discovered.action)}`;
              if (!seen.has(discoveredSig)) {
                queue.push(discovered);
              }
            }
          }
        }
      }
    }
    expect(totalDispatches).toBeGreaterThanOrEqual(100);
  });
});

describe("Cloudflare Durable Object LionTenantActor", () => {
  it.prop(
    "isolates tenant prefixes and never classifies GET routes as mutating",
    {
      pathname: Arbitrary.schema(
        Schema.Literals([
          "/merkle",
          "/calm",
          "/diff",
          "/commit",
          "/eval",
          "/compact",
          "/unknown",
        ])
      ),
      tenantA: Arbitrary.schema(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16))
      ),
      tenantB: Arbitrary.schema(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16))
      ),
    },
    ({ pathname, tenantA, tenantB }) => {
      const getRoute = classifyDoRoute("GET", pathname);
      expect(isMutatingDoAction(getRoute)).toBe(false);
      if (tenantA !== tenantB) {
        expect(doTenantStoragePrefix(tenantA)).not.toBe(
          doTenantStoragePrefix(tenantB)
        );
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it("handles /commit, OCC conflict, /diff, /compact, hibernation wakeup /eval, /merkle, and /calm", async () => {
    const storage = makeMemoryDurableStorage();
    const state = { id: { toString: () => "tenant-acme" }, storage };
    const actor1 = new LionTenantActor(state);

    const r1 = await actor1.fetch(
      new Request("https://do.internal/commit", {
        body: JSON.stringify({
          message: "seed scores",
          program: [
            "begin",
            ["rel", "score", ["quote", ["str", "int"]]],
            ["fact", "score", ["quote", "ada"], 42],
            ["fact", "score", ["quote", "grace"], 99],
          ],
        }),
        method: "POST",
      })
    );
    expect(r1.status).toBe(200);
    const c1 = (await r1.json()) as {
      readonly commitId: string;
      readonly revision: number;
    };
    expect(c1.revision).toBe(1);

    // Stale expectedParent triggers 409 Conflict
    const conflict = await actor1.fetch(
      new Request("https://do.internal/commit", {
        body: JSON.stringify({
          expectedParent: "stale-parent",
          program: ["fact", "score", ["quote", "bad"], 0],
        }),
        method: "POST",
      })
    );
    expect(conflict.status).toBe(409);

    const r2 = await actor1.fetch(
      new Request("https://do.internal/commit", {
        body: JSON.stringify({
          expectedParent: c1.commitId,
          message: "add lin",
          program: ["fact", "score", ["quote", "lin"], 77],
        }),
        method: "POST",
      })
    );
    expect(r2.status).toBe(200);
    const c2 = (await r2.json()) as {
      readonly commitId: string;
      readonly revision: number;
    };
    expect(c2.revision).toBe(2);

    const diffRes = (await (
      await actor1.fetch(
        new Request(
          `https://do.internal/diff?from=${encodeURIComponent(c1.commitId)}&to=${encodeURIComponent(c2.commitId)}`
        )
      )
    ).json()) as { readonly factsAdded: readonly unknown[] };
    expect(diffRes.factsAdded.length).toBe(1);

    const compactRes = (await (
      await actor1.fetch(
        new Request("https://do.internal/compact", { method: "POST" })
      )
    ).json()) as {
      readonly checkpointCommitId: string;
      readonly deletedCommits: number;
      readonly keptCommits: number;
    };
    expect(compactRes.checkpointCommitId).toBe(c2.commitId);
    expect(compactRes.deletedCommits).toBe(1);
    expect(compactRes.keptCommits).toBe(1);

    // Cold wakeup on fresh actor over the same DO storage
    const actor2 = new LionTenantActor(state);
    const evalRes = (await (
      await actor2.fetch(
        new Request("https://do.internal/eval", {
          body: JSON.stringify({
            program: ["query", ["score", "?player", "?pts"]],
          }),
          method: "POST",
        })
      )
    ).json()) as { readonly value: readonly Record<string, unknown>[] };
    expect(evalRes.value.length).toBe(3);

    // Read-only /eval blocks write-db mutations
    const blockedWrite = await actor2.fetch(
      new Request("https://do.internal/eval", {
        body: JSON.stringify({
          program: ["fact", "score", ["quote", "hacker"], 999],
        }),
        method: "POST",
      })
    );
    expect(blockedWrite.status).toBe(400);

    const merkleRes = (await (
      await actor2.fetch(new Request("https://do.internal/merkle"))
    ).json()) as {
      readonly baseFactCount: number;
      readonly merkleRoot: string;
      readonly prollyRoot: string;
    };
    expect(merkleRes.baseFactCount).toBe(3);
    expect(merkleRes.merkleRoot).toBe(merkleRes.prollyRoot);

    const calmRes = (await (
      await actor2.fetch(new Request("https://do.internal/calm"))
    ).json()) as { readonly calmMonotone: boolean };
    expect(calmRes.calmMonotone).toBe(true);
  });
});
