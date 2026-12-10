// Generated from specs/repl/main.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/repl/src/main.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import "@lionlang/ui/styles.css";
import "./styles.css";
import { mountReplEditor } from "./editor/editor";

const appRoot = document.getElementById("app");

if (appRoot) {
  mountReplEditor(appRoot);
}
