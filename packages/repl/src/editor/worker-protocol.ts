// Generated from specs/repl/worker-protocol.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/repl/src/editor/worker-protocol.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import BundledELK from "elkjs/lib/elk.bundled.js";
import ELK from "elkjs/lib/elk-api.js";
import ElkWorker from "elkjs/lib/elk-worker.min.js?worker";
import { analyzeSource } from "./parse";
import type { WorkerRequest, WorkerResponse } from "./types";

const elk = (typeof Worker) === "undefined" ? new BundledELK() : new ELK({ "workerFactory": (() => new ElkWorker()) });

const layout = async (request: Extract<WorkerRequest, { readonly type: "layout" }>): Promise<WorkerResponse> => {
  const graph = { "id": "root", "layoutOptions": { "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.layered.crossingMinimization.forceNodeModelOrder": "true", "elk.spacing.nodeNode": "32", "elk.layered.spacing.nodeNodeBetweenLayers": "144" }, "children": request.nodes.map(((__p0) => {
  const height = __p0.height;
  const id = __p0.id;
  const width = __p0.width;
  return { id, width, height };
})), "edges": request.nodes.flatMap(((__p0) => {
  const id = __p0.id;
  const parentId = __p0.parentId;
  return parentId ? [{ "id": `${id}->${parentId}`, "sources": [id], "targets": [parentId] }] : [];
})) };
  const result = await elk.layout(graph);
  const positions = {  } as Record<string, { readonly x: number; readonly y: number }>;
  for (const child of result.children ?? []) {
    {
      positions[child.id] = { "x": (child.x ?? 0), "y": (child.y ?? 0) };
    }
  }
  return { "type": "layout", "requestId": request.requestId, "revision": request.revision, positions };
};

export const handleWorkerRequest = async (request: WorkerRequest): Promise<WorkerResponse> => {
  try {
    {
      if (request.type === "analyze") {
        {
          return { "type": "analysis", "requestId": request.requestId, "projection": analyzeSource(request.sourceText, request.revision, request.extraBindings) };
        }
      }
      return await layout(request);
    }
  } catch (error) {
    {
      return { "type": "failure", "requestId": request.requestId, "revision": request.revision, "message": (error instanceof Error ? error.message : "Editor worker failed.") };
    }
  }
};
