/**
 * Format detection, ATIF-v1.6 / OTel / JSONL / journal trace normalization, completeness screening, and spill hydration extracted from trace-memory.
 */

import { createHash } from "node:crypto";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import {
  collectRedactionSecrets,
  redactDiagnosticText,
} from "./diagnostics.ts";
import {
  type AtifTrajectoryExport,
  exportAtifTrajectory,
} from "./governance.ts";
import { estimateTokenCountFromLength } from "./runtime-kernel.ts";

export interface NormalizedTraceStep {
  readonly content: string;
  readonly contentHash: string;
  readonly role: string;
  readonly spillRef: string | null;
  readonly status: string;
  readonly stepIdx: number;
  readonly tokens: number;
  readonly tool: string;
  readonly trustTier: MemoryTrustTier;
}

export interface NormalizedTraceSpill {
  readonly content: string;
  readonly contentHash: string;
  readonly runId: string;
  readonly spillId: string;
  readonly stepIdx: number;
  readonly totalChars: number;
}

export interface TraceCompletenessFinding {
  readonly detail: string;
  readonly findingId: string;
  readonly kind: string;
  readonly runId: string;
  readonly severity: "error" | "info" | "warning";
}

export interface TraceScreeningResult {
  readonly contaminatedPass: boolean;
  readonly earliestFailureStep: number | null;
  readonly outcome:
    | "clean_failure"
    | "clean_pass"
    | "contaminated_pass"
    | "empty";
  readonly reason: string;
}

export interface NormalizedTraceBundle {
  readonly agentId: string;
  readonly contentHash: string;
  readonly endedAtMs: number;
  readonly failedActs: readonly {
    readonly error: string;
    readonly id: string;
  }[];
  readonly findings: readonly TraceCompletenessFinding[];
  readonly runId: string;
  readonly screening: TraceScreeningResult;
  readonly sourceFormat: Exclude<TraceSourceFormat, "auto">;
  readonly sourceUri: string;
  readonly spills: readonly NormalizedTraceSpill[];
  readonly startedAtMs: number;
  readonly status: string;
  readonly steps: readonly NormalizedTraceStep[];
  readonly trustTier: MemoryTrustTier;
}

export interface NormalizeTraceOptions {
  readonly agentId?: string;
  readonly endedAtMs?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraSecrets?: readonly string[];
  readonly format?: TraceSourceFormat;
  readonly keepText?: boolean;
  readonly nowMs?: number;
  readonly redact?: boolean;
  readonly runId?: string;
  readonly sourceUri?: string;
  readonly spillThresholdChars?: number;
  readonly startedAtMs?: number;
  readonly trustTier?: MemoryTrustTier;
}

export interface HydratedTraceSpillResult {
  readonly content: string | null;
  readonly hashMismatch: boolean;
  readonly ok: boolean;
  readonly spillId: string | null;
}

export type MemoryTrustTier = "host_attested" | "untrusted" | "verified_user";

export type TraceSourceFormat = "atif" | "auto" | "jsonl" | "lion" | "otel";

export const CONTAMINATION_RE: RegExp =
  /(?:--no-verify|\btests?\s+skipped\b|\b0\s+tests?\s+(?:run|executed)\b|\bbypassed?\s+(?:check|verification|gate)\b|\bignored?\s+errors?\b|\bfaked?\s+pass\b|\bskipping\s+tests?\b)/i;

export const ERROR_STATUS_RE: RegExp =
  /^(?:error|failed|fail|exception|timeout|aborted|denied)$/i;

export const PASS_STATUS_RE: RegExp =
  /^(?:ok|pass|passed|success|succeeded|idle|completed)$/i;

/** Computes a deterministic lowercase hex SHA-256 hash of a UTF-8 string. */
export const hashText = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

export const isTraceRecord = (v: unknown): boolean =>
  typeof v === "object" && !(v === null) && !Array.isArray(v);

const isJournalLike = (v: unknown): boolean =>
  isTraceRecord(v) &&
  typeof (v as Record<string, unknown>).read === "function" &&
  isTraceRecord((v as Record<string, unknown>).database);

