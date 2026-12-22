// Real Lean 4.21.0 C++ kernel-replay verifier for `policy/core-lean-map.json`.
// Compiles the full topological dependency closure of every `.lean` file cited in
// `policy/core-lean-map.json`, runs `.lion/proofs/kernel-v2/audit_env.lean` to
// independently re-typecheck every `.olean` via `Kernel.Environment.addDecl` with a strict
// import & axiom allowlist, runs a 20-vector live Lean adversarial self-test, and
// emits (`--emit`) or verifies (default) `.lion/proofs/kernel-v2/core-lean-map-receipt.json`.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const KERNEL_V2_DIR = ".lion/proofs/kernel-v2";
const AUDIT_ENV_REL = `${KERNEL_V2_DIR}/audit_env.lean`;
const VERIFIER_REL = `${KERNEL_V2_DIR}/verify-core-lean-map.mjs`;
const RECEIPT_REL = `${KERNEL_V2_DIR}/core-lean-map-receipt.json`;
const LEAN_MAP_REL = "policy/core-lean-map.json";
const ZERO_CHOICE_FILES = new Set([
  "BridgeRemaining.lean",
  "CapCek.lean",
  "EffectWP.lean",
  "ExtendedCore.lean",
  "StratifiedEgdWfs.lean",
]);

// Canonical repo-relative paths for bridged prior proof modules imported by kernel-v2.
const BRIDGED_MODULES = new Map([
  ["Core", ".lion/proofs/unified/Core.lean"],
  ["Outcomes", ".lion/proofs/unified/Outcomes.lean"],
  ["Signed", ".lion/proofs/signed/Signed.lean"],
  ["Strategy", ".lion/proofs/strategy/Strategy.lean"],
  ["Authority", ".lion/proofs/authority/Authority.lean"],
  ["Scoped", ".lion/proofs/requests/Scoped.lean"],
  ["Behavior", ".lion/proofs/parity/Behavior.lean"],
  ["Total", ".lion/proofs/cycle/Total.lean"],
  ["Invariant", ".lion/proofs/mode/Invariant.lean"],
  ["Observe", ".lion/proofs/delta/Observe.lean"],
  ["Signs", ".lion/proofs/signs/Signs.lean"],
  ["Domain", ".lion/proofs/domain/Domain.lean"],
  ["Cell", ".lion/proofs/cell/Cell.lean"],
  ["Seed", ".lion/proofs/seed/Seed.lean"],
  ["Commit", ".lion/proofs/commit/Commit.lean"],
  ["Teach", ".lion/proofs/disclosure/Teach.lean"],
  ["Conflict", ".lion/proofs/conflict/Conflict.lean"],
  ["Judgment", ".lion/proofs/judgment/Judgment.lean"],
  ["Dialogue", ".lion/proofs/dialogue/Dialogue.lean"],
  ["Reopen", ".lion/proofs/reopen/Reopen.lean"],
  ["Cuts", ".lion/proofs/cuts/Cuts.lean"],
  ["Optima", ".lion/proofs/optima/Optima.lean"],
  ["Trace", ".lion/proofs/trace/Trace.lean"],
  ["Orbits", ".lion/proofs/orbits/Orbits.lean"],
]);

const emitMode = process.argv.includes("--emit");
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const sha256File = (relPath) =>
  createHash("sha256").update(readFileSync(relPath)).digest("hex");
const run = (cmd, args, extraEnv = env) =>
  execFileSync(cmd, args, {
    encoding: "utf8",
    env: extraEnv,
    maxBuffer: 32 * 1024 * 1024,
  });

const leanVer = run("lean", ["--version"]);
ok(
  leanVer.includes("version 4.21.0,"),
  `Expected Lean 4.21.0, got: ${leanVer}`
);

// Build module -> repo-relative path table (bridged prior modules + all kernel-v2/*.lean except audit_env.lean).
const modToPath = new Map(BRIDGED_MODULES);
for (const entry of readdirSync(KERNEL_V2_DIR, { withFileTypes: true })) {
  if (
    entry.isFile() &&
    entry.name.endsWith(".lean") &&
    entry.name !== "audit_env.lean"
  ) {
    modToPath.set(
      basename(entry.name, ".lean"),
      `${KERNEL_V2_DIR}/${entry.name}`
    );
  }
}

