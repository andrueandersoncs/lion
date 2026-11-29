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
import { useCallback, useEffect, useRef, useState } from "react";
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

export const useLiveServer = () => {
  const [config, setConfig] = useState<LiveServerConfig>(readStoredConfig);
  const [status, setStatus] = useState<LiveConnectionStatus>("disconnected");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [branch, setBranch] = useState("main");
  const [snapshot, setSnapshot] = useState<LiveServerSnapshot | null>(null);
  const [lastResult, setLastResult] = useState<LiveExecutionResult | null>(
    null
  );

  const [watchQueryText, setWatchQueryText] = useState(DEFAULT_WATCH_QUERY);
  const [watching, setWatching] = useState(false);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [watchEvents, setWatchEvents] = useState<readonly LiveWatchEntry[]>([]);
  const [prollyDiff, setProllyDiff] = useState<LionProllyDiffResult | null>(
    null
  );
  const [prollyDiffLabel, setProllyDiffLabel] = useState<string | null>(null);
  const [prollySyncSummary, setProllySyncSummary] =
    useState<LiveProllySyncSummary | null>(null);
  const [schemaText, setSchemaText] = useState<string | null>(null);
  const [schemaMode, setSchemaMode] = useState<ProgramSchemaMode>("query");
  const [ontologyHits, setOntologyHits] = useState<
    readonly OntologySearchHit[]
  >([]);
  const [answerability, setAnswerability] =
    useState<AnswerabilityReport | null>(null);
  const [joinPathResult, setJoinPathResult] = useState<{
    readonly found: boolean;
    readonly from: string;
    readonly path: readonly JoinHop[];
    readonly to: string;
  } | null>(null);
  const [ossieBundle, setOssieBundle] = useState<OssieBundle | null>(null);

  const clientRef = useRef<LionClient | null>(null);
  const watchAbortRef = useRef<AbortController | null>(null);
  const watchSeqRef = useRef(0);

  const stopWatch = useCallback(() => {
    watchAbortRef.current?.abort();
    watchAbortRef.current = null;
    setWatching(false);
  }, []);

  useEffect(() => () => stopWatch(), [stopWatch]);

  const updateConfig = useCallback((patch: Partial<LiveServerConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(STORAGE_URL_KEY, next.baseUrl);
          window.localStorage.setItem(STORAGE_TENANT_KEY, next.tenantId);
        } catch {
          // Ignore storage quota / privacy mode errors.
        }
      }
      return next;
    });
  }, []);

  const refresh = useCallback(
    async (targetBranch?: string) => {
      const client = clientRef.current;
      if (!client) {
        return;
      }
      const resolvedBranch = targetBranch ?? branch;
      const next = await fetchServerSnapshot(client, resolvedBranch);
      setSnapshot(next);
      setBranch(resolvedBranch);
      setError(null);
    },
    [branch]
  );

  const connect = useCallback(
    async (overrideConfig?: LiveServerConfig) => {
      const activeConfig = overrideConfig ?? config;
      stopWatch();
      setStatus("connecting");
      setError(null);
      try {
        const client = createLiveServerClient(activeConfig);
        await client.health();
        const nextSnapshot = await fetchServerSnapshot(client, "main");
        clientRef.current = client;
        setBranch("main");
        setSnapshot(nextSnapshot);
        setStatus("connected");
      } catch (err) {
        clientRef.current = null;
        setSnapshot(null);
        setStatus("error");
        setError(formatErrorMessage(err));
      }
    },
    [config, stopWatch]
  );

  const disconnect = useCallback(() => {
    stopWatch();
    clientRef.current = null;
    setSnapshot(null);
    setStatus("disconnected");
    setError(null);
    setWatchError(null);
    setWatchEvents([]);
    setProllyDiff(null);
    setProllyDiffLabel(null);
    setProllySyncSummary(null);
    setSchemaText(null);
  }, [stopWatch]);

  const runOnServer = useCallback(
    async (kind: "commit" | "eval", sourceText: string) => {
      const client = clientRef.current;
      if (!client) {
        throw new Error("Connect to a lion serve instance first.");
      }
      setBusy(true);
      setError(null);
      try {
        const program = parseLionJson(sourceText);
        const targetBranch = branch === "main" ? undefined : branch;
        if (kind === "eval") {
          const result = await client.eval(program, targetBranch);
          const entry: LiveExecutionResult = {
            branch,
            ...(result.diagnostics === undefined
              ? {}
              : { diagnostics: result.diagnostics }),
            kind: "eval",
            metrics: result.metrics,
            revision: result.revision,
            timestamp: Date.now(),
            value: result.value,
          };
          setLastResult(entry);
          return entry;
        }
        const result = await client.commit(program, {
          ...(targetBranch === undefined ? {} : { branch: targetBranch }),
        });
        const entry: LiveExecutionResult = {
          branch,
          changed: result.changed,
          kind: "commit",
          metrics: result.metrics,
          revision: result.revision,
          timestamp: Date.now(),
          value: result.value,
        };
        setLastResult(entry);
        await refresh(branch);
        return entry;
      } catch (err) {
        const message = formatErrorMessage(err);
        setError(message);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, refresh]
  );

  const selectBranch = useCallback(
    async (nextBranch: string) => {
      if (!clientRef.current) {
        return;
      }
      setBusy(true);
      try {
        await refresh(nextBranch);
      } catch (err) {
        setError(formatErrorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const forkBranch = useCallback(
    async (name: string) => {
      const client = clientRef.current;
      const trimmed = name.trim();
      if (!(client && trimmed)) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await client.branch({ action: "fork", name: trimmed });
        await refresh(trimmed);
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const mergeBranch = useCallback(
    async (name: string) => {
      const client = clientRef.current;
      if (!client || name === "main") {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await client.branch({ action: "merge", name });
        await refresh("main");
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const deleteBranch = useCallback(
    async (name: string) => {
      const client = clientRef.current;
      if (!client || name === "main") {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await client.branch({ action: "delete", name });
        await refresh(branch === name ? "main" : branch);
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, refresh]
  );

  const startWatch = useCallback(
    (overrideQuery?: string) => {
      const client = clientRef.current;
      if (!client) {
        setWatchError("Connect to a lion serve instance first.");
        return;
      }
      const querySource = overrideQuery ?? watchQueryText;
      let parsedQuery: unknown;
      try {
        parsedQuery = parseLionJson(querySource);
      } catch (err) {
        setWatchError(formatErrorMessage(err));
        return;
      }

      stopWatch();
      const controller = new AbortController();
      watchAbortRef.current = controller;
      setWatching(true);
      setWatchError(null);
      setWatchEvents([]);

      const targetBranch = branch === "main" ? undefined : branch;
      (async () => {
        try {
          for await (const event of client.watch(parsedQuery, {
            ...(targetBranch === undefined ? {} : { branch: targetBranch }),
            signal: controller.signal,
          })) {
            const entry: LiveWatchEntry = {
              event,
              id: ++watchSeqRef.current,
              receivedAt: Date.now(),
            };
            setWatchEvents((prev) =>
              [entry, ...prev].slice(0, MAX_WATCH_EVENTS)
            );
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            setWatchError(formatErrorMessage(err));
          }
        } finally {
          if (watchAbortRef.current === controller) {
            watchAbortRef.current = null;
            setWatching(false);
          }
        }
      })();
    },
    [branch, stopWatch, watchQueryText]
  );

  const diffProlly = useCallback(
    async (options: {
      readonly peerUrl?: string;
      readonly targetBranch?: string;
    }) => {
      const client = clientRef.current;
      if (!client) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const result = await client.diffProlly({
          ...(currentBranch === undefined ? {} : { branch: currentBranch }),
          ...(options.peerUrl === undefined
            ? {}
            : { peerUrl: options.peerUrl.trim() }),
          ...(options.targetBranch === undefined
            ? {}
            : { targetBranch: options.targetBranch }),
        });
        setProllyDiff(result);
        setProllyDiffLabel(
          options.targetBranch === undefined
            ? (options.peerUrl?.trim() ?? null)
            : `branch:${options.targetBranch}`
        );
        return result;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch]
  );

  const syncFromPeer = useCallback(
    async (peerUrl: string) => {
      const client = clientRef.current;
      const trimmed = peerUrl.trim();
      if (!(client && trimmed)) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const synced = await client.syncProlly(trimmed, currentBranch);
        const summary: LiveProllySyncSummary = {
          fetchedBlocks: Number(synced.fetchedBlocks ?? 0),
          mergedFacts: Number(synced.mergedFacts ?? 0),
          peerUrl: trimmed,
          revision: Number(synced.revision ?? 0),
          roundTrips: Number(synced.roundTrips ?? 0),
          skippedRelations: Array.isArray(synced.skippedRelations)
            ? (synced.skippedRelations as string[])
            : [],
          timestamp: Date.now(),
        };
        setProllySyncSummary(summary);
        await refresh(branch);
        const updatedDiff = await client.diffProlly({
          ...(currentBranch === undefined ? {} : { branch: currentBranch }),
          peerUrl: trimmed,
        });
        setProllyDiff(updatedDiff);
        setProllyDiffLabel(trimmed);
        return summary;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, refresh]
  );

  const electQuorum = useCallback(async () => {
    const client = clientRef.current;
    if (!client) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await client.quorumElect();
      await refresh(branch);
      return res;
    } catch (err) {
      setError(formatErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [branch, refresh]);

  const loadProgramSchema = useCallback(
    async (mode: ProgramSchemaMode = schemaMode) => {
      const client = clientRef.current;
      if (!client) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const schema = await client.schema({
          ...(currentBranch === undefined ? {} : { branch: currentBranch }),
          mode,
        });
        const formatted = JSON.stringify(schema, null, 2);
        setSchemaMode(mode);
        setSchemaText(formatted);
        return formatted;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, schemaMode]
  );

  const checkOnServer = useCallback(
    async (sourceText: string) => {
      const client = clientRef.current;
      if (!client) {
        throw new Error("Connect to a lion serve instance first.");
      }
      setBusy(true);
      setError(null);
      try {
        const program = parseLionJson(sourceText);
        const res = await client.check(program);
        const lints = Array.isArray(res.lints)
          ? (res.lints as LiveLintWarning[])
          : [];
        const entry: LiveExecutionResult = {
          branch,
          kind: "check",
          lints,
          metrics: {},
          revision: snapshot?.revision ?? 0,
          timestamp: Date.now(),
          value: res,
        };
        setLastResult(entry);
        return entry;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, snapshot?.revision]
  );

  const searchOntologyOnServer = useCallback(
    async (query: string) => {
      const client = clientRef.current;
      if (!client) {
        return [];
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const res = await client.searchOntology(query, {
          ...(currentBranch === undefined ? {} : { branch: currentBranch }),
        });
        setOntologyHits(res.hits);
        return res.hits;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch]
  );

  const checkAnswerableOnServer = useCallback(
    async (question: string) => {
      const client = clientRef.current;
      if (!client) {
        return null;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const res = await client.checkAnswerable(question, currentBranch);
        setAnswerability(res);
        return res;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch]
  );

  const findJoinPathOnServer = useCallback(
    async (from: string, to: string) => {
      const client = clientRef.current;
      if (!client) {
        return null;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const res = await client.findJoinPath(from, to, currentBranch);
        setJoinPathResult(res);
        return res;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch]
  );

  const exportOssieOnServer = useCallback(async () => {
    const client = clientRef.current;
    if (!client) {
      return null;
    }
    setBusy(true);
    setError(null);
    try {
      const currentBranch = branch === "main" ? undefined : branch;
      const res = await client.exportOssie({
        ...(currentBranch === undefined ? {} : { branch: currentBranch }),
      });
      setOssieBundle(res.files);
      return res.files;
    } catch (err) {
      setError(formatErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [branch]);

  const importOssieOnServer = useCallback(
    async (semanticModelYaml: string, ontologyYaml?: string) => {
      const client = clientRef.current;
      if (!client) {
        return null;
      }
      setBusy(true);
      setError(null);
      try {
        const currentBranch = branch === "main" ? undefined : branch;
        const res = await client.importOssie(
          {
            ...(ontologyYaml === undefined ? {} : { ontologyYaml }),
            semanticModelYaml,
          },
          currentBranch
        );
        await refresh(branch);
        return res;
      } catch (err) {
        setError(formatErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [branch, refresh]
  );

  return {
    answerability,
    branch,
    busy,
    checkAnswerableOnServer,
    checkOnServer,
    config,
    connect,
    deleteBranch,
    diffProlly,
    disconnect,
    electQuorum,
    error,
    exportOssieOnServer,
    findJoinPathOnServer,
    forkBranch,
    importOssieOnServer,
    joinPathResult,
    lastResult,
    loadProgramSchema,
    mergeBranch,
    ontologyHits,
    ossieBundle,
    prollyDiff,
    prollyDiffLabel,
    prollySyncSummary,
    refresh,
    runOnServer,
    schemaMode,
    schemaText,
    searchOntologyOnServer,
    selectBranch,
    setSchemaMode,
    setWatchQueryText,
    snapshot,
    startWatch,
    status,
    stopWatch,
    syncFromPeer,
    updateConfig,
    watchError,
    watchEvents,
    watchQueryText,
    watching,
  };
};

export type LiveServerController = ReturnType<typeof useLiveServer>;
