/**
 * Types, canonical 5-in-1 demo sources, HTTP snapshot fetchers, and local BM25
 * ontology helpers for `@lionlang/repl`'s Live Lion Server integration.
 */

import type { ProgramSchemaMode } from "@lionlang/core";
import {
  type CalmReport,
  type CommitDiff,
  LionClient,
  LionClientError,
  type LionMerkleResult,
  type LionWatchEvent,
} from "@lionlang/server/client";
import { LexicalIndex } from "@lionlang/ui/search";

export interface LiveServerConfig {
  readonly authToken: string;
  readonly baseUrl: string;
}

export interface LiveRelationSummary {
  readonly arity: number;
  readonly facts: number;
  readonly name: string;
  readonly schemas: readonly unknown[];
}

export interface OntologySearchHit {
  readonly arity: number;
  readonly facts: number;
  readonly name: string;
  readonly score: number;
}

export interface AnswerabilityReport {
  readonly answerable: boolean;
  readonly coverage: number;
  readonly matchedRelations: readonly string[];
  readonly missing: readonly string[];
}

export interface LiveJoinHop {
  readonly from: string;
  readonly fromCol: number;
  readonly sharedSchema: string;
  readonly to: string;
  readonly toCol: number;
}

export interface LiveJoinPathResult {
  readonly found: boolean;
  readonly from: string;
  readonly path: readonly LiveJoinHop[];
  readonly to: string;
}

export interface LiveProllySyncSummary {
  readonly mergedFacts: number;
  readonly peerUrl: string;
  readonly revision: number;
  readonly timestamp: number;
}

export interface LiveServerSnapshot {
  readonly branch: string;
  readonly branches: readonly string[];
  readonly calm: CalmReport;
  readonly headCommitId: string | null;
  readonly merkle: LionMerkleResult;
  readonly mode: string;
  readonly relations: readonly LiveRelationSummary[];
  readonly revision: number;
  readonly rules: number;
  readonly totalFacts: number;
}

export interface LiveExecutionResult {
  readonly branch: string;
  readonly changed?: boolean;
  readonly kind: "check" | "commit" | "eval";
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly timestamp: number;
  readonly value: unknown;
}

export interface LiveWatchEntry {
  readonly event: LionWatchEvent;
  readonly id: number;
  readonly receivedAt: number;
}

export type LiveConnectionStatus =
  | "connected"
  | "connecting"
  | "disconnected"
  | "error";

export interface LiveServerStateSnapshot {
  readonly answerability: AnswerabilityReport | null;
  readonly branch: string;
  readonly busy: boolean;
  readonly config: LiveServerConfig;
  readonly error: string | null;
  readonly joinPathResult: LiveJoinPathResult | null;
  readonly lastResult: LiveExecutionResult | null;
  readonly ontologyHits: readonly OntologySearchHit[];
  readonly prollyDiff: CommitDiff | null;
  readonly prollyDiffLabel: string | null;
  readonly prollySyncSummary: LiveProllySyncSummary | null;
  readonly schemaMode: ProgramSchemaMode;
  readonly schemaText: string | null;
  readonly snapshot: LiveServerSnapshot | null;
  readonly status: LiveConnectionStatus;
  readonly watchError: string | null;
  readonly watchEvents: readonly LiveWatchEntry[];
  readonly watching: boolean;
  readonly watchQueryText: string;
}

export interface LiveServerController extends LiveServerStateSnapshot {
  readonly branchAction: (
    action: "delete" | "fork" | "merge",
    name: string
  ) => Promise<void>;
  readonly checkAnswerableOnServer: (
    question: string
  ) => Promise<AnswerabilityReport>;
  readonly checkOnServer: (sourceText: string) => Promise<LiveExecutionResult>;
  readonly clearWatchEvents: () => void;
  readonly commitOnServer: (sourceText: string) => Promise<LiveExecutionResult>;
  readonly connect: (override?: Partial<LiveServerConfig>) => Promise<void>;
  readonly diffAgainstBranch: (targetBranch: string) => Promise<CommitDiff>;
  readonly diffAgainstPeer: (peerUrl: string) => Promise<CommitDiff>;
  readonly disconnect: () => void;
  readonly dispose: () => void;
  readonly evalOnServer: (sourceText: string) => Promise<LiveExecutionResult>;
  readonly fetchSchemaOnServer: (mode: ProgramSchemaMode) => Promise<string>;
  readonly findJoinPathOnServer: (
    from: string,
    to: string
  ) => Promise<LiveJoinPathResult>;
  readonly getState: () => LiveServerStateSnapshot;
  readonly refresh: (targetBranch?: string) => Promise<void>;
  readonly searchOntologyOnServer: (
    query: string
  ) => Promise<readonly OntologySearchHit[]>;
  readonly setBranch: (nextBranch: string) => Promise<void>;
  readonly setConfig: (patch: Partial<LiveServerConfig>) => void;
  readonly setWatchQueryText: (text: string) => void;
  readonly startWatch: () => void;
  readonly stopWatch: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly syncFromPeer: (peerUrl: string) => Promise<LiveProllySyncSummary>;
}

