/**
 * Domain-scoped MCP db/filter wrapper and ui://lion/arch/<scope> interactive MCP App resource list/read emitter powered by @lionlang/ui buildStaticGraphArtifactHtml.
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import { buildStaticGraphArtifactHtml } from "@lionlang/ui/artifact";
import {
  classifyScopedEdge,
  isScopedEdgeAllowed,
  isScopedNodeVisible,
  isUiResourceUri,
  MCP_UI_MIME_TYPE,
  MCP_UI_RESOURCE_PREFIX,
  parseUiResourceScope,
} from "./mcp-scope-kernel.ts";

export interface McpResourceDescriptor {
  readonly description: string;
  readonly mimeType: string;
  readonly name: string;
  readonly uri: string;
}

export interface McpResourceContent {
  readonly mimeType: string;
  readonly text: string;
  readonly uri: string;
}

export interface McpResourceReadResult {
  readonly contents: readonly McpResourceContent[];
}

export interface McpUiScopedNode {
  readonly boundaryStub?: boolean | undefined;
  readonly domain: string;
  readonly group: string;
  readonly id: string;
  readonly label: string;
  readonly metric: string;
  readonly subtitle: string;
  readonly tone: string;
}

export interface McpUiScopedEdge {
  readonly boundary?: boolean | undefined;
  readonly from: string;
  readonly label: string;
  readonly to: string;
  readonly tone: string;
}

/** Discovers all sorted domain identifiers declared across domain-bearing relations in the Lion database. */
export const collectDatabaseDomains = (
  db: LogicDatabase
): readonly string[] => {
  const domains = new Set<string>();
  for (const relEntry of Array.from(db.relations.entries())) {
    const relName = relEntry[0];
    const schema = relEntry[1];
    const cols = schema.columns;
    const domIdx = cols.indexOf("domain");
    const rows = db.facts.get(relName);
    if (rows === undefined) {
      continue;
    }
    if (domIdx >= 0) {
      for (const tuple of Array.from(rows.values())) {
        const val = tuple[domIdx];
        if (typeof val === "string" && val.length > 0) {
          domains.add(val);
        }
      }
    }
  }
  return Array.from(domains).sort();
};

/** Builds a map from entity/service ID to domain slug across all relations declaring both an id/name column and a domain column. */
export const collectEntityDomains = (
  db: LogicDatabase
): ReadonlyMap<string, string> => {
  const entityDomain = new Map<string, string>();
  for (const relEntry of Array.from(db.relations.entries())) {
    const relName = relEntry[0];
    const schema = relEntry[1];
    const cols = schema.columns;
    const domIdx = cols.indexOf("domain");
    if (domIdx < 0) {
      continue;
    }
    const idIdxRaw = cols.indexOf("id");
    const idIdx =
      idIdxRaw >= 0
        ? idIdxRaw
        : cols.indexOf("name") >= 0
          ? cols.indexOf("name")
          : 0;
    const rows = db.facts.get(relName);
    if (rows === undefined) {
      continue;
    }
    for (const tuple of Array.from(rows.values())) {
      const eid = tuple[idIdx];
      const dom = tuple[domIdx];
      if (typeof eid === "string" && typeof dom === "string") {
        entityDomain.set(eid, dom);
      }
    }
  }
  return entityDomain;
};

/** Wraps a read-only Lion query/program in a native @lionlang/core db/filter view isolating facts to scopeDomain (with zero cross-domain leakage and explicit boundary-edge preservation). */
export const wrapProgramWithDomainScope = (
  db: LogicDatabase,
  program: unknown,
  scopeDomain: string
): unknown => {
  if (scopeDomain === "" || scopeDomain === "all") {
    return program;
  }
  const entityDomain = collectEntityDomains(db);
  const allowedIds = [] as string[];
  for (const entry of Array.from(entityDomain.entries())) {
    if (entry[1] === scopeDomain) {
      allowedIds.push(entry[0]);
    }
  }
  allowedIds.sort();
  const branches = [] as unknown[];
  for (const relEntry of Array.from(db.relations.entries())) {
    const relName = relEntry[0];
    const cols = relEntry[1].columns;
    const domIdx = cols.indexOf("domain");
    const svcIdx = cols.indexOf("service");
    const fromIdx = cols.indexOf("from");
    const toIdx = cols.indexOf("to");
    if (domIdx >= 0) {
      branches.push([
        ["=", "rel", ["quote", relName]],
        ["=", ["array/at", "t", domIdx], ["quote", scopeDomain]],
      ]);
    } else if (svcIdx >= 0) {
      branches.push([
        ["=", "rel", ["quote", relName]],
        ["array/includes?", ["quote", allowedIds], ["array/at", "t", svcIdx]],
      ]);
    } else if (fromIdx >= 0 && toIdx >= 0) {
      branches.push([
        ["=", "rel", ["quote", relName]],
        [
          "or",
          [
            "array/includes?",
            ["quote", allowedIds],
            ["array/at", "t", fromIdx],
          ],
          ["array/includes?", ["quote", allowedIds], ["array/at", "t", toIdx]],
        ],
      ]);
    }
  }
  branches.push(["else", true]);
  const condExpr = ["cond"] as unknown[];
  for (const br of branches) {
    condExpr.push(br);
  }
  return [
    "db/filter",
    [
      "lambda",
      ["d"],
      [
        "begin",
        ["define", "rel", ["object/get", "d", ["quote", "relation"]]],
        ["define", "t", ["object/get", "d", ["quote", "tuple"]]],
        condExpr,
      ],
    ],
    ["lambda", [], program],
  ];
};

