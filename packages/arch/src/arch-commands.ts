/**
 * High-level CLI command runners for lion anchor, lion fmt, Markdown PR diff reporting, and zero-server share links.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "@lionlang/core/evaluation/reading";
import {
  buildPublicArtifactHtml,
  buildStaticGraphArtifactHtml,
  isValidShareWord,
} from "@lionlang/ui/artifact";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import {
  type AnchorCheckSummary,
  type CodeAnchorRecord,
  encodeShareFragment,
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  formatCanonicalLionJson,
  loadGitRefFile,
  projectArchitectureModelToGraph,
  renderMarkdownPrDiffReport,
  splitModelAndEvidence,
  verifyAnchorsInRepo,
} from "./arch-ops.ts";

export interface AnchorCliOptions {
  readonly denyDir?: string | undefined;
  readonly evidencePath?: string | undefined;
  readonly modelPath?: string | undefined;
  readonly reflexion: boolean;
  readonly repoRoot: string;
  readonly strictSecrets: boolean;
}

export interface FmtCliOptions {
  readonly check: boolean;
  readonly files: readonly string[];
  readonly separateEvidence: boolean;
}

export interface FmtCliResult {
  readonly changed: readonly string[];
  readonly ok: boolean;
  readonly writtenEvidence: readonly string[];
}

export interface DiffRenderCliOptions {
  readonly afterEvidencePath?: string | undefined;
  readonly baseLabel?: string | undefined;
  readonly baselineModel?: unknown;
  readonly beforeEvidencePath?: string | undefined;
  readonly format: string;
  readonly gitBase?: string | undefined;
  readonly headLabel?: string | undefined;
  readonly link: boolean;
  readonly lionVersion: string;
  readonly repoRoot?: string | undefined;
  readonly viewerUrl: string;
}

const readJsonFileSafe = (filePath: string): unknown => {
  const raw = readFileSync(filePath, "utf8");
  return JSON.parse(raw);
};

/** Executes symlink-safe code-snippet anchor verification and optional two-sided Reflexion checking for a repo. */
export const runAnchorCheckCli = (
  opts: AnchorCliOptions
): AnchorCheckSummary => {
  const root = resolve(opts.repoRoot);
  const defaultEv = join(root, ".lion", "evidence.json");
  const defaultModel = join(root, ".lion", "model.json");
  const evPath =
    opts.evidencePath ?? (existsSync(defaultEv) ? defaultEv : opts.modelPath);
  const modPath =
    opts.modelPath ?? (existsSync(defaultModel) ? defaultModel : undefined);
  const evidence =
    !(evPath === undefined) && existsSync(evPath)
      ? extractAnchorsFromJson(readJsonFileSafe(evPath))
      : ([] as CodeAnchorRecord[]);
  const modeledEdges =
    !(modPath === undefined) && existsSync(modPath)
      ? extractModeledEdgesFromJson(readJsonFileSafe(modPath))
      : [];
  return verifyAnchorsInRepo({
    denyDir: opts.denyDir,
    evidence,
    modeledEdges,
    reflexion: opts.reflexion,
    repoRoot: root,
    strictSecrets: opts.strictSecrets,
  });
};

/** Canonically formats Lion JSON programs and optionally separates evidence.json anchor files. */
export const runFmtCli = (opts: FmtCliOptions): FmtCliResult => {
  const changed = [] as string[];
  const writtenEvidence = [] as string[];
  for (const filePath of opts.files) {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (opts.separateEvidence) {
      const split = splitModelAndEvidence(parsed);
      const formattedModel = formatCanonicalLionJson(split.model);
      if (raw !== formattedModel) {
        changed.push(filePath);
        if (!opts.check) {
          writeFileSync(filePath, formattedModel, "utf8");
        }
      }
      const evPath = join(dirname(filePath), "evidence.json");
      const evFormatted = formatCanonicalLionJson(split.evidence);
      const prevEv = existsSync(evPath) ? readFileSync(evPath, "utf8") : "";
      if (
        Array.isArray(split.evidence) &&
        split.evidence.length > 1 &&
        prevEv !== evFormatted
      ) {
        changed.push(evPath);
        writtenEvidence.push(evPath);
        if (!opts.check) {
          writeFileSync(evPath, evFormatted, "utf8");
        }
      }
    } else {
      const formatted = formatCanonicalLionJson(parsed);
      if (raw !== formatted) {
        changed.push(filePath);
        if (!opts.check) {
          writeFileSync(filePath, formatted, "utf8");
        }
      }
    }
  }
  return { changed, ok: changed.length === 0, writtenEvidence };
};