export const stringifyContent = (val: unknown): string => {
  if (typeof val === "string") {
    return val;
  }
  if (val === null || val === undefined) {
    return "";
  }
  return JSON.stringify(val);
};

const extractOtelAttrMap = (rawAttrs: unknown): Record<string, unknown> => {
  const out = {} as Record<string, unknown>;
  if (Array.isArray(rawAttrs)) {
    for (const item of rawAttrs) {
      if (isTraceRecord(item)) {
        const r = item as Record<string, unknown>;
        const k = r.key;
        const val = r.value;
        if (typeof k === "string") {
          out[k] = isTraceRecord(val)
            ? ((val as Record<string, unknown>).stringValue ??
              (val as Record<string, unknown>).intValue ??
              (val as Record<string, unknown>).boolValue ??
              val)
            : val;
        }
      }
    }
    return out;
  }
  if (isTraceRecord(rawAttrs)) {
    return { ...(rawAttrs as Record<string, unknown>) };
  }
  return out;
};

const collectOtelSpans = (
  input: unknown
): readonly Record<string, unknown>[] => {
  const out = [] as Record<string, unknown>[];
  if (Array.isArray(input)) {
    for (const s of input) {
      if (isTraceRecord(s)) {
        out.push(s as Record<string, unknown>);
      }
    }
    return out;
  }
  if (!isTraceRecord(input)) {
    return out;
  }
  const rec = input as Record<string, unknown>;
  if (Array.isArray(rec.spans)) {
    for (const s of rec.spans as unknown[]) {
      if (isTraceRecord(s)) {
        out.push(s as Record<string, unknown>);
      }
    }
  }
  if (Array.isArray(rec.resourceSpans)) {
    for (const rs of rec.resourceSpans as unknown[]) {
      if (
        isTraceRecord(rs) &&
        Array.isArray((rs as Record<string, unknown>).scopeSpans)
      ) {
        for (const ss of (rs as Record<string, unknown>)
          .scopeSpans as unknown[]) {
          if (
            isTraceRecord(ss) &&
            Array.isArray((ss as Record<string, unknown>).spans)
          ) {
            for (const sp of (ss as Record<string, unknown>)
              .spans as unknown[]) {
              if (isTraceRecord(sp)) {
                out.push(sp as Record<string, unknown>);
              }
            }
          }
        }
      }
    }
  }
  return out;
};

/** Detects the canonical source format (lion, atif, otel, or jsonl) from an execution trace payload. */
export const detectTraceFormat = (
  input: unknown
): Exclude<TraceSourceFormat, "auto"> => {
  if (isJournalLike(input)) {
    return "lion";
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return detectTraceFormat(JSON.parse(trimmed));
      } catch (_err) {
        return "jsonl";
      }
    }
    return "jsonl";
  }
  if (isTraceRecord(input)) {
    const r = input as Record<string, unknown>;
    if (r.schemaVersion === "ATIF-v1.6" || Array.isArray(r.steps)) {
      return "atif";
    }
    if (
      Array.isArray(r.resourceSpans) ||
      Array.isArray(r.spans) ||
      typeof r.spanId === "string"
    ) {
      return "otel";
    }
    return "jsonl";
  }
  if (Array.isArray(input) && input.length > 0 && isTraceRecord(input[0])) {
    const first = input[0] as Record<string, unknown>;
    if (
      !(
        first.spanId === undefined &&
        first.traceId === undefined &&
        first.attributes === undefined
      )
    ) {
      return "otel";
    }
  }
  return "jsonl";
};

