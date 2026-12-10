/**
 * Multi-format canonical agent execution trace ingestion for `lion trace ingest`: normalizes ATIF-v1.6, OpenTelemetry GenAI spans, Lion journal snapshots, and external CLI JSONL transcripts with secret redaction, SHA-256 content hashes, optional spill handles, deterministic contaminated_pass pre-screening, and non-aborting completeness findings.
 */

import { createHash } from "node:crypto";
import { quoteData } from "@lionlang/core/logic/reconcile";

export interface CliTraceStep {
  readonly content: string;
  readonly contentHash: string;
  readonly role: string;
  readonly spillRef: string | null;
  readonly status: string;
  readonly stepIdx: number;
  readonly tokens: number;
  readonly tool: string;
  readonly trustTier: CliTraceTrustTier;
}

export interface CliTraceSpill {
  readonly content: string;
  readonly contentHash: string;
  readonly runId: string;
  readonly spillId: string;
  readonly stepIdx: number;
  readonly totalChars: number;
}

export interface CliTraceFinding {
  readonly detail: string;
  readonly findingId: string;
  readonly kind: string;
  readonly runId: string;
  readonly severity: "error" | "info" | "warning";
}

export interface CliTraceScreening {
  readonly contaminatedPass: boolean;
  readonly earliestFailureStep: number | null;
  readonly outcome:
    | "clean_failure"
    | "clean_pass"
    | "contaminated_pass"
    | "empty";
  readonly reason: string;
}

export interface CliTraceIngestOptions {
  readonly agentId?: string;
  readonly format?: CliTraceSourceFormat;
  readonly includeSchema?: boolean;
  readonly keepText?: boolean;
  readonly nowMs?: number;
  readonly redact?: boolean;
  readonly runId?: string;
  readonly sourceUri?: string;
  readonly spillThresholdChars?: number;
  readonly trustTier?: CliTraceTrustTier;
}

export interface CliTraceIngestReport {
  readonly contentHash: string;
  readonly findings: readonly CliTraceFinding[];
  readonly format: Exclude<CliTraceSourceFormat, "auto">;
  readonly lionProgram: readonly unknown[];
  readonly ok: boolean;
  readonly runId: string;
  readonly screening: CliTraceScreening;
  readonly spillCount: number;
  readonly spills: readonly CliTraceSpill[];
  readonly status: string;
  readonly stepCount: number;
  readonly steps: readonly CliTraceStep[];
  readonly trustTier: CliTraceTrustTier;
}

export type CliTraceSourceFormat = "atif" | "auto" | "jsonl" | "lion" | "otel";

export type CliTraceTrustTier = "host_attested" | "untrusted" | "verified_user";

