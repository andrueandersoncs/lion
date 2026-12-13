/**
 * Shared UI-node cell helpers and `Guardrails` / `Factory` tab view-model builders
 * for the operational Lion `@lionlang/ui` Factory console.
 */

import type { UiNode } from "@lionlang/ui/types";
import type {
  FactoryConfigSnapshot,
  FactoryGuardrailEntry,
  FactoryRuntimeTelemetry,
} from "./studio-types.ts";
import type { FactoryUiSessionState } from "./studio-ui-vm.ts";

export const makeBadgeNode = (
  key: string,
  label: string,
  tone: "accent" | "error" | "neutral" | "ok" | "warn"
): UiNode => ({
  $ui: "badge",
  children: [label],
  props: { key, tone },
});

export const makeActionButtonNode = (
  key: string,
  label: string,
  action: Record<string, unknown>
): UiNode => ({
  $ui: "button",
  children: [],
  props: { action, key, label, variant: "secondary" },
});

export const truncateWords = (text: string, maxChars: number): string => {
  const clean = text.trim().replaceAll(/\s+/g, " ");
  if (clean.length <= maxChars) {
    return clean;
  }
  const slice = clean.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastSpace > Math.floor(maxChars * 0.55) ? lastSpace : slice.length;
  return `${slice.slice(0, cut).replace(/[.,;:!?-]+$/, "")}…`;
};

const polarityBadge = (id: string, pol: string): UiNode =>
  makeBadgeNode(
    `gp-${id}`,
    pol,
    pol === "must_not" ? "error" : pol === "must" ? "accent" : "neutral"
  );

const enforcementBadge = (g: FactoryGuardrailEntry): UiNode =>
  g.disabled
    ? makeBadgeNode(`ge-${g.id}`, "disabled", "neutral")
    : g.enforcedRule === null
      ? makeBadgeNode(`ge-${g.id}`, "prompt", "neutral")
      : makeBadgeNode(`ge-${g.id}`, "rule", "ok");

