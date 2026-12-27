// W10 (Choreography) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles Choreography.lean (plus its transitive kernel-v2 imports) with
// `-DwarningAsError=true`, replays every .olean through audit_env.lean
// (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice in
// Choreography.lean), verifies 100% of public theorems (76), and verifies 16 targeted
// semantic adversarial mutations are rejected.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const KERNEL_V2_DIR = ".lion/proofs/kernel-v2";
const AUDIT_ENV_REL = `${KERNEL_V2_DIR}/audit_env.lean`;
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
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

const modules = [
  {
    leanFile: "Core.lean",
    module: "Core",
    relPath: ".lion/proofs/unified/Core.lean",
  },
  {
    leanFile: "Fiber.lean",
    module: "Fiber",
    relPath: `${KERNEL_V2_DIR}/Fiber.lean`,
  },
  {
    leanFile: "Bilattice.lean",
    module: "Bilattice",
    relPath: `${KERNEL_V2_DIR}/Bilattice.lean`,
  },
  {
    leanFile: "Temporal.lean",
    module: "Temporal",
    relPath: `${KERNEL_V2_DIR}/Temporal.lean`,
  },
  {
    leanFile: "Fairness.lean",
    module: "Fairness",
    relPath: `${KERNEL_V2_DIR}/Fairness.lean`,
  },
  {
    leanFile: "Refinement.lean",
    module: "Refinement",
    relPath: `${KERNEL_V2_DIR}/Refinement.lean`,
  },
  {
    leanFile: "Choreography.lean",
    module: "Choreography",
    relPath: `${KERNEL_V2_DIR}/Choreography.lean`,
  },
];

