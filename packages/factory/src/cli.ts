/**
 * CLI entrypoint for @lionlang/factory:
 *   bun run packages/factory/src/cli.ts validate <factory-dir>
 *   bun run packages/factory/src/cli.ts diff <base-dir> <candidate-dir>
 *   bun run packages/factory/src/cli.ts intent-verify <intent-db.json>
 *   bun run packages/factory/src/cli.ts studio [factory-dir] [--intent <db>] [--specs <dir>] [--out <html>] [--port <n>]
 */

import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { openIntentDatabase } from "./intent-db.ts";
import { diffFactoryTrees, verifyFactoryTree } from "./ofs-verifier.ts";
import { renderFactoryStudioHtml } from "./studio-html.ts";
import { startFactoryStudioServer } from "./studio-server.ts";
import { buildFactoryStudioSnapshot } from "./studio-snapshot.ts";

const parseStudioFlags = (args: readonly string[]) => {
  let factoryDir = "factory";
  let intentDbPath: string | undefined;
  let specsDir: string | undefined;
  let outFile: string | undefined;
  let port = 4177;
  let mode: "artifact" | "standalone" = "standalone";
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === undefined) {
      continue;
    }
    if (tok === "--intent" && args[i + 1] !== undefined) {
      intentDbPath = args[i + 1];
      i += 1;
    } else if (tok === "--specs" && args[i + 1] !== undefined) {
      specsDir = args[i + 1];
      i += 1;
    } else if (tok === "--out" && args[i + 1] !== undefined) {
      outFile = args[i + 1];
      i += 1;
    } else if (tok === "--port" && args[i + 1] !== undefined) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (tok === "--mode" && args[i + 1] !== undefined) {
      mode = args[i + 1] === "artifact" ? "artifact" : "standalone";
      i += 1;
    } else if (!tok.startsWith("--")) {
      factoryDir = tok;
    }
  }
  const absFactory = resolve(factoryDir);
  const defaultIntent = join(absFactory, "intent", "intent-db.json");
  const defaultSpecs = resolve("specs", "factory");
  return {
    factoryDir: absFactory,
    intentDbPath:
      intentDbPath ?? (existsSync(defaultIntent) ? defaultIntent : undefined),
    mode,
    outFile,
    port,
    specsDir: specsDir ?? (existsSync(defaultSpecs) ? defaultSpecs : undefined),
  };
};

export const runFactoryCli = async (
  argv: readonly string[]
): Promise<number> => {
  const [cmd, arg1, arg2] = argv;
  if (cmd === "validate" && arg1 !== undefined) {
    const report = await verifyFactoryTree(arg1);
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (cmd === "diff" && arg1 !== undefined && arg2 !== undefined) {
    const report = await diffFactoryTrees(arg1, arg2);
    console.log(JSON.stringify(report, null, 2));
    return report.gainedViolations.length === 0 ? 0 : 1;
  }
  if (cmd === "intent-verify" && arg1 !== undefined) {
    const handle = await openIntentDatabase(arg1);
    const report = await handle.verify();
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (cmd === "studio") {
    const opts = parseStudioFlags(argv.slice(1));
    const snapshotOpts = {
      factoryDir: opts.factoryDir,
      ...(opts.intentDbPath === undefined
        ? {}
        : { intentDbPath: opts.intentDbPath }),
      ...(opts.specsDir === undefined ? {} : { specsDir: opts.specsDir }),
    };
    if (opts.outFile !== undefined) {
      const snapshot = await buildFactoryStudioSnapshot(snapshotOpts);
      const html = await renderFactoryStudioHtml(snapshot, {
        liveApi: false,
        mode: opts.mode,
      });
      writeFileSync(opts.outFile, html, "utf8");
      console.log(`Wrote Lion Factory Studio HTML -> ${resolve(opts.outFile)}`);
      return 0;
    }
    const handle = await startFactoryStudioServer({
      ...snapshotOpts,
      port: opts.port,
    });
    console.log(`Lion Factory Studio live at ${handle.url}`);
    console.log("Press Ctrl+C to stop.");
    await new Promise<void>((resolveStop) => {
      const stop = () => {
        handle
          .close()
          .finally(resolveStop)
          .catch(() => undefined);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    return 0;
  }
  console.error(
    "Usage: factory-cli <validate <dir> | diff <base-dir> <candidate-dir> | intent-verify <intent-db.json> | studio [dir] [--out <file>] [--port <n>]>"
  );
  return 2;
};

if (import.meta.main) {
  runFactoryCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
