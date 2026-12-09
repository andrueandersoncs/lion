import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { createNodeWorkspace } from "../runtime-tools.ts";

const PRINTABLE = /^[\x20-\x7e\n]*$/;
const SEGMENT = /^[a-z][a-z0-9-]{0,11}$/;
const segment = Schema.String.check(Schema.isPattern(SEGMENT));

describe("workspace confinement compares canonical paths", () => {
  it.prop(
    "a root reached through a symlink accepts writes addressed by the real path (macOS /var vs /private/var), and resolves them inside the root",
    {
      dir: segment,
      file: segment,
      content: Schema.String.check(Schema.isPattern(PRINTABLE)),
    },
    ({ dir, file, content }) => {
      const real = realpathSync(mkdtempSync(join(tmpdir(), "lion-ws-real-")));
      const alias = join(
        realpathSync(mkdtempSync(join(tmpdir(), "lion-ws-alias-"))),
        "root"
      );
      try {
        symlinkSync(real, alias);
        const ws = createNodeWorkspace(alias);
        const target = join(real, dir, `${file}.txt`);
        mkdirSync(join(real, dir), { recursive: true });
        const write = ws.writeFile;
        if (write === undefined) {
          throw new Error("node workspace has writeFile");
        }
        Effect.runSync(write(target, content));
        expect(readFileSync(target, "utf8")).toBe(content);
        expect(
          Effect.runSync(ws.readFile(join(alias, dir, `${file}.txt`)))
        ).toBe(content);
      } finally {
        rmSync(real, { force: true, recursive: true });
        rmSync(join(alias, ".."), { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "a symlink inside the root that points outside it cannot be used to write outside the root",
    { file: segment },
    ({ file }) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "lion-ws-root-")));
      const outside = realpathSync(mkdtempSync(join(tmpdir(), "lion-ws-out-")));
      try {
        symlinkSync(outside, join(root, "escape"));
        const ws = createNodeWorkspace(root);
        const write = ws.writeFile;
        if (write === undefined) {
          throw new Error("node workspace has writeFile");
        }
        const attempt = Effect.runSync(
          Effect.result(write(join("escape", `${file}.txt`), "x"))
        );
        expect(attempt._tag).toBe("Failure");
        expect(existsSync(join(outside, `${file}.txt`))).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
        rmSync(outside, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );
});
