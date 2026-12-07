// Generated from specs/cli/ui-commands.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI subcommands for formal UI/UX verification, skill calibration, and proof-gated React/HTML code generation (`lion ui verify|compile|calibrate`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { basename, extname, join as joinPath, resolve as resolveFsPath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRexCallbackProgram, classifyLoopbackHttpAdmission, createOsc7501Reporter, createOsc7577Reporter, isCrossSiteFetchMetadata, isExactLoopbackHostHeader, isSameLoopbackOrigin, LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_BODY_BYTES, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS, loopbackAdmissionStatusCode, openInRexBrowser, runRexCliAction, startRexBridge } from "@lionlang/rex";
import { isLoopbackHost } from "./admission.ts";
import { compileToHtml, compileToReact } from "@lionlang/ui/compile";
import { applySkillsToSpec, BUILTIN_SKILLS, calibrateSkills, type CalibrationExamples, type UiUxSkill } from "@lionlang/ui/skills";
import { uiTreeToSpec, type UiUxSpec, type UiUxVerificationResult, verifyUiProgram, verifyUiUx } from "@lionlang/ui/verify";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import { isSafeStaticCandidate, replMimeType, typesafeProxyMethod } from "./repl-server-kernel.ts";

const specArg = (Argument.String("spec")).pipe(Argument.withDescription("Path to a Lion UI program (.json) or a formal UiUxSpec (.json)"));

const skillsFlag = (Flag.String("skill")).pipe(Flag.withDescription("Built-in skill id (unified-craft, anthropic-frontend-design, emil-design-eng, ui-ux-pro-max, impeccable, wcag-aa, wcag-aaa, nielsen-heuristics, responsive-layout, editorial-craft) or path to a skill JSON file (comma-separated)"), Flag.optional);

const signFlag = (Flag.Boolean("sign")).pipe(Flag.withDefault(false), Flag.withDescription("Sign the verification verdict with a fresh Ed25519 ProofEnvelope"));

const targetFlag = (Flag.String("target")).pipe(Flag.withDefault("react"), Flag.withDescription("Compilation target: react, html (static), or lion-artifact (live Lion runtime)"));

const outDirFlag = (Flag.String("out-dir")).pipe(Flag.withDescription("Directory to write compiled files into"), Flag.optional);

const componentNameFlag = (Flag.String("component")).pipe(Flag.withDescription("React component name (defaults to PascalCase spec id)"), Flag.optional);

const suiteArg = (Argument.String("suite")).pipe(Argument.withDescription("Path to a calibration JSON file containing { skills?: string[] | UiUxSkill[], good: UiUxSpec[], bad: BadUiExample[] }"));

const LEADING_SLASHES_RE = /^\/+/;

export const rexCommandFlags = { "action": (Argument.String("action")).pipe(Argument.withDefault("status")), "bridgeUrl": (Flag.String("bridge-url")).pipe(Flag.withDefault("http://127.0.0.1:3000/?rex=1")), "config": (Flag.String("config")).pipe(Flag.optional), "host": (Flag.String("host")).pipe(Flag.withDefault("127.0.0.1")), "port": (Flag.Int("port")).pipe(Flag.withDefault(4177)), "server": (Flag.String("server")).pipe(Flag.optional), "skipReload": (Flag.Boolean("skip-reload")).pipe(Flag.withDefault(false)) };

export const runRexSubcommand = Effect.fn((function* (params: {
  readonly action: string;
  readonly bridgeUrl: string;
  readonly config: Option.Option<string>;
  readonly host: string;
  readonly port: number;
  readonly server: Option.Option<string>;
  readonly skipReload: boolean;
}) {
  const configPath = Option.getOrUndefined(params.config);
  const serverOpt = Option.getOrUndefined(params.server);
  const res = yield* Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (() => runRexCliAction({ "action": params.action, "bridgeUrl": params.bridgeUrl, ...((configPath ? { configPath } : {  })), "host": params.host, "port": params.port, ...((serverOpt ? { "server": serverOpt } : {  })), "skipReload": params.skipReload })) });
  yield* Console.log(res.output);
  if (res.keepAlive) {
    {
      return yield* Effect.never;
    }
  }
}));

