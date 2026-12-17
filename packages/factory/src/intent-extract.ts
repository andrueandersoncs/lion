/**
 * Transcript and decision-markdown extractors for cataloging user intent from
 * Antigravity, Claude Code, Codex, and repository decision documents.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
  classifyIntentPolarity,
  classifyIntentScope,
  type IntentPolarity,
  type IntentScope,
  type IntentSourceKind,
  isSecretBearingText,
} from "./intent-kernel.ts";

export interface AgentSessionMeta {
  readonly cwd: string;
  readonly gitBranch: string;
  readonly sessionId: string;
  readonly sourcePath: string;
  readonly sourceTool:
    | "antigravity"
    | "claude-code"
    | "codex"
    | "factory"
    | "repo-doc";
  readonly startedAt: string;
}

export interface ExtractedIntentCandidate {
  readonly component?: string;
  readonly excerpt: string;
  readonly locator: string;
  readonly polarity: IntentPolarity;
  readonly recordedAt: string;
  readonly revision: number;
  readonly scope: IntentScope;
  readonly sessionId: string;
  readonly sourceFile: string;
  readonly sourceKind: IntentSourceKind;
  readonly statement: string;
  readonly tags: readonly string[];
  readonly topic: string;
}

const PROHIBITION_RE =
  /\b(never|must not|do not|don't|forbid|avoid|no vacuous|eliminate|without)\b/i;
const REQUIREMENT_RE =
  /\b(must|always|require|enforce|ensure|keep|lean|dogfood|prove|verify)\b/i;
const DIRECTIVE_SIGNAL_RE =
  /\b(i want|never|must|always|dogfood|prefer|ensure|keep|avoid|make sure|proof|invariant|factory|lion|spec|intent|property-based|ratchet|vacuous)\b/i;
const SYSTEM_REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>/gi;
const ADDITIONAL_META_RE = /<ADDITIONAL_METADATA>[\s\S]*$/gi;
const WRAPPER_TAG_RE = /<\/?(?:USER_REQUEST|CONTEXT_SUMMARY)>/gi;
const LOCAL_HOME_RE = /\/(?:Users|home)\/[^/\s"'`]+/g;
const NOISE_PREFIX_RE =
  /^(?:Base directory for this skill:|Read the brief first:|<local-command|<command-name>|\[Request interrupted|<side-sessions-event>|Another Claude session sent a message:|Background \(from the session that started this one\):|Task \(from the session that started this one\):|This session is being continued from a previous conversation|<cross-session-message|<task-notification>)/i;

const normalizeStatement = (raw: string): string =>
  raw
    .replaceAll(SYSTEM_REMINDER_RE, " ")
    .replaceAll(ADDITIONAL_META_RE, " ")
    .replaceAll(WRAPPER_TAG_RE, " ")
    .replaceAll(LOCAL_HOME_RE, "~")
    .replaceAll(/\s+/g, " ")
    .trim();

const detectTopic = (text: string): string => {
  const low = text.toLowerCase();
  if (
    low.includes("vacuous") ||
    low.includes("falsif") ||
    low.includes("tautolog")
  ) {
    return "non-vacuous-proofs";
  }
  if (
    low.includes("open-factory") ||
    low.includes("software factory") ||
    low.includes("blueprint")
  ) {
    return "open-factory-spec";
  }
  if (
    low.includes("dogfood") ||
    low.includes("primary programming language") ||
    low.includes("lion json")
  ) {
    return "lion-first-dogfooding";
  }
  if (
    low.includes("intent") ||
    low.includes("session") ||
    low.includes("transcript")
  ) {
    return "intent-catalog-provenance";
  }
  if (
    low.includes("property") ||
    low.includes("it.prop") ||
    low.includes("mutation")
  ) {
    return "property-and-mutation-testing";
  }
  if (low.includes("exact") || low.includes("rational")) {
    return "exact-rational-arithmetic";
  }
  if (
    low.includes("pure") ||
    low.includes("host boundary") ||
    low.includes("zero-i/o")
  ) {
    return "pure-core-boundary";
  }
  if (
    low.includes("delete") ||
    low.includes("simpl") ||
    low.includes("complex") ||
    low.includes("ratchet")
  ) {
    return "complexity-and-ratchets";
  }
  if (
    low.includes("why") ||
    low.includes("assuming") ||
    low.includes("counterfactual")
  ) {
    return "provenance-and-counterfactuals";
  }
  if (
    low.includes("proof") ||
    low.includes("prove") ||
    low.includes("invariant") ||
    low.includes("verify")
  ) {
    return "formal-verification";
  }
  return "general-lion-engineering";
};

const classifyDirectiveText = (
  text: string
): {
  readonly polarity: IntentPolarity;
  readonly scope: IntentScope;
  readonly tags: readonly string[];
  readonly topic: string;
} => {
  const low = text.toLowerCase();
  const polarity = classifyIntentPolarity(
    PROHIBITION_RE.test(text),
    REQUIREMENT_RE.test(text)
  );
  const scope = classifyIntentScope(
    /\b(proof|prove|vacuous|invariant|smt|bmc|ltl|theorem|trace|mutation)\b/i.test(
      low
    ),
    /\b(factory|blueprint|worker|scorer|benchmark|automation|gate|runner)\b/i.test(
      low
    ),
    /\b(architecture|layer|pure|boundary|spec|kernel|extract|dogfood|json)\b/i.test(
      low
    ),
    /\b(perf|speed|latency|bench|scale|fast|o\(delta\)|incremental)\b/i.test(
      low
    ),
    /\b(cli|repl|ui|ux|docs|ergonomic|readable|why)\b/i.test(low)
  );
  const topic = detectTopic(text);
  return { polarity, scope, tags: [scope, polarity, topic], topic };
};

/** Parses raw JSONL transcript content from Antigravity, Claude Code, or Codex into safe intent candidates. */
export const extractIntentsFromJsonl = (
  tool: "antigravity" | "claude-code" | "codex",
  sessionId: string,
  sourceFile: string,
  jsonlText: string,
  revisionBase = 1
): {
  readonly candidates: readonly ExtractedIntentCandidate[];
  readonly session: AgentSessionMeta;
} => {
  let cwd = "";
  let gitBranch = "";
  let startedAt = "";
  const candidates: ExtractedIntentCandidate[] = [];
  const lines = jsonlText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim();
    if (!line) {
      continue;
    }
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        continue;
      }
      obj = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    let userText: string | undefined;
    let timestamp = "";
    if (tool === "antigravity") {
      if (obj.type === "USER_INPUT" && typeof obj.content === "string") {
        userText = obj.content;
        timestamp = typeof obj.created_at === "string" ? obj.created_at : "";
      }
    } else if (tool === "claude-code") {
      if (typeof obj.cwd === "string" && cwd.length === 0) {
        cwd = obj.cwd;
      }
      if (typeof obj.gitBranch === "string" && gitBranch.length === 0) {
        gitBranch = obj.gitBranch;
      }
      if (
        obj.type === "user" &&
        obj.isSidechain !== true &&
        typeof obj.message === "object" &&
        obj.message !== null
      ) {
        const msg = obj.message as Record<string, unknown>;
        if (typeof msg.content === "string") {
          userText = msg.content;
        } else if (Array.isArray(msg.content)) {
          userText = msg.content
            .filter(
              (b): b is Record<string, unknown> =>
                typeof b === "object" &&
                b !== null &&
                (b as Record<string, unknown>).type === "text"
            )
            .map((b) => String(b.text ?? ""))
            .join(" ");
        }
        timestamp = typeof obj.timestamp === "string" ? obj.timestamp : "";
      }
    } else if (tool === "codex") {
      const payload =
        typeof obj.payload === "object" && obj.payload !== null
          ? (obj.payload as Record<string, unknown>)
          : undefined;
      if (obj.type === "session_meta" && payload !== undefined) {
        cwd = typeof payload.cwd === "string" ? payload.cwd : cwd;
        startedAt =
          typeof payload.timestamp === "string" ? payload.timestamp : startedAt;
      } else if (
        obj.type === "event_msg" &&
        payload?.type === "user_message" &&
        typeof payload.message === "string"
      ) {
        userText = payload.message;
        timestamp = typeof obj.timestamp === "string" ? obj.timestamp : "";
      } else if (
        obj.type === "response_item" &&
        payload?.type === "message" &&
        payload.role === "user" &&
        Array.isArray(payload.content)
      ) {
        userText = payload.content
          .map((c) =>
            typeof c === "object" && c !== null
              ? String((c as Record<string, unknown>).text ?? "")
              : ""
          )
          .join(" ");
        timestamp = typeof obj.timestamp === "string" ? obj.timestamp : "";
      }
    }
    if (startedAt.length === 0 && timestamp.length > 0) {
      startedAt = timestamp;
    }
    if (userText === undefined) {
      continue;
    }
    const clean = normalizeStatement(userText);
    if (
      clean.length < 18 ||
      NOISE_PREFIX_RE.test(clean) ||
      isSecretBearingText(clean) ||
      !DIRECTIVE_SIGNAL_RE.test(clean)
    ) {
      continue;
    }
    const { polarity, scope, tags, topic } = classifyDirectiveText(clean);
    candidates.push({
      excerpt: clean,
      locator: `line:${i + 1}`,
      polarity,
      recordedAt: timestamp || startedAt || "unknown",
      revision: revisionBase + i,
      scope,
      sessionId,
      sourceFile,
      sourceKind: "user_explicit",
      statement: clean,
      tags,
      topic,
    });
  }
  return {
    candidates,
    session: {
      cwd,
      gitBranch,
      sessionId,
      sourcePath: sourceFile,
      sourceTool: tool,
      startedAt: startedAt || "unknown",
    },
  };
};