const leanMap = JSON.parse(readFileSync(LEAN_MAP_REL, "utf8"));
const requiredByFile = new Map();
for (const entry of Object.values(leanMap.modules)) {
  if (entry.kind !== "lean") {
    continue;
  }
  for (const lf of entry.leanFiles) {
    if (!requiredByFile.has(lf)) {
      requiredByFile.set(lf, new Set());
    }
  }
  for (const thm of entry.theorems) {
    for (const lf of entry.leanFiles) {
      requiredByFile.get(lf).add(thm);
    }
  }
}

// Compute exact topological dependency closure of all cited leanFiles.
const parseImports = (relPath) => {
  const src = readFileSync(relPath, "utf8");
  const out = [];
  for (const line of src.split(/\r?\n/u)) {
    const m = /^\s*import\s+([A-Za-z0-9_.]+)/u.exec(line);
    if (!m) {
      continue;
    }
    const mod = m[1];
    if (
      mod === "Init" ||
      mod === "Std" ||
      mod.startsWith("Init.") ||
      mod.startsWith("Std.")
    ) {
      continue;
    }
    out.push(mod);
  }
  return out;
};

const topoModules = [];
const state = new Map(); // 0 = visiting, 1 = visited
const visitMod = (mod) => {
  const st = state.get(mod);
  if (st === 1) {
    return;
  }
  ok(st !== 0, `Cyclic Lean module import involving ${mod}`);
  const relPath = modToPath.get(mod);
  ok(
    relPath !== undefined && existsSync(relPath),
    `Unknown or missing Lean module '${mod}'`
  );
  state.set(mod, 0);
  for (const dep of parseImports(relPath)) {
    visitMod(dep);
  }
  state.set(mod, 1);
  topoModules.push({ leanFile: basename(relPath), module: mod, relPath });
};

for (const lf of [...requiredByFile.keys()].sort()) {
  const mod = basename(lf, ".lean");
  ok(
    modToPath.get(mod) === `${KERNEL_V2_DIR}/${lf}`,
    `Cited Lean file missing in kernel-v2: ${lf}`
  );
  visitMod(mod);
}

// Compile full closure into temp olean directory & run audit_env.lean.
const directory = mkdtempSync(join(tmpdir(), "lion-core-lean-audit-"));
const leanEnv = { ...env, LEAN_PATH: directory };

const runSelfTestRejects = (label, leanSrc, thmName = "fake_thm") => {
  const selfDir = mkdtempSync(join(tmpdir(), "lion-lean-selftest-"));
  try {
    const srcPath = join(selfDir, "Adversarial.lean");
    const oleanPath = join(selfDir, "Adversarial.olean");
    writeFileSync(srcPath, leanSrc);
    const comp = spawnSync("lean", ["-R", selfDir, "-o", oleanPath, srcPath], {
      encoding: "utf8",
      env: { ...env, LEAN_PATH: selfDir },
    });
    equal(
      comp.status,
      0,
      `Self-test vector '${label}' must compile cleanly with lean (exit 0) to prove it is a real exploit; got ${comp.status}:\n${comp.stdout}\n${comp.stderr}`
    );
    const manPath = join(selfDir, "manifest.json");
    writeFileSync(
      manPath,
      JSON.stringify({
        checks: [{ leanFiles: ["Adversarial.lean"], theorem: thmName }],
        modules: [
          {
            leanFile: "Adversarial.lean",
            module: "Adversarial",
            olean: oleanPath,
          },
        ],
        selfTestForge: false,
        zeroChoiceFiles: ["Adversarial.lean"],
      })
    );
    const audit = spawnSync("lean", ["--run", AUDIT_ENV_REL, manPath], {
      encoding: "utf8",
      env: { ...env, LEAN_PATH: selfDir },
    });
    ok(
      audit.status !== 0,
      `CRITICAL: audit_env.lean FAILED to reject live Lean exploit '${label}'!\nstdout: ${audit.stdout}\nstderr: ${audit.stderr}`
    );
  } finally {
    rmSync(selfDir, { force: true, recursive: true });
  }
};

