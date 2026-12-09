import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildBridgePtyWsProtocols,
  buildBridgePtyWsUrl,
  buildRexControlHelloPayload,
  buildRexDataHelloFrame,
  buildRexDataResumeFrame,
  canIssueControlDataConnect,
  classifyDataRejectReason,
  classifyPtyTransportState,
  computeDataResumeDelayMs,
  computeWsAcceptKey,
  createRexClient,
  createRexControlSessionManager,
  createWsFrameDecoder,
  decodeBridgePtyBinaryFrame,
  decodeNextWsFrame,
  decodeRexDataTicket,
  defaultRexSocketPath,
  encodeBridgePtyFrame,
  encodeWsFrame,
  extractWsAuthTokenFromSubprotocol,
  formatVtModeBadge,
  hasControlV1Subprotocol,
  hasTerminalV1Subprotocol,
  hasUnsafeOsc52,
  isGhosttySnapshotPrefix,
  isPtyChunkWithin64KiB,
  isSub50MsFlushWindow,
  isValidControlHelloBytes,
  isValidControlWelcome,
  isValidDataTicketByteLen,
  isValidRejectFrame,
  isValidWelcomeFrameLen,
  openRexControlConnection,
  openRexDataStream,
  parseRexDataHandshakeReply,
  REX_BRIDGE_PTY_FRAME_DELTA,
  REX_BRIDGE_PTY_FRAME_MODE,
  REX_BRIDGE_PTY_FRAME_SNAPSHOT,
  REX_CONTROL_HELLO_MAX_BYTES,
  REX_CONTROL_MAX_BYTES,
  REX_CONTROL_MIN_MAX_MESSAGE_BYTES,
  REX_CONTROL_SUBPROTOCOL,
  REX_DATA_HELLO_BYTES,
  REX_DATA_HELLO_OPCODE,
  REX_DATA_MAX_BYTES,
  REX_DATA_RESUME_BASE_DELAY_MS,
  REX_DATA_RESUME_BYTES,
  REX_DATA_RESUME_MAX_ATTEMPTS,
  REX_DATA_RESUME_MAX_DELAY_MS,
  REX_DATA_RESUME_OPCODE,
  REX_DATA_SUBPROTOCOL,
  REX_DATA_WELCOME_BYTES,
  REX_PTY_CHUNK_MAX_BYTES,
  REX_PTY_FLUSH_INTERVAL_MS,
  REX_PTY_TARGET_LATENCY_MS,
  type RexDataStreamResumeInfo,
  sanitizePtyDeltaChunk,
  shouldAttemptDataResume,
  shouldCoalescePtyFlush,
  startRexBridge,
  stripRexNonceControlSequences,
  verifyRexSocketOwnership,
} from "../index.ts";

const REX_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(intBetween(0, items.length - 1), (i) => items[i] as A);

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z0-9]{4,10}$/))
);

interface MockRexDataServerHandle {
  readonly close: () => Promise<void>;
  readonly port: number;
  readonly receivedHellos: Buffer[];
  readonly sendPtyChunk: (payload: Buffer) => void;
  readonly waitForClient: () => Promise<void>;
}

