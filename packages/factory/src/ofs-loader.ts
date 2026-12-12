/**
 * Open Factory Spec v0.1 repository tree loader and Lion Datalog database builder.
 * Walks a Factory tree without following symlinks (SPEC 2), delegates parsing to
 * yaml-frontmatter and fact emission to ofs-emit, and loads ofs-rules.json into Lion.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion, type LogicDatabase, loadDatabase } from "@lionlang/core";
import type { ExecutionLimits } from "@lionlang/core/evaluation";
import {
  asStr,
  emitAutomationFacts,
  emitBenchmarkSuiteFacts,
  emitFactoryRootFacts,
  emitScorerFacts,
  emitWorkerFacts,
  isRecord,
  strList,
} from "./ofs-emit.ts";
import {
  classifyResourceKind,
  isCredentialHeader,
  isValidCommitSha,
  isValidRunnerPlatform,
  isValidWebhookAuth,
} from "./ofs-spec-kernel.ts";
import {
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";

export interface LoadedFactoryTree {
  readonly database: LogicDatabase;
  readonly facts: readonly unknown[];
  readonly files: readonly string[];
  readonly rootDir: string;
}

const OFS_RULES_PATH = join(import.meta.dirname, "lion", "ofs-rules.json");

const walkFactoryFilesNoSymlinks = (
  rootDir: string,
  relPrefix = "",
  outFiles: string[] = [],
  outErrors: (readonly [string, string])[] = []
): {
  readonly errors: readonly (readonly [string, string])[];
  readonly files: readonly string[];
} => {
  const dir = relPrefix.length === 0 ? rootDir : join(rootDir, relPrefix);
  if (!existsSync(dir)) {
    return { errors: outErrors, files: outFiles };
  }
  for (const name of readdirSync(dir).sort()) {
    if (name === ".git" || name === "node_modules") {
      continue;
    }
    const rel = relPrefix.length === 0 ? name : `${relPrefix}/${name}`;
    const stat = lstatSync(join(rootDir, rel));
    if (stat.isSymbolicLink()) {
      outErrors.push([
        rel,
        "symlinks MUST NOT be followed in a Factory tree (SPEC 2)",
      ]);
      continue;
    }
    if (stat.isDirectory()) {
      walkFactoryFilesNoSymlinks(rootDir, rel, outFiles, outErrors);
    } else if (stat.isFile()) {
      outFiles.push(rel);
    }
  }
  return { errors: outErrors, files: outFiles };
};

/** Quotes string arguments inside a Lion fact tuple so literal strings never collide with relation names or ?vars. */
export const quoteFactTuple = (
  tuple: readonly unknown[]
): readonly unknown[] => [
  tuple[0],
  ...tuple
    .slice(1)
    .map((arg) => (typeof arg === "string" ? ["quote", arg] : arg)),
];

