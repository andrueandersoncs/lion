/**
 * Pure `@lionlang/ui` Local-First Distributed Index Space (DIS) panel tab and action handler for `@lionlang/repl`.
 */

import type { UiNode } from "@lionlang/ui/types";
import type {
  LocalDisCommitMode,
  LocalDisController,
  LocalDisStateSnapshot,
} from "./dis-local-store";
import { ui } from "./ui-helpers";
import type { LiveServerConfig } from "./use-live-server";

export interface DisPanelUiState {
  readonly commitMode: LocalDisCommitMode;
  readonly diffTargetBranch: string;
  readonly newBranchName: string;
  readonly queryText: string;
}

export const createDisPanelUiState = (): DisPanelUiState => ({
  commitMode: "merge",
  diffTargetBranch: "main",
  newBranchName: "",
  queryText: JSON.stringify(["win", "?x"]),
});

/** Renders the Local-First DIS tab (IndexedDB/Memory Prolly store, branching, time-travel snapshot queries, audit, and SSE sync). */
export const buildDisTabUi = (
  dis: LocalDisStateSnapshot,
  uiState: DisPanelUiState,
  serverUrl: string
): UiNode => {
  const items: (UiNode | null)[] = [
    ui("kv", {
      columns: 3,
      id: "dis-summary-kv",
      items: [
        {
          label: "Local Storage",
          mono: true,
          value:
            dis.backendKind === "indexeddb"
              ? "IndexedDB (Tiered)"
              : "Memory (Tiered)",
        },
        { label: "Active Branch", mono: true, value: dis.activeBranch },
        {
          label: "Head CID",
          mono: true,
          value: dis.headCommitId ? dis.headCommitId.slice(0, 12) : "—",
        },
        {
          label: "Time-Travel Pin",
          mono: true,
          value: dis.selectedCommitId
            ? dis.selectedCommitId.slice(0, 12)
            : "HEAD",
        },
        { label: "Commits", mono: true, value: String(dis.commits.length) },
        {
          label: "SSE Stream",
          mono: true,
          value: dis.streaming ? "Streaming" : "Idle",
        },
      ],
      title: `Local-First DIS (${serverUrl || "offline"})`,
    }),
    dis.error
      ? ui(
          "alert",
          { id: "dis-error", title: "Local DIS error", tone: "error" },
          dis.error
        )
      : null,
    dis.lastSyncSummary
      ? ui(
          "alert",
          { id: "dis-sync-status", title: "DIS Sync", tone: "ok" },
          dis.lastSyncSummary
        )
      : null,
    ui(
      "row",
      { gap: "sm", id: "dis-primary-actions" },
      ui("select", {
        id: "dis-commit-mode-select",
        label: "Commit mode",
        onChange: { field: "commitMode", type: "dis-panel-field" },
        options: [
          { label: "Merge (keep other relations)", value: "merge" },
          { label: "Snapshot (replace whole DB)", value: "snapshot" },
        ],
        value: uiState.commitMode,
      }),
      ui("button", {
        action: { type: "dis-commit-doc" },
        disabled: dis.busy,
        id: "dis-btn-commit",
        label: "Commit Doc Locally",
        variant: "primary",
      }),
      ui("button", {
        action: { type: "dis-sync-server" },
        disabled: dis.busy,
        id: "dis-btn-sync",
        label: "Sync DIS from Server",
      }),
      ui("button", {
        action: {
          type: dis.streaming ? "dis-stream-stop" : "dis-stream-start",
        },
        disabled: dis.busy,
        id: "dis-btn-stream",
        label: dis.streaming ? "Stop SSE Stream" : "Start SSE Stream",
      }),
      ui("button", {
        action: { type: "dis-audit" },
        disabled: dis.busy,
        id: "dis-btn-audit",
        label: "Audit Blocks",
        variant: "ghost",
      })
    ),
    ui("list", {
      id: "dis-branch-list",
      items: dis.branches.map((branch) => ({
        badge: branch === dis.activeBranch ? "active" : undefined,
        id: branch,
        title: branch,
        tone: branch === dis.activeBranch ? "ok" : "muted",
      })),
      onSelect: { type: "dis-switch-branch" },
      selected: dis.activeBranch,
      title: "Local DIS Branches",
    }),
    ui(
      "row",
      { gap: "sm", id: "dis-branch-form" },
      ui("input", {
        id: "dis-new-branch-input",
        label: "New local branch",
        onChange: { field: "newBranchName", type: "dis-panel-field" },
        placeholder: "feature-offline",
        value: uiState.newBranchName,
      }),
      ui("button", {
        action: { type: "dis-create-branch" },
        disabled: dis.busy || uiState.newBranchName.trim() === "",
        id: "dis-btn-create-branch",
        label: "Create Branch",
      }),
      ui("input", {
        id: "dis-diff-branch-input",
        label: "Diff against branch",
        onChange: { field: "diffTargetBranch", type: "dis-panel-field" },
        placeholder: "main",
        value: uiState.diffTargetBranch,
      }),
      ui("button", {
        action: { type: "dis-diff-branch" },
        disabled: dis.busy || uiState.diffTargetBranch.trim() === "",
        id: "dis-btn-diff-branch",
        label: "Diff",
      })
    ),
    dis.commits.length > 0
      ? ui("list", {
          id: "dis-commit-list",
          items: dis.commits.map((c, idx) => ({
            badge: idx === 0 ? "HEAD" : `${c.relations.length} rels`,
            id: c.commitId,
            title: `${c.commitId.slice(0, 12)} (${c.relations.join(", ") || "empty"})`,
            tone: c.commitId === dis.selectedCommitId ? "ok" : "muted",
          })),
          onSelect: { type: "dis-select-commit" },
          selected: dis.selectedCommitId ?? dis.headCommitId ?? "",
          title: "Commit History (Select to Time-Travel)",
        })
      : ui(
          "text",
          { id: "dis-commits-empty", tone: "muted" },
          "No local commits yet. Click Commit Doc Locally or Sync DIS from Server."
        ),
    ui("textarea", {
      id: "dis-query-input",
      label: "Offline Snapshot Query (Lion JSON goal)",
      onChange: { field: "queryText", type: "dis-panel-field" },
      rows: 2,
      value: uiState.queryText,
    }),
    ui(
      "row",
      { gap: "sm", id: "dis-query-actions" },
      ui("button", {
        action: { type: "dis-run-query" },
        disabled: dis.busy,
        id: "dis-btn-run-query",
        label: dis.selectedCommitId
          ? `Query @ ${dis.selectedCommitId.slice(0, 8)}`
          : "Query Local Snapshot",
      }),
      dis.selectedCommitId
        ? ui("button", {
            action: { type: "dis-clear-commit" },
            id: "dis-btn-clear-commit",
            label: "Reset to HEAD",
            variant: "ghost",
          })
        : null
    ),
    dis.queryError
      ? ui(
          "alert",
          {
            id: "dis-query-err",
            title: "Snapshot query failed",
            tone: "error",
          },
          dis.queryError
        )
      : null,
    dis.queryResultText
      ? ui("code", { id: "dis-query-result" }, dis.queryResultText)
      : null,
    dis.auditReport
      ? ui(
          "alert",
          {
            id: "dis-audit-result",
            title:
              dis.auditReport.outcome === "ok"
                ? "DIS Audit Passed"
                : `DIS Audit: ${dis.auditReport.outcome}`,
            tone: dis.auditReport.outcome === "ok" ? "ok" : "error",
          },
          `Verified ${dis.auditReport.checkedCommits} commits and ${dis.auditReport.checkedBlocks} Prolly blocks (${dis.auditReport.issues.length} issues).`
        )
      : null,
    dis.diffReport
      ? ui(
          "code",
          { id: "dis-diff-result" },
          JSON.stringify(dis.diffReport, null, 2)
        )
      : null,
    dis.streamError
      ? ui(
          "alert",
          {
            id: "dis-stream-err",
            title: "DIS SSE stream error",
            tone: "error",
          },
          dis.streamError
        )
      : null,
    dis.streamEvents.length > 0
      ? ui("table", {
          columns: [
            { key: "id", label: "#" },
            { key: "epoch", label: "Epoch" },
            { key: "branch", label: "Branch" },
            { key: "commitId", label: "Commit" },
          ],
          id: "dis-stream-table",
          rowKey: "id",
          rows: dis.streamEvents.map((e) => ({
            branch: e.branch,
            commitId: e.commitId.slice(0, 12),
            epoch: String(e.epoch),
            id: String(e.id),
          })),
        })
      : null,
  ];
  return ui("stack", { gap: "md", id: "ls-tab-dis" }, ...items);
};

