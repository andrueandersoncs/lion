import {
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  BookOpenIcon,
  CheckIcon,
  CircleAlertIcon,
  CopyIcon,
  FileJsonIcon,
  GitBranchIcon,
  GitMergeIcon,
  HashIcon,
  PlayIcon,
  PlugIcon,
  RadioIcon,
  RefreshCwIcon,
  SendIcon,
  ServerIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  UnplugIcon,
  VoteIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  LionProllyDiffItem,
  LionProllyDiffResult,
  LionQuorumStatus,
} from "../../../cli/src/client.ts";
import { OntologyTab } from "./ontology-tab";
import {
  formatLiveValue,
  LIVE_SERVER_DEMO_SOURCE,
  LIVE_SERVER_FOLLOWUP_FACT,
  type LiveServerController,
  type LiveServerSnapshot,
  type LiveWatchEntry,
  ONTOLOGY_DEMO_SOURCE,
} from "./use-live-server";

interface LiveServerPanelProps {
  readonly liveServer: LiveServerController;
  readonly onLoadSource: (source: string) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly sourceText: string;
}

const shortHash = (hash: string): string =>
  hash.length > 16 ? `${hash.slice(0, 12)}…${hash.slice(-4)}` : hash;

const connectionBadgeLabel = (
  status: LiveServerController["status"],
  revision: number
): string => {
  if (status === "connected") {
    return `Connected · r${revision}`;
  }
  if (status === "connecting") {
    return "Connecting…";
  }
  return "Offline";
};

const watchEventVariant = (
  kind: LiveWatchEntry["event"]["event"]
): "default" | "destructive" | "secondary" => {
  if (kind === "delta") {
    return "default";
  }
  if (kind === "error") {
    return "destructive";
  }
  return "secondary";
};

function ConnectionForm({
  liveServer,
}: {
  readonly liveServer: LiveServerController;
}) {
  const connected = liveServer.status === "connected";
  const connecting = liveServer.status === "connecting";
  const snapshot = liveServer.snapshot;

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        liveServer.connect().catch(() => undefined);
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor="live-server-url">
          Server URL
        </Label>
        <Input
          autoComplete="off"
          id="live-server-url"
          onChange={(event) =>
            liveServer.updateConfig({ baseUrl: event.target.value })
          }
          placeholder="http://127.0.0.1:4100"
          value={liveServer.config.baseUrl}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs" htmlFor="live-server-tenant">
            Tenant ID (optional)
          </Label>
          <Input
            autoComplete="off"
            id="live-server-tenant"
            onChange={(event) =>
              liveServer.updateConfig({ tenantId: event.target.value })
            }
            placeholder="default"
            value={liveServer.config.tenantId}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs" htmlFor="live-server-token">
            Bearer Token (optional)
          </Label>
          <Input
            autoComplete="off"
            id="live-server-token"
            onChange={(event) =>
              liveServer.updateConfig({ authToken: event.target.value })
            }
            placeholder="in-memory only"
            type="password"
            value={liveServer.config.authToken}
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        {connected ? (
          <>
            <Button
              disabled={liveServer.busy}
              onClick={() => liveServer.refresh().catch(() => undefined)}
              size="sm"
              type="button"
              variant="outline"
            >
              <RefreshCwIcon data-icon="inline-start" />
              Refresh
            </Button>
            <Button
              onClick={liveServer.disconnect}
              size="sm"
              type="button"
              variant="outline"
            >
              <UnplugIcon data-icon="inline-start" />
              Disconnect
            </Button>
          </>
        ) : (
          <Button disabled={connecting} size="sm" type="submit">
            {connecting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlugIcon data-icon="inline-start" />
            )}
            {connecting ? "Connecting…" : "Connect"}
          </Button>
        )}
        {snapshot ? (
          <span className="ml-auto font-mono text-muted-foreground text-xs">
            {snapshot.mode} · {snapshot.branch}
          </span>
        ) : null}
      </div>
    </form>
  );
}

const executionTitle = (kind: "check" | "commit" | "eval"): string => {
  if (kind === "commit") {
    return "Last Commit";
  }
  if (kind === "check") {
    return "Last Check";
  }
  return "Last Eval";
};

