import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { assemble, build, isolated } from "../build.mjs";
import { generate } from "./generate.mjs";

const root = ".lion/research/parity";
export function run(args) {
  return isolated((path) => {
    assemble(path, generate());
    const env = { ...process.env, LION_CANDIDATE: path };
    const call = (cmd, options) =>
      execFileSync(cmd, options, { env, stdio: "inherit" });
    call(resolve("node_modules/.bin/tsc"), ["-p", path, "--noEmit"]);
    build(path);
    if (args.length === 0) {
      return;
    }
    if (args[0] === "test") {
      call(process.execPath, [
        "x",
        "vitest",
        "run",
        "--config",
        `${root}/vitest.config.mjs`,
        ...args.slice(1),
      ]);
    } else if (args[0] === "suite") {
      call(process.execPath, ["run", "--cwd", path, "test", ...args.slice(1)]);
    } else {
      call(process.execPath, [
        "-e",
        `const {evalLion}=await import(process.env.LION_CANDIDATE+"/dist/index.mjs");console.log(JSON.stringify(await evalLion(JSON.parse(process.argv.at(-1)))))`,
        args[0],
      ]);
    }
  });
}
if (import.meta.main) {
  run(process.argv.slice(2));
}
