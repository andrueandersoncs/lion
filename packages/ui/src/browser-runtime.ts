import { createSession } from "@lionlang/core";
import { bindPlanSource } from "./why-plan.ts";

export {
  bindPlanSource,
  openPlanner,
  openPlanTarget,
  planFromSnapshot,
  planSource,
} from "./why-plan.ts";

/**
 * Browser runtime bootstrap, typed async browser host ports, and declarative
 * global keyboard shortcuts for Lion UI applications (`@lionlang/ui/browser-runtime`).
 */
import { Effect } from "effect";
import {
  buildPublicArtifactHtml as buildArtifactHtml,
  type PublicArtifactOptions,
} from "./artifact.ts";
import {
  expectedCtrlModifier,
  expectedMetaModifier,
  isEditableTagName,
  matchesShortcutModifiers,
  shouldBypassInputGuard,
} from "./browser-shortcuts-kernel.ts";
import { type RenderUiOptions, renderUi } from "./dom.ts";
import { createUiSession } from "./index.ts";
import { isUiNode } from "./types.ts";

/** Builds a standalone public HTML artifact page from a Lion UI program. */
export const buildPublicArtifactHtml = (
  options: PublicArtifactOptions
): string => buildArtifactHtml(options);

// ---------------------------------------------------------------------------
// Declarative global keyboard shortcuts
// ---------------------------------------------------------------------------

export interface KeyboardShortcutEventLike {
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly key: string;
  readonly metaKey?: boolean;
  readonly preventDefault?: () => void;
  readonly shiftKey?: boolean;
  readonly target?: unknown;
}

export interface KeyboardShortcutSpec {
  readonly action: unknown;
  /** When true, fires even while focus is inside `<input>`, `<textarea>`, or `contentEditable`. */
  readonly allowInInput?: boolean;
  readonly alt?: boolean;
  readonly ctrl?: boolean;
  readonly key: string;
  readonly meta?: boolean;
  /** Cross-platform primary modifier: Cmd (`metaKey`) on macOS, Ctrl (`ctrlKey`) elsewhere. */
  readonly mod?: boolean;
  readonly preventDefault?: boolean;
  readonly shift?: boolean;
  readonly value?: unknown;
}

const isEditableTarget = (target: unknown): boolean => {
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const el = target as {
    readonly isContentEditable?: boolean;
    readonly tagName?: string;
  };
  if (el.isContentEditable === true) {
    return true;
  }
  const tag = (el.tagName ?? "").toUpperCase();
  return isEditableTagName(tag);
};

/** Pure predicate checking whether a keyboard event matches a declarative shortcut spec. */
export const matchesKeyboardShortcut = (
  event: KeyboardShortcutEventLike,
  spec: KeyboardShortcutSpec,
  isMac = false
): boolean => {
  const lowerKey = spec.key.toLowerCase();
  if (event.key.toLowerCase() !== lowerKey) {
    return false;
  }
  const hasMod = spec.mod === true;
  const wantMeta = expectedMetaModifier(hasMod, spec.meta === true, isMac);
  const wantCtrl = expectedCtrlModifier(hasMod, spec.ctrl === true, isMac);
  const bypass = shouldBypassInputGuard(
    spec.allowInInput === true,
    hasMod,
    wantMeta,
    wantCtrl,
    lowerKey
  );
  return matchesShortcutModifiers(
    Boolean(event.metaKey),
    Boolean(event.ctrlKey),
    Boolean(event.altKey),
    Boolean(event.shiftKey),
    wantMeta,
    wantCtrl,
    spec.alt === true,
    spec.shift === true,
    bypass,
    isEditableTarget(event.target)
  );
};

export interface ShortcutTarget {
  readonly addEventListener: (
    type: string,
    listener: (event: KeyboardShortcutEventLike) => void
  ) => void;
  readonly removeEventListener: (
    type: string,
    listener: (event: KeyboardShortcutEventLike) => void
  ) => void;
}

const MAC_PLATFORM_RE = /mac|iphone|ipad/i;

const detectMacPlatform = (): boolean =>
  typeof navigator !== "undefined" &&
  MAC_PLATFORM_RE.test(navigator.platform ?? navigator.userAgent ?? "");

/**
 * Registers declarative global keyboard shortcuts on a window/document target
 * and returns a disposal callback.
 */
export const bindKeyboardShortcuts = (
  target: ShortcutTarget,
  shortcuts: readonly KeyboardShortcutSpec[],
  onDispatch: (action: unknown, value?: unknown) => void,
  isMac = detectMacPlatform()
): (() => void) => {
  if (shortcuts.length === 0) {
    return () => {
      // noop
    };
  }
  const listener = (event: KeyboardShortcutEventLike) => {
    for (const spec of shortcuts) {
      if (matchesKeyboardShortcut(event, spec, isMac)) {
        if (spec.preventDefault !== false) {
          event.preventDefault?.();
        }
        onDispatch(spec.action, spec.value ?? true);
        return;
      }
    }
  };
  target.addEventListener("keydown", listener);
  return () => {
    target.removeEventListener("keydown", listener);
  };
};

