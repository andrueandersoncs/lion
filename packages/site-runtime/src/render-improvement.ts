// Generated from specs/site-runtime/render-improvement.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Read-only improvement/notes/*.json loader and DOM-free @lionlang/ui/ssr static HTML renderer for docs/improvement.html.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isBetterMetricValue is strictly irreflexive for both higher and lower score directions (proved: true, proof/valid?: true)
 * - [prove] isBetterMetricValue agrees with strict order for higher and lower directions (proved: true, proof/valid?: true)
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildStaticPageHtml, escapeHtml, escapeHtmlAttr, renderUiToHtml } from "@lionlang/ui/ssr";
import { GITHUB_REPO_URL, renderSiteFooter, renderSiteNav } from "./site-catalog.ts";

export interface ImprovementScoreSummary {
  readonly bestSource?: string;
  readonly bestValue?: number | string;
  readonly better: "higher" | "lower";
  readonly firstSource?: string;
  readonly firstValue?: number | string;
  readonly key: string;
  readonly label: string;
  readonly latestSource?: string;
  readonly latestValue?: number | string;
  readonly observationCount: number;
  readonly requiresCount: number;
}

export interface ImprovementDirection {
  readonly addresses: readonly string[];
  readonly beliefCount: number;
  readonly id: string;
  readonly needsCount: number;
  readonly noteFile: string;
  readonly observationNotes: number;
  readonly patience?: number;
  readonly statement: string;
}

export interface ImprovementProblem {
  readonly id: string;
  readonly noteFile: string;
  readonly questionLabel: string;
  readonly statement: string;
  readonly targetValue: string;
}

export interface ImprovementBelief {
  readonly id: string;
  readonly noteFile: string;
  readonly predictsCount: number;
  readonly statement: string;
  readonly tries?: string;
}

export interface ImprovementNoteSummary {
  readonly beliefCount: number;
  readonly directionCount: number;
  readonly file: string;
  readonly highlights: readonly string[];
  readonly id: string;
  readonly kinds: readonly string[];
  readonly observationCount: number;
  readonly order: number;
  readonly problemCount: number;
  readonly scoreCount: number;
  readonly title: string;
  readonly tries: readonly string[];
}

export interface ImprovementRecord {
  readonly beliefs: readonly ImprovementBelief[];
  readonly directions: readonly ImprovementDirection[];
  readonly notes: readonly ImprovementNoteSummary[];
  readonly problems: readonly ImprovementProblem[];
  readonly scores: readonly ImprovementScoreSummary[];
  readonly totalObservations: number;
}

interface MutableScoreEntry {
  bestSource?: string;
  bestValue?: number | string;
  readonly better: "higher" | "lower";
  firstSource?: string;
  firstValue?: number | string;
  readonly key: string;
  readonly label: string;
  latestSource?: string;
  latestValue?: number | string;
  observationCount: number;
  readonly requiresCount: number;
}

interface MutableDirectionEntry {
  readonly addresses: readonly string[];
  beliefCount: number;
  readonly id: string;
  readonly needsCount: number;
  readonly noteFile: string;
  observationNotes: number;
  readonly patience?: number;
  readonly statement: string;
}

export const IMPROVEMENT_SITE_ORIGIN = "https://lionlang.dev";

const LEADING_ORDER_RE = /^(\d+)/;

const LEADING_PREFIX_RE = /^\d+-/;