// 100% of public theorems in Choreography.lean (76 theorems).
const theorems = [
  "roleEq_refl",
  "roleEq_eq_true_iff",
  "roleEq_eq_false_iff",
  "natEq_refl",
  "natEq_eq_true_iff",
  "natEq_eq_false_iff",
  "mergeLocal_idem",
  "mergeLocal_some_iff",
  "mergeLocal_comm",
  "projectNet_eq_some_iff",
  "epp_wfProc",
  "projectNet_wfNet",
  "updateNet_eq",
  "updateNet_ne",
  "chorStep_preserves_wf",
  "chorStep_size_lt",
  "netStep_uninvolved_eq",
  "netStep_frame",
  "netStep_det",
  "epp_sound_step",
  "epp_complete_step",
  "epp_deadlock_free",
  "epp_never_deadlocks",
  "ChorSteps.snoc",
  "NetSteps.snoc",
  "epp_trace_sound",
  "epp_trace_complete",
  "epp_trace_equiv",
  "epp_trace_eq",
  "epp_reachable_deadlock_free",
  "epp_progress_to_end",
  "epp_refinement_sound",
  "netSystem_nonVacuous",
  "netSystem_serial",
  "netSystem_exists_run",
  "confLe_refl",
  "confLe_trans",
  "confLe_antisymm",
  "integLe_refl",
  "integLe_trans",
  "integLe_antisymm",
  "checkPlacement_preserved_step",
  "checkPlacement_event_safe",
  "checkPlacement_trace_all_safe",
  "canFlow_no_secret_to_untrusted",
  "checkPlacement_no_secret_leak",
  "checkPlacement_no_integrity_forgery",
  "epp_refinement_no_secret_leak",
  "checkPlacement_implies_epp_opsAllowed",
  "compileToCapTree_usesCmd_iff",
  "compileToCapTree_preserves_ops",
  "epp_compiled_blocks_forbidden_op",
  "tierNarrowMorphism_commutes",
  "checkPlacement_respects_fiber_caps",
  "checkPlaced_outLabel_clearance",
  "checkPlaced_outLabel_integrity",
  "checkPlaced_conf_monotone",
  "checkPlaced_no_laundering",
  "checkPlaced_no_implicit_endorsement",
  "placeToChor_wf",
  "placeToChor_projectable",
  "placeToChor_placement_sound",
  "viaduct_synthesis_e2e",
  "Controls.unprojected_endpoints_deadlock",
  "Controls.unmergeable_choice_rejected",
  "Controls.self_send_rejected",
  "Controls.secret_leak_rejected",
  "Controls.privilege_escalation_rejected",
  "Controls.integrity_forgery_rejected",
  "Controls.duplicate_choice_label_rejected",
  "Controls.secret_launder_same_tier_rejected",
  "Controls.secret_launder_cross_tier_rejected",
  "Controls.browser_secret_leaf_rejected",
  "Controls.implicit_endorsement_rejected",
  "Controls.demo_pipeline_synthesizes_cleanly",
  "Controls.compiled_tree_contains_allowed_op",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w10-choreography-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "Choreography"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "Choreography") {
      for (const forbidden of [
        "sorryAx",
        "Lean.ofReduceBool",
        "Lean.ofReduceNat",
        "Lean.trustCompiler",
        "Classical.choice",
        "warning:",
      ]) {
        ok(
          !out.includes(forbidden),
          `Forbidden diagnostic/axiom '${forbidden}' in ${m.relPath}:\n${out}`
        );
      }
      ok(out.trim() === "", `Unexpected output from ${m.relPath}:\n${out}`);
    }
  }

  const manifestPath = join(directory, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      checks: theorems.map((theorem) => ({
        leanFiles: ["Choreography.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["Choreography.lean"],
    })
  );

  const auditRaw = run(
    "lean",
    ["--run", AUDIT_ENV_REL, manifestPath],
    leanEnv
  ).trim();
  const auditOut = JSON.parse(auditRaw);
  equal(auditOut.replayed, true, "audit_env.lean failed C++ kernel replay");
  equal(
    auditOut.forgeTestRejected,
    true,
    "audit_env.lean failed forge self-test"
  );

  // 16 targeted semantic adversarial mutations — each MUST fail semantically under Lean 4.21.0
  const srcPath = `${KERNEL_V2_DIR}/Choreography.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "drop-wfChor-self-send-check",
      from: "| .comm s r _ cont => !(roleEq s r) && wfChor cont",
      to: "| .comm _ _ _ cont => wfChor cont",
    },
    {
      name: "drop-wfChor-distinct-choice-labels",
      from: "| .choice d r l1 c1 l2 c2 => !(roleEq d r) && !(natEq l1 l2) && wfChor c1 && wfChor c2",
      to: "| .choice d r _ c1 _ c2 => !(roleEq d r) && wfChor c1 && wfChor c2",
    },
    {
      name: "break-mergeLocal-drop-compat-check",
      from: "      else none\n  | _, _ => none",
      to: "      else none\n  | p1, _ => some p1",
    },
    {
      name: "break-epp-swap-comm-sender-receiver",
      from: "          if roleEq x s then some (.send r l k)\n          else if roleEq x r then some (.recv s l k)",
      to: "          if roleEq x s then some (.recv r l k)\n          else if roleEq x r then some (.send s l k)",
    },
    {
      name: "break-epp-choice-drop-second-branch",
      from: "          if roleEq x d then some (.select r l1 p1 l2 p2)",
      to: "          if roleEq x d then some (.select r l1 p1 l2 p1)",
    },
    {
      name: "break-involvesRole-drop-comm-receiver",
      from: "  | .evComm s recv _ => roleEq r s || roleEq r recv",
      to: "  | .evComm s _ _ => roleEq r s",
    },
    {
      name: "break-canFlow-drop-confidentiality",
      from: "  (confLe lbl.conf (maxConf (trustOf recv)) || (hostCaps sender).canDeclassify) &&\n  integLe lbl.integ (hostInteg (trustOf sender))",
      to: "  integLe lbl.integ (hostInteg (trustOf sender))",
    },
    {
      name: "break-canFlow-drop-integrity",
      from: "  (confLe lbl.conf (maxConf (trustOf recv)) || (hostCaps sender).canDeclassify) &&\n  integLe lbl.integ (hostInteg (trustOf sender))",
      to: "  (confLe lbl.conf (maxConf (trustOf recv)) || (hostCaps sender).canDeclassify)",
    },
    {
      name: "break-checkPlacement-skip-localComp-cap",
      from: "  | .localComp r op cont =>\n      opInMask op (hostCaps r) && checkPlacement policy hostCaps cont",
      to: "  | .localComp _ _ cont =>\n      checkPlacement policy hostCaps cont",
    },
    {
      name: "break-checkPlacement-skip-choice-flow",
      from: "  | .choice d r l1 c1 l2 c2 =>\n      canFlow policy hostCaps d r l1 &&\n      canFlow policy hostCaps d r l2 &&\n      checkPlacement policy hostCaps c1 &&\n      checkPlacement policy hostCaps c2",
      to: "  | .choice _ _ _ c1 _ c2 =>\n      checkPlacement policy hostCaps c1 &&\n      checkPlacement policy hostCaps c2",
    },
    {
      name: "break-placeToChor-always-comm-even-same-tier",
      from: "      if roleEq srcLoc dstLoc then\n        placeToChor src (.localComp dstLoc dstOp cont)\n      else\n        placeToChor src (.comm srcLoc dstLoc msgLbl (.localComp dstLoc dstOp cont))",
      to: "      placeToChor src (.comm srcLoc dstLoc msgLbl (.localComp dstLoc dstOp cont))",
    },
    {
      name: "break-checkPlaced-drop-leaf-clearance",
      from: "      opInMask op (hostCaps loc) &&\n      confLe outSec.conf (maxConf (trustOf loc)) &&\n      integLe outSec.integ (hostInteg (trustOf loc))",
      to: "      opInMask op (hostCaps loc) &&\n      true &&\n      integLe outSec.integ (hostInteg (trustOf loc))",
    },
    {
      name: "break-checkPlaced-drop-pipe-conf-mono",
      from: "      (confLe srcSec.conf outSec.conf || (hostCaps dstLoc).canDeclassify) &&\n      (integLe outSec.integ srcSec.integ || (hostCaps dstLoc).canEndorse)",
      to: "      true &&\n      (integLe outSec.integ srcSec.integ || (hostCaps dstLoc).canEndorse)",
    },
    {
      name: "break-checkPlaced-drop-pipe-integ-mono",
      from: "      (confLe srcSec.conf outSec.conf || (hostCaps dstLoc).canDeclassify) &&\n      (integLe outSec.integ srcSec.integ || (hostCaps dstLoc).canEndorse)",
      to: "      (confLe srcSec.conf outSec.conf || (hostCaps dstLoc).canDeclassify) &&\n      true",
    },
    {
      name: "break-compileToCapTree-stub-doLocal-ret",
      from: "  | .doLocal op k, h =>\n      .call ⟨.execLocal op, bool_and_left (a := opInMask op mask) (b := localProcOpsAllowed mask k) h⟩\n        (fun _ => compileToCapTree mask k (bool_and_right (a := opInMask op mask) (b := localProcOpsAllowed mask k) h))",
      to: "  | .doLocal _ _, _ => .ret ()",
    },
    {
      name: "break-compileToCapTree-constant-ret",
      from: "def compileToCapTree (mask : CapMask) :\n    (p : LocalProc) → localProcOpsAllowed mask p = true →\n    Tree (restrict tierHostInterface (tierCapGuard mask)) Unit\n  | .pend, _ => .ret ()\n  | .send to l k, h =>\n      .call ⟨.sendMsg to l, trivial⟩ (fun _ => compileToCapTree mask k h)\n  | .recv fr l k, h =>\n      .call ⟨.recvMsg fr l, trivial⟩ (fun _ => compileToCapTree mask k h)\n  | .select to l1 p1 l2 p2, h =>\n      .call ⟨.selectBranch to l1 l2, trivial⟩ (fun (b : Bool) =>\n        match b with\n        | true =>\n          compileToCapTree mask p1 (bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h)\n        | false =>\n          compileToCapTree mask p2 (bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h))\n  | .branch fr l1 p1 l2 p2, h =>\n      .call ⟨.recvBranch fr l1 l2, trivial⟩ (fun (b : Bool) =>\n        match b with\n        | true =>\n          compileToCapTree mask p1 (bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h)\n        | false =>\n          compileToCapTree mask p2 (bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h))\n  | .doLocal op k, h =>\n      .call ⟨.execLocal op, bool_and_left (a := opInMask op mask) (b := localProcOpsAllowed mask k) h⟩\n        (fun _ => compileToCapTree mask k (bool_and_right (a := opInMask op mask) (b := localProcOpsAllowed mask k) h))",
      to: "def compileToCapTree (mask : CapMask) :\n    (p : LocalProc) → localProcOpsAllowed mask p = true →\n    Tree (restrict tierHostInterface (tierCapGuard mask)) Unit\n  | _, _ => .ret ()",
    },
  ];

  for (const mut of mutations) {
    const parts = src.split(mut.from);
    equal(
      parts.length,
      2,
      `Expected unique mutation target for '${mut.name}', found ${parts.length - 1}`
    );
    const r = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      env: leanEnv,
      input: parts.join(mut.to),
    });
    equal(
      r.status,
      1,
      `Adversarial mutation MUST fail Lean typecheck: ${mut.name}`
    );
    const diag = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    ok(
      !(
        diag.includes("unexpected token") || diag.includes("unknown identifier")
      ),
      `Mutation '${mut.name}' failed due to syntax error rather than semantic proof failure:\n${diag}`
    );
  }

  console.log(
    JSON.stringify({
      forgeTestRejected: true,
      module: basename(srcPath),
      mutationsRejected: mutations.length,
      ok: true,
      theoremsVerified: theorems.length,
      zeroChoice: true,
      zeroWarnings: true,
    })
  );
} finally {
  rmSync(directory, { force: true, recursive: true });
}