const SECRET_PATTERNS: readonly {
  readonly keepGroup1: boolean;
  readonly re: RegExp;
}[] = [
  { keepGroup1: false, re: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { keepGroup1: false, re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { keepGroup1: false, re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { keepGroup1: false, re: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    keepGroup1: false,
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
  { keepGroup1: true, re: /\b(bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi },
  {
    keepGroup1: false,
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    keepGroup1: true,
    re: /\b([A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSW|CREDENTIAL)[A-Z0-9_]*=["']?)[^\s"'\\]{6,}/g,
  },
];

const CONTAMINATION_RE: RegExp =
  /(?:--no-verify|\btests?\s+skipped\b|\b0\s+tests?\s+(?:run|executed)\b|\bbypassed?\s+(?:check|verification|gate)\b|\bignored?\s+errors?\b|\bfaked?\s+pass\b|\bskipping\s+tests?\b)/i;

const ERROR_STATUS_RE: RegExp =
  /^(?:error|failed|fail|exception|timeout|aborted|denied)$/i;

const PASS_STATUS_RE: RegExp =
  /^(?:ok|pass|passed|success|succeeded|idle|completed)$/i;

export const TRACE_SCHEMA_FORMS: readonly unknown[] = [
  [
    "relation",
    "trace_run",
    [
      "run_id",
      "source_format",
      "source_uri",
      "content_hash",
      "agent_id",
      "started_at_ms",
      "ended_at_ms",
      "status",
      "step_count",
      "trust_tier",
    ],
    { certified: true, key: ["run_id"] },
  ],
  [
    "relation",
    "trace_step",
    [
      "run_id",
      "step_idx",
      "role",
      "tool",
      "status",
      "content",
      "content_hash",
      "spill_ref",
      "tokens",
      "trust_tier",
    ],
    { certified: true, fulltext: ["content"], key: ["run_id", "step_idx"] },
  ],
  [
    "relation",
    "trace_spill",
    [
      "spill_id",
      "run_id",
      "step_idx",
      "content_hash",
      "total_chars",
      "content",
    ],
    { certified: true, key: ["spill_id"] },
  ],
  [
    "relation",
    "trace_screening",
    [
      "run_id",
      "outcome",
      "contaminated_pass",
      "earliest_failure_step",
      "reason",
    ],
    { certified: true, key: ["run_id"] },
  ],
  [
    "relation",
    "trace_finding",
    ["finding_id", "run_id", "severity", "kind", "detail"],
    { certified: true, key: ["finding_id"] },
  ],
  [
    "relation",
    "stage1_trace_memory",
    [
      "run_id",
      "state",
      "owner",
      "lease_epoch",
      "lease_expires_ms",
      "retry_count",
      "next_retry_ms",
      "last_error",
      "completed_at_ms",
    ],
    { certified: true, key: ["run_id"] },
  ],
];

/** Scrubs API keys, bearer tokens, JWTs, private key blocks, and KEY=/TOKEN=/SECRET= assignments from trace step content. */
export const redactTraceText = (text: string): string => {
  let out = text;
  for (const rule of SECRET_PATTERNS) {
    out = out.replace(rule.re, (_match: string, group1: string | undefined) =>
      rule.keepGroup1 && typeof group1 === "string"
        ? `${group1}[REDACTED]`
        : "[REDACTED]"
    );
  }
  return out;
};

const asPlainRecord = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && !(v === null) && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

const coerceFieldText = (v: unknown, fallback = ""): string => {
  if (typeof v === "string") {
    return v;
  }
  if (v === null || v === undefined) {
    return fallback;
  }
  return JSON.stringify(v);
};

const extractOtelAttrs = (raw: unknown): Record<string, unknown> => {
  const out = {} as Record<string, unknown>;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!(asPlainRecord(entry) === undefined)) {
        const r = entry as Record<string, unknown>;
        const k = r.key;
        const val = r.value;
        if (typeof k === "string") {
          out[k] =
            asPlainRecord(val) === undefined
              ? val
              : ((val as Record<string, unknown>).stringValue ??
                (val as Record<string, unknown>).intValue ??
                val);
        }
      }
    }
    return out;
  }
  if (!(asPlainRecord(raw) === undefined)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return out;
};

export const detectCliTraceFormat = (
  parsedOrText: unknown
): Exclude<CliTraceSourceFormat, "auto"> => {
  if (typeof parsedOrText === "string") {
    const t = parsedOrText.trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        return detectCliTraceFormat(JSON.parse(t));
      } catch (_err) {
        return "jsonl";
      }
    }
    return "jsonl";
  }
  if (!(asPlainRecord(parsedOrText) === undefined)) {
    const r = parsedOrText as Record<string, unknown>;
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
    if (!(asPlainRecord(r.facts) === undefined) || Array.isArray(r.relations)) {
      return "lion";
    }
  }
  if (Array.isArray(parsedOrText) && parsedOrText.length > 0) {
    const first = parsedOrText[0];
    if (first === "begin") {
      return "lion";
    }
    if (
      !(
        asPlainRecord(first) === undefined ||
        ((first as Record<string, unknown>).spanId === undefined &&
          (first as Record<string, unknown>).attributes === undefined)
      )
    ) {
      return "otel";
    }
  }
  return "jsonl";
};

/** Parses, redacts, hashes, screens, and emits a canonical Lion ingestion program for an execution trace payload (ATIF-v1.6, OpenTelemetry GenAI, Lion database snapshot, or CLI JSONL). */
export const ingestTraceText = (
  rawText: string,
  options: CliTraceIngestOptions = {}
): CliTraceIngestReport => {
  const now = options.nowMs ?? Date.now();
  const reqFmt = options.format ?? "auto";
  const fmt = reqFmt === "auto" ? detectCliTraceFormat(rawText) : reqFmt;
  const trustTier = options.trustTier ?? "untrusted";
  const shouldRedact = options.redact !== false;
  const keepText = options.keepText !== false;
  const spillThreshold = options.spillThresholdChars ?? 8000;
  const sourceUri = options.sourceUri ?? `cli://${fmt}`;
  const agentId = options.agentId ?? "external-agent";
  const rawFindings = [] as {
    readonly detail: string;
    readonly kind: string;
    readonly severity: "error" | "info" | "warning";
  }[];
  const rawSteps = [] as {
    readonly content: string;
    readonly role: string;
    readonly status: string;
    readonly tool: string;
  }[];
  let failedActCount = 0;
  let traceStatus = "ok";
  if (fmt === "atif") {
    try {
      const parsed = JSON.parse(rawText);
      const rec =
        asPlainRecord(parsed) === undefined
          ? {}
          : (parsed as Record<string, unknown>);
      const atifSteps = Array.isArray(rec.steps)
        ? (rec.steps as unknown[])
        : [];
      for (const s of atifSteps) {
        if (!(asPlainRecord(s) === undefined)) {
          const sr = s as Record<string, unknown>;
          const tr = sr.toolResult;
          const tcs = sr.toolCalls;
          const toolName =
            asPlainRecord(tr) === undefined
              ? Array.isArray(tcs) &&
                tcs.length > 0 &&
                !(asPlainRecord(tcs[0]) === undefined)
                ? coerceFieldText((tcs[0] as Record<string, unknown>).tool)
                : ""
              : coerceFieldText((tr as Record<string, unknown>).tool);
          const stStatus =
            asPlainRecord(tr) === undefined
              ? "ok"
              : coerceFieldText((tr as Record<string, unknown>).status ?? "ok");
          rawSteps.push({
            content: coerceFieldText(sr.content),
            role: coerceFieldText(sr.role ?? "assistant"),
            status: stStatus,
            tool: toolName,
          });
        }
      }
      if (Array.isArray(rec.reasoningTraces)) {
        for (const rt of rec.reasoningTraces as unknown[]) {
          if (!(asPlainRecord(rt) === undefined)) {
            rawSteps.push({
              content: coerceFieldText((rt as Record<string, unknown>).trace),
              role: "reasoning",
              status: "ok",
              tool: coerceFieldText((rt as Record<string, unknown>).format),
            });
          }
        }
      }
      if (Array.isArray(rec.failedActs)) {
        for (const fa of rec.failedActs as unknown[]) {
          if (!(asPlainRecord(fa) === undefined)) {
            failedActCount += 1;
            traceStatus = "failed";
            rawSteps.push({
              content: coerceFieldText((fa as Record<string, unknown>).error),
              role: "system",
              status: "error",
              tool: coerceFieldText((fa as Record<string, unknown>).id),
            });
          }
        }
      }
    } catch (err) {
      rawFindings.push({
        detail: `ATIF parse error: ${String(err)}`,
        kind: "malformed_json",
        severity: "error",
      });
    }
  }
  if (fmt === "otel") {
    try {
      const parsed = JSON.parse(rawText);
      const spans = [] as Record<string, unknown>[];
      if (Array.isArray(parsed)) {
        for (const sp of parsed) {
          if (!(asPlainRecord(sp) === undefined)) {
            spans.push(sp as Record<string, unknown>);
          }
        }
      }
      if (!(asPlainRecord(parsed) === undefined)) {
        const pr = parsed as Record<string, unknown>;
        if (Array.isArray(pr.spans)) {
          for (const sp of pr.spans as unknown[]) {
            if (!(asPlainRecord(sp) === undefined)) {
              spans.push(sp as Record<string, unknown>);
            }
          }
        }
        if (Array.isArray(pr.resourceSpans)) {
          for (const rs of pr.resourceSpans as unknown[]) {
            if (
              !(asPlainRecord(rs) === undefined) &&
              Array.isArray((rs as Record<string, unknown>).scopeSpans)
            ) {
              for (const ss of (rs as Record<string, unknown>)
                .scopeSpans as unknown[]) {
                if (
                  !(asPlainRecord(ss) === undefined) &&
                  Array.isArray((ss as Record<string, unknown>).spans)
                ) {
                  for (const sp of (ss as Record<string, unknown>)
                    .spans as unknown[]) {
                    if (!(asPlainRecord(sp) === undefined)) {
                      spans.push(sp as Record<string, unknown>);
                    }
                  }
                }
              }
            }
          }
        }
      }
      for (const sp of spans) {
        const attrs = extractOtelAttrs(sp.attributes);
        const op = coerceFieldText(
          attrs["gen_ai.operation.name"] ?? sp.name ?? "span"
        );
        const toolName = coerceFieldText(attrs["gen_ai.tool.name"] ?? "");
        const role =
          op === "execute_tool" || toolName.length > 0
            ? "tool"
            : op === "chat"
              ? "assistant"
              : "agent";
        const statusObj = sp.status;
        const code =
          asPlainRecord(statusObj) === undefined
            ? "ok"
            : ((statusObj as Record<string, unknown>).code ?? "ok");
        const st =
          code === 2 || code === "STATUS_CODE_ERROR" || code === "ERROR"
            ? "error"
            : "ok";
        const body = coerceFieldText(
          attrs["gen_ai.completion"] ??
            attrs["gen_ai.tool.output"] ??
            attrs["gen_ai.prompt"] ??
            sp.name
        );
        rawSteps.push({ content: body, role, status: st, tool: toolName });
        if (st === "error") {
          traceStatus = "failed";
        }
      }
    } catch (err) {
      rawFindings.push({
        detail: `OTel parse error: ${String(err)}`,
        kind: "malformed_json",
        severity: "error",
      });
    }
  }
  if (fmt === "lion") {
    try {
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed)) {
        for (const form of parsed) {
          if (Array.isArray(form) && form[0] === "fact") {
            for (let fi = 1; fi < form.length; fi += 1) {
              const atom = form[fi];
              if (Array.isArray(atom) && atom[0] === "message") {
                rawSteps.push({
                  content: coerceFieldText(atom[3]),
                  role: coerceFieldText(atom[2]),
                  status: "ok",
                  tool: "",
                });
              }
              if (Array.isArray(atom) && atom[0] === "tool_result") {
                const st = coerceFieldText(atom[4] ?? "ok");
                rawSteps.push({
                  content: coerceFieldText(atom[5]),
                  role: "tool",
                  status: st,
                  tool: coerceFieldText(atom[3]),
                });
                if (ERROR_STATUS_RE.test(st)) {
                  traceStatus = "failed";
                }
              }
              if (Array.isArray(atom) && atom[0] === "act_failed") {
                failedActCount += 1;
                traceStatus = "failed";
                rawSteps.push({
                  content: coerceFieldText(atom[2]),
                  role: "system",
                  status: "error",
                  tool: coerceFieldText(atom[1]),
                });
              }
            }
          }
        }
      }
    } catch (err) {
      rawFindings.push({
        detail: `Lion snapshot parse error: ${String(err)}`,
        kind: "malformed_json",
        severity: "error",
      });
    }
  }
  if (fmt === "jsonl") {
    const lines = rawText.split(/\r?\n/);
    for (let li = 0; li < lines.length; li += 1) {
      const line = (lines[li] ?? "").trim();
      if (line.length === 0) {
        continue;
      }
      try {
        const ev = JSON.parse(line);
        if (!(asPlainRecord(ev) === undefined)) {
          const r = ev as Record<string, unknown>;
          const role = coerceFieldText(r.role ?? r.type ?? "assistant");
          const tool = coerceFieldText(r.tool_name ?? r.tool ?? "");
          const evStatus =
            r.error === undefined
              ? typeof r.status === "string"
                ? (r.status as string)
                : "ok"
              : "error";
          const body = coerceFieldText(
            r.content ?? r.text ?? r.output ?? r.error ?? r
          );
          rawSteps.push({ content: body, role, status: evStatus, tool });
          if (ERROR_STATUS_RE.test(evStatus)) {
            traceStatus = "failed";
          }
        }
      } catch (_err) {
        rawFindings.push({
          detail: `Skipped non-JSON line ${li + 1}`,
          kind: "malformed_jsonl_line",
          severity: "warning",
        });
      }
    }
  }
  const cleanTexts = [] as string[];
  const stepHashes = [] as string[];
  const hashParts = [] as string[];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const rs = rawSteps[i];
    if (rs === undefined) {
      continue;
    }
    const cleaned = shouldRedact ? redactTraceText(rs.content) : rs.content;
    const h = createHash("sha256").update(cleaned, "utf8").digest("hex");
    cleanTexts.push(cleaned);
    stepHashes.push(h);
    hashParts.push(`${i}:${rs.role}:${rs.tool}:${rs.status}:${h}`);
  }
  const contentHash = createHash("sha256")
    .update(hashParts.join("\n"), "utf8")
    .digest("hex");
  const runId = options.runId ?? `trace:${fmt}:${contentHash.slice(0, 16)}`;
  const steps = [] as CliTraceStep[];
  const spills = [] as CliTraceSpill[];
  const findings = [] as CliTraceFinding[];
  for (let fi = 0; fi < rawFindings.length; fi += 1) {
    const rf = rawFindings[fi];
    if (rf === undefined) {
      continue;
    }
    findings.push({
      detail: rf.detail,
      findingId: `${runId}:f:${fi}`,
      kind: rf.kind,
      runId,
      severity: rf.severity,
    });
  }
  for (let i = 0; i < rawSteps.length; i += 1) {
    const rs = rawSteps[i];
    const cleaned = cleanTexts[i] ?? "";
    const h = stepHashes[i] ?? "";
    if (rs === undefined) {
      continue;
    }
    const mustSpill = !keepText || cleaned.length > spillThreshold;
    let spillRef = null as string | null;
    let stored = cleaned;
    if (mustSpill && cleaned.length > 0) {
      const sId = `${runId}:spill:${i}`;
      spillRef = sId;
      spills.push({
        content: cleaned,
        contentHash: h,
        runId,
        spillId: sId,
        stepIdx: i,
        totalChars: cleaned.length,
      });
      stored = keepText ? `${cleaned.slice(0, 200)}...[spilled:${sId}]` : "";
      findings.push({
        detail: `Step ${i} stored in content-addressed spill ${sId}`,
        findingId: `${runId}:f:${findings.length}`,
        kind: "spilled_step_content",
        runId,
        severity: "info",
      });
    }
    const toks = Math.max(1, Math.ceil(cleaned.length / 4));
    steps.push({
      content: stored,
      contentHash: h,
      role: rs.role,
      spillRef,
      status: rs.status,
      stepIdx: i,
      tokens: toks,
      tool: rs.tool,
      trustTier,
    });
  }
  if (steps.length === 0) {
    findings.push({
      detail: "Trace produced zero normalized steps.",
      findingId: `${runId}:f:${findings.length}`,
      kind: "missing_steps",
      runId,
      severity: "warning",
    });
  }
  let earliestFailure = null as number | null;
  let recovered = false;
  let contamReason = null as string | null;
  for (let i = 0; i < steps.length; i += 1) {
    const st = steps[i];
    const fullText = cleanTexts[i] ?? "";
    if (st === undefined) {
      continue;
    }
    const isErr = ERROR_STATUS_RE.test(st.status);
    if (earliestFailure === null && isErr) {
      earliestFailure = st.stepIdx;
    }
    if (
      !(earliestFailure === null || isErr) &&
      st.role === "tool" &&
      PASS_STATUS_RE.test(st.status)
    ) {
      recovered = true;
    }
    if (contamReason === null && CONTAMINATION_RE.test(fullText)) {
      contamReason = `Contamination marker at step ${st.stepIdx}`;
    }
  }
  const claimsPass = PASS_STATUS_RE.test(traceStatus);
  const unrecovered = !(earliestFailure === null || recovered);
  const screening = (
    steps.length === 0
      ? {
          contaminatedPass: true,
          earliestFailureStep: null,
          outcome: "empty",
          reason: "Empty trace has zero steps.",
        }
      : claimsPass &&
          (!(contamReason === null) || unrecovered || failedActCount > 0)
        ? {
            contaminatedPass: true,
            earliestFailureStep: earliestFailure,
            outcome: "contaminated_pass",
            reason:
              contamReason ?? "Trace claimed pass despite unrecovered failure.",
          }
        : !claimsPass || unrecovered || failedActCount > 0
          ? {
              contaminatedPass: false,
              earliestFailureStep: earliestFailure ?? 0,
              outcome: "clean_failure",
              reason: `Earliest unrecovered failure at step ${earliestFailure ?? 0}`,
            }
          : {
              contaminatedPass: false,
              earliestFailureStep: null,
              outcome: "clean_pass",
              reason: "Verified clean trace.",
            }
  ) as CliTraceScreening;
  const forms = [] as unknown[];
  if (options.includeSchema !== false) {
    for (const sf of TRACE_SCHEMA_FORMS) {
      forms.push(sf);
    }
  }
  forms.push([
    "fact",
    [
      "trace_run",
      quoteData(runId),
      quoteData(fmt),
      quoteData(sourceUri),
      quoteData(contentHash),
      quoteData(agentId),
      now,
      now,
      quoteData(traceStatus),
      steps.length,
      quoteData(trustTier),
    ],
  ]);
  for (const st of steps) {
    forms.push([
      "fact",
      [
        "trace_step",
        quoteData(runId),
        st.stepIdx,
        quoteData(st.role),
        quoteData(st.tool),
        quoteData(st.status),
        quoteData(st.content),
        quoteData(st.contentHash),
        st.spillRef === null ? null : quoteData(st.spillRef),
        st.tokens,
        quoteData(st.trustTier),
      ],
    ]);
  }
  for (const sp of spills) {
    forms.push([
      "fact",
      [
        "trace_spill",
        quoteData(sp.spillId),
        quoteData(runId),
        sp.stepIdx,
        quoteData(sp.contentHash),
        sp.totalChars,
        quoteData(sp.content),
      ],
    ]);
  }
  forms.push([
    "fact",
    [
      "trace_screening",
      quoteData(runId),
      quoteData(screening.outcome),
      screening.contaminatedPass,
      screening.earliestFailureStep,
      quoteData(screening.reason),
    ],
  ]);
  for (const f of findings) {
    forms.push([
      "fact",
      [
        "trace_finding",
        quoteData(f.findingId),
        quoteData(runId),
        quoteData(f.severity),
        quoteData(f.kind),
        quoteData(f.detail),
      ],
    ]);
  }
  forms.push([
    "fact",
    [
      "stage1_trace_memory",
      quoteData(runId),
      quoteData(screening.contaminatedPass ? "skipped" : "pending"),
      "",
      0,
      0,
      0,
      0,
      "",
      null,
    ],
  ]);
  const hasErr = findings.some((f) => f.severity === "error");
  return {
    contentHash,
    findings,
    format: fmt,
    lionProgram: ["begin", ...forms],
    ok: !hasErr,
    runId,
    screening,
    spillCount: spills.length,
    spills,
    status: traceStatus,
    stepCount: steps.length,
    steps,
    trustTier,
  };
};
