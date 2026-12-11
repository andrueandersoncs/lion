/**
 * Captures a complete live snapshot of an Open Factory Spec directory, formal proofs,
 * semantic counterfactual break-it scenarios, reconciler runtime trajectory, intent database,
 * and verified Lion kernel specs for Lion Factory Studio.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { evalLion, query, why } from "@lionlang/core";
import { generateSigningKeyPair } from "@lionlang/core/logic";
import { Effect } from "effect";
import { openIntentDatabase } from "./intent-db.ts";
import { loadFactoryDatabase } from "./ofs-loader.ts";
import { verifyFactoryTree } from "./ofs-verifier.ts";
import {
  pruneProofNode,
  runStudioMutation,
  runStudioRuntimeDemo,
} from "./studio-sim.ts";
import type {
  StudioBreakScenario,
  StudioKernelSpec,
  StudioSnapshot,
} from "./studio-types.ts";

export { runStudioMutation, runStudioRuntimeDemo } from "./studio-sim.ts";
export type {
  StudioBreakScenario,
  StudioDeltaEntry,
  StudioIntentEntry,
  StudioKernelSpec,
  StudioMutationRequest,
  StudioRuntimeSnapshot,
  StudioRuntimeStep,
  StudioSnapshot,
} from "./studio-types.ts";

import { parseFrontmatterMarkdown } from "./yaml-frontmatter.ts";

const readWorkerDescription = (factoryDir: string, name: string): string => {
  const file = join(factoryDir, "workers", name, "worker.md");
  if (!existsSync(file)) {
    return "";
  }
  const doc = parseFrontmatterMarkdown(readFileSync(file, "utf8"));
  const desc = doc.frontmatter.description;
  return typeof desc === "string" ? desc : "";
};

const loadKernelSpecs = (specsDir: string): readonly StudioKernelSpec[] => {
  if (!existsSync(specsDir)) {
    return [];
  }
  return readdirSync(specsDir)
    .filter((f) => f.endsWith(".lion.json"))
    .sort()
    .map((file) => {
      const spec = JSON.parse(readFileSync(join(specsDir, file), "utf8")) as {
        readonly description?: string;
        readonly functions?: readonly { readonly name: string }[];
        readonly target?: string;
        readonly theorems?: readonly {
          readonly goal: unknown;
          readonly name: string;
        }[];
      };
      return {
        description: spec.description ?? "",
        file: `specs/factory/${file}`,
        functions: (spec.functions ?? []).map((fn) => fn.name),
        target: spec.target ?? "",
        theorems: spec.theorems ?? [],
      };
    });
};

const loadIntentSection = async (
  intentDbPath: string
): Promise<StudioSnapshot["intent"]> => {
  const handle = await openIntentDatabase(intentDbPath);
  const intentReport = await handle.verify();
  const [sessions, activeIntents, evidence, rules, appliesTo] =
    await Promise.all([
      query(handle.database, [
        "agent_session",
        "?sid",
        "?tool",
        "?started",
        "?cwd",
        "?branch",
        "?src",
      ]) as Promise<
        readonly {
          branch: string;
          cwd: string;
          sid: string;
          src: string;
          started: string;
          tool: string;
        }[]
      >,
      query(handle.database, [
        "active_intent",
        "?id",
        "?topic",
        "?scope",
        "?pol",
        "?stmt",
        "?conf",
      ]) as Promise<
        readonly {
          conf: number;
          id: string;
          pol: string;
          scope: string;
          stmt: string;
          topic: string;
        }[]
      >,
      query(handle.database, [
        "intent_evidence",
        "?id",
        "?src",
        "?loc",
        "?quote",
      ]) as Promise<
        readonly { id: string; loc: string; quote: string; src: string }[]
      >,
      query(handle.database, [
        "factory_rule_satisfies",
        "?rule",
        "?intent",
        "?mechanism",
      ]) as Promise<
        readonly { intent: string; mechanism: string; rule: string }[]
      >,
      query(handle.database, [
        "intent_applies_to",
        "?intent",
        "?component",
      ]) as Promise<readonly { component: string; intent: string }[]>,
    ]);
  const evById = new Map<
    string,
    { loc: string; quote: string; src: string }[]
  >();
  for (const ev of evidence) {
    const list = evById.get(ev.id) ?? [];
    list.push({ loc: ev.loc, quote: ev.quote.slice(0, 220), src: ev.src });
    evById.set(ev.id, list);
  }
  const firstIntent = activeIntents[0];
  const whySample =
    firstIntent === undefined
      ? null
      : pruneProofNode(
          await why(handle.database, [
            "active_intent",
            firstIntent.id,
            firstIntent.topic,
            firstIntent.scope,
            firstIntent.pol,
            firstIntent.stmt,
            firstIntent.conf,
          ]),
          0,
          4
        );
  return {
    appliesTo,
    intents: activeIntents.map((item) => ({
      ...item,
      ev: evById.get(item.id) ?? [],
    })),
    report: intentReport,
    rules,
    sessions,
    whySample,
  };
};

/** Captures the full live StudioSnapshot from an OFS factory directory, optional intent DB, and optional specs directory. */
export const buildFactoryStudioSnapshot = async (options: {
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly specsDir?: string;
}): Promise<StudioSnapshot> => {
  const factoryDir = resolve(options.factoryDir);
  const keyPair = await Effect.runPromise(generateSigningKeyPair());
  const report = await verifyFactoryTree(factoryDir, { keyPair });
  const { database } = await loadFactoryDatabase(factoryDir);
  const q = async <T>(goal: unknown): Promise<readonly T[]> =>
    (await query(database, goal)) as readonly T[];

  const [
    stages,
    edges,
    gates,
    dominators,
    requiredDoms,
    rawWorkers,
    effModels,
    effRunners,
    effSecrets,
    effSkills,
    scorers,
    scorerModels,
    automations,
    runners,
    webhooks,
    benchTasks,
  ] = await Promise.all([
    q<StudioSnapshot["ofs"]["stages"][number]>([
      "blueprint_stage",
      "root",
      "?stage",
      "?worker",
      "?kind",
      "?valid",
      "?promptFile",
    ]),
    q<StudioSnapshot["ofs"]["edges"][number]>([
      "blueprint_edge",
      "root",
      "?from",
      "?to",
      "?cond",
    ]),
    q<StudioSnapshot["ofs"]["gates"][number]>([
      "blueprint_gate",
      "?stage",
      "?gate",
      "?when",
    ]),
    q<StudioSnapshot["ofs"]["dominators"][number]>([
      "stage_dominator",
      "?dom",
      "?node",
    ]),
    q<StudioSnapshot["ofs"]["requiredDoms"][number]>([
      "x_lion_gate_required",
      "?target",
      "?guard",
    ]),
    q<{ readonly name: string; readonly role: string }>([
      "worker",
      "?name",
      "?role",
      "?_hm",
      "?_hh",
      "?_sd",
      "?_hs",
    ]),
    q<StudioSnapshot["ofs"]["effModels"][number]>([
      "effective_worker_model",
      "?w",
      "?m",
    ]),
    q<StudioSnapshot["ofs"]["effRunners"][number]>([
      "effective_worker_runner",
      "?w",
      "?r",
    ]),
    q<StudioSnapshot["ofs"]["effSecrets"][number]>([
      "effective_worker_secret",
      "?w",
      "?s",
    ]),
    q<StudioSnapshot["ofs"]["effSkills"][number]>([
      "effective_worker_skill",
      "?w",
      "?skill",
      "?path",
      "?origin",
    ]),
    q<StudioSnapshot["ofs"]["scorers"][number]>([
      "scorer",
      "?slug",
      "?name",
      "?targetKind",
      "?bodyOk",
      "?threshOk",
      "?sampOk",
    ]),
    q<StudioSnapshot["ofs"]["scorerModels"][number]>([
      "effective_scorer_model",
      "?slug",
      "?m",
    ]),
    q<StudioSnapshot["ofs"]["automations"][number]>([
      "automation",
      "?name",
      "?targetKind",
      "?targetName",
      "?hasOv",
      "?trigCount",
      "?unnamed",
    ]),
    q<StudioSnapshot["ofs"]["runners"][number]>([
      "runner",
      "?name",
      "?os",
      "?valid",
    ]),
    q<StudioSnapshot["ofs"]["webhooks"][number]>([
      "webhook",
      "?name",
      "?auth",
      "?valid",
      "?secret",
      "?credHdr",
    ]),
    q<StudioSnapshot["ofs"]["benchTasks"][number]>([
      "benchmark_task_file",
      "?suite",
      "?task",
      "?title",
    ]),
  ]);

  const workers: readonly StudioSnapshot["ofs"]["workers"][number][] =
    rawWorkers.map((w) => ({
      desc: readWorkerDescription(factoryDir, w.name),
      isForeman: w.role === "foreman",
      name: w.name,
    }));

  const whySamples = {
    foremanNpmSecret: pruneProofNode(
      await why(database, [
        "effective_worker_secret",
        "foreman",
        "NPM_PUBLISH_TOKEN",
      ]),
      0,
      4
    ),
    reviewDominatesHandoff: pruneProofNode(
      await why(database, ["stage_dominator", "review", "handoff"]),
      0,
      4
    ),
    reviewerAdvSkill: pruneProofNode(
      await why(database, [
        "effective_worker_skill",
        "reviewer",
        "adversarial-review",
        "workers/reviewer/skills/adversarial-review/SKILL.md",
        ["quote", "worker"],
      ]),
      0,
      4
    ),
    reviewerNoGithubToken: pruneProofNode(
      await why(database, [
        "effective_worker_secret",
        "reviewer",
        "GITHUB_TOKEN",
      ]),
      0,
      4
    ),
    scorerUsesDefault: pruneProofNode(
      await why(database, [
        "effective_scorer_model",
        scorerModels[0]?.slug ?? "intent-alignment",
        scorerModels[0]?.m ?? "gemini-4-carbon-low",
      ]),
      0,
      4
    ),
  };

  const ofsCertsRaw = (await evalLion(
    {
      "acyclic-worker-containment": [
        "proof/prove",
        ["not", ["worker_contains_trans", "?w", "?w"]],
      ],
      "all-scorers-valid": [
        "proof/prove",
        [
          "forall",
          [["?slug", "value/string?"]],
          [
            "implies",
            ["scorer", "?slug", "?_n", "?_t", "?_b", "?_th", "?_sa"],
            [
              "not",
              ["ofs_violation", "invalid-scorer-thresholds", "?slug", "?_d"],
            ],
          ],
        ],
      ],
      "all-scopes-reach-end": [
        "proof/prove",
        [
          "forall",
          [["?sc", "value/string?"]],
          [
            "implies",
            ["blueprint_scope", "?sc", "?_", "?_"],
            ["scope_reaches_end", "?sc"],
          ],
        ],
      ],
      "all-workers-have-model": [
        "proof/prove",
        [
          "forall",
          [["?w", "value/string?"]],
          [
            "implies",
            ["worker", "?w", "?_", "?_", "?_", "?_", "?_"],
            ["exists", ["?m"], ["effective_worker_model", "?w", "?m"]],
          ],
        ],
      ],
      "required-gates-dominate-targets": [
        "proof/prove",
        [
          "forall",
          [
            ["?target", "value/string?"],
            ["?guard", "value/string?"],
          ],
          [
            "implies",
            ["x_lion_gate_required", "?target", "?guard"],
            ["stage_dominator", "?guard", "?target"],
          ],
        ],
      ],
      "unique-foreman": [
        "proof/prove",
        [
          "=",
          [
            "aggregate/count",
            ["find", "?w", ["worker", "?w", "foreman", "?_", "?_", "?_", "?_"]],
          ],
          1,
        ],
      ],
      "zero-ofs-violations": [
        "proof/prove",
        ["not", ["ofs_violation", "?c", "?s", "?d"]],
      ],
    },
    { database }
  )) as Record<string, unknown>;

  const ofsCerts: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ofsCertsRaw)) {
    ofsCerts[k] = pruneProofNode(v, 0, 4);
  }

  const breakScenarios: Record<string, StudioBreakScenario> = {};
  const stageNames = new Set(stages.map((s) => s.stage));
  const workerNames = new Set(workers.map((w) => w.name));
  if (stageNames.has("triage") && stageNames.has("implement")) {
    breakScenarios.bypassSpecGate = await runStudioMutation(
      factoryDir,
      { from: "triage", kind: "add_edge", to: "implement" },
      {
        description:
          "Injects edge triage -> implement, bypassing the spec human gate and defeating graph/dominators.",
        id: "bypassSpecGate",
        label: "Break: Bypass spec Gate",
        mutationKind: "bypass_gate",
      }
    );
  }
  if (workerNames.has("implementer")) {
    breakScenarios.leakProdSecret = await runStudioMutation(
      factoryDir,
      {
        kind: "grant_secret",
        secret: "NPM_PUBLISH_TOKEN",
        worker: "implementer",
      },
      {
        description:
          "Grants restricted secret NPM_PUBLISH_TOKEN to implementer, tripping x-lion-restricted-secret-leak.",
        id: "leakProdSecret",
        label: "Break: Leak NPM_PUBLISH_TOKEN",
        mutationKind: "leak_secret",
      }
    );
  }
  if (stageNames.has("verify") && stageNames.has("handoff")) {
    breakScenarios.infiniteLoop = await runStudioMutation(
      factoryDir,
      { from: "verify", kind: "remove_edge", to: "handoff" },
      {
        description:
          "Removes verify -> handoff, trapping implement/review/verify in a loop and breaking review & verify domination over handoff.",
        id: "infiniteLoop",
        label: "Break: Orphan Handoff Loop",
        mutationKind: "infinite_loop",
      }
    );
  }

  const runtime = await runStudioRuntimeDemo();
  const intent =
    options.intentDbPath !== undefined && existsSync(options.intentDbPath)
      ? await loadIntentSection(options.intentDbPath)
      : null;
  const kernels =
    options.specsDir === undefined ? [] : loadKernelSpecs(options.specsDir);

  return {
    generatedAt: new Date().toISOString(),
    intent,
    kernels,
    ofs: {
      automations,
      benchTasks,
      breakScenarios,
      dominators,
      edges,
      effModels,
      effRunners,
      effSecrets,
      effSkills,
      gates,
      ofsCerts,
      report: {
        calmSummary: {
          confluentCount: report.calm.confluentRelations.length,
          coordinatedCount: report.calm.coordinatedRelations.length,
          pointCount: report.calm.points.length,
        },
        envelopeHash: report.envelope?.payloadHash ?? null,
        loopStages: report.loopStages,
        obligations: report.obligations,
        ok: report.ok,
        violations: report.violations,
      },
      requiredDoms,
      runners,
      scorerModels,
      scorers,
      stages,
      webhooks,
      whySamples,
      workers,
    },
    runtime,
  };
};
