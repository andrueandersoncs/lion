import { bindPlanSource, planSource } from "@lionlang/ui/browser-runtime";
export const bindEditorPlanner = (
  root: HTMLElement,
  current: () => { sourceText: string; revision: number },
  initial?: string
) => {
  bindPlanSource(root, async () => {
    if (initial && globalThis.location?.pathname.startsWith("/inspect/")) {
      const response = await fetch("./workflow.json", { cache: "no-store" });
      if (
        !response.ok ||
        JSON.stringify(await response.json(), null, 2) !== initial
      ) {
        throw new Error("The Factory workflow changed. Reload the inspector.");
      }
    }
    const view = current();
    return planSource(view.sourceText, view.revision);
  });
};
