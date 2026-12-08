#!/usr/bin/env bun
import { runHeadlessAgentCli } from "../src/headless.ts";

const code = await runHeadlessAgentCli(process.argv.slice(2));
process.exitCode = code;