/** Collects all Lion Datalog facts representing an Open Factory Spec directory tree. */
export const collectFactoryFacts = (
  rootDir: string,
  overlay?: Record<string, unknown>
): {
  readonly facts: readonly unknown[];
  readonly files: readonly string[];
} => {
  const { errors, files } = walkFactoryFilesNoSymlinks(rootDir);
  const facts: unknown[] = [];
  for (const [rel, msg] of errors) {
    facts.push(["parse_error", rel, msg]);
  }
  let defaultReasoning = "";
  if (files.includes("factory.yaml")) {
    try {
      const rootDoc =
        overlay ??
        parseYamlMapping(readFileSync(join(rootDir, "factory.yaml"), "utf8"));
      if (
        isRecord(rootDoc.workerDefaults) &&
        isRecord(rootDoc.workerDefaults.harness)
      ) {
        defaultReasoning = asStr(rootDoc.workerDefaults.harness.reasoningLevel);
      }
      emitFactoryRootFacts(facts, rootDoc);
    } catch (err) {
      facts.push([
        "parse_error",
        "factory.yaml",
        err instanceof Error ? err.message : String(err),
      ]);
    }
  } else {
    facts.push([
      "parse_error",
      "factory.yaml",
      "required factory.yaml is missing at Factory root",
    ]);
  }
  for (const rel of files) {
    facts.push(["factory_file", rel]);
    const kind = classifyResourceKind(rel);
    if (kind === "factory" || kind === "stage" || kind === "unknown") {
      continue;
    }
    const text = readFileSync(join(rootDir, rel), "utf8");
    try {
      if (kind === "worker") {
        const { frontmatter } = parseFrontmatterMarkdown(text);
        emitWorkerFacts(
          facts,
          rel.split("/")[1] as string,
          frontmatter,
          defaultReasoning
        );
      } else if (kind === "automation") {
        const { frontmatter } = parseFrontmatterMarkdown(text);
        emitAutomationFacts(facts, rel.split("/")[1] as string, frontmatter);
      } else if (kind === "runner") {
        const runnerName = rel.slice("runners/".length, -".yaml".length);
        const doc = parseYamlMapping(text);
        const plat = isRecord(doc.platform) ? doc.platform : {};
        const os = asStr(plat.os) || "linux";
        const hasLinuxBlock =
          Object.hasOwn(plat, "linux") && plat.linux !== null;
        const hasMacBlock = Object.hasOwn(plat, "mac") && plat.mac !== null;
        const hasLinuxImage =
          isRecord(plat.linux) &&
          typeof plat.linux.dockerImage === "string" &&
          plat.linux.dockerImage.trim().length > 0;
        facts.push([
          "runner",
          runnerName,
          os,
          isValidRunnerPlatform(os, hasLinuxImage, hasLinuxBlock, hasMacBlock),
        ]);
      } else if (kind === "webhook") {
        const whName = rel.slice("webhooks/".length, -".yaml".length);
        const doc = parseYamlMapping(text);
        const authMode = asStr(doc.authMode) || "token";
        const hasSig =
          typeof doc.signatureScheme === "string" &&
          doc.signatureScheme.trim().length > 0;
        const header = asStr(doc.deliveryIdHeader);
        facts.push([
          "webhook",
          whName,
          authMode,
          isValidWebhookAuth(authMode, hasSig),
          asStr(doc.secretName),
          header.length > 0 && isCredentialHeader(header),
        ]);
      } else if (kind === "scorer") {
        const { body, frontmatter } = parseFrontmatterMarkdown(text);
        emitScorerFacts(facts, rel.split("/")[1] as string, frontmatter, body);
      } else if (kind === "benchmark-suite") {
        emitBenchmarkSuiteFacts(
          facts,
          rel.split("/")[1] as string,
          parseYamlMapping(text)
        );
      } else if (kind === "benchmark-task") {
        const parts = rel.split("/");
        const suiteSlug = parts[1] as string;
        const taskSlug = (parts[3] as string).slice(0, -".yaml".length);
        const doc = parseYamlMapping(text);
        facts.push([
          "benchmark_task_file",
          suiteSlug,
          taskSlug,
          asStr(doc.title),
        ]);
        for (const ref of strList(doc.startingRepoRefs)) {
          const atIdx = ref.lastIndexOf("@");
          const sha = atIdx === -1 ? "" : ref.slice(atIdx + 1);
          facts.push([
            "benchmark_task_sha",
            suiteSlug,
            taskSlug,
            ref,
            isValidCommitSha(sha),
          ]);
        }
      } else if (kind === "skill") {
        const parts = rel.split("/");
        if (parts[0] === "workers") {
          facts.push(["skill", parts[1] as string, parts[3] as string, rel]);
        } else {
          facts.push(["skill", "*", parts[1] as string, rel]);
        }
      }
    } catch (err) {
      facts.push([
        "parse_error",
        rel,
        err instanceof Error ? err.message : String(err),
      ]);
    }
  }
  return { facts, files };
};

/** Cooperative resource ceiling applied to OFS & Intent DB Datalog evaluations by default. */
export const DEFAULT_FACTORY_LIMITS: ExecutionLimits = {
  maxDurationMs: 10_000,
  maxSlots: 500_000,
};

/** Loads an Open Factory Spec directory tree into a live Lion LogicDatabase with ofs-rules.json active. */
export const loadFactoryDatabase = async (
  rootDir: string,
  options?: {
    readonly limits?: ExecutionLimits;
    readonly overlay?: Record<string, unknown>;
  }
): Promise<LoadedFactoryTree> => {
  const limits = options?.limits ?? DEFAULT_FACTORY_LIMITS;
  const rulesProgram = JSON.parse(
    readFileSync(OFS_RULES_PATH, "utf8")
  ) as unknown;
  const database = await loadDatabase(rulesProgram, { limits });
  const { facts, files } = collectFactoryFacts(rootDir, options?.overlay);
  if (facts.length > 0) {
    const quoted = facts.map((f) => quoteFactTuple(f as readonly unknown[]));
    await evalLion(["fact", ...quoted], { database, limits });
  }
  return { database, facts, files, rootDir };
};
