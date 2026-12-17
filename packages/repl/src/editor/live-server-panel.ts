/**
 * Pure @lionlang/ui Live Lion Server panel dialog for @lionlang/repl.
 */

import type { UiNode } from "@lionlang/ui/types";
import type { LocalDisStateSnapshot } from "./dis-local-store";
import {
  buildDisTabUi,
  createDisPanelUiState,
  type DisPanelUiState,
} from "./dis-panel";
import { buildOntologyTabUi, type OntologyTabUiState } from "./ontology-tab";
import { ui } from "./ui-helpers";
import {
  formatLiveValue,
  type LiveServerStateSnapshot,
} from "./use-live-server";

export interface LiveServerPanelUiState {
  readonly activeTab:
    | "branches"
    | "connect"
    | "dis"
    | "ontology"
    | "schema"
    | "watch";
  readonly dis?: DisPanelUiState;
  readonly newBranchName: string;
  readonly ontology: OntologyTabUiState;
  readonly peerUrl: string;
}

const buildConnectTab = (liveServer: LiveServerStateSnapshot): UiNode => {
  const snap = liveServer.snapshot;
  const items: (UiNode | null)[] = [
    ui("input", {
      id: "ls-url",
      label: "Server URL",
      onChange: { field: "baseUrl", type: "server-config" },
      placeholder: "http://127.0.0.1:4100",
      value: liveServer.config.baseUrl,
    }),
    ui("input", {
      id: "ls-token",
      label: "Auth Token (tab memory only)",
      onChange: { field: "authToken", type: "server-config" },
      placeholder: "Bearer token",
      value: liveServer.config.authToken,
    }),
    ui(
      "row",
      { gap: "sm", id: "ls-connect-actions" },
      ui("button", {
        action: { type: "server-connect" },
        disabled: liveServer.busy,
        id: "ls-btn-connect",
        label: liveServer.status === "connected" ? "Reconnect" : "Connect",
        variant: "primary",
      }),
      liveServer.status === "connected"
        ? ui("button", {
            action: { type: "server-disconnect" },
            id: "ls-btn-disconnect",
            label: "Disconnect",
            variant: "ghost",
          })
        : null,
      ui("button", {
        action: { type: "server-load-demo" },
        id: "ls-btn-demo",
        label: "Load CALM Demo",
      }),
      ui("button", {
        action: { type: "server-load-ontology-demo" },
        id: "ls-btn-ont-demo",
        label: "Load Ontology Demo",
      })
    ),
  ];
  if (snap) {
    items.push(
      ui("kv", {
        columns: 3,
        id: "ls-summary-kv",
        items: [
          { label: "Branch", mono: true, value: snap.branch },
          { label: "Revision", mono: true, value: `r${snap.revision}` },
          { label: "Facts", mono: true, value: String(snap.totalFacts) },
          { label: "Rules", mono: true, value: String(snap.rules) },
          {
            label: "CALM Status",
            mono: true,
            value: snap.calm.coordinationFree ? "Monotone" : "Coordinated",
          },
          {
            label: "Merkle Root",
            mono: true,
            value: snap.merkle.hash.slice(0, 12),
          },
        ],
        title: `Connected (${snap.mode})`,
      }),
      ui(
        "row",
        { gap: "sm", id: "ls-exec-actions" },
        ui("button", {
          action: { type: "server-commit" },
          disabled: liveServer.busy,
          id: "ls-btn-commit",
          label: "Commit Document",
          variant: "primary",
        }),
        ui("button", {
          action: { type: "server-eval" },
          disabled: liveServer.busy,
          id: "ls-btn-eval",
          label: "Eval on Server",
        }),
        ui("button", {
          action: { type: "server-check" },
          disabled: liveServer.busy,
          id: "ls-btn-check",
          label: "Check",
        })
      ),
      ui("kv", {
        columns: 2,
        id: "ls-calm-kv",
        items: [
          {
            label: "Monotone Rules (CALM)",
            mono: true,
            value: snap.calm.monotoneRules.join(", ") || "—",
          },
          {
            label: "Non-Monotone Rules",
            mono: true,
            value: snap.calm.nonMonotoneRules.join(", ") || "—",
          },
        ],
        title: "CALM Coordination Analysis",
      })
    );
  }
  if (liveServer.lastResult) {
    items.push(
      ui(
        "card",
        {
          id: "ls-last-result",
          subtitle: `${liveServer.lastResult.kind} on ${liveServer.lastResult.branch} · r${liveServer.lastResult.revision}`,
          title: "Last Server Result",
        },
        ui(
          "code",
          { id: "ls-last-result-code" },
          formatLiveValue(liveServer.lastResult.value)
        )
      )
    );
  }
  return ui("stack", { gap: "md", id: "ls-tab-connect" }, ...items);
};

