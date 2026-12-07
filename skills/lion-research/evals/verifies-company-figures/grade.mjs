#!/usr/bin/env node
// Grades a finished research folder for verifies-company-figures stage by stage.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createGrader } from "../grade-lib.mjs";

const grader = createGrader({
  allowMissingModel: false,
  allowTranscriptFallback: false,
  evalDir: dirname(fileURLToPath(import.meta.url)),
  extraReportPaths: [],
  pageMatch: "substring",
  reportMatch: "regex",
});

export const { STAGES, answers, queriesOf, verdicts } = grader;

if (grader.isMain(import.meta.url)) {
  grader.runCli();
}