/** Builds a compact allowlist-validated static graph diff payload for zero-server #deflate-raw share links, optionally seeded with full baseline architecture model context and derived rule violations. */
export const buildDiffSharePayload = (
  diff: Record<string, unknown>,
  baseLabel = "base",
  headLabel = "head",
  baselineModel?: unknown
): Record<string, unknown> => {
  const nodeMap = new Map<string, Record<string, unknown>>();
  const groupMap = new Map<string, Record<string, unknown>>();
  const edgeMap = new Map<string, Record<string, unknown>>();
  const edgeRels = new Set<string>([
    "edge",
    "imports",
    "depends_on",
    "calls",
    "reads",
    "writes",
  ]);
  const safeKind = (raw: string, fallback: string): string =>
    isValidShareWord("kind", raw) ? raw : fallback;
  const safePresence = (raw: string): string =>
    isValidShareWord("presence", raw) ? raw : "observed";
  if (!(baselineModel === undefined)) {
    const baseGraph = projectArchitectureModelToGraph(
      baselineModel,
      `${baseLabel} -> ${headLabel}`
    );
    const bNodes = baseGraph.nodes;
    const bGroups = baseGraph.groups;
    const bEdges = baseGraph.edges;
    if (Array.isArray(bNodes)) {
      for (const bn of bNodes) {
        const rec = bn as Record<string, unknown>;
        const id = String(rec.id ?? "");
        if (id.length > 0) {
          nodeMap.set(id, { ...rec, ch: "same" });
        }
      }
    }
    if (Array.isArray(bGroups)) {
      for (const bg of bGroups) {
        const rec = bg as Record<string, unknown>;
        const gid = String(rec.id ?? "");
        if (gid.length > 0) {
          groupMap.set(gid, rec);
        }
      }
    }
    if (Array.isArray(bEdges)) {
      for (const be of bEdges) {
        const rec = be as Record<string, unknown>;
        const src = String(rec.from ?? rec.src ?? "");
        const tgt = String(rec.to ?? rec.tgt ?? "");
        if (src.length > 0 && tgt.length > 0) {
          edgeMap.set(`${src}->${tgt}`, { ...rec, ch: "same" });
        }
      }
    }
  }
  const brokenKeys = new Set<string>();
  const cycleNodes = new Set<string>();
  const derived = diff.derived;
  if (
    typeof derived === "object" &&
    derived !== null &&
    !Array.isArray(derived) &&
    !(derived === null) &&
    !Array.isArray(derived)
  ) {
    const dRec = derived as Record<string, unknown>;
    const lv = dRec.layer_violation;
    if (
      typeof lv === "object" &&
      lv !== null &&
      !Array.isArray(lv) &&
      !(lv === null)
    ) {
      const lvAdded = (lv as Record<string, unknown>).added;
      if (Array.isArray(lvAdded)) {
        for (const row of lvAdded) {
          if (Array.isArray(row) && row.length >= 2) {
            brokenKeys.add(`${String(row[0])}->${String(row[1])}`);
          }
        }
      }
    }
    const ic = dRec.in_cycle;
    if (
      typeof ic === "object" &&
      ic !== null &&
      !Array.isArray(ic) &&
      !(ic === null)
    ) {
      const icAdded = (ic as Record<string, unknown>).added;
      if (Array.isArray(icAdded)) {
        for (const row of icAdded) {
          if (Array.isArray(row) && row.length >= 1) {
            cycleNodes.add(String(row[0]));
          }
        }
      }
    }
  }
  const addNode = (id: string, ch: string): void => {
    if (!nodeMap.has(id)) {
      nodeMap.set(id, {
        ch,
        group: "",
        id,
        kind: "service",
        label: id,
        presence: "observed",
      });
    }
  };
  const facts = diff.facts;
  if (
    typeof facts === "object" &&
    facts !== null &&
    !Array.isArray(facts) &&
    !(facts === null) &&
    !Array.isArray(facts)
  ) {
    for (const entry of Object.entries(facts as Record<string, unknown>)) {
      const rel = entry[0];
      const val = entry[1];
      if (
        typeof val === "object" &&
        val !== null &&
        !Array.isArray(val) &&
        !(val === null)
      ) {
        const dRec = val as Record<string, unknown>;
        const procRows = (rows: unknown, ch: string): void => {
          if (Array.isArray(rows)) {
            for (const row of rows) {
              if (Array.isArray(row) && row.length >= 1) {
                rel === "group" && row.length >= 2
                  ? groupMap.set(String(row[0]), {
                      id: String(row[0]),
                      label: String(row[1]),
                      parent: row.length >= 3 ? String(row[2]) : "",
                    })
                  : rel === "member" && row.length >= 2
                    ? (() => {
                        const nid = String(row[0]);
                        const gid = String(row[1]);
                        addNode(nid, "same");
                        const cur = nodeMap.get(nid);
                        if (!(cur === undefined) && ch === "add") {
                          cur.group = gid;
                        }
                      })()
                    : rel === "node" && row.length >= 2
                      ? (() => {
                          const nid = String(row[0]);
                          const prev = nodeMap.get(nid);
                          const prevGrp =
                            prev === undefined ? "" : String(prev.group ?? "");
                          const rawKind =
                            row.length >= 3 ? String(row[2]) : "package";
                          const rawPres =
                            row.length >= 4 ? String(row[3]) : "observed";
                          const kind = safeKind(rawKind, "package");
                          return nodeMap.set(nid, {
                            ch,
                            group: prevGrp,
                            id: nid,
                            kind,
                            label: String(row[1]),
                            presence: safePresence(rawPres),
                            subtitle: kind,
                          });
                        })()
                      : edgeRels.has(rel) && row.length >= 2
                        ? (() => {
                            const src = String(row[0]);
                            const tgt = String(row[1]);
                            addNode(src, "same");
                            addNode(tgt, "same");
                            const rawKind =
                              row.length >= 3 ? String(row[2]) : "call";
                            const rawPres =
                              row.length >= 4 ? String(row[3]) : "observed";
                            const eKey = `${src}->${tgt}`;
                            const isBroken =
                              brokenKeys.has(eKey) ||
                              (ch === "add" &&
                                cycleNodes.has(src) &&
                                cycleNodes.has(tgt));
                            const kind = safeKind(rawKind, "call");
                            return edgeMap.set(eKey, {
                              broken: isBroken,
                              ch,
                              from: src,
                              kind,
                              label: kind,
                              presence: safePresence(rawPres),
                              src,
                              tgt,
                              to: tgt,
                            });
                          })()
                        : addNode(String(row[0]), ch);
              }
            }
          }
        };
        procRows(dRec.added, "add");
        procRows(dRec.removed, "del");
      }
    }
  }
  return {
    base: baseLabel,
    edges: Array.from(edgeMap.values()),
    groups: Array.from(groupMap.values()),
    head: headLabel,
    nodes: Array.from(nodeMap.values()),
    title: `${baseLabel} -> ${headLabel}`,
  };
};