const buildBranchesTab = (
  liveServer: LiveServerStateSnapshot,
  uiState: LiveServerPanelUiState
): UiNode => {
  const snap = liveServer.snapshot;
  if (!snap) {
    return ui(
      "text",
      { id: "ls-branches-empty", tone: "muted" },
      "Connect to a server to manage branches and Prolly Merkle sync."
    );
  }
  return ui(
    "stack",
    { gap: "md", id: "ls-tab-branches" },
    ui("list", {
      id: "ls-branch-list",
      items: snap.branches.map((b) => ({
        badge: b === snap.branch ? "active" : undefined,
        id: b,
        title: b,
        tone: b === snap.branch ? "ok" : "muted",
      })),
      onSelect: { type: "server-switch-branch" },
      selected: snap.branch,
      title: "Branches",
    }),
    ui(
      "row",
      { gap: "sm", id: "ls-branch-form" },
      ui("input", {
        id: "ls-branch-name",
        label: "Branch name",
        onChange: { field: "newBranchName", type: "server-panel-field" },
        placeholder: "experiment",
        value: uiState.newBranchName,
      }),
      ui("button", {
        action: { action: "fork", type: "server-branch-action" },
        disabled: liveServer.busy || uiState.newBranchName.trim() === "",
        id: "ls-btn-fork",
        label: "Fork",
      }),
      ui("button", {
        action: { action: "merge", type: "server-branch-action" },
        disabled: liveServer.busy || snap.branch === "main",
        id: "ls-btn-merge",
        label: "Merge into main",
      })
    ),
    ui(
      "row",
      { gap: "sm", id: "ls-peer-form" },
      ui("input", {
        id: "ls-peer-url",
        label: "Peer URL for Prolly sync",
        onChange: { field: "peerUrl", type: "server-panel-field" },
        placeholder: "http://127.0.0.1:4101",
        value: uiState.peerUrl,
      }),
      ui("button", {
        action: { type: "server-diff-peer" },
        disabled: liveServer.busy || uiState.peerUrl.trim() === "",
        id: "ls-btn-diff-peer",
        label: "Diff Peer",
      }),
      ui("button", {
        action: { type: "server-sync-peer" },
        disabled: liveServer.busy || uiState.peerUrl.trim() === "",
        id: "ls-btn-sync-peer",
        label: "Sync Peer",
        variant: "primary",
      })
    ),
    liveServer.prollyDiff
      ? ui(
          "code",
          { id: "ls-prolly-diff" },
          JSON.stringify(liveServer.prollyDiff, null, 2)
        )
      : null,
    liveServer.prollySyncSummary
      ? ui(
          "alert",
          { id: "ls-prolly-sync", title: "Peer sync complete", tone: "ok" },
          `Merged ${liveServer.prollySyncSummary.mergedFacts} facts from ${liveServer.prollySyncSummary.peerUrl} (r${liveServer.prollySyncSummary.revision}).`
        )
      : null
  );
};

