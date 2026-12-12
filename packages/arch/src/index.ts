/** Internal boundary used exclusively by the Lion repository policy collector. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  verifyAnchorsInRepo,
} from "./arch-ops.ts";

export const verifyLionArchitecture = (root: string) => {
  const read = (name: string) =>
    JSON.parse(readFileSync(join(root, ".lion", name), "utf8"));
  const model = read("model.json");
  const evidence = extractAnchorsFromJson(read("evidence.json"));
  const modeledEdges = extractModeledEdgesFromJson(model);
  if (
    !(
      evidence.length &&
      modeledEdges.length &&
      modeledEdges.some((e) => JSON.stringify(e).includes("@lionlang/core"))
    )
  ) {
    throw new Error(
      "Expected Lion workspace architecture with evidence and core edges"
    );
  }
  return verifyAnchorsInRepo({
    evidence,
    modeledEdges,
    reflexion: true,
    repoRoot: root,
    strictSecrets: true,
  });
};
