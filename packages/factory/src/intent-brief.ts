/** Worker text is data. Only the shipped Lion program builds executable rules. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  answerIntent,
  discoverIntent,
  type IntentAnswer,
} from "./discover-intent.ts";
import { type IntentDatabaseHandle, openIntentDatabase } from "./intent-db.ts";
import { isSecretBearingText } from "./intent-kernel.ts";
import type { MakeTrueProblem } from "./lion-planner.ts";
import { evalLionSync } from "./lion-runtime.ts";
import { digest, plainCopy, requireCondition, strict } from "./plan-world.ts";

const template = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "intent-brief.json"), "utf8")
);

export interface IntentBriefOption {
  readonly benefit: string;
  readonly name: string;
  readonly tradeoff: string;
}

export interface IntentBrief {
  readonly context: string;
  readonly current: string;
  readonly domain: string;
  readonly evidence: string;
  readonly options: readonly IntentBriefOption[];
  readonly question: string;
  readonly rationale: string;
  readonly recommendation: string;
  readonly reversibility: string;
}

const BRIEF_KEYS = [
  "domain",
  "context",
  "current",
  "question",
  "options",
  "evidence",
  "recommendation",
  "rationale",
  "reversibility",
] as const;

const OPTION_KEYS = ["name", "benefit", "tradeoff"] as const;

const requireSingleLineText = (value: unknown, field: string): string => {
  requireCondition(
    typeof value === "string" &&
      value.trim() === value &&
      value.length >= 1 &&
      /^[^\r\n]+$/.test(value),
    `Invalid policy brief field: ${field}`
  );
  return value;
};

const decodeBrief = (raw: unknown): IntentBrief => {
  strict(raw, [...BRIEF_KEYS]);
  const rec = raw as Record<string, unknown>;
  requireCondition(Array.isArray(rec.options), "Invalid policy brief options");
  const options: IntentBriefOption[] = (rec.options as unknown[]).map((opt) => {
    strict(opt, [...OPTION_KEYS]);
    const o = opt as Record<string, unknown>;
    return {
      benefit: requireSingleLineText(o.benefit, "options[].benefit"),
      name: requireSingleLineText(o.name, "options[].name"),
      tradeoff: requireSingleLineText(o.tradeoff, "options[].tradeoff"),
    };
  });
  return {
    context: requireSingleLineText(rec.context, "context"),
    current: requireSingleLineText(rec.current, "current"),
    domain: requireSingleLineText(rec.domain, "domain"),
    evidence: requireSingleLineText(rec.evidence, "evidence"),
    options,
    question: requireSingleLineText(rec.question, "question"),
    rationale: requireSingleLineText(rec.rationale, "rationale"),
    recommendation: requireSingleLineText(rec.recommendation, "recommendation"),
    reversibility: requireSingleLineText(rec.reversibility, "reversibility"),
  };
};

export interface PresentedBrief {
  readonly brief: IntentBrief;
  readonly id: string;
  readonly paragraphs: readonly string[];
  readonly selected?: string;
}
export interface PolicyAnswer {
  readonly decision: "answer";
  readonly id: string;
  readonly option: number;
}
export function readBrief(raw: unknown): IntentBrief {
  const b = decodeBrief(plainCopy(raw));
  const names = b.options.map((o) => o.name);
  requireCondition(
    names.length >= 2 &&
      new Set(names).size === names.length &&
      names.every((n) => !n.startsWith("?")) &&
      names.includes(b.recommendation) &&
      !isSecretBearingText(JSON.stringify(b)),
    "Invalid policy brief"
  );
  return b;
}
export function workerBrief(message: string): {
  intentBrief?: IntentBrief | "invalid";
} {
  const lines = message
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^INTENT\b/.test(l));
  if (!lines.length) {
    return {};
  }
  const line = lines[0];
  if (lines.length !== 1 || !line?.startsWith("INTENT ")) {
    return { intentBrief: "invalid" };
  }
  try {
    const data = line.slice(7);
    const raw: unknown = JSON.parse(data);
    // Count object fields before decoding so duplicate keys cannot silently replace options.
    const count = (s: string) => s.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length;
    requireCondition(
      count(data) === count(JSON.stringify(raw)),
      "Duplicate policy field"
    );
    return { intentBrief: readBrief(raw) };
  } catch {
    return { intentBrief: "invalid" };
  }
}

async function inspect(
  db: IntentDatabaseHandle,
  raw: unknown,
  binding: string
) {
  const brief = readBrief(raw);
  const { paragraphs, ...problem } = evalLionSync(
    [template, ["quote", brief]],
    { permissions: { readOnly: true } }
  ) as Omit<MakeTrueProblem, "budget" | "revision"> & {
    paragraphs: readonly string[];
  };
  const domain = `policy/${brief.domain}`;
  // The conflict invariant prunes any second choice. At most 1 + n + n(n-1) prefixes.
  const source = {
    ...problem,
    revision: digest([binding, brief]),
    budget: Math.min(2048, 1 + brief.options.length ** 2),
  };
  const result = await discoverIntent(db, domain, source);
  requireCondition(
    result.status === "question" || result.status === "settled",
    "No verified policy choice. Revise the brief or check prior requirements."
  );
  const selected = result.first.proposal.witness?.steps[0]?.action.id;
  requireCondition(selected !== undefined, "Missing policy witness");
  const view: PresentedBrief =
    result.status === "question"
      ? { brief, paragraphs, id: result.question.id }
      : { brief, paragraphs, id: result.first.proposal.digest, selected };
  return { view, domain, source };
}
const load = async (path: string) => {
  const bytes = readFileSync(path);
  const db = await openIntentDatabase(path);
  requireCondition((await db.verify()).ok, "Invalid intent database");
  return { db, bytes };
};
export async function resolveBrief(
  path: string,
  brief: IntentBrief,
  binding: string
) {
  const { db } = await load(path);
  return (await inspect(db, brief, binding)).view;
}
export async function saveBrief(
  path: string,
  brief: IntentBrief,
  binding: string,
  response: PolicyAnswer,
  evidence: Pick<IntentAnswer, "session" | "locator">,
  current: () => boolean
) {
  const { db, bytes } = await load(path);
  const { domain, view, source } = await inspect(db, brief, binding);
  const option = view.brief.options[response.option - 1];
  requireCondition(
    view.id === response.id &&
      view.selected === undefined &&
      Number.isSafeInteger(response.option) &&
      option,
    "Stale or invalid policy choice"
  );
  // Re-prove the distinguishing observation for ANY option, including one outside the original pair.
  const chosen: MakeTrueProblem = {
    ...source,
    observe: [["policy_choice", option.name]],
  };
  const check = await discoverIntent(db, domain, chosen);
  requireCondition(
    check.status === "question",
    "Option cannot be distinguished"
  );
  await answerIntent(db, domain, chosen, {
    ...evidence,
    id: check.question.id,
    holds: true,
    excerpt: JSON.stringify([
      view.brief.question,
      response.id,
      response.option,
      option.name,
    ]),
  });
  const after = (await inspect(db, view.brief, binding)).view;
  requireCondition(
    after.selected === option.name && (await db.verify()).ok,
    "Choice did not settle"
  );
  requireCondition(
    current() && readFileSync(path).equals(bytes),
    "Evidence or intent database changed"
  );
  // The project writer locks, validates and compares the pinned revision before rename.
  db.saveToFile(path);
  return after;
}
