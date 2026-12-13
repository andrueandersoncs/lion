import { bindPlanSource } from "@lionlang/ui/browser-runtime";
import type { EvaluationState } from "./use-editor";
export const bindEditorPlanner = (
  root: HTMLElement,
  current: () => EvaluationState,
  initial?: string
) => {
  bindPlanSource(
    root,
    async () => {
      const view = current();
      if (initial && globalThis.location?.pathname.startsWith("/inspect/")) {
        const response = await fetch("./workflow.json", { cache: "no-store" });
        if (
          !response.ok ||
          JSON.stringify(await response.json(), null, 2) !== initial
        ) {
          throw new Error(
            "The Factory workflow changed. Reload the inspector."
          );
        }
      }
      if (
        view !== current() ||
        view.stale ||
        view.status !== "succeeded" ||
        view.revision === null ||
        !view.plan
      ) {
        throw new Error("Run the current complete program before planning.");
      }
      return { program: view.plan(), revision: String(view.revision) };
    },
    () =>
      new Worker(new URL("./editor.worker.ts", import.meta.url), {
        type: "module",
      })
  );
};