const buildWatchTab = (liveServer: LiveServerStateSnapshot): UiNode =>
  ui(
    "stack",
    { gap: "md", id: "ls-tab-watch" },
    ui("textarea", {
      id: "ls-watch-query",
      label: "SSE Watch Query (Lion JSON)",
      onChange: { type: "server-watch-query" },
      rows: 3,
      value: liveServer.watchQueryText,
    }),
    ui(
      "row",
      { gap: "sm", id: "ls-watch-actions" },
      ui("button", {
        action: {
          type: liveServer.watching
            ? "server-watch-stop"
            : "server-watch-start",
        },
        id: "ls-btn-watch-toggle",
        label: liveServer.watching ? "Stop Watch" : "Start Watch",
        variant: "primary",
      }),
      ui("button", {
        action: { type: "server-watch-clear" },
        id: "ls-btn-watch-clear",
        label: "Clear",
        variant: "ghost",
      })
    ),
    liveServer.watchError
      ? ui(
          "alert",
          { id: "ls-watch-err", title: "Watch error", tone: "error" },
          liveServer.watchError
        )
      : null,
    liveServer.watchEvents.length === 0
      ? ui(
          "text",
          { id: "ls-watch-empty", tone: "muted" },
          "No SSE events received yet."
        )
      : ui("table", {
          columns: [
            { key: "event", label: "Event" },
            { key: "revision", label: "Rev" },
            { key: "payload", label: "Payload" },
          ],
          id: "ls-watch-table",
          rowKey: "id",
          rows: liveServer.watchEvents.map((entry) => ({
            event: entry.event.event,
            id: String(entry.id),
            payload: JSON.stringify(entry.event).slice(0, 120),
            revision: String(entry.event.revision ?? "—"),
          })),
        })
  );

const buildSchemaTab = (liveServer: LiveServerStateSnapshot): UiNode =>
  ui(
    "stack",
    { gap: "md", id: "ls-tab-schema" },
    ui(
      "row",
      { gap: "sm", id: "ls-schema-actions" },
      ui("button", {
        action: { mode: "query", type: "server-fetch-schema" },
        disabled: liveServer.busy,
        id: "ls-schema-query",
        label: "Query Schema",
      }),
      ui("button", {
        action: { mode: "mutation", type: "server-fetch-schema" },
        disabled: liveServer.busy,
        id: "ls-schema-fact",
        label: "Mutation Schema",
      }),
      ui("button", {
        action: { mode: "full", type: "server-fetch-schema" },
        disabled: liveServer.busy,
        id: "ls-schema-program",
        label: "Full Schema",
      })
    ),
    liveServer.schemaText
      ? ui("code", { id: "ls-schema-code" }, liveServer.schemaText)
      : ui(
          "text",
          { id: "ls-schema-empty", tone: "muted" },
          "Fetch a constrained-decoding JSON Schema from the connected server."
        )
  );

export const buildLiveServerDialogUi = (
  open: boolean,
  liveServer: LiveServerStateSnapshot,
  uiState: LiveServerPanelUiState,
  localDis?: LocalDisStateSnapshot
): UiNode => {
  const activeBody =
    uiState.activeTab === "dis"
      ? localDis
        ? buildDisTabUi(
            localDis,
            uiState.dis ?? createDisPanelUiState(),
            liveServer.config.baseUrl
          )
        : ui(
            "text",
            { id: "ls-dis-unavailable", tone: "muted" },
            "Local-first DIS store is initializing."
          )
      : uiState.activeTab === "ontology"
        ? liveServer.snapshot
          ? buildOntologyTabUi(
              liveServer.snapshot,
              liveServer,
              uiState.ontology
            )
          : ui(
              "text",
              { id: "ls-ont-disconnected", tone: "muted" },
              "Connect to a server to inspect its governed ontology."
            )
        : uiState.activeTab === "branches"
          ? buildBranchesTab(liveServer, uiState)
          : uiState.activeTab === "watch"
            ? buildWatchTab(liveServer)
            : uiState.activeTab === "schema"
              ? buildSchemaTab(liveServer)
              : buildConnectTab(liveServer);
  if (!open) {
    return ui("dialog", {
      className: "live-server-dialog",
      closeAction: { type: "server-close" },
      id: "live-server-dialog",
      open: false,
      title: "Live Lion Server",
    });
  }
  return ui(
    "dialog",
    {
      className: "live-server-dialog",
      closeAction: { type: "server-close" },
      id: "live-server-dialog",
      open,
      title: "Live Lion Server",
    },
    liveServer.error
      ? ui(
          "alert",
          { id: "ls-error", title: "Server error", tone: "error" },
          liveServer.error
        )
      : null,
    ui(
      "tabs",
      {
        active: uiState.activeTab,
        id: "ls-tabs",
        onChange: { type: "server-tab" },
        tabs: [
          { id: "connect", label: "Server" },
          { id: "dis", label: "Local-First DIS" },
          { id: "ontology", label: "Ontology" },
          { id: "branches", label: "Branches & Sync" },
          { id: "watch", label: "SSE Watch" },
          { id: "schema", label: "JSON Schema" },
        ],
      },
      activeBody
    )
  );
};