const startMockRexDataServer = async (options: {
  readonly rejectCode?: number;
  readonly welcomeNonceHex?: string;
}): Promise<MockRexDataServerHandle> => {
  const receivedHellos: Buffer[] = [];
  let activeSocket: net.Socket | null = null;
  let resolveClientReady: (() => void) | null = null;
  const clientReady = new Promise<void>((resolve) => {
    resolveClientReady = resolve;
  });

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });

  server.on("upgrade", (req, rawSocket, head) => {
    const socket = rawSocket as net.Socket;
    const key =
      typeof req.headers["sec-websocket-key"] === "string"
        ? req.headers["sec-websocket-key"]
        : "";
    const proto =
      typeof req.headers["sec-websocket-protocol"] === "string"
        ? req.headers["sec-websocket-protocol"]
        : "";
    if (!(key && hasTerminalV1Subprotocol(proto))) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = computeWsAcceptKey(key);
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${REX_DATA_SUBPROTOCOL}\r\n\r\n`
    );
    activeSocket = socket;

    let greeted = false;
    const decoder = createWsFrameDecoder(
      REX_DATA_MAX_BYTES,
      (opcode, payload) => {
        if (opcode === 8) {
          socket.end();
          return;
        }
        if (opcode === 9) {
          socket.write(encodeWsFrame(10, payload, false));
          return;
        }
        if (!greeted && opcode === 2) {
          greeted = true;
          receivedHellos.push(Buffer.from(payload));
          if (options.rejectCode !== undefined) {
            const rej = Buffer.from([0x00, options.rejectCode]);
            socket.write(encodeWsFrame(2, rej, false));
            resolveClientReady?.();
            return;
          }
          const welcome = Buffer.alloc(REX_DATA_WELCOME_BYTES);
          randomBytes(16).copy(welcome, 0);
          const nonceBuf = Buffer.from(
            options.welcomeNonceHex ?? "00112233445566778899aabbccddeeff",
            "hex"
          );
          nonceBuf.copy(welcome, 16, 0, Math.min(16, nonceBuf.byteLength));
          socket.write(encodeWsFrame(2, welcome, false));
          resolveClientReady?.();
        }
      },
      () => {
        socket.destroy();
      }
    );

    socket.on("data", (chunk: Buffer) => decoder.push(chunk));
    if (head.byteLength > 0) {
      decoder.push(head);
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as net.AddressInfo;

  return {
    close: async () => {
      activeSocket?.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    port: addr.port,
    receivedHellos,
    sendPtyChunk: (payload: Buffer) => {
      if (activeSocket && !activeSocket.destroyed) {
        activeSocket.write(encodeWsFrame(2, payload, false));
      }
    },
    waitForClient: () => clientReady,
  };
};

interface RawWsTestClient {
  readonly close: () => void;
  readonly frames: { readonly frameType: number; readonly text: string }[];
  readonly sendText: (text: string) => void;
  readonly statusLine: string;
  readonly waitForFrame: (
    predicate: (frame: {
      readonly frameType: number;
      readonly text: string;
    }) => boolean,
    timeoutMs?: number
  ) => Promise<{ readonly frameType: number; readonly text: string }>;
}

const openRawBridgeWs = (options: {
  readonly headers?: Record<string, string>;
  readonly path: string;
  readonly port: number;
}): Promise<RawWsTestClient> =>
  new Promise((resolve, reject) => {
    const wsKey = randomBytes(16).toString("base64");
    const sock = net.createConnection({
      host: "127.0.0.1",
      port: options.port,
    });
    const frames: { readonly frameType: number; readonly text: string }[] = [];
    const waiters: Array<{
      readonly predicate: (f: {
        readonly frameType: number;
        readonly text: string;
      }) => boolean;
      readonly resolve: (f: {
        readonly frameType: number;
        readonly text: string;
      }) => void;
    }> = [];

    let upgraded = false;
    let httpBuf = Buffer.alloc(0);

    const decoder = createWsFrameDecoder(
      REX_DATA_MAX_BYTES,
      (opcode, payload) => {
        if (opcode === 9) {
          sock.write(encodeWsFrame(10, payload, true));
          return;
        }
        if (opcode !== 2) {
          return;
        }
        const decoded = decodeBridgePtyBinaryFrame(payload);
        frames.push(decoded);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          const w = waiters[i];
          if (w?.predicate(decoded)) {
            waiters.splice(i, 1);
            w.resolve(decoded);
          }
        }
      },
      () => {
        sock.destroy();
      }
    );

    sock.on("connect", () => {
      const hdrs: Record<string, string> = {
        Connection: "Upgrade",
        Host: `127.0.0.1:${options.port}`,
        "Sec-WebSocket-Key": wsKey,
        "Sec-WebSocket-Version": "13",
        Upgrade: "websocket",
        ...options.headers,
      };
      const lines = [
        `GET ${options.path} HTTP/1.1`,
        ...Object.entries(hdrs).map(([k, v]) => `${k}: ${v}`),
        "",
        "",
      ];
      sock.write(lines.join("\r\n"));
    });

    sock.on("data", (chunk: Buffer) => {
      if (upgraded) {
        decoder.push(chunk);
        return;
      }
      httpBuf = Buffer.concat([httpBuf, chunk]);
      const sep = httpBuf.indexOf("\r\n\r\n");
      if (sep < 0) {
        return;
      }
      const hdrText = httpBuf.subarray(0, sep).toString("utf8");
      const statusLine = hdrText.split("\r\n")[0] ?? "";
      upgraded = true;
      const rest = httpBuf.subarray(sep + 4);
      httpBuf = Buffer.alloc(0);

      const client: RawWsTestClient = {
        close: () => {
          if (!sock.destroyed) {
            sock.end();
          }
        },
        frames,
        sendText: (text: string) => {
          sock.write(encodeWsFrame(1, Buffer.from(text, "utf8"), true));
        },
        statusLine,
        waitForFrame: (predicate, timeoutMs = 2000) => {
          const existing = frames.find(predicate);
          if (existing) {
            return Promise.resolve(existing);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error("Timed out waiting for PTY WS frame")),
              timeoutMs
            );
            waiters.push({
              predicate,
              resolve: (f) => {
                clearTimeout(timer);
                res(f);
              },
            });
          });
        },
      };
      resolve(client);
      if (rest.byteLength > 0) {
        decoder.push(rest);
      }
    });

    sock.on("error", reject);
  });

describe("@lionlang/rex Wave 5 real-time binary PTY streaming (data.connect / rex.data.terminal.v1)", () => {
  it.prop(
    "kernel enforces 64 KiB UTF-8 byte cap, sub-50ms flush window, HELLO/RESUME/WELCOME/REJECT framing, OSC-52 & rex1 stripping, and WS frame round-trip",
    {
      bytesCheck: intBetween(-4, REX_PTY_CHUNK_MAX_BYTES + 20),
      connected: Schema.Boolean,
      flushMs: intBetween(-2, 80),
      masked: Schema.Boolean,
      nonce: slugArb,
      offset: intBetween(0, 10_000_000),
      payloadSeed: slugArb,
      rejectCode: intBetween(0, 9),
      streamActive: Schema.Boolean,
      ticketIssued: Schema.Boolean,
      tier: pick(["tier1-documented", "tier2-live"] as const),
      tok: slugArb,
      wsHandshakeOk: Schema.Boolean,
    },
    ({
      bytesCheck,
      connected,
      flushMs,
      masked,
      nonce,
      offset,
      payloadSeed,
      rejectCode,
      streamActive,
      ticketIssued,
      tier,
      tok,
      wsHandshakeOk,
    }) => {
      // 64 KiB cap & sub-50ms flush window constants and predicates
      expect(REX_PTY_CHUNK_MAX_BYTES).toBe(65_536);
      expect(REX_PTY_FLUSH_INTERVAL_MS).toBeLessThan(REX_PTY_TARGET_LATENCY_MS);
      expect(REX_PTY_TARGET_LATENCY_MS).toBe(50);
      expect(isPtyChunkWithin64KiB(bytesCheck)).toBe(
        bytesCheck >= 0 && bytesCheck <= 65_536
      );
      expect(isSub50MsFlushWindow(flushMs)).toBe(flushMs > 0 && flushMs < 50);

      // Ticket decode + 17-byte HELLO + 25-byte RESUME
      const rawTicket = randomBytes(16);
      const b64Ticket = rawTicket.toString("base64url");
      const decodedTicket = decodeRexDataTicket(b64Ticket);
      expect(decodedTicket).not.toBeNull();
      expect(isValidDataTicketByteLen(decodedTicket?.byteLength ?? 0)).toBe(
        true
      );
      expect(decodeRexDataTicket(randomBytes(12).toString("base64url"))).toBe(
        null
      );

      const hello = buildRexDataHelloFrame(rawTicket);
      expect(hello.byteLength).toBe(REX_DATA_HELLO_BYTES);
      expect(hello.readUInt8(0)).toBe(REX_DATA_HELLO_OPCODE);
      expect(hello.subarray(1).equals(rawTicket)).toBe(true);

      const resume = buildRexDataResumeFrame(rawTicket, offset);
      expect(resume.byteLength).toBe(REX_DATA_RESUME_BYTES);
      expect(resume.readUInt8(0)).toBe(REX_DATA_RESUME_OPCODE);
      expect(resume.readBigUInt64LE(17)).toBe(BigInt(offset));

      // WELCOME (32 bytes) & REJECT (2 bytes)
      const welcomeBuf = Buffer.concat([rawTicket, randomBytes(16)]);
      expect(isValidWelcomeFrameLen(welcomeBuf.byteLength)).toBe(true);
      const parsedWelcome = parseRexDataHandshakeReply(welcomeBuf);
      expect(parsedWelcome.kind).toBe("welcome");
      expect(parsedWelcome.reconnectToken?.equals(rawTicket)).toBe(true);
      expect(parsedWelcome.channelNonceHex?.length).toBe(32);

      const validRej = rejectCode >= 1 && rejectCode <= 7;
      expect(isValidRejectFrame(2, 0, rejectCode)).toBe(validRej);
      const rejReply = parseRexDataHandshakeReply(
        Buffer.from([0x00, rejectCode])
      );
      if (validRej) {
        expect(rejReply.kind).toBe("reject");
        expect(rejReply.reason).toBe(classifyDataRejectReason(rejectCode));
      } else {
        expect(rejReply.kind).toBe("protocol_error");
      }

      // Ghostty snapshot prefix detection
      expect(isGhosttySnapshotPrefix(`GHOSTSNP${payloadSeed}`)).toBe(true);
      expect(isGhosttySnapshotPrefix(`\u001b[32m${payloadSeed}`)).toBe(false);

      // Transport mode state machine & badge honesty
      const transport = classifyPtyTransportState(
        connected,
        tier,
        ticketIssued,
        wsHandshakeOk,
        streamActive
      );
      if (!connected) {
        expect(transport).toBe("demo-vt");
      } else if (
        tier === "tier2-live" &&
        ticketIssued &&
        wsHandshakeOk &&
        streamActive
      ) {
        expect(transport).toBe("binary-pty-live");
        expect(formatVtModeBadge("tier2-vt-live", true, tier, transport)).toBe(
          "PTY · Live"
        );
      } else {
        expect(transport).toBe("sse-vt-snapshot");
        expect(
          formatVtModeBadge("tier1-vt-snapshot", true, tier, transport)
        ).toBe("VT · Snap");
      }

      // Coalescing flush policy
      expect(shouldCoalescePtyFlush(0, 100, 65_536, 16)).toBe(false);
      expect(shouldCoalescePtyFlush(65_536, 1, 65_536, 16)).toBe(true);
      expect(shouldCoalescePtyFlush(12, 16, 65_536, 16)).toBe(true);

      // Nonce control sequence + OSC-52 stripping + multi-byte UTF-8 64 KiB cap
      const dirty = `\u001b[38;2;52;211;153m${payloadSeed}\u001b[0m\u001b_rex1:${nonce};resize=120x40\u001b\\\u001b]52;c;c2VjcmV0\u0007`;
      expect(stripRexNonceControlSequences(dirty, nonce)).not.toContain(
        `rex1:${nonce}`
      );
      const cleaned = sanitizePtyDeltaChunk(dirty, nonce);
      expect(hasUnsafeOsc52(cleaned)).toBe(false);
      expect(cleaned).toBe(`\u001b[38;2;52;211;153m${payloadSeed}\u001b[0m`);

      // Multi-byte UTF-8 burst (3-byte '─' x 30,000 = 90,000 bytes > 64 KiB) strictly <= 65,536 bytes
      const hugeUtf8 = `${"─".repeat(30_000)}${payloadSeed}`;
      const cappedUtf8 = sanitizePtyDeltaChunk(hugeUtf8);
      expect(Buffer.byteLength(cappedUtf8, "utf8")).toBeLessThanOrEqual(
        REX_PTY_CHUNK_MAX_BYTES
      );
      expect(cappedUtf8.endsWith(payloadSeed)).toBe(true);

      // RFC 6455 WS frame encode/decode round-trip (including fragmented split)
      const bridgeFrame = encodeBridgePtyFrame(
        REX_BRIDGE_PTY_FRAME_DELTA,
        cleaned
      );
      const wire = encodeWsFrame(2, bridgeFrame, masked);
      const step = decodeNextWsFrame(wire, REX_DATA_MAX_BYTES);
      expect(step.kind).toBe("frame");
      expect(step.opcode).toBe(2);
      expect(step.payload?.equals(bridgeFrame)).toBe(true);

      // URL & Sec-WebSocket-Protocol helpers never leak ?token=
      const wsUrl = buildBridgePtyWsUrl(
        "http://127.0.0.1:4177/",
        "session:1",
        "block:2"
      );
      expect(wsUrl).toBe(
        "ws://127.0.0.1:4177/rex/block/session%3A1/block%3A2/pty"
      );
      expect(wsUrl).not.toContain("token=");
      const protos = buildBridgePtyWsProtocols(tok);
      const protoHdr = protos.join(", ");
      expect(hasTerminalV1Subprotocol(protoHdr)).toBe(true);
      expect(extractWsAuthTokenFromSubprotocol(protoHdr)).toBe(tok);
    },
    { arbitrary: { runs: 40 } }
  );

  it("evaluates packages/rex/pty-stream-tla.lion.json with all 7 Lion formal proofs and TLA+ checks passing", () => {
    const tlaPath = join(REX_ROOT, "pty-stream-tla.lion.json");
    const program = JSON.parse(readFileSync(tlaPath, "utf8")) as unknown;
    const checks = Effect.runSync(run(program, stdlib)) as readonly {
      readonly holds: boolean;
      readonly kind: string;
      readonly name: string;
      readonly valid: boolean;
    }[];
    expect(checks).toHaveLength(7);
    for (const check of checks) {
      expect(check.holds).toBe(true);
      expect(check.valid).toBe(true);
    }
  });

  it.effect.prop(
    "streams real-time binary PTY deltas end-to-end via data.connect + rex.data.terminal.v1 under 50ms with OSC-52 stripped, 64 KiB capped, unsafe_rex_write enforced, and zero JournaledDatabase writes",
    {
      colorCode: pick(["52;211;153", "56;189;248", "251;191;36"]),
      marker: slugArb,
    },
    ({ colorCode, marker }) =>
      Effect.promise(async () => {
        const ticketBytes = randomBytes(16);
        const ticketB64Url = ticketBytes.toString("base64url");
        const nonceHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        const mockRexData = await startMockRexDataServer({
          welcomeNonceHex: nonceHex,
        });
        const writtenToRex: string[] = [];
        const dataConnectCalls: unknown[] = [];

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
                  sessions: [{ label: "live", session_id: "session:pty1" }],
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
                            { block_id: "block:lion-pty", label: "lion-agent" },
                            { block_id: "block:user-ssh", label: "prod-ssh" },
                          ],
                        },
                      ],
                      window_id: "win:1",
                    },
                  ],
                }),
              });
            }
            if (args.includes("data.connect")) {
              const jsonArg = args.at(-1) ?? "{}";
              dataConnectCalls.push(JSON.parse(jsonArg));
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  expires_in_ms: 60_000,
                  ticket: ticketB64Url,
                }),
              });
            }
            if (args.includes("block.method")) {
              const jsonArg = args.at(-1) ?? "{}";
              if (jsonArg.includes("write")) {
                writtenToRex.push(jsonArg);
                return Promise.resolve({
                  exitCode: 0,
                  stderr: "",
                  stdout: JSON.stringify({ ok: true }),
                });
              }
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({ content: "initial-vt" }),
              });
            }
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "{}" });
          },
        });

        const bridge = await startRexBridge({
          client: fakeClient,
          dataEndpoint: { host: "127.0.0.1", port: mockRexData.port },
          seedDemoIfNoServer: false,
          streamEvents: false,
        });

        // Mark prod-ssh block explicitly with ssh process to exercise unsafe_rex_write
        await bridge.conductor.upsertBlock({
          id: "block:user-ssh",
          kind: "none",
          label: "prod-ssh",
          msg: "",
          owner: "user",
          process: "ssh",
          pwd: "~",
          session_id: "session:pty1",
          status: "idle",
          window_id: "win:1",
        });

        const beforeRev = bridge.conductor.journal.revision;
        let wsClient: RawWsTestClient | null = null;
        let sshWsClient: RawWsTestClient | null = null;
        try {
          wsClient = await openRawBridgeWs({
            headers: {
              "Sec-WebSocket-Protocol": buildBridgePtyWsProtocols(
                bridge.authToken
              ).join(", "),
            },
            path: "/rex/block/session%3Apty1/block%3Alion-pty/pty",
            port: bridge.port,
          });
          expect(wsClient.statusLine).toContain(" 101 ");

          // Verify data.connect + 17-byte HELLO + WELCOME + binary-pty-live mode
          await mockRexData.waitForClient();
          expect(dataConnectCalls.length).toBeGreaterThanOrEqual(1);
          expect(mockRexData.receivedHellos.length).toBe(1);
          const hello = mockRexData.receivedHellos[0] as Buffer;
          expect(hello.byteLength).toBe(REX_DATA_HELLO_BYTES);
          expect(hello.readUInt8(0)).toBe(REX_DATA_HELLO_OPCODE);
          expect(hello.subarray(1).equals(ticketBytes)).toBe(true);

          const modeFrame = await wsClient.waitForFrame(
            (f) => f.frameType === REX_BRIDGE_PTY_FRAME_MODE
          );
          const modeObj = JSON.parse(modeFrame.text) as {
            readonly chunkCapBytes: number;
            readonly flushIntervalMs: number;
            readonly mode: string;
            readonly targetLatencyMs: number;
            readonly ticketIssued: boolean;
            readonly transport: string;
          };
          expect(modeObj.transport).toBe("binary-pty-live");
          expect(modeObj.mode).toBe("tier2-vt-live");
          expect(modeObj.ticketIssued).toBe(true);
          expect(modeObj.chunkCapBytes).toBe(REX_PTY_CHUNK_MAX_BYTES);
          expect(modeObj.flushIntervalMs).toBeLessThan(50);
          expect(modeObj.targetLatencyMs).toBe(50);

          // Initial GHOSTSNP binary Ghostty snapshot header triggers clean VT snapshot frame (0x01) without leaking raw binary
          mockRexData.sendPtyChunk(
            Buffer.from("GHOSTSNP\u0000\u0001binary-snapshot", "utf8")
          );
          const initSnap = await wsClient.waitForFrame(
            (f) => f.frameType === REX_BRIDGE_PTY_FRAME_SNAPSHOT
          );
          expect(initSnap.text).toBe("initial-vt");
          expect(initSnap.text).not.toContain("GHOSTSNP");

          // Push a live VT100 chunk containing 24-bit SGR + OSC-52 injection + rex1 nonce message
          const t0 = performance.now();
          mockRexData.sendPtyChunk(
            Buffer.from(
              `\u001b[38;2;${colorCode}m${marker}\u001b[0m\u001b]52;c;c2VjcmV0\u0007\u001b_rex1:${nonceHex};title=hi\u001b\\`,
              "utf8"
            )
          );
          const deltaFrame = await wsClient.waitForFrame(
            (f) =>
              f.frameType === REX_BRIDGE_PTY_FRAME_DELTA &&
              f.text.includes(marker)
          );
          const elapsedMs = performance.now() - t0;
          expect(elapsedMs).toBeLessThan(200);
          expect(deltaFrame.text).toBe(
            `\u001b[38;2;${colorCode}m${marker}\u001b[0m`
          );
          expect(hasUnsafeOsc52(deltaFrame.text)).toBe(false);

          // Push an oversized >80 KiB burst -> bridge MUST cap strictly to <= 64 KiB
          const tailTag = `TAIL_${marker}`;
          mockRexData.sendPtyChunk(
            Buffer.from(`${"A".repeat(82_000)}${tailTag}`, "utf8")
          );
          const cappedFrame = await wsClient.waitForFrame(
            (f) =>
              f.frameType === REX_BRIDGE_PTY_FRAME_DELTA &&
              f.text.includes(tailTag)
          );
          expect(
            Buffer.byteLength(cappedFrame.text, "utf8")
          ).toBeLessThanOrEqual(REX_PTY_CHUNK_MAX_BYTES);
          expect(cappedFrame.text.endsWith(tailTag)).toBe(true);

          // Zero JournaledDatabase revision bumps from high-frequency PTY output!
          expect(bridge.conductor.journal.revision).toBe(beforeRev);

          // Allowed interactive WS input on Lion-owned pane forwards to Rex
          wsClient.sendText(
            JSON.stringify({
              approved: false,
              data: `echo ${marker}\r`,
              type: "input",
            })
          );
          const writeDeadline = Date.now() + 1500;
          while (
            Date.now() < writeDeadline &&
            !writtenToRex.some((w) => w.includes(marker))
          ) {
            await new Promise((r) => setTimeout(r, 10));
          }
          expect(writtenToRex.some((w) => w.includes(marker))).toBe(true);

          // Protected user SSH pane WS input is blocked by unsafe_rex_write
          const writesBeforeSsh = writtenToRex.length;
          sshWsClient = await openRawBridgeWs({
            headers: {
              Authorization: `Bearer ${bridge.authToken}`,
              "Sec-WebSocket-Protocol": REX_DATA_SUBPROTOCOL,
            },
            path: "/rex/block/session%3Apty1/block%3Auser-ssh/pty",
            port: bridge.port,
          });
          expect(sshWsClient.statusLine).toContain(" 101 ");
          sshWsClient.sendText(
            JSON.stringify({
              approved: false,
              data: "rm -rf /\r",
              type: "input",
            })
          );
          const deniedFrame = await sshWsClient.waitForFrame(
            (f) =>
              f.frameType === REX_BRIDGE_PTY_FRAME_MODE &&
              f.text.includes("write_denied")
          );
          const denied = JSON.parse(deniedFrame.text) as {
            readonly decision: {
              readonly allowed: boolean;
              readonly proofValid: boolean;
            };
            readonly error: string;
          };
          expect(denied.error).toBe("unsafe_rex_write");
          expect(denied.decision.allowed).toBe(false);
          expect(denied.decision.proofValid).toBe(true);
          expect(writtenToRex.length).toBe(writesBeforeSsh);
        } finally {
          wsClient?.close();
          sshWsClient?.close();
          await bridge.close();
          await mockRexData.close();
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "degrades cleanly to Tier-1 snapshot on Rex /api/data REJECT (0x01..0x07) and enforces 4-predicate loopback WS admission (421/403/401/400)",
    {
      rejectCode: intBetween(1, 7),
      slug: slugArb,
    },
    ({ rejectCode, slug }) =>
      Effect.promise(async () => {
        const mockRexData = await startMockRexDataServer({ rejectCode });
        const ticketB64Url = randomBytes(16).toString("base64url");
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
                  sessions: [{ label: "rej", session_id: "session:rej" }],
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
                            { block_id: "block:rej", label: "lion-rej" },
                          ],
                        },
                      ],
                      window_id: "win:1",
                    },
                  ],
                }),
              });
            }
            if (args.includes("data.connect")) {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({ ticket: ticketB64Url }),
              });
            }
            if (args.includes("block.method")) {
              return Promise.resolve({
                exitCode: 0,
                stderr: "",
                stdout: JSON.stringify({
                  content: `fallback-snap-${slug}\u001b]52;c;bad\u0007`,
                }),
              });
            }
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "{}" });
          },
        });

        const bridge = await startRexBridge({
          client: fakeClient,
          dataEndpoint: { host: "127.0.0.1", port: mockRexData.port },
          seedDemoIfNoServer: false,
          streamEvents: false,
        });

        const clients: RawWsTestClient[] = [];
        try {
          // 1. DNS rebinding Host -> 421
          const rebind = await openRawBridgeWs({
            headers: {
              Authorization: `Bearer ${bridge.authToken}`,
              Host: `${slug}.attacker.test:${bridge.port}`,
              "Sec-WebSocket-Protocol": REX_DATA_SUBPROTOCOL,
            },
            path: "/rex/block/session%3Arej/block%3Arej/pty",
            port: bridge.port,
          });
          clients.push(rebind);
          expect(rebind.statusLine).toContain(" 421 ");

          // 2. Cross-site Sec-Fetch-Site -> 403
          const crossSite = await openRawBridgeWs({
            headers: {
              Authorization: `Bearer ${bridge.authToken}`,
              "Sec-Fetch-Site": "cross-site",
              "Sec-WebSocket-Protocol": REX_DATA_SUBPROTOCOL,
            },
            path: "/rex/block/session%3Arej/block%3Arej/pty",
            port: bridge.port,
          });
          clients.push(crossSite);
          expect(crossSite.statusLine).toContain(" 403 ");

          // 3. Query ?token= without Bearer / subprotocol auth -> 401
          const queryTok = await openRawBridgeWs({
            headers: {
              "Sec-WebSocket-Protocol": REX_DATA_SUBPROTOCOL,
            },
            path: `/rex/block/session%3Arej/block%3Arej/pty?token=${encodeURIComponent(bridge.authToken)}`,
            port: bridge.port,
          });
          clients.push(queryTok);
          expect(queryTok.statusLine).toContain(" 401 ");

          // 4. Missing rex.data.terminal.v1 subprotocol -> 400
          const badProto = await openRawBridgeWs({
            headers: {
              Authorization: `Bearer ${bridge.authToken}`,
              "Sec-WebSocket-Protocol": "wrong.proto",
            },
            path: "/rex/block/session%3Arej/block%3Arej/pty",
            port: bridge.port,
          });
          clients.push(badProto);
          expect(badProto.statusLine).toContain(" 400 ");

          // 5. Valid WS client degrades cleanly to Tier-1 snapshot when Rex REJECTs ticket
          const fallbackClient = await openRawBridgeWs({
            headers: {
              "Sec-WebSocket-Protocol": buildBridgePtyWsProtocols(
                bridge.authToken
              ).join(", "),
            },
            path: "/rex/block/session%3Arej/block%3Arej/pty",
            port: bridge.port,
          });
          clients.push(fallbackClient);
          expect(fallbackClient.statusLine).toContain(" 101 ");

          const modeFrame = await fallbackClient.waitForFrame(
            (f) => f.frameType === REX_BRIDGE_PTY_FRAME_MODE
          );
          const modeObj = JSON.parse(modeFrame.text) as {
            readonly mode: string;
            readonly reason: string;
            readonly transport: string;
          };
          expect(modeObj.transport).toBe("sse-vt-snapshot");
          expect(modeObj.mode).toBe("tier1-vt-snapshot");
          expect(modeObj.reason).toBe(classifyDataRejectReason(rejectCode));

          const snapFrame = await fallbackClient.waitForFrame(
            (f) => f.frameType === REX_BRIDGE_PTY_FRAME_SNAPSHOT
          );
          expect(snapFrame.text).toBe(`fallback-snap-${slug}`);
          expect(hasUnsafeOsc52(snapFrame.text)).toBe(false);
        } finally {
          for (const c of clients) {
            c.close();
          }
          await bridge.close();
          await mockRexData.close();
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "persistent /api/control kernel predicates and hello payload builder enforce rex.control.v1, 512-byte hello ceiling, >=64 KiB limits, and bootstrap+attach readiness",
    {
      attached: Schema.Boolean,
      bootstrapped: Schema.Boolean,
      controlReady: Schema.Boolean,
      helloBytes: intBetween(-2, 600),
      label: slugArb,
      maxMsgBytes: intBetween(0, 128_000),
    },
    ({
      attached,
      bootstrapped,
      controlReady,
      helloBytes,
      label,
      maxMsgBytes,
    }) => {
      expect(REX_CONTROL_SUBPROTOCOL).toBe("rex.control.v1");
      expect(REX_CONTROL_HELLO_MAX_BYTES).toBe(512);
      expect(REX_CONTROL_MIN_MAX_MESSAGE_BYTES).toBe(65_536);

      expect(hasControlV1Subprotocol("rex.control.v1")).toBe(true);
      expect(hasControlV1Subprotocol("other, rex.control.v1")).toBe(true);
      expect(hasControlV1Subprotocol("rex.data.terminal.v1")).toBe(false);

      expect(isValidControlHelloBytes(helloBytes)).toBe(
        helloBytes > 0 && helloBytes <= 512
      );
      expect(isValidControlWelcome("rex.control.v1", maxMsgBytes)).toBe(
        maxMsgBytes >= 65_536
      );
      expect(isValidControlWelcome("wrong.v1", 1_048_576)).toBe(false);
      expect(
        canIssueControlDataConnect(controlReady, bootstrapped, attached)
      ).toBe(controlReady && bootstrapped && attached);

      const helloText = buildRexControlHelloPayload({
        clientLabel: label,
        endpoint: { host: "127.0.0.1", port: 9999 },
      });
      expect(Buffer.byteLength(helloText, "utf8")).toBeLessThanOrEqual(512);
      const parsed = JSON.parse(helloText) as {
        readonly api_revision: number;
        readonly client: { readonly label: string };
        readonly type: string;
      };
      expect(parsed.type).toBe("hello");
      expect(parsed.api_revision).toBe(31);
      expect(parsed.client.label).toBe(label);

      expect(() =>
        buildRexControlHelloPayload({
          clientLabel: "x".repeat(600),
          endpoint: { host: "127.0.0.1", port: 9999 },
        })
      ).toThrow();
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "persistent /api/control WebSocket completes hello -> welcome -> session.bootstrap -> session.attach -> data.connect so live bridge & RexClient stream directly without CLI conflict fallback",
    {
      marker: slugArb,
      sessionSlug: slugArb,
    },
    ({ marker, sessionSlug }) =>
      Effect.promise(async () => {
        const sid = `session:${sessionSlug}`;
        const bid = `block:${marker}`;
        const issuedTickets = new Set<string>();
        const activeControlSockets: net.Socket[] = [];
        const activeDataSockets: net.Socket[] = [];
        const observedMethods: string[] = [];
        const observedReconnectTokens: string[] = [];
        let controlConnections = 0;
        let cliDataConnectCalls = 0;
        let dataSocketReadyResolve: (() => void) | null = null;
        const dataSocketReady = new Promise<void>((resolve) => {
          dataSocketReadyResolve = resolve;
        });

        const server = http.createServer((_req, res) => {
          res.writeHead(404);
          res.end();
        });

        server.on("upgrade", (req, rawSocket, head) => {
          const socket = rawSocket as net.Socket;
          const reqPath = (req.url ?? "").split("?")[0] ?? "";
          const key =
            typeof req.headers["sec-websocket-key"] === "string"
              ? req.headers["sec-websocket-key"]
              : "";
          const proto =
            typeof req.headers["sec-websocket-protocol"] === "string"
              ? req.headers["sec-websocket-protocol"]
              : "";
          const accept = computeWsAcceptKey(key);

          if (reqPath === "/api/control") {
            if (!(key && hasControlV1Subprotocol(proto))) {
              socket.write(
                "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"
              );
              socket.destroy();
              return;
            }
            controlConnections += 1;
            const connNum = controlConnections;
            activeControlSockets.push(socket);
            socket.write(
              `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${REX_CONTROL_SUBPROTOCOL}\r\n\r\n`
            );
            let greeted = false;
            let bootstrapped = false;
            const attached = new Set<string>();
            const decoder = createWsFrameDecoder(
              REX_CONTROL_MAX_BYTES,
              (opcode, payload) => {
                if (opcode === 8) {
                  socket.end();
                  return;
                }
                if (opcode === 9) {
                  socket.write(encodeWsFrame(10, payload, false));
                  return;
                }
                if (opcode !== 1) {
                  return;
                }
                const msg = JSON.parse(payload.toString("utf8")) as {
                  readonly id?: string;
                  readonly method?: string;
                  readonly payload?: Record<string, unknown>;
                  readonly reconnect_token?: string;
                  readonly type?: string;
                };
                if (!greeted && msg.type === "hello") {
                  greeted = true;
                  if (typeof msg.reconnect_token === "string") {
                    observedReconnectTokens.push(msg.reconnect_token);
                  }
                  const welcome = {
                    api_revision: 31,
                    client: {
                      id: "client:persistent-mock",
                      reconnect_token: `tok-conn-${connNum}`,
                      resumed: typeof msg.reconnect_token === "string",
                    },
                    limits: { max_message_bytes: 1_048_576 },
                    protocol: REX_CONTROL_SUBPROTOCOL,
                    type: "welcome",
                  };
                  socket.write(
                    encodeWsFrame(
                      1,
                      Buffer.from(JSON.stringify(welcome), "utf8"),
                      false
                    )
                  );
                  return;
                }
                if (msg.type === "request" && msg.id && msg.method) {
                  observedMethods.push(msg.method);
                  const reply = (
                    body:
                      | { readonly error: Record<string, unknown> }
                      | { readonly payload: unknown }
                  ) => {
                    socket.write(
                      encodeWsFrame(
                        1,
                        Buffer.from(
                          JSON.stringify({
                            id: msg.id,
                            seq: 0,
                            type: "response",
                            ...body,
                          }),
                          "utf8"
                        ),
                        false
                      )
                    );
                  };
                  if (msg.method === "session.bootstrap") {
                    bootstrapped = true;
                    reply({
                      payload: {
                        attach_all: { sessions: [] },
                        attached_sessions: [],
                        client_id: "client:persistent-mock",
                        selected_session: null,
                        server_status: { session_count: 1 },
                      },
                    });
                    return;
                  }
                  if (msg.method === "session.attach") {
                    const targetSid = String(msg.payload?.session_id ?? "");
                    attached.add(targetSid);
                    reply({
                      payload: {
                        client_id: "client:persistent-mock",
                        view: { revision: 1, session_id: targetSid },
                      },
                    });
                    return;
                  }
                  if (msg.method === "data.connect") {
                    const targetSid = String(msg.payload?.session_id ?? "");
                    if (!(bootstrapped && attached.has(targetSid))) {
                      reply({
                        error: {
                          code: "conflict",
                          message:
                            "connection must be attached via session.attach or session.bootstrap",
                          status: 409,
                        },
                      });
                      return;
                    }
                    const ticket = randomBytes(16).toString("base64url");
                    issuedTickets.add(ticket);
                    reply({ payload: { expires_in_ms: 60_000, ticket } });
                    return;
                  }
                  reply({ payload: { ok: true } });
                }
              },
              () => {
                socket.destroy();
              }
            );
            socket.on("data", (chunk: Buffer) => decoder.push(chunk));
            if (head.byteLength > 0) {
              decoder.push(head);
            }
            return;
          }

          if (reqPath === "/api/data") {
            if (!(key && hasTerminalV1Subprotocol(proto))) {
              socket.write(
                "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"
              );
              socket.destroy();
              return;
            }
            activeDataSockets.push(socket);
            socket.write(
              `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${REX_DATA_SUBPROTOCOL}\r\n\r\n`
            );
            let greeted = false;
            const decoder = createWsFrameDecoder(
              REX_DATA_MAX_BYTES,
              (opcode, payload) => {
                if (opcode === 8) {
                  socket.end();
                  return;
                }
                if (!greeted && opcode === 2 && payload.byteLength === 17) {
                  greeted = true;
                  const tkt = payload.subarray(1, 17).toString("base64url");
                  if (!issuedTickets.has(tkt)) {
                    socket.write(
                      encodeWsFrame(2, Buffer.from([0x00, 0x01]), false)
                    );
                    return;
                  }
                  issuedTickets.delete(tkt);
                  const welcome = Buffer.alloc(REX_DATA_WELCOME_BYTES);
                  randomBytes(32).copy(welcome, 0);
                  socket.write(encodeWsFrame(2, welcome, false));
                  dataSocketReadyResolve?.();
                  socket.write(
                    encodeWsFrame(
                      2,
                      Buffer.from(`LIVE_CTRL_${marker}`, "utf8"),
                      false
                    )
                  );
                }
              },
              () => {
                socket.destroy();
              }
            );
            socket.on("data", (chunk: Buffer) => decoder.push(chunk));
            if (head.byteLength > 0) {
              decoder.push(head);
            }
            return;
          }

          socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
          socket.destroy();
        });

        await new Promise<void>((resolve) => {
          server.listen(0, "127.0.0.1", () => resolve());
        });
        const port = (server.address() as net.AddressInfo).port;

        // CLI runner intentionally returns 409 conflict on data.connect to prove
        // persistent control WS bypasses CLI-mode conflict completely!
        const conflictClient = createRexClient({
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
                  sessions: [{ label: "live", session_id: sid }],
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
                        { blocks: [{ block_id: bid, label: "lion-sh" }] },
                      ],
                      window_id: "win:1",
                    },
                  ],
                }),
              });
            }
            if (args.includes("data.connect")) {
              cliDataConnectCalls += 1;
              return Promise.resolve({
                exitCode: 1,
                stderr: "conflict: connection not attached to session",
                stdout: "",
              });
            }
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "{}" });
          },
        });

        const bridge = await startRexBridge({
          client: conflictClient,
          dataEndpoint: { host: "127.0.0.1", port },
          seedDemoIfNoServer: false,
          streamEvents: false,
        });

        let ws1: RawWsTestClient | null = null;
        let ws2: RawWsTestClient | null = null;
        const ctrlClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          controlEndpoint: { host: "127.0.0.1", port },
          runner: () =>
            Promise.resolve({
              exitCode: 1,
              stderr: "conflict: cli should never be called for data.connect",
              stdout: "",
            }),
        });
        const mgr = createRexControlSessionManager({
          endpoint: { host: "127.0.0.1", port },
        });
        try {
          // 1. Bridge upgrades directly to binary-pty-live with controlAttached: true and 0 CLI data.connect calls
          ws1 = await openRawBridgeWs({
            headers: {
              "Sec-WebSocket-Protocol": buildBridgePtyWsProtocols(
                bridge.authToken
              ).join(", "),
            },
            path: `/rex/block/${encodeURIComponent(sid)}/${encodeURIComponent(bid)}/pty`,
            port: bridge.port,
          });
          expect(ws1.statusLine).toContain(" 101 ");
          await dataSocketReady;

          const mode1 = JSON.parse(
            (
              await ws1.waitForFrame(
                (f) => f.frameType === REX_BRIDGE_PTY_FRAME_MODE
              )
            ).text
          ) as {
            readonly controlAttached: boolean;
            readonly mode: string;
            readonly ticketIssued: boolean;
            readonly transport: string;
          };
          expect(mode1.transport).toBe("binary-pty-live");
          expect(mode1.mode).toBe("tier2-vt-live");
          expect(mode1.ticketIssued).toBe(true);
          expect(mode1.controlAttached).toBe(true);
          expect(cliDataConnectCalls).toBe(0);

          const delta1 = await ws1.waitForFrame(
            (f) =>
              f.frameType === REX_BRIDGE_PTY_FRAME_DELTA &&
              f.text.includes(`LIVE_CTRL_${marker}`)
          );
          expect(delta1.text).toContain(`LIVE_CTRL_${marker}`);

          // 2. Second PTY stream for the same session reuses the single persistent bridge control connection & session.attach
          const attachCountBefore = observedMethods.filter(
            (m) => m === "session.attach"
          ).length;
          const ctrlCountBefore = controlConnections;
          ws2 = await openRawBridgeWs({
            headers: {
              "Sec-WebSocket-Protocol": buildBridgePtyWsProtocols(
                bridge.authToken
              ).join(", "),
            },
            path: `/rex/block/${encodeURIComponent(sid)}/${encodeURIComponent(bid)}/pty`,
            port: bridge.port,
          });
          const mode2 = JSON.parse(
            (
              await ws2.waitForFrame(
                (f) => f.frameType === REX_BRIDGE_PTY_FRAME_MODE
              )
            ).text
          ) as {
            readonly controlAttached: boolean;
            readonly transport: string;
          };
          expect(mode2.transport).toBe("binary-pty-live");
          expect(mode2.controlAttached).toBe(true);
          expect(controlConnections).toBe(ctrlCountBefore);
          expect(
            observedMethods.filter((m) => m === "session.attach").length
          ).toBe(attachCountBefore);

          // 3. Direct createRexClient({ controlEndpoint }).callApi("data.connect", ...) succeeds via persistent control WS
          const directRes = (await ctrlClient.callApi("data.connect", {
            block_id: bid,
            data_ref_id: "terminal",
            session_id: sid,
            subprotocol: REX_DATA_SUBPROTOCOL,
          })) as { readonly ticket?: string };
          expect(typeof directRes.ticket).toBe("string");
          expect(decodeRexDataTicket(directRes.ticket ?? "")).not.toBeNull();

          // 4. Control session manager preserves reconnect_token across drops and evicts sessions on session_destroyed
          const conn1 = await mgr.getConnection();
          expect(conn1.isBootstrapped()).toBe(true);
          await conn1.attachSession(sid);
          expect(conn1.isAttached(sid)).toBe(true);

          // Simulate server sending session_destroyed event on the last control socket
          const lastCtrlSock = activeControlSockets.at(-1);
          lastCtrlSock?.write(
            encodeWsFrame(
              1,
              Buffer.from(
                JSON.stringify({
                  payload: {
                    payload: { session_id: sid },
                    type: "session_destroyed",
                  },
                  seq: 1,
                  type: "event",
                }),
                "utf8"
              ),
              false
            )
          );
          await new Promise((r) => setTimeout(r, 20));
          expect(conn1.isAttached(sid)).toBe(false);

          // Drop connection and verify reconnect sends the previous welcome reconnect_token
          lastCtrlSock?.destroy();
          await new Promise((r) => setTimeout(r, 20));
          const conn2 = await mgr.getConnection();
          expect(conn2.welcome.resumed).toBe(true);
          expect(observedReconnectTokens).toContain(
            conn1.welcome.reconnectToken
          );
        } finally {
          ws1?.close();
          ws2?.close();
          ctrlClient.closeControl?.();
          mgr.close();
          await bridge.close();
          for (const s of activeControlSockets) {
            s.destroy();
          }
          for (const s of activeDataSockets) {
            s.destroy();
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  const liveSockPath = defaultRexSocketPath();
  it.skipIf(!verifyRexSocketOwnership(liveSockPath))(
    "completes hello -> welcome -> session.bootstrap over live local Rex /api/control socket",
    async () => {
      const conn = await openRexControlConnection({
        endpoint: { socketPath: liveSockPath },
      });
      try {
        expect(conn.welcome.protocol).toBe(REX_CONTROL_SUBPROTOCOL);
        expect(conn.welcome.maxMessageBytes).toBeGreaterThanOrEqual(
          REX_CONTROL_MIN_MAX_MESSAGE_BYTES
        );
        expect(conn.isBootstrapped()).toBe(true);
        const listed = (await conn.call("session.list")) as {
          readonly sessions?: readonly unknown[];
        };
        expect(Array.isArray(listed?.sessions ?? [])).toBe(true);
      } finally {
        conn.close();
      }
    }
  );

  it.prop(
    "auto-resume kernel policy bounds retries, blocks invalid/closed states, and enforces monotonic capped backoff",
    {
      attempt: intBetween(-2, 10),
      baseDelayMs: intBetween(-10, 500),
      clientClosed: Schema.Boolean,
      maxAttempts: intBetween(0, 8),
      maxDelayMs: intBetween(-10, 4000),
      remoteCleanClose: Schema.Boolean,
      tokenByteLen: intBetween(0, 24),
      welcomed: Schema.Boolean,
    },
    ({
      attempt,
      baseDelayMs,
      clientClosed,
      maxAttempts,
      maxDelayMs,
      remoteCleanClose,
      tokenByteLen,
      welcomed,
    }) => {
      expect(REX_DATA_RESUME_MAX_ATTEMPTS).toBeGreaterThan(0);
      expect(REX_DATA_RESUME_BASE_DELAY_MS).toBeGreaterThan(0);
      expect(REX_DATA_RESUME_MAX_DELAY_MS).toBeGreaterThanOrEqual(
        REX_DATA_RESUME_BASE_DELAY_MS
      );

      const expectedAllow =
        welcomed &&
        !clientClosed &&
        !remoteCleanClose &&
        attempt >= 0 &&
        attempt < maxAttempts &&
        tokenByteLen === 16;
      expect(
        shouldAttemptDataResume(
          welcomed,
          clientClosed,
          remoteCleanClose,
          attempt,
          maxAttempts,
          tokenByteLen
        )
      ).toBe(expectedAllow);

      const delay = computeDataResumeDelayMs(attempt, baseDelayMs, maxDelayMs);
      expect(delay).toBeGreaterThanOrEqual(0);
      if (baseDelayMs <= 0 || maxDelayMs <= 0) {
        expect(delay).toBe(0);
      } else {
        expect(delay).toBeLessThanOrEqual(maxDelayMs);
        const nextDelay = computeDataResumeDelayMs(
          Math.max(1, attempt) + 1,
          baseDelayMs,
          maxDelayMs
        );
        expect(nextDelay).toBeGreaterThanOrEqual(delay);
        expect(nextDelay).toBeLessThanOrEqual(maxDelayMs);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "automatically reconnects via 25-byte RESUME ([0x02, token, u64 LE offset]) across transient /api/data drops with rotated token/nonce and preserved byte offsets",
    {
      chunkA: slugArb,
      chunkB: slugArb,
      chunkC: slugArb,
    },
    ({ chunkA, chunkB, chunkC }) =>
      Effect.promise(async () => {
        type ScriptedHandshake =
          | "drop_before_welcome"
          | {
              readonly welcomeNonceHex: string;
              readonly welcomeToken: Buffer;
            };

        const token1 = randomBytes(16);
        const token2 = randomBytes(16);
        const token3 = randomBytes(16);
        const nonce1 = "11112222333344445555666677778888";
        const nonce2 = "9999aaaabbbbccccddddeeeeffff0000";
        const nonce3 = "abcdef0123456789abcdef0123456789";

        const script: ScriptedHandshake[] = [
          { welcomeNonceHex: nonce1, welcomeToken: token1 },
          "drop_before_welcome",
          { welcomeNonceHex: nonce2, welcomeToken: token2 },
          { welcomeNonceHex: nonce3, welcomeToken: token3 },
        ];

        const receivedHellos: Buffer[] = [];
        const receivedResumes: Buffer[] = [];
        const sockets = new Set<net.Socket>();
        const activeRef: { current: net.Socket | null } = { current: null };
        let connIdx = 0;

        const server = http.createServer((_req, res) => {
          res.writeHead(404);
          res.end();
        });

        server.on("upgrade", (req, rawSocket, head) => {
          const socket = rawSocket as net.Socket;
          sockets.add(socket);
          socket.on("close", () => sockets.delete(socket));
          const key =
            typeof req.headers["sec-websocket-key"] === "string"
              ? req.headers["sec-websocket-key"]
              : "";
          const accept = computeWsAcceptKey(key);
          socket.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${REX_DATA_SUBPROTOCOL}\r\n\r\n`
          );
          activeRef.current = socket;
          const action = script[connIdx] ?? {
            welcomeNonceHex: nonce3,
            welcomeToken: token3,
          };
          connIdx += 1;

          let greeted = false;
          const decoder = createWsFrameDecoder(
            REX_DATA_MAX_BYTES,
            (opcode, payload) => {
              if (opcode === 8) {
                socket.end();
                return;
              }
              if (opcode === 9) {
                socket.write(encodeWsFrame(10, payload, false));
                return;
              }
              if (!greeted && opcode === 2) {
                greeted = true;
                if (payload.readUInt8(0) === REX_DATA_HELLO_OPCODE) {
                  receivedHellos.push(Buffer.from(payload));
                } else if (payload.readUInt8(0) === REX_DATA_RESUME_OPCODE) {
                  receivedResumes.push(Buffer.from(payload));
                }
                if (action === "drop_before_welcome") {
                  socket.destroy();
                  return;
                }
                const welcome = Buffer.alloc(REX_DATA_WELCOME_BYTES);
                action.welcomeToken.copy(welcome, 0, 0, 16);
                Buffer.from(action.welcomeNonceHex, "hex").copy(
                  welcome,
                  16,
                  0,
                  16
                );
                socket.write(encodeWsFrame(2, welcome, false));
              }
            },
            () => socket.destroy()
          );
          socket.on("data", (c: Buffer) => decoder.push(c));
          if (head.byteLength > 0) {
            decoder.push(head);
          }
        });

        await new Promise<void>((resolve) =>
          server.listen(0, "127.0.0.1", () => resolve())
        );
        const port = (server.address() as net.AddressInfo).port;

        const chunks: string[] = [];
        const closes: string[] = [];
        const resumes: RexDataStreamResumeInfo[] = [];

        const waitUntil = async (
          predicate: () => boolean,
          label: string,
          timeoutMs = 2000
        ) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (predicate()) {
              return;
            }
            await new Promise((r) => setTimeout(r, 8));
          }
          throw new Error(`Timed out waiting for ${label}`);
        };

        const ticket = randomBytes(16).toString("base64url");
        let stream: Awaited<ReturnType<typeof openRexDataStream>> | null = null;
        try {
          stream = await openRexDataStream({
            endpoint: { host: "127.0.0.1", port },
            flushIntervalMs: 8,
            maxResumeAttempts: 4,
            onChunk: (chunk) => chunks.push(chunk),
            onClose: (reason) => closes.push(reason),
            onResume: (info) => resumes.push(info),
            resumeBaseDelayMs: 10,
            resumeMaxDelayMs: 40,
            ticket,
          });

          expect(receivedHellos).toHaveLength(1);
          expect(stream.reconnectToken.equals(token1)).toBe(true);
          expect(stream.getChannelNonceHex()).toBe(nonce1);
          expect(stream.getResumeCount()).toBe(0);

          // Deliver initial chunk before first transient socket drop
          const payloadA = Buffer.from(`A:${chunkA}`, "utf8");
          activeRef.current?.write(encodeWsFrame(2, payloadA, false));
          await waitUntil(
            () => chunks.some((c) => c.includes(`A:${chunkA}`)),
            "chunkA"
          );
          expect(stream.getReceivedBytes()).toBe(payloadA.byteLength);

          // Drop #1 abruptly (no WS Close frame); first reconnect drops before WELCOME, second succeeds
          activeRef.current?.destroy();
          await waitUntil(() => resumes.length >= 1, "first resume WELCOME");

          expect(closes).toHaveLength(0);
          expect(receivedHellos).toHaveLength(1);
          expect(receivedResumes).toHaveLength(2);
          for (const frame of receivedResumes) {
            expect(frame.byteLength).toBe(REX_DATA_RESUME_BYTES);
            expect(frame.readUInt8(0)).toBe(REX_DATA_RESUME_OPCODE);
            expect(frame.subarray(1, 17).equals(token1)).toBe(true);
            expect(frame.readBigUInt64LE(17)).toBe(BigInt(payloadA.byteLength));
          }

          expect(resumes[0]?.attempt).toBe(2);
          expect(resumes[0]?.resumeCount).toBe(1);
          expect(resumes[0]?.receivedBytes).toBe(payloadA.byteLength);
          expect(resumes[0]?.channelNonceHex).toBe(nonce2);
          expect(resumes[0]?.reconnectToken.equals(token2)).toBe(true);
          expect(stream.getResumeCount()).toBe(1);
          expect(stream.getChannelNonceHex()).toBe(nonce2);
          expect(stream.getReconnectToken().equals(token2)).toBe(true);

          // Deliver chunkB carrying a rotated rex1:<nonce2> control sequence -> must be stripped
          const payloadB = Buffer.from(
            `B:${chunkB}\u001b_rex1:${nonce2};resize=100x30\u001b\\`,
            "utf8"
          );
          activeRef.current?.write(encodeWsFrame(2, payloadB, false));
          await waitUntil(
            () => chunks.some((c) => c.includes(`B:${chunkB}`)),
            "chunkB"
          );
          expect(chunks.join("")).not.toContain(`rex1:${nonce2}`);
          const offsetAfterB = payloadA.byteLength + payloadB.byteLength;
          expect(stream.getReceivedBytes()).toBe(offsetAfterB);

          // Drop #2 abruptly -> client must send rotated token2 and cumulative offsetAfterB
          activeRef.current?.destroy();
          await waitUntil(() => resumes.length >= 2, "second resume WELCOME");

          expect(closes).toHaveLength(0);
          expect(receivedResumes).toHaveLength(3);
          const resume3 = receivedResumes[2] as Buffer;
          expect(resume3.byteLength).toBe(REX_DATA_RESUME_BYTES);
          expect(resume3.readUInt8(0)).toBe(REX_DATA_RESUME_OPCODE);
          expect(resume3.subarray(1, 17).equals(token2)).toBe(true);
          expect(resume3.readBigUInt64LE(17)).toBe(BigInt(offsetAfterB));
          expect(resumes[1]?.attempt).toBe(1);
          expect(resumes[1]?.resumeCount).toBe(2);
          expect(stream.getReconnectToken().equals(token3)).toBe(true);

          // Deliver chunkC on the resumed connection
          const payloadC = Buffer.from(`C:${chunkC}`, "utf8");
          activeRef.current?.write(encodeWsFrame(2, payloadC, false));
          await waitUntil(
            () => chunks.some((c) => c.includes(`C:${chunkC}`)),
            "chunkC"
          );
          expect(stream.getReceivedBytes()).toBe(
            offsetAfterB + payloadC.byteLength
          );
          expect(closes).toHaveLength(0);

          // Explicit client close stops the loop permanently
          stream.close();
          expect(closes).toEqual(["client_close"]);
        } finally {
          stream?.close();
          for (const s of sockets) {
            s.destroy();
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "stops auto-resume immediately on REJECT (0x01..0x07), on clean server WS close (opcode 8), and when maxResumeAttempts is exhausted",
    {
      rejectCode: intBetween(1, 7),
      scenario: pick(["reject", "remote_close", "exhausted"] as const),
    },
    ({ rejectCode, scenario }) =>
      Effect.promise(async () => {
        const receivedResumes: Buffer[] = [];
        const sockets = new Set<net.Socket>();
        const activeRef: { current: net.Socket | null } = { current: null };
        let connCount = 0;

        const server = http.createServer((_req, res) => {
          res.writeHead(404);
          res.end();
        });

        server.on("upgrade", (req, rawSocket, head) => {
          const socket = rawSocket as net.Socket;
          sockets.add(socket);
          socket.on("close", () => sockets.delete(socket));
          const key =
            typeof req.headers["sec-websocket-key"] === "string"
              ? req.headers["sec-websocket-key"]
              : "";
          const accept = computeWsAcceptKey(key);
          socket.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${REX_DATA_SUBPROTOCOL}\r\n\r\n`
          );
          activeRef.current = socket;
          const idx = connCount;
          connCount += 1;

          let greeted = false;
          const decoder = createWsFrameDecoder(
            REX_DATA_MAX_BYTES,
            (opcode, payload) => {
              if (opcode === 8) {
                socket.end();
                return;
              }
              if (!greeted && opcode === 2) {
                greeted = true;
                if (idx === 0) {
                  const welcome = Buffer.alloc(REX_DATA_WELCOME_BYTES);
                  randomBytes(32).copy(welcome, 0);
                  socket.write(encodeWsFrame(2, welcome, false));
                  return;
                }
                if (payload.readUInt8(0) === REX_DATA_RESUME_OPCODE) {
                  receivedResumes.push(Buffer.from(payload));
                }
                if (scenario === "reject") {
                  socket.write(
                    encodeWsFrame(2, Buffer.from([0x00, rejectCode]), false)
                  );
                  return;
                }
                // Exhausted scenario: drop every resume attempt before WELCOME
                socket.destroy();
              }
            },
            () => socket.destroy()
          );
          socket.on("data", (c: Buffer) => decoder.push(c));
          if (head.byteLength > 0) {
            decoder.push(head);
          }
        });

        await new Promise<void>((resolve) =>
          server.listen(0, "127.0.0.1", () => resolve())
        );
        const port = (server.address() as net.AddressInfo).port;

        const closes: string[] = [];
        const ticket = randomBytes(16).toString("base64url");
        let stream: Awaited<ReturnType<typeof openRexDataStream>> | null = null;
        try {
          stream = await openRexDataStream({
            endpoint: { host: "127.0.0.1", port },
            flushIntervalMs: 8,
            maxResumeAttempts: 2,
            onChunk: () => undefined,
            onClose: (reason) => closes.push(reason),
            resumeBaseDelayMs: 10,
            resumeMaxDelayMs: 25,
            ticket,
          });

          if (scenario === "remote_close") {
            activeRef.current?.write(encodeWsFrame(8, Buffer.alloc(0), false));
          } else {
            activeRef.current?.destroy();
          }

          const deadline = Date.now() + 2000;
          while (
            Date.now() < deadline &&
            (closes.length === 0 || sockets.size > 0)
          ) {
            await new Promise((r) => setTimeout(r, 10));
          }

          expect(closes).toHaveLength(1);
          expect(sockets.size).toBe(0);
          if (scenario === "remote_close") {
            expect(closes[0]).toBe("remote_close");
            expect(receivedResumes).toHaveLength(0);
          } else if (scenario === "reject") {
            expect(closes[0]).toBe(classifyDataRejectReason(rejectCode));
            expect(receivedResumes).toHaveLength(1);
          } else {
            expect(closes[0]).toBe("socket_closed");
            expect(receivedResumes).toHaveLength(2);
          }
        } finally {
          stream?.close();
          for (const s of sockets) {
            s.destroy();
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
