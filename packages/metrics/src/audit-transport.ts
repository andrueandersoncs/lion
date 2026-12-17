import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { requireCoverage } from "./coverage.ts";
import {
  AUDIT_VERDICT_JSON_SCHEMA,
  type RawAuditVerdict,
} from "./decision-schema.ts";

export const sha256 = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

// agy can acknowledge SUCCESS after silently cutting a large user message.
// Bound individual payloads (leaving space for instructions), never total input.
const BLOCK_BYTES = 128 * 1024;
export const auditBlocks = (text: string): readonly string[] => {
  const bytes = Buffer.from(text);
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; ) {
    let end = Math.min(offset + BLOCK_BYTES, bytes.length);
    if (end < bytes.length) {
      const window = bytes.subarray(offset, end);
      const header = window.lastIndexOf("\ndiff --git ");
      const line = header >= 0 ? header : window.lastIndexOf("\n");
      if (line >= 0) {
        end = offset + line + 1;
      } else {
        while (((bytes[end] ?? 0) & 0xc0) === 0x80) {
          end--;
        }
      }
    }
    parts.push(bytes.toString("utf8", offset, end));
    offset = end;
  }
  if (parts.join("") !== text) {
    throw new Error("Audit failed to reconstruct the original input");
  }
  return parts;
};

const schema = {
  ...AUDIT_VERDICT_JSON_SCHEMA,
  properties: {
    ...AUDIT_VERDICT_JSON_SCHEMA.properties,
    receipt: { type: "string" },
    reviewed: { type: "boolean" },
  },
  required: [...AUDIT_VERDICT_JSON_SCHEMA.required, "receipt", "reviewed"],
};
const enums = schema.properties.findings.items.properties;
const VALID_CATEGORIES = new Set<string>(enums.category.enum);
const VALID_SEVERITIES = new Set<string>(enums.severity.enum);

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

export const isAuditVerdict = (x: unknown): x is RawAuditVerdict => {
  if (!isRecord(x)) {
    return false;
  }
  if (
    typeof x.summary !== "string" ||
    !Array.isArray(x.findings) ||
    !Array.isArray(x.observed_in_diff)
  ) {
    return false;
  }
  for (const f of x.findings) {
    if (
      !isRecord(f) ||
      typeof f.category !== "string" ||
      !VALID_CATEGORIES.has(f.category) ||
      (f.decision_id !== undefined && typeof f.decision_id !== "string") ||
      typeof f.diff_excerpt !== "string" ||
      typeof f.explanation !== "string" ||
      typeof f.file !== "string" ||
      typeof f.severity !== "string" ||
      !VALID_SEVERITIES.has(f.severity) ||
      typeof f.symbol_or_line !== "string"
    ) {
      return false;
    }
  }
  for (const o of x.observed_in_diff) {
    if (
      !isRecord(o) ||
      typeof o.choice_summary !== "string" ||
      typeof o.diff_excerpt !== "string" ||
      typeof o.file !== "string" ||
      typeof o.limitation_or_risk !== "string"
    ) {
      return false;
    }
  }
  return true;
};

const footer = "End of input. Return exactly the following value in receipt";
const flags = [
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--effort",
  "low",
  "--json-schema",
  JSON.stringify(schema),
  "--disable-slash-commands",
  "--sandbox",
];
export const transportHash = sha256(JSON.stringify({ flags, footer }));
export interface AuditPart {
  readonly bytes: number;
  readonly files: readonly string[];
  readonly prompts: readonly string[];
  readonly sha256: string;
}
interface Reply {
  readonly conversation_id: string;
  readonly status: string;
  readonly structured_output: RawAuditVerdict & {
    readonly reviewed: boolean;
    readonly receipt: string;
  };
  readonly usage?: { readonly total_tokens: number };
}
export interface AuditDelivery {
  readonly conversation: string;
  readonly receipts: readonly string[];
  readonly totalTokens: number;
  readonly verdict: RawAuditVerdict;
}

export const deliverAudit = (
  part: AuditPart,
  options: {
    readonly model: string;
    readonly repoRoot: string;
    readonly timeoutSecs?: number;
  }
): AuditDelivery => {
  const receipts = part.prompts.map(() => randomBytes(10).toString("hex"));
  const input = `${part.prompts
    .map((prompt, i) =>
      JSON.stringify({
        event: "user",
        message: { content: `${prompt}\n\n${footer}: ${receipts[i]}` },
      })
    )
    .join("\n")}\n`;
  const result = spawnSync(
    "agy",
    [
      ...flags,
      "--model",
      options.model,
      ...(options.timeoutSecs === undefined
        ? []
        : ["--print-timeout", `${options.timeoutSecs}s`]),
    ],
    {
      cwd: options.repoRoot,
      encoding: "utf8",
      input,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `agy decision audit exited ${result.status}: ${result.stderr}`
    );
  }
  const replies: Reply[] = [];
  for (const line of result.stdout.split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.event === "result") {
      replies.push(event.result);
    }
  }
  const last = replies.at(-1);
  if (!last?.conversation_id) {
    throw new Error("Missing audit conversation");
  }
  requireCoverage(
    "audit input receipts",
    receipts,
    replies.map((reply, index) => {
      const data = reply.structured_output;
      if (
        reply.status !== "SUCCESS" ||
        reply.conversation_id !== last.conversation_id ||
        !isAuditVerdict(data) ||
        !data.summary.trim() ||
        data.reviewed !== (index === receipts.length - 1)
      ) {
        throw new Error(`Invalid audit response for input ${index + 1}`);
      }
      if (
        index < replies.length - 1 &&
        (data.findings.length || data.observed_in_diff.length)
      ) {
        throw new Error("Unexpected findings before diff delivery");
      }
      return data.receipt;
    })
  );
  const { findings, observed_in_diff, summary } = last.structured_output;
  return {
    conversation: last.conversation_id,
    receipts,
    totalTokens: last.usage?.total_tokens ?? 0,
    verdict: { findings, observed_in_diff, summary },
  };
};