const IMPROVEMENT_CSS = ".imp-page { min-height: 100vh; display: flex; flex-direction: column; }\n.imp-main { flex: 1; width: 100%; max-width: 1040px; margin: 0 auto; padding: 6.5rem 1.5rem 5rem; }\n.imp-hero { margin-bottom: 2.25rem; padding-bottom: 1.75rem; border-bottom: 1px solid var(--border); }\n.imp-kicker { display: inline-flex; align-items: center; gap: 0.45rem; font-family: var(--font-mono); font-size: 0.78rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-bright); background: var(--accent-muted); border: 1px solid rgba(245, 158, 11, 0.28); border-radius: 999px; padding: 0.24rem 0.75rem; margin-bottom: 1rem; }\n.imp-title { font-size: clamp(1.95rem, 4.4vw, 3rem); font-weight: 800; line-height: 1.12; letter-spacing: -0.03em; color: var(--foreground); margin-bottom: 1rem; overflow-wrap: anywhere; }\n.imp-lead { font-size: 1.04rem; line-height: 1.7; color: var(--muted); max-width: 72ch; }\n.imp-lead p { margin: 0 0 0.75rem; overflow-wrap: anywhere; }\n.imp-lead p:last-child { margin-bottom: 0; }\n.imp-lead code { font-family: var(--font-mono); font-size: 0.9em; color: var(--foreground); background: rgba(255, 255, 255, 0.06); padding: 0.1rem 0.35rem; border-radius: 4px; overflow-wrap: anywhere; }\n.imp-jump { display: flex; flex-wrap: wrap; gap: 0.55rem; margin-top: 1.35rem; }\n.imp-jump a { display: inline-flex; align-items: center; gap: 0.35rem; font-family: var(--font-mono); font-size: 0.8rem; font-weight: 600; padding: 0.38rem 0.8rem; border-radius: 999px; border: 1px solid var(--border-strong); background: var(--card-solid); color: var(--foreground); text-decoration: none; transition: border-color 0.2s, color 0.2s; }\n.imp-jump a:hover { border-color: var(--accent); color: var(--accent-bright); }\n.imp-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0.85rem; margin: 1.75rem 0 2.5rem; }\n.imp-metric { padding: 1rem 1.1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--card-solid); min-width: 0; }\n.imp-metric-value { font-family: var(--font-mono); font-size: clamp(1.25rem, 2.2vw, 1.55rem); font-weight: 700; color: var(--accent-bright); line-height: 1.15; margin-bottom: 0.28rem; }\n.imp-metric-label { font-size: 0.84rem; font-weight: 600; color: var(--foreground); }\n.imp-metric-note { font-size: 0.76rem; color: var(--muted); margin-top: 0.2rem; line-height: 1.4; }\n.imp-section { margin-top: 2.75rem; scroll-margin-top: 5.5rem; }\n.imp-section-head { margin-bottom: 1.1rem; }\n.imp-section-head h2 { font-size: 1.5rem; font-weight: 700; line-height: 1.25; letter-spacing: -0.02em; color: var(--foreground); margin-bottom: 0.35rem; }\n.imp-section-head p { font-size: 0.94rem; color: var(--muted); line-height: 1.6; margin: 0; }\n.imp-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--card-solid); }\n.imp-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; text-align: left; }\n.imp-table th, .imp-table td { padding: 0.7rem 0.85rem; border-bottom: 1px solid var(--border); vertical-align: top; }\n.imp-table th { font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); background: rgba(255, 255, 255, 0.025); white-space: nowrap; }\n.imp-table tr:last-child td { border-bottom: none; }\n.imp-table td { overflow-wrap: anywhere; }\n.imp-mono { font-family: var(--font-mono); font-size: 0.83rem; }\n.imp-badge { display: inline-flex; align-items: center; max-width: 100%; font-family: var(--font-mono); font-size: 0.72rem; font-weight: 600; padding: 0.14rem 0.52rem; border-radius: 999px; border: 1px solid var(--border-strong); color: var(--muted); background: rgba(255, 255, 255, 0.04); white-space: normal; overflow-wrap: anywhere; }\n.imp-badge-up { color: #34d399; border-color: rgba(52, 211, 153, 0.35); background: rgba(52, 211, 153, 0.08); }\n.imp-badge-down { color: var(--accent-bright); border-color: rgba(245, 158, 11, 0.32); background: rgba(245, 158, 11, 0.08); }\n.imp-badge-kind { color: #93c5fd; border-color: rgba(147, 197, 253, 0.28); background: rgba(147, 197, 253, 0.08); }\n.imp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; }\n.imp-card { padding: 1.25rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card); min-width: 0; display: flex; flex-direction: column; gap: 0.55rem; }\n.imp-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.4rem; }\n.imp-card-id { font-family: var(--font-mono); font-size: 0.84rem; font-weight: 700; color: var(--accent-bright); overflow-wrap: anywhere; }\n.imp-card-title { font-size: 1.02rem; font-weight: 700; color: var(--foreground); margin: 0; overflow-wrap: anywhere; }\n.imp-card-body { font-size: 0.91rem; line-height: 1.6; color: #d4d4d8; margin: 0; overflow-wrap: anywhere; }\n.imp-card-meta { display: flex; flex-wrap: wrap; gap: 0.4rem; font-family: var(--font-mono); font-size: 0.74rem; color: var(--muted); }\n.imp-notes-list { display: grid; gap: 0.85rem; }\n.imp-note-highlights { margin: 0.2rem 0 0; padding-left: 1.15rem; display: grid; gap: 0.28rem; font-size: 0.84rem; color: var(--muted); }\n.imp-note-highlights li { overflow-wrap: anywhere; }\n.imp-subhead { font-size: 1.12rem; font-weight: 700; color: var(--foreground); margin: 1.65rem 0 0.75rem; }\n.imp-page .footer-bottom a { color: var(--accent-bright); text-decoration: none; }\n.imp-page .footer-bottom a:hover { text-decoration: underline; }\n@media (max-width: 640px) {\n  .imp-main { padding: 5.5rem 1rem 3.5rem; }\n  .imp-grid { grid-template-columns: 1fr; }\n  .imp-card { padding: 1rem; }\n  .imp-table th, .imp-table td { padding: 0.55rem 0.6rem; font-size: 0.82rem; }\n}";