const isUiUxSpec = (value: unknown): value is UiUxSpec =>
  (((((((typeof value) === "object") && (value !== null)) && !(Array.isArray(value))) && ((typeof ((value as { id?: unknown })).id) === "string")) && ((typeof ((value as { tokens?: unknown })).tokens) === "object")) && (((value as { tokens?: unknown })).tokens !== null)) && Array.isArray(((value as { views?: unknown })).views);

const readJsonFile = <T>(path: string): Effect.Effect<T, CliError.UserError> =>
  Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ "cause": new Error(`Failed to read JSON file ${path}: ${cause instanceof Error ? cause.message : String(cause)}`) })), "try": (async () => JSON.parse((await readFile(path, "utf8"))) as T) });

const resolveSkills = (names: readonly string[]): Effect.Effect<readonly UiUxSkill[], CliError.UserError> =>
  Effect.gen(function* () {
  const out = [] as UiUxSkill[];
  for (const raw of names) {
    {
      for (const token of ((raw.split(",")).map(((s) => s.trim()))).filter(Boolean)) {
        {
          const builtin = BUILTIN_SKILLS[token];
          if (builtin) {
            {
              out.push(builtin);
            }
          } else {
            {
              out.push((yield* readJsonFile<UiUxSkill>(token)));
            }
          }
        }
      }
    }
  }
  return out;
});

const proxyTypesafeRequest = async (req: http.IncomingMessage, res: http.ServerResponse, rawUrl: string): Promise<void> => {
  const routePath = (rawUrl.slice(("/api/typesafe/").length)).replace(LEADING_SLASHES_RE, "");
  const method = typesafeProxyMethod(routePath);
  const auth = req.headers.authorization;
  if (!(method)) {
    {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end("{\"error\":\"Unknown TypeSafe API route.\"}");
      return;
    }
  }
  if (req.method !== method) {
    {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ "error": `Expected ${method}.` }));
      return;
    }
  }
  if (!(auth)) {
    {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end("{\"error\":\"A TypeSafe API key is required.\"}");
      return;
    }
  }
  try {
    {
      const chunks = [] as Buffer[];
      let totalBytes: number = 0;
      for await (const c of req) {
        {
          const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
          totalBytes += buf.byteLength;
          if (totalBytes > LOOPBACK_HTTP_MAX_BODY_BYTES) {
            {
              res.writeHead(413, { "Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" });
              res.end("{\"error\":\"Request body exceeds 256 KB limit.\"}");
              return;
            }
          }
          chunks.push(buf);
        }
      }
      const headers = new Headers({ "Accept": "application/json", "Authorization": auth });
      if ((typeof req.headers["content-type"]) === "string") {
        {
          headers.set("Content-Type", req.headers["content-type"]);
        }
      }
      const upstream = await fetch(`https://api.typesafe.ai/${routePath}`, { ...((method === "POST" ? { "body": (Buffer.concat(chunks)).toString("utf8") } : {  })), headers, method });
      res.writeHead(upstream.status, { "Cache-Control": "no-store", "Content-Type": (upstream.headers.get("content-type") ?? "application/json") });
      res.end(Buffer.from((await upstream.arrayBuffer())));
    }
  } catch (_err) {
    {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end("{\"error\":\"The TypeSafe API could not be reached.\"}");
    }
  }
};