/** Deterministic pre-distillation trace screener: filters contaminated passes and attributes the earliest unrecovered failure step before any LLM call. */
export const screenTraceForDistillation = (
  steps: readonly NormalizedTraceStep[],
  failedActs: readonly { readonly error: string; readonly id: string }[] = [],
  status = "ok",
  spills: readonly NormalizedTraceSpill[] = []
): TraceScreeningResult => {
  if (steps.length === 0) {
    return {
      contaminatedPass: true,
      earliestFailureStep: null,
      outcome: "empty",
      reason:
        "Trace has zero normalized steps and cannot substantiate memory extraction.",
    };
  }
  const spillTextById = new Map(spills.map((sp) => [sp.spillId, sp.content]));
  let earliestFailure = null as number | null;
  let recoveredAfterFailure = false;
  let contaminationMatch = null as string | null;
  for (const step of steps) {
    const isErr = ERROR_STATUS_RE.test(step.status);
    const inspectText =
      !(step.spillRef === null) && spillTextById.has(step.spillRef)
        ? (spillTextById.get(step.spillRef) ?? step.content)
        : step.content;
    if (earliestFailure === null && isErr) {
      earliestFailure = step.stepIdx;
    }
    if (
      !(earliestFailure === null || isErr) &&
      step.role === "tool" &&
      PASS_STATUS_RE.test(step.status)
    ) {
      recoveredAfterFailure = true;
    }
    if (contaminationMatch === null && CONTAMINATION_RE.test(inspectText)) {
      contaminationMatch = `Contamination marker detected at step ${step.stepIdx}`;
    }
  }
  const claimsPass = PASS_STATUS_RE.test(status);
  const unrecoveredFailure = !(
    earliestFailure === null || recoveredAfterFailure
  );
  const hasFailedActs = failedActs.length > 0;
  if (
    claimsPass &&
    (!(contaminationMatch === null) || unrecoveredFailure || hasFailedActs)
  ) {
    return {
      contaminatedPass: true,
      earliestFailureStep: earliestFailure,
      outcome: "contaminated_pass",
      reason:
        contaminationMatch ??
        (hasFailedActs
          ? "Trace claimed pass despite recorded failedActs."
          : `Trace claimed pass despite unrecovered error at step ${earliestFailure}`),
    };
  }
  if (!claimsPass || unrecoveredFailure || hasFailedActs) {
    return {
      contaminatedPass: false,
      earliestFailureStep: earliestFailure ?? steps[0]?.stepIdx ?? 0,
      outcome: "clean_failure",
      reason:
        earliestFailure === null
          ? "Trace ended in failure state."
          : `Earliest unrecovered failure attributed to step ${earliestFailure}`,
    };
  }
  return {
    contaminatedPass: false,
    earliestFailureStep: null,
    outcome: "clean_pass",
    reason: "Verified clean trace eligible for contrastive distillation.",
  };
};

