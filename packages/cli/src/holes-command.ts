/**
 * CLI `holes` command for inspecting unfilled typed holes (`["hole", label]`)
 * using `@lionlang/core`'s `extractHoles` and `runIncomplete`.
 */

import { readFile } from "node:fs/promises";
import { extractHoles, runIncomplete } from "@lionlang/core";
import { encodeRuntimeVal, liftWireExpr } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";
import { parseLionSourceText } from "./eval-helpers.ts";

/** Inspects typed `["hole", label]` expressions in a Lion JSON program. */
export const holesCommand: CliCommandDef = {
  args: [{ description: "Path to a Lion JSON program", name: "file" }],
  description:
    'List all unfilled typed ["hole", label] expressions in a Lion JSON program',
  flags: [
    {
      default: false,
      description:
        "Evaluate incomplete programs via runIncomplete and include live outcome alongside static holes",
      kind: "boolean",
      name: "live",
    },
  ],
  name: "holes",
  run: async ({ args, flags }) => {
    const filePath = args[0] as string;
    const raw = await readFile(filePath, "utf8");
    const parsed = parseLionSourceText(raw, filePath);
    const expr = liftWireExpr(parsed);
    const staticHoles = extractHoles(expr);
    if (flags.live === true) {
      const liveReport = runIncomplete(expr);
      const encodedLive = {
        complete: liveReport.complete,
        holes: liveReport.holes,
        outcome:
          liveReport.outcome.tag === "ok"
            ? {
                tag: "ok",
                value: encodeRuntimeVal(liveReport.outcome.value),
              }
            : liveReport.outcome,
      };
      process.stdout.write(
        `${JSON.stringify({ holes: staticHoles, live: encodedLive }, null, 2)}\n`
      );
      return;
    }
    process.stdout.write(`${JSON.stringify(staticHoles, null, 2)}\n`);
  },
};