export const buildGuardrailsVm = (
  config: FactoryConfigSnapshot,
  ui: FactoryUiSessionState
) => {
  const pool = ui.showDisabledGuardrails
    ? [...config.guardrails, ...config.disabledGuardrails]
    : config.guardrails;
  const q = ui.intentSearch.trim().toLowerCase();
  const filtered = pool.filter((g) => {
    if (ui.intentPol !== "all" && g.polarity !== ui.intentPol) {
      return false;
    }
    if (
      q.length > 0 &&
      !`${g.topic} ${g.scope} ${g.statement} ${g.evidence.map((e) => e.quote).join(" ")}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });
  const sel =
    filtered.find((g) => g.id === ui.selectedIntentId) ?? filtered[0] ?? null;

  return {
    addToggleLabel: ui.showAddGuardrailForm ? "Close Form" : "+ Add Guardrail",
    confirmingDisable: sel !== null && ui.confirmDisableIntentId === sel.id,
    detailDisabled: sel?.disabled === true,
    detailMeta:
      sel === null
        ? "—"
        : `${sel.polarity} · scope: ${sel.scope} · topic: ${sel.topic}`,
    detailQuote:
      sel === null
        ? ""
        : sel.evidence
            .map((e) => `[${e.src} · ${e.loc}]\n"${e.quote}"`)
            .join("\n\n") || "(added from Factory Console)",
    detailRuleBody:
      sel?.disabled === true
        ? `Disabled: ${sel.disabledReason ?? "Disabled by operator"}. Click Re-enable to restore this guardrail into worker prompts.`
        : (sel?.enforcedMechanism ??
          "Active directive automatically injected into every factory worker prompt."),
    detailRuleTitle:
      sel?.disabled === true
        ? "Disabled Guardrail"
        : sel?.enforcedRule === null || sel?.enforcedRule === undefined
          ? "Prompt Guardrail"
          : `Enforced by Lion Rule: ${sel.enforcedRule}`,
    detailRuleTone:
      sel?.disabled === true ? "warn" : sel?.enforcedRule ? "ok" : "info",
    detailTitle: sel?.statement ?? "No guardrail selected",
    disabledToggleLabel: ui.showDisabledGuardrails
      ? `Hide Disabled (${config.disabledGuardrails.length})`
      : `Show Disabled (${config.disabledGuardrails.length})`,
    draftPolarity: ui.draftGuardrailPolarity,
    draftScope: ui.draftGuardrailScope,
    draftStatement: ui.draftGuardrailStatement,
    hasSelected: sel !== null,
    polButtons: (["all", "must", "must_not", "prefer"] as const).map((p) => ({
      active: ui.intentPol === p,
      id: p,
      label: p === "all" ? "All" : p,
    })),
    rows: filtered.map((g) => ({
      enforced: enforcementBadge(g),
      id: g.id,
      pol: polarityBadge(g.id, g.polarity),
      scope: g.scope,
      stmt: truncateWords(g.statement, 88),
    })),
    search: ui.intentSearch,
    selectedId: sel?.id ?? "",
    showAddForm: ui.showAddGuardrailForm,
    tableTitle: `Guardrails (${filtered.length} shown · ${config.guardrails.length} active)`,
  };
};

const formatTransitionLabel = (
  transitions: readonly { readonly to: string; readonly when: string }[]
): string => {
  if (transitions.length === 0) {
    return "end";
  }
  return transitions
    .map((t) => {
      const hint =
        t.when.length === 0
          ? ""
          : /revise|reject|fail|change/i.test(t.when)
            ? " (on revise/fail)"
            : /out-of-scope|informational/i.test(t.when)
              ? " (out of scope)"
              : "";
      return `${t.to}${hint}`;
    })
    .join(" · ");
};

export const buildFactoryVm = (
  config: FactoryConfigSnapshot,
  telemetry: FactoryRuntimeTelemetry
) => {
  const ofsOk = config.ofsReport.ok;
  const intentOk = config.intentReport?.ok ?? true;
  const hm = telemetry.healthMetrics;
  const breakerOpen = hm?.circuitBreakerOpen === true;
  const allOk = ofsOk && intentOk && !breakerOpen;
  const autonomySummary =
    hm === undefined
      ? ""
      : ` · Verified and unreverted ${hm.outcomes.verifiedUnreverted} / ${hm.outcomes.terminalTasks} terminal · Recovered ${hm.outcomes.recoveredTasks}/${hm.outcomes.tasksWithFailures} · Human interventions ${hm.outcomes.humanInterventions} · Tokens/change ${hm.outcomes.tokensPerVerifiedChange ?? "unknown"} · Stage ms/change ${hm.outcomes.millisecondsPerVerifiedChange ?? "unknown"} · Prompt bytes/change ${hm.outcomes.promptBytesPerVerifiedChange ?? "unknown"} · Retries ${hm.outcomes.retries} · Verification failures ${hm.outcomes.verificationRejections} · Autonomy ${(hm.autonomyRate * 100).toFixed(0)}% (${hm.autoLandedCount}/${hm.totalCompleted}) · Scorers ${(hm.scorerPassRate * 100).toFixed(0)}% (${hm.totalScores}) · Esc Precision ${(hm.escalationPrecision * 100).toFixed(0)}% · Wasted Tokens ${(hm.wastedTokenRatio * 100).toFixed(0)}% · Harness Faults ${(hm.harnessFaultRate * 100).toFixed(0)}% · Shadow Budget Hits ${hm.wouldHaveStoppedByBudget} · p95 ${hm.p95ChangedFiles} files / ${Math.round(hm.p95StageDurationMs / 1000)}s · Workers ${hm.runningWorkers}/${hm.maxConcurrentWorkers} · Breaker ${breakerOpen ? "OPEN" : "closed"}`;
  const violationsText =
    config.ofsReport.violations.length > 0
      ? config.ofsReport.violations
          .map((v) => `${v.code} (${v.subject}): ${v.detail}`)
          .join(" · ")
      : `${config.stages.length} stages · ${config.workers.length} workers · ${config.guardrails.length} active guardrails${autonomySummary}`;

  return {
    automationRows: config.automations.map((a) => {
      const last = telemetry.automationRuns[a.name];
      return {
        action: makeActionButtonNode(`btn-run-auto-${a.name}`, "Run", {
          name: a.name,
          type: "trigger-automation",
        }),
        lastRun:
          last === undefined
            ? "never"
            : `${last.lastTaskId} (${last.lastAt.slice(11, 19)} UTC)`,
        name: a.displayName,
        trigger: makeBadgeNode(
          `au-trig-${a.name}`,
          a.triggerSummary,
          "neutral"
        ),
      };
    }),
    configSubtitle: `${config.factoryDisplayPath} · Loaded ${config.loadedAt.slice(11, 19)} UTC`,
    configTitle: `Factory Configuration (${config.factoryName})`,
    healthBody: violationsText,
    healthTitle: breakerOpen
      ? `Autonomy Circuit Breaker OPEN (failures=${hm?.consecutiveFailures ?? 0}, reverts=${hm?.consecutiveReverts ?? 0})`
      : allOk
        ? `Config Valid (${config.ofsReport.obligations.filter((o) => o.applicable && o.valid).length} proved · ${config.ofsReport.obligations.filter((o) => !o.applicable).length} not applicable)`
        : `Config Invalid (${config.ofsReport.violations.length} violation(s))`,
    healthTone: allOk ? "ok" : "error",
    stageRows: config.stages.map((s) => ({
      gate: s.requiresGate
        ? makeBadgeNode(`sg-${s.stage}`, s.gateName, "warn")
        : "—",
      next: formatTransitionLabel(s.transitions),
      stage: s.stage,
      worker: s.worker,
    })),
    webhookRows: config.webhooks.map((w) => {
      const configured = telemetry.secretPresence[w.secretName] === true;
      const stats = telemetry.webhookDeliveries[w.name];
      return {
        auth: w.signatureScheme || w.authMode,
        deliveries:
          stats === undefined
            ? "0 received"
            : `${stats.count} (last ${stats.lastAt.slice(11, 19)} UTC)`,
        endpoint: `POST /api/webhooks/${w.name}`,
        name: w.name,
        secret: makeBadgeNode(
          `ws-${w.name}`,
          configured ? `${w.secretName} ready` : `${w.secretName} missing`,
          configured ? "ok" : "warn"
        ),
      };
    }),
    workerRows: config.workers.map((w) => {
      const missing = w.secrets.filter(
        (s) => telemetry.secretPresence[s] !== true
      );
      const secNode =
        w.secrets.length === 0
          ? makeBadgeNode(`wsec-${w.name}`, "isolated (none)", "ok")
          : missing.length === 0
            ? makeBadgeNode(`wsec-${w.name}`, `${w.secrets.join(", ")} ✓`, "ok")
            : makeBadgeNode(
                `wsec-${w.name}`,
                `${w.secrets.join(", ")} (missing env)`,
                "warn"
              );
      return {
        provider: w.provider ?? "—",
        model: [w.model, w.reasoningLevel].filter(Boolean).join(" · "),
        name: w.name,
        role: w.role,
        secrets: secNode,
      };
    }),
  };
};
