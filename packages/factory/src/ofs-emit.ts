/**
 * Open Factory Spec v0.1 fact-tuple emitters for factory.yaml, blueprints,
 * workers, automations, scorers, and benchmark suites.
 */

import {
  isValidSamplingRate,
  isValidScorerThresholds,
  isValidStageName,
  resolveClearableOverride,
} from "./ofs-spec-kernel.ts";
import { requireCondition } from "./plan-world.ts";

export const isRecord = (val: unknown): val is Record<string, unknown> =>
  typeof val === "object" && val !== null && !Array.isArray(val);

export const asStr = (val: unknown): string =>
  typeof val === "string" ? val : "";

export const strList = (val: unknown): readonly string[] =>
  Array.isArray(val)
    ? val.filter((x): x is string => typeof x === "string")
    : [];

const emitFieldFact = (
  facts: unknown[],
  relName: "automation_field" | "scorer_field" | "worker_field",
  owner: string,
  obj: Record<string, unknown>,
  key: string,
  fieldLabel = key
): void => {
  if (!Object.hasOwn(obj, key)) {
    return;
  }
  const val = obj[key];
  if (val === null) {
    facts.push([relName, owner, fieldLabel, true, ""]);
  } else if (typeof val === "string") {
    facts.push([relName, owner, fieldLabel, false, val]);
  }
};

export const emitBlueprintFacts = (
  facts: unknown[],
  scopeId: string,
  scopeObj: Record<string, unknown>,
  parentWorker?: string
): void => {
  const scopeWorker = asStr(scopeObj.worker);
  const startObj = isRecord(scopeObj.start) ? scopeObj.start : {};
  facts.push(["blueprint_scope", scopeId, scopeWorker, asStr(startObj.to)]);
  if (parentWorker !== undefined && scopeWorker.length > 0) {
    facts.push(["blueprint_containment", parentWorker, scopeWorker, scopeId]);
  }
  const stages = isRecord(scopeObj.stages) ? scopeObj.stages : {};
  for (const [stageName, rawStage] of Object.entries(stages)) {
    if (!isRecord(rawStage)) {
      continue;
    }
    const stageWorker = asStr(rawStage.worker) || scopeWorker;
    const isNested = isRecord(rawStage.stages);
    const promptObj = isRecord(rawStage.prompt) ? rawStage.prompt : undefined;
    facts.push([
      "blueprint_stage",
      scopeId,
      stageName,
      stageWorker,
      isNested ? "nested" : "leaf",
      isValidStageName(stageName),
      promptObj === undefined ? "" : asStr(promptObj.file),
    ]);
    if (isRecord(rawStage.gates)) {
      for (const [gateName, rawGate] of Object.entries(rawStage.gates)) {
        facts.push([
          "blueprint_gate",
          stageName,
          gateName,
          isRecord(rawGate) ? asStr(rawGate.when) : "",
        ]);
      }
    }
    if (typeof rawStage.to === "string") {
      facts.push(["blueprint_edge", scopeId, stageName, rawStage.to, ""]);
    } else if (Array.isArray(rawStage.to)) {
      for (const edge of rawStage.to) {
        if (isRecord(edge)) {
          facts.push([
            "blueprint_edge",
            scopeId,
            stageName,
            asStr(edge.stage),
            asStr(edge.when),
          ]);
        }
      }
    }
    if (isNested) {
      emitBlueprintFacts(
        facts,
        `${scopeId}/${stageName}`,
        rawStage,
        scopeWorker
      );
    }
  }
};

