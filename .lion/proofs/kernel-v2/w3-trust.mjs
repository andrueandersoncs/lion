// W3 (TrustClosure) Lean 4.21.0 C++ kernel-replay & adversarial mutation verifier.
// Compiles TrustClosure.lean (plus its transitive kernel-v2 imports) into an isolated
// mkdtempSync build directory with `-DwarningAsError=true`, replays every .olean through
// audit_env.lean (`Kernel.Environment.addDecl`, 0 sorry, 0 custom axioms, 0 Classical.choice
// in TrustClosure.lean), and verifies 14 targeted semantic adversarial mutations are rejected.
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
    leanFile: "Effect.lean",
    module: "Effect",
    relPath: `${KERNEL_V2_DIR}/Effect.lean`,
  },
  {
    leanFile: "Bilattice.lean",
    module: "Bilattice",
    relPath: `${KERNEL_V2_DIR}/Bilattice.lean`,
  },
  {
    leanFile: "Evidence.lean",
    module: "Evidence",
    relPath: `${KERNEL_V2_DIR}/Evidence.lean`,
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
    leanFile: "CanonicalData.lean",
    module: "CanonicalData",
    relPath: `${KERNEL_V2_DIR}/CanonicalData.lean`,
  },
  {
    leanFile: "ChaseEUF.lean",
    module: "ChaseEUF",
    relPath: `${KERNEL_V2_DIR}/ChaseEUF.lean`,
  },
  {
    leanFile: "DeBruijnKernel.lean",
    module: "DeBruijnKernel",
    relPath: `${KERNEL_V2_DIR}/DeBruijnKernel.lean`,
  },
  {
    leanFile: "ReferenceCore.lean",
    module: "ReferenceCore",
    relPath: `${KERNEL_V2_DIR}/ReferenceCore.lean`,
  },
  {
    leanFile: "ExtendedCore.lean",
    module: "ExtendedCore",
    relPath: `${KERNEL_V2_DIR}/ExtendedCore.lean`,
  },
  {
    leanFile: "CapCek.lean",
    module: "CapCek",
    relPath: `${KERNEL_V2_DIR}/CapCek.lean`,
  },
  {
    leanFile: "TrustClosure.lean",
    module: "TrustClosure",
    relPath: `${KERNEL_V2_DIR}/TrustClosure.lean`,
  },
];

const theorems = [
  "capSet_attenuate_of_le",
  "cekRun_halted",
  "cekRun_add",
  "cekRun_deterministic",
  "cekStep_none_of_ret_nil",
  "cekRun_fuel_mono",
  "cekEval_fuel_mono",
  "evalBinOp_ne_outOfFuel",
  "evalDefAcc_ne_outOfFuel",
  "evalDef_ne_outOfFuel",
  "evalDefAcc_fst_indep",
  "cekRun_adequacy_stack",
  "cekRun_eq_evalDef",
  "cekRun_implies_evalDef",
  "evalDef_iff_cekRun",
  "evalDef_catch_preserves_steering",
  "varName_injective",
  "extendedCore_evalDef_bridge",
  "extendedCore_cekRun_bridge",
  "cekStep_preserves_capInv",
  "cek_no_cap_escalation",
  "cekEval_no_cap_escalation",
  "cek_fiber_blocks_forbidden",
  "cekEval_is_adequate",
  "cekEval_is_stepExact",
  "diffConformance_agrees",
  "diffConformance_exact_agrees",
  "diffConformance_witnesses_bug",
  "simRun_deterministic",
  "simRun_host_independent",
  "simRun_trace_length",
  "simRun_clock_advances",
  "simTrace_prefix_consistent",
  "simRun_delay_defers_delivery",
  "simStep_preserves_queueSendersValid",
  "simFault_monotone_isolation",
  "simFault_partition_isolates",
  "simFault_partition_isolates_nonvacuous",
  "simTrace_violation_reachable",
  "simReplay_detects_bug",
  "simReplay_separates_impl_from_spec",
  "capSetSubB_iff_le",
  "capSetEqB_iff_eq",
  "encodeCapSet_injective",
  "canonicalMac_injective",
  "verifyReceipt_complete",
  "verifyReceipt_sound",
  "verifyReceipt_blocks_replay",
  "verifyReceipt_blocks_cap_escalation",
  "verifyReceipt_blocks_payload_tamper",
  "verifyReceipt_fiber_attenuation",
  "receiptProofKernel_sound",
  "receiptProofKernel_complete",
  "Controls.control1_skip_unwind_attenuation_escalates",
  "Controls.control2_unseeded_host_time_breaks_replay",
  "Controls.control3_unsigned_receipt_accepts_tampered_result",
  "Controls.control4_epoch_blind_verifier_accepts_stale_replay",
  "Controls.control5_silent_fuel_truncation_violates_adequacy",
  "Controls.control6_cap_blind_receipt_accepts_escalation",
  "Controls.control7_unissued_claim_rejected",
];