export const serveBuiltRepl = async (replDirUrl: URL, hostName: string, portNum: number): Promise<http.Server> => {
  const rootDir = resolveFsPath(fileURLToPath(replDirUrl));
  const isLoopbackBind = isLoopbackHost(hostName);
  let boundPort: number = portNum;
  const server = http.createServer((async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (isLoopbackBind) {
    {
      const hostHdr = (typeof req.headers.host) === "string" ? req.headers.host : "";
      const originHdr = (typeof req.headers.origin) === "string" ? req.headers.origin : "";
      const secFetchSite = (typeof req.headers["sec-fetch-site"]) === "string" ? (req.headers["sec-fetch-site"] as string) : "";
      const hostOk = isExactLoopbackHostHeader(hostHdr, boundPort);
      const crossSite = isCrossSiteFetchMetadata(secFetchSite);
      const hasOrigin = (originHdr.trim()).length > 0;
      const originSame = hasOrigin && isSameLoopbackOrigin(originHdr, boundPort);
      const verdict = classifyLoopbackHttpAdmission(hostOk, crossSite, hasOrigin, originSame, false, false, true);
      if (verdict !== "admit") {
        {
          res.writeHead(loopbackAdmissionStatusCode(verdict), { "Cache-Control": "no-store", "Content-Type": "application/json" });
          res.end(JSON.stringify({ "error": verdict }));
          return;
        }
      }
    }
  }
  const rawUrl = (((req.url ?? "/")).split("?"))[0] ?? "/";
  if (rawUrl.startsWith("/api/typesafe/")) {
    {
      await proxyTypesafeRequest(req, res, rawUrl);
      return;
    }
  }
  const candidate = resolveFsPath(rootDir, (rawUrl === "/" ? "index.html" : rawUrl.replace(LEADING_SLASHES_RE, "")));
  if (!(isSafeStaticCandidate(candidate, rootDir, sep))) {
    {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
  }
  try {
    {
      const data = await readFile(candidate);
      res.writeHead(200, { "Content-Type": replMimeType(extname(candidate)) });
      res.end(data);
    }
  } catch (_err) {
    {
      try {
        {
          const fallback = await readFile(resolveFsPath(rootDir, "index.html"));
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(fallback);
        }
      } catch (_err) {
        {
          if (!(res.headersSent)) {
            {
              res.writeHead(404);
            }
          }
          res.end("Not found");
        }
      }
    }
  }
}));
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
  await new Promise<void>(((ok, err) => {
  server.once("error", err);
  return server.listen(portNum, hostName, (() => ok()));
}));
  const addr = server.address();
  if ((addr !== null) && ((typeof addr) === "object")) {
    boundPort = addr.port;
  }
  return server;
};

export const reportServeOsc = (url: string, storeSpec: string | undefined, host: string, port: number): void => {
  (createOsc7501Reporter({ "app": "lion-serve" })).report({ "msg": `Serving ${url}`, "state": "idle" });
  if ((storeSpec !== undefined) && process.env.OSC7577_TOKEN) {
    {
      (createOsc7577Reporter()).reportResume(["lion", "serve", "--store", storeSpec, "--host", host, "--port", String(port)], process.cwd());
    }
  }
};

export const buildRexCallbackCommit = (requestId: string, body: Readonly<Record<string, unknown>>): unknown => {
  const blockId = ((typeof body.block_id) === "string") && (body.block_id.length > 0) ? body.block_id : (process.env.REX_BLOCK ?? "");
  return buildRexCallbackProgram(`cb-${requestId}`, ((typeof body.session_id) === "string" ? body.session_id : ""), blockId, (((typeof body.source) === "string") && (body.source.length > 0) ? body.source : "ui"), JSON.stringify((body.payload ?? {  })), Date.now());
};

