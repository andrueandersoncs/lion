import { stringifyWire } from "@lionlang/core/evaluation/wire";
import type { CalmAnalysis } from "@lionlang/core/logic/calm";
import type { ProgramSchemaMode } from "@lionlang/core/logic/json-schema";
import type {
  AnswerabilityReport,
  EmptyFilterDiagnostic,
  ForeignKeyEdge,
  JoinHop,
  OntologySearchHit,
} from "@lionlang/core/logic/ontology";
import type { ProllyRoot } from "@lionlang/core/logic/prolly";
import {
  LionClient,
  LionClientError,
  type LionProllyDiffResult,
  type LionQuorumStatus,
  type LionWatchEvent,
} from "../../../cli/src/client.ts";
import type { OssieBundle } from "../../../cli/src/ossie.ts";

export interface LiveServerConfig {
  readonly authToken: string;
  readonly baseUrl: string;
  readonly tenantId: string;
}

export interface LiveRelationSummary {
  readonly certified?: boolean;
  readonly columns: readonly string[];
  readonly description?: string;
  readonly facts: number;
  readonly name: string;
  readonly references?: Readonly<Record<string, readonly [string, string]>>;
  readonly synonyms?: readonly string[];
}

export interface LiveProllySyncSummary {
  readonly fetchedBlocks: number;
  readonly mergedFacts: number;
  readonly peerUrl: string;
  readonly revision: number;
  readonly roundTrips: number;
  readonly skippedRelations: readonly string[];
  readonly timestamp: number;
}

export interface LiveServerSnapshot {
  readonly branch: string;
  readonly branches: readonly string[];
  readonly calm: CalmAnalysis & { readonly revision: number };
  readonly foreignKeys: readonly ForeignKeyEdge[];
  readonly invariants: number;
  readonly merkle: ProllyRoot & { readonly revision: number };
  readonly mode: string;
  readonly quorum: LionQuorumStatus;
  readonly relations: readonly LiveRelationSummary[];
  readonly revision: number;
  readonly rules: number;
  readonly schemas: readonly string[];
  readonly totalFacts: number;
}

export interface LiveLintWarning {
  readonly at: string;
  readonly warning: string;
}