function LastExecutionCard({
  lastResult,
}: {
  readonly lastResult: NonNullable<LiveServerController["lastResult"]>;
}) {
  return (
    <div className="mt-1 rounded-md border bg-muted/30 p-2.5">
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-medium">{executionTitle(lastResult.kind)}</span>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline">
            {lastResult.branch} · r{lastResult.revision}
          </Badge>
          {lastResult.kind === "commit" ? (
            <Badge variant={lastResult.changed ? "default" : "secondary"}>
              {lastResult.changed ? "changed" : "no-op"}
            </Badge>
          ) : null}
        </div>
      </div>
      {lastResult.lints && lastResult.lints.length > 0 ? (
        <div className="mb-2 flex flex-col gap-1">
          {lastResult.lints.map((lintItem) => (
            <div
              className="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-800 text-xs dark:text-amber-300"
              key={`${lintItem.at}:${lintItem.warning}`}
            >
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>
                <code className="mr-1 font-semibold">{lintItem.at}</code>
                {lintItem.warning}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {lastResult.diagnostics && lastResult.diagnostics.length > 0 ? (
        <div className="mb-2 flex flex-col gap-1">
          {lastResult.diagnostics.map((diag) => (
            <div
              className="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-800 text-xs dark:text-amber-300"
              key={`${diag.relation}.${diag.column}:${diag.operator}:${diag.hint}`}
            >
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>{diag.hint}</span>
            </div>
          ))}
        </div>
      ) : null}
      <pre className="max-h-36 overflow-auto font-mono text-xs">
        {formatLiveValue(lastResult.value)}
      </pre>
    </div>
  );
}

function DocumentActionsCard({
  liveServer,
  onLoadSource,
  snapshot,
  sourceText,
}: {
  readonly liveServer: LiveServerController;
  readonly onLoadSource: (source: string) => void;
  readonly snapshot: LiveServerSnapshot;
  readonly sourceText: string;
}) {
  const handleRun = async (kind: "commit" | "eval") => {
    try {
      const result = await liveServer.runOnServer(kind, sourceText);
      toast.success(
        kind === "commit"
          ? `Committed on ${result.branch} (r${result.revision})`
          : `Evaluated on ${result.branch} (r${result.revision})`
      );
    } catch {
      // Error alert displays the server error.
    }
  };

  const lastResult = liveServer.lastResult;

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-xs">
          Current Document →{" "}
          <code className="rounded bg-muted px-1 py-0.5">
            {liveServer.branch}
          </code>
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            onClick={() => {
              onLoadSource(LIVE_SERVER_DEMO_SOURCE);
              toast.success("Loaded Win-Move + CALM demo program");
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            <SparklesIcon data-icon="inline-start" />
            Demo
          </Button>
          <Button
            onClick={() => {
              onLoadSource(ONTOLOGY_DEMO_SOURCE);
              toast.success("Loaded Semantic Ontology + Guardrails demo");
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            <BookOpenIcon data-icon="inline-start" />
            Ontology
          </Button>
          <Button
            onClick={() => {
              onLoadSource(LIVE_SERVER_FOLLOWUP_FACT);
              toast.success("Loaded follow-up fact program");
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            + Fact
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={liveServer.busy}
          onClick={() => {
            liveServer
              .checkOnServer(sourceText)
              .then((res) => {
                const count = res.lints?.length ?? 0;
                toast.success(
                  count === 0
                    ? "Check passed with 0 lint warnings"
                    : `Check found ${count} lint warning(s)`
                );
              })
              .catch(() => undefined);
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <ShieldCheckIcon data-icon="inline-start" />
          Check
        </Button>
        <Button
          disabled={liveServer.busy}
          onClick={() => handleRun("eval")}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlayIcon data-icon="inline-start" />
          Eval on Server
        </Button>
        <Button
          disabled={liveServer.busy || snapshot.mode === "replica"}
          onClick={() => handleRun("commit")}
          size="sm"
          type="button"
        >
          <SendIcon data-icon="inline-start" />
          Commit to Server
        </Button>
      </div>

      {lastResult ? <LastExecutionCard lastResult={lastResult} /> : null}
    </div>
  );
}

function WatchEventCard({ entry }: { readonly entry: LiveWatchEntry }) {
  const { added, answers, event, removed, revision } = entry.event;
  return (
    <div className="rounded-md border bg-muted/20 p-2.5 text-xs">
      <div className="mb-1 flex items-center justify-between">
        <Badge variant={watchEventVariant(event)}>{event}</Badge>
        <span className="font-mono text-muted-foreground">
          r{revision ?? "?"}
        </span>
      </div>
      {added && added.length > 0 ? (
        <p className="font-mono text-emerald-600 dark:text-emerald-400">
          + {formatLiveValue(added)}
        </p>
      ) : null}
      {removed && removed.length > 0 ? (
        <p className="font-mono text-rose-600 dark:text-rose-400">
          - {formatLiveValue(removed)}
        </p>
      ) : null}
      {answers === undefined ? null : (
        <pre className="mt-1 max-h-24 overflow-auto font-mono text-[11px]">
          {formatLiveValue(answers)}
        </pre>
      )}
    </div>
  );
}

function WatchTab({
  liveServer,
}: {
  readonly liveServer: LiveServerController;
}) {
  const count = liveServer.watchEvents.length;
  return (
    <TabsContent className="flex flex-col gap-3 pt-2" value="watch">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs" htmlFor="live-watch-query">
          Reactive SSE Query (Lion JSON)
        </Label>
        <Textarea
          className="min-h-[68px] font-mono text-xs"
          id="live-watch-query"
          onChange={(event) => liveServer.setWatchQueryText(event.target.value)}
          value={liveServer.watchQueryText}
        />
      </div>
      <div className="flex items-center gap-2">
        {liveServer.watching ? (
          <Button
            onClick={liveServer.stopWatch}
            size="sm"
            type="button"
            variant="destructive"
          >
            <SquareIcon data-icon="inline-start" />
            Stop Watch
          </Button>
        ) : (
          <Button
            onClick={() => liveServer.startWatch()}
            size="sm"
            type="button"
          >
            <RadioIcon data-icon="inline-start" />
            Start Watch
          </Button>
        )}
        <span className="text-muted-foreground text-xs">
          {count} event{count === 1 ? "" : "s"} received
        </span>
      </div>

      {liveServer.watchError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Watch error</AlertTitle>
          <AlertDescription className="font-mono text-xs">
            {liveServer.watchError}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2">
        {count === 0 ? (
          <p className="rounded-md border border-dashed p-3 text-center text-muted-foreground text-xs">
            Start a watch subscription to stream initial answers and real-time
            SSE deltas as commits land.
          </p>
        ) : (
          liveServer.watchEvents.map((entry) => (
            <WatchEventCard entry={entry} key={entry.id} />
          ))
        )}
      </div>
    </TabsContent>
  );
}

function BranchesTab({
  liveServer,
  snapshot,
}: {
  readonly liveServer: LiveServerController;
  readonly snapshot: LiveServerSnapshot;
}) {
  const [newBranchName, setNewBranchName] = useState("");

  const handleFork = async () => {
    const trimmed = newBranchName.trim();
    if (!trimmed) {
      return;
    }
    try {
      await liveServer.forkBranch(trimmed);
      setNewBranchName("");
      toast.success(`Forked branch "${trimmed}"`);
    } catch {
      // Displayed in error alert.
    }
  };

  const handleMerge = async (name: string) => {
    try {
      await liveServer.mergeBranch(name);
      toast.success(`Merged "${name}" into main`);
    } catch {
      // Displayed in error alert.
    }
  };

  const handleDelete = async (name: string) => {
    try {
      await liveServer.deleteBranch(name);
      toast.success(`Deleted branch "${name}"`);
    } catch {
      // Displayed in error alert.
    }
  };

  return (
    <TabsContent className="flex flex-col gap-3 pt-2" value="branches">
      <div className="flex items-center gap-2">
        <Input
          aria-label="New branch name"
          onChange={(event) => setNewBranchName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              handleFork().catch(() => undefined);
            }
          }}
          placeholder="feature-branch"
          value={newBranchName}
        />
        <Button
          disabled={
            liveServer.busy ||
            newBranchName.trim() === "" ||
            snapshot.mode === "replica"
          }
          onClick={() => handleFork().catch(() => undefined)}
          size="sm"
          type="button"
        >
          <GitBranchIcon data-icon="inline-start" />
          Fork
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        {snapshot.branches.map((name) => {
          const active = name === liveServer.branch;
          return (
            <div
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
              key={name}
            >
              <button
                className="flex min-w-0 flex-1 items-center gap-2 text-left font-mono text-xs"
                onClick={() =>
                  liveServer.selectBranch(name).catch(() => undefined)
                }
                type="button"
              >
                <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium">{name}</span>
                {active ? <Badge variant="default">active</Badge> : null}
              </button>
              {name === "main" ? null : (
                <div className="flex items-center gap-1">
                  <Button
                    aria-label={`Merge ${name} into main`}
                    disabled={liveServer.busy}
                    onClick={() => handleMerge(name).catch(() => undefined)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <GitMergeIcon data-icon="inline-start" />
                    Merge
                  </Button>
                  <Button
                    aria-label={`Delete branch ${name}`}
                    disabled={liveServer.busy}
                    onClick={() => handleDelete(name).catch(() => undefined)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </TabsContent>
  );
}

function ProllyDiffEntryRow({
  item,
  prefix,
  tone,
}: {
  readonly item: LionProllyDiffItem;
  readonly prefix: "+" | "-" | "~";
  readonly tone: string;
}) {
  return (
    <div className="rounded border bg-muted/20 px-2 py-1.5 font-mono text-[11px]">
      <div className="mb-0.5 flex items-center gap-1.5">
        <span className={`font-bold ${tone}`}>{prefix}</span>
        <Badge className="px-1 py-0 text-[10px]" variant="outline">
          {item.kind}
        </Badge>
        {item.confluent === undefined ? null : (
          <Badge
            className="px-1 py-0 text-[10px]"
            variant={item.confluent ? "default" : "secondary"}
          >
            {item.confluent ? "confluent" : "coordinated"}
          </Badge>
        )}
      </div>
      <div className="break-all">{formatLiveValue(item.form)}</div>
    </div>
  );
}

function ProllyDiffCard({
  diff,
  label,
}: {
  readonly diff: LionProllyDiffResult;
  readonly label: string | null;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-xs">
          Merkle Diff vs{" "}
          <code className="rounded bg-muted px-1 py-0.5">
            {label ?? "remote"}
          </code>
        </span>
        <Badge variant={diff.identical ? "default" : "secondary"}>
          {diff.identical ? "Identical Roots" : "Diverged"}
        </Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 font-mono text-[11px] text-muted-foreground">
        <div className="rounded bg-muted/30 p-1.5">
          <div className="font-sans text-[10px] uppercase">Local Root</div>
          <div title={diff.localRoot.hash}>
            {shortHash(diff.localRoot.hash)} ({diff.localRoot.count})
          </div>
        </div>
        <div className="rounded bg-muted/30 p-1.5">
          <div className="font-sans text-[10px] uppercase">Remote Root</div>
          <div title={diff.remoteRoot.hash}>
            {shortHash(diff.remoteRoot.hash)} ({diff.remoteRoot.count})
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <Badge variant="outline">
          {diff.fetchedBlocks} blocks · {diff.roundTrips} RT
        </Badge>
        <Badge variant="default">{diff.confluentAdded} confluent</Badge>
        <Badge variant="secondary">{diff.coordinatedAdded} coordinated</Badge>
      </div>
      {diff.identical ? (
        <p className="text-center text-muted-foreground text-xs">
          Local and remote Prolly trees match byte-for-byte.
        </p>
      ) : (
        <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
          {diff.added.map((item) => (
            <ProllyDiffEntryRow
              item={item}
              key={`add-${item.key}`}
              prefix="+"
              tone="text-emerald-600 dark:text-emerald-400"
            />
          ))}
          {diff.updated.map((item) => (
            <ProllyDiffEntryRow
              item={item}
              key={`upd-${item.key}`}
              prefix="~"
              tone="text-amber-600 dark:text-amber-400"
            />
          ))}
          {diff.removed.map((item) => (
            <ProllyDiffEntryRow
              item={item}
              key={`rem-${item.key}`}
              prefix="-"
              tone="text-rose-600 dark:text-rose-400"
            />
          ))}
        </div>
      )}
    </div>
  );
}

function QuorumStatusCard({
  busy,
  onElect,
  quorum,
}: {
  readonly busy: boolean;
  readonly onElect: () => void;
  readonly quorum: Extract<LionQuorumStatus, { readonly enabled: true }>;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <VoteIcon className="size-3.5 text-primary" />
          <span className="font-medium text-xs">Quorum WAL Consensus</span>
        </div>
        <Badge variant={quorum.role === "leader" ? "default" : "secondary"}>
          {quorum.role} · term {quorum.term}
        </Badge>
      </div>
      <p className="font-mono text-[11px] text-muted-foreground">
        node {quorum.nodeId} · commitIndex {quorum.commitIndex} · quorum{" "}
        {quorum.quorumSize}/{quorum.peers.length}
        {quorum.leaderId ? ` · leader ${quorum.leaderId}` : ""}
      </p>
      <Button
        disabled={busy}
        onClick={onElect}
        size="sm"
        type="button"
        variant="outline"
      >
        <VoteIcon data-icon="inline-start" />
        Trigger Election
      </Button>
    </div>
  );
}

function SyncDiffTab({
  liveServer,
  snapshot,
}: {
  readonly liveServer: LiveServerController;
  readonly snapshot: LiveServerSnapshot;
}) {
  const [peerUrl, setPeerUrl] = useState("http://127.0.0.1:4101");
  const diff = liveServer.prollyDiff;
  const syncSummary = liveServer.prollySyncSummary;
  const otherBranches = snapshot.branches.filter(
    (name) => name !== liveServer.branch
  );

  const handleDiffPeer = async () => {
    const trimmed = peerUrl.trim();
    if (!trimmed) {
      return;
    }
    try {
      const res = await liveServer.diffProlly({ peerUrl: trimmed });
      if (res) {
        toast.success(
          res.identical
            ? "Prolly Merkle roots are identical"
            : `Diff computed in ${res.fetchedBlocks} blocks (${res.roundTrips} round-trip${res.roundTrips === 1 ? "" : "s"})`
        );
      }
    } catch {
      // Displayed in error alert.
    }
  };

  const handleSyncPeer = async () => {
    const trimmed = peerUrl.trim();
    if (!trimmed) {
      return;
    }
    try {
      const res = await liveServer.syncFromPeer(trimmed);
      if (res) {
        toast.success(
          `Synced ${res.mergedFacts} confluent fact${res.mergedFacts === 1 ? "" : "s"} in ${res.fetchedBlocks} blocks (r${res.revision})`
        );
      }
    } catch {
      // Displayed in error alert.
    }
  };

  const handleElect = async () => {
    try {
      const res = await liveServer.electQuorum();
      if (res) {
        toast.success(
          res.elected
            ? `Elected leader for term ${res.status.term}`
            : `Election completed (role: ${res.status.role}, term ${res.status.term})`
        );
      }
    } catch {
      // Displayed in error alert.
    }
  };

  return (
    <TabsContent className="flex flex-col gap-3 pt-2" value="sync">
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <Label className="text-xs" htmlFor="live-peer-url">
          Peer Lion Server URL (Prolly Merkle Diff &amp; Sync)
        </Label>
        <Input
          autoComplete="off"
          id="live-peer-url"
          onChange={(event) => setPeerUrl(event.target.value)}
          placeholder="http://127.0.0.1:4101"
          value={peerUrl}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={liveServer.busy || peerUrl.trim() === ""}
            onClick={() => handleDiffPeer().catch(() => undefined)}
            size="sm"
            type="button"
            variant="outline"
          >
            <ArrowLeftRightIcon data-icon="inline-start" />
            Diff Peer
          </Button>
          <Button
            disabled={
              liveServer.busy ||
              peerUrl.trim() === "" ||
              snapshot.mode === "replica"
            }
            onClick={() => handleSyncPeer().catch(() => undefined)}
            size="sm"
            type="button"
          >
            <RefreshCwIcon data-icon="inline-start" />
            Sync Confluent
          </Button>
        </div>

        {otherBranches.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Or diff branch:</span>
            {otherBranches.map((targetBranch) => (
              <Button
                disabled={liveServer.busy}
                key={targetBranch}
                onClick={() =>
                  liveServer.diffProlly({ targetBranch }).catch(() => undefined)
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                <GitBranchIcon data-icon="inline-start" />
                {targetBranch}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {syncSummary ? (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
          <p className="font-medium text-emerald-700 dark:text-emerald-300">
            Peer Sync Complete · r{syncSummary.revision}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            merged {syncSummary.mergedFacts} fact
            {syncSummary.mergedFacts === 1 ? "" : "s"} ·{" "}
            {syncSummary.fetchedBlocks} block
            {syncSummary.fetchedBlocks === 1 ? "" : "s"} ·{" "}
            {syncSummary.roundTrips} round-trip
            {syncSummary.roundTrips === 1 ? "" : "s"}
            {syncSummary.skippedRelations.length > 0
              ? ` · skipped coordinated: ${syncSummary.skippedRelations.join(", ")}`
              : ""}
          </p>
        </div>
      ) : null}

      {diff ? (
        <ProllyDiffCard diff={diff} label={liveServer.prollyDiffLabel} />
      ) : (
        <p className="rounded-md border border-dashed p-3 text-center text-muted-foreground text-xs">
          Enter a peer <code>lion serve</code> URL (or click a branch) to
          compute an O(diff) Prolly Merkle diff and sync confluent relations
          coordination-free.
        </p>
      )}

      {snapshot.quorum.enabled ? (
        <QuorumStatusCard
          busy={liveServer.busy}
          onElect={() => handleElect().catch(() => undefined)}
          quorum={snapshot.quorum}
        />
      ) : null}
    </TabsContent>
  );
}

function CalmMerkleTab({
  liveServer,
  snapshot,
}: {
  readonly liveServer: LiveServerController;
  readonly snapshot: LiveServerSnapshot;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopySchema = async () => {
    if (!liveServer.schemaText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(liveServer.schemaText);
      setCopied(true);
      toast.success("Copied Draft 2020-12 JSON Schema");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <TabsContent className="flex flex-col gap-3 pt-2" value="inspect">
      <div className="rounded-lg border p-3">
        <div className="mb-2 flex items-center gap-2">
          <HashIcon className="size-3.5 text-primary" />
          <span className="font-medium text-xs">Prolly Merkle Root</span>
          <Badge className="ml-auto" variant="outline">
            r{snapshot.merkle.revision}
          </Badge>
        </div>
        <p className="break-all font-mono text-xs" title={snapshot.merkle.hash}>
          {shortHash(snapshot.merkle.hash)}
        </p>
        <p className="mt-1 text-muted-foreground text-xs">
          {snapshot.merkle.count} entries · height {snapshot.merkle.height} ·{" "}
          {snapshot.totalFacts} base facts · {snapshot.rules} rules
        </p>
      </div>

      <div className="rounded-lg border p-3">
        <div className="mb-2 flex items-center gap-2">
          <ShieldCheckIcon className="size-3.5 text-primary" />
          <span className="font-medium text-xs">CALM Monotonicity</span>
          <Badge
            className="ml-auto"
            variant={snapshot.calm.coordinationFree ? "default" : "secondary"}
          >
            {snapshot.calm.coordinationFree
              ? "Coordination-Free"
              : "Needs Coordination"}
          </Badge>
        </div>

        <div className="flex flex-col gap-2 text-xs">
          <div>
            <span className="text-muted-foreground">
              Confluent relations ({snapshot.calm.confluentRelations.length}):
            </span>
            <div className="mt-1 flex flex-wrap gap-1">
              {snapshot.calm.confluentRelations.length === 0 ? (
                <span className="text-muted-foreground">none</span>
              ) : (
                snapshot.calm.confluentRelations.map((rel) => (
                  <Badge key={rel} variant="outline">
                    {rel}
                  </Badge>
                ))
              )}
            </div>
          </div>

          <div>
            <span className="text-muted-foreground">
              Coordinated relations ({snapshot.calm.coordinatedRelations.length}
              ):
            </span>
            <div className="mt-1 flex flex-wrap gap-1">
              {snapshot.calm.coordinatedRelations.length === 0 ? (
                <span className="text-muted-foreground">none</span>
              ) : (
                snapshot.calm.coordinatedRelations.map((rel) => (
                  <Badge key={rel} variant="secondary">
                    {rel}
                  </Badge>
                ))
              )}
            </div>
          </div>

          {snapshot.calm.points.length > 0 ? (
            <>
              <Separator />
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">
                  Points of order ({snapshot.calm.points.length}):
                </span>
                {snapshot.calm.points.map((point) => (
                  <div
                    className="rounded bg-muted/40 px-2 py-1 font-mono text-[11px]"
                    key={`${point.target}-${point.kind}-${point.reason}`}
                  >
                    <span className="font-semibold">{point.target}</span> [
                    {point.kind}]: {point.reason}
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {snapshot.relations.length > 0 ? (
        <div className="rounded-lg border p-3">
          <p className="mb-2 font-medium text-xs">
            Relations ({snapshot.relations.length})
          </p>
          <div className="flex flex-col gap-1.5 text-xs">
            {snapshot.relations.map((rel) => (
              <div
                className="flex items-center justify-between font-mono"
                key={rel.name}
              >
                <span>
                  {rel.name}({rel.columns.join(", ")})
                </span>
                <Badge variant="outline">{rel.facts} facts</Badge>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileJsonIcon className="size-3.5 text-primary" />
            <span className="font-medium text-xs">
              Constrained-Decoding JSON Schema
            </span>
          </div>
          <Badge variant="outline">{liveServer.schemaMode}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(["query", "mutation", "full"] as const).map((mode) => (
            <Button
              disabled={liveServer.busy}
              key={mode}
              onClick={() =>
                liveServer.loadProgramSchema(mode).catch(() => undefined)
              }
              size="sm"
              type="button"
              variant={
                liveServer.schemaMode === mode && liveServer.schemaText
                  ? "default"
                  : "outline"
              }
            >
              {mode}
            </Button>
          ))}
          {liveServer.schemaText ? (
            <Button
              className="ml-auto"
              onClick={() => handleCopySchema().catch(() => undefined)}
              size="sm"
              type="button"
              variant="ghost"
            >
              {copied ? (
                <CheckIcon data-icon="inline-start" />
              ) : (
                <CopyIcon data-icon="inline-start" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          ) : null}
        </div>
        {liveServer.schemaText ? (
          <pre className="max-h-40 overflow-auto rounded bg-muted/30 p-2 font-mono text-[11px]">
            {liveServer.schemaText}
          </pre>
        ) : null}
      </div>
    </TabsContent>
  );
}

export function LiveServerPanel({
  liveServer,
  onLoadSource,
  onOpenChange,
  open,
  sourceText,
}: LiveServerPanelProps) {
  const connected = liveServer.status === "connected";
  const snapshot = liveServer.snapshot;

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="flex w-full min-w-0 max-w-[100vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
        side="right"
      >
        <SheetHeader className="border-b px-5 py-4">
          <div className="flex items-center gap-2">
            <ServerIcon className="size-4 text-primary" />
            <SheetTitle>Live Lion Server</SheetTitle>
            <Badge
              className="ml-1"
              variant={connected ? "default" : "secondary"}
            >
              {connectionBadgeLabel(liveServer.status, snapshot?.revision ?? 0)}
            </Badge>
          </div>
          <SheetDescription>
            Connect the Fold Map editor to a running <code>lion serve</code>{" "}
            instance for durable commits, live SSE watches, copy-on-write
            branches, CALM analysis, and Prolly Merkle roots.
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <ConnectionForm liveServer={liveServer} />

          {liveServer.error ? (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>Server error</AlertTitle>
              <AlertDescription className="break-words font-mono text-xs">
                {liveServer.error}
              </AlertDescription>
            </Alert>
          ) : null}

          {connected && snapshot ? (
            <>
              <DocumentActionsCard
                liveServer={liveServer}
                onLoadSource={onLoadSource}
                snapshot={snapshot}
                sourceText={sourceText}
              />

              <Tabs
                className="flex min-h-0 flex-1 flex-col"
                defaultValue="watch"
              >
                <TabsList className="h-auto w-full flex-wrap">
                  <TabsTrigger value="watch">
                    <RadioIcon className="size-3.5" />
                    Watch
                    {liveServer.watching ? (
                      <Badge className="ml-1 px-1 py-0 text-[10px]">Live</Badge>
                    ) : null}
                  </TabsTrigger>
                  <TabsTrigger value="branches">
                    <GitBranchIcon className="size-3.5" />
                    Branches ({snapshot.branches.length})
                  </TabsTrigger>
                  <TabsTrigger value="sync">
                    <ArrowLeftRightIcon className="size-3.5" />
                    Sync &amp; Diff
                  </TabsTrigger>
                  <TabsTrigger value="ontology">
                    <BookOpenIcon className="size-3.5" />
                    Ontology
                  </TabsTrigger>
                  <TabsTrigger value="inspect">
                    <ShieldCheckIcon className="size-3.5" />
                    CALM &amp; Schema
                  </TabsTrigger>
                </TabsList>

                <WatchTab liveServer={liveServer} />
                <BranchesTab liveServer={liveServer} snapshot={snapshot} />
                <SyncDiffTab liveServer={liveServer} snapshot={snapshot} />
                <OntologyTab liveServer={liveServer} snapshot={snapshot} />
                <CalmMerkleTab liveServer={liveServer} snapshot={snapshot} />
              </Tabs>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