/** Parses markdown decision bullets (DECISIONS.md, ROADMAP.md) into high-authority intent records. */
export const extractIntentsFromDecisionMarkdown = (
  sourceFile: string,
  markdownText: string
): readonly ExtractedIntentCandidate[] => {
  const candidates: ExtractedIntentCandidate[] = [];
  const lines = markdownText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? "";
    if (!line.startsWith("- ")) {
      continue;
    }
    const clean = normalizeStatement(
      line.slice(2).replaceAll("**", "").replaceAll("`", "")
    );
    if (clean.length < 20 || isSecretBearingText(clean)) {
      continue;
    }
    const { polarity, scope, tags, topic } = classifyDirectiveText(clean);
    candidates.push({
      excerpt: clean,
      locator: `L${i + 1}`,
      polarity,
      recordedAt: "repo-head",
      revision: i + 1,
      scope,
      sessionId: `repo-doc:${basename(sourceFile)}`,
      sourceFile,
      sourceKind: "decision_doc",
      statement: clean,
      tags,
      topic,
    });
  }
  return candidates;
};

const walkJsonlFiles = (
  dir: string,
  maxFiles: number,
  out: string[] = []
): string[] => {
  if (!existsSync(dir) || out.length >= maxFiles) {
    return out;
  }
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    b.name.localeCompare(a.name)
  );
  for (const e of entries) {
    if (out.length >= maxFiles) {
      break;
    }
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      walkJsonlFiles(full, maxFiles, out);
    } else if (e.isFile() && e.name.endsWith(".jsonl")) {
      const sz = statSync(full).size;
      if (sz > 0 && sz < 8_000_000) {
        out.push(full);
      }
    }
  }
  return out;
};

