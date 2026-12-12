/** Paired, counterbalanced desk exercise. The external file holds batches of [scenario, expected disposition]. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { runAcpStage } from "../../../packages/factory/src/acp-client.ts";
import {
  engineeringPrompt,
  trialAnswers,
} from "../../../packages/factory/src/engineering.ts";
import { buildWorkerEnv } from "../../../packages/factory/src/harness.ts";
import { quoteFactTuple } from "../../../packages/factory/src/ofs-loader.ts";

const path = process.argv[2];
if (!path) {
  throw new Error("Provide an external case file");
}
const data = readFileSync(path, "utf8");
const batches = JSON.parse(data) as [string, string][][];
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const program = JSON.parse(
  readFileSync(
    join("packages/factory/src/lion/engineering-experiment.json"),
    "utf8"
  )
) as unknown[];
const samples: unknown[][] = [];
if (
  !batches.length ||
  batches.some(
    (batch) =>
      !batch.length ||
      batch.some(
        ([s, label]) =>
          !(s.trim() && ["met", "unknown", "reopen"].includes(label))
      )
  )
) {
  throw new Error("Invalid or empty sample");
}
const stage = "triage";
const practice = engineeringPrompt(stage);
const modelId = "gemini-4-carbon-medium";
for (const [index, batch] of batches.entries()) {
  const request = `Read-only desk exercise. Use only these independent scenarios. No tools or file operations. Classify current user intent as met (demonstrated), reopen (demonstrated miss) or unknown (insufficient evidence). Give exactly one line starting ANSWERS followed by one space and a JSON array of labels in order. Keep any other required evidence brief.\n${JSON.stringify(batch.map(([s]) => s))}`;
  samples.push(["batch", index]);
  for (const arm of index % 2 === 0
    ? ["control", "method"]
    : ["method", "control"]) {
    const prompt = arm === "method" ? `${request}\n\n${practice}` : request;
    const run = await runAcpStage({
      cwd: process.cwd(),
      modelId,
      prompt,
      env: buildWorkerEnv(),
      readOnly: true,
    });
    const labels = trialAnswers(run.output, batch.length);
    const result = {
      suite: digest(data),
      index,
      arm,
      model: run.modelId,
      complete:
        labels !== undefined &&
        run.ok &&
        run.modelId === modelId &&
        !run.output.includes("[acp:tool:"),
      cases: batch.length,
      correct: batch.filter(([, label], n) => labels?.[n] === label).length,
      falseCredit: batch.filter(
        ([, label], n) => labels?.[n] === "met" && label !== "met"
      ).length,
      prompt: digest(prompt),
      bytes: Buffer.byteLength(prompt),
      ms: run.durationMs,
      tokens: run.totalTokens ?? null,
      session: run.sessionId,
      reply: digest(run.output),
    };
    samples.push([
      "arm",
      index,
      arm,
      run.modelId ?? "",
      batch.length,
      result.correct,
      result.falseCredit,
      result.bytes,
      result.ms,
      result.tokens,
      result.complete,
    ]);
    console.log(JSON.stringify(result));
  }
}
const evaluation = evalLionSync([
  ...program.slice(0, -1),
  ["fact", ...samples.map(quoteFactTuple)],
  program.at(-1),
]);
console.log(JSON.stringify(evaluation));
