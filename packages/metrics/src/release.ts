// Generated from specs/metrics/release-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Automated multi-package release CLI helper providing lockfile sync checks, tarball manifest verification, npm auth preflight, topological wave publishing, and async registry propagation polling.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditLockfileWorkspaceVersions, collectDeclaredWorkspaceVersions, parseLockfileWorkspaceVersions } from "./policy/lockfile-workspace-version-sync.ts";
import { findPackedManifestDrift, isRegistryPropagated, shouldSkipPublishedVersion } from "./release-kernel.ts";
import { assertKnownFlags, readArguments, table } from "./report.ts";
import { REPOSITORY } from "./sources.ts";

export interface PublicPackageInfo {
  readonly deps: readonly string[];
  readonly dir: string;
  readonly name: string;
  readonly version: string;
}

export interface ReleaseCliOptions {
  readonly command: "status" | "verify" | "publish";
  readonly dryRun: boolean;
  readonly otp: string | undefined;
  readonly waitRegistry: boolean;
  readonly waitTimeoutSeconds: number;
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

export const KNOWN_RELEASE_FLAGS: readonly string[] = ["dry-run", "wait-registry"];

export const KNOWN_RELEASE_OPTIONS: readonly string[] = ["otp", "wait-timeout"];

export const parseReleaseArgs = (argv: readonly string[]): ReleaseCliOptions => {
  const args = readArguments(argv, KNOWN_RELEASE_OPTIONS);
  assertKnownFlags("release", args, KNOWN_RELEASE_FLAGS);
  const rawCmd = args.rest[0] ?? "status";
  if ((rawCmd !== "status") && (rawCmd !== "verify") && (rawCmd !== "publish")) {
    throw new Error(`Unknown release subcommand "${rawCmd}". Expected one of: status, verify, publish`);
  }
  const rawTimeout = args.option("wait-timeout");
  let waitTimeoutSeconds = 300;
  if (rawTimeout !== undefined) {
    {
      const parsed = Number.parseInt(rawTimeout, 10);
      if (Number.isNaN(parsed) || (parsed < 1)) {
        throw new Error(`Invalid --wait-timeout value: ${rawTimeout}`);
      }
      waitTimeoutSeconds = parsed;
    }
  }
  return { "command": (rawCmd as "status" | "verify" | "publish"), "dryRun": args.flag("dry-run"), "otp": args.option("otp"), "waitRegistry": args.flag("wait-registry"), waitTimeoutSeconds };
};

export const computePublishWaves = (packages: readonly PublicPackageInfo[]): readonly (readonly PublicPackageInfo[])[] => {
  const byName = new Map() as Map<string, PublicPackageInfo>;
  for (const pkg of packages) {
    byName.set(pkg.name, pkg);
  }
  const published = new Set() as Set<string>;
  let remaining = packages.slice();
  const waves = [] as PublicPackageInfo[][];
  while (remaining.length > 0) {
    {
      const ready = [] as PublicPackageInfo[];
      const nextRemaining = [] as PublicPackageInfo[];
      for (const pkg of remaining) {
        {
          let blocked = false;
          for (const dep of pkg.deps) {
            if (byName.has(dep) && !(published.has(dep))) {
              blocked = true;
            }
          }
          if (blocked) {
            nextRemaining.push(pkg);
          } else {
            ready.push(pkg);
          }
        }
      }
      if (ready.length === 0) {
        throw new Error("Circular runtime dependency among public workspace packages");
      }
      ready.sort(((a, b) => a.name.localeCompare(b.name)));
      for (const pkg of ready) {
        published.add(pkg.name);
      }
      waves.push(ready);
      remaining = nextRemaining;
    }
  }
  return waves;
};

export const discoverPublicPackages = (repoRoot: string): readonly PublicPackageInfo[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return [];
  }
  const out = [] as PublicPackageInfo[];
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (!(existsSync(pkgPath))) {
        continue;
      }
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as PkgJsonShape;
      if (pkg.private === true) {
        continue;
      }
      if (((typeof pkg.name) !== "string") || ((typeof pkg.version) !== "string")) {
        continue;
      }
      const deps = pkg.dependencies ? (Object.keys(pkg.dependencies)).sort() : [];
      out.push({ deps, "dir": join("packages", entry.name), "name": (pkg.name as string), "version": (pkg.version as string) });
    }
  }
  out.sort(((a, b) => a.name.localeCompare(b.name)));
  return out;
};