/** Formats a Lion database diff as JSON or Markdown PR report, optionally with evidence churn and #deflate-raw share link. */
export const formatDiffCliOutput = (
  diff: Record<string, unknown>,
  opts: DiffRenderCliOptions
): {
  readonly output: string;
  readonly shareUrl?: string | undefined;
  readonly warning?: string | undefined;
} => {
  let shareUrl = undefined as string | undefined;
  let warning = undefined as string | undefined;
  if (opts.link) {
    const payload = buildDiffSharePayload(
      diff,
      opts.baseLabel ?? "base",
      opts.headLabel ?? "head",
      opts.baselineModel
    );
    const enc = encodeShareFragment(
      payload,
      opts.viewerUrl,
      opts.lionVersion,
      "change"
    );
    if (enc.exceedsBudget) {
      warning = `Share link fragment is ${enc.bytes} bytes (> 16 KiB URL budget); emit a standalone HTML artifact with --out instead.`;
    }
    shareUrl = enc.url;
  }
  if (opts.format === "markdown") {
    const bPath = opts.beforeEvidencePath;
    const aPath = opts.afterEvidencePath;
    const bEv =
      !(bPath === undefined) && existsSync(bPath)
        ? extractAnchorsFromJson(readJsonFileSafe(bPath))
        : ([] as CodeAnchorRecord[]);
    const aEv =
      !(aPath === undefined) && existsSync(aPath)
        ? extractAnchorsFromJson(readJsonFileSafe(aPath))
        : ([] as CodeAnchorRecord[]);
    const md = renderMarkdownPrDiffReport(diff, {
      afterEvidence: aEv,
      baseLabel: opts.baseLabel,
      beforeEvidence: bEv,
      headLabel: opts.headLabel,
      shareUrl,
    });
    return { output: md, shareUrl, warning };
  }
  const jsonOut =
    shareUrl === undefined
      ? JSON.stringify(diff, null, 2)
      : JSON.stringify({ diff, shareUrl, warning });
  return { output: jsonOut, shareUrl, warning };
};