export const DEFAULT_SERVER_URL = "http://127.0.0.1:4100";

export const DEFAULT_WATCH_QUERY = JSON.stringify(["query", ["win", "?x"]]);

export const LIVE_SERVER_DEMO_SOURCE = `${JSON.stringify(
  [
    "begin",
    ["rel", "move", ["quote", ["str", "str"]]],
    ["rel", "win", ["quote", ["str"]]],
    ["rel", "score", ["quote", ["str", "int"]]],
    ["fact", "move", ["quote", "a"], ["quote", "b"]],
    ["fact", "move", ["quote", "b"], ["quote", "c"]],
    ["fact", "move", ["quote", "d"], ["quote", "d"]],
    ["fact", "score", ["quote", "a"], 10],
    ["fact", "score", ["quote", "b"], 25],
    [
      "rule",
      "r-win",
      ["win", "?x"],
      ["move", "?x", "?y"],
      ["not", ["win", "?y"]],
    ],
    ["query", ["win", "?x"]],
  ],
  null,
  2
)}\n`;

export const LIVE_SERVER_FOLLOWUP_FACT = `${JSON.stringify(
  [
    "begin",
    ["fact", "move", ["quote", "z"], ["quote", "c"]],
    ["query", ["win", "?x"]],
  ],
  null,
  2
)}\n`;

export const ONTOLOGY_DEMO_SOURCE = `${JSON.stringify(
  [
    "begin",
    ["rel", "supplier", ["quote", ["str", "str", "int"]]],
    ["rel", "shipment", ["quote", ["str", "str", "str", "int"]]],
    ["fact", "supplier", ["quote", "s1"], ["quote", "Acme"], 100],
    ["fact", "supplier", ["quote", "s2"], ["quote", "Beacon"], 250],
    [
      "fact",
      "shipment",
      ["quote", "sh1"],
      ["quote", "s1"],
      ["quote", "Shipped"],
      12,
    ],
    [
      "fact",
      "shipment",
      ["quote", "sh2"],
      ["quote", "s1"],
      ["quote", "Pending"],
      8,
    ],
    [
      "fact",
      "shipment",
      ["quote", "sh3"],
      ["quote", "s2"],
      ["quote", "Shipped"],
      20,
    ],
    ["query", ["shipment", "?id", "?s", ["quote", "Shipped"], "?qty"]],
  ],
  null,
  2
)}\n`;

export const parseLionJson = (sourceText: string): unknown => {
  const trimmed = sourceText.trim();
  if (trimmed === "") {
    throw new Error("The editor document is empty.");
  }
  return JSON.parse(trimmed) as unknown;
};

export const formatLiveValue = (value: unknown): string => {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
};