export const findLockfileDrift = (repoRoot: string): readonly string[] => {
  const lockPath = join(repoRoot, "bun.lock");
  if (!(existsSync(lockPath))) {
    return ["bun.lock not found"];
  }
  const declared = collectDeclaredWorkspaceVersions(repoRoot);
  const lockVersions = parseLockfileWorkspaceVersions(readFileSync(lockPath, "utf8"));
  const records = auditLockfileWorkspaceVersions(declared, lockVersions);
  const errors = [] as string[];
  for (const rec of records) {
    if (rec.pkgVersion !== rec.lockfileVersion) {
      errors.push(`${rec.pkg}: package.json=${rec.pkgVersion} vs bun.lock=${rec.lockfileVersion}`);
    }
  }
  return errors;
};

export const verifyPackedTarballs = (repoRoot: string, packages: readonly PublicPackageInfo[]): readonly string[] => {
  const wsVersions = collectDeclaredWorkspaceVersions(repoRoot);
  const tmpDir = mkdtempSync(join(tmpdir(), "lion-release-verify-"));
  const errors = [] as string[];
  try {
    for (const pkg of packages) {
      {
        const packRes = spawnSync("bun", ["pm", "pack", "--destination", tmpDir, "--quiet"], { "cwd": join(repoRoot, pkg.dir), "encoding": "utf8" });
        if (packRes.status !== 0) {
          {
            errors.push(`${pkg.name}: bun pm pack failed: ${((packRes.stderr ?? "")).trim()}`);
            continue;
          }
        }
        const tgzPath = ((packRes.stdout ?? "")).trim();
        const tarRes = spawnSync("tar", ["-xOf", tgzPath, "package/package.json"], { "encoding": "utf8" });
        if (tarRes.status !== 0) {
          {
            errors.push(`${pkg.name}: failed reading packed package.json`);
            continue;
          }
        }
        const packed = JSON.parse(tarRes.stdout) as PkgJsonShape;
        const packedVer = (typeof packed.version) === "string" ? (packed.version as string) : "(missing)";
        const packedDeps = packed.dependencies ?? {  };
        const drift = findPackedManifestDrift(pkg.name, pkg.version, packedVer, packedDeps, wsVersions);
        for (const msg of drift) {
          errors.push(msg);
        }
      }
    }
  } catch (err) {
    {
      rmSync(tmpDir, { "force": true, "recursive": true });
      throw err;
    }
  }
  rmSync(tmpDir, { "force": true, "recursive": true });
  return errors;
};

export const checkNpmAuth = (repoRoot: string): string | undefined => {
  const res = spawnSync("bun", ["pm", "whoami"], { "cwd": repoRoot, "encoding": "utf8" });
  if (res.status !== 0) {
    return undefined;
  }
  const user = ((res.stdout ?? "")).trim();
  return user.length > 0 ? user : undefined;
};

export const fetchLiveLatestVersion = async (pkgName: string): Promise<string> => {
  const url = `https://registry.npmjs.org/${pkgName}`;
  try {
    const resp = await fetch(url);
    if (!(resp.ok)) {
      return "";
    }
    const data = (await resp.json()) as RegistryPackumentShape;
    const tags = data["dist-tags"];
    return tags && ((typeof tags["latest"]) === "string") ? (tags["latest"] as string) : "";
  } catch (err) {
    {
      return "";
    }
  }
};

export const fetchLivePublishedVersions = async (pkgName: string): Promise<readonly string[]> => {
  const url = `https://registry.npmjs.org/${pkgName}`;
  try {
    const resp = await fetch(url);
    if (!(resp.ok)) {
      return [];
    }
    const data = (await resp.json()) as RegistryPackumentShape;
    const vers = data.versions;
    return vers ? Object.keys(vers) : [];
  } catch (err) {
    {
      return [];
    }
  }
};

export const waitForRegistryPropagation = async (packages: readonly PublicPackageInfo[], timeoutSeconds: number): Promise<readonly string[]> => {
  const deadline = Date.now() + (timeoutSeconds * 1000);
  let pending = packages.slice();
  while ((pending.length > 0) && (Date.now() < deadline)) {
    {
      const stillPending = [] as PublicPackageInfo[];
      for (const pkg of pending) {
        {
          const live = await fetchLiveLatestVersion(pkg.name);
          if (!(isRegistryPropagated(live, pkg.version))) {
            stillPending.push(pkg);
          }
        }
      }
      pending = stillPending;
      if (pending.length > 0) {
        await new Promise(((resolve) => setTimeout(resolve, 5000)));
      }
    }
  }
  return pending.map(((p) => `${p.name}@${p.version}`));
};