const directory = mkdtempSync(join(tmpdir(), "lion-w3-trust-"));
const leanEnv = { ...env, LEAN_PATH: directory };
try {
  for (const m of modules) {
    const args =
      m.module === "TrustClosure"
        ? [
            "-DwarningAsError=true",
            "-o",
            join(directory, `${m.module}.olean`),
            m.relPath,
          ]
        : ["-o", join(directory, `${m.module}.olean`), m.relPath];
    const out = run("lean", args, leanEnv);
    if (m.module === "TrustClosure") {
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
        leanFiles: ["TrustClosure.lean"],
        theorem,
      })),
      modules: modules.map((m) => ({
        leanFile: m.leanFile,
        module: m.module,
        olean: join(directory, `${m.module}.olean`),
      })),
      selfTestForge: true,
      zeroChoiceFiles: ["TrustClosure.lean"],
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

  // 14 targeted semantic adversarial mutations — each MUST fail semantically under Lean 4.21.0
  const srcPath = `${KERNEL_V2_DIR}/TrustClosure.lean`;
  const src = readFileSync(srcPath, "utf8");
  const mutations = [
    {
      name: "cek-drop-cap-check",
      from:
        "    | .perfWait c :: rest =>\n" +
        "      if st.caps.allow c then\n" +
        "        some {\n" +
        "          st with\n" +
        "          ctrl := .ret (.ok v)\n" +
        "          capLog := (c, st.caps) :: st.capLog\n" +
        "          frames := rest\n" +
        "        }\n" +
        "      else\n" +
        "        some { st with ctrl := .ret .blocked, frames := rest }",
      to:
        "    | .perfWait c :: rest =>\n" +
        "      some {\n" +
        "        st with\n" +
        "        ctrl := .ret (.ok v)\n" +
        "        capLog := (c, st.caps) :: st.capLog\n" +
        "        frames := rest\n" +
        "      }",
    },
    {
      name: "cek-skip-unwind-attenuation",
      from:
        "    | .capExit saved :: rest =>\n" +
        "      some {\n" +
        "        st with\n" +
        "        ctrl := .ret (.ok v)\n" +
        "        caps := saved.attenuate st.ambientCap\n" +
        "        frames := rest\n" +
        "      }",
      to:
        "    | .capExit saved :: rest =>\n" +
        "      some {\n" +
        "        st with\n" +
        "        ctrl := .ret (.ok v)\n" +
        "        caps := saved\n" +
        "        frames := rest\n" +
        "      }",
    },
    {
      name: "cek-skip-catch-unwind-attenuation",
      from:
        "    | .catchF handler env saved :: rest =>\n" +
        "      some {\n" +
        "        st with\n" +
        "        ctrl := .eval handler env\n" +
        "        caps := saved.attenuate st.ambientCap\n" +
        "        frames := rest\n" +
        "      }",
      to:
        "    | .catchF handler env saved :: rest =>\n" +
        "      some {\n" +
        "        st with\n" +
        "        ctrl := .eval handler env\n" +
        "        caps := saved\n" +
        "        frames := rest\n" +
        "      }",
    },
    {
      name: "cek-catch-swallows-wait",
      from:
        "  | .catchE body handler =>\n" +
        "    match evalDefAcc caps env log body with\n" +
        "    | (.ok v, log1) => (.ok v, log1)\n" +
        "    | (.err _, log1) => evalDefAcc caps env log1 handler\n" +
        "    | (.wait, log1) => (.wait, log1)",
      to:
        "  | .catchE body handler =>\n" +
        "    match evalDefAcc caps env log body with\n" +
        "    | (.ok v, log1) => (.ok v, log1)\n" +
        "    | (.err _, log1) => evalDefAcc caps env log1 handler\n" +
        "    | (.wait, log1) => evalDefAcc caps env log1 handler",
    },
    {
      name: "cek-observe-silent-truncate",
      from:
        "def cekObserve (st : CekState) : Outcome Int Nat × CapLog :=\n" +
        "  match st.ctrl, st.frames with\n" +
        "  | .ret o, [] => (o, st.capLog)\n" +
        "  | _, _ => (.outOfFuel, st.capLog)",
      to:
        "def cekObserve (st : CekState) : Outcome Int Nat × CapLog :=\n" +
        "  match st.ctrl, st.frames with\n" +
        "  | .ret o, [] => (o, st.capLog)\n" +
        "  | _, _ => (.ok 0, st.capLog)",
    },
    {
      name: "sim-drop-partition-symmetry",
      from:
        "    | .partition a b =>\n" +
        "      (decide (a = src) && decide (b = dst)) || (decide (a = dst) && decide (b = src))",
      to:
        "    | .partition a b =>\n" +
        "      decide (a = src) && decide (b = dst)",
    },
    {
      name: "sim-skip-delay-requeue",
      from:
        "      let d := delayOf fs t m.src m.dst\n" +
        "      if 0 < d then\n" +
        "        let (nodes', remQ, deliv) := processMsgs fs t rest nodes\n" +
        "        (nodes', { m with deliverAt := t + d } :: remQ, deliv)",
      to:
        "      let d := delayOf fs t m.src m.dst\n" +
        "      if 0 < d then\n" +
        "        processMsgs fs t rest nodes",
    },
    {
      name: "sim-drop-trace-event",
      from:
        "  | n + 1, fs, cl =>\n" +
        "    let (cl1, ev) := simStep monitor fs cl\n" +
        "    let (clFinal, rest) := simRun monitor n fs cl1\n" +
        "    (clFinal, ev :: rest)",
      to:
        "  | n + 1, fs, cl =>\n" +
        "    let (cl1, _ev) := simStep monitor fs cl\n" +
        "    let (clFinal, rest) := simRun monitor n fs cl1\n" +
        "    (clFinal, rest)",
    },
    {
      name: "receipt-drop-cap-check",
      from:
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&\n" +
        "  decide (receipt.hmacTag = mac secretKey expectedPayload)",
      to:
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  true &&\n" +
        "  decide (receipt.hmacTag = mac secretKey expectedPayload)",
    },
    {
      name: "receipt-drop-epoch-binding",
      from:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  decide (receipt.toolName = toolName) &&\n" +
        "  decide (receipt.argsDigest = argsDigest) &&\n" +
        "  decide (receipt.resultDigest = resultDigest) &&\n" +
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
      to:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, receipt.epoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  decide (receipt.toolName = toolName) &&\n" +
        "  decide (receipt.argsDigest = argsDigest) &&\n" +
        "  decide (receipt.resultDigest = resultDigest) &&\n" +
        "  true &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
    },
    {
      name: "receipt-drop-result-binding",
      from:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  decide (receipt.toolName = toolName) &&\n" +
        "  decide (receipt.argsDigest = argsDigest) &&\n" +
        "  decide (receipt.resultDigest = resultDigest) &&\n" +
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
      to:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, toolName, argsDigest, receipt.resultDigest, receipt.capMask, expectedEpoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  decide (receipt.toolName = toolName) &&\n" +
        "  decide (receipt.argsDigest = argsDigest) &&\n" +
        "  true &&\n" +
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
    },
    {
      name: "receipt-drop-hmac-check",
      from:
        "  capSetSubB receipt.capMask allowedCaps &&\n" +
        "  decide (receipt.hmacTag = mac secretKey expectedPayload)",
      to:
        "  capSetSubB receipt.capMask allowedCaps &&\n" +
        "  true",
    },
    {
      name: "receipt-kernel-drop-issued-log-check",
      from:
        "  verifyReceipt mac w.secretKey w.allowedCaps w.expectedEpoch\n" +
        "    q.callId q.toolName q.argsDigest q.resultDigest r &&\n" +
        "  issuedTagPresent mac w.secretKey r.hmacTag w.issuedLog",
      to:
        "  verifyReceipt mac w.secretKey w.allowedCaps w.expectedEpoch\n" +
        "    q.callId q.toolName q.argsDigest q.resultDigest r &&\n" +
        "  true",
    },
    {
      name: "receipt-drop-toolname-and-args-binding",
      from:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  decide (receipt.toolName = toolName) &&\n" +
        "  decide (receipt.argsDigest = argsDigest) &&\n" +
        "  decide (receipt.resultDigest = resultDigest) &&\n" +
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
      to:
        "    (receipt : ToolReceipt) : Bool :=\n" +
        "  let expectedPayload : ReceiptPayload :=\n" +
        "    ⟨callId, receipt.toolName, receipt.argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩\n" +
        "  decide (receipt.callId = callId) &&\n" +
        "  true &&\n" +
        "  true &&\n" +
        "  decide (receipt.resultDigest = resultDigest) &&\n" +
        "  decide (receipt.epoch = expectedEpoch) &&\n" +
        "  capSetSubB receipt.capMask allowedCaps &&",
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
