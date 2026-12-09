// Generated from specs/rex/cli-contract-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single-source verified external binary contract registry for Superlogical Rex CLI subcommands, flags, terminal capture formats, and Server API RPC methods, shared by @lionlang/rex runtime verification and @lionlang/metrics static AST policy checks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] normalizeCliFlagToken strips inline =value suffixes while preserving bare flags (proved: true, proof/valid?: true)
 * - [prove] validateRexApiParams rejects legacy session.inspect and accepts valid session.view (proved: true, proof/valid?: true)
 * - [prove] validateRexCliFlags rejects --config on config check and --params on api call while accepting valid flags (proved: true, proof/valid?: true)
 * - [prove] isDeclaredRexTerminalFormat accepts text, html, and vt and rejects legacy plain (proved: true, proof/valid?: true)
 * - [prove] auditLiveSubcommandHelpFlags detects undocumented flags and accepts documented flags (proved: true, proof/valid?: true)
 */

export interface RexApiMethodContract {
  readonly allowed: readonly string[];
  readonly required: readonly string[];
}

export interface RexCliSubcommandContract {
  readonly flags: readonly string[];
}

export interface RexLiveMethodSchema {
  readonly properties: readonly string[];
  readonly required: readonly string[];
}

/** Global CLI flags accepted by every Superlogical Rex subcommand (verified against live `rex --help`). */
export const REX_CLI_GLOBAL_FLAGS: readonly string[] = ["-S", "--server", "-C", "--client", "--autostart", "--timeout", "--color", "-v", "--verbose", "-h", "--help"];

/** Canonical terminal capture formats accepted by `block.method` (`method: "format"`) in Rex API revision 31. */
export const REX_TERMINAL_CAPTURE_FORMATS: readonly string[] = ["text", "html", "vt"];

/** Declarative contract registry of every Rex Server API RPC method invoked by @lionlang/rex and its exact required/allowed parameter keys. */
export const REX_API_METHOD_CONTRACTS: Readonly<Record<string, RexApiMethodContract>> = { "block.close": { "allowed": ["session_id", "block_id", "window_id", "keep_last"], "required": ["session_id"] }, "block.method": { "allowed": ["session_id", "block_id", "method", "args"], "required": ["session_id", "block_id", "method"] }, "block_creator.list": { "allowed": [], "required": [] }, "client.perform": { "allowed": ["client_id", "action", "args", "origin", "session_id", "block_id", "timeout_ms"], "required": ["client_id", "action"] }, "data.connect": { "allowed": ["session_id", "block_id", "data_ref_id", "subprotocol"], "required": ["session_id", "block_id", "data_ref_id"] }, "help.all": { "allowed": [], "required": [] }, "session.focus_block": { "allowed": ["session_id", "block_id"], "required": ["session_id", "block_id"] }, "session.list": { "allowed": [], "required": [] }, "session.view": { "allowed": ["session_id"], "required": ["session_id"] }, "session.attach": { "allowed": ["session_id"], "required": ["session_id"] }, "session.bootstrap": { "allowed": ["event_scope", "preferred_session_id", "attach_session_ids", "data_tickets"], "required": ["event_scope"] }, "session.detach": { "allowed": ["session_id"], "required": ["session_id"] } };

/** Declarative contract registry of every Rex CLI subcommand path invoked by @lionlang/rex and its allowed local flags. */
export const REX_CLI_SUBCOMMAND_CONTRACTS: Readonly<Record<string, RexCliSubcommandContract>> = { "api call": { "flags": ["-s", "--session"] }, "config check": { "flags": ["--json"] }, "config reload": { "flags": ["--json"] }, "events": { "flags": ["-s", "--session", "--all", "--json"] }, "ls": { "flags": ["--json", "-q", "--quiet", "--short"] }, "new": { "flags": ["-c", "--cwd", "--keep-open", "--shell", "--interactive", "--env", "--window", "--json"] }, "open": { "flags": [] }, "run": { "flags": ["--split", "--ratio", "-b", "--block", "-s", "--session", "-w", "--window", "-c", "--cwd", "--keep-open", "--shell", "--interactive", "--env", "--label", "--focus", "--json", "--wait"] }, "version": { "flags": [] }, "wait": { "flags": ["-s", "--session", "-w", "--window", "--for", "--json"] } };

/** Normalizes a CLI flag token by stripping any inline `=value` suffix (e.g. `--focus=false` -> `--focus`). */
export const normalizeCliFlagToken = (token: string): string => {
  const eqIdx = (token).indexOf("=");
  if (eqIdx > 0) {
    return (token).slice(0, eqIdx);
  }
  return token;
};

/** Returns true iff `method` is registered in `REX_API_METHOD_CONTRACTS`. */
export const isDeclaredRexApiMethod = (method: string): boolean =>
  Object.hasOwn(REX_API_METHOD_CONTRACTS, method);

/** Returns true iff `subcommand` is registered in `REX_CLI_SUBCOMMAND_CONTRACTS`. */
export const isDeclaredRexCliSubcommand = (subcommand: string): boolean =>
  Object.hasOwn(REX_CLI_SUBCOMMAND_CONTRACTS, subcommand);