/** Loads a model file at a git base ref (returning undefined for adoption PRs where the file did not yet exist). */
export const loadGitBaseText = (
  repoRoot: string,
  gitRef: string,
  relPath: string
): string | undefined => {
  return loadGitRefFile(repoRoot, gitRef, relPath);
};

/** Builds the `lion anchor` CLI command for symlink-safe code-snippet anchor verification and two-sided Reflexion checking. */
export const buildAnchorCommand = (): Command.Command<
  "anchor",
  {
    readonly action: string;
    readonly denyDir: string;
    readonly evidence: Option.Option<string>;
    readonly model: Option.Option<string>;
    readonly reflexion: boolean;
    readonly root: string;
    readonly strictSecrets: boolean;
  },
  Record<never, never>,
  CliError.UserError,
  never
> => {
  return Command.make(
    "anchor",
    {
      action: Argument.String("action").pipe(Argument.withDefault("check")),
      denyDir: Flag.String("deny-dir").pipe(Flag.withDefault(".lion")),
      evidence: Flag.String("evidence").pipe(Flag.optional),
      model: Flag.String("model").pipe(Flag.optional),
      reflexion: Flag.Boolean("reflexion").pipe(Flag.withDefault(true)),
      root: Flag.String("root").pipe(Flag.withDefault(".")),
      strictSecrets: Flag.Boolean("strict-secrets").pipe(
        Flag.withDefault(true)
      ),
    },
    (args) =>
      Effect.suspend(() => {
        if (args.action !== "check") {
          return Effect.fail(
            new CliError.UserError({
              cause: new Error(
                `Unsupported anchor action "${args.action}" (expected "check")`
              ),
            })
          );
        }
        const summary = runAnchorCheckCli({
          denyDir: args.denyDir,
          evidencePath: Option.getOrUndefined(args.evidence),
          modelPath: Option.getOrUndefined(args.model),
          reflexion: args.reflexion,
          repoRoot: args.root,
          strictSecrets: args.strictSecrets,
        });
        return Console.log(JSON.stringify(summary, null, 2)).pipe(
          Effect.flatMap(() =>
            summary.ok
              ? Effect.void
              : Effect.fail(
                  new CliError.UserError({
                    cause: new Error(
                      `${summary.problems.length} anchor/reflexion problem(s)`
                    ),
                  })
                )
          )
        );
      })
  ).pipe(
    Command.withDescription(
      "Verify verbatim code-snippet anchors symlink-safely and optionally run two-sided Reflexion checks"
    )
  );
};

/** Builds the `lion fmt` CLI command for canonical deterministic Lion JSON formatting and evidence.json separation. */
export const buildFmtCommand = (): Command.Command<
  "fmt",
  {
    readonly check: boolean;
    readonly files: readonly string[];
    readonly separateEvidence: boolean;
  },
  Record<never, never>,
  CliError.UserError,
  never