export const formatErrorMessage = (error: unknown): string => {
  if (error instanceof LionClientError) {
    return `${error.tag} (${error.status}): ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
};

export const createLiveServerClient = (
  config: LiveServerConfig,
  fetchFn?: typeof fetch
): LionClient => {
  const baseUrl = config.baseUrl.trim() || DEFAULT_SERVER_URL;
  const authToken = config.authToken.trim();
  return new LionClient({
    ...(authToken === "" ? {} : { authToken }),
    baseUrl,
    ...(fetchFn === undefined ? {} : { fetchFn }),
  });
};

export const fetchServerSnapshot = async (
  client: LionClient,
  branch: string
): Promise<LiveServerSnapshot> => {
  const targetBranch = branch === "main" ? undefined : branch;
  const [inspect, calm, merkle] = await Promise.all([
    client.inspect(targetBranch),
    client.calm(targetBranch),
    client.merkle(targetBranch),
  ]);
  const rawBranches = Array.isArray(inspect.branches)
    ? (inspect.branches as unknown[]).filter(
        (b): b is string => typeof b === "string"
      )
    : [];
  const relations: LiveRelationSummary[] = Array.isArray(inspect.relations)
    ? (inspect.relations as Record<string, unknown>[]).map((r) => ({
        arity: Number(
          r.arity ?? (Array.isArray(r.schemas) ? r.schemas.length : 0)
        ),
        facts: Number(r.facts ?? 0),
        name: String(r.name ?? ""),
        schemas: Array.isArray(r.schemas) ? r.schemas : [],
      }))
    : [];
  return {
    branch,
    branches: ["main", ...rawBranches.filter((b) => b !== "main")],
    calm,
    headCommitId:
      typeof inspect.headCommitId === "string"
        ? inspect.headCommitId
        : merkle.headCommitId,
    merkle,
    mode: typeof inspect.mode === "string" ? inspect.mode : "writer",
    relations,
    revision: Number(inspect.revision ?? merkle.revision ?? 0),
    rules: Number(inspect.rules ?? merkle.ruleCount ?? 0),
    totalFacts: Number(inspect.totalFacts ?? merkle.baseFactCount ?? 0),
  };
};

export const searchRelationsLocally = (
  relations: readonly LiveRelationSummary[],
  query: string
): readonly OntologySearchHit[] => {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === "" || relations.length === 0) {
    return [];
  }
  const byName = new Map(relations.map((r) => [r.name, r]));
  const index = new LexicalIndex({ kind: "identifier", version: 1 });
  for (const r of relations) {
    index.addDocument(
      r.name,
      `${r.name} ${r.schemas.map((s) => JSON.stringify(s)).join(" ")}`.toLowerCase()
    );
  }
  const bm25Hits = index.searchBm25(trimmed, { limit: 12 });
  const hits =
    bm25Hits.length > 0
      ? bm25Hits
      : index.searchFuzzy(trimmed, { fuzziness: 1, limit: 12 });
  return hits.flatMap((hit) => {
    const rel = byName.get(String(hit.id));
    return rel
      ? [
          {
            arity: rel.arity,
            facts: rel.facts,
            name: rel.name,
            score: Math.round(hit.score * 100) / 100,
          },
        ]
      : [];
  });
};

export const gradeAnswerabilityLocally = (
  relations: readonly LiveRelationSummary[],
  question: string
): AnswerabilityReport => {
  const terms = [
    ...new Set(
      question
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((t) => t.length >= 3)
    ),
  ];
  if (terms.length === 0) {
    return {
      answerable: false,
      coverage: 0,
      matchedRelations: [],
      missing: [],
    };
  }
  const matchedRelations = new Set<string>();
  const missing: string[] = [];
  for (const term of terms) {
    const hit = relations.find(
      (r) =>
        r.name.toLowerCase().includes(term) ||
        JSON.stringify(r.schemas).toLowerCase().includes(term)
    );
    if (hit) {
      matchedRelations.add(hit.name);
    } else {
      missing.push(term);
    }
  }
  const coverage = (terms.length - missing.length) / terms.length;
  return {
    answerable: coverage >= 0.5 && matchedRelations.size > 0,
    coverage,
    matchedRelations: [...matchedRelations],
    missing,
  };
};

export const findSchemaJoinPath = (
  relations: readonly LiveRelationSummary[],
  from: string,
  to: string
): LiveJoinPathResult => {
  if (from === to && relations.some((r) => r.name === from)) {
    return { found: true, from, path: [], to };
  }
  const byName = new Map(relations.map((r) => [r.name, r]));
  const a = byName.get(from);
  const b = byName.get(to);
  if (!(a && b)) {
    return { found: false, from, path: [], to };
  }
  for (let i = 0; i < a.schemas.length; i += 1) {
    const sa = JSON.stringify(a.schemas[i]);
    for (let j = 0; j < b.schemas.length; j += 1) {
      if (sa === JSON.stringify(b.schemas[j])) {
        return {
          found: true,
          from,
          path: [{ from, fromCol: i, sharedSchema: sa, to, toCol: j }],
          to,
        };
      }
    }
  }
  return { found: false, from, path: [], to };
};