export interface LiveExecutionResult {
  readonly branch: string;
  readonly changed?: boolean;
  readonly diagnostics?: readonly EmptyFilterDiagnostic[];
  readonly kind: "check" | "commit" | "eval";
  readonly lints?: readonly LiveLintWarning[];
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

export const DEFAULT_SERVER_URL = "http://127.0.0.1:4100";
export const DEFAULT_WATCH_QUERY = JSON.stringify([
  "find",
  "?x",
  ["win", "?x"],
]);

export const LIVE_SERVER_DEMO_SOURCE = `${JSON.stringify(
  [
    "begin",
    ["relation", "move", ["from", "to"]],
    ["relation", "win", ["node"]],
    [
      "relation",
      "score",
      ["player", "points"],
      { key: ["player"], merge: { points: "aggregate/max" } },
    ],
    ["fact", ["move", "a", "b"], ["move", "b", "c"], ["move", "d", "d"]],
    ["fact", ["score", "a", 10], ["score", "b", 25]],
    ["rule", ["win", "?x"], ["move", "?x", "?y"], ["not", ["win", "?y"]]],
    ["find", "?x", ["win", "?x"]],
  ],
  null,
  2
)}\n`;

export const LIVE_SERVER_FOLLOWUP_FACT = `${JSON.stringify(
  ["begin", ["fact", ["move", "z", "c"]], ["find", "?x", ["win", "?x"]]],
  null,
  2
)}\n`;

export const ONTOLOGY_DEMO_SOURCE = `${JSON.stringify(
  [
    "begin",
    [
      "relation",
      "supplier",
      ["id", "name", "budget"],
      {
        certified: true,
        description: "Approved vendor accounts and annual spend caps",
        key: ["id"],
        synonyms: ["vendor", "merchant"],
      },
    ],
    [
      "relation",
      "shipment",
      ["id", "supplier_id", "status", "qty"],
      {
        description: "Outbound freight deliveries per supplier",
        key: ["id"],
        references: { supplier_id: ["supplier", "id"] },
        synonyms: ["delivery", "freight"],
      },
    ],
    [
      "fact",
      ["supplier", "s1", "Acme", 100],
      ["supplier", "s2", "Beacon", 250],
      ["shipment", "sh1", "s1", "Shipped", 12],
      ["shipment", "sh2", "s1", "Pending", 8],
      ["shipment", "sh3", "s2", "Shipped", 20],
    ],
    ["find", "?id", ["shipment", "?id", "?s", "Shipped", "?qty"]],
  ],
  null,
  2
)}\n`;

const STORAGE_URL_KEY = "lion.liveServer.baseUrl";
const STORAGE_TENANT_KEY = "lion.liveServer.tenantId";
const MAX_WATCH_EVENTS = 50;

export const parseLionJson = (sourceText: string): unknown => {
  const trimmed = sourceText.trim();
  if (trimmed === "") {
    throw new Error("The editor document is empty.");
  }
  return JSON.parse(trimmed) as unknown;
};

export const formatLiveValue = (value: unknown): string => {
  try {
    return JSON.stringify(JSON.parse(stringifyWire(value)), null, 2);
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
  const tenantId = config.tenantId.trim();
  return new LionClient({
    ...(authToken === "" ? {} : { authToken }),
    baseUrl,
    ...(fetchFn === undefined ? {} : { fetchFn }),
    ...(tenantId === "" ? {} : { tenantId }),
  });
};

export const fetchServerSnapshot = async (
  client: LionClient,
  branch: string
): Promise<LiveServerSnapshot> => {
  const targetBranch = branch === "main" ? undefined : branch;
  const [inspect, calm, merkle, quorum] = await Promise.all([
    client.inspect(targetBranch),
    client.calm(targetBranch),
    client.merkle(targetBranch),
    client.quorumStatus().catch((): LionQuorumStatus => ({ enabled: false })),
  ]);
  const rawBranches = Array.isArray(inspect.branches)
    ? (inspect.branches as unknown[]).filter(
        (b): b is string => typeof b === "string"
      )
    : [];
  const relations = Array.isArray(inspect.relations)
    ? (inspect.relations as LiveRelationSummary[])
    : [];
  const schemas = Array.isArray(inspect.schemas)
    ? (inspect.schemas as unknown[]).filter(
        (s): s is string => typeof s === "string"
      )
    : [];
  const foreignKeys = Array.isArray(inspect.foreignKeys)
    ? (inspect.foreignKeys as ForeignKeyEdge[])
    : [];
  return {
    branch,
    branches: ["main", ...rawBranches.filter((b) => b !== "main")],
    calm,
    foreignKeys,
    invariants: Number(inspect.invariants ?? 0),
    merkle,
    mode: typeof inspect.mode === "string" ? inspect.mode : "writer",
    quorum,
    relations,
    revision: Number(inspect.revision ?? merkle.revision ?? 0),
    rules: Number(inspect.rules ?? 0),
    schemas,
    totalFacts: Number(inspect.totalFacts ?? 0),
  };
};

const readStoredConfig = (): LiveServerConfig => {
  if (typeof window === "undefined") {
    return { authToken: "", baseUrl: DEFAULT_SERVER_URL, tenantId: "" };
  }
  try {
    return {
      authToken: "",
      baseUrl:
        window.localStorage.getItem(STORAGE_URL_KEY) || DEFAULT_SERVER_URL,
      tenantId: window.localStorage.getItem(STORAGE_TENANT_KEY) || "",
    };
  } catch {
    return { authToken: "", baseUrl: DEFAULT_SERVER_URL, tenantId: "" };
  }
};

export interface LiveJoinPathResult {
  readonly found: boolean;
  readonly from: string;
  readonly path: readonly JoinHop[];
  readonly to: string;
}

export interface LiveServerStateSnapshot {
  readonly answerability: AnswerabilityReport | null;
  readonly branch: string;
  readonly busy: boolean;
  readonly config: LiveServerConfig;
  readonly error: string | null;
  readonly joinPathResult: LiveJoinPathResult | null;
  readonly lastResult: LiveExecutionResult | null;
  readonly ontologyHits: readonly OntologySearchHit[];
  readonly prollyDiff: LionProllyDiffResult | null;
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
  readonly diffAgainstBranch: (
    targetBranch: string
  ) => Promise<LionProllyDiffResult>;
  readonly diffAgainstPeer: (peerUrl: string) => Promise<LionProllyDiffResult>;
  readonly disconnect: () => void;
  readonly dispose: () => void;
  readonly evalOnServer: (sourceText: string) => Promise<LiveExecutionResult>;
  readonly exportOssieOnServer: () => Promise<OssieBundle>;
  readonly fetchSchemaOnServer: (mode: ProgramSchemaMode) => Promise<string>;
  readonly findJoinPathOnServer: (
    from: string,
    to: string
  ) => Promise<LiveJoinPathResult>;
  readonly getState: () => LiveServerStateSnapshot;
  readonly importOssieOnServer: (
    bundle:
      | Partial<OssieBundle>
      | {
          readonly mappingYaml?: string;
          readonly ontologyYaml?: string;
          readonly semanticModelYaml: string;
        }
  ) => Promise<void>;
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

/**
 * Framework-agnostic observable controller for connecting the REPL to a live
 * `lion serve` instance (commit/eval/check, branches, Prolly Merkle diff/sync,
 * SSE watch streams, JSON schema, and governed ontology operations).
 */
export const createLiveServerController = (): LiveServerController => {
  const listeners = new Set<() => void>();
  let config: LiveServerConfig = readStoredConfig();
  let status: LiveConnectionStatus = "disconnected";
  let error: string | null = null;
  let busy = false;
  let branch = "main";
  let snapshot: LiveServerSnapshot | null = null;
  let lastResult: LiveExecutionResult | null = null;
  let watchQueryText = DEFAULT_WATCH_QUERY;
  let watching = false;
  let watchError: string | null = null;
  let watchEvents: readonly LiveWatchEntry[] = [];
  let prollyDiff: LionProllyDiffResult | null = null;
  let prollyDiffLabel: string | null = null;
  let prollySyncSummary: LiveProllySyncSummary | null = null;
  let schemaText: string | null = null;
  let schemaMode: ProgramSchemaMode = "query";
  let ontologyHits: readonly OntologySearchHit[] = [];
  let answerability: AnswerabilityReport | null = null;
  let joinPathResult: LiveJoinPathResult | null = null;

  let watchAbort: AbortController | null = null;
  let watchSeq = 0;

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const stopWatch = () => {
    watchAbort?.abort();
    watchAbort = null;
    watching = false;
    notify();
  };

  const setConfig = (patch: Partial<LiveServerConfig>) => {
    config = { ...config, ...patch };
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_URL_KEY, config.baseUrl);
        window.localStorage.setItem(STORAGE_TENANT_KEY, config.tenantId);
      } catch {
        // Ignore storage quota / private mode failures.
      }
    }
    notify();
  };

