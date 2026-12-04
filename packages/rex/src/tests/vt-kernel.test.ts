import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  capVtChunk,
  chooseVtStreamMode,
  createRexClient,
  hasUnsafeOsc52,
  isVtPayloadWithinCap,
  REX_VT_BUFFER_MAX_BYTES,
  shouldForwardVtKeystroke,
  startRexBridge,
  stripUnsafeOsc52,
} from "../index.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(intBetween(0, items.length - 1), (i) => items[i] as A);

describe("@lionlang/rex Wave 4 VT100 kernel and bridge streaming", () => {
  it.prop(
    "stripUnsafeOsc52 removes all BEL, ST, and unterminated OSC 52 injections while preserving 24-bit ANSI SGR sequences",
    {
      after: pick(["", "ready\r\n", "\u001b[38;2;52;211;153m✓\u001b[0m"]),
      before: pick(["", "\u001b[38;2;56;189;248m$\u001b[0m ", "lion-agent> "]),
      payload: pick(["YWJj", "c2VjcmV0", "1234567890"]),
      terminator: pick(["\u0007", "\u001b\\", ""]),
    },
    ({ after, before, payload, terminator }) => {
      const injected = `${before}\u001b]52;c;${payload}${terminator}${after}`;
      expect(hasUnsafeOsc52(injected)).toBe(true);
      const cleaned = stripUnsafeOsc52(injected);
      expect(hasUnsafeOsc52(cleaned)).toBe(false);
      if (terminator.length > 0) {
        expect(cleaned).toBe(`${before}${after}`);
      } else {
        expect(cleaned).toBe(before);
      }
      expect(stripUnsafeOsc52(cleaned)).toBe(cleaned);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "capVtChunk and isVtPayloadWithinCap enforce the 128 KiB per-tile ring cap while preserving trailing viewport text",
    {
      len: intBetween(0, 64),
      maxChars: intBetween(0, 48),
      sizeCheck: intBetween(-5, REX_VT_BUFFER_MAX_BYTES + 10),
    },
    ({ len, maxChars, sizeCheck }) => {
      expect(isVtPayloadWithinCap(sizeCheck)).toBe(
        sizeCheck >= 0 && sizeCheck <= REX_VT_BUFFER_MAX_BYTES
      );
      const raw =
        "x".repeat(Math.max(0, len - 3)) + "END".slice(0, Math.min(3, len));
      const capped = capVtChunk(raw, maxChars);
      expect(capped.length).toBeLessThanOrEqual(Math.max(0, maxChars));
      if (maxChars <= 0) {
        expect(capped).toBe("");
      } else if (raw.length <= maxChars) {
        expect(capped).toBe(raw);
      } else {
        expect(capped).toBe(raw.slice(raw.length - maxChars));
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "chooseVtStreamMode and shouldForwardVtKeystroke align strictly with Tier-2 fallback and unsafe_rex_write invariants",
    {
      allowInteractive: Schema.Boolean,
      approved: Schema.Boolean,
      connected: Schema.Boolean,
      hasVtPayload: Schema.Boolean,
      owner: pick(["lion", "user"]),
      proc: pick(["bun", "zsh", "ssh", "sudo", "su", "lion"]),
      ticketIssued: Schema.Boolean,
      tier: pick(["tier1-documented", "tier2-live"]),
    },
    ({
      allowInteractive,
      approved,
      connected,
      hasVtPayload,
      owner,
      proc,
      ticketIssued,
      tier,
    }) => {
      const mode = chooseVtStreamMode(
        connected,
        tier,
        ticketIssued,
        hasVtPayload
      );
      if (!connected) {
        expect(mode).toBe("demo-vt");
      } else if (tier === "tier2-live" && ticketIssued && hasVtPayload) {
        expect(mode).toBe("tier2-vt-live");
      } else {
        expect(mode).toBe("tier1-vt-snapshot");
      }

      const sensitive = proc === "ssh" || proc === "sudo" || proc === "su";
      const expectedForward =
        allowInteractive && !sensitive && (owner === "lion" || approved);
      expect(
        shouldForwardVtKeystroke(owner, proc, approved, allowInteractive)
      ).toBe(expectedForward);
    },
    { arbitrary: { runs: 80 } }
  );

  it.effect.prop(
    "bridge /rex/block/.../format?format=vt strips OSC 52, preserves ANSI SGR colors, and causes zero JournaledDatabase revision bumps",
    {
      colorCode: pick(["52;211;153", "56;189;248", "251;191;36"]),
    },
    ({ colorCode }) =>
      Effect.promise(async () => {
        const fakeClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: (_bin, args) => {
            if (args[0] === "version") {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: "rex 1.0.1\napi: revision 31 (supports 0 to 31)",
              });
            }
            if (args.includes("session.list")) {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  sessions: [{ label: "demo", session_id: "session:vt1" }],
                }),
              });
            }
            if (args.includes("session.view")) {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  active_window_id: "win:1",
                  windows: [
                    {
                      label: "main",
                      layers: [
                        {
                          blocks: [
                            { block_id: "block:vt1", label: "lion-vt-pane" },
                          ],
                        },
                      ],
                      window_id: "win:1",
                    },
                  ],
                }),
              });
            }
            if (args.includes("block.method")) {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  content: `\u001b[38;2;${colorCode}mLIVE\u001b[0m\u001b]52;c;c2VjcmV0\u0007`,
                }),
              });
            }
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "{}" });
          },
        });

        const bridge = await startRexBridge({
          client: fakeClient,
          seedDemoIfNoServer: false,
          streamEvents: false,
        });
        try {
          const auth = { authorization: `Bearer ${bridge.authToken}` };
          const beforeState = (await (
            await fetch(`${bridge.url}/rex/state`, { headers: auth })
          ).json()) as { readonly revision: number };

          const fmtRes = await fetch(
            `${bridge.url}/rex/block/${encodeURIComponent("session:vt1")}/${encodeURIComponent("block:vt1")}/format?format=vt`,
            { headers: auth }
          );
          expect(fmtRes.status).toBe(200);
          const fmtData = (await fmtRes.json()) as {
            readonly format: string;
            readonly ok: boolean;
            readonly screen: string;
          };
          expect(fmtData.ok).toBe(true);
          expect(fmtData.format).toBe("vt");
          expect(fmtData.screen).toBe(`\u001b[38;2;${colorCode}mLIVE\u001b[0m`);
          expect(hasUnsafeOsc52(fmtData.screen)).toBe(false);

          const afterState = (await (
            await fetch(`${bridge.url}/rex/state`, { headers: auth })
          ).json()) as { readonly revision: number };
          expect(afterState.revision).toBe(beforeState.revision);
        } finally {
          await bridge.close();
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
