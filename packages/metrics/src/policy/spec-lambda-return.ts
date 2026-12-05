// Generated from specs/metrics/policy-spec-lambda-return.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension catching bare ["if", cond, valA, valB] inside lambda / ts/async-lambda bodies across specs/**\/*.lion.json, which extract to void block statements without return.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const SPEC_STMT_HEADS: ReadonlySet<string> = new Set(["begin", "block", "break", "continue", "define", "for", "for-of", "if", "let", "return", "set!", "stmt", "throw", "try", "while"]);

/** Scans a parsed .lion.json AST and returns snippet details for every lambda/ts/async-lambda whose body is a bare value-level 4-element ["if", cond, thenVal, elseVal] without return. */
export const findLambdaIfMissingReturns = (root: unknown): readonly string[] => {
  const hits = [] as string[];
  const stack = [root] as unknown[];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (Array.isArray(cur)) {
        {
          if (((cur[0] === "lambda") || (cur[0] === "ts/async-lambda")) && (cur.length === 3) && Array.isArray(cur[2])) {
            {
              const body = cur[2] as unknown[];
              if ((body[0] === "if") && (body.length === 4)) {
                {
                  const tb = body[2];
                  const eb = body[3];
                  const tStmt = Array.isArray(tb) && SPEC_STMT_HEADS.has(String(tb[0]));
                  const eStmt = Array.isArray(eb) && SPEC_STMT_HEADS.has(String(eb[0]));
                  if (!(tStmt) && !(eStmt)) {
                    hits.push((JSON.stringify(body)).slice(0, 120));
                  }
                }
              }
            }
          }
          for (const item of cur) {
            stack.push(item);
          }
        }
      } else if (((typeof cur) === "object") && (cur !== null)) {
        for (const val of Object.values((cur as Record<string, unknown>))) {
          stack.push(val);
        }
      }
    }
  }
  return hits;
};

/** Walks specs/**\/*.lion.json and emits spec_lambda_if_missing_return Datalog facts for every bare value-level lambda-if violation. */
export const collectSpecLambdaReturnAtoms = (repoRoot: string): readonly unknown[] => {
  const specsRoot = join(repoRoot, "specs");
  if (!(existsSync(specsRoot))) {
    return [];
  }
  const atoms = [] as unknown[];
  const dirs = [""] as string[];
  while (dirs.length > 0) {
    {
      const relDir = dirs.pop();
      if (relDir === undefined) {
        continue;
      }
      const absDir = relDir.length === 0 ? specsRoot : join(specsRoot, relDir);
      const entries = (readdirSync(absDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
      for (const entry of entries) {
        {
          const nextRel = relDir.length === 0 ? entry.name : `${relDir}/${entry.name}`;
          if (entry.isDirectory()) {
            dirs.push(nextRel);
          } else if (entry.isFile() && entry.name.endsWith(".lion.json")) {
            try {
              {
                const parsed = JSON.parse(readFileSync(join(specsRoot, nextRel), "utf8"));
                const specRel = `specs/${nextRel}`;
                for (const hit of findLambdaIfMissingReturns(parsed)) {
                  atoms.push(["spec_lambda_if_missing_return", ["quote", specRel], ["quote", hit]]);
                }
              }
            } catch (parseErr) {
              undefined;
            }
          }
        }
      }
    }
  }
  return atoms;
};

const formatSpecLambdaReturnHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "spec-lambda-if-missing-return" ? `replace bare ["if", cond, a, b] inside lambda in ${violation.subject} with ["cond", ...] or explicit ["return", ...]` : undefined;

export const specLambdaReturnExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSpecLambdaReturnAtoms(repoRoot)), "formatHint": formatSpecLambdaReturnHint, "name": "spec-lambda-return" };
