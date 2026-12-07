#!/usr/bin/env node
// Grades a finished research folder for investigates-incident-sla stage by stage.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createGrader } from "../grade-lib.mjs";

const grader = createGrader({
  allowMissingModel: true,
  allowTranscriptFallback: true,
  evalDir: dirname(fileURLToPath(import.meta.url)),
  extraReportPaths: [["research", "meridian", "report.md"]],
  pageMatch: "regex",
  reportMatch: "regex-ci",
});

export const { STAGES, answers, queriesOf, verdicts } = grader;

if (grader.isMain(import.meta.url)) {
  grader.runCli();
}
