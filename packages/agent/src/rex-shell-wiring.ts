// Generated from specs/agent/rex-shell-wiring.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Gated Superlogical Rex ShellAdapter auto-wiring for @lionlang/agent: activates watchable RexShellAdapter panes only under --rex or $REX_BLOCK/$REX_SERVER when Rex is installed, with silent zero-cost no-op fallback in headless CI.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createRexShellAdapter, findRexBinary, type RexClient, type RexShellAdapter, type RexShellAdapterOptions, shouldEnableRexSupervision } from "@lionlang/rex";

export interface ResolveAgentRexShellOptions {
  readonly argv?: readonly string[];
  readonly client?: RexClient;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraAllowlist?: readonly string[];
  readonly rexFlag?: boolean;
  readonly sessionLabel?: string;
}

/** Creates a watchable, human-interruptible Rex ShellAdapter bound to @lionlang/agent. */
export const createAgentRexShellAdapter = (options?: RexShellAdapterOptions): RexShellAdapter =>
  createRexShellAdapter(options);

/** Preserves a parent RexShellAdapter when forking a subagent with an isolated workspaceRoot, falling back to createNodeShell for non-Rex shells. */
export const resolveForkedChildShell = <T>(forkShell: T | undefined, workspaceRoot: string | undefined, parentShell: T | undefined, createNodeShell: (cwd: string) => T): T | undefined => {
  if (forkShell !== undefined) {
    return forkShell;
  }
  if ((workspaceRoot === undefined) || (parentShell === undefined)) {
    return parentShell;
  }
  if (isRexShellAdapter(parentShell)) {
    return (createRexShellAdapter({ "cwd": workspaceRoot, "sessionLabel": parentShell.sessionLabel }) as unknown) as T;
  }
  return createNodeShell(workspaceRoot);
};

/** Type guard identifying a watchable RexShellAdapter by its subagent pane methods and sessionLabel. */
export const isRexShellAdapter = (shell: unknown): shell is RexShellAdapter =>
  ((typeof shell) === "object") && (shell !== null) && Object.hasOwn(shell, "openSubagentPane") && Object.hasOwn(shell, "sessionLabel");

/** Returns a watchable RexShellAdapter when --rex or $REX_BLOCK/$REX_SERVER is active and Rex is available; otherwise returns undefined for zero-cost silent no-op fallback in headless CI. */
export const resolveDefaultAgentShellAdapter = (options: ResolveAgentRexShellOptions = {  }): RexShellAdapter | undefined => {
  const env = options.env ?? process.env;
  const rexFlag = (options.rexFlag === true) || ((options.argv !== undefined) && options.argv.includes("--rex"));
  const enabled = shouldEnableRexSupervision(rexFlag, (env.REX_BLOCK ?? ""), (env.REX_SERVER ?? ""));
  if (!(enabled)) {
    return undefined;
  }
  if ((options.client === undefined) && (findRexBinary(env) === null)) {
    return undefined;
  }
  return createRexShellAdapter({ env, "sessionLabel": options.sessionLabel ?? "lion-agent", ...((options.client === undefined ? {  } : { "client": options.client })), ...((options.cwd === undefined ? {  } : { "cwd": options.cwd })), ...((options.extraAllowlist === undefined ? {  } : { "extraAllowlist": options.extraAllowlist })) });
};