> => {
  return Command.make(
    "fmt",
    {
      check: Flag.Boolean("check").pipe(Flag.withDefault(false)),
      files: Argument.String("file").pipe(Argument.atLeast(1)),
      separateEvidence: Flag.Boolean("separate-evidence").pipe(
        Flag.withDescription("Split anchor facts into sibling evidence.json"),
        Flag.withDefault(false)
      ),
    },
    (args) =>
      Effect.suspend(() => {
        const res = runFmtCli({
          check: args.check,
          files: args.files,
          separateEvidence: args.separateEvidence,
        });
        return Console.log(JSON.stringify(res, null, 2)).pipe(
          Effect.flatMap(() =>
            args.check && !res.ok
              ? Effect.fail(
                  new CliError.UserError({
                    cause: new Error(
                      `${res.changed.length} file(s) need canonical formatting`
                    ),
                  })
                )
              : Effect.void
          )
        );
      })
  ).pipe(
    Command.withDescription(
      "Canonically format declarative Lion JSON files (and optionally split anchor facts into evidence.json)"
    )
  );
};

/** Builds the `lion artifact` CLI command for standalone offline HTML artifacts and zero-server #deflate-raw share links. */
export const buildArtifactCommand = (cfg: {
  readonly runtimeScriptUrl: URL;
  readonly stylesFileUrl: URL;
  readonly version: string;
}): Command.Command<
  "artifact",
  {
    readonly description: Option.Option<string>;
    readonly file: Option.Option<string>;
    readonly link: boolean;
    readonly out: Option.Option<string>;
    readonly runtimeSrc: Option.Option<string>;
    readonly staticGraph: boolean;
    readonly theme: string;
    readonly title: string;
    readonly viewerUrl: string;
  },
  Record<never, never>,
  CliError.UserError,
  never
