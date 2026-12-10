/**
 * CLI entrypoint for `bun run context <path-or-topic>`.
 */

import { buildTaskContext, formatTaskContext } from "./src/context.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const args = readArguments(process.argv.slice(2), []);
assertKnownFlags("context", args, ["json"]);
const query = args.rest.join(" ").trim();
if (query.length === 0) {
  console.error("Usage: bun run context <file-path-or-topic> [--json]");
  process.exit(1);
}

const report = buildTaskContext(REPOSITORY, query);
if (args.flag("json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatTaskContext(report));
}
