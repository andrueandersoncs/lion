// Generated from specs/metrics/policy-external-cli-contracts.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension statically AST-auditing every external CLI subcommand/flag and Server API RPC invocation across any workspace package that declares specs/<pkg>/cli-contract-kernel.lion.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createSourceFile, type Expression, forEachChild, isArrayLiteralExpression, isCallExpression, isIdentifier, isNoSubstitutionTemplateLiteral, isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral, type Node, ScriptKind, ScriptTarget } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ExternalApiContractEntry {
  readonly allowed: readonly string[];
  readonly required: readonly string[];
}

export interface ExternalCliContractBundle {
  readonly apiMethods: Readonly<Record<string, ExternalApiContractEntry>>;
  readonly cliSubcommands: Readonly<Record<string, readonly string[]>>;
  readonly globalFlags: readonly string[];
  readonly pkg: string;
  readonly terminalFormats: readonly string[];
}

export interface ExternalApiCallAudit {
  readonly detail: string;
  readonly file: string;
  readonly method: string;
  readonly pkg: string;
  readonly valid: boolean;
}

export interface ExternalCliCallAudit {
  readonly detail: string;
  readonly file: string;
  readonly pkg: string;
  readonly subcommand: string;
  readonly valid: boolean;
}

export interface ExternalContractAuditResult {
  readonly apiAudits: readonly ExternalApiCallAudit[];
  readonly cliAudits: readonly ExternalCliCallAudit[];
}

interface RawSpecConstant {
  readonly name?: unknown;
  readonly value?: unknown;
}

interface RawContractSpec {
  readonly constants?: readonly RawSpecConstant[];
}

const decodeLionString = (node: unknown): string | undefined => {
  if ((typeof node) === "string") {
    return node as string;
  }
  if (Array.isArray(node) && (node[0] === "quote") && ((typeof node[1]) === "string")) {
    return node[1] as string;
  }
  return undefined;
};

const decodeLionStringArray = (node: unknown): readonly string[] => {
  if (!(Array.isArray(node))) {
    return [];
  }
  const arr = node as readonly unknown[];
  const startIdx = arr[0] === "array/make" ? 1 : 0;
  const out = [] as string[];
  for (let i = startIdx; i < arr.length; i += 1) {
    {
      const decoded = decodeLionString(arr[i]);
      if (decoded !== undefined) {
        out.push(decoded);
      }
    }
  }
  return out;
};

/** Parses a verified `specs/<pkg>/cli-contract-kernel.lion.json` spec into an ExternalCliContractBundle. */
export const parseExternalContractSpec = (pkg: string, rawSpec: unknown): ExternalCliContractBundle => {
  const spec = rawSpec as RawContractSpec;
  const apiMethods = {  } as Record<string, ExternalApiContractEntry>;
  const cliSubcommands = {  } as Record<string, readonly string[]>;
  let globalFlags = [] as readonly string[];
  let terminalFormats = [] as readonly string[];
  for (const c of spec.constants ?? []) {
    {
      if ((typeof c.name) !== "string") {
        continue;
      }
      const cname = c.name as string;
      if (cname.endsWith("_CLI_GLOBAL_FLAGS")) {
        {
          globalFlags = decodeLionStringArray(c.value);
          continue;
        }
      }
      if (cname.endsWith("_TERMINAL_CAPTURE_FORMATS")) {
        {
          terminalFormats = decodeLionStringArray(c.value);
          continue;
        }
      }
      if (cname.endsWith("_API_METHOD_CONTRACTS") && ((typeof c.value) === "object") && (c.value !== null)) {
        {
          const rec = c.value as Record<string, Record<string, unknown>>;
          for (const methodName of Object.keys(rec)) {
            {
              const entry = rec[methodName];
              if (entry === undefined) {
                continue;
              }
              apiMethods[methodName] = { "allowed": decodeLionStringArray(entry["allowed"]), "required": decodeLionStringArray(entry["required"]) };
            }
          }
          continue;
        }
      }
      if (cname.endsWith("_CLI_SUBCOMMAND_CONTRACTS") && ((typeof c.value) === "object") && (c.value !== null)) {
        {
          const rec = c.value as Record<string, Record<string, unknown>>;
          for (const subName of Object.keys(rec)) {
            {
              const entry = rec[subName];
              if (entry === undefined) {
                continue;
              }
              cliSubcommands[subName] = decodeLionStringArray(entry["flags"]);
            }
          }
        }
      }
    }
  }
  return { apiMethods, cliSubcommands, globalFlags, pkg, terminalFormats };
};