/** Returns true iff candidate strictly improves on incumbent under the declared score direction ("higher" or "lower"). */
export const isBetterMetricValue = (better: string, candidate: number, incumbent: number): boolean =>
  better === "higher" ? (candidate > incumbent) : (candidate < incumbent);

const improvementAssetHref = (file: string, version?: string): string => {
  const suffix = version && (version.length > 0) ? `?v=${encodeURIComponent(version)}` : "";
  return `${file}${suffix}`;
};

/** Extracts the leading natural note sequence number from an improvement note filename, defaulting to 999999. */
export const extractNoteOrder = (fileName: string): number => {
  const matched = fileName.match(LEADING_ORDER_RE);
  return matched && matched[1] ? Number(matched[1]) : 999_999;
};

const humanizeNoteId = (noteId: string): string => {
  const stripped = noteId.replace(LEADING_PREFIX_RE, "");
  const parts = (stripped.split("-")).filter(((p) => p.length > 0));
  if (parts.length === 0) {
    return noteId;
  }
  return (parts.map(((word) => `${(word.slice(0, 1)).toUpperCase()}${word.slice(1)}`))).join(" ");
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  ((typeof value) === "object") && (value !== null) && !(Array.isArray(value));

/** Produces a key-order-independent canonical string key for an improvement question object. */
export const canonicalQuestionKey = (question: unknown): string => {
  if (!(isPlainRecord(question))) {
    return String(question);
  }
  const keys = (Object.keys(question)).sort();
  const pairs = keys.map(((k) => [k, question[k]]));
  return JSON.stringify(pairs);
};

/** Formats a structured improvement question record into a concise human-readable label. */
export const formatQuestionLabel = (question: unknown): string => {
  if (!(isPlainRecord(question))) {
    return String(question);
  }
  const entries = (Object.entries(question)).sort(((a, b) => a[0].localeCompare(b[0])));
  return (entries.map(((entry) => `${entry[0]}: ${String(entry[1])}`))).join(" · ");
};

const formatMetricValue = (value: unknown): string => {
  if (value === undefined) {
    return "—";
  }
  if ((typeof value) === "number") {
    return String(value);
  }
  if ((typeof value) === "string") {
    return value;
  }
  return JSON.stringify(value);
};

/** Loads a read-only summary of improvement/notes/*.json without touching the isolated pinned-CLI judge. */
export const loadImprovementRecord = (repoRoot: string): ImprovementRecord => {
  const notesDir = join(repoRoot, "improvement/notes");
  if (!(existsSync(notesDir))) {
    return { "beliefs": [], "directions": [], "notes": [], "problems": [], "scores": [], "totalObservations": 0 };
  }
  const files = ((readdirSync(notesDir)).filter(((f) => f.endsWith(".json")))).sort(((a, b) => {
  const diff = extractNoteOrder(a) - extractNoteOrder(b);
  return diff !== 0 ? diff : a.localeCompare(b);
}));
  const scoreMap = new Map() as Map<string, MutableScoreEntry>;
  const directionMap = new Map() as Map<string, MutableDirectionEntry>;
  const problems = [] as ImprovementProblem[];
  const beliefs = [] as ImprovementBelief[];
  const notes = [] as ImprovementNoteSummary[];
  let totalObservations = 0;
  for (const file of files) {
    {
      let parsed = undefined as unknown;
      try {
        {
          parsed = JSON.parse(readFileSync(join(notesDir, file), "utf8"));
        }
      } catch (_err) {
        {
          continue;
        }
      }
      if (!(isPlainRecord(parsed))) {
        continue;
      }
      const id = file.slice(0, -5);
      const order = extractNoteOrder(file);
      const rawScores = Array.isArray(parsed.scores) ? (parsed.scores as readonly unknown[]) : [];
      const rawProblems = Array.isArray(parsed.problems) ? (parsed.problems as readonly unknown[]) : [];
      const rawDirections = Array.isArray(parsed.directions) ? (parsed.directions as readonly unknown[]) : [];
      const rawBeliefs = Array.isArray(parsed.beliefs) ? (parsed.beliefs as readonly unknown[]) : [];
      const rawObservations = Array.isArray(parsed.observations) ? (parsed.observations as readonly unknown[]) : [];
      const kinds = [] as string[];
      const highlights = [] as string[];
      const triesSet = new Set() as Set<string>;
      if (rawScores.length > 0) {
        kinds.push("scores");
      }
      if (rawProblems.length > 0) {
        kinds.push("problems");
      }
      if (rawDirections.length > 0) {
        kinds.push("directions");
      }
      if (rawBeliefs.length > 0) {
        kinds.push("beliefs");
      }
      if (rawObservations.length > 0) {
        kinds.push("observations");
      }
      for (const item of rawScores) {
        {
          if (!(isPlainRecord(item))) {
            continue;
          }
          const key = canonicalQuestionKey(item.question);
          if (!(scoreMap.has(key))) {
            {
              const better = item.better === "higher" ? ("higher" as "higher" | "lower") : ("lower" as "higher" | "lower");
              const requiresCount = Array.isArray(item.requires) ? ((item.requires as readonly unknown[])).length : 0;
              scoreMap.set(key, { better, key, "label": formatQuestionLabel(item.question), "observationCount": 0, requiresCount });
            }
          }
        }
      }
      for (const item of rawProblems) {
        {
          if (!(isPlainRecord(item))) {
            continue;
          }
          const pid = (typeof item.id) === "string" ? (item.id as string) : id;
          const stmt = (typeof item.statement) === "string" ? (item.statement as string) : "";
          problems.push({ "id": pid, "noteFile": file, "questionLabel": formatQuestionLabel(item.question), "statement": stmt, "targetValue": formatMetricValue(item.value) });
          if ((highlights.length < 3) && (stmt.length > 0)) {
            highlights.push(`Problem ${pid}: ${stmt}`);
          }
        }
      }
      for (const item of rawDirections) {
        {
          if (!(isPlainRecord(item))) {
            continue;
          }
          const did = (typeof item.id) === "string" ? (item.id as string) : id;
          const stmt = (typeof item.statement) === "string" ? (item.statement as string) : "";
          const addresses = Array.isArray(item.addresses) ? ((item.addresses as readonly unknown[])).map(((a) => String(a))) : [];
          const needsCount = Array.isArray(item.needs) ? ((item.needs as readonly unknown[])).length : 0;
          const patience = (typeof item.patience) === "number" ? (item.patience as number) : undefined;
          if (!(directionMap.has(did))) {
            directionMap.set(did, { addresses, "beliefCount": 0, "id": did, needsCount, "noteFile": file, "observationNotes": 0, ...((patience !== undefined ? { patience } : {  })), "statement": stmt });
          }
          if ((highlights.length < 3) && (stmt.length > 0)) {
            highlights.push(`Direction ${did}: ${stmt}`);
          }
        }
      }
      for (const item of rawBeliefs) {
        {
          if (!(isPlainRecord(item))) {
            continue;
          }
          const bid = (typeof item.id) === "string" ? (item.id as string) : id;
          const stmt = (typeof item.statement) === "string" ? (item.statement as string) : "";
          const tries = (typeof item.tries) === "string" ? (item.tries as string) : undefined;
          const predictsCount = Array.isArray(item.predicts) ? ((item.predicts as readonly unknown[])).length : 0;
          beliefs.push({ "id": bid, "noteFile": file, predictsCount, "statement": stmt, ...((tries !== undefined ? { tries } : {  })) });
          if (tries) {
            {
              triesSet.add(tries);
              const dir = directionMap.get(tries);
              if (dir) {
                dir.beliefCount = dir.beliefCount + 1;
              }
            }
          }
          if ((highlights.length < 3) && (stmt.length > 0)) {
            highlights.push(stmt);
          }
        }
      }
      const obsTriesInNote = new Set() as Set<string>;
      for (const item of rawObservations) {
        {
          if (!(isPlainRecord(item))) {
            continue;
          }
          totalObservations += 1;
          const tries = (typeof item.tries) === "string" ? (item.tries as string) : undefined;
          if (tries) {
            {
              triesSet.add(tries);
              obsTriesInNote.add(tries);
            }
          }
          const key = canonicalQuestionKey(item.question);
          const score = scoreMap.get(key);
          const src = (typeof item.source) === "string" ? (item.source as string) : id;
          const val = item.value;
          if (score && (((typeof val) === "number") || ((typeof val) === "string"))) {
            {
              const typedVal = val as number | string;
              score.observationCount = score.observationCount + 1;
              if (score.firstValue === undefined) {
                {
                  score.firstValue = typedVal;
                  score.firstSource = src;
                }
              }
              score.latestValue = typedVal;
              score.latestSource = src;
              if ((typeof typedVal) === "number") {
                {
                  if (((typeof score.bestValue) !== "number") || isBetterMetricValue(score.better, typedVal, (score.bestValue as number))) {
                    {
                      score.bestValue = typedVal;
                      score.bestSource = src;
                    }
                  }
                }
              }
              if (highlights.length < 3) {
                highlights.push(`${score.label} = ${formatMetricValue(typedVal)}`);
              }
            }
          }
        }
      }
      for (const tried of obsTriesInNote) {
        {
          const dir = directionMap.get(tried);
          if (dir) {
            dir.observationNotes = dir.observationNotes + 1;
          }
        }
      }
      notes.push({ "beliefCount": rawBeliefs.length, "directionCount": rawDirections.length, file, highlights, id, kinds, "observationCount": rawObservations.length, order, "problemCount": rawProblems.length, "scoreCount": rawScores.length, "title": humanizeNoteId(id), "tries": ([...(triesSet)]).sort() });
    }
  }
  return { "beliefs": ([...(beliefs)]).reverse(), "directions": [...(directionMap.values())], "notes": ([...(notes)]).reverse(), problems, "scores": [...(scoreMap.values())], totalObservations };
};

const renderScoreRowHtml = (score: ImprovementScoreSummary): string => {
  const dirClass = score.better === "higher" ? "imp-badge imp-badge-up" : "imp-badge imp-badge-down";
  const dirText = score.better === "higher" ? "higher ↑" : "lower ↓";
  const latestMeta = score.latestSource ? ` (${escapeHtml(score.latestSource)})` : "";
  return `<tr><td>${escapeHtml(score.label)}</td><td><span class="${dirClass}">${dirText}</span></td><td class="imp-mono">${escapeHtml(formatMetricValue(score.firstValue))}</td><td class="imp-mono">${escapeHtml(formatMetricValue(score.bestValue))}</td><td class="imp-mono">${escapeHtml(formatMetricValue(score.latestValue))}${latestMeta}</td><td class="imp-mono">${score.observationCount}</td></tr>`;
};

const renderDirectionCardHtml = (direction: ImprovementDirection): string => {
  const addrBadges = (direction.addresses.map(((a) => `<span class="imp-badge imp-badge-down">fixes ${escapeHtml(a)}</span>`))).join(" ");
  const patienceTag = direction.patience !== undefined ? `<span class="imp-badge">patience ${direction.patience}</span>` : "";
  const needsTag = direction.needsCount > 0 ? `<span class="imp-badge">needs ${direction.needsCount} approval</span>` : "";
  return `<article class="imp-card">\n  <div class="imp-card-head"><span class="imp-card-id">${escapeHtml(direction.id)}</span><span class="imp-badge">${escapeHtml(direction.noteFile)}</span></div>\n  <p class="imp-card-body">${escapeHtml(direction.statement)}</p>\n  <div class="imp-card-meta"><span class="imp-badge imp-badge-kind">${direction.beliefCount} beliefs</span><span class="imp-badge imp-badge-up">${direction.observationNotes} runs</span>${patienceTag}${needsTag}${addrBadges}</div>\n</article>`;
};

const renderNoteCardHtml = (note: ImprovementNoteSummary): string => {
  const kindBadges = (note.kinds.map(((k) => `<span class="imp-badge imp-badge-kind">${escapeHtml(k)}</span>`))).join(" ");
  const triesBadges = (note.tries.map(((t) => `<span class="imp-badge imp-badge-down">tries ${escapeHtml(t)}</span>`))).join(" ");
  const counts = [] as string[];
  if (note.observationCount > 0) {
    counts.push(`${note.observationCount} observations`);
  }
  if (note.beliefCount > 0) {
    counts.push(`${note.beliefCount} beliefs`);
  }
  if (note.scoreCount > 0) {
    counts.push(`${note.scoreCount} scores`);
  }
  if (note.directionCount > 0) {
    counts.push(`${note.directionCount} directions`);
  }
  if (note.problemCount > 0) {
    counts.push(`${note.problemCount} problems`);
  }
  const highlightsHtml = note.highlights.length > 0 ? `\n  <ul class="imp-note-highlights">${(note.highlights.map(((h) => `<li>${escapeHtml(h)}</li>`))).join("")}</ul>` : "";
  const orderBadge = note.order < 999_999 ? `#${note.order}` : "note";
  return `<article class="imp-card" id="note-${escapeHtmlAttr(note.id)}">\n  <div class="imp-card-head"><h3 class="imp-card-title">${escapeHtml(orderBadge)} · ${escapeHtml(note.title)}</h3><span class="imp-badge">${escapeHtml(note.file)}</span></div>\n  <div class="imp-card-meta">${kindBadges}${triesBadges}${(counts.map(((c) => `<span class="imp-badge">${escapeHtml(c)}</span>`))).join(" ")}</div>${highlightsHtml}\n</article>`;
};

/** Renders docs/improvement.html from an ImprovementRecord using DOM-free @lionlang/ui/ssr buildStaticPageHtml and renderUiToHtml. */
export const renderImprovementHtml = (record: ImprovementRecord, version?: string): string => {
  const canonicalUrl = `${IMPROVEMENT_SITE_ORIGIN}/improvement.html`;
  const description = `Lion self-improvement experiment record: ${record.notes.length} declarative notes, ${record.scores.length} tracked scores, ${record.directions.length} directions, and ${record.totalObservations} empirical observations judged on an isolated pinned Lion CLI and rendered DOM-free via @lionlang/ui/ssr.`;
  const leadHtml = renderUiToHtml({ "$ui": "prose", "children": [], "props": { "inline": true, "text": ["Every experiment on Lion is recorded before and after running in `improvement/notes/*.json`: pre-run beliefs state what a change is expected to move, and `bun run loop observe` logs real scoreboard outputs under strict invariants.", "The record is judged by an isolated pinned Lion CLI (`@lionlang/cli@0.14.0`), never by the branch under test. This page is generated read-only via DOM-free `@lionlang/ui/ssr` (`buildStaticPageHtml`)."] } }, { "unstyled": true });
  const scoreRows = record.scores.length === 0 ? "<tr><td colspan=\"6\">No scores recorded yet.</td></tr>" : (record.scores.map(((s) => renderScoreRowHtml(s)))).join("\n");
  const directionCards = record.directions.length === 0 ? "<p class=\"imp-card-body\">No directions recorded yet.</p>" : (record.directions.map(((d) => renderDirectionCardHtml(d)))).join("\n");
  const problemRows = record.problems.length === 0 ? "<tr><td colspan=\"4\">No problems recorded yet.</td></tr>" : (record.problems.map(((p) => `<tr><td class="imp-mono">${escapeHtml(p.id)}</td><td>${escapeHtml(p.statement)}</td><td class="imp-mono">${escapeHtml(p.questionLabel)} = ${escapeHtml(p.targetValue)}</td><td class="imp-mono">${escapeHtml(p.noteFile)}</td></tr>`))).join("\n");
  const beliefCards = record.beliefs.length === 0 ? "<p class=\"imp-card-body\">No pre-experiment beliefs recorded yet.</p>" : (record.beliefs.map(((b) => {
  const triesBadge = b.tries ? `<span class="imp-badge imp-badge-down">tries ${escapeHtml(b.tries)}</span>` : "";
  return `<article class="imp-card">\n  <div class="imp-card-head"><span class="imp-card-id">${escapeHtml(b.id)}</span><span class="imp-badge">${escapeHtml(b.noteFile)}</span></div>\n  <p class="imp-card-body">${escapeHtml(b.statement)}</p>\n  <div class="imp-card-meta">${triesBadge}<span class="imp-badge imp-badge-kind">${b.predictsCount} predictions</span></div>\n</article>`;
}))).join("\n");
  const noteCards = record.notes.length === 0 ? "<p class=\"imp-card-body\">No improvement notes found.</p>" : (record.notes.map(((n) => renderNoteCardHtml(n)))).join("\n");
  const footerHtml = renderSiteFooter({ "basePrefix": "", "bottomHtml": `Lion is released under the MIT License. Rendered read-only from <a href="${GITHUB_REPO_URL}/tree/main/improvement/notes" target="_blank" rel="noopener">improvement/notes/</a> via DOM-free <code>@lionlang/ui/ssr</code> and <code>bun run docs</code>.`, "variant": "blog" });
  const bodyHtml = `      <header class="imp-hero">\n        <span class="imp-kicker">Lion Improvement Record</span>\n        <h1 class="imp-title">Self-Improvement Experiments &amp; Scoreboard</h1>\n        <div class="imp-lead">${leadHtml}</div>\n        <nav class="imp-jump" aria-label="Improvement sections">\n          <a href="#scoreboard">Scoreboard (${record.scores.length})</a>\n          <a href="#directions">Directions (${record.directions.length})</a>\n          <a href="#beliefs">Pre-Run Beliefs (${record.beliefs.length})</a>\n          <a href="#notes">All Notes (${record.notes.length})</a>\n        </nav>\n      </header>\n      <section class="imp-metrics" aria-label="Improvement record summary">\n        <div class="imp-metric"><div class="imp-metric-value">${record.notes.length}</div><div class="imp-metric-label">Notes</div><div class="imp-metric-note">Read-only JSON records in improvement/notes/</div></div>\n        <div class="imp-metric"><div class="imp-metric-value">${record.scores.length}</div><div class="imp-metric-label">Tracked Scores</div><div class="imp-metric-note">Capability, complexity, latency &amp; hygiene</div></div>\n        <div class="imp-metric"><div class="imp-metric-value">${record.directions.length}</div><div class="imp-metric-label">Directions</div><div class="imp-metric-note">${record.problems.length} tracked problem statements</div></div>\n        <div class="imp-metric"><div class="imp-metric-value">${record.beliefs.length}</div><div class="imp-metric-label">Pre-Run Beliefs</div><div class="imp-metric-note">Predictions stated before running checks</div></div>\n        <div class="imp-metric"><div class="imp-metric-value">${record.totalObservations}</div><div class="imp-metric-label">Observations</div><div class="imp-metric-note">Quoted measurements from bun run loop observe</div></div>\n      </section>\n      <section class="imp-section" id="scoreboard" aria-labelledby="scoreboard-heading">\n        <div class="imp-section-head">\n          <h2 id="scoreboard-heading">Scoreboard</h2>\n          <p>First, best, and latest observed measurements for every tracked score declared in <code>improvement/notes/</code>.</p>\n        </div>\n        <div class="imp-table-wrap">\n          <table class="imp-table">\n            <thead><tr><th>Score</th><th>Better</th><th>First</th><th>Best</th><th>Latest</th><th>Obs</th></tr></thead>\n            <tbody>\n${scoreRows}\n            </tbody>\n          </table>\n        </div>\n      </section>\n      <section class="imp-section" id="directions" aria-labelledby="directions-heading">\n        <div class="imp-section-head">\n          <h2 id="directions-heading">Directions &amp; Tracked Problems</h2>\n          <p>Candidate engineering directions and the concrete metric problems they target.</p>\n        </div>\n        <div class="imp-grid">\n${directionCards}\n        </div>\n        <h3 class="imp-subhead" id="problems">Tracked Problems</h3>\n        <div class="imp-table-wrap">\n          <table class="imp-table">\n            <thead><tr><th>ID</th><th>Problem Statement</th><th>Metric Target</th><th>Note</th></tr></thead>\n            <tbody>\n${problemRows}\n            </tbody>\n          </table>\n        </div>\n      </section>\n      <section class="imp-section" id="beliefs" aria-labelledby="beliefs-heading">\n        <div class="imp-section-head">\n          <h2 id="beliefs-heading">Pre-Run Beliefs &amp; Predictions</h2>\n          <p>Falsifiable hypotheses committed before running the experiment scoreboard (newest first).</p>\n        </div>\n        <div class="imp-grid">\n${beliefCards}\n        </div>\n      </section>\n      <section class="imp-section" id="notes" aria-labelledby="notes-heading">\n        <div class="imp-section-head">\n          <h2 id="notes-heading">Experiment Notes Timeline</h2>\n          <p>Every JSON record in <code>improvement/notes/</code> in reverse sequence order.</p>\n        </div>\n        <div class="imp-notes-list">\n${noteCards}\n        </div>\n      </section>`;
  return buildStaticPageHtml({ "body": bodyHtml, "bodyClass": "imp-page", footerHtml, "generatedComment": "Generated from Lion improvement/notes/ by `bun run docs` via @lionlang/ui/ssr buildStaticPageHtml. Edit `improvement/notes/` via `bun run loop`, not this file.", "inlineCss": IMPROVEMENT_CSS, "mainClass": "imp-main", "mainId": "top", "meta": { "alternateLlmsHref": "llms.txt", canonicalUrl, description, "ogDescription": description, "ogSiteName": "Lion", "ogTitle": "Improvement Record — Lion", "ogType": "website", "ogUrl": canonicalUrl, "themeColor": "#09090b", "twitterCard": "summary_large_image", "twitterDescription": description, "twitterTitle": "Improvement Record — Lion" }, "navHtml": renderSiteNav({ "page": "improvement", "scrolled": true }), "preambleHtml": "    <div class=\"vignette\" aria-hidden=\"true\"></div>", "preconnectFonts": true, "scripts": [{ "src": improvementAssetHref("script.js", version), "type": "module" }], "stylesheets": [improvementAssetHref("styles.css", version)], "title": "Improvement Record — Lion" });
};