/** A plain OFS model selects the default harness. Never guess the provider from a model name. */
export const readAcpSelection = (
  doc: Record<string, unknown>,
  parent?: {
    readonly type: string;
    readonly model: string;
    readonly reasoningLevel: string;
  }
) => {
  const h = doc.harness;
  if (h === undefined) {
    requireCondition(
      asStr(doc.model).trim(),
      "Expected a nonempty worker model or harness"
    );
    return {
      type: "antigravity" as const,
      model: asStr(doc.model).trim(),
      reasoningLevel: "",
    };
  }
  requireCondition(
    isRecord(h) && doc.model == null,
    "model and harness are mutually exclusive"
  );
  requireCondition(
    Object.keys(h).every((k) =>
      ["type", "model", "reasoningLevel"].includes(k)
    ),
    "Unsupported ACP harness field"
  );
  const inherited = parent?.type === "codex" ? parent : undefined;
  requireCondition(
    (h.type ?? inherited?.type) === "codex",
    "Expected harness.type codex"
  );
  const model = asStr(h.model ?? inherited?.model).trim();
  requireCondition(model, "Missing harness.model");
  const level = asStr(h.reasoningLevel).trim();
  requireCondition(
    h.reasoningLevel == null || level,
    "Invalid harness.reasoningLevel"
  );
  return {
    type: "codex" as const,
    model,
    reasoningLevel: resolveClearableOverride(
      Object.hasOwn(h, "reasoningLevel"),
      h.reasoningLevel === null,
      level,
      inherited?.reasoningLevel ?? ""
    ),
  };
};

export const emitFactoryRootFacts = (
  facts: unknown[],
  doc: Record<string, unknown>
) => {
  const hasBlueprint = isRecord(doc.blueprint);
  facts.push([
    "factory_meta",
    asStr(doc.schemaVersion),
    asStr(doc.name) || "unnamed-factory",
    hasBlueprint,
  ]);
  const forges = strList(doc.codeForges);
  for (const forge of forges) {
    facts.push(["code_forge", forge]);
  }
  const defaultForge = forges.length === 1 ? (forges[0] as string) : "";
  if (Array.isArray(doc.repositories)) {
    for (const r of doc.repositories) {
      if (isRecord(r)) {
        facts.push([
          "factory_repo",
          asStr(r.owner),
          asStr(r.name),
          asStr(r.codeForge) || defaultForge,
          r.deferred === true,
        ]);
      }
    }
  }
  for (const sec of strList(doc.secrets)) {
    facts.push(["factory_secret", sec]);
  }
  const wd = doc.workerDefaults;
  requireCondition(isRecord(wd), "Missing workerDefaults");
  const defaults = readAcpSelection(wd);
  if (defaults.type === "codex") {
    facts.push(
      ["worker_default", "harness_type", defaults.type],
      ["worker_default", "harness_model", defaults.model],
      ["worker_default", "harness_reasoning", defaults.reasoningLevel]
    );
  } else {
    facts.push(["worker_default", "model", defaults.model]);
  }
  if (typeof wd.runner === "string") {
    facts.push(["worker_default", "runner", wd.runner]);
  }
  for (const sec of strList(wd.secrets)) {
    facts.push(["worker_default_secret", sec]);
  }
  if (isRecord(doc.scorerDefaults)) {
    const sd = doc.scorerDefaults;
    if (typeof sd.model === "string") {
      facts.push(["scorer_default", "model", sd.model]);
    }
    if (typeof sd.runner === "string") {
      facts.push(["scorer_default", "runner", sd.runner]);
    }
  }
  if (hasBlueprint) {
    const bp = doc.blueprint as Record<string, unknown>;
    facts.push(["blueprint_root", asStr(bp.worker)]);
    emitBlueprintFacts(facts, "root", bp);
  }
  const xLion = doc["x-lion"];
  if (isRecord(xLion)) {
    if (Array.isArray(xLion.requiredGateDominators)) {
      for (const item of xLion.requiredGateDominators) {
        if (isRecord(item)) {
          facts.push([
            "x_lion_gate_required",
            asStr(item.targetStage),
            asStr(item.guardStage),
          ]);
        }
      }
    }
    if (isRecord(xLion.restrictedSecrets)) {
      for (const [sec, roles] of Object.entries(xLion.restrictedSecrets)) {
        for (const role of strList(roles)) {
          facts.push(["x_lion_restricted_secret", sec, role]);
        }
      }
    }
  }
  return defaults;
};

