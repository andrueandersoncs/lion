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
import { isUiNode } from "@lionlang/ui/types";
import { verifyUiProgram } from "@lionlang/ui/verify";
import { Arbitrary, Schema } from "effect";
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

  it("all 21 ui/* showcase JSON examples evaluate to verified UiNode trees", async () => {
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
    expect(JSON.stringify(oracleInitial)).toContain("Allergy risk");

    const oracleDinnerSafe = await oracleSession.dispatch(
      [
        "begin",
        ["store/commit", ["store/rev"], { swap_nuts: "value" }],
        ["retract", "contains", ["quote", "pesto"], ["quote", "pine nuts"]],
        ["fact", "contains", ["quote", "pesto"], ["quote", "sunflower seeds"]],
      ],
      true
    );
    expect(JSON.stringify(oracleDinnerSafe)).toContain("Safe for everyone");

    const oracleBudget = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { tab: "value" }],
      "budget"
    );
    expect(JSON.stringify(oracleBudget)).toContain("Overdraft possible");
    const oracleBudgetSafe = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { cap_dining: "value" }],
      true
    );
    expect(JSON.stringify(oracleBudgetSafe)).toContain("Proved safe");

    const oracleLock = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { tab: "value" }],
      "lock"
    );
    expect(JSON.stringify(oracleLock)).toContain("Lockout trace found");
    const oracleLockSafe = await oracleSession.dispatch(
      ["store/commit", ["store/rev"], { require_fob: "value" }],
      true
    );
    expect(JSON.stringify(oracleLockSafe)).toContain("0 lockouts");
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
