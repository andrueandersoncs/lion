import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  countCompactionBlockingWriters,
  createDatalogRpcHost,
} from "../datalog-rpc.ts";
import { compareMergeCandidatePriority } from "../merge-queue-cli-helpers.ts";
import { openSharedQueueSession } from "../queue-cli.ts";

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(10),
  Schema.isPattern(/^[a-z][a-z0-9]*$/)
);

describe("Single-writer RPC compaction and merge-queue landing priority", () => {
  it.prop(
    "countCompactionBlockingWriters never starves auto-compaction under a live single-writer RPC host and counts independent writers otherwise",
    {
      running: Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -5 })),
    },
    ({ running }) => {
      expect(countCompactionBlockingWriters(running, true)).toBe(0);
      expect(countCompactionBlockingWriters(running, false)).toBe(
        Math.max(0, running)
      );
    }
  );

  it.prop(
    "compareMergeCandidatePriority yields a total order: research first, then fewest prior attempts, then fewest commits behind, then id, antisymmetric and transitive under sort",
    {
      items: Schema.Array(
        Schema.Struct({
          attempts: Schema.Int.check(
            Schema.isBetween({ maximum: 9, minimum: 1 })
          ),
          behind: Schema.Int.check(
            Schema.isBetween({ maximum: 200, minimum: 0 })
          ),
          id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(6)),
          research: Schema.Boolean,
        })
      ).check(Schema.isMaxLength(25)),
    },
    ({ items }) => {
      const cmp = (
        a: { attempts: number; behind: number; id: string; research: boolean },
        b: { attempts: number; behind: number; id: string; research: boolean }
      ) =>
        compareMergeCandidatePriority(
          a.research,
          a.attempts,
          a.behind,
          a.id,
          b.research,
          b.attempts,
          b.behind,
          b.id
        );
      for (const a of items) {
        for (const b of items) {
          expect(Math.sign(cmp(a, b)) + Math.sign(cmp(b, a))).toBe(0);
        }
      }
      const sorted = [...items].sort(cmp);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        if (prev === undefined || cur === undefined) {
          continue;
        }
        expect(cmp(prev, cur)).toBeLessThanOrEqual(0);
        if (cur.research) {
          expect(prev.research).toBe(true);
        }
        if (prev.research === cur.research) {
          // a repeat failure (more attempts) never jumps ahead of fresher work
          expect(prev.attempts).toBeLessThanOrEqual(cur.attempts);
          if (prev.attempts === cur.attempts) {
            expect(prev.behind).toBeLessThanOrEqual(cur.behind);
          }
        }
      }
    }
  );
  it.effect.prop(
    "single-writer RPC host compaction GCs superseded WAL objects and VACUUMs so the SQLite file actually shrinks",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-rpc-vacuum-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        const host = await createDatalogRpcHost({
          openDirectWriter: () =>
            openSharedQueueSession(tmp, storePath, {
              forceDirect: true,
              readOnly: false,
            }),
          storePath,
        });
        try {
          const pad = "x".repeat(4096);
          for (let i = 0; i < 120; i += 1) {
            await host.runSerialized(async (h) => {
              await Effect.runPromise(
                h.session.commit([
                  "fact",
                  ["work/clock", ["quote", `now-${i}-${pad}`], i],
                ])
              );
            });
          }
          const res = await host.compact();
          expect(res.deletedWalObjects).toBeGreaterThan(0);
          expect(res.afterBytes).toBeLessThan(res.beforeBytes);
        } finally {
          host.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );
});
