/**
 * Fast, live-reloadable operational config snapshot loader for Lion Software Factory.
 * Reads `factory/` via Lion Datalog + `verifyFactoryTree` and `factory/intent/intent-db.json`
 * via `openIntentDatabase` (including active and disabled guardrails for operator review).
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { query } from "@lionlang/core";
import { openIntentDatabase } from "./intent-db.ts";
import { verifyFactoryTreeWithDatabase } from "./ofs-verifier.ts";
import type {
  FactoryAutomationSummary,
  FactoryConfigSnapshot,
  FactoryGuardrailEntry,
  FactoryStageSummary,
  FactoryWebhookSummary,
  FactoryWorkerSummary,
} from "./studio-types.ts";
import {
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";

export type {
  FactoryAutomationSummary,
  FactoryConfigSnapshot,
  FactoryGuardrailEntry,
  FactoryRuntimeTelemetry,
  FactoryStageSummary,
  FactoryWebhookSummary,
  FactoryWorkerSummary,
} from "./studio-types.ts";

const readWorkerDescription = (factoryDir: string, name: string): string => {
  const file = join(factoryDir, "workers", name, "worker.md");
  if (!existsSync(file)) {
    return "";
  }
  const doc = parseFrontmatterMarkdown(readFileSync(file, "utf8"));
  return typeof doc.frontmatter.description === "string"
    ? doc.frontmatter.description
    : "";
};

const readAutomationDetails = (
  factoryDir: string,
  name: string
): {
  readonly displayName: string;
  readonly prompt: string;
  readonly triggerSummary: string;
} => {
  const file = join(factoryDir, "automations", name, "automation.md");
  if (!existsSync(file)) {
    return { displayName: name, prompt: "", triggerSummary: "manual" };
  }
  const doc = parseFrontmatterMarkdown(readFileSync(file, "utf8"));
  const displayName =
    typeof doc.frontmatter.displayName === "string" &&
    doc.frontmatter.displayName.trim().length > 0
      ? doc.frontmatter.displayName.trim()
      : name;
  const triggers = Array.isArray(doc.frontmatter.triggers)
    ? (doc.frontmatter.triggers as readonly Record<string, unknown>[])
    : [];
  const triggerParts = triggers.map((t) => {
    const prov = String(t.provider ?? "trigger");
    const ev = String(t.event ?? "");
    const sched = t.schedule as Record<string, unknown> | undefined;
    const cron =
      sched !== undefined && typeof sched.cron === "string"
        ? ` (${sched.cron})`
        : "";
    return `${prov}:${ev}${cron}`;
  });
  return {
    displayName,
    prompt: doc.body.trim(),
    triggerSummary: triggerParts.join(", ") || "manual",
  };
};

const readWebhookDetails = (
  factoryDir: string,
  name: string
): {
  readonly deliveryIdHeader: string;
  readonly enabled: boolean;
  readonly signatureScheme: string;
} => {
  const file = join(factoryDir, "webhooks", `${name}.yaml`);
  if (!existsSync(file)) {
    return { deliveryIdHeader: "", enabled: true, signatureScheme: "" };
  }
  const doc = parseYamlMapping(readFileSync(file, "utf8"));
  return {
    deliveryIdHeader:
      typeof doc.deliveryIdHeader === "string" ? doc.deliveryIdHeader : "",
    enabled: doc.enabled !== false,
    signatureScheme:
      typeof doc.signatureScheme === "string" ? doc.signatureScheme : "",
  };
};

const loadGuardrails = async (
  intentDbPath: string
): Promise<{
  readonly disabledGuardrails: readonly FactoryGuardrailEntry[];
  readonly guardrails: readonly FactoryGuardrailEntry[];
  readonly intentReport: NonNullable<FactoryConfigSnapshot["intentReport"]>;
}> => {
  const handle = await openIntentDatabase(intentDbPath);
  const intentReport = await handle.verify();
  const [allRecords, superseded, evidence, rules] = await Promise.all([
    query(handle.database, [
      "intent_record",
      "?id",
      "?_",
      "?topic",
      "?scope",
      "?pol",
      "?stmt",
      "?_",
      "?conf",
      "?_",
      false,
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
      "intent_supersedes",
      "?_",
      "?old",
      "?reason",
    ]) as Promise<readonly { old: string; reason: string }[]>,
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
  ]);

  const evById = new Map<
    string,
    { readonly loc: string; readonly quote: string; readonly src: string }[]
  >();
  for (const e of evidence) {
    const arr = evById.get(e.id) ?? [];
    arr.push({ loc: e.loc, quote: e.quote, src: e.src });
    evById.set(e.id, arr);
  }
  const ruleByIntent = new Map(rules.map((r) => [r.intent, r]));
  const supersededReason = new Map(superseded.map((s) => [s.old, s.reason]));

  const guardrails: FactoryGuardrailEntry[] = [];
  const disabledGuardrails: FactoryGuardrailEntry[] = [];

  for (const i of allRecords) {
    const rule = ruleByIntent.get(i.id);
    const reason = supersededReason.get(i.id) ?? null;
    const entry: FactoryGuardrailEntry = {
      confidenceBps: i.conf,
      disabled: reason !== null,
      disabledReason: reason,
      enforcedMechanism: rule?.mechanism ?? null,
      enforcedRule: rule?.rule ?? null,
      evidence: evById.get(i.id) ?? [],
      id: i.id,
      polarity: i.pol,
      scope: i.scope,
      statement: i.stmt,
      topic: i.topic,
    };
    if (reason === null) {
      guardrails.push(entry);
    } else {
      disabledGuardrails.push(entry);
    }
  }

  const byOrder = (a: FactoryGuardrailEntry, b: FactoryGuardrailEntry) =>
    a.polarity.localeCompare(b.polarity) || a.topic.localeCompare(b.topic);
  guardrails.sort(byOrder);
  disabledGuardrails.sort(byOrder);

  return { disabledGuardrails, guardrails, intentReport };
};

/** Refreshes only the Intent DB guardrails portion of a cached config snapshot (~45ms instead of full OFS reload). */
export const refreshGuardrailsSnapshot = async (
  prev: FactoryConfigSnapshot,
  intentDbPath: string
): Promise<FactoryConfigSnapshot> => {
  const loaded = await loadGuardrails(intentDbPath);
  return {
    ...prev,
    disabledGuardrails: loaded.disabledGuardrails,
    guardrails: loaded.guardrails,
    intentReport: loaded.intentReport,
    loadedAt: new Date().toISOString(),
  };
};