const readStaticString = (expr: Expression | undefined): string | undefined => {
  if (expr === undefined) {
    return undefined;
  }
  if (isStringLiteral(expr) || isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  return undefined;
};

const normalizeFlag = (flag: string): string => {
  const eq = flag.indexOf("=");
  return eq > 0 ? flag.slice(0, eq) : flag;
};

const auditCallApiNode = (pkg: string, filePath: string, method: string, paramsArg: Expression | undefined, bundle: ExternalCliContractBundle, apiAudits: ExternalApiCallAudit[]): void => {
  const contract = bundle.apiMethods[method];
  if (contract === undefined) {
    {
      apiAudits.push({ "detail": `undeclared external API method "${method}"`, "file": filePath, method, pkg, "valid": false });
      return;
    }
  }
  if ((paramsArg === undefined) || !(isObjectLiteralExpression(paramsArg))) {
    {
      if ((paramsArg === undefined) && (contract.required.length > 0)) {
        apiAudits.push({ "detail": `missing required params for "${method}": ${contract.required.join(", ")}`, "file": filePath, method, pkg, "valid": false });
      } else {
        apiAudits.push({ "detail": "ok", "file": filePath, method, pkg, "valid": true });
      }
      return;
    }
  }
  const keys = [] as string[];
  let hasSpread = false;
  for (const prop of paramsArg.properties) {
    {
      if (isSpreadAssignment(prop)) {
        {
          hasSpread = true;
          continue;
        }
      }
      if (isShorthandPropertyAssignment(prop)) {
        {
          keys.push(prop.name.text);
          continue;
        }
      }
      if (isPropertyAssignment(prop)) {
        {
          const pname = prop.name;
          if (isIdentifier(pname) || isStringLiteral(pname)) {
            keys.push(pname.text);
          }
        }
      }
    }
  }
  const problems = [] as string[];
  if (!(hasSpread)) {
    for (const reqKey of contract.required) {
      if (!(keys.includes(reqKey))) {
        problems.push(`missing required param "${reqKey}"`);
      }
    }
  }
  for (const k of keys) {
    if (!(contract.allowed.includes(k))) {
      problems.push(`undeclared param "${k}"`);
    }
  }
  if (problems.length > 0) {
    apiAudits.push({ "detail": problems.join("; "), "file": filePath, method, pkg, "valid": false });
  } else {
    apiAudits.push({ "detail": "ok", "file": filePath, method, pkg, "valid": true });
  }
};

const auditCliArgvArray = (pkg: string, filePath: string, argvExpr: Expression, bundle: ExternalCliContractBundle, cliAudits: ExternalCliCallAudit[]): void => {
  if (!(isArrayLiteralExpression(argvExpr))) {
    return;
  }
  const words = [] as string[];
  const flags = [] as string[];
  let firstElementSpread = false;
  let idx = 0;
  for (const el of argvExpr.elements) {
    {
      if (isSpreadElement(el)) {
        {
          if (idx === 0) {
            firstElementSpread = true;
          }
          idx += 1;
          continue;
        }
      }
      const lit = readStaticString(el);
      idx += 1;
      if (lit === undefined) {
        continue;
      }
      if (lit === "--") {
        break;
      }
      if (lit.startsWith("-") && (lit !== "-")) {
        flags.push(lit);
      } else {
        words.push(lit);
      }
    }
  }
  if (words.length === 0) {
    return;
  }
  const w0 = words[0] as string;
  const w1 = words[1];
  const twoWord = w1 !== undefined ? `${w0} ${w1}` : "";
  const subcmd = (twoWord.length > 0) && (bundle.cliSubcommands[twoWord] !== undefined) ? twoWord : (bundle.cliSubcommands[w0] !== undefined ? w0 : (firstElementSpread && (words.length === 1) ? w0 : w0));
  const allowedLocal = bundle.cliSubcommands[subcmd];
  if (allowedLocal === undefined) {
    {
      cliAudits.push({ "detail": `undeclared external CLI subcommand "${subcmd}"`, "file": filePath, pkg, "subcommand": subcmd, "valid": false });
      return;
    }
  }
  const badFlags = [] as string[];
  for (const rawFl of flags) {
    {
      const norm = normalizeFlag(rawFl);
      if (!(allowedLocal.includes(norm)) && !(bundle.globalFlags.includes(norm))) {
        badFlags.push(norm);
      }
    }
  }
  if (badFlags.length > 0) {
    cliAudits.push({ "detail": `undeclared flag(s) for "${subcmd}": ${badFlags.join(", ")}`, "file": filePath, pkg, "subcommand": subcmd, "valid": false });
  } else {
    cliAudits.push({ "detail": "ok", "file": filePath, pkg, "subcommand": subcmd, "valid": true });
  }
};

/** AST-scans a single TypeScript source file for external CLI and Server API RPC invocations and validates them against the package's declared ExternalCliContractBundle. */
export const auditExternalCliContractsInSource = (filePath: string, source: string, bundle: ExternalCliContractBundle): ExternalContractAuditResult => {
  const sf = createSourceFile(filePath, source, ScriptTarget.Latest, true, ScriptKind.TS);
  const apiAudits = [] as ExternalApiCallAudit[];
  const cliAudits = [] as ExternalCliCallAudit[];
  const visit = (node: Node) => {
  if (isCallExpression(node)) {
    {
      const expr = node.expression;
      const callee = isIdentifier(expr) ? expr.text : (isPropertyAccessExpression(expr) ? expr.name.text : "");
      if (callee === "callApi") {
        {
          const methodLit = readStaticString(node.arguments[0]);
          if (methodLit !== undefined) {
            auditCallApiNode(bundle.pkg, filePath, methodLit, node.arguments[1], bundle, apiAudits);
          }
        }
      }
      if ((callee === "captureTerminalFormat") && (bundle.terminalFormats.length > 0)) {
        {
          const fmtLit = readStaticString(node.arguments[2]);
          if (fmtLit !== undefined) {
            {
              const fmtOk = bundle.terminalFormats.includes(fmtLit);
              apiAudits.push({ "detail": (fmtOk ? "ok" : `undeclared terminal capture format "${fmtLit}" (allowed: ${bundle.terminalFormats.join(", ")})`), "file": filePath, "method": `captureTerminalFormat(${fmtLit})`, "pkg": bundle.pkg, "valid": fmtOk });
            }
          }
        }
      }
      if (callee === "runCommand") {
        {
          const a0 = node.arguments[0];
          if (a0 !== undefined) {
            auditCliArgvArray(bundle.pkg, filePath, a0, bundle, cliAudits);
          }
        }
      }
      if ((callee === "runner") || (callee === "spawn") || (callee === "execFile")) {
        {
          const a1 = node.arguments[1];
          if (a1 !== undefined) {
            auditCliArgvArray(bundle.pkg, filePath, a1, bundle, cliAudits);
          }
        }
      }
    }
  }
  forEachChild(node, visit);
};
  forEachChild(sf, visit);
  return { apiAudits, cliAudits };
};

const walkPackageTsFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          if (entry.name !== "tests") {
            walkPackageTsFiles(full, out);
          }
          continue;
        }
      }
      if (entry.name.endsWith(".ts") && !(entry.name.endsWith(".test.ts")) && !(entry.name.endsWith(".d.ts")) && (entry.name !== "cli-contract-kernel.ts")) {
        out.push(full);
      }
    }
  }
};