/** Lists ui://lion/arch/<scope> interactive MCP App viewer resources (strictly confined to pinnedScopeDomain when set). */
export const listMcpUiResources = (
  db: LogicDatabase,
  pinnedScopeDomain?: string
): readonly McpResourceDescriptor[] => {
  if (
    pinnedScopeDomain !== undefined &&
    pinnedScopeDomain !== "" &&
    pinnedScopeDomain !== "all"
  ) {
    return [
      {
        description: `Domain-scoped interactive Lion architecture viewer (db/filter scope=${pinnedScopeDomain})`,
        mimeType: MCP_UI_MIME_TYPE,
        name: `Lion Architecture (${pinnedScopeDomain})`,
        uri: `${MCP_UI_RESOURCE_PREFIX}${pinnedScopeDomain}`,
      },
    ];
  }
  const out = [
    {
      description: "Interactive Lion architecture viewer across all domains",
      mimeType: MCP_UI_MIME_TYPE,
      name: "Lion Architecture (all)",
      uri: `${MCP_UI_RESOURCE_PREFIX}all`,
    },
  ] as McpResourceDescriptor[];
  for (const dom of collectDatabaseDomains(db)) {
    out.push({
      description: `Domain-scoped interactive Lion architecture viewer (db/filter scope=${dom})`,
      mimeType: MCP_UI_MIME_TYPE,
      name: `Lion Architecture (${dom})`,
      uri: `${MCP_UI_RESOURCE_PREFIX}${dom}`,
    });
  }
  return out;
};

/** Extracts a zero-leak domain-scoped node/edge graph snapshot with explicit read-only boundary stubs for cross-domain edges. */
export const buildScopedArchSnapshot = (
  db: LogicDatabase,
  scopeDomain: string
): {
  readonly edges: readonly McpUiScopedEdge[];
  readonly nodes: readonly McpUiScopedNode[];
  readonly scopeDomain: string;
} => {
  const entityDomain = collectEntityDomains(db);
  const nodes = new Map<string, McpUiScopedNode>();
  const edges = [] as McpUiScopedEdge[];
  for (const entry of Array.from(entityDomain.entries())) {
    const eid = entry[0];
    const dom = entry[1];
    if (isScopedNodeVisible(dom, scopeDomain)) {
      nodes.set(eid, {
        domain: dom,
        group: dom,
        id: eid,
        label: eid,
        metric: dom,
        subtitle: "service",
        tone: "accent",
      });
    }
  }
  for (const relEntry of Array.from(db.relations.entries())) {
    const relName = relEntry[0];
    const cols = relEntry[1].columns;
    const fromIdx = cols.indexOf("from");
    const toIdx = cols.indexOf("to");
    if (fromIdx < 0 || toIdx < 0) {
      continue;
    }
    const rows = db.facts.get(relName);
    if (rows === undefined) {
      continue;
    }
    for (const tuple of Array.from(rows.values())) {
      const src = String(tuple[fromIdx] ?? "");
      const tgt = String(tuple[toIdx] ?? "");
      const srcDom = entityDomain.get(src) ?? "external";
      const tgtDom = entityDomain.get(tgt) ?? "external";
      if (!isScopedEdgeAllowed(srcDom, tgtDom, scopeDomain)) {
        continue;
      }
      const decision = classifyScopedEdge(srcDom, tgtDom, scopeDomain);
      const isBoundary = decision === "allow_boundary_stub";
      if (!nodes.has(src)) {
        nodes.set(src, {
          boundaryStub: isBoundary,
          domain: srcDom,
          group: isBoundary ? "boundary-stub" : srcDom,
          id: src,
          label: src,
          metric: isBoundary ? "boundary" : srcDom,
          subtitle: isBoundary ? "read-only boundary stub" : "channel",
          tone: isBoundary ? "muted" : "ok",
        });
      }
      if (!nodes.has(tgt)) {
        nodes.set(tgt, {
          boundaryStub: isBoundary,
          domain: tgtDom,
          group: isBoundary ? "boundary-stub" : tgtDom,
          id: tgt,
          label: tgt,
          metric: isBoundary ? "boundary" : tgtDom,
          subtitle: isBoundary ? "read-only boundary stub" : "channel",
          tone: isBoundary ? "muted" : "ok",
        });
      }
      edges.push({
        boundary: isBoundary,
        from: src,
        label: relName,
        to: tgt,
        tone: isBoundary ? "warn" : "ok",
      });
    }
  }
  return { edges, nodes: Array.from(nodes.values()), scopeDomain };
};

/** Reads a ui://lion/arch/<scope> resource and returns a self-contained offline interactive HTML viewer via @lionlang/ui buildStaticGraphArtifactHtml, rejecting cross-scope reads when pinnedScopeDomain is set. */
export const readMcpUiResource = (
  db: LogicDatabase,
  uri: string,
  pinnedScopeDomain?: string
): { readonly error: string } | McpResourceReadResult => {
  if (!isUiResourceUri(uri)) {
    return {
      error: `Invalid UI resource URI: ${uri} (expected ui://lion/arch/<scope>)`,
    };
  }
  const scope = parseUiResourceScope(uri);
  if (
    pinnedScopeDomain !== undefined &&
    pinnedScopeDomain !== "" &&
    pinnedScopeDomain !== "all" &&
    scope !== pinnedScopeDomain
  ) {
    return {
      error: `Scope denied: URI scope "${scope}" is outside pinned session scope "${pinnedScopeDomain}"`,
    };
  }
  const snap = buildScopedArchSnapshot(db, scope);
  const title = `Lion Architecture (${scope})`;
  const html = buildStaticGraphArtifactHtml({
    payload: {
      edges: snap.edges,
      nodes: snap.nodes,
      scope,
      subtitle: `MCP ui:// interactive view · scope=${scope}`,
      title,
    },
    title,
  });
  return { contents: [{ mimeType: MCP_UI_MIME_TYPE, text: html, uri }] };
};