try {
  for (const m of topoModules) {
    run(
      "lean",
      ["-o", join(directory, `${m.module}.olean`), m.relPath],
      leanEnv
    );
  }

  // Pass exact (leanFiles, theorem) pairs to audit_env.lean so theorem ownership is resolved
  // purely from binary `.olean` module constant tables (zero source regexes).
  const allChecks = [];
  const seenCheck = new Set();
  for (const entry of Object.values(leanMap.modules)) {
    if (entry.kind !== "lean") {
      continue;
    }
    const files = [...entry.leanFiles].sort();
    for (const thm of entry.theorems) {
      const key = `${files.join(",")}\0${thm}`;
      if (!seenCheck.has(key)) {
        seenCheck.add(key);
        allChecks.push({ leanFiles: files, theorem: thm });
      }
    }
  }
  allChecks.sort((a, b) =>
    a.theorem === b.theorem
      ? a.leanFiles.join(",") < b.leanFiles.join(",")
        ? -1
        : 1
      : a.theorem < b.theorem
        ? -1
        : 1
  );

  const manifestPath = join(directory, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      checks: allChecks,
      modules: topoModules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: [...ZERO_CHOICE_FILES].sort(),
    })
  );

  const auditRaw = run(
    "lean",
    ["--run", AUDIT_ENV_REL, manifestPath],
    leanEnv
  ).trim();
  const auditOut = JSON.parse(auditRaw);
  equal(
    auditOut.replayed,
    true,
    "audit_env.lean did not confirm Kernel.Environment.addDecl replay"
  );
  equal(
    auditOut.forgeTestRejected,
    true,
    "audit_env.lean did not verify forged-proof rejection"
  );

  // Mandatory 20-vector live Lean 4.21.0 kernel/soundness/citation adversarial self-test:
  const selfTests = [
    [
      "unicode-So-prime-sorry",
      `def a™' (_ : Char) : Nat := 0\ntheorem fake_thm : False :=\n  let _ := a™' '"'\n  sorry\ndef _y := '"'\n`,
    ],
    [
      "unicode-So-s!-sorry",
      `def a™s! (_ : String) : Nat := 0\ntheorem fake_thm : False :=\n  let _ := a™s! "{"\n  sorry\ndef _close := "}"\n`,
    ],
    [
      "import-Lean-by_elab-sorryAx",
      `import Lean\ntheorem fake_thm : False :=\n  by_elab do\n    return Lean.mkApp2 (Lean.mkConst (Lean.Name.mkSimple ("sor" ++ "ryAx")) [.zero]) (Lean.mkConst \`\`False) (Lean.mkConst \`\`Bool.false)\n`,
    ],
    [
      "eval-addDecl-axiomDecl",
      "import Lean\n#eval show Lean.Elab.Command.CommandElabM Unit from\n  Lean.Elab.Command.liftCoreM do\n    Lean.addDecl (.axiomDecl { name := `secret_bogus, levelParams := [], type := Lean.mkConst ``False, isUnsafe := false })\ntheorem fake_thm : False := secret_bogus\n",
    ],
    [
      "skipKernelTC-addDecl-thmDecl",
      "import Lean\nset_option debug.«skipKernelTC» true\n#eval show Lean.Elab.Command.CommandElabM Unit from\n  Lean.Elab.Command.liftCoreM do\n    Lean.addDecl (.thmDecl { name := `secret_false, levelParams := [], type := Lean.mkConst ``False, value := Lean.mkConst ``True.intro })\ntheorem fake_thm : False := secret_false\n",
    ],
    [
      "compiler-axiom-ofReduceNat",
      "theorem fake_thm : (1 + 1 : Nat) = Lean.reduceNat (1 + 1) := Lean.ofReduceNat (1 + 1) (Lean.reduceNat (1 + 1)) rfl\n",
    ],
    [
      "compiler-axiom-ofReduceBool-native-decide",
      "theorem fake_thm : (1 + 1 == 2) = true := by native_decide\n",
    ],
    [
      "local-safe-axiom",
      "axiom bogus_ax : False\ntheorem fake_thm : False := bogus_ax\n",
    ],
    [
      "unauthorized-classical-choice",
      "noncomputable def chosen : Nat := Classical.choice ⟨0⟩\ntheorem fake_thm : chosen = chosen := rfl\n",
    ],
    [
      "attribute-extern-implemented_by",
      `def badImpl : Nat := 1\ndef f : Nat := 0\nattribute [implemented_by badImpl] f\nopaque g : Nat\nattribute [extern "c_bogus"] g\ntheorem fake_thm : True := trivial\n`,
    ],
    [
      "implemented-by-unsafe-def",
      "unsafe def badImpl : Nat := badImpl\ndef f : Nat := 0\nattribute [implemented_by badImpl] f\ntheorem fake_thm : True := trivial\n",
    ],
    [
      "attr-export-csimp",
      "def f : Nat := 0\n@[export evil_c_sym] def g : Nat := 0\ntheorem fg : f = g := rfl\nattribute [csimp] fg\ntheorem fake_thm : True := trivial\n",
    ],
    [
      "attr-init",
      "@[init] def myInitFn : IO Unit := pure ()\ntheorem fake_thm : True := trivial\n",
    ],
    [
      "attr-builtin-init",
      "@[builtin_init] def myBuiltinInitFn : IO Unit := pure ()\ntheorem fake_thm : True := trivial\n",
    ],
    [
      "opaque-sorry-witness",
      "opaque fake_witness : False := sorry\ntheorem fake_thm : False := fake_witness\n",
    ],
    [
      "partial-def-loop",
      "partial def loop (n : Nat) : Nat := loop n\ntheorem fake_thm : True := trivial\n",
    ],
    [
      "unused-sorry-def",
      "def unused_sorry : False := sorry\ntheorem fake_thm : True := trivial\n",
    ],
    ["cite-unsafe-def-as-theorem", "unsafe def fake_thm : False := fake_thm\n"],
    ["cite-unsafe-axiom-as-theorem", "unsafe axiom fake_thm : False\n"],
    ["cite-safe-def-as-theorem", "def fake_thm : True := trivial\n"],
  ];
  for (const [label, src] of selfTests) {
    runSelfTestRejects(label, src);
  }

  const inputPaths = [
    AUDIT_ENV_REL,
    VERIFIER_REL,
    LEAN_MAP_REL,
    ...topoModules.map((m) => m.relPath),
  ].sort();
  const inputs = {};
  for (const p of inputPaths) {
    inputs[p] = sha256File(p);
  }

  const receipt = {
    forgeTestRejected: true,
    formatVersion: 1,
    inputs,
    leanVersion: "4.21.0",
    replayed: true,
    selfTestVectors: selfTests.length,
    verified: auditOut.verified,
    zeroChoiceModules: [...ZERO_CHOICE_FILES].sort(),
  };
  const canonicalJson = `${JSON.stringify(receipt, null, 2)}\n`;

  if (emitMode) {
    writeFileSync(RECEIPT_REL, canonicalJson);
  } else {
    ok(
      existsSync(RECEIPT_REL),
      `Missing ${RECEIPT_REL}; run 'bun ${VERIFIER_REL} --emit'`
    );
    equal(
      readFileSync(RECEIPT_REL, "utf8"),
      canonicalJson,
      `Stale or tampered ${RECEIPT_REL}; rerun 'bun ${VERIFIER_REL} --emit'`
    );
  }

  console.log(
    JSON.stringify({
      emitted: emitMode,
      forgeTestRejected: true,
      modulesReplayed: topoModules.length,
      ok: true,
      selfTestVectorsRejected: selfTests.length,
      theoremsVerified: allChecks.length,
    })
  );
} finally {
  rmSync(directory, { force: true, recursive: true });
}