> => {
  return Command.make(
    "artifact",
    {
      description: Flag.String("description").pipe(
        Flag.withDescription("Short meta description for shared link previews"),
        Flag.optional
      ),
      file: Argument.String("file").pipe(Argument.optional),
      link: Flag.Boolean("link").pipe(
        Flag.withDescription(
          "Emit a zero-server #deflate-raw viewer share URL"
        ),
        Flag.withDefault(false)
      ),
      out: Flag.String("out").pipe(
        Flag.withAlias("o"),
        Flag.withDescription(
          "Write the generated HTML artifact to this file path"
        ),
        Flag.optional
      ),
      runtimeSrc: Flag.String("runtime-src").pipe(
        Flag.withDescription(
          "External URL for lion-artifact-runtime.js (omit for offline single-file HTML)"
        ),
        Flag.optional
      ),
      staticGraph: Flag.Boolean("static-graph").pipe(
        Flag.withDescription(
          "Emit a compact offline single-file graph/diff viewer without bundling the full runtime"
        ),
        Flag.withDefault(false)
      ),
      theme: Flag.String("theme").pipe(
        Flag.withDescription("Color theme preset: dark or light"),
        Flag.withDefault("dark")
      ),
      title: Flag.String("title").pipe(
        Flag.withDescription("HTML document title for the public artifact"),
        Flag.withDefault("Lion Public Artifact")
      ),
      viewerUrl: Flag.String("viewer-url").pipe(
        Flag.withDefault("https://lionlang.dev/view.html")
      ),
    },
    (args) =>
      Effect.suspend(() => {
        const sourcePath = Option.getOrUndefined(args.file);
        if (sourcePath === undefined) {
          return Effect.fail(
            new CliError.UserError({
              cause: new Error(
                "Provide a Lion JSON program path or - for stdin"
              ),
            })
          );
        }
        const readRaw = Effect.tryPromise({
          catch: (cause) => new CliError.UserError({ cause }),
          try: () =>
            sourcePath === "-"
              ? new Response(process.stdin).text()
              : readFile(sourcePath, "utf8"),
        });
        return readRaw.pipe(
          Effect.flatMap((rawJson) => readJson(rawJson)),
          Effect.flatMap((parsed) => {
            if (args.link) {
              const graphPayload = projectArchitectureModelToGraph(
                parsed,
                args.title
              );
              const share = encodeShareFragment(
                graphPayload,
                args.viewerUrl,
                cfg.version,
                "view"
              );
              const logShare = Console.log(JSON.stringify(share, null, 2));
              return share.exceedsBudget
                ? Console.error(
                    `Share URL fragment is ${share.bytes} bytes (> 16 KiB budget); use --out for standalone HTML.`
                  ).pipe(Effect.flatMap(() => logShare))
                : logShare;
            }
            if (args.staticGraph) {
              const viewerFile = fileURLToPath(
                new URL("./static-viewer.js", cfg.runtimeScriptUrl)
              );
              const inlineViewerJs = existsSync(viewerFile)
                ? readFileSync(viewerFile, "utf8")
                : undefined;
              const sOpts = {
                lionVersion: cfg.version,
                payload: projectArchitectureModelToGraph(parsed, args.title),
                theme: args.theme === "light" ? "light" : "dark",
                title: args.title,
              } as Record<string, unknown>;
              if (!(inlineViewerJs === undefined)) {
                sOpts.inlineViewerJs = inlineViewerJs;
              }
              const staticHtml = buildStaticGraphArtifactHtml(
                sOpts as unknown as Parameters<
                  typeof buildStaticGraphArtifactHtml
                >[0]
              );
              const sOut = Option.getOrUndefined(args.out);
              if (sOut === undefined) {
                return Console.log(staticHtml);
              }
              return Effect.tryPromise({
                catch: (cause) => new CliError.UserError({ cause }),
                try: () => writeFile(sOut, staticHtml, "utf8"),
              }).pipe(
                Effect.flatMap(() =>
                  Console.log(
                    JSON.stringify({
                      bytes: Buffer.byteLength(staticHtml, "utf8"),
                      out: sOut,
                    })
                  )
                )
              );
            }
            const extRuntime = Option.getOrUndefined(args.runtimeSrc);
            const readAssets = Effect.tryPromise({
              catch: (cause) => new CliError.UserError({ cause }),
              try: async () => {
                const css = await readFile(
                  fileURLToPath(cfg.stylesFileUrl),
                  "utf8"
                );
                const inlineJs =
                  extRuntime === undefined
                    ? await readFile(
                        fileURLToPath(cfg.runtimeScriptUrl),
                        "utf8"
                      )
                    : undefined;
                return { css, inlineJs };
              },
            });
            return readAssets.pipe(
              Effect.flatMap((assets) => {
                const descVal = Option.getOrUndefined(args.description);
                const artOpts = {
                  css: assets.css,
                  program: parsed,
                  theme: args.theme === "light" ? "light" : "dark",
                  title: args.title,
                } as Record<string, unknown>;
                if (!(descVal === undefined)) {
                  artOpts.description = descVal;
                }
                if (!(assets.inlineJs === undefined)) {
                  artOpts.inlineRuntimeJs = assets.inlineJs;
                }
                if (!(extRuntime === undefined)) {
                  artOpts.runtimeScriptUrl = extRuntime;
                }
                const html = buildPublicArtifactHtml(
                  artOpts as unknown as Parameters<
                    typeof buildPublicArtifactHtml
                  >[0]
                );
                const outPath = Option.getOrUndefined(args.out);
                if (outPath === undefined) {
                  return Console.log(html);
                }
                return Effect.tryPromise({
                  catch: (cause) => new CliError.UserError({ cause }),
                  try: () => writeFile(outPath, html, "utf8"),
                }).pipe(
                  Effect.flatMap(() =>
                    Console.log(
                      JSON.stringify({
                        bytes: Buffer.byteLength(html, "utf8"),
                        out: outPath,
                      })
                    )
                  )
                );
              })
            );
          })
        );
      }).pipe(
        Effect.mapError((cause) =>
          cause instanceof CliError.UserError
            ? cause
            : new CliError.UserError({ cause })
        )
      )
  ).pipe(
    Command.withDescription(
      "Export a Lion UI program as a standalone offline public HTML artifact or zero-server #deflate-raw share link"
    )
  );
};