  const getClient = () => createLiveServerClient(config);

  const refresh = async (targetBranch = branch): Promise<void> => {
    busy = true;
    error = null;
    notify();
    try {
      const next = await fetchServerSnapshot(getClient(), targetBranch);
      snapshot = next;
      status = "connected";
    } catch (err) {
      error = formatErrorMessage(err);
      status = "error";
      throw err;
    } finally {
      busy = false;
      notify();
    }
  };

  const connect = async (
    override?: Partial<LiveServerConfig>
  ): Promise<void> => {
    if (override) {
      setConfig(override);
    }
    stopWatch();
    status = "connecting";
    error = null;
    notify();
    await refresh(branch);
  };

  const disconnect = () => {
    stopWatch();
    status = "disconnected";
    snapshot = null;
    error = null;
    notify();
  };

  const withBusy = async <T>(fn: () => Promise<T>): Promise<T> => {
    busy = true;
    error = null;
    notify();
    try {
      return await fn();
    } catch (err) {
      error = formatErrorMessage(err);
      throw err;
    } finally {
      busy = false;
      notify();
    }
  };

  const commitOnServer = (sourceText: string) =>
    withBusy(async () => {
      const program = parseLionJson(sourceText);
      const client = getClient();
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await client.commit(program, {
        ...(targetBranch ? { branch: targetBranch } : {}),
      });
      const result: LiveExecutionResult = {
        branch,
        changed: res.changed,
        kind: "commit",
        metrics: (res.metrics ?? {}) as Record<string, unknown>,
        revision: res.revision,
        timestamp: Date.now(),
        value: res.value,
      };
      lastResult = result;
      snapshot = await fetchServerSnapshot(client, branch);
      status = "connected";
      return result;
    });

