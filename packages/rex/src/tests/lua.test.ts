import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createRexClient,
  hasLionRexBlock,
  patchRexInitLua,
  removeLionFromRexInitLua,
  removeRexLuaConfig,
  setupRexLuaConfig,
} from "../index.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

describe("@lionlang/rex Lua config patch & safe rollback properties", () => {
  it.prop(
    "patchRexInitLua is idempotent and removeLionFromRexInitLua preserves arbitrary user Lua lines",
    {
      after: pick(["", "rex.font = 'Berkeley Mono'\n", "-- footer\n"]),
      before: pick([
        "",
        "-- user config\nlocal x = 1\n",
        "rex.theme = 'dark'\n",
      ]),
      keySuffix: pick(["l", "k", "y", "m"]),
    },
    ({ after, before, keySuffix }) => {
      const original = [before.trim(), after.trim()]
        .filter(Boolean)
        .join("\n\n");
      const patchedOnce = patchRexInitLua(
        original,
        "/tmp/lion-rex.lua",
        `cmd+shift+${keySuffix}`,
        "cmd+shift+k",
        "cmd+shift+i",
        "cmd+shift+y"
      );
      const patchedTwice = patchRexInitLua(
        patchedOnce,
        "/tmp/lion-rex.lua",
        `cmd+shift+${keySuffix}`,
        "cmd+shift+k",
        "cmd+shift+i",
        "cmd+shift+y"
      );
      expect(hasLionRexBlock(patchedOnce)).toBe(true);
      expect(patchedTwice).toBe(patchedOnce);

      const removed = removeLionFromRexInitLua(patchedOnce);
      expect(hasLionRexBlock(removed)).toBe(false);
      if (before.trim().length > 0) {
        expect(removed.includes(before.trim())).toBe(true);
      }
      if (after.trim().length > 0) {
        expect(removed.includes(after.trim())).toBe(true);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "setupRexLuaConfig backs up init.lua, rolls back verbatim on failed rex config check, and removes cleanly on success",
    {
      checkPasses: pick([true, false]),
      seed: int(1, 9999),
    },
    ({ checkPasses, seed }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-rex-lua-${seed}-`));
        const configPath = join(dir, "init.lua");
        const userLua = `-- custom user setting ${seed}\nlocal user_val = ${seed}\n`;
        writeFileSync(configPath, userLua, "utf8");

        const fakeClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: (_bin, args) => {
            if (args.includes("check")) {
              return Promise.resolve({
                exitCode: checkPasses ? 0 : 1,
                stderr: checkPasses ? "" : "synthetic lua syntax error",
                stdout: "",
              });
            }
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "ok" });
          },
        });

        const res = await setupRexLuaConfig({
          configPath,
          rexClient: fakeClient,
        });

        expect(res.checked).toBe(true);
        expect(res.backupPath).not.toBeNull();
        expect(readFileSync(res.backupPath as string, "utf8")).toBe(userLua);

        if (checkPasses) {
          expect(res.ok).toBe(true);
          expect(res.rolledBack).toBe(false);
          expect(res.reloaded).toBe(true);
          expect(hasLionRexBlock(readFileSync(configPath, "utf8"))).toBe(true);

          const removed = await removeRexLuaConfig({
            configPath,
            rexClient: fakeClient,
          });
          expect(removed.removed).toBe(true);
          expect(hasLionRexBlock(readFileSync(configPath, "utf8"))).toBe(false);
          expect(readFileSync(configPath, "utf8")).toContain(
            `local user_val = ${seed}`
          );
        } else {
          expect(res.ok).toBe(false);
          expect(res.rolledBack).toBe(true);
          expect(readFileSync(configPath, "utf8")).toBe(userLua);
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