const verifyCommand = (Command.make("verify", { "sign": signFlag, "skill": skillsFlag, "spec": specArg }, Effect.fnUntraced((function* (__p0) {
  const sign = __p0.sign;
  const skill = __p0.skill;
  const specPath = __p0.spec;
  const rawInput = yield* readJsonFile<unknown>(specPath);
  const skills = Option.isSome(skill) ? (yield* resolveSkills([skill.value])) : [];
  let result: UiUxVerificationResult;
  if (isUiUxSpec(rawInput)) {
    {
      const effective = skills.length > 0 ? applySkillsToSpec(rawInput, skills) : rawInput;
      result = yield* verifyUiUx(effective, { sign });
    }
  } else {
    {
      const id = basename(specPath, ".json");
      const evaluated = yield* verifyUiProgram(rawInput, { id, "sign": (skills.length === 0 ? sign : false), "title": id });
      result = skills.length > 0 ? (yield* verifyUiUx(applySkillsToSpec(uiTreeToSpec(evaluated.tree, { id, "title": id }), skills), { sign })) : evaluated.verification;
    }
  }
  yield* Console.log(JSON.stringify(result, null, 2));
  if (!(result.hardPassed)) {
    {
      return yield* Effect.fail(new CliError.UserError({ "cause": new Error(`UI/UX formal verification failed for "${result.specId}" (${result.violations.length} violation(s)).`) }));
    }
  }
}), Effect.mapError(((cause) => cause instanceof CliError.UserError ? cause : new CliError.UserError({ cause })))))).pipe(Command.withDescription("Formally verify an interpreted Lion UI program or UiUxSpec (Datalog a11y/craft/tokens/IA, symbolic SMT layout, and TLA+ flow proofs)"));

const compileCommand = (Command.make("compile", { "component": componentNameFlag, "outDir": outDirFlag, "sign": signFlag, "skill": skillsFlag, "spec": specArg, "target": targetFlag }, Effect.fnUntraced((function* (__p0) {
  const component = __p0.component;
  const outDir = __p0.outDir;
  const sign = __p0.sign;
  const skill = __p0.skill;
  const specPath = __p0.spec;
  const target = __p0.target;
  const rawSpec = yield* readJsonFile<UiUxSpec>(specPath);
  const skills = Option.isSome(skill) ? (yield* resolveSkills([skill.value])) : [];
  if (target === "react") {
    {
      const compiled = yield* compileToReact(rawSpec, { ...((Option.isSome(component) ? { "componentName": component.value } : {  })), sign, skills });
      if (Option.isSome(outDir)) {
        {
          const dir = outDir.value;
          yield* Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (async () => {
  await mkdir(dir, { "recursive": true });
  await writeFile(joinPath(dir, `${compiled.componentName}.tsx`), compiled.tsx, "utf8");
  await writeFile(joinPath(dir, `${compiled.componentName}.css`), compiled.css, "utf8");
  return await writeFile(joinPath(dir, `${compiled.componentName}.proof.json`), compiled.manifestJson, "utf8");
}) });
          yield* Console.log(JSON.stringify({ "componentName": compiled.componentName, "files": [joinPath(dir, `${compiled.componentName}.tsx`), joinPath(dir, `${compiled.componentName}.css`), joinPath(dir, `${compiled.componentName}.proof.json`)], "hardPassed": compiled.verification.hardPassed }));
          return;
        }
      }
      yield* Console.log(JSON.stringify({ "componentName": compiled.componentName, "css": compiled.css, "hardPassed": compiled.verification.hardPassed, "tsx": compiled.tsx }, null, 2));
      return;
    }
  }
  if ((target === "html") || (target === "lion-artifact")) {
    {
      const compiled = yield* compileToHtml(rawSpec, { "mode": (target === "lion-artifact" ? "lion-runtime" : "static"), sign, skills });
      if (Option.isSome(outDir)) {
        {
          const dir = outDir.value;
          const htmlFile = joinPath(dir, `${rawSpec.id}.html`);
          const proofFile = joinPath(dir, `${rawSpec.id}.proof.json`);
          yield* Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (async () => {
  await mkdir(dir, { "recursive": true });
  await writeFile(htmlFile, compiled.html, "utf8");
  return await writeFile(proofFile, compiled.manifestJson, "utf8");
}) });
          yield* Console.log(JSON.stringify({ "files": [htmlFile, proofFile], "hardPassed": compiled.verification.hardPassed, "mode": compiled.mode }));
          return;
        }
      }
      yield* Console.log(compiled.html);
      return;
    }
  }
  return yield* Effect.fail(new CliError.UserError({ "cause": new Error(`Unknown --target "${target}". Expected "react", "html", or "lion-artifact".`) }));
}), Effect.mapError(((cause) => cause instanceof CliError.UserError ? cause : new CliError.UserError({ cause })))))).pipe(Command.withDescription("Proof-gated compilation of a verified Lion UiUxSpec to React TSX+CSS or standalone HTML"));