  const evalOnServer = (sourceText: string) =>
    withBusy(async () => {
      const program = parseLionJson(sourceText);
      const client = getClient();
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await client.eval(program, targetBranch);
      const result: LiveExecutionResult = {
        branch,
        kind: "eval",
        metrics: (res.metrics ?? {}) as Record<string, unknown>,
        revision: res.revision,
        timestamp: Date.now(),
        value: res.value,
      };
      lastResult = result;
      return result;
    });

  const checkOnServer = (sourceText: string) =>
    withBusy(async () => {
      const program = parseLionJson(sourceText);
      const client = getClient();
      const res = await client.check(program);
      const result: LiveExecutionResult = {
        branch,
        ...(Array.isArray(res.diagnostics)
          ? { diagnostics: res.diagnostics as readonly EmptyFilterDiagnostic[] }
          : {}),
        kind: "check",
        ...(Array.isArray(res.lints)
          ? { lints: res.lints as readonly LiveLintWarning[] }
          : {}),
        metrics: {},
        revision: snapshot?.revision ?? 0,
        timestamp: Date.now(),
        value: res,
      };
      lastResult = result;
      return result;
    });

  const setBranch = async (nextBranch: string): Promise<void> => {
    branch = nextBranch;
    notify();
    if (status === "connected") {
      await refresh(nextBranch);
    }
  };

  const branchAction = (action: "delete" | "fork" | "merge", name: string) =>
    withBusy(async () => {
      const client = getClient();
      await client.branch({ action, name });
      let nextBranch = branch;
      if (action === "fork") {
        nextBranch = name;
      } else if (action === "delete" && branch === name) {
        nextBranch = "main";
      }
      branch = nextBranch;
      snapshot = await fetchServerSnapshot(client, nextBranch);
    });

  const diffProllyWithLabel = (
    target: { readonly peerUrl: string } | { readonly targetBranch: string },
    label: string
  ) =>
    withBusy(async () => {
      const diff = await getClient().diffProlly(target);
      prollyDiff = diff;
      prollyDiffLabel = label;
      return diff;
    });

  const diffAgainstBranch = (targetBranch: string) =>
    diffProllyWithLabel({ targetBranch }, `Branch ${targetBranch}`);

  const diffAgainstPeer = (peerUrl: string) =>
    diffProllyWithLabel({ peerUrl }, `Peer ${peerUrl}`);

  const syncFromPeer = (peerUrl: string) =>
    withBusy(async () => {
      const client = getClient();
      const res = await client.syncProlly(peerUrl);
      const summary: LiveProllySyncSummary = {
        fetchedBlocks: Number(res.fetchedBlocks ?? 0),
        mergedFacts: Number(res.mergedFacts ?? 0),
        peerUrl,
        revision: Number(res.revision ?? 0),
        roundTrips: Number(res.roundTrips ?? 0),
        skippedRelations: Array.isArray(res.skippedRelations)
          ? (res.skippedRelations as readonly string[])
          : [],
        timestamp: Date.now(),
      };
      prollySyncSummary = summary;
      snapshot = await fetchServerSnapshot(client, branch);
      return summary;
    });

  const fetchSchemaOnServer = (mode: ProgramSchemaMode) =>
    withBusy(async () => {
      schemaMode = mode;
      const res = await getClient().schema({ mode });
      const text = JSON.stringify(res, null, 2);
      schemaText = text;
      return text;
    });

  const searchOntologyOnServer = (query: string) =>
    withBusy(async () => {
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await getClient().searchOntology(
        query,
        targetBranch ? { branch: targetBranch } : {}
      );
      ontologyHits = res.hits;
      return res.hits;
    });

  const checkAnswerableOnServer = (question: string) =>
    withBusy(async () => {
      const targetBranch = branch === "main" ? undefined : branch;
      const report = await getClient().checkAnswerable(question, targetBranch);
      answerability = report;
      return report;
    });

  const findJoinPathOnServer = (from: string, to: string) =>
    withBusy(async () => {
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await getClient().findJoinPath(from, to, targetBranch);
      joinPathResult = res;
      return res;
    });