/** Loads a fresh, verified operational snapshot of `factory/` and `factory/intent/intent-db.json`. */
export const loadFactoryConfigSnapshot = async (options: {
  readonly factoryDir: string;
  readonly intentDbPath?: string;
}): Promise<FactoryConfigSnapshot> => {
  const factoryDir = resolve(options.factoryDir);
  const { database, report: ofsReport } =
    await verifyFactoryTreeWithDatabase(factoryDir);

  const [
    metaRows,
    rawStages,
    rawEdges,
    rawGates,
    rawWorkers,
    effModels,
    effRunners,
    effSecrets,
    effSkills,
    rawAutomations,
    rawWebhooks,
  ] = await Promise.all([
    query(database, ["factory_meta", "?_", "?name", "?_"]) as Promise<
      readonly { name: string }[]
    >,
    query(database, [
      "blueprint_stage",
      "root",
      "?stage",
      "?worker",
      "?kind",
      "?_",
      "?promptFile",
    ]) as Promise<
      readonly {
        kind: string;
        promptFile: string;
        stage: string;
        worker: string;
      }[]
    >,
    query(database, [
      "blueprint_edge",
      "root",
      "?from",
      "?to",
      "?cond",
    ]) as Promise<readonly { cond: string; from: string; to: string }[]>,
    query(database, ["blueprint_gate", "?stage", "?name", "?_"]) as Promise<
      readonly { name: string; stage: string }[]
    >,
    query(database, [
      "worker",
      "?name",
      "?role",
      "?_",
      "?_",
      "?_",
      "?_",
    ]) as Promise<readonly { name: string; role: string }[]>,
    query(database, ["effective_worker_model", "?w", "?m"]) as Promise<
      readonly { m: string; w: string }[]
    >,
    query(database, ["effective_worker_runner", "?w", "?r"]) as Promise<
      readonly { r: string; w: string }[]
    >,
    query(database, ["effective_worker_secret", "?w", "?s"]) as Promise<
      readonly { s: string; w: string }[]
    >,
    query(database, [
      "effective_worker_skill",
      "?w",
      "?skill",
      "?_",
      "?origin",
    ]) as Promise<readonly { origin: string; skill: string; w: string }[]>,
    query(database, [
      "automation",
      "?name",
      "?targetKind",
      "?targetName",
      "?_",
      "?_",
      "?_",
    ]) as Promise<
      readonly { name: string; targetKind: string; targetName: string }[]
    >,
    query(database, [
      "webhook",
      "?name",
      "?auth",
      "?_",
      "?secret",
      "?_",
    ]) as Promise<readonly { auth: string; name: string; secret: string }[]>,
  ]);

  const gateByStage = new Map(rawGates.map((g) => [g.stage, g.name]));
  const edgesByFrom = new Map<
    string,
    { readonly to: string; readonly when: string }[]
  >();
  for (const e of rawEdges) {
    const list = edgesByFrom.get(e.from) ?? [];
    if (!list.some((x) => x.to === e.to)) {
      list.push({ to: e.to, when: e.cond });
    }
    edgesByFrom.set(e.from, list);
  }

  const stageOrder = [
    "triage",
    "spec",
    "implement",
    "review",
    "verify",
    "handoff",
  ];
  const stages: FactoryStageSummary[] = rawStages
    .map((s) => {
      const transitions = edgesByFrom.get(s.stage) ?? [];
      return {
        gateName: gateByStage.get(s.stage) ?? "",
        nextStages: transitions.map((t) => t.to),
        promptFile: s.promptFile,
        requiresGate: gateByStage.has(s.stage),
        stage: s.stage,
        transitions,
        worker: s.worker,
      };
    })
    .sort((a, b) => {
      const ia = stageOrder.indexOf(a.stage);
      const ib = stageOrder.indexOf(b.stage);
      if (ia !== -1 && ib !== -1) {
        return ia - ib;
      }
      return a.stage.localeCompare(b.stage);
    });

  const modelByWorker = new Map(effModels.map((x) => [x.w, x.m]));
  const runnerByWorker = new Map(effRunners.map((x) => [x.w, x.r]));
  const secretsByWorker = new Map<string, string[]>();
  for (const s of effSecrets) {
    secretsByWorker.set(s.w, [...(secretsByWorker.get(s.w) ?? []), s.s]);
  }
  const skillsByWorker = new Map<string, string[]>();
  for (const sk of effSkills) {
    skillsByWorker.set(sk.w, [
      ...(skillsByWorker.get(sk.w) ?? []),
      `${sk.skill} (${sk.origin})`,
    ]);
  }

  const workers: FactoryWorkerSummary[] = rawWorkers
    .map((w) => ({
      description: readWorkerDescription(factoryDir, w.name),
      isForeman: w.role === "foreman",
      model: modelByWorker.get(w.name) ?? "—",
      name: w.name,
      role: w.role,
      runner: runnerByWorker.get(w.name) ?? "—",
      secrets: secretsByWorker.get(w.name) ?? [],
      skills: skillsByWorker.get(w.name) ?? [],
    }))
    .sort(
      (a, b) =>
        Number(b.isForeman) - Number(a.isForeman) ||
        a.name.localeCompare(b.name)
    );

  const automations: FactoryAutomationSummary[] = rawAutomations.map((a) => {
    const details = readAutomationDetails(factoryDir, a.name);
    return {
      displayName: details.displayName,
      name: a.name,
      prompt: details.prompt,
      targetKind: a.targetKind,
      targetName: a.targetName,
      triggerSummary: details.triggerSummary,
    };
  });

  const webhooks: FactoryWebhookSummary[] = rawWebhooks.map((w) => {
    const details = readWebhookDetails(factoryDir, w.name);
    return {
      authMode: w.auth,
      deliveryIdHeader: details.deliveryIdHeader,
      enabled: details.enabled,
      name: w.name,
      secretName: w.secret,
      signatureScheme: details.signatureScheme,
    };
  });

  const intentSection =
    options.intentDbPath !== undefined && existsSync(options.intentDbPath)
      ? await loadGuardrails(resolve(options.intentDbPath))
      : {
          disabledGuardrails: [] as readonly FactoryGuardrailEntry[],
          guardrails: [] as readonly FactoryGuardrailEntry[],
          intentReport: null,
        };

  return {
    automations,
    disabledGuardrails: intentSection.disabledGuardrails,
    factoryDir,
    factoryDisplayPath: `${basename(factoryDir)}/`,
    factoryName: metaRows[0]?.name ?? "lion-software-factory",
    guardrails: intentSection.guardrails,
    intentReport: intentSection.intentReport,
    loadedAt: new Date().toISOString(),
    ofsReport,
    stages,
    webhooks,
    workers,
  };
};
