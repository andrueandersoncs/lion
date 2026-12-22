import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  canonicalJson,
  collectCodexSessionFile,
  decodeProtoFields,
  type KnowledgeSourceEvent,
  parseAntigravityStepPayload,
} from "../../knowledge-sources.ts";
import { cleanGitEnv, rawDiffCount } from "../git-env.ts";

const root = resolve(import.meta.dirname, "../../../..");

it.prop(
  "a checkout without built packages lists local research by goal, regardless of fact order",
  { index: Schema.Int, reverse: Schema.Boolean },
  ({ index, reverse }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-start-"));
    try {
      const id = `study-${index}`;
      const path = `.lion/research/${id}.md`;
      const fact = (kind: string, ...args: string[]) => [
        kind,
        ...args.map((arg) => ["quote", arg]),
      ];
      const rows = [
        fact("specification", "AG.17", "", "", "", "Basis"),
        fact("specification", "AG.18", "", "", "", "Question"),
        fact("goal", id, "Design", "research"),
        fact("finding", id, "Study", "Result", "report"),
        fact("source", "report", path),
        fact("finding", "orphan", "Unlinked", "Result", "report"),
        fact("goal", "other", "History", "research"),
        fact("finding", "other", "Private", "Result", "remote"),
        fact("source", "remote", "thread://private"),
      ];
      mkdirSync(join(dir, "factory"));
      mkdirSync(join(dir, ".lion/research"), { recursive: true });
      writeFileSync(join(dir, path), "Study");
      writeFileSync(
        join(dir, "factory/project.json"),
        JSON.stringify([["fact", ...(reverse ? rows.reverse() : rows)]])
      );
      cpSync(
        join(root, "packages/metrics/knowledge.mjs"),
        join(dir, "start.mjs")
      );
      const run = spawnSync("bun", ["--no-install", "start.mjs"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout.trim().split("\n")).toEqual([
        "AG.18 Question",
        "AG.17 Basis",
        `Research ${id} · Study · ${path}`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "the actual agent hook rejects missing or substituted inventory entries before delivering instructions",
  {
    relation: Schema.Literals([
      "knowledge_message",
      "knowledge_annotation",
      "knowledge_tree",
      "knowledge_trace",
      "knowledge_archive",
      "knowledge_rule",
      "application_basis",
      "application_check",
    ]),
    index: Schema.Int,
    remove: Schema.Boolean,
  },
  ({ relation, index, remove }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-knowledge-"));
    try {
      expect(
        spawnSync("git", ["init", "-q"], { cwd: dir, env: cleanGitEnv() })
          .status
      ).toBe(0);
      expect(
        spawnSync(
          "git",
          [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.org",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-qm",
            "fixture",
          ],
          { cwd: dir, env: cleanGitEnv() }
        ).status
      ).toBe(0);
      for (const path of ["packages", "docs-model", ".lion"]) {
        symlinkSync(join(root, path), join(dir, path), "dir");
      }
      mkdirSync(join(dir, "factory"));
      const path = join(dir, "factory/project.json");
      cpSync(join(root, "factory/project.json"), path);
      const run = (command = "--hook") =>
        spawnSync(
          "bun",
          [join(root, "packages/metrics/knowledge.mjs"), command],
          { cwd: dir, env: cleanGitEnv(), encoding: "utf8" }
        );
      const initial = run();
      expect(initial.status, initial.stderr).toBe(0);
      expect(initial.stdout).toContain("K.experiment");
      expect(initial.stdout).toContain("UNIFY.1");
      expect(initial.stdout).toContain(".lion/research/behaviour/unified.md");
      expect(initial.stdout).toContain("GREENFIELD.1");
      expect(initial.stdout).toContain(
        ".lion/research/behaviour/greenfield.md"
      );
      expect(run("--stop").status).toBe(0);
      writeFileSync(join(dir, "untracked"), String(index));
      expect(run("--stop").status).toBe(2);
      expect(run("--challenge").status).toBe(0);
      expect(run("--stop").status).toBe(2);
      const state = join(dir, ".git/lion-application.json");
      const pending = JSON.parse(readFileSync(state, "utf8"));
      const fake = ["A", "B"];
      writeFileSync(
        state,
        JSON.stringify({
          ...pending,
          start: pending.initial,
          verified: pending.initial,
          completed: fake,
          planned: fake,
        })
      );
      const forged = run("--stop");
      expect(forged.status).toBe(2);
      expect(forged.stderr).toContain("Missing mandatory verification gates");
      const program: unknown[][] = JSON.parse(readFileSync(path, "utf8"));
      const changed = JSON.parse(JSON.stringify(program));
      const active = changed.find(
        (f: unknown[]) =>
          Array.isArray(f) &&
          f[0] === "fact" &&
          f[1] === "decision" &&
          (f[4] as [string, { status?: string }] | undefined)?.[1]?.status ===
            "active"
      );
      active[4][1].goal = `A substituted goal ${index}`;
      writeFileSync(path, JSON.stringify(changed));
      const stale = run();
      expect(stale.status).not.toBe(0);
      expect(stale.stderr).toContain("Coverage proof rejected");
      expect(stale.stderr).not.toContain("KeyNotFoundError");
      expect(stale.stdout).toBe("");
      const rows = program.filter(
        (f) => Array.isArray(f) && f[0] === "fact" && f[1] === relation
      );
      const row = rows[Math.abs(index) % rows.length];
      if (!Array.isArray(row)) {
        throw new Error("Missing fixture");
      }
      if (remove) {
        row[1] = "omitted";
      } else {
        row[2] = ["quote", `substituted-${index}`];
      }
      writeFileSync(path, JSON.stringify(program));
      const altered = run();
      expect(altered.status).not.toBe(0);
      expect(altered.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "a checkout at the integration tip has no raw diff records",
  { files: Schema.Array(Schema.Int) },
  ({ files }) => {
    const diff = files.map((n, i) => `M\t${i}-${n}.ts`).join("\n");
    expect(rawDiffCount(diff)).toBe(files.length);
    expect(rawDiffCount("")).toBe(0);
  }
);

const encodeVarint = (n: number): Uint8Array => {
  const bytes: number[] = [];
  let v = n >>> 0;
  while (v >= 128) {
    bytes.push((v & 127) | 128);
    v >>>= 7;
  }
  bytes.push(v);
  return new Uint8Array(bytes);
};

const encodeBytesField = (fieldNum: number, payload: Uint8Array): Uint8Array =>
  Buffer.concat([
    encodeVarint((fieldNum << 3) | 2),
    encodeVarint(payload.length),
    payload,
  ]);

const encodeStrField = (fieldNum: number, text: string): Uint8Array =>
  encodeBytesField(fieldNum, Buffer.from(text, "utf8"));

it.prop(
  "knowledge-sources.ts decodes protobuf user steps, skips non-text steps, rejects quote mismatches, sorts canonical JSON, and pairs Codex JSONL events",
  {
    idx: Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 1 })),
    quote: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,16}$/)),
    text: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,20}$/)),
  },
  ({ idx, quote, text }) => {
    const raw = `@[Quote] ${text}`;
    const noteItem = encodeBytesField(
      3,
      encodeBytesField(2, encodeBytesField(11, encodeStrField(1, quote)))
    );
    const textItem = encodeBytesField(3, encodeStrField(1, text));
    const f19 = Buffer.concat([noteItem, textItem, encodeStrField(2, raw)]);
    const blob = encodeBytesField(19, f19);

    expect(decodeProtoFields(blob).length).toBe(1);
    expect(() => decodeProtoFields(blob.subarray(0, blob.length - 1))).toThrow(
      "truncated field"
    );

    const parsed = parseAntigravityStepPayload(blob, "sess-1", idx);
    expect(parsed).toEqual({
      notes: [{ annotation: raw, text: quote }],
      parts: [text],
      raw,
    });

    // Empty non-text step (only unrelated metadata field 4) is skipped cleanly.
    const emptyStep = encodeBytesField(19, encodeStrField(4, "meta-only"));
    expect(
      parseAntigravityStepPayload(emptyStep, "sess-1", idx)
    ).toBeUndefined();

    // Quote count mismatch still fails closed.
    const badQuoteStep = encodeBytesField(
      19,
      encodeStrField(2, "@[Quote] orphan")
    );
    expect(() =>
      parseAntigravityStepPayload(badQuoteStep, "sess-1", idx)
    ).toThrow(`unparsed message sess-1/${String(idx)}`);

    // Canonical JSON matches Python sort_keys=True, separators=(',', ':').
    expect(canonicalJson({ z: idx, a: { c: quote, b: [1, text] } })).toBe(
      `{"a":{"b":[1,${JSON.stringify(text)}],"c":${JSON.stringify(quote)}},"z":${String(idx)}}`
    );

    // Codex JSONL pairing + annotation extraction + unpaired-input rejection.
    const dir = mkdtempSync(join(tmpdir(), "lion-ks-codex-"));
    try {
      const okFile = join(dir, "ok.jsonl");
      const msgText = `${text} <response-annotations>[{"q":${JSON.stringify(quote)}}]</response-annotations>`;
      writeFileSync(
        okFile,
        [
          JSON.stringify({
            payload: {
              cwd: dir,
              git: {
                repository_url: "https://github.com/andrueandersoncs/lion.git",
              },
              id: `codex-${String(idx)}`,
            },
          }),
          JSON.stringify({
            payload: { content: [{ text: msgText }], role: "user" },
            type: "response_item",
          }),
          JSON.stringify({
            payload: {
              item: {
                content: [{ text: msgText }],
                id: `msg-${String(idx)}`,
                type: "UserMessage",
              },
              turn_id: `turn-${String(idx)}`,
              type: "item_completed",
            },
            type: "event_msg",
          }),
        ].join("\n")
      );
      const collected: KnowledgeSourceEvent[] = [];
      collectCodexSessionFile(okFile, dir, (ev) => collected.push(ev));
      expect(collected).toHaveLength(1);
      expect(collected[0]?.annotations).toEqual([{ q: quote }]);

      const badFile = join(dir, "unpaired.jsonl");
      writeFileSync(
        badFile,
        [
          JSON.stringify({
            payload: {
              cwd: dir,
              git: {
                repository_url: "https://github.com/andrueandersoncs/lion.git",
              },
              id: `codex-bad-${String(idx)}`,
            },
          }),
          JSON.stringify({
            payload: { content: [{ text }], role: "user" },
            type: "response_item",
          }),
        ].join("\n")
      );
      expect(() => collectCodexSessionFile(badFile, dir, () => {})).toThrow(
        "unpaired user inputs"
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  },
  { arbitrary: { runs: 10 } }
);

it("knowledge --seal-app rejects mutations to archived local-source facts without full --seal", () => {
  const dir = mkdtempSync(join(tmpdir(), "lion-seal-app-"));
  try {
    expect(
      spawnSync("git", ["init", "-q"], { cwd: dir, env: cleanGitEnv() }).status
    ).toBe(0);
    expect(
      spawnSync(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.org",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "--allow-empty",
          "-qm",
          "fixture",
        ],
        { cwd: dir, env: cleanGitEnv() }
      ).status
    ).toBe(0);
    for (const p of ["packages", "docs-model"]) {
      symlinkSync(join(root, p), join(dir, p), "dir");
    }
    mkdirSync(join(dir, ".lion/proofs/knowledge"), { recursive: true });
    symlinkSync(
      join(root, ".lion/research"),
      join(dir, ".lion/research"),
      "dir"
    );
    cpSync(
      join(root, ".lion/proofs/knowledge/transcript.jsonl"),
      join(dir, ".lion/proofs/knowledge/transcript.jsonl")
    );
    cpSync(
      join(root, ".lion/proofs/knowledge/evidence.log"),
      join(dir, ".lion/proofs/knowledge/evidence.log")
    );
    cpSync(
      join(root, ".lion/proofs/knowledge.lion.json"),
      join(dir, ".lion/proofs/knowledge.lion.json")
    );
    mkdirSync(join(dir, "factory"));
    const projPath = join(dir, "factory/project.json");
    const program: unknown[][] = JSON.parse(
      readFileSync(join(root, "factory/project.json"), "utf8")
    );
    const treeRow = program.find(
      (f) => Array.isArray(f) && f[0] === "fact" && f[1] === "knowledge_tree"
    );
    expect(treeRow).toBeDefined();
    if (Array.isArray(treeRow)) {
      treeRow[3] = ["quote", "0000000000000000000000000000000000000000"];
    }
    writeFileSync(projPath, JSON.stringify(program));
    const res = spawnSync(
      "bun",
      [join(root, "packages/metrics/knowledge.mjs"), "--seal-app"],
      { cwd: dir, env: cleanGitEnv(), encoding: "utf8" }
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("--seal-app cannot alter");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