export interface DisActionContext {
  readonly dis: LocalDisController;
  readonly getPanelState: () => DisPanelUiState;
  readonly getServerConfig: () => LiveServerConfig;
  readonly getSourceText: () => string;
  readonly handleError: (error: unknown) => void;
  readonly setPanelState: (next: DisPanelUiState) => void;
  readonly showToast: (
    msg: string,
    tone?: "error" | "muted" | "ok" | "warn"
  ) => void;
}

const applyDisField = (
  panel: DisPanelUiState,
  field: string | undefined,
  value: unknown
): DisPanelUiState => {
  const text = String(value ?? "");
  if (field === "commitMode") {
    return {
      ...panel,
      commitMode: text === "snapshot" ? "snapshot" : "merge",
    };
  }
  if (field === "newBranchName") {
    return { ...panel, newBranchName: text };
  }
  if (field === "diffTargetBranch") {
    return { ...panel, diffTargetBranch: text };
  }
  if (field === "queryText") {
    return { ...panel, queryText: text };
  }
  return panel;
};

/** Handles all `dis-*` UI actions cleanly outside `editor.ts`. */
export const handleDisPanelAction = (
  ctx: DisActionContext,
  actionType: string,
  field: string | undefined,
  value: unknown
): boolean => {
  const panel = ctx.getPanelState();
  const handlers: Record<string, () => void> = {
    "dis-audit": () => {
      ctx.dis.runAudit().catch(ctx.handleError);
    },
    "dis-clear-commit": () => {
      ctx.dis.selectCommit(null);
    },
    "dis-commit-doc": () => {
      ctx.dis
        .commitDocument(ctx.getSourceText(), panel.commitMode)
        .then((c) =>
          ctx.showToast(
            `Committed locally (${panel.commitMode}, ${c.commitId.slice(0, 10)})`,
            "ok"
          )
        )
        .catch(ctx.handleError);
    },
    "dis-create-branch": () => {
      ctx.dis
        .createBranch(panel.newBranchName)
        .then(() => {
          ctx.setPanelState({ ...ctx.getPanelState(), newBranchName: "" });
          ctx.showToast("Created local DIS branch", "ok");
        })
        .catch(ctx.handleError);
    },
    "dis-diff-branch": () => {
      ctx.dis.diffAgainstBranch(panel.diffTargetBranch).catch(ctx.handleError);
    },
    "dis-panel-field": () => {
      ctx.setPanelState(applyDisField(panel, field, value));
    },
    "dis-run-query": () => {
      ctx.dis.querySnapshot(panel.queryText).catch(ctx.handleError);
    },
    "dis-select-commit": () => {
      ctx.dis.selectCommit(String(value ?? "") || null);
    },
    "dis-stream-start": () => {
      ctx.dis.startStream(ctx.getServerConfig()).catch(ctx.handleError);
    },
    "dis-stream-stop": () => {
      ctx.dis.stopStream();
    },
    "dis-switch-branch": () => {
      ctx.dis.switchBranch(String(value ?? "main")).catch(ctx.handleError);
    },
    "dis-sync-server": () => {
      ctx.dis
        .syncFromServer(ctx.getServerConfig())
        .then(() => ctx.showToast("Synced DIS from server", "ok"))
        .catch(ctx.handleError);
    },
  };
  const handler = handlers[actionType];
  if (handler === undefined) {
    return false;
  }
  handler();
  return true;
};
