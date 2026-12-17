/**
 * Zero-dependency declarative CLI argument/flag parser, help formatter, and
 * subcommand router for `@lionlang/cli`.
 */

export type FlagKind = "boolean" | "int" | "string" | "string[]";

export interface FlagDef {
  readonly alias?: string;
  readonly default?: boolean | number | string;
  readonly description: string;
  readonly kind: FlagKind;
  readonly name: string;
  readonly required?: boolean;
  readonly valueName?: string;
}

export interface ArgDef {
  readonly description: string;
  readonly name: string;
  readonly optional?: boolean;
  readonly variadic?: boolean;
}

export interface ParsedValues {
  readonly args: readonly string[];
  readonly flags: Readonly<Record<string, unknown>>;
}

export interface CliCommandDef {
  readonly args?: readonly ArgDef[];
  readonly description: string;
  readonly flags?: readonly FlagDef[];
  readonly name: string;
  readonly run?: (parsed: ParsedValues) => Promise<void> | void;
  readonly subcommands?: readonly CliCommandDef[];
  readonly usage?: string;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const INT_RE = /^-?\d+$/;

const parseIntStrict = (flagLabel: string, raw: string): number => {
  if (!INT_RE.test(raw.trim())) {
    throw new CliUsageError(
      `Invalid integer for ${flagLabel}: ${JSON.stringify(raw)}`
    );
  }
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n)) {
    throw new CliUsageError(`Integer out of range for ${flagLabel}: ${raw}`);
  }
  return n;
};

const formatFlagUsage = (f: FlagDef): string => {
  const short = f.alias === undefined ? "" : `-${f.alias}, `;
  const val =
    f.kind === "boolean"
      ? ""
      : ` <${f.valueName ?? (f.kind === "int" ? "n" : "value")}>`;
  const req = f.required ? " (required)" : "";
  return `  ${short}--${f.name}${val}${req}`;
};

/** Renders concise help output listing usage, positional arguments, flags, and subcommands. */
export const formatCommandHelp = (
  cmd: CliCommandDef,
  parentChain: readonly string[] = [],
  version?: string
): string => {
  const fullName = [...parentChain, cmd.name].join(" ");
  const argParts = (cmd.args ?? []).map((a) => {
    const inner = a.variadic ? `${a.name}...` : a.name;
    return a.optional ? `[${inner}]` : `<${inner}>`;
  });
  const subPart =
    cmd.subcommands && cmd.subcommands.length > 0 ? " [command]" : "";
  const usageLine =
    cmd.usage ??
    `${fullName}${subPart}${cmd.flags && cmd.flags.length > 0 ? " [options]" : ""}${argParts.length > 0 ? ` ${argParts.join(" ")}` : ""}`;

  const lines: string[] = [];
  if (version !== undefined && parentChain.length === 0) {
    lines.push(`${fullName} v${version}`);
  }
  lines.push(cmd.description, "", `Usage: ${usageLine}`);

  if (cmd.args && cmd.args.length > 0) {
    lines.push("", "Arguments:");
    for (const a of cmd.args) {
      const label = `  ${a.name}${a.variadic ? "..." : ""}`;
      lines.push(`${label.padEnd(28)} ${a.description}`);
    }
  }

  const allFlags: readonly FlagDef[] = [
    ...(cmd.flags ?? []),
    {
      alias: "h",
      description: "Show help for this command",
      kind: "boolean",
      name: "help",
    },
    ...(parentChain.length === 0
      ? [
          {
            alias: "v",
            description: "Show CLI version",
            kind: "boolean" as const,
            name: "version",
          },
        ]
      : []),
  ];
  lines.push("", "Options:");
  for (const f of allFlags) {
    lines.push(`${formatFlagUsage(f).padEnd(32)} ${f.description}`);
  }

  if (cmd.subcommands && cmd.subcommands.length > 0) {
    lines.push("", "Commands:");
    for (const sub of cmd.subcommands) {
      lines.push(`  ${sub.name.padEnd(20)} ${sub.description}`);
    }
  }

  return lines.join("\n");
};

const lookupFlag = (
  flags: readonly FlagDef[],
  token: string
): { readonly def: FlagDef; readonly negated: boolean } | undefined => {
  if (token.startsWith("--no-")) {
    const bare = token.slice(5);
    const direct = flags.find((f) => f.name === `no-${bare}`);
    if (direct !== undefined) {
      return { def: direct, negated: false };
    }
    const boolDef = flags.find((f) => f.name === bare && f.kind === "boolean");
    if (boolDef !== undefined) {
      return { def: boolDef, negated: true };
    }
    return undefined;
  }
  if (token.startsWith("--")) {
    const name = token.slice(2);
    const def = flags.find((f) => f.name === name);
    return def === undefined ? undefined : { def, negated: false };
  }
  if (token.startsWith("-") && token.length === 2) {
    const alias = token.slice(1);
    const def = flags.find((f) => f.alias === alias);
    return def === undefined ? undefined : { def, negated: false };
  }
  return undefined;
};