/** Discovers and extracts Lion-relevant intent candidates from local Antigravity, Claude Code, and Codex transcripts. */
export const scanLocalAgentTranscripts = (options: {
  readonly antigravityBrainDir?: string;
  readonly claudeProjectsDir?: string;
  readonly codexSessionsDir?: string;
  readonly maxFilesPerSource?: number;
  readonly repoFilter?: string;
}): {
  readonly candidates: readonly ExtractedIntentCandidate[];
  readonly sessions: readonly AgentSessionMeta[];
  readonly scope: "sample";
} => {
  const limit = options.maxFilesPerSource ?? 15;
  const filter = (options.repoFilter ?? "lion").toLowerCase();
  const sessions: AgentSessionMeta[] = [];
  const candidates: ExtractedIntentCandidate[] = [];

  const ingestFile = (
    tool: "antigravity" | "claude-code" | "codex",
    filePath: string,
    sessionId: string
  ): void => {
    const raw = readFileSync(filePath, "utf8");
    if (!raw.toLowerCase().includes(filter)) {
      return;
    }
    const extracted = extractIntentsFromJsonl(
      tool,
      sessionId,
      basename(filePath),
      raw
    );
    if (extracted.candidates.length > 0) {
      sessions.push({
        ...extracted.session,
        cwd: extracted.session.cwd.replaceAll(LOCAL_HOME_RE, "~"),
        sourcePath: `${tool}:${sessionId}`,
      });
      for (const c of extracted.candidates) {
        candidates.push({ ...c, sourceFile: `${tool}:${sessionId}` });
      }
    }
  };

  if (
    options.antigravityBrainDir !== undefined &&
    existsSync(options.antigravityBrainDir)
  ) {
    let scanned = 0;
    for (const convId of readdirSync(options.antigravityBrainDir)
      .sort()
      .reverse()) {
      if (scanned >= limit) {
        break;
      }
      const logPath = join(
        options.antigravityBrainDir,
        convId,
        ".system_generated",
        "logs",
        "transcript.jsonl"
      );
      if (existsSync(logPath)) {
        ingestFile("antigravity", logPath, `ag:${convId.slice(0, 8)}`);
        scanned += 1;
      }
    }
  }

  if (
    options.claudeProjectsDir !== undefined &&
    existsSync(options.claudeProjectsDir)
  ) {
    for (const proj of readdirSync(options.claudeProjectsDir).sort()) {
      if (!proj.toLowerCase().includes(filter)) {
        continue;
      }
      for (const file of walkJsonlFiles(
        join(options.claudeProjectsDir, proj),
        limit
      )) {
        ingestFile(
          "claude-code",
          file,
          `cc:${basename(file, ".jsonl").slice(0, 8)}`
        );
      }
    }
  }

  if (
    options.codexSessionsDir !== undefined &&
    existsSync(options.codexSessionsDir)
  ) {
    for (const file of walkJsonlFiles(options.codexSessionsDir, limit)) {
      ingestFile("codex", file, `cx:${basename(file, ".jsonl").slice(-12)}`);
    }
  }

  return { candidates, sessions, scope: "sample" };
};
