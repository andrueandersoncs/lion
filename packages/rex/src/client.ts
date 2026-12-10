import { execFile, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  auditLiveHelpAllMethods,
  auditLiveSubcommandHelpFlags,
  REX_CLI_SUBCOMMAND_CONTRACTS,
  type RexLiveMethodSchema,
} from "./cli-contract-kernel.ts";
import {
  hasLionRexBlock,
  patchRexInitLua,
  removeLionFromRexInitLua,
  renderLionRexLuaPlugin,
} from "./lua-kernel.ts";
import {
  chooseRexAttachmentTier,
  REX_SUPPORTED_MAX_API_REV,
  REX_SUPPORTED_MIN_API_REV,
} from "./protocol-kernel.ts";
import { REX_DATA_SUBPROTOCOL } from "./pty-stream-kernel.ts";
import {
  createRexControlSessionManager,
  type RexControlDataTicket,
  type RexControlSessionManager,
  type RexDataEndpoint,
} from "./pty-stream-transport.ts";

export interface RexCommandResult {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

export interface RexHelpMethod {
  readonly description?: string;
  readonly input_schema?: Readonly<Record<string, unknown>>;
  readonly method?: string;
  readonly name?: string;
  readonly output_schema?: Readonly<Record<string, unknown>>;
}

export interface RexHelpCatalog {
  readonly apiRevision: number | null;
  readonly blockTypes: Readonly<Record<string, unknown>>;
  readonly methods: ReadonlyMap<string, RexHelpMethod>;
  readonly versionBanner: string;
}

export interface RexClientOptions {
  readonly autostart?: boolean;
  readonly binary?: string | null;
  readonly controlEndpoint?: RexDataEndpoint;
  readonly runner?: RexCommandRunner;
  readonly server?: string;
  readonly timeoutMs?: number;
}

export interface RexClient {
  readonly attachmentTier: () => Promise<"tier1-documented" | "tier2-live">;
  readonly binary: string | null;
  readonly callApi: (
    method: string,
    params?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly captureTerminalFormat: (
    sessionId: string,
    blockId: string,
    format?: "html" | "text" | "vt"
  ) => Promise<string>;
  readonly closeControl?: () => void;
  readonly focusBlock: (sessionId: string, blockId: string) => Promise<unknown>;
  readonly helpAll: () => Promise<RexHelpCatalog>;
  readonly inspectSession: (sessionId: string) => Promise<unknown>;
  readonly issueDataTicket?: (
    sessionId: string,
    blockId: string,
    dataRefId?: string,
    subprotocol?: string
  ) => Promise<RexControlDataTicket>;
  readonly listBlockCreators: () => Promise<unknown>;
  readonly listSessions: () => Promise<unknown>;
  readonly openUrl: (
    urlOrPath: string,
    client?: string
  ) => Promise<RexCommandResult>;
  readonly performClientAction: (
    clientId: string,
    action: string,
    args?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly runCommand: (
    args: readonly string[],
    cwd?: string,
    timeoutMs?: number
  ) => Promise<RexCommandResult>;
  readonly validateMethodCall: (
    method: string,
    params?: Readonly<Record<string, unknown>>
  ) => Promise<{ readonly ok: boolean; readonly reason?: string }>;
  readonly version: () => Promise<{
    readonly apiRevision: number | null;
    readonly banner: string;
  }>;
  readonly writeTerminal: (
    sessionId: string,
    blockId: string,
    data: string
  ) => Promise<unknown>;
}

export interface RexLuaSetupOptions {
  readonly bridgeUrl?: string;
  readonly canvasKey?: string;
  readonly checkKey?: string;
  readonly configPath?: string;
  readonly lionBin?: string;
  readonly pickKey?: string;
  readonly rexClient?: RexClient;
  readonly sidecarKey?: string;
  readonly skipReload?: boolean;
}

export interface RexLuaSetupResult {
  readonly backupPath: string | null;
  readonly checked: boolean;
  readonly configPath: string;
  readonly ok: boolean;
  readonly pluginPath: string;
  readonly reloaded: boolean;
  readonly rolledBack: boolean;
  readonly warning?: string;
}

export interface RexLiveContractReport {
  readonly apiErrors: readonly string[];
  readonly apiRevision: number | null;
  readonly binary: string | null;
  readonly cliErrors: readonly string[];
  readonly luaErrors: readonly string[];
  readonly ok: boolean;
  readonly versionBanner: string;
}

export type RexCommandRunner = (
  binary: string,
  args: readonly string[],
  opts?: { readonly cwd?: string; readonly timeoutMs?: number }
) => Promise<RexCommandResult>;

const execFileAsync = promisify(execFile);

const MACOS_REX_CLI =
  "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";

const API_REV_RE = /api:\s*revision\s*(\d+)/i;

const UNIX_SCHEME_RE = /^unix:\/\//;

const defaultRunner = async (
  binary: string,
  args: readonly string[],
  opts: { readonly cwd?: string; readonly timeoutMs?: number } | undefined
) => {
  try {
    const res = await execFileAsync(binary, [...args], {
      cwd: opts?.cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      timeout: opts?.timeoutMs ?? 15_000,
    });
    return { exitCode: 0, stderr: res.stderr ?? "", stdout: res.stdout ?? "" };
  } catch (error) {
    const err = error as {
      readonly code?: number | string;
      readonly killed?: boolean;
      readonly message?: string;
      readonly signal?: string | null;
      readonly stderr?: string;
      readonly stdout?: string;
    };
    const rawStderr = err.stderr ?? err.message ?? String(error);
    const timedOut =
      (err.killed === true || err.code === "ETIMEDOUT") &&
      !rawStderr.toLowerCase().includes("timed out");
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stderr: timedOut ? `${rawStderr} (timed out)` : rawStderr,
      stdout: err.stdout ?? "",
    };
  }
};

export const findRexBinary = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string | null => {
  if (env.REX_BIN && existsSync(env.REX_BIN)) {
    return env.REX_BIN;
  }
  if (existsSync(MACOS_REX_CLI)) {
    return MACOS_REX_CLI;
  }
  const pathVal = env.PATH ?? "";
  for (const dir of pathVal.split(":")) {
    if (dir.length === 0) {
      continue;
    }
    const candidate = join(dir, "rex");
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
};

export const defaultRexSocketPath = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform
): string => {
  if (env.REX_SERVER && env.REX_SERVER.length > 0) {
    return env.REX_SERVER.replace(UNIX_SCHEME_RE, "");
  }
  if (platform === "darwin") {
    return join(
      homedir(),
      "Library",
      "Application Support",
      "rex",
      "server.sock"
    );
  }
  const xdg = env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
  return join(xdg, "rex", "server.sock");
};

export const verifyRexSocketOwnership = (socketPath: string): boolean => {
  if (!existsSync(socketPath)) {
    return false;
  }
  if (typeof process.getuid !== "function") {
    return true;
  }
  try {
    const st = statSync(socketPath);
    return st.uid === process.getuid();
  } catch (_err) {
    return false;
  }
};

export const createRexClient = (options: RexClientOptions = {}): RexClient => {
  const binary =
    options.binary === undefined ? findRexBinary() : options.binary;
  const runner = options.runner ?? defaultRunner;
  const autostart = options.autostart ?? false;
  let cachedCatalog: RexHelpCatalog | null = null;
  let controlManager: RexControlSessionManager | null = null;
  const resolveControlEndpoint = () => {
    if (options.controlEndpoint !== undefined) {
      return options.controlEndpoint;
    }
    if (options.runner !== undefined) {
      return null;
    }
    if (options.server && !UNIX_SCHEME_RE.test(options.server)) {
      return null;
    }
    const sockPath = options.server
      ? options.server.replace(UNIX_SCHEME_RE, "")
      : defaultRexSocketPath();
    return verifyRexSocketOwnership(sockPath) ? { socketPath: sockPath } : null;
  };
  const getControlManager = () => {
    if (controlManager !== null) {
      return controlManager;
    }
    const ep = resolveControlEndpoint();
    if (ep === null) {
      return null;
    }
    controlManager = createRexControlSessionManager({ endpoint: ep });
    return controlManager;
  };
  const closeControl = () => {
    if (controlManager !== null) {
      controlManager.close();
      controlManager = null;
    }
  };
  const baseFlags = () => {
    const flags = [] as string[];
    if (!autostart) {
      flags.push("--autostart=false");
    }
    if (options.server) {
      flags.push("-S", options.server);
    }
    return flags;
  };
  const runCommand = (
    args: readonly string[],
    cwd?: string,
    timeoutMs?: number
  ) => {
    if (!binary) {
      return Promise.resolve({
        exitCode: 127,
        stderr: "Rex CLI binary not found (set REX_BIN or install Rex).",
        stdout: "",
      });
    }
    const effectiveTimeoutMs = timeoutMs ?? options.timeoutMs;
    return runner(binary, [...baseFlags(), ...args], {
      ...(cwd === undefined ? {} : { cwd }),
      ...(effectiveTimeoutMs === undefined
        ? {}
        : { timeoutMs: effectiveTimeoutMs }),
    });
  };
  const version = async () => {
    if (!binary) {
      return { apiRevision: null, banner: "" };
    }
    const res = await runner(binary, ["version"], {
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
    });
    if (res.exitCode !== 0) {
      return { apiRevision: null, banner: res.stderr.trim() };
    }
    const banner = res.stdout.trim();
    const m = banner.match(API_REV_RE);
    return { apiRevision: m?.[1] ? Number(m[1]) : null, banner };
  };
  const helpAll = async () => {
    if (cachedCatalog) {
      return cachedCatalog;
    }
    const ver = await version();
    const res = await runCommand(["api", "call", "help.all"]);
    if (res.exitCode !== 0) {
      throw new Error(`rex api call help.all failed: ${res.stderr.trim()}`);
    }
    const raw = JSON.parse(res.stdout) as {
      readonly block_types?: Readonly<Record<string, unknown>>;
      readonly methods?:
        | readonly RexHelpMethod[]
        | Readonly<Record<string, RexHelpMethod>>;
    };
    const methods = new Map<string, RexHelpMethod>();
    const list = Array.isArray(raw.methods)
      ? raw.methods
      : Object.values(raw.methods ?? {});
    for (const entry of list) {
      const key = entry.name ?? entry.method;
      if (typeof key === "string" && key.length > 0) {
        methods.set(key, entry);
      }
    }
    cachedCatalog = {
      apiRevision: ver.apiRevision,
      blockTypes: raw.block_types ?? {},
      methods,
      versionBanner: ver.banner,
    };
    return cachedCatalog;
  };
  const validateMethodCall = async (
    method: string,
    params?: Readonly<Record<string, unknown>>
  ) => {
    const catalog = await helpAll();
    const def = catalog.methods.get(method);
    if (!def) {
      return {
        ok: false,
        reason: `Unknown Rex Server API method "${method}" (not listed in help.all)`,
      };
    }
    const schema = def.input_schema as
      | { readonly required?: readonly string[] }
      | undefined;
    if (schema?.required) {
      for (const field of schema.required) {
        if (!(params && field in params) || params[field] === undefined) {
          return {
            ok: false,
            reason: `Missing required parameter "${field}" for Rex API method "${method}"`,
          };
        }
      }
    }
    return { ok: true };
  };
  const callApi = async (
    method: string,
    params?: Readonly<Record<string, unknown>>
  ) => {
    if (
      method === "data.connect" &&
      params &&
      typeof params.session_id === "string" &&
      typeof params.block_id === "string"
    ) {
      const ctrl = getControlManager();
      if (ctrl !== null) {
        const dataRefId =
          typeof params.data_ref_id === "string"
            ? (params.data_ref_id as string)
            : "terminal";
        const subprotocol =
          typeof params.subprotocol === "string"
            ? (params.subprotocol as string)
            : REX_DATA_SUBPROTOCOL;
        return await ctrl.issueDataTicket(
          params.session_id as string,
          params.block_id as string,
          dataRefId,
          subprotocol
        );
      }
    }
    const args = ["api", "call", method];
    if (params && Object.keys(params).length > 0) {
      args.push(JSON.stringify(params));
    }
    const res = await runCommand(args);
    if (res.exitCode !== 0) {
      throw new Error(`rex api call ${method} failed: ${res.stderr.trim()}`);
    }
    return res.stdout.trim().length > 0 ? JSON.parse(res.stdout) : null;
  };
  const issueDataTicket = async (
    sessionId: string,
    blockId: string,
    dataRefId = "terminal",
    subprotocol: string = REX_DATA_SUBPROTOCOL
  ) => {
    const ctrl = getControlManager();
    if (ctrl !== null) {
      return await ctrl.issueDataTicket(
        sessionId,
        blockId,
        dataRefId,
        subprotocol
      );
    }
    return (await callApi("data.connect", {
      block_id: blockId,
      data_ref_id: dataRefId,
      session_id: sessionId,
      subprotocol,
    })) as RexControlDataTicket;
  };
  const attachmentTier = async () => {
    const ver = await version();
    const sockReady = verifyRexSocketOwnership(defaultRexSocketPath());
    const tier = chooseRexAttachmentTier(
      ver.apiRevision ?? 0,
      sockReady,
      REX_SUPPORTED_MIN_API_REV,
      REX_SUPPORTED_MAX_API_REV
    );
    return tier === "tier2-live" ? "tier2-live" : "tier1-documented";
  };
  return {
    attachmentTier,
    binary,
    callApi,
    captureTerminalFormat: async (sessionId, blockId, format = "text") => {
      const result = (await callApi("block.method", {
        args: { format },
        block_id: blockId,
        method: "format",
        session_id: sessionId,
      })) as
        | { readonly content?: string; readonly text?: string }
        | string
        | null;
      if (typeof result === "string") {
        return result;
      }
      return result?.content ?? result?.text ?? JSON.stringify(result ?? "");
    },
    focusBlock: (sessionId, blockId) =>
      callApi("session.focus_block", {
        block_id: blockId,
        session_id: sessionId,
      }),
    helpAll,
    inspectSession: (sessionId) =>
      callApi("session.view", { session_id: sessionId }),
    listBlockCreators: () => callApi("block_creator.list"),
    listSessions: () => callApi("session.list"),
    openUrl: (urlOrPath, client) =>
      runCommand([...(client ? ["-C", client] : []), "open", urlOrPath]),
    performClientAction: (clientId, action, args) =>
      callApi("client.perform", {
        action,
        ...(args === undefined ? {} : { args }),
        client_id: clientId,
        origin: "cli",
      }),
    runCommand,
    validateMethodCall,
    version,
    writeTerminal: (sessionId, blockId, data) =>
      callApi("block.method", {
        args: { data },
        block_id: blockId,
        method: "write",
        session_id: sessionId,
      }),
    closeControl,
    issueDataTicket,
  };
};

export const resolveRexConfigPath = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string => {
  if (env.REX_CONFIG && env.REX_CONFIG.length > 0) {
    return env.REX_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "rex", "init.lua");
};

export const setupRexLuaConfig = async (
  options: RexLuaSetupOptions = {}
): Promise<RexLuaSetupResult> => {
  const configPath = options.configPath ?? resolveRexConfigPath();
  const configDir = dirname(configPath);
  const pluginPath = join(configDir, "lion-rex.lua");
  const backupPath = `${configPath}.bak-rex-lion`;
  const client = options.rexClient ?? createRexClient();
  mkdirSync(configDir, { recursive: true });
  const existing = existsSync(configPath)
    ? readFileSync(configPath, "utf8")
    : "";
  const hadFile = existsSync(configPath);
  if (hadFile) {
    copyFileSync(configPath, backupPath);
  }
  const pluginLua = renderLionRexLuaPlugin(
    options.lionBin ?? "lion",
    options.bridgeUrl ?? "http://127.0.0.1:4173/?rex=1"
  );
  writeFileSync(pluginPath, pluginLua, "utf8");
  const nextInit = patchRexInitLua(
    existing,
    pluginPath,
    options.checkKey ?? "cmd+shift+l",
    options.pickKey ?? "cmd+shift+k",
    options.sidecarKey ?? "cmd+shift+i",
    options.canvasKey ?? "cmd+shift+y"
  );
  writeFileSync(configPath, nextInit, "utf8");
  if (!client.binary) {
    return {
      backupPath: hadFile ? backupPath : null,
      checked: false,
      configPath,
      ok: true,
      pluginPath,
      reloaded: false,
      rolledBack: false,
      warning:
        "Rex CLI not found; wrote files without running `rex config check`.",
    };
  }
  const check = await client.runCommand(["config", "check", configPath]);
  if (check.exitCode !== 0) {
    if (hadFile) {
      copyFileSync(backupPath, configPath);
    } else {
      writeFileSync(configPath, existing, "utf8");
    }
    return {
      backupPath: hadFile ? backupPath : null,
      checked: true,
      configPath,
      ok: false,
      pluginPath,
      reloaded: false,
      rolledBack: true,
      warning: `rex config check failed and rolled back init.lua: ${check.stderr.trim()}`,
    };
  }
  let reloaded = false;
  if (!options.skipReload) {
    const reload = await client.runCommand(["config", "reload"]);
    reloaded = reload.exitCode === 0;
  }
  return {
    backupPath: hadFile ? backupPath : null,
    checked: true,
    configPath,
    ok: true,
    pluginPath,
    reloaded,
    rolledBack: false,
  };
};

export const removeRexLuaConfig = async (
  options: { readonly configPath?: string; readonly rexClient?: RexClient } = {}
): Promise<{
  readonly configPath: string;
  readonly removed: boolean;
  readonly reloaded: boolean;
}> => {
  const configPath = options.configPath ?? resolveRexConfigPath();
  if (!existsSync(configPath)) {
    return { configPath, reloaded: false, removed: false };
  }
  const existing = readFileSync(configPath, "utf8");
  if (!hasLionRexBlock(existing)) {
    return { configPath, reloaded: false, removed: false };
  }
  writeFileSync(configPath, removeLionFromRexInitLua(existing), "utf8");
  const client = options.rexClient ?? createRexClient();
  let reloaded = false;
  if (client.binary) {
    const res = await client.runCommand(["config", "reload"]);
    reloaded = res.exitCode === 0;
  }
  return { configPath, reloaded, removed: true };
};

export const openInRexBrowser = (
  url: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): { readonly launched: boolean; readonly command: string } => {
  const browser = env.BROWSER;
  if (browser?.includes("rex-open")) {
    const child = spawn(browser, [url], { detached: true, stdio: "ignore" });
    child.unref();
    return { command: browser, launched: true };
  }
  const rexBin = findRexBinary(env);
  if (rexBin && (env.REX_BLOCK || env.REX_SERVER)) {
    const child = spawn(rexBin, ["open", url], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return { command: `${rexBin} open`, launched: true };
  }
  return { command: "", launched: false };
};

export const verifyRexLiveContracts = async (
  client: RexClient = createRexClient()
): Promise<RexLiveContractReport> => {
  if (!client.binary) {
    return {
      apiErrors: ["rex binary not found on host"],
      apiRevision: null,
      binary: null,
      cliErrors: [],
      luaErrors: [],
      ok: false,
      versionBanner: "",
    };
  }
  const ver = await client.version();
  const apiErrors = [] as string[];
  try {
    const catalog = await client.helpAll();
    const liveMap = {} as Record<string, RexLiveMethodSchema>;
    for (const __item0 of catalog.methods.entries()) {
      const name = __item0[0];
      const entry = __item0[1];
      const schema = entry.input_schema as
        | {
            readonly properties?: Readonly<Record<string, unknown>>;
            readonly required?: readonly string[];
          }
        | undefined;
      liveMap[name] = {
        properties: Object.keys(schema?.properties ?? {}),
        required: schema?.required ?? [],
      };
    }
    apiErrors.push(...auditLiveHelpAllMethods(liveMap));
  } catch (err) {
    apiErrors.push(err instanceof Error ? err.message : String(err));
  }
  const cliErrors = [] as string[];
  for (const subcmd of Object.keys(REX_CLI_SUBCOMMAND_CONTRACTS).sort()) {
    const helpRes = await client.runCommand([...subcmd.split(" "), "--help"]);
    if (helpRes.exitCode !== 0) {
      cliErrors.push(`rex ${subcmd} --help exited with ${helpRes.exitCode}`);
      continue;
    }
    cliErrors.push(
      ...auditLiveSubcommandHelpFlags(
        subcmd,
        `${helpRes.stdout}\n${helpRes.stderr}`
      )
    );
  }
  const luaErrors = [] as string[];
  const tmpDir = mkdtempSync(join(tmpdir(), "lion-rex-contract-"));
  try {
    const pluginPath = join(tmpDir, "lion.lua");
    const initPath = join(tmpDir, "init.lua");
    writeFileSync(
      pluginPath,
      renderLionRexLuaPlugin("lion", "http://127.0.0.1:3000/?rex=1"),
      "utf8"
    );
    writeFileSync(
      initPath,
      patchRexInitLua(
        "",
        pluginPath,
        "ctrl+shift+l",
        "ctrl+shift+k",
        "ctrl+shift+j",
        "ctrl+shift+g"
      ),
      "utf8"
    );
    const checkRes = await client.runCommand([
      "config",
      "check",
      initPath,
      "--json",
    ]);
    if (checkRes.exitCode !== 0) {
      luaErrors.push(
        `rex config check failed (exit ${checkRes.exitCode}): ${(checkRes.stderr || checkRes.stdout).trim()}`
      );
    }
  } finally {
    rmSync(tmpDir, { force: true, recursive: true });
  }
  return {
    apiErrors,
    apiRevision: ver.apiRevision,
    binary: client.binary,
    cliErrors,
    luaErrors,
    ok:
      apiErrors.length === 0 &&
      cliErrors.length === 0 &&
      luaErrors.length === 0,
    versionBanner: ver.banner,
  };
};