// ---------------------------------------------------------------------------
// Typed async browser host ports (Elm-style commands & subscriptions)
// ---------------------------------------------------------------------------

export interface BrowserPortContext {
  readonly emit: (action: unknown, value?: unknown) => void;
  readonly signal: AbortSignal;
}

export type BrowserPortHandler<TPayload = unknown, TResult = unknown> = (
  payload: TPayload,
  ctx: BrowserPortContext
) => Promise<TResult> | TResult | undefined;

export type BrowserPortSubscription = (
  ctx: BrowserPortContext
) => (() => void) | undefined;

export interface BrowserPortAction {
  readonly $port: string;
  readonly onError?: unknown;
  readonly onSuccess?: unknown;
  readonly payload?: unknown;
}

export const isBrowserPortAction = (
  value: unknown
): value is BrowserPortAction =>
  typeof value === "object" &&
  value !== null &&
  "$port" in value &&
  typeof (value as { $port?: unknown }).$port === "string";

export interface BrowserHostBridgeOptions {
  readonly onDispatch: (action: unknown, value?: unknown) => void;
  readonly onError?: (portName: string, error: unknown) => void;
  readonly onResult?: (portName: string, result: unknown) => void;
  readonly ports?: Readonly<Record<string, BrowserPortHandler>>;
  readonly shortcuts?: readonly KeyboardShortcutSpec[];
  readonly shortcutTarget?: ShortcutTarget | null;
  readonly subscriptions?: readonly BrowserPortSubscription[];
}

export interface BrowserHostBridge {
  readonly dispose: () => void;
  readonly invokePort: (
    portName: string,
    payload?: unknown,
    callbacks?: { readonly onError?: unknown; readonly onSuccess?: unknown }
  ) => Promise<unknown>;
  readonly registerPort: (name: string, handler: BrowserPortHandler) => void;
  readonly tryHandleAction: (action: unknown, value?: unknown) => boolean;
}

const resolveShortcutTarget = (
  override: ShortcutTarget | null | undefined
): ShortcutTarget | null => {
  if (override !== undefined) {
    return override;
  }
  return typeof window === "undefined"
    ? null
    : (window as unknown as ShortcutTarget);
};

/**
 * Creates a typed async browser host bridge for Web Workers, HTTP/SSE streams,
 * File System Access API, clipboard, and global keyboard shortcuts.
 */
export const createBrowserHostBridge = (
  options: BrowserHostBridgeOptions
): BrowserHostBridge => {
  const controller = new AbortController();
  const registry = new Map<string, BrowserPortHandler>(
    Object.entries(options.ports ?? {})
  );
  const cleanups: (() => void)[] = [];

  const ctx: BrowserPortContext = {
    emit: (action, value) => {
      if (!controller.signal.aborted) {
        options.onDispatch(action, value);
      }
    },
    signal: controller.signal,
  };

  for (const sub of options.subscriptions ?? []) {
    const unsub = sub(ctx);
    if (typeof unsub === "function") {
      cleanups.push(unsub);
    }
  }

  const reportPortError = (
    portName: string,
    err: unknown,
    onErrorAction: unknown
  ): void => {
    if (controller.signal.aborted) {
      return;
    }
    options.onError?.(portName, err);
    if (onErrorAction !== undefined) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.emit(onErrorAction, msg);
    }
  };

  const invokePort = async (
    portName: string,
    payload?: unknown,
    callbacks?: { readonly onError?: unknown; readonly onSuccess?: unknown }
  ): Promise<unknown> => {
    const handler = registry.get(portName);
    if (!handler) {
      const err = new Error(`Unknown browser host port "${portName}"`);
      reportPortError(portName, err, callbacks?.onError);
      throw err;
    }
    try {
      const result = await handler(payload, ctx);
      if (!controller.signal.aborted) {
        options.onResult?.(portName, result);
        if (callbacks?.onSuccess !== undefined) {
          ctx.emit(callbacks.onSuccess, result);
        }
      }
      return result;
    } catch (err) {
      reportPortError(portName, err, callbacks?.onError);
      throw err;
    }
  };

  const tryHandleAction = (action: unknown, value?: unknown): boolean => {
    if (!isBrowserPortAction(action)) {
      return false;
    }
    const payload = action.payload === undefined ? value : action.payload;
    invokePort(action.$port, payload, {
      onError: action.onError,
      onSuccess: action.onSuccess,
    }).catch(() => {
      // Handled via onError callback and port error hook.
    });
    return true;
  };

  if (options.shortcuts && options.shortcuts.length > 0) {
    const target = resolveShortcutTarget(options.shortcutTarget);
    if (target) {
      cleanups.push(
        bindKeyboardShortcuts(target, options.shortcuts, (action, value) => {
          if (!tryHandleAction(action, value)) {
            ctx.emit(action, value);
          }
        })
      );
    }
  }

  const registerPort = (name: string, handler: BrowserPortHandler): void => {
    registry.set(name, handler);
  };

  const dispose = (): void => {
    if (controller.signal.aborted) {
      return;
    }
    controller.abort();
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        // Ignore cleanup errors on teardown.
      }
    }
    cleanups.length = 0;
  };

  return {
    dispose,
    invokePort,
    registerPort,
    tryHandleAction,
  };
};

