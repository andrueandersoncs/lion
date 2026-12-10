/**
 * CLI entrypoint for bun run research-runner (plan | digest | pull | yield | stage).
 */

import {
  parseRunnerArgs,
  runResearchRunnerCli,
} from "./src/research-runner.ts";

/** Parses CLI flags and runs the branch-isolated nonstop research runner. */
export const main = async (): Promise<void> => {
  const options = parseRunnerArgs(process.argv.slice(2));
  return await runResearchRunnerCli(options);
};

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(msg);
  process.exit(1);
});
