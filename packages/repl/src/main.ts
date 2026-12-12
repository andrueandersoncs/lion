import "@lionlang/ui/styles.css";
import "./styles.css";
import { mountReplEditor } from "./editor/editor";

const appRoot = document.getElementById("app");

if (appRoot) {
  if (location.pathname.startsWith("/inspect/")) {
    fetch("./workflow.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Factory snapshot unavailable");
        }
        mountReplEditor(
          appRoot,
          JSON.stringify(await response.json(), null, 2)
        );
      })
      .catch((error) => {
        appRoot.textContent = String(error);
      });
  } else {
    mountReplEditor(appRoot);
  }
}