export const emitWorkerFacts = (
  facts: unknown[],
  workerName: string,
  fm: Record<string, unknown>,
  defaults: ReturnType<typeof readAcpSelection> | undefined
): void => {
  const role = typeof fm.workerRole === "string" ? fm.workerRole : "custom";
  const hasModel = typeof fm.model === "string";
  const hasHarness = isRecord(fm.harness);
  const selection =
    (hasModel && hasHarness) || (fm.harness === undefined && fm.model == null)
      ? undefined
      : readAcpSelection(fm, defaults);
  facts.push([
    "worker",
    workerName,
    role,
    hasModel,
    hasHarness,
    Object.hasOwn(fm, "secrets"),
    Object.hasOwn(fm, "spawnableBy"),
  ]);
  emitFieldFact(facts, "worker_field", workerName, fm, "runner");
  if (selection?.type === "codex") {
    facts.push(
      ["worker_field", workerName, "harness_type", false, selection.type],
      ["worker_field", workerName, "harness_model", false, selection.model],
      [
        "worker_field",
        workerName,
        "effective_reasoning",
        false,
        selection.reasoningLevel,
      ]
    );
  } else {
    emitFieldFact(facts, "worker_field", workerName, selection ?? fm, "model");
  }
  for (const sec of strList(fm.secrets)) {
    facts.push(["worker_secret", workerName, sec]);
  }
  if (Array.isArray(fm.requiredRepos)) {
    for (const r of fm.requiredRepos) {
      if (isRecord(r)) {
        facts.push([
          "worker_required_repo",
          workerName,
          asStr(r.owner),
          asStr(r.name),
          asStr(r.codeForge),
        ]);
      }
    }
  }
  for (const sp of strList(fm.spawnableBy)) {
    facts.push(["worker_spawnable_by", workerName, sp]);
  }
};

export const emitAutomationFacts = (
  facts: unknown[],
  autoName: string,
  fm: Record<string, unknown>
): void => {
  const hasWorker = typeof fm.worker === "string";
  const hasStage = typeof fm.stage === "string";
  const targetKind =
    hasWorker && hasStage ? "both" : hasStage ? "stage" : "worker";
  const targetName = hasStage
    ? asStr(fm.stage)
    : hasWorker
      ? asStr(fm.worker)
      : "foreman";
  const overrideKeys = [
    "model",
    "harness",
    "runner",
    "secrets",
    "mcpServers",
    "requiredRepos",
  ];
  const hasOverrides = overrideKeys.some((k) => Object.hasOwn(fm, k));
  const triggers = Array.isArray(fm.triggers) ? fm.triggers : [];
  let unnamedSchedules = 0;
  for (let i = 0; i < triggers.length; i += 1) {
    const t = triggers[i];
    if (!isRecord(t)) {
      continue;
    }
    const hasSchedule = isRecord(t.schedule);
    const hasCron =
      hasSchedule &&
      typeof (t.schedule as Record<string, unknown>).cron === "string";
    if (
      hasSchedule &&
      typeof (t.schedule as Record<string, unknown>).name !== "string"
    ) {
      unnamedSchedules += 1;
    }
    facts.push([
      "automation_trigger",
      autoName,
      i,
      asStr(t.provider),
      asStr(t.event),
      hasSchedule,
      hasCron,
    ]);
  }
  facts.push([
    "automation",
    autoName,
    targetKind,
    targetName,
    hasOverrides,
    triggers.length,
    unnamedSchedules,
  ]);
  emitFieldFact(facts, "automation_field", autoName, fm, "model");
  emitFieldFact(facts, "automation_field", autoName, fm, "runner");
  for (const sec of strList(fm.secrets)) {
    facts.push(["automation_secret", autoName, sec]);
  }
  if (Array.isArray(fm.requiredRepos)) {
    for (const r of fm.requiredRepos) {
      if (isRecord(r)) {
        facts.push([
          "automation_required_repo",
          autoName,
          asStr(r.owner),
          asStr(r.name),
          asStr(r.codeForge),
        ]);
      }
    }
  }
};

