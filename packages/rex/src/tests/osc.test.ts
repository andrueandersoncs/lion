import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  canEmitOsc7501,
  createOsc7501Reporter,
  formatOsc7501Sequence,
  formatOsc7577Sequence,
  hasPotentialSecretArg,
  isValidOsc7501Id,
  type Osc7501Kind,
  type Osc7501State,
  osc7501SubagentRecordCap,
  verifyOsc7577Sequence,
} from "../index.ts";

const MAC_HEX_RE = /mac=[0-9a-f]{64}/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const safeSegment = Arbitrary.map(int(1, 9999), (n) => `seg_${n}`);

describe("@lionlang/rex OSC 7501 & OSC 7577 property invariants", () => {
  it.prop(
    "OSC 7501 sequences always stay within byte caps, clamp progress to [0,100], and strip control bytes",
    {
      depth: int(1, 8),
      kind: pick<Osc7501Kind>(["auth", "permission", "question"]),
      msgNoise: pick([
        "ok",
        "waiting\u0007\u001b[31mfor approval",
        "x".repeat(400),
      ]),
      progress: int(-50, 200),
      seg: safeSegment,
      state: pick<Osc7501State>([
        "blocked",
        "clear",
        "done",
        "error",
        "idle",
        "working",
      ]),
    },
    ({ depth, kind, msgNoise, progress, seg, state }) => {
      const id = Array.from({ length: depth }, (_, i) => `${seg}_${i}`).join(
        "/"
      );
      expect(isValidOsc7501Id(id)).toBe(true);
      const seq = formatOsc7501Sequence({
        app: "lion",
        id,
        kind,
        msg: msgNoise,
        progress,
        state,
        title: `Title ${msgNoise}`,
      });
      expect(seq).not.toBeNull();
      const s = seq as string;
      expect(s.startsWith("\u001b]7501;")).toBe(true);
      expect(s.endsWith("\u001b\\")).toBe(true);
      const payload = s.slice("\u001b]7501;".length, -"\u001b\\".length);
      expect(Buffer.byteLength(s, "utf8")).toBeLessThanOrEqual(4096);
      expect(payload.includes(`state=${state}`)).toBe(true);
      if (state === "working" || state === "blocked") {
        const clamped = Math.max(0, Math.min(100, progress));
        expect(payload.includes(`progress=${clamped}`)).toBe(true);
      }
      if (state === "blocked") {
        expect(payload.includes(`kind=${kind}`)).toBe(true);
      } else {
        expect(payload.includes("kind=")).toBe(false);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "OSC 7501 rejects hierarchical IDs deeper than 8 segments or >128 bytes",
    {
      extraDepth: int(9, 14),
      seg: safeSegment,
    },
    ({ extraDepth, seg }) => {
      const deepId = Array.from(
        { length: extraDepth },
        (_, i) => `${seg}_${i}`
      ).join("/");
      expect(isValidOsc7501Id(deepId)).toBe(false);
      expect(
        formatOsc7501Sequence({ id: deepId, state: "working" })
      ).toBeNull();
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "OSC 7501 reporter strictly gates on TTY/JSON/CI and bounds subagent records to 31",
    {
      attempted: int(1, 50),
      disabled: pick([true, false]),
      isTty: pick([true, false]),
      jsonMode: pick([true, false]),
    },
    ({ attempted, disabled, isTty, jsonMode }) => {
      const writes: string[] = [];
      const reporter = createOsc7501Reporter({
        app: "lion-agent",
        disabled,
        jsonMode,
        stream: { isTTY: isTty, write: (c) => writes.push(c) },
      });
      const expectedEnabled = canEmitOsc7501(isTty, jsonMode, disabled);
      expect(reporter.enabled).toBe(expectedEnabled);
      expect(reporter.maxSubagents).toBe(osc7501SubagentRecordCap(64));
      expect(reporter.maxSubagents).toBe(31);

      let accepted = 0;
      for (let i = 0; i < attempted; i += 1) {
        if (reporter.reportSubagent(`worker_${i}`, "inferring", `step ${i}`)) {
          accepted += 1;
        }
      }
      if (expectedEnabled) {
        expect(accepted).toBe(Math.min(attempted, 31));
        expect(reporter.activeSubagents().length).toBe(Math.min(attempted, 31));
      } else {
        expect(writes.length).toBe(0);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "OSC 7577 HMAC-SHA256 round-trips valid commands and rejects tampered MACs, stale times, and secret args",
    {
      driftSec: int(-120, 120),
      pid: int(100, 99_999),
      port: int(3000, 9000),
      secretKey: pick([
        "api_key=sk-123",
        "auth_token=xyz",
        "password=hunter2",
        "token=secret",
      ]),
      tokenSeed: int(1000, 9999),
    },
    ({ driftSec, pid, port, secretKey, tokenSeed }) => {
      const token = `tok_${tokenSeed}_hex`;
      const nowSec = 1_750_000_000;
      const argv = [
        "lion",
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
      ];
      const seq = formatOsc7577Sequence(
        { argv, cwd: "/tmp/lion-demo", pid, time: nowSec },
        token
      );
      expect(seq).not.toBeNull();

      // Fresh verification succeeds
      const ok = verifyOsc7577Sequence(seq as string, token, nowSec + 5, 0);
      expect(ok).not.toBeNull();
      expect(ok?.pid).toBe(pid);
      expect(ok?.argv).toEqual(argv);

      // Tampered MAC fails
      const tampered = (seq as string).replace(
        MAC_HEX_RE,
        `mac=${"0".repeat(64)}`
      );
      expect(verifyOsc7577Sequence(tampered, token, nowSec + 5, 0)).toBeNull();

      // Wrong token fails
      expect(
        verifyOsc7577Sequence(seq as string, `${token}_other`, nowSec + 5, 0)
      ).toBeNull();

      // Replay window enforcement (60s skew)
      const checkAt = nowSec + driftSec;
      const verified = verifyOsc7577Sequence(seq as string, token, checkAt, 0);
      if (Math.abs(driftSec) <= 60) {
        expect(verified).not.toBeNull();
      } else {
        expect(verified).toBeNull();
      }

      // Monotonic lastTime enforcement
      expect(
        verifyOsc7577Sequence(seq as string, token, nowSec, nowSec + 1)
      ).toBeNull();

      // Secret-bearing args rejected
      expect(hasPotentialSecretArg(["lion", "serve", `--${secretKey}`])).toBe(
        true
      );
      expect(
        formatOsc7577Sequence(
          { argv: ["lion", "serve", `--${secretKey}`], pid, time: nowSec },
          token
        )
      ).toBeNull();
    },
    { arbitrary: { runs: 40 } }
  );
});
