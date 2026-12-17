/** Strict evidence line, observation, and trial-answer decoders for engineering telemetry. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSecretBearingText } from "./intent-kernel.ts";
import { isRecord } from "./ofs-emit.ts";

export interface EvidenceLine {
  readonly baseline?: number;
  readonly claim: string;
  readonly id: string;
  readonly metric?: string;
  readonly source: string;
  readonly state: "reported" | "open" | "inferred" | "contradicted";
  readonly value?: number;
}

export interface Observation {
  readonly outcomes: readonly {
    readonly key: string;
    readonly landing: string;
    readonly status: string;
    readonly task: string;
  }[];
  readonly sha: string;
}

const EVIDENCE_KEYS = new Set([
  "id",
  "state",
  "source",
  "claim",
  "metric",
  "value",
  "baseline",
]);
const EVIDENCE_STATES = new Set([
  "reported",
  "open",
  "inferred",
  "contradicted",
]);
const isNonEmptyTrimmed = (v: unknown): v is string =>
  typeof v === "string" && v.trim() === v && v.length >= 1;

const decodeEvidenceLine = (raw: unknown): EvidenceLine | undefined => {
  if (!isRecord(raw)) {
    return undefined;
  }
  for (const k of Object.keys(raw)) {
    if (!EVIDENCE_KEYS.has(k)) {
      return undefined;
    }
  }
  const { id, state, source, claim, metric, value, baseline } = raw;
  if (
    !(
      isNonEmptyTrimmed(id) &&
      typeof state === "string" &&
      EVIDENCE_STATES.has(state) &&
      isNonEmptyTrimmed(source) &&
      isNonEmptyTrimmed(claim)
    )
  ) {
    return undefined;
  }
  if (metric !== undefined && !isNonEmptyTrimmed(metric)) {
    return undefined;
  }
  if (
    value !== undefined &&
    !(typeof value === "number" && Number.isSafeInteger(value))
  ) {
    return undefined;
  }
  if (
    baseline !== undefined &&
    !(typeof baseline === "number" && Number.isSafeInteger(baseline))
  ) {
    return undefined;
  }
  return {
    claim,
    id,
    source,
    state: state as EvidenceLine["state"],
    ...(metric === undefined ? {} : { metric }),
    ...(value === undefined ? {} : { value }),
    ...(baseline === undefined ? {} : { baseline }),
  };
};

// The schema is flat. Count object members before JSON decoding can discard duplicate keys,
// and reject decimal/exponent raw numeric literals that IEEE-754 parsing rounds to integers.
const stringToken = /"(?:[^"\\]|\\.)*"(\s*:)?/g;
const rawNumericField = /"(?:value|baseline)"\s*:\s*([^,}\s]+)/g;
const strictIntLiteral = /^-?(?:0|[1-9]\d*)$/;
export const parseEvidenceLine = (line: string): EvidenceLine | undefined => {
  if (isSecretBearingText(line)) {
    return undefined;
  }
  for (const m of line.matchAll(rawNumericField)) {
    if (!strictIntLiteral.test(m[1] ?? "")) {
      return undefined;
    }
  }
  try {
    const parsed = decodeEvidenceLine(JSON.parse(line));
    if (!parsed || isSecretBearingText(JSON.stringify(parsed))) {
      return undefined;
    }
    const fields = [...line.matchAll(stringToken)].filter(
      (m) => m[1] !== undefined
    );
    if (fields.length !== Object.keys(parsed).length) {
      return undefined;
    }
    const numeric =
      parsed.state === "reported" &&
      (parsed.id === "forecast" || parsed.id === "outcome");
    if (
      (parsed.metric !== undefined) !== numeric ||
      (parsed.value !== undefined) !== numeric ||
      (parsed.baseline !== undefined) !== (numeric && parsed.id === "forecast")
    ) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
};

/** Preserve all attributed lines, including conflicts before the display tail. Keep an empty marker for rejected rows. */
export const collectEvidence = (messages: string): string =>
  messages
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("EVIDENCE "))
    .map((line) =>
      parseEvidenceLine(line.slice("EVIDENCE ".length)) ? line : "EVIDENCE {}"
    )
    .join("\n");

const decodeObservation = (raw: unknown): Observation => {
  if (
    !(
      isRecord(raw) &&
      isNonEmptyTrimmed(raw.sha) &&
      Array.isArray(raw.outcomes)
    )
  ) {
    throw new Error("Invalid observation record");
  }
  const outcomes = raw.outcomes.map((o) => {
    if (
      !(
        isRecord(o) &&
        isNonEmptyTrimmed(o.task) &&
        isNonEmptyTrimmed(o.landing) &&
        isNonEmptyTrimmed(o.key) &&
        isNonEmptyTrimmed(o.status)
      )
    ) {
      throw new Error("Invalid observation outcome");
    }
    return {
      key: o.key,
      landing: o.landing,
      status: o.status,
      task: o.task,
    };
  });
  return { outcomes, sha: raw.sha };
};

export const lastObservation = (directory: string): Observation | undefined => {
  const log = join(directory, "improvement.jsonl");
  if (!existsSync(log)) {
    return undefined;
  }
  for (const line of readFileSync(log, "utf8").split("\n").reverse()) {
    if (!line.trim()) {
      continue;
    }
    const event = JSON.parse(line);
    if (event.status === "observed") {
      return decodeObservation(event);
    }
  }
  return undefined;
};

/** The prompt ablation counts only complete, unambiguous batches. */
const VALID_TRIAL_ANSWERS = new Set(["met", "unknown", "reopen"]);
export const trialAnswers = (
  output: string,
  count: number
): ("met" | "unknown" | "reopen")[] | undefined => {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ANSWERS "));
  if (lines.length !== 1 || !lines[0]) {
    return undefined;
  }
  try {
    const raw: unknown = JSON.parse(lines[0].slice(8));
    if (
      Array.isArray(raw) &&
      count > 0 &&
      raw.length === count &&
      raw.every((x) => typeof x === "string" && VALID_TRIAL_ANSWERS.has(x))
    ) {
      return raw as ("met" | "unknown" | "reopen")[];
    }
  } catch {
    return undefined;
  }
  return undefined;
};
