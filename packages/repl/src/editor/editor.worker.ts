/// <reference lib="webworker" />
/**
 * Web Worker message bridge for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { runPlanTask } from "@lionlang/ui/why-answers";
import type { WorkerRequest, WorkerResponse } from "./types";
import { handleWorkerRequest } from "./worker-protocol";

const worker = self as DedicatedWorkerGlobalScope;

worker.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  if (typeof event.data === "string") {
    self.postMessage(runPlanTask(event.data));
    return;
  }
  handleWorkerRequest(event.data)
    .then((response: WorkerResponse) => {
      worker.postMessage(response);
    })
    .catch((error: unknown) => {
      worker.postMessage({
        type: "failure",
        requestId: event.data.requestId,
        revision: event.data.revision,
        message: error instanceof Error ? error.message : String(error),
      } satisfies WorkerResponse);
    });
});
