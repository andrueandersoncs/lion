/**
 * Reactive controller for `@lionlang/server` connections, branches, peer sync,
 * JSON Schema queries, local ontology exploration, and SSE watches.
 */

import type { ProgramSchemaMode } from "@lionlang/core";
import type { CommitDiff, LionClient } from "@lionlang/server/client";
import {
  type AnswerabilityReport,
  createLiveServerClient,
  DEFAULT_SERVER_URL,
  DEFAULT_WATCH_QUERY,
  fetchServerSnapshot,
  findSchemaJoinPath,
  formatErrorMessage,
  gradeAnswerabilityLocally,
  type LiveConnectionStatus,
  type LiveExecutionResult,
  type LiveJoinPathResult,
  type LiveProllySyncSummary,
  type LiveServerConfig,
  type LiveServerController,
  type LiveServerSnapshot,
  type LiveServerStateSnapshot,
  type LiveWatchEntry,
  type OntologySearchHit,
  parseLionJson,
  searchRelationsLocally,
} from "./live-server-client";

export {
  type AnswerabilityReport,
  createLiveServerClient,
  DEFAULT_SERVER_URL,
  DEFAULT_WATCH_QUERY,
  fetchServerSnapshot,
  formatErrorMessage,
  formatLiveValue,
  LIVE_SERVER_DEMO_SOURCE,
  LIVE_SERVER_FOLLOWUP_FACT,
  type LiveConnectionStatus,
  type LiveExecutionResult,
  type LiveJoinHop,
  type LiveJoinPathResult,
  type LiveProllySyncSummary,
  type LiveRelationSummary,
  type LiveServerConfig,
  type LiveServerController,
  type LiveServerSnapshot,
  type LiveServerStateSnapshot,
  type LiveWatchEntry,
  ONTOLOGY_DEMO_SOURCE,
  type OntologySearchHit,
  parseLionJson,
} from "./live-server-client";

const STORAGE_URL_KEY = "lion.liveServer.baseUrl";
const MAX_WATCH_EVENTS = 50;

const readStoredConfig = (): LiveServerConfig => {
  if (typeof window === "undefined") {
    return { authToken: "", baseUrl: DEFAULT_SERVER_URL };
  }
  try {
    return {
      authToken: "",
      baseUrl:
        window.localStorage.getItem(STORAGE_URL_KEY) || DEFAULT_SERVER_URL,
    };
  } catch {
    return { authToken: "", baseUrl: DEFAULT_SERVER_URL };
  }
};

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
  let prollyDiff: CommitDiff | null = null;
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
      } catch {
        // Ignore restricted storage contexts.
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
      snapshot = await fetchServerSnapshot(getClient(), targetBranch);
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
        metrics: res.metrics ?? {},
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
        metrics: res.metrics ?? {},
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
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await client.check(program, targetBranch);
      const result: LiveExecutionResult = {
        branch,
        kind: "check",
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
      if (action === "fork") {
        branch = name;
      } else if (action === "delete" && branch === name) {
        branch = "main";
      }
      snapshot = await fetchServerSnapshot(client, branch);
    });

  const diffAgainstBranch = (targetBranch: string) =>
    withBusy(async () => {
      const diff = await getClient().diff(targetBranch, branch);
      prollyDiff = diff;
      prollyDiffLabel = `Branch ${targetBranch}`;
      return diff;
    });

  const diffAgainstPeer = (peerUrl: string) =>
    withBusy(async () => {
      const targetBranch = branch === "main" ? undefined : branch;
      const localClient = getClient();
      const peerClient = createLiveServerClient({
        authToken: config.authToken,
        baseUrl: peerUrl,
      });
      const [localDelta, peerDelta] = await Promise.all([
        localClient.extractDelta(undefined, targetBranch),
        peerClient.extractDelta(undefined, targetBranch),
      ]);
      const localKeys = new Set(
        localDelta.delta.facts.map((f) => JSON.stringify(f))
      );
      const peerKeys = new Set(
        peerDelta.delta.facts.map((f) => JSON.stringify(f))
      );
      const factsAdded = peerDelta.delta.facts
        .filter((f) => !localKeys.has(JSON.stringify(f)))
        .map((f) => ({
          args: [...f.args],
          key: JSON.stringify(f),
          rel: f.rel,
        }));
      const factsRemoved = localDelta.delta.facts
        .filter((f) => !peerKeys.has(JSON.stringify(f)))
        .map((f) => ({
          args: [...f.args],
          key: JSON.stringify(f),
          rel: f.rel,
        }));
      const diff: CommitDiff = {
        factsAdded,
        factsRemoved,
        fromCommitId: snapshot?.headCommitId ?? null,
        identical: factsAdded.length === 0 && factsRemoved.length === 0,
        relationsAdded: peerDelta.delta.relations
          .map((r) => r.name)
          .filter(
            (n) => !localDelta.delta.relations.some((lr) => lr.name === n)
          ),
        relationsRemoved: localDelta.delta.relations
          .map((r) => r.name)
          .filter(
            (n) => !peerDelta.delta.relations.some((pr) => pr.name === n)
          ),
        relationsModified: [],
        rulesAdded: [],
        rulesModified: [],
        rulesRemoved: [],
        toCommitId: null,
      };
      prollyDiff = diff;
      prollyDiffLabel = `Peer ${peerUrl}`;
      return diff;
    });

  const syncFromPeer = (peerUrl: string) =>
    withBusy(async () => {
      const client = getClient();
      const targetBranch = branch === "main" ? undefined : branch;
      const res = await client.syncFromPeer(peerUrl, targetBranch);
      const summary: LiveProllySyncSummary = {
        mergedFacts: Number(res.appliedFacts ?? res.mergedFacts ?? 0),
        peerUrl,
        revision: Number(res.revision ?? 0),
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

  const searchOntologyOnServer = (query: string) => {
    ontologyHits = searchRelationsLocally(snapshot?.relations ?? [], query);
    notify();
    return Promise.resolve(ontologyHits);
  };

  const checkAnswerableOnServer = (question: string) => {
    answerability = gradeAnswerabilityLocally(
      snapshot?.relations ?? [],
      question
    );
    notify();
    return Promise.resolve(answerability);
  };

  const findJoinPathOnServer = (from: string, to: string) => {
    joinPathResult = findSchemaJoinPath(snapshot?.relations ?? [], from, to);
    notify();
    return Promise.resolve(joinPathResult);
  };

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
        watchSeq += 1;
        watchEvents = [
          { event, id: watchSeq, receivedAt: Date.now() },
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
    const targetBranch = branch === "main" ? undefined : branch;
    runWatchLoop(getClient(), parsedQuery, ac, targetBranch).catch(
      () => undefined
    );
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
    clearWatchEvents: () => {
      watchEvents = [];
      notify();
    },
    commitOnServer,
    get config() {
      return config;
    },
    connect,
    diffAgainstBranch,
    diffAgainstPeer,
    disconnect,
    dispose: () => {
      stopWatch();
      listeners.clear();
    },
    get error() {
      return error;
    },
    evalOnServer,
    fetchSchemaOnServer,
    findJoinPathOnServer,
    getState,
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
    setWatchQueryText: (text: string) => {
      watchQueryText = text;
      notify();
    },
    get snapshot() {
      return snapshot;
    },
    startWatch,
    get status() {
      return status;
    },
    stopWatch,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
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
