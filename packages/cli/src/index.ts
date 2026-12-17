/**
 * Main `@lionlang/cli` command registry and pure Node entrypoint.
 */

import cliPackageJson from "../package.json" with { type: "json" };
import { bundleCommand } from "./bundle-command.ts";
import { checkCommand } from "./check-command.ts";
import { type CliCommandDef, dispatchCli } from "./cli-parser.ts";
import { diffCommand, inspectCommand } from "./diff-inspect-commands.ts";
import { disCommand, explainCommand } from "./dis-command.ts";
import { createRootEvalCommand } from "./eval-command.ts";
import { buildFmtCommand } from "./fmt-command.ts";
import { holesCommand } from "./holes-command.ts";
import {
  ingestCommand,
  mcpCommand,
  schemaCommand,
  workerCommand,
} from "./runtime-commands.ts";

export { findings } from "./check-command.ts";
export { withOptionalLabel } from "./eval-helpers.ts";

export const VERSION: string = cliPackageJson.version;

const fmtCommand = buildFmtCommand();

export const CLI_SUBCOMMAND_REGISTRY = [
  { command: checkCommand, name: "check" },
  { command: inspectCommand, name: "inspect" },
  { command: diffCommand, name: "diff" },
  { command: fmtCommand, name: "fmt" },
  { command: bundleCommand, name: "bundle" },
  { command: workerCommand, name: "worker" },
  { command: holesCommand, name: "holes" },
  { command: schemaCommand, name: "schema" },
  { command: ingestCommand, name: "ingest" },
  { command: mcpCommand, name: "mcp" },
  { command: disCommand, name: "dis" },
  { command: explainCommand, name: "explain" },
] as const;

export const command: CliCommandDef = createRootEvalCommand(
  CLI_SUBCOMMAND_REGISTRY.map((entry) => entry.command)
);

/** Executes the Lion CLI with `argv` and returns the process exit code (`0` or `1`). */
export const runCli = (
  argv: readonly string[] = process.argv.slice(2)
): Promise<number> => dispatchCli(command, argv, VERSION);