export const runReleaseCli = async (options: ReleaseCliOptions, repoRoot: string = REPOSITORY): Promise<void> => {
  const packages = discoverPublicPackages(repoRoot);
  const waves = computePublishWaves(packages);
  const lockDrift = findLockfileDrift(repoRoot);
  if (options.command === "status") {
    {
      const rows = [["package", "version", "dir", "publish wave"]] as string[][];
      for (const pkg of packages) {
        {
          let waveIdx = 0;
          for (const w of waves) {
            {
              if (w.some(((item) => item.name === pkg.name))) {
                break;
              }
              waveIdx += 1;
            }
          }
          rows.push([pkg.name, pkg.version, pkg.dir, `wave ${String(waveIdx)}`]);
        }
      }
      console.log(table(rows));
      if (lockDrift.length > 0) {
        console.log(`\nbun.lock drift:\n  ${lockDrift.join("\n  ")}`);
      } else {
        console.log("\nbun.lock workspace versions: in sync");
      }
      const user = checkNpmAuth(repoRoot);
      console.log((user ? `npm auth: logged in as ${user}` : "npm auth: NOT authenticated (run `npm login` before publishing)"));
      return undefined;
    }
  }
  if (lockDrift.length > 0) {
    {
      console.error(`bun.lock workspace version drift detected (run \`bun install --lockfile-only\`):\n  ${lockDrift.join("\n  ")}`);
      process.exitCode = 1;
      return undefined;
    }
  }
  const tarballErrors = verifyPackedTarballs(repoRoot, packages);
  if (tarballErrors.length > 0) {
    {
      console.error(`Packed tarball manifest errors:\n  ${tarballErrors.join("\n  ")}`);
      process.exitCode = 1;
      return undefined;
    }
  }
  if (options.command === "verify") {
    {
      console.log(`Release verify PASSED (${String(packages.length)} public packages packed and verified cleanly, bun.lock in sync).`);
      return undefined;
    }
  }
  if (!(options.dryRun)) {
    {
      const user = checkNpmAuth(repoRoot);
      if (!(user)) {
        {
          console.error("npm auth check failed (`bun pm whoami` returned unauthorized). Run `npm login` first.");
          process.exitCode = 1;
          return undefined;
        }
      }
      console.log(`Authenticated to npm as ${user}`);
    }
  }
  let waveIndex = 0;
  for (const wave of waves) {
    {
      console.log(`\nPublishing wave ${String(waveIndex)}: ${(wave.map(((p) => `${p.name}@${p.version}`))).join(", ")}`);
      for (const pkg of wave) {
        {
          const liveVersions = await fetchLivePublishedVersions(pkg.name);
          if (shouldSkipPublishedVersion(liveVersions, pkg.version)) {
            {
              console.log(`Skipping ${pkg.name}@${pkg.version} (already published on npm)`);
              continue;
            }
          }
          const pubArgs = ["publish", "--access", "public"] as string[];
          if (options.dryRun) {
            pubArgs.push("--dry-run");
          }
          if (options.otp) {
            {
              pubArgs.push("--otp");
              pubArgs.push(options.otp);
            }
          }
          const pubRes = spawnSync("bun", pubArgs, { "cwd": join(repoRoot, pkg.dir), "stdio": "inherit" });
          if (pubRes.status !== 0) {
            {
              console.error(`bun publish failed for ${pkg.name}@${pkg.version}`);
              process.exitCode = 1;
              return undefined;
            }
          }
        }
      }
      waveIndex += 1;
    }
  }
  if (options.waitRegistry && !(options.dryRun)) {
    {
      console.log("\nWaiting for npm registry propagation...");
      const unpropagated = await waitForRegistryPropagation(packages, options.waitTimeoutSeconds);
      if (unpropagated.length > 0) {
        {
          console.error(`Timed out waiting for npm propagation: ${unpropagated.join(", ")}`);
          process.exitCode = 1;
          return undefined;
        }
      }
      console.log("All published packages verified live on npm registry.");
    }
  }
};
