/**
 * Structural node mutation helpers (replace/insert/delete/reorder/wrap) and
 * command-palette execution for `@lionlang/repl`.
 */

import { valueAtPath } from "./document";
import type { ReplActionState } from "./editor-actions";
import type { ReplToastState } from "./repl-ui";
import type { EditorController } from "./use-editor";

export interface EditorMutationDeps {
  readonly editor: EditorController;
  readonly focusSearch: () => void;
  readonly guardDestructive: (action: () => unknown) => void;
  readonly handleError: (error: unknown) => void;
  readonly render: () => void;
  readonly runCurrentRevision: () => Promise<void>;
  readonly saveDocument: (overwrite?: boolean) => Promise<boolean>;
  readonly showToast: (msg: string, tone?: ReplToastState["tone"]) => void;
  readonly state: ReplActionState;
  readonly triggerOpenFile: () => void;
}

export const createEditorMutations = (deps: EditorMutationDeps) => {
  const { editor, state, render, handleError, showToast } = deps;

  const openMutationDialog = (mode: "insert" | "replace", nodeId?: string) => {
    const targetId = nodeId ?? editor.selectedId;
    if (targetId && targetId !== editor.selectedId) {
      editor.setSelectedId(targetId);
    }
    const node = editor.selectedNode;
    if (!node) {
      return;
    }
    let source = "null";
    let needsPropertyKey = false;
    try {
      const currentVal = valueAtPath(editor.snapshot.sourceText, node.path);
      if (mode === "replace") {
        source = JSON.stringify(currentVal, null, 2);
      } else {
        needsPropertyKey = !Array.isArray(currentVal);
      }
    } catch {
      source = "null";
    }
    state.mutation = { key: "", mode, needsPropertyKey, source };
    state.mutationError = null;
    render();
  };

  const submitMutation = () => {
    const node = editor.selectedNode;
    if (!(state.mutation && node)) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(state.mutation.source);
    } catch (err) {
      state.mutationError =
        err instanceof Error ? err.message : "Invalid JSON expression.";
      render();
      return;
    }
    try {
      if (state.mutation.mode === "replace") {
        editor.applyIntent({ path: node.path, type: "replace", value: parsed });
      } else if (state.mutation.needsPropertyKey) {
        const propKey = state.mutation.key.trim();
        if (!propKey) {
          state.mutationError =
            "Enter a property name for the new record field.";
          render();
          return;
        }
        editor.applyIntent({
          key: propKey,
          parentPath: node.path,
          type: "insert",
          value: parsed,
        });
      } else {
        editor.applyIntent({
          index: node.children.length,
          parentPath: node.path,
          type: "insert",
          value: parsed,
        });
      }
      state.mutation = null;
      state.mutationError = null;
      render();
    } catch (err) {
      state.mutationError = err instanceof Error ? err.message : String(err);
      render();
    }
  };

  const deleteSelected = () => {
    const node = editor.selectedNode;
    if (!node?.parentId) {
      state.deleteOpen = false;
      render();
      return;
    }
    try {
      editor.applyIntent({ path: node.path, type: "remove" });
      editor.setSelectedId(node.parentId);
      state.deleteOpen = false;
      render();
    } catch (err) {
      handleError(err);
    }
  };

  const reorderNode = (id: string, direction: -1 | 1) => {
    const gp = editor.graphProjection;
    const node = gp?.nodes.find((n) => n.id === id);
    if (!node?.parentId) {
      return;
    }
    const parent = gp?.nodes.find((n) => n.id === node.parentId);
    if (!parent) {
      return;
    }
    const nextIndex = Math.max(
      0,
      Math.min(parent.children.length - 1, node.order + direction)
    );
    if (nextIndex === node.order) {
      return;
    }
    try {
      editor.applyIntent({
        index: nextIndex,
        path: node.path,
        targetParentPath: parent.path,
        type: "move",
      });
    } catch (err) {
      handleError(err);
    }
  };

  const wrapInQuote = (id: string) => {
    const node = editor.graphProjection?.nodes.find((n) => n.id === id);
    if (!node) {
      return;
    }
    try {
      const currentVal = valueAtPath(editor.snapshot.sourceText, node.path);
      editor.applyIntent({
        path: node.path,
        type: "replace",
        value: ["quote", currentVal],
      });
    } catch (err) {
      handleError(err);
    }
  };

  const executePaletteCommand = (commandId: string) => {
    state.paletteOpen = false;
    state.paletteQuery = "";
    render();
    switch (commandId) {
      case "run-current":
        deps.runCurrentRevision().catch(handleError);
        break;
      case "new-doc":
        deps.guardDestructive(editor.newDocument);
        break;
      case "open-doc":
        deps.triggerOpenFile();
        break;
      case "save-doc":
        deps.saveDocument().catch(handleError);
        break;
      case "save-as":
        editor.saveAs().catch(handleError);
        break;
      case "load-jev":
        deps.guardDestructive(editor.loadJevExample);
        break;
      case "live-server":
        state.serverOpen = true;
        render();
        break;
      case "dynamic-doc":
        state.dynamicDocOpen = true;
        render();
        break;
      case "toggle-hole-preview":
        editor.setHolePreview(!editor.holePreview);
        showToast(
          editor.holePreview
            ? "Core Typed-Hole Live Incomplete Eval enabled"
            : "Strict exact evaluation mode enabled (typed holes paused)",
          "ok"
        );
        break;
      case "undo":
        editor.undo();
        break;
      case "redo":
        editor.redo();
        break;
      case "replace-selected":
        openMutationDialog("replace");
        break;
      case "add-child":
        openMutationDialog("insert");
        break;
      case "focus-search":
        deps.focusSearch();
        break;
      default:
        break;
    }
  };

  return {
    deleteSelected,
    executePaletteCommand,
    openMutationDialog,
    reorderNode,
    submitMutation,
    wrapInQuote,
  };
};
