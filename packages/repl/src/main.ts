import "@lionlang/ui/styles.css";
import "./styles.css";
import { mountReplEditor } from "./editor/editor";

const appRoot = document.getElementById("app");

if (appRoot) {
  mountReplEditor(appRoot);
}