/** Parses argv tokens against a command's flag and argument specifications. */
export const parseCommandArgs = (
  cmd: CliCommandDef,
  argv: readonly string[]
): ParsedValues => {
  const flagDefs = cmd.flags ?? [];
  const values: Record<string, unknown> = {};
  for (const def of flagDefs) {
    if (def.kind === "string[]") {
      values[def.name] = [];
    } else if (def.default !== undefined) {
      values[def.name] = def.default;
    } else if (def.kind === "boolean") {
      values[def.name] = false;
    }
  }

  const positionals: string[] = [];
  let endOfFlags = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (endOfFlags || token === "-" || !token.startsWith("-")) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      endOfFlags = true;
      continue;
    }

    let flagPart = token;
    let inlineVal: string | undefined;
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 2) {
        flagPart = token.slice(0, eq);
        inlineVal = token.slice(eq + 1);
      }
    }

    const found = lookupFlag(flagDefs, flagPart);
    if (found === undefined) {
      throw new CliUsageError(`Unknown option "${flagPart}" for ${cmd.name}.`);
    }
    const { def, negated } = found;

    if (def.kind === "boolean") {
      if (inlineVal === undefined) {
        values[def.name] = !negated;
      } else {
        if (inlineVal !== "true" && inlineVal !== "false") {
          throw new CliUsageError(
            `Invalid boolean value for --${def.name}: ${inlineVal}`
          );
        }
        values[def.name] = inlineVal === "true";
      }
      continue;
    }

    let rawVal = inlineVal;
    if (rawVal === undefined) {
      if (i + 1 >= argv.length) {
        throw new CliUsageError(`Option --${def.name} requires a value.`);
      }
      i += 1;
      rawVal = argv[i] as string;
    }

    if (def.kind === "int") {
      values[def.name] = parseIntStrict(`--${def.name}`, rawVal);
    } else if (def.kind === "string[]") {
      (values[def.name] as string[]).push(rawVal);
    } else {
      values[def.name] = rawVal;
    }
  }

  for (const def of flagDefs) {
    if (def.required && values[def.name] === undefined) {
      throw new CliUsageError(`Missing required option --${def.name}.`);
    }
  }

  const argDefs = cmd.args ?? [];
  const minArgs = argDefs.filter((a) => !a.optional).length;
  const hasVariadic = argDefs.some((a) => a.variadic);
  if (positionals.length < minArgs) {
    const missing = argDefs[positionals.length];
    throw new CliUsageError(
      `Missing required argument <${missing?.name ?? "arg"}>.`
    );
  }
  if (!hasVariadic && positionals.length > argDefs.length) {
    throw new CliUsageError(
      `Unexpected extra argument ${JSON.stringify(positionals[argDefs.length])}.`
    );
  }

  return { args: positionals, flags: values };
};

/** Dispatches `argv` against a root `CliCommandDef`, returning exit code `0` or `1`. */
export const dispatchCli = async (
  root: CliCommandDef,
  argv: readonly string[],
  version: string
): Promise<number> => {
  let cmd = root;
  const chain: string[] = [];
  let idx = 0;

  while (idx < argv.length && cmd.subcommands && cmd.subcommands.length > 0) {
    const tok = argv[idx] as string;
    if (tok.startsWith("-")) {
      break;
    }
    const sub = cmd.subcommands.find((s) => s.name === tok);
    if (sub === undefined) {
      break;
    }
    chain.push(cmd.name);
    cmd = sub;
    idx += 1;
  }

  const rest = argv.slice(idx);

  if (
    chain.length === 0 &&
    rest.length === 1 &&
    (rest[0] === "--version" || rest[0] === "-v")
  ) {
    process.stdout.write(`${version}\n`);
    return 0;
  }

  // Handle --help / -h before parsing required flags/args (ignoring after `--`)
  let helpRequested = false;
  for (const tok of rest) {
    if (tok === "--") {
      break;
    }
    if (tok === "--help" || tok === "-h") {
      helpRequested = true;
      break;
    }
  }
  if (helpRequested) {
    process.stdout.write(`${formatCommandHelp(cmd, chain, version)}\n`);
    return 0;
  }

  if (cmd.run === undefined) {
    if (rest.length > 0 && !(rest[0] as string).startsWith("-")) {
      process.stderr.write(
        `Unknown subcommand "${rest[0]}" for ${[...chain, cmd.name].join(" ")}.\n`
      );
      return 1;
    }
    process.stdout.write(`${formatCommandHelp(cmd, chain, version)}\n`);
    return 0;
  }

  try {
    const parsed = parseCommandArgs(cmd, rest);
    await cmd.run(parsed);
    return 0;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${msg}\n`);
    return 1;
  }
};