  const exportOssieOnServer = () =>
    withBusy(async () => {
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await getClient().exportOssie(
        targetBranch ? { branch: targetBranch } : {}
      );
      return res.files;
    });

  const importOssieOnServer = (
    bundle:
      | Partial<OssieBundle>
      | {
          readonly mappingYaml?: string;
          readonly ontologyYaml?: string;
          readonly semanticModelYaml: string;
        }
  ) =>
    withBusy(async () => {
      const client = getClient();
      const targetBranch = branch === "main" ? undefined : branch;
      await client.importOssie(bundle, targetBranch);
      snapshot = await fetchServerSnapshot(client, branch);
    });

  const runWatchLoop = async (
    client: LionClient,
    parsedQuery: unknown,
    ac: AbortController,
    targetBranch: string | undefined
  ) => {
    try {
      for await (const event of client.watch(parsedQuery, {
        ...(targetBranch ? { branch: targetBranch } : {}),
        signal: ac.signal,
      })) {
        if (ac.signal.aborted) {
          break;
        }
        watchEvents = [
          { event, id: ++watchSeq, receivedAt: Date.now() },
          ...watchEvents,
        ].slice(0, MAX_WATCH_EVENTS);
        notify();
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        watchError = formatErrorMessage(err);
      }
    } finally {
      if (watchAbort === ac) {
        watchAbort = null;
        watching = false;
        notify();
      }
    }
  };

  const startWatch = () => {
    stopWatch();
    let parsedQuery: unknown;
    try {
      parsedQuery = parseLionJson(watchQueryText);
    } catch (err) {
      watchError = formatErrorMessage(err);
      notify();
      return;
    }
    const ac = new AbortController();
    watchAbort = ac;
    watching = true;
    watchError = null;
    notify();

    const client = getClient();
    const targetBranch = branch === "main" ? undefined : branch;
    runWatchLoop(client, parsedQuery, ac, targetBranch);
  };

  const clearWatchEvents = () => {
    watchEvents = [];
    notify();
  };

  const setWatchQueryText = (text: string) => {
    watchQueryText = text;
    notify();
  };

  const getState = (): LiveServerStateSnapshot => ({
    answerability,
    branch,
    busy,
    config,
    error,
    joinPathResult,
    lastResult,
    ontologyHits,
    prollyDiff,
    prollyDiffLabel,
    prollySyncSummary,
    schemaMode,
    schemaText,
    snapshot,
    status,
    watchError,
    watchEvents,
    watching,
    watchQueryText,
  });

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = () => {
    stopWatch();
    listeners.clear();
  };

  return {
    get answerability() {
      return answerability;
    },
    get branch() {
      return branch;
    },
    branchAction,
    get busy() {
      return busy;
    },
    checkAnswerableOnServer,
    checkOnServer,
    clearWatchEvents,
    commitOnServer,
    get config() {
      return config;
    },
    connect,
    diffAgainstBranch,
    diffAgainstPeer,
    disconnect,
    dispose,
    get error() {
      return error;
    },
    evalOnServer,
    exportOssieOnServer,
    fetchSchemaOnServer,
    findJoinPathOnServer,
    getState,
    importOssieOnServer,
    get joinPathResult() {
      return joinPathResult;
    },
    get lastResult() {
      return lastResult;
    },
    get ontologyHits() {
      return ontologyHits;
    },
    get prollyDiff() {
      return prollyDiff;
    },
    get prollyDiffLabel() {
      return prollyDiffLabel;
    },
    get prollySyncSummary() {
      return prollySyncSummary;
    },
    refresh,
    get schemaMode() {
      return schemaMode;
    },
    get schemaText() {
      return schemaText;
    },
    searchOntologyOnServer,
    setBranch,
    setConfig,
    setWatchQueryText,
    get snapshot() {
      return snapshot;
    },
    startWatch,
    get status() {
      return status;
    },
    stopWatch,
    subscribe,
    syncFromPeer,
    get watchError() {
      return watchError;
    },
    get watchEvents() {
      return watchEvents;
    },
    get watching() {
      return watching;
    },
    get watchQueryText() {
      return watchQueryText;
    },
  };
};