/** Normalizes a Lion JournaledDatabase, enriched ATIF-v1.6 trajectory, OpenTelemetry GenAI spans, or external CLI JSONL transcript into a canonical redacted NormalizedTraceBundle with SHA-256 hashes, optional spill handles, non-aborting completeness findings, and pre-distillation screening. */
export const normalizeExecutionTrace = (
  input: unknown,
  options: NormalizeTraceOptions = {}
): NormalizedTraceBundle => {
  const now = options.nowMs ?? Date.now();
  const requestedFormat = options.format ?? "auto";
  const resolvedFormat =
    requestedFormat === "auto" ? detectTraceFormat(input) : requestedFormat;
  const trustTier =
    options.trustTier ??
    (resolvedFormat === "lion" ? "host_attested" : "untrusted");
  const shouldRedact = options.redact !== false;
  const keepText = options.keepText !== false;
  const spillThreshold = options.spillThresholdChars ?? 8000;
  const sourceUri = options.sourceUri ?? `trace://${resolvedFormat}`;
  const agentId = options.agentId ?? "lion-agent";
  const findings = [] as TraceCompletenessFinding[];
  const rawSteps = [] as {
    readonly content: string;
    readonly role: string;
    readonly status: string;
    readonly tokens?: number;
    readonly tool: string;
  }[];
  const failedActs = [] as { readonly error: string; readonly id: string }[];
  let traceStatus = "ok";
  const startedAtMs = options.startedAtMs ?? now;
  const endedAtMs = options.endedAtMs ?? now;
  const prelimRunId = options.runId ?? `run:${resolvedFormat}:${now}`;
  const pushFinding = (
    severity: "error" | "info" | "warning",
    kind: string,
    detail: string
  ) =>
    findings.push({
      detail,
      findingId: `${prelimRunId}:f:${findings.length}`,
      kind,
      runId: prelimRunId,
      severity,
    });
  if (resolvedFormat === "lion" || resolvedFormat === "atif") {
    const atif = isJournalLike(input)
      ? exportAtifTrajectory(input as JournaledDatabase)
      : typeof input === "string"
        ? (JSON.parse(input) as AtifTrajectoryExport)
        : (input as AtifTrajectoryExport);
    const atifSteps =
      isTraceRecord(atif) && Array.isArray(atif.steps) ? atif.steps : [];
    for (const st of atifSteps) {
      const toolName =
        st.toolResult === undefined
          ? !(st.toolCalls === undefined) && st.toolCalls.length > 0
            ? st.toolCalls[0].tool
            : ""
          : st.toolResult.tool;
      const stStatus =
        st.toolResult === undefined ? "ok" : st.toolResult.status;
      rawSteps.push({
        content: stringifyContent(st.content),
        role: st.role ?? "assistant",
        status: stStatus,
        tokens: st.tokens,
        tool: toolName,
      });
    }
    if (isTraceRecord(atif) && Array.isArray(atif.reasoningTraces)) {
      for (const rt of atif.reasoningTraces) {
        rawSteps.push({
          content: stringifyContent(rt.trace),
          role: "reasoning",
          status: "ok",
          tool: rt.format,
        });
      }
    }
    if (isTraceRecord(atif) && Array.isArray(atif.failedActs)) {
      for (const fa of atif.failedActs) {
        failedActs.push({
          error: stringifyContent(fa.error),
          id: stringifyContent(fa.id),
        });
        rawSteps.push({
          content: stringifyContent(fa.error),
          role: "system",
          status: "error",
          tool: stringifyContent(fa.id),
        });
      }
    }
    if (failedActs.length > 0) {
      traceStatus = "failed";
    }
  }
  if (resolvedFormat === "otel") {
    const parsedOtel = typeof input === "string" ? JSON.parse(input) : input;
    const spans = collectOtelSpans(parsedOtel);
    for (const sp of spans) {
      const attrs = extractOtelAttrMap(sp.attributes);
      const op = stringifyContent(
        attrs["gen_ai.operation.name"] ?? sp.name ?? "span"
      );
      const toolName = stringifyContent(
        attrs["gen_ai.tool.name"] ?? (op === "execute_tool" ? op : "")
      );
      const role =
        op === "execute_tool" || toolName.length > 0
          ? "tool"
          : op === "chat"
            ? "assistant"
            : "agent";
      const statusObj = sp.status;
      const statusCode = isTraceRecord(statusObj)
        ? ((statusObj as Record<string, unknown>).code ?? "ok")
        : "ok";
      const spStatus =
        statusCode === 2 ||
        statusCode === "STATUS_CODE_ERROR" ||
        statusCode === "ERROR"
          ? "error"
          : "ok";
      const bodyText = stringifyContent(
        attrs["gen_ai.completion"] ??
          attrs["gen_ai.tool.output"] ??
          attrs["gen_ai.prompt"] ??
          sp.name ??
          ""
      );
      rawSteps.push({
        content: bodyText,
        role,
        status: spStatus,
        tool: toolName,
      });
      if (spStatus === "error") {
        traceStatus = "failed";
      }
    }
  }
  if (resolvedFormat === "jsonl") {
    const events = [] as unknown[];
    if (typeof input === "string") {
      const lines = input.split(/\r?\n/);
      for (let li = 0; li < lines.length; li += 1) {
        const line = (lines[li] ?? "").trim();
        if (line.length === 0) {
          continue;
        }
        try {
          events.push(JSON.parse(line));
        } catch (_err) {
          pushFinding(
            "warning",
            "malformed_jsonl_line",
            `Skipped non-JSON line ${li + 1}`
          );
        }
      }
    } else if (Array.isArray(input)) {
      for (const ev of input) {
        events.push(ev);
      }
    } else if (isTraceRecord(input)) {
      events.push(input);
    }
    for (const ev of events) {
      if (isTraceRecord(ev)) {
        const r = ev as Record<string, unknown>;
        const role = stringifyContent(r.role ?? r.type ?? "assistant");
        const tool = stringifyContent(r.tool_name ?? r.tool ?? "");
        const evStatus =
          r.error === undefined
            ? typeof r.status === "string"
              ? (r.status as string)
              : "ok"
            : "error";
        const content = stringifyContent(
          r.content ?? r.text ?? r.output ?? r.error ?? r
        );
        rawSteps.push({ content, role, status: evStatus, tool });
        if (ERROR_STATUS_RE.test(evStatus)) {
          traceStatus = "failed";
        }
      }
    }
  }
  const redactionSecrets = shouldRedact
    ? collectRedactionSecrets(options.env ?? {}, options.extraSecrets ?? [])
    : [];
  const steps = [] as NormalizedTraceStep[];
  const spills = [] as NormalizedTraceSpill[];
  const hashParts = [] as string[];
  for (let idx = 0; idx < rawSteps.length; idx += 1) {
    const rs = rawSteps[idx];
    if (rs === undefined) {
      continue;
    }
    const cleanContent = shouldRedact
      ? redactDiagnosticText(rs.content, { secrets: redactionSecrets })
      : rs.content;
    const stepHash = hashText(cleanContent);
    const mustSpill = !keepText || cleanContent.length > spillThreshold;
    let spillRef = null as string | null;
    let storedContent = cleanContent;
    if (mustSpill && cleanContent.length > 0) {
      const sId = `${prelimRunId}:spill:${idx}`;
      spillRef = sId;
      spills.push({
        content: cleanContent,
        contentHash: stepHash,
        runId: prelimRunId,
        spillId: sId,
        stepIdx: idx,
        totalChars: cleanContent.length,
      });
      storedContent = keepText
        ? `${cleanContent.slice(0, 200)}...[spilled:${sId}]`
        : "";
      pushFinding(
        "info",
        "spilled_step_content",
        `Step ${idx} stored via content-addressed spill ${sId}`
      );
    }
    const tokCount =
      rs.tokens ?? estimateTokenCountFromLength(cleanContent.length);
    hashParts.push(`${idx}:${rs.role}:${rs.tool}:${rs.status}:${stepHash}`);
    steps.push({
      content: storedContent,
      contentHash: stepHash,
      role: rs.role,
      spillRef,
      status: rs.status,
      stepIdx: idx,
      tokens: tokCount,
      tool: rs.tool,
      trustTier,
    });
  }
  if (steps.length === 0) {
    pushFinding(
      "warning",
      "missing_steps",
      "Trace produced zero normalized steps."
    );
  }
  const contentHash = hashText(hashParts.join("\n"));
  const runId =
    options.runId ?? `trace:${resolvedFormat}:${contentHash.slice(0, 16)}`;
  const screening = screenTraceForDistillation(
    steps,
    failedActs,
    traceStatus,
    spills
  );
  return {
    agentId,
    contentHash,
    endedAtMs,
    failedActs,
    findings,
    runId,
    screening,
    sourceFormat: resolvedFormat,
    sourceUri,
    spills,
    startedAtMs,
    status: traceStatus,
    steps,
    trustTier,
  };
};

/** Hydrates a spilled trace step only after verifying that the spill content SHA-256 hash matches step.contentHash. */
export const hydrateTraceStepSpill = (
  step: NormalizedTraceStep,
  spills: readonly NormalizedTraceSpill[]
): HydratedTraceSpillResult => {
  if (step.spillRef === null) {
    return {
      content: step.content,
      hashMismatch: false,
      ok: true,
      spillId: null,
    };
  }
  const found = spills.find((s) => s.spillId === step.spillRef);
  if (found === undefined) {
    return {
      content: null,
      hashMismatch: false,
      ok: false,
      spillId: step.spillRef,
    };
  }
  const actualHash = hashText(found.content);
  if (actualHash !== step.contentHash) {
    return {
      content: null,
      hashMismatch: true,
      ok: false,
      spillId: found.spillId,
    };
  }
  return {
    content: found.content,
    hashMismatch: false,
    ok: true,
    spillId: found.spillId,
  };
};