/** Returns true iff `format` is one of Rex's supported `block.method(format)` enum values (`text`, `html`, `vt`). */
export const isDeclaredRexTerminalFormat = (format: string): boolean =>
  (REX_TERMINAL_CAPTURE_FORMATS).includes(format);

/** Validates a Rex Server API RPC call's method name and parameter keys against `REX_API_METHOD_CONTRACTS`, returning any contract violations. */
export const validateRexApiParams = (method: string, paramKeys: readonly string[]): readonly string[] => {
  if (!(isDeclaredRexApiMethod(method))) {
    return [`${"undeclared Rex API method: "}${method}`];
  }
  const rawContract = (REX_API_METHOD_CONTRACTS)[method];
  const contract = typeof (rawContract) === "object" && (rawContract) !== null && !Array.isArray(rawContract) ? rawContract : { "allowed": [], "required": [] };
  const req = (contract).required;
  const allowed = (contract).allowed;
  const missingErrors = (req).flatMap(((k) => (paramKeys).includes(k) ? [] : [`${"method "}${method}${" missing required param: "}${k}`]));
  const unknownErrors = (paramKeys).flatMap(((k) => (allowed).includes(k) ? [] : [`${"method "}${method}${" received undeclared param: "}${k}`]));
  return [...(missingErrors), ...(unknownErrors)];
};

/** Validates a Rex CLI subcommand and its flag tokens against `REX_CLI_SUBCOMMAND_CONTRACTS` and `REX_CLI_GLOBAL_FLAGS`. */
export const validateRexCliFlags = (subcommand: string, flags: readonly string[]): readonly string[] => {
  if (!(isDeclaredRexCliSubcommand(subcommand))) {
    return [`${"undeclared Rex CLI subcommand: "}${subcommand}`];
  }
  const rawContract = (REX_CLI_SUBCOMMAND_CONTRACTS)[subcommand];
  const contract = typeof (rawContract) === "object" && (rawContract) !== null && !Array.isArray(rawContract) ? rawContract : { "flags": [] };
  const localFlags = (contract).flags;
  return (flags).flatMap(((rawFlag) => {
  const norm = normalizeCliFlagToken(rawFlag);
  if ((localFlags).includes(norm) || (REX_CLI_GLOBAL_FLAGS).includes(norm)) {
    return [];
  }
  return [`${"subcommand "}${subcommand}${" does not accept flag: "}${norm}`];
}));
};

/** Audits every contract in `REX_API_METHOD_CONTRACTS` against live `rex api call help.all` method schemas, detecting renamed methods or drifted required/allowed parameters. */
export const auditLiveHelpAllMethods = (liveMethods: Readonly<Record<string, RexLiveMethodSchema>>): readonly string[] => {
  const declaredMethods = [...(Object.keys(REX_API_METHOD_CONTRACTS))].sort();
  return (declaredMethods).flatMap(((method) => {
  if (!(Object.hasOwn(liveMethods, method))) {
    return [`${"live Rex help.all is missing declared API method: "}${method}`];
  }
  const rawContract = (REX_API_METHOD_CONTRACTS)[method];
  const contract = typeof (rawContract) === "object" && (rawContract) !== null && !Array.isArray(rawContract) ? rawContract : { "allowed": [], "required": [] };
  const rawLive = (liveMethods)[method];
  const live = typeof (rawLive) === "object" && (rawLive) !== null && !Array.isArray(rawLive) ? rawLive : { "properties": [], "required": [] };
  const cReq = (contract).required;
  const cAllowed = (contract).allowed;
  const lReq = (live).required;
  const lProps = (live).properties;
  const missingLiveReq = (lReq).flatMap(((rk) => (cReq).includes(rk) ? [] : [`${"contract for "}${method}${" omits live required param: "}${rk}`]));
  const unknownContractProps = (cAllowed).flatMap(((ak) => (lProps).includes(ak) ? [] : [`${"contract for "}${method}${" declares param absent from live schema: "}${ak}`]));
  return [...(missingLiveReq), ...(unknownContractProps)];
}));
};

/** Audits a subcommand's declared flags against its live `rex <subcommand> --help` output text. */
export const auditLiveSubcommandHelpFlags = (subcommand: string, helpText: string): readonly string[] => {
  if (!(isDeclaredRexCliSubcommand(subcommand))) {
    return [`${"undeclared Rex CLI subcommand: "}${subcommand}`];
  }
  if ((helpText).length === 0) {
    return [`${"empty help output for Rex CLI subcommand: "}${subcommand}`];
  }
  const rawContract = (REX_CLI_SUBCOMMAND_CONTRACTS)[subcommand];
  const contract = typeof (rawContract) === "object" && (rawContract) !== null && !Array.isArray(rawContract) ? rawContract : { "flags": [] };
  const subFlags = (contract).flags;
  return (subFlags).flatMap(((fl) => (helpText).includes(fl) ? [] : [`${"live help for rex "}${subcommand}${" does not document flag: "}${fl}`]));
};