export const emitScorerFacts = (
  facts: unknown[],
  slug: string,
  fm: Record<string, unknown>,
  body: string
): void => {
  const hasWorkers = Array.isArray(fm.workers) && fm.workers.length > 0;
  const hasStages = Array.isArray(fm.stages) && fm.stages.length > 0;
  const hasTaskScope = fm.scopeMode === "task";
  const targetModes = [hasWorkers, hasStages, hasTaskScope].filter(
    Boolean
  ).length;
  const targetKind =
    targetModes === 1
      ? hasWorkers
        ? "workers"
        : hasStages
          ? "stages"
          : "task"
      : "invalid";
  const labels = Array.isArray(fm.labels) ? fm.labels.filter(isRecord) : [];
  const uniqueValues = new Set(
    labels.map((l) => asStr(l.value)).filter((v) => v.length > 0)
  );
  const scores = labels
    .map((l) => l.score)
    .filter((s): s is number => typeof s === "number");
  const passingScore =
    typeof fm.passingScore === "number" ? fm.passingScore : -1;
  const thresholdsValid =
    uniqueValues.size === labels.length &&
    scores.length === labels.length &&
    scores.length >= 2 &&
    isValidScorerThresholds(
      passingScore,
      Math.min(...scores),
      Math.max(...scores),
      labels.length
    );
  const samplingRate =
    typeof fm.samplingRate === "number" ? fm.samplingRate : 100;
  facts.push([
    "scorer",
    slug,
    asStr(fm.name) || slug,
    targetKind,
    body.trim().length > 0,
    thresholdsValid,
    isValidSamplingRate(samplingRate),
  ]);
  emitFieldFact(facts, "scorer_field", slug, fm, "model");
  emitFieldFact(facts, "scorer_field", slug, fm, "runner");
  for (const w of strList(fm.workers)) {
    facts.push(["scorer_target", slug, "workers", w]);
  }
  for (const st of strList(fm.stages)) {
    facts.push(["scorer_target", slug, "stages", st]);
  }
};

export const emitBenchmarkSuiteFacts = (
  facts: unknown[],
  suiteSlug: string,
  doc: Record<string, unknown>
): void => {
  const hasWorker = typeof doc.worker === "string";
  const hasStage = typeof doc.stage === "string";
  const hasTask = doc.scopeMode === "task";
  const targetCount = [hasWorker, hasStage, hasTask].filter(Boolean).length;
  const targetKind =
    targetCount === 1
      ? hasWorker
        ? "worker"
        : hasStage
          ? "stage"
          : "task"
      : "invalid";
  const targetName = hasWorker
    ? asStr(doc.worker)
    : hasStage
      ? asStr(doc.stage)
      : "task";
  facts.push([
    "benchmark_suite",
    suiteSlug,
    asStr(doc.name) || suiteSlug,
    targetKind,
    targetName,
  ]);
  const taskCounts = new Map<string, number>();
  for (const t of strList(doc.tasks)) {
    taskCounts.set(t, (taskCounts.get(t) ?? 0) + 1);
  }
  for (const [taskSlug, count] of taskCounts.entries()) {
    facts.push(["benchmark_suite_task_ref", suiteSlug, taskSlug, count]);
  }
  const cfgCounts = new Map<string, number>();
  if (Array.isArray(doc.configurations)) {
    for (const cfg of doc.configurations) {
      if (!isRecord(cfg)) {
        continue;
      }
      const cfgName = asStr(cfg.name);
      cfgCounts.set(cfgName, (cfgCounts.get(cfgName) ?? 0) + 1);
      if (Array.isArray(cfg.workers)) {
        for (const w of cfg.workers) {
          if (isRecord(w)) {
            readAcpSelection(w);
            facts.push([
              "benchmark_config_worker",
              suiteSlug,
              cfgName,
              asStr(w.worker),
            ]);
          }
        }
      }
    }
  }
  for (const [cfgName, count] of cfgCounts.entries()) {
    facts.push(["benchmark_config", suiteSlug, cfgName, count]);
  }
};
