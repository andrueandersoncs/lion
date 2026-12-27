/**
 * Public entry point for `@lionlang/server`: Lion HTTP + SSE + Streamable MCP
 * runtime server, typed `LionClient`, loopback HTTP admission utilities, DIS
 * endpoints, and durable watermark-gated projections.
 */

export * from "./client.ts";
export * from "./distributed-http.ts";
export * from "./http-utils.ts";
export * from "./mcp-protocol.ts";
export * from "./mcp-receipt.ts";
export * from "./projections.ts";
export * from "./projections-http.ts";
export * from "./projections-selectors.ts";
export * from "./projections-wal.ts";
export * from "./server.ts";
export * from "./session.ts";
export * from "./session-mcp.ts";
export * from "./wire.ts";