// ---------------------------------------------------------------------------
// Artifact mounter
// ---------------------------------------------------------------------------

export interface MountArtifactOptions extends RenderUiOptions {
  readonly onError?: (message: string) => void;
  readonly onPortError?: (portName: string, error: unknown) => void;
  readonly onPortResult?: (portName: string, result: unknown) => void;
  readonly onProgramLoaded?: (source: string) => void;
  readonly planWorker?: () => Worker;
  readonly ports?: Readonly<Record<string, BrowserPortHandler>>;
  readonly shortcuts?: readonly KeyboardShortcutSpec[];
  readonly shortcutTarget?: ShortcutTarget | null;
  readonly subscriptions?: readonly BrowserPortSubscription[];
}

/**
 * Mounts a live, interactive Lion program into `container` entirely in the
 * browser using `createUiSession` + `renderUi`, with optional typed async
 * browser host ports and global keyboard shortcuts.
 */
export const mountLionArtifact = (
  container: HTMLElement,
  program: unknown,
  options: MountArtifactOptions = {}
) => {
  const session = createUiSession();
  bindPlanSource(
    container,
    () => ({
      revision: String(session.database.revision),
      program: createSession({
        database: session.database,
      }).snapshot({ preserveHistory: true }) as readonly unknown[],
    }),
    options.planWorker
  );
  const showError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    options.onError?.(msg);
    const pre = container.ownerDocument.createElement("pre");
    pre.className = "lion-ui-code";
    pre.textContent = `Lion error: ${msg}`;
    container.replaceChildren(pre);
  };

  let inFlight = false;
  let queued: { readonly action: unknown; readonly value: unknown } | null =
    null;

  const enqueueDispatch = (action: unknown, value: unknown) => {
    queued = { action, value };
    flushDispatch();
  };

  const bridge = createBrowserHostBridge({
    onDispatch: (action, value) => enqueueDispatch(action, value),
    onError: (portName, err) => {
      options.onPortError?.(portName, err);
    },
    onResult: (portName, res) => {
      options.onPortResult?.(portName, res);
    },
    ...(options.ports ? { ports: options.ports } : {}),
    ...(options.shortcuts ? { shortcuts: options.shortcuts } : {}),
    ...(options.shortcutTarget === undefined
      ? {}
      : { shortcutTarget: options.shortcutTarget }),
    ...(options.subscriptions ? { subscriptions: options.subscriptions } : {}),
  });

  const flushDispatch = () => {
    if (inFlight || queued === null) {
      return;
    }
    const next = queued;
    queued = null;
    inFlight = true;
    Effect.runPromise(session.dispatch(next.action, next.value))
      .then((value) => {
        paint(value);
      })
      .catch(showError)
      .finally(() => {
        inFlight = false;
        flushDispatch();
      });
  };

  const paint = (value: unknown) => {
    if (isUiNode(value)) {
      renderUi(value, container, {
        ...options,
        onAction: (action, val) => {
          if (!bridge.tryHandleAction(action, val)) {
            enqueueDispatch(action, val);
          }
        },
      });
      return;
    }
    const pre = container.ownerDocument.createElement("pre");
    pre.className = "lion-ui-code";
    pre.textContent = JSON.stringify(value, null, 2);
    container.replaceChildren(pre);
  };

  const load = (nextProgram: unknown) =>
    Effect.runPromise(session.load(nextProgram))
      .then((res) => {
        paint(res);
        options.onProgramLoaded?.(
          typeof nextProgram === "string"
            ? nextProgram
            : JSON.stringify(nextProgram, null, 2)
        );
      })
      .catch(showError);

  load(program);
  return {
    bridge,
    dispose: () => bridge.dispose(),
    load,
    session,
  };
};

/** Auto-boots standalone HTML pages generated by `buildPublicArtifactHtml`. */
export const bootDocumentArtifact = (): void => {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.getElementById("lion-artifact-root");
  const scriptEl = document.getElementById("lion-artifact-program");
  if (!(root && scriptEl)) {
    return;
  }
  const theme =
    document.documentElement.dataset.lionTheme === "light" ? "light" : "dark";
  const sourceText = scriptEl.textContent ?? "null";
  mountLionArtifact(root, sourceText, { theme });

  const copyBtn = document.getElementById("lion-artifact-copy");
  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(sourceText).then(() => {
        const prev = copyBtn.textContent;
        copyBtn.textContent = "Copied JSON";
        setTimeout(() => {
          copyBtn.textContent = prev;
        }, 1400);
      });
    });
  }
};

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootDocumentArtifact);
  } else {
    bootDocumentArtifact();
  }
}
