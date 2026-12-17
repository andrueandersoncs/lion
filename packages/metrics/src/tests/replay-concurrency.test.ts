import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const RESEARCH_REPLAY = join(
  REPO_ROOT,
  "skills/lion-research/scripts/replay.mjs"
);
const REASONING_REPLAY = join(
  REPO_ROOT,
  "skills/lion-reasoning/scripts/replay.mjs"
);

const { replay: replayReasoning } = (await import(
  pathToFileURL(REASONING_REPLAY).href
)) as {
  readonly replay: (modelDir: string) => {
    readonly error?: unknown;
    readonly ok: boolean;
  };
};

const { computeReplayCacheKey } = (await import(
  pathToFileURL(RESEARCH_REPLAY).href
)) as {
  readonly computeReplayCacheKey: (
    stepFiles: readonly string[],
    extraFiles: readonly string[],
    fingerprint: string
  ) => string;
};

const CLI_BIN = join(REPO_ROOT, "packages/cli/dist/bin.mjs");

const runResearchReplayOnce = (
  cwd: string
): Promise<{
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}> =>
  new Promise((resolvePromise) => {
    const child = spawn("node", [RESEARCH_REPLAY, "--no-cache"], {
      cwd,
      env: {
        ...process.env,
        LION_CLI: `bun ${CLI_BIN}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      resolvePromise({ code: code ?? 1, stderr, stdout });
    });
  });

describe("Stage-9: Concurrent replay.mjs temp-file isolation & cache-key stability", () => {
  it.prop(
    "computeReplayCacheKey normalizes per-process .cache/live-probes.<nonce>.building.json filenames identically across arbitrary nonces",
    {
      nonceA: Schema.Int.check(
        Schema.isBetween({ maximum: 999_999, minimum: 100 })
      ),
      nonceB: Schema.Int.check(
        Schema.isBetween({ maximum: 999_999, minimum: 100 })
      ),
    },
    ({ nonceA, nonceB }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-replay-key-"));
      try {
        const cacheDir = join(dir, ".cache");
        mkdirSync(cacheDir, { recursive: true });
        const stepA = join(dir, "01-step.json");
        const probe1 = join(cacheDir, `live-probes.${nonceA}-a.building.json`);
        const probe2 = join(cacheDir, `live-probes.${nonceB}-b.building.json`);
        writeFileSync(
          stepA,
          '["begin", ["relation", "a", ["v"]], ["fact", ["a", 1]]]\n'
        );
        const probeBody =
          '["begin", ["fact", ["live_lion_has", "x", true, "ok"]]]\n';
        writeFileSync(probe1, probeBody);
        writeFileSync(probe2, probeBody);

        const key1 = computeReplayCacheKey([stepA, probe1], [], "fp-1");
        const key2 = computeReplayCacheKey([stepA, probe2], [], "fp-1");
        expect(key1).toBe(key2);

        writeFileSync(
          probe2,
          '["begin", ["fact", ["live_lion_has", "x", false, "changed"]]]\n'
        );
        const key3 = computeReplayCacheKey([stepA, probe2], [], "fp-1");
        expect(key3).not.toBe(key1);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  );

  it("runs 4 concurrent lion-research replay.mjs processes with 0 ENOENT races and 0 stray .building.json files outside .cache/", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-replay-race-"));
    try {
      const researchDir = join(dir, "research");
      mkdirSync(join(researchDir, "steps"), { recursive: true });
      writeFileSync(
        join(researchDir, "steps", "01-seed.json"),
        JSON.stringify([
          "begin",
          ["rel", "finding", ["quote", ["str", "str"]]],
          [
            "fact",
            "finding",
            ["quote", "stage9"],
            ["quote", "concurrent-safe"],
          ],
        ])
      );

      const results = await Promise.all([
        runResearchReplayOnce(researchDir),
        runResearchReplayOnce(researchDir),
        runResearchReplayOnce(researchDir),
        runResearchReplayOnce(researchDir),
      ]);

      for (const r of results) {
        expect(r.code, `replay stderr: ${r.stderr}\nstdout: ${r.stdout}`).toBe(
          0
        );
      }
      expect(existsSync(join(researchDir, "model.json"))).toBe(true);
      const parsedModel = JSON.parse(
        readFileSync(join(researchDir, "model.json"), "utf8")
      );
      expect(parsedModel).toBeTruthy();

      const topEntries = readdirSync(researchDir);
      expect(topEntries.some((name) => name.includes(".building.json"))).toBe(
        false
      );

      const cacheEntries = existsSync(join(researchDir, ".cache"))
        ? readdirSync(join(researchDir, ".cache"))
        : [];
      expect(cacheEntries.some((name) => name.includes(".building.json"))).toBe(
        false
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("lion-reasoning replay leaves zero stray .building.json or .finding.json files after replay", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-reasoning-replay-"));
    try {
      mkdirSync(join(dir, "steps"), { recursive: true });
      writeFileSync(
        join(dir, "steps", "01-init.json"),
        JSON.stringify([
          "begin",
          ["rel", "version", ["quote", ["str", "int"]]],
          ["rel", "belief", ["quote", ["str", "bool"]]],
          ["fact", "belief", ["quote", "isolated"], true],
        ])
      );
      const prevCli = process.env.LION_CLI;
      process.env.LION_CLI = `bun ${CLI_BIN}`;
      try {
        const res = replayReasoning(dir);
        expect(res.ok, String(res.error ?? "")).toBe(true);
      } finally {
        if (prevCli === undefined) {
          Reflect.deleteProperty(process.env, "LION_CLI");
        } else {
          process.env.LION_CLI = prevCli;
        }
      }
      const entries = readdirSync(dir);
      expect(entries.includes("model.json")).toBe(true);
      expect(
        entries.some(
          (name) =>
            name.includes(".building.json") || name.includes(".finding.json")
        )
      ).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
