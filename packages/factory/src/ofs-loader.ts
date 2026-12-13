/**
 * Open Factory Spec v0.1 repository tree loader and Lion Datalog database builder.
 * Walks a Factory tree without following symlinks (SPEC 2), delegates parsing to
 * yaml-frontmatter and fact emission to ofs-emit, and loads ofs-rules.json into Lion.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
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
import { requireCondition, strict } from "./plan-world.ts";
import type { StageRoutes } from "./runtime-kernel.ts";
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

export interface FactoryStagePolicy {
  readonly gateName: string;
  readonly requiresGate: boolean;
  readonly requiresReview: boolean;
  readonly routes: StageRoutes;
  readonly stage: string;
  readonly worker: string;
}

/** Resolve the success path independently of YAML order and validate every other outcome. */
export const validatePolicies = (policies: readonly FactoryStagePolicy[]) => {
  const table = new Map(policies.map((p) => [p.stage, p]));
  const ordered = new Map<string, FactoryStagePolicy>();
  let next = "triage";
  while (next !== "end") {
    const p = table.get(next);
    requireCondition(
      p && !ordered.has(next) && p.worker?.trim(),
      `Missing or cyclic success route at ${next}`
    );
    requireCondition(
      p.requiresGate === Boolean(p.gateName) &&
        p.requiresReview === ordered.has("review"),
      "Inconsistent gate or review guard"
    );
    ordered.set(next, p);
    next = p.routes.success;
  }
  requireCondition(
    ordered.size === policies.length && !table.has("end"),
    "Unreachable or duplicate stage"
  );
  const names = [...ordered.keys()];
  const before = (a: string, b: string) =>
    names.includes(a) && names.indexOf(a) < names.indexOf(b);
  requireCondition(
    before("spec", "implement") &&
      before("implement", "review") &&
      before("review", "verify") &&
      before("verify", "handoff") &&
      names.at(-1) === "handoff",
    "Success route bypasses required Factory stages"
  );
  for (const { stage, routes, requiresGate } of ordered.values()) {
    strict(routes, [
      "success",
      "failure",
      "changes_requested",
      "revise",
      "answered",
    ]);
    const retry = (target: string) =>
      target === stage || (before(target, stage) && before(target, "review"));
    requireCondition(
      retry(routes.failure) &&
        (requiresGate ? retry(routes.revise) : routes.revise === "") &&
        (stage === "review"
          ? retry(routes.changes_requested)
          : routes.changes_requested === "") &&
        (routes.answered === "" ||
          (stage === "triage" && routes.answered === "end")),
      `Invalid outcome route at ${stage}`
    );
  }
  return [...ordered.values()];
};

/** 'when' is prose. The only executable conditions are explicit outcome selectors. */
export const compileStagePolicies = (source: Record<string, unknown>) => {
  const blueprint = source.blueprint;
  requireCondition(
    isRecord(blueprint) &&
      isRecord(blueprint.start) &&
      blueprint.start.to === "triage" &&
      isRecord(blueprint.stages),
    "Unsupported Factory entry"
  );
  const policies = Object.entries(blueprint.stages).map(([stage, raw]) => {
    requireCondition(
      isRecord(raw) && typeof raw.worker === "string",
      "Invalid worker"
    );
    const gates = raw.gates ?? {};
    requireCondition(
      isRecord(gates) && Object.keys(gates).length <= 1,
      `Unsupported gates at ${stage}`
    );
    const gateName = Object.keys(gates)[0] ?? "";
    const gate = gates[gateName];
    requireCondition(
      !Object.keys(gates).length ||
        (gateName.trim() && isRecord(gate) && gate["x-lion-on"] === "always"),
      `Unsupported gate condition at ${stage}`
    );
    if (isRecord(gate)) {
      strict(gate, ["when", "x-lion-on", "prompt", "outputs"]);
    }
    const routes = {
      success: "",
      failure: stage,
      answered: "",
      revise: "",
      changes_requested: "",
    };
    if (typeof raw.to === "string") {
      routes.success = raw.to;
    } else {
      requireCondition(Array.isArray(raw.to), `Missing routes at ${stage}`);
      const used = new Set<string>();
      for (const edge of raw.to) {
        requireCondition(
          isRecord(edge) && typeof edge.stage === "string" && edge.stage,
          `Invalid route at ${stage}`
        );
        strict(edge, ["stage", "x-lion-on", "when"]);
        const event = edge["x-lion-on"];
        requireCondition(
          typeof event === "string" &&
            Object.hasOwn(routes, event) &&
            !used.has(event),
          `Unsupported or duplicate outcome at ${stage}`
        );
        used.add(event);
        routes[event as keyof StageRoutes] = edge.stage;
      }
    }
    return {
      gateName,
      requiresGate: Boolean(gateName),
      requiresReview: false,
      routes,
      stage,
      worker: raw.worker,
    };
  });
  const byName = new Map(policies.map((p) => [p.stage, p]));
  let p = byName.get("review");
  while (p) {
    p = byName.get(p.routes.success);
    if (!p || p.requiresReview) {
      break;
    }
    p.requiresReview = true;
  }
  return validatePolicies(policies);
};

export const bundledInput = (file: string, dir: string) =>
  join(
    import.meta.dirname,
    basename(import.meta.dirname) === "src" ? `../../../${dir}` : "",
    file
  );

export const readPolicies = (factoryDir?: string) =>
  compileStagePolicies(
    parseYamlMapping(
      readFileSync(
        factoryDir === undefined
          ? bundledInput("factory.yaml", "factory")
          : join(factoryDir, "factory.yaml"),
        "utf8"
      )
    )
  );

export const loadStagePoliciesFromFactory = (factoryDir?: string) =>
  Promise.resolve().then(() => readPolicies(factoryDir));