const calibrateCommand = (Command.make("calibrate", { "skill": skillsFlag, "suite": suiteArg }, Effect.fnUntraced((function* (__p0) {
  const skill = __p0.skill;
  const suitePath = __p0.suite;
  const payload = yield* readJsonFile<CalibrationExamples & {
          readonly skills?: readonly (string | UiUxSkill)[];
        }>(suitePath);
  const fromFlag = Option.isSome(skill) ? (yield* resolveSkills([skill.value])) : [];
  const fromFile = [] as UiUxSkill[];
  for (const item of payload.skills ?? []) {
    {
      if ((typeof item) === "string") {
        {
          fromFile.push(...((yield* resolveSkills([item]))));
        }
      } else {
        {
          fromFile.push(item);
        }
      }
    }
  }
  const skills = [...(fromFile), ...(fromFlag)];
  const report = yield* calibrateSkills(skills, { "bad": (payload.bad ?? []), "good": (payload.good ?? []) });
  yield* Console.log(JSON.stringify(report, null, 2));
  if (!(report.calibrated)) {
    {
      return yield* Effect.fail(new CliError.UserError({ "cause": new Error(`Skill calibration failed: ${report.failures.length} failure(s), consistent=${report.consistency.consistent}.`) }));
    }
  }
}), Effect.mapError(((cause) => cause instanceof CliError.UserError ? cause : new CliError.UserError({ cause })))))).pipe(Command.withDescription("Check multi-skill SMT consistency and calibrate skills against labeled good & bad UI examples"));

export const uiCommand = (Command.make("ui")).pipe(Command.withSubcommands([verifyCommand, compileCommand, calibrateCommand]), Command.withDescription("Formally verify, calibrate, and proof-gate compile Lion UI/UX specifications"));

export const launchBuiltRepl = Effect.fn((function* (params: {
  readonly host: string;
  readonly open: boolean;
  readonly port: number;
  readonly replDirUrl: URL;
  readonly rex: boolean;
}) {
  const __d0 = params;
  const host = __d0.host;
  const open = __d0.open;
  const port = __d0.port;
  const replDirUrl = __d0.replDirUrl;
  const rex = __d0.rex || Boolean(process.env.REX_BLOCK) || Boolean(process.env.REX_SERVER);
  if ((port < 1) || (port > 65_535)) {
    {
      return yield* new CliError.UserError({ "cause": new Error("Port must be between 1 and 65535.") });
    }
  }
  const osc7501 = createOsc7501Reporter({ "app": "lion-repl" });
  osc7501.report({ "msg": `Starting REPL on ${host}:${port}`, "state": "working" });
  yield* Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (() => serveBuiltRepl(replDirUrl, host, port)) });
  let editorUrl = `http://${host}:${port}`;
  if (rex) {
    {
      const bridge = yield* Effect.tryPromise({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (() => startRexBridge({ "seedDemoIfNoServer": true, "streamEvents": true })) });
      const qs = new URLSearchParams({ "rex": "1", "rexBridge": bridge.url, "rexToken": bridge.authToken });
      editorUrl = `${editorUrl}/?${qs.toString()}`;
      yield* Console.log(`Lion Rex bridge: ${bridge.url}`);
    }
  }
  osc7501.report({ "msg": `Serving ${editorUrl}`, "state": "idle" });
  if (process.env.OSC7577_TOKEN) {
    {
      (createOsc7577Reporter()).reportResume(["lion", "repl", "--host", host, "--port", String(port), ...((rex ? ["--rex"] : []))], process.cwd());
    }
  }
  yield* Console.log(`Lion graph editor: ${editorUrl}`);
  if (open) {
    {
      yield* Effect.try({ "catch": ((cause) => new CliError.UserError({ cause })), "try": (() => openInRexBrowser(editorUrl)) });
    }
  }
  return yield* Effect.never;
}));