/** Discovers every specs/<pkg>/cli-contract-kernel.lion.json in the repository and emits external_api_call and external_cli_call Datalog atoms for packages/<pkg>/src. */
export const collectExternalCliContractAtoms = (repoRoot: string): unknown[] => {
  const atoms = [] as unknown[];
  const specsDir = join(repoRoot, "specs");
  if (!(existsSync(specsDir))) {
    return atoms;
  }
  const seen = new Set<string>();
  for (const entry of readdirSync(specsDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkg = entry.name;
      const contractSpecPath = join(specsDir, pkg, "cli-contract-kernel.lion.json");
      if (!(existsSync(contractSpecPath))) {
        continue;
      }
      const rawSpec = JSON.parse(readFileSync(contractSpecPath, "utf8"));
      const bundle = parseExternalContractSpec(pkg, rawSpec);
      const pkgSrcDir = join(repoRoot, "packages", pkg, "src");
      const files = [] as string[];
      walkPackageTsFiles(pkgSrcDir, files);
      files.sort();
      for (const absFile of files) {
        {
          const relFile = (relative(repoRoot, absFile)).replaceAll("\\", "/");
          const src = readFileSync(absFile, "utf8");
          const res = auditExternalCliContractsInSource(relFile, src, bundle);
          for (const a of res.apiAudits) {
            {
              const k = `api\u0000${a.pkg}\u0000${a.file}\u0000${a.method}\u0000${a.detail}`;
              if (!(seen.has(k))) {
                {
                  seen.add(k);
                  atoms.push(["external_api_call", ["quote", a.pkg], ["quote", a.file], ["quote", a.method], a.valid, ["quote", a.detail]]);
                }
              }
            }
          }
          for (const c of res.cliAudits) {
            {
              const k = `cli\u0000${c.pkg}\u0000${c.file}\u0000${c.subcommand}\u0000${c.detail}`;
              if (!(seen.has(k))) {
                {
                  seen.add(k);
                  atoms.push(["external_cli_call", ["quote", c.pkg], ["quote", c.file], ["quote", c.subcommand], c.valid, ["quote", c.detail]]);
                }
              }
            }
          }
        }
      }
    }
  }
  return atoms;
};

/** Formats actionable remediation hints for external CLI/RPC contract policy violations. */
export const formatExternalCliContractHint = (v: PolicyViolationHintInput): string | undefined => {
  if (v.kind === "undeclared-external-api-call") {
    return `Register and live-verify the RPC method/params in specs/<pkg>/cli-contract-kernel.lion.json before calling it in ${v.subject} (${v.detail})`;
  }
  if (v.kind === "undeclared-external-cli-call") {
    return `Register and live-verify the CLI subcommand/flags in specs/<pkg>/cli-contract-kernel.lion.json before invoking it in ${v.subject} (${v.detail})`;
  }
  return undefined;
};

export const externalCliContractsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectExternalCliContractAtoms(repoRoot)), "formatHint": formatExternalCliContractHint, "name": "external-cli-contracts" };
