/**
 * Automated multi-package release CLI helper providing lockfile sync checks, tarball manifest verification, npm auth preflight, topological wave publishing, and async registry propagation polling.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  createProofEnvelope,
  type SigningKeyPair,
} from "@lionlang/core/logic/envelope";
import { Effect } from "effect";
import { cleanGitEnv } from "./git-env.ts";
import {
  auditLockfileWorkspaceVersions,
  collectDeclaredWorkspaceVersions,
  parseLockfileWorkspaceVersions,
} from "./lockfile-workspace-versions.ts";
import {
  buildAttestationCertEntry,
  createAndVerifyAttestationBundle,
  type SignedAttestationBundle,
  type WrittenAttestationFiles,
  writeAndCheckAttestationBundle,
} from "./proof-envelope-attestation.ts";
import {
  bumpSemver,
  classifyReleaseTagAction,
  findPackedManifestDrift,
  formatReleaseTagName,
  isRegistryPropagated,
  shouldSkipPublishedVersion,
} from "./release-kernel.ts";
import { assertKnownFlags, readArguments, table } from "./report.ts";
import { REPOSITORY } from "./sources.ts";

export interface PublicPackageInfo {
  readonly deps: readonly string[];
  readonly dir: string;
  readonly name: string;
  readonly version: string;
}

export interface ReleaseCliOptions {
  readonly attestDir?: string | undefined;
  readonly command: "status" | "verify" | "publish" | "tag";
  readonly dryRun: boolean;
  readonly fixDrift: boolean;
  readonly otp: string | undefined;
  readonly tag: boolean;
  readonly waitRegistry: boolean;
  readonly waitTimeoutSeconds: number;
}

interface ReleaseFileShip {
  readonly name?: unknown;
  readonly version?: unknown;
}

interface ReleaseFileShape {
  readonly ships?: readonly ReleaseFileShip[];
}

interface PkgJsonShape {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly name?: unknown;
  readonly private?: unknown;
  readonly version?: unknown;
}

interface RegistryPackumentShape {
  readonly "dist-tags"?: Readonly<Record<string, string>>;
  readonly versions?: Readonly<Record<string, unknown>>;
}

export const KNOWN_RELEASE_FLAGS: readonly string[] = [
  "dry-run",
  "fix-drift",
  "tag",
  "wait-registry",
];

export const KNOWN_RELEASE_OPTIONS: readonly string[] = [
  "attest",
  "otp",
  "wait-timeout",
];

export const parseReleaseArgs = (
  argv: readonly string[]
): ReleaseCliOptions => {
  const args = readArguments(argv, KNOWN_RELEASE_OPTIONS);
  assertKnownFlags("release", args, KNOWN_RELEASE_FLAGS);
  const rawCmd = args.rest[0] ?? "status";
  if (
    rawCmd !== "status" &&
    rawCmd !== "verify" &&
    rawCmd !== "publish" &&
    rawCmd !== "tag"
  ) {
    throw new Error(
      `Unknown release subcommand "${rawCmd}". Expected one of: status, verify, publish, tag`
    );
  }
  const rawTimeout = args.option("wait-timeout");
  let waitTimeoutSeconds = 300;
  if (rawTimeout !== undefined) {
    const parsed = Number.parseInt(rawTimeout, 10);
    if (Number.isNaN(parsed) || parsed < 1) {
      throw new Error(`Invalid --wait-timeout value: ${rawTimeout}`);
    }
    waitTimeoutSeconds = parsed;
  }
  return {
    attestDir: args.option("attest"),
    command: rawCmd as "status" | "verify" | "publish" | "tag",
    dryRun: args.flag("dry-run"),
    fixDrift: args.flag("fix-drift"),
    otp: args.option("otp"),
    tag: args.flag("tag"),
    waitRegistry: args.flag("wait-registry"),
    waitTimeoutSeconds,
  };
};

export const computePublishWaves = (
  packages: readonly PublicPackageInfo[]
): readonly (readonly PublicPackageInfo[])[] => {
  const byName = new Map() as Map<string, PublicPackageInfo>;
  for (const pkg of packages) {
    byName.set(pkg.name, pkg);
  }
  const published = new Set() as Set<string>;
  let remaining = packages.slice();
  const waves = [] as PublicPackageInfo[][];
  while (remaining.length > 0) {
    const ready = [] as PublicPackageInfo[];
    const nextRemaining = [] as PublicPackageInfo[];
    for (const pkg of remaining) {
      let blocked = false;
      for (const dep of pkg.deps) {
        if (byName.has(dep) && !published.has(dep)) {
          blocked = true;
        }
      }
      if (blocked) {
        nextRemaining.push(pkg);
      } else {
        ready.push(pkg);
      }
    }
    if (ready.length === 0) {
      throw new Error(
        "Circular runtime dependency among public workspace packages"
      );
    }
    ready.sort((a, b) => a.name.localeCompare(b.name));
    for (const pkg of ready) {
      published.add(pkg.name);
    }
    waves.push(ready);
    remaining = nextRemaining;
  }
  return waves;
};

export const discoverPublicPackages = (
  repoRoot: string
): readonly PublicPackageInfo[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const out = [] as PublicPackageInfo[];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const pkgPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(pkgPath)) {
      continue;
    }
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as PkgJsonShape;
    if (pkg.private === true) {
      continue;
    }
    if (typeof pkg.name !== "string" || typeof pkg.version !== "string") {
      continue;
    }
    const deps = pkg.dependencies ? Object.keys(pkg.dependencies).sort() : [];
    out.push({
      deps,
      dir: join("packages", entry.name),
      name: pkg.name as string,
      version: pkg.version as string,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
};

export const findLockfileDrift = (repoRoot: string): readonly string[] => {
  const lockPath = join(repoRoot, "bun.lock");
  if (!existsSync(lockPath)) {
    return ["bun.lock not found"];
  }
  const declared = collectDeclaredWorkspaceVersions(repoRoot);
  const lockVersions = parseLockfileWorkspaceVersions(
    readFileSync(lockPath, "utf8")
  );
  const records = auditLockfileWorkspaceVersions(declared, lockVersions);
  const errors = [] as string[];
  for (const rec of records) {
    if (rec.pkgVersion !== rec.lockfileVersion) {
      errors.push(
        `${rec.pkg}: package.json=${rec.pkgVersion} vs bun.lock=${rec.lockfileVersion}`
      );
    }
  }
  return errors;
};

export const verifyPackedTarballs = (
  repoRoot: string,
  packages: readonly PublicPackageInfo[]
): readonly string[] => {
  const wsVersions = collectDeclaredWorkspaceVersions(repoRoot);
  const tmpDir = mkdtempSync(join(tmpdir(), "lion-release-verify-"));
  const errors = [] as string[];
  try {
    for (const pkg of packages) {
      const packRes = spawnSync(
        "bun",
        ["pm", "pack", "--destination", tmpDir, "--quiet"],
        { cwd: join(repoRoot, pkg.dir), encoding: "utf8" }
      );
      if (packRes.status !== 0) {
        errors.push(
          `${pkg.name}: bun pm pack failed: ${(packRes.stderr ?? "").trim()}`
        );
        continue;
      }
      const tgzPath = (packRes.stdout ?? "").trim();
      const tarRes = spawnSync(
        "tar",
        ["-xOf", tgzPath, "package/package.json"],
        { encoding: "utf8" }
      );
      if (tarRes.status !== 0) {
        errors.push(`${pkg.name}: failed reading packed package.json`);
        continue;
      }
      const packed = JSON.parse(tarRes.stdout) as PkgJsonShape;
      const packedVer =
        typeof packed.version === "string"
          ? (packed.version as string)
          : "(missing)";
      const packedDeps = packed.dependencies ?? {};
      const drift = findPackedManifestDrift(
        pkg.name,
        pkg.version,
        packedVer,
        packedDeps,
        wsVersions
      );
      for (const msg of drift) {
        errors.push(msg);
      }
    }
  } catch (err) {
    rmSync(tmpDir, { force: true, recursive: true });
    throw err;
  }
  rmSync(tmpDir, { force: true, recursive: true });
  return errors;
};

export const checkNpmAuth = (repoRoot: string): string | undefined => {
  const res = spawnSync("bun", ["pm", "whoami"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    return undefined;
  }
  const user = (res.stdout ?? "").trim();
  return user.length > 0 ? user : undefined;
};

export const fetchLiveLatestVersion = async (
  pkgName: string
): Promise<string> => {
  const url = `https://registry.npmjs.org/${pkgName}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      return "";
    }
    const data = (await resp.json()) as RegistryPackumentShape;
    const tags = data["dist-tags"];
    return tags && typeof tags["latest"] === "string"
      ? (tags["latest"] as string)
      : "";
  } catch (err) {
    return "";
  }
};

export const fetchLivePublishedVersions = async (
  pkgName: string
): Promise<readonly string[]> => {
  const url = `https://registry.npmjs.org/${pkgName}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      return [];
    }
    const data = (await resp.json()) as RegistryPackumentShape;
    const vers = data.versions;
    return vers ? Object.keys(vers) : [];
  } catch (err) {
    return [];
  }
};

export const waitForRegistryPropagation = async (
  packages: readonly PublicPackageInfo[],
  timeoutSeconds: number
): Promise<readonly string[]> => {
  const deadline = Date.now() + timeoutSeconds * 1000;
  let pending = packages.slice();
  while (pending.length > 0 && Date.now() < deadline) {
    const stillPending = [] as PublicPackageInfo[];
    for (const pkg of pending) {
      const live = await fetchLiveLatestVersion(pkg.name);
      if (!isRegistryPropagated(live, pkg.version)) {
        stillPending.push(pkg);
      }
    }
    pending = stillPending;
    if (pending.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  return pending.map((p) => `${p.name}@${p.version}`);
};

/** Finds the git commit that introduced the history/releases/*.json file shipping (pkgName, version), or empty string if none exists. */
export const findReleaseCommitForPackage = (
  repoRoot: string,
  pkgName: string,
  version: string
): string => {
  const relDir = join(repoRoot, "history/releases");
  if (!existsSync(relDir)) {
    return "";
  }
  const files = readdirSync(relDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse();
  for (const file of files) {
    let parsed = undefined as ReleaseFileShape | undefined;
    try {
      parsed = JSON.parse(
        readFileSync(join(relDir, file), "utf8")
      ) as ReleaseFileShape;
    } catch (err) {
      continue;
    }
    const ships = parsed.ships ?? [];
    const matches = ships.some(
      (item) => item.name === pkgName && item.version === version
    );
    if (!matches) {
      continue;
    }
    const relPath = `history/releases/${file}`;
    const res = spawnSync(
      "git",
      ["log", "-1", "--diff-filter=A", "--format=%H", "--", relPath],
      { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
    );
    const sha = (res.stdout ?? "").trim();
    if (res.status === 0 && sha.length > 0) {
      return sha;
    }
    const fallback = spawnSync(
      "git",
      ["log", "-1", "--format=%H", "--", relPath],
      { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
    );
    const fbSha = (fallback.stdout ?? "").trim();
    if (fallback.status === 0 && fbSha.length > 0) {
      return fbSha;
    }
  }
  return "";
};

/** Returns the commit SHA pointed to by git tag `tagName`, or empty string when the tag does not exist. */
export const getExistingTagCommit = (
  repoRoot: string,
  tagName: string
): string => {
  const res = spawnSync(
    "git",
    ["rev-parse", "--verify", `refs/tags/${tagName}^{commit}`],
    { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  if (res.status !== 0) {
    return "";
  }
  return (res.stdout ?? "").trim();
};

/** Audits and applies npm-gated annotated release tags bound strictly to each package's history/releases/*.json commit. */
export const runReleaseTagging = async (
  repoRoot: string,
  packages: readonly PublicPackageInfo[],
  dryRun: boolean,
  fixDrift: boolean
): Promise<boolean> => {
  const rows = [
    ["tag", "npm live", "release commit", "existing tag", "action"],
  ] as string[][];
  let ok = true;
  for (const pkg of packages) {
    const tagName = formatReleaseTagName(pkg.name, pkg.version);
    const liveVersions = await fetchLivePublishedVersions(pkg.name);
    const isLive = shouldSkipPublishedVersion(liveVersions, pkg.version);
    const relCommit = findReleaseCommitForPackage(
      repoRoot,
      pkg.name,
      pkg.version
    );
    const existingCommit = getExistingTagCommit(repoRoot, tagName);
    const action = classifyReleaseTagAction(
      pkg.name,
      pkg.version,
      liveVersions,
      existingCommit,
      relCommit
    );
    rows.push([
      tagName,
      isLive ? "yes" : "no",
      relCommit.length > 0 ? relCommit.slice(0, 8) : "(none)",
      existingCommit.length > 0 ? existingCommit.slice(0, 8) : "(none)",
      action,
    ]);
    if (action === "create-tag" && !dryRun) {
      const tagRes = spawnSync(
        "git",
        ["tag", "-a", tagName, "-m", `Release ${tagName}`, relCommit],
        { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
      );
      if (tagRes.status !== 0) {
        console.error(`Failed to create tag ${tagName}: ${tagRes.stderr}`);
        ok = false;
      }
    }
    if (action === "repoint-drifted-tag") {
      if (fixDrift && !dryRun) {
        const fixRes = spawnSync(
          "git",
          ["tag", "-f", "-a", tagName, "-m", `Release ${tagName}`, relCommit],
          { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
        );
        if (fixRes.status !== 0) {
          console.error(
            `Failed to repoint drifted tag ${tagName}: ${fixRes.stderr}`
          );
          ok = false;
        }
      } else if (!dryRun) {
        console.error(
          `Drifted tag ${tagName} points at ${existingCommit.slice(0, 8)} instead of release commit ${relCommit.slice(0, 8)} (re-run with --fix-drift to repair).`
        );
        ok = false;
      }
    }
  }
  console.log(table(rows));
  return ok;
};

export const runReleaseCli = async (
  options: ReleaseCliOptions,
  repoRoot: string = REPOSITORY
): Promise<void> => {
  const packages = discoverPublicPackages(repoRoot);
  const waves = computePublishWaves(packages);
  const lockDrift = findLockfileDrift(repoRoot);
  if (options.command === "status") {
    const rows = [
      ["package", "version", "next patch", "dir", "publish wave"],
    ] as string[][];
    for (const pkg of packages) {
      let waveIdx = 0;
      for (const w of waves) {
        if (w.some((item) => item.name === pkg.name)) {
          break;
        }
        waveIdx += 1;
      }
      const verParts = pkg.version.split(".");
      const maj = Number.parseInt(verParts[0] ?? "0", 10);
      const min = Number.parseInt(verParts[1] ?? "0", 10);
      const pat = Number.parseInt(verParts[2] ?? "0", 10);
      const nextPatch =
        Number.isFinite(maj) && Number.isFinite(min) && Number.isFinite(pat)
          ? bumpSemver(maj, min, pat, "patch")
          : "";
      rows.push([
        pkg.name,
        pkg.version,
        nextPatch,
        pkg.dir,
        `wave ${String(waveIdx)}`,
      ]);
    }
    console.log(table(rows));
    if (lockDrift.length > 0) {
      console.log(`\nbun.lock drift:\n  ${lockDrift.join("\n  ")}`);
    } else {
      console.log("\nbun.lock workspace versions: in sync");
    }
    const user = checkNpmAuth(repoRoot);
    console.log(
      user
        ? `npm auth: logged in as ${user}`
        : "npm auth: NOT authenticated (run `npm login` before publishing)"
    );
    return undefined;
  }
  if (options.command === "tag") {
    const tagOk = await runReleaseTagging(
      repoRoot,
      packages,
      options.dryRun,
      options.fixDrift
    );
    if (!tagOk) {
      process.exitCode = 1;
    }
    return undefined;
  }
  if (lockDrift.length > 0) {
    console.error(
      `bun.lock workspace version drift detected (run \`bun install --lockfile-only\`):\n  ${lockDrift.join("\n  ")}`
    );
    process.exitCode = 1;
    return undefined;
  }
  const tarballErrors = verifyPackedTarballs(repoRoot, packages);
  if (tarballErrors.length > 0) {
    console.error(
      `Packed tarball manifest errors:\n  ${tarballErrors.join("\n  ")}`
    );
    process.exitCode = 1;
    return undefined;
  }
  if (options.command === "verify") {
    console.log(
      `Release verify PASSED (${String(packages.length)} public packages packed and verified cleanly, bun.lock in sync).`
    );
    if (options.attestDir !== undefined) {
      const att = await Effect.runPromise(
        createReleaseProofEnvelope(packages, lockDrift, tarballErrors, {
          writeDir: options.attestDir,
        })
      );
      if (!att.bundle.ok) {
        process.exitCode = 1;
      }
      console.log(
        `Release Ed25519 ProofEnvelope & lion check-certificate: ${att.bundle.gateVerdict} (mode=${att.bundle.signingMode})`
      );
    }
    return undefined;
  }
  if (!options.dryRun) {
    const user = checkNpmAuth(repoRoot);
    if (!user) {
      console.error(
        "npm auth check failed (`bun pm whoami` returned unauthorized). Run `npm login` first."
      );
      process.exitCode = 1;
      return undefined;
    }
    console.log(`Authenticated to npm as ${user}`);
  }
  let waveIndex = 0;
  for (const wave of waves) {
    console.log(
      `\nPublishing wave ${String(waveIndex)}: ${(wave.map((p) => `${p.name}@${p.version}`)).join(", ")}`
    );
    for (const pkg of wave) {
      const liveVersions = await fetchLivePublishedVersions(pkg.name);
      if (shouldSkipPublishedVersion(liveVersions, pkg.version)) {
        console.log(
          `Skipping ${pkg.name}@${pkg.version} (already published on npm)`
        );
        continue;
      }
      const pubArgs = ["publish", "--access", "public"] as string[];
      if (options.dryRun) {
        pubArgs.push("--dry-run");
      }
      if (options.otp) {
        pubArgs.push("--otp");
        pubArgs.push(options.otp);
      }
      const pubRes = spawnSync("bun", pubArgs, {
        cwd: join(repoRoot, pkg.dir),
        stdio: "inherit",
      });
      if (pubRes.status !== 0) {
        console.error(`bun publish failed for ${pkg.name}@${pkg.version}`);
        process.exitCode = 1;
        return undefined;
      }
    }
    waveIndex += 1;
  }
  if (options.waitRegistry && !options.dryRun) {
    console.log("\nWaiting for npm registry propagation...");
    const unpropagated = await waitForRegistryPropagation(
      packages,
      options.waitTimeoutSeconds
    );
    if (unpropagated.length > 0) {
      console.error(
        `Timed out waiting for npm propagation: ${unpropagated.join(", ")}`
      );
      process.exitCode = 1;
      return undefined;
    }
    console.log("All published packages verified live on npm registry.");
    if (options.tag) {
      console.log(
        "\nTagging confirmed npm releases at their history/releases commits..."
      );
      const tagOk = await runReleaseTagging(
        repoRoot,
        packages,
        false,
        options.fixDrift
      );
      if (!tagOk) {
        process.exitCode = 1;
      }
    }
  }
};

/** Creates and verifies a signed Ed25519 ProofEnvelope and lion check-certificate release certificate over discovered public packages, lockfile sync, and packed tarballs using ephemeral or env signing keys. */
export const createReleaseProofEnvelope = (
  packages: readonly PublicPackageInfo[],
  lockDrift: readonly string[],
  tarballErrors: readonly string[],
  options: {
    readonly issuer?: string;
    readonly keyPair?: SigningKeyPair;
    readonly writeDir?: string;
  } = {}
): Effect.Effect<
  {
    readonly bundle: SignedAttestationBundle;
    readonly written?: WrittenAttestationFiles;
  },
  unknown
> => {
  return Effect.gen(function* () {
    const db = new LogicDatabase();
    const ok = lockDrift.length === 0 && tarballErrors.length === 0;
    const summary = {
      lockDriftCount: lockDrift.length,
      ok,
      packages: packages.map((p) => ({ name: p.name, version: p.version })),
      tarballErrorCount: tarballErrors.length,
    };
    const entry = yield* buildAttestationCertEntry(
      "release-verify",
      summary,
      ok ? "proven" : "failed"
    );
    const previewEnvelope = yield* createProofEnvelope({
      database: db,
      issuer: options.issuer ?? "lion-release",
      query: ["release_verify"],
      result: summary,
    });
    const bundle = yield* createAndVerifyAttestationBundle({
      artifactPayload: summary,
      database: db,
      entries: [entry],
      issuer: options.issuer ?? "lion-release",
      ...(options.keyPair === undefined ? {} : { keyPair: options.keyPair }),
      kind: "release",
      meta: { previewHash: previewEnvelope.payloadHash },
      query: ["release_verify"],
      result: summary,
    });
    if (options.writeDir !== undefined) {
      return {
        bundle,
        written: writeAndCheckAttestationBundle(
          options.writeDir,
          "release-attestation",
          bundle
        ),
      };
    }
    return { bundle };
  });
};
