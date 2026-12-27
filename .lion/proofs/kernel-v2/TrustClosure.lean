import Core
import Fiber
import Effect
import Evidence
import CanonicalData
import ExtendedCore
import CapCek

/- Workstream W3 (TrustClosure): Spec <-> Implementation & Operational Trust Closure
   (`L-02`, `T-01`, `T-02`, `T-07`, `S-06`, `S-09`).
   Constructively formalizes (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Calculational Adequacy (`ExtendedCore` <-> Defunctionalized CEK Abstract Machine):
        - Small-step defunctionalized CEK machine (`CekExpr`, `CekFrame`, `CekState`,
          `cekStep`, `cekRun`, `cekEval`) over capability-gated expressions (literals,
          variables, let-binding, pure binary ops, capability-checked `perform`,
          scoped capability attenuation `withCaps`, `raise`/`catchE`, uncatchable `wait`,
          and fuel metering) paired with structural definitional big-step `evalDef`.
        - Bidirectional Calculational Adequacy (`cekRun_eq_evalDef`, `cekRun_implies_evalDef`,
          `evalDef_iff_cekRun`), Fuel Monotonicity (`cekRun_fuel_mono`, `cekEval_fuel_mono`),
          Determinism (`cekRun_deterministic`), `ExtendedCore.evalExt` adequacy bridge
          (`extendedCore_cekRun_bridge`), Capability Non-Escalation (`cek_no_cap_escalation`)
          bridging to `CapCek.CapSet` AND `Fiber.restrict` (`cek_fiber_blocks_forbidden`),
          and Differential Conformance (`diffConformance_agrees`, `diffConformance_exact_agrees`,
          `diffConformance_witnesses_bug`).
     2. Deterministic Simulation Testing (DST) Replay Invariance (`VirtualClock`, `SimSeed`,
        `FaultSchedule`, `SimCluster`, `SimTrace`):
        - Pure deterministic cluster state machine with logical `VirtualClock`, deterministic
          PRNG seed (`prngNext`), explicit `FaultSchedule` (`drop`, `delay`, `partition`,
          `crash`, `recover`), ordered message queue, and safety monitor traces.
        - Proves `simRun_deterministic`, `simRun_host_independent`, `simTrace_prefix_consistent`,
          `simRun_delay_defers_delivery`, `simStep_preserves_queueSendersValid`, bounded-sender
          `simFault_monotone_isolation`, `simFault_partition_isolates`, concrete non-vacuity
          witness `simFault_partition_isolates_nonvacuous`, `simTrace_violation_reachable`,
          `simReplay_detects_bug`, and `simReplay_separates_impl_from_spec`.
     3. Unforgeable MCP Tool-Receipt Provenance Binding:
        - Digest-bound `ToolReceipt` (`callId`, `toolName`, `argsDigest`, `resultDigest`,
          `capMask`, `epoch`, `hmacTag`), constructive `CapSet` decision procedures and
          injective 7-bit encoding (`capSetSubB_iff_le`, `capSetEqB_iff_eq`,
          `encodeCapSet_injective`), non-vacuity witness (`canonicalMac_injective`),
          and authoritative verifier `verifyReceipt`.
        - Proves `verifyReceipt_complete`, `verifyReceipt_sound`,
          `verifyReceipt_blocks_replay`, `verifyReceipt_blocks_cap_escalation`,
          `verifyReceipt_blocks_payload_tamper`, `verifyReceipt_fiber_attenuation`,
          and authoritative `issuedLog`-backed `Evidence.ProofKernel` packaging
          (`receiptProofKernel`, `receiptProofKernel_sound`, `receiptProofKernel_complete`).
     4. Seven constructive negative controls (`Controls`). -/
namespace Lion.KernelV2.TrustClosure

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.Evidence
open Lion.KernelV2.CanonicalData
open Lion.KernelV2.DeBruijnKernel
open Lion.KernelV2.ExtendedCore
open Lion.KernelV2.CapCek

/-! ## 1. Calculational Adequacy (`ExtendedCore` <-> Defunctionalized CEK) & Differential Conformance -/

inductive BinOp : Type where
  | add
  | sub
  | mul
  | div
  deriving DecidableEq, Repr

def evalBinOp : BinOp → Int → Int → Outcome Int Nat
  | .add, a, b => .ok (a + b)
  | .sub, a, b => .ok (a - b)
  | .mul, a, b => .ok (a * b)
  | .div, a, b => if b = 0 then .err 1 else .ok (a / b)

inductive CekExpr : Type where
  | lit (n : Int)
  | var (x : Nat)
  | letIn (x : Nat) (rhs body : CekExpr)
  | binOp (op : BinOp) (lhs rhs : CekExpr)
  | perform (cap : Cap) (arg : CekExpr)
  | withCaps (mask : CapSet) (body : CekExpr)
  | raise (code : Nat)
  | catchE (body handler : CekExpr)
  | wait

abbrev CekEnv := List (Nat × Int)
abbrev CapLog := List (Cap × CapSet)

def cekLookup : CekEnv → Nat → Option Int
  | [], _ => none
  | (k, v) :: rest, x => if k = x then some v else cekLookup rest x

inductive CekFrame : Type where
  | letBind (x : Nat) (body : CekExpr) (env : CekEnv)
  | binL (op : BinOp) (rhs : CekExpr) (env : CekEnv)
  | binR (op : BinOp) (lhsVal : Int)
  | perfWait (cap : Cap)
  | capExit (savedCaps : CapSet)
  | catchF (handler : CekExpr) (env : CekEnv) (savedCaps : CapSet)

inductive CekCtrl : Type where
  | eval (e : CekExpr) (env : CekEnv)
  | ret (o : Outcome Int Nat)

structure CekState : Type where
  ctrl : CekCtrl
  frames : List CekFrame
  caps : CapSet
  ambientCap : CapSet
  capLog : CapLog

def CekState.init (caps : CapSet) (env : CekEnv) (e : CekExpr) : CekState where
  ctrl := .eval e env
  frames := []
  caps := caps
  ambientCap := caps
  capLog := []

/-- Definitional small-step transition for the defunctionalized CEK machine.
    Returns `none` iff the machine is halted at `(.ret o, [])`.
    Every frame unwind across `capExit` or `catchF` monotonically attenuates
    restored capabilities against `st.ambientCap`. -/
def cekStep (st : CekState) : Option CekState :=
  match st.ctrl with
  | .eval e env =>
    match e with
    | .lit n => some { st with ctrl := .ret (.ok n) }
    | .var x =>
      match cekLookup env x with
      | some v => some { st with ctrl := .ret (.ok v) }
      | none => some { st with ctrl := .ret .wait }
    | .letIn x rhs body =>
      some { st with ctrl := .eval rhs env, frames := .letBind x body env :: st.frames }
    | .binOp op lhs rhs =>
      some { st with ctrl := .eval lhs env, frames := .binL op rhs env :: st.frames }
    | .perform c arg =>
      some { st with ctrl := .eval arg env, frames := .perfWait c :: st.frames }
    | .withCaps mask body =>
      some {
        st with
        ctrl := .eval body env
        caps := st.caps.attenuate mask
        frames := .capExit st.caps :: st.frames
      }
    | .raise code => some { st with ctrl := .ret (.err code) }
    | .catchE body handler =>
      some {
        st with
        ctrl := .eval body env
        frames := .catchF handler env st.caps :: st.frames
      }
    | .wait => some { st with ctrl := .ret .wait }
  | .ret (.ok v) =>
    match st.frames with
    | [] => none
    | .letBind x body env :: rest =>
      some { st with ctrl := .eval body ((x, v) :: env), frames := rest }
    | .binL op rhs env :: rest =>
      some { st with ctrl := .eval rhs env, frames := .binR op v :: rest }
    | .binR op lhsVal :: rest =>
      some { st with ctrl := .ret (evalBinOp op lhsVal v), frames := rest }
    | .perfWait c :: rest =>
      if st.caps.allow c then
        some {
          st with
          ctrl := .ret (.ok v)
          capLog := (c, st.caps) :: st.capLog
          frames := rest
        }
      else
        some { st with ctrl := .ret .blocked, frames := rest }
    | .capExit saved :: rest =>
      some {
        st with
        ctrl := .ret (.ok v)
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | .catchF _ _ _ :: rest =>
      some { st with ctrl := .ret (.ok v), frames := rest }
  | .ret (.err code) =>
    match st.frames with
    | [] => none
    | .catchF handler env saved :: rest =>
      some {
        st with
        ctrl := .eval handler env
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | .capExit saved :: rest =>
      some {
        st with
        ctrl := .ret (.err code)
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | _ :: rest =>
      some { st with ctrl := .ret (.err code), frames := rest }
  | .ret .wait =>
    match st.frames with
    | [] => none
    | .capExit saved :: rest =>
      some {
        st with
        ctrl := .ret .wait
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | _ :: rest =>
      some { st with ctrl := .ret .wait, frames := rest }
  | .ret .outOfFuel =>
    match st.frames with
    | [] => none
    | .capExit saved :: rest =>
      some {
        st with
        ctrl := .ret .outOfFuel
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | _ :: rest =>
      some { st with ctrl := .ret .outOfFuel, frames := rest }
  | .ret .blocked =>
    match st.frames with
    | [] => none
    | .capExit saved :: rest =>
      some {
        st with
        ctrl := .ret .blocked
        caps := saved.attenuate st.ambientCap
        frames := rest
      }
    | _ :: rest =>
      some { st with ctrl := .ret .blocked, frames := rest }

/-- Fuel-bounded multi-step execution of the CEK machine. -/
def cekRun : Nat → CekState → CekState
  | 0, st => st
  | fuel + 1, st =>
    match cekStep st with
    | none => st
    | some st' => cekRun fuel st'

/-- Observes a CEK state's outcome: halted states yield their outcome;
    any non-halted state maps cleanly to `.outOfFuel`. -/
def cekObserve (st : CekState) : Outcome Int Nat × CapLog :=
  match st.ctrl, st.frames with
  | .ret o, [] => (o, st.capLog)
  | _, _ => (.outOfFuel, st.capLog)

/-- End-to-end fuel-bounded CEK evaluator. -/
def cekEval (fuel : Nat) (caps : CapSet) (env : CekEnv) (e : CekExpr) :
    Outcome Int Nat × CapLog :=
  cekObserve (cekRun fuel (CekState.init caps env e))

/-- Definitional big-step evaluator (accumulator-threaded capability log). -/
def evalDefAcc (caps : CapSet) (env : CekEnv) (log : CapLog) :
    CekExpr → Outcome Int Nat × CapLog
  | .lit n => (.ok n, log)
  | .var x =>
    match cekLookup env x with
    | some v => (.ok v, log)
    | none => (.wait, log)
  | .letIn x rhs body =>
    match evalDefAcc caps env log rhs with
    | (.ok v, log1) => evalDefAcc caps ((x, v) :: env) log1 body
    | (other, log1) => (other, log1)
  | .binOp op lhs rhs =>
    match evalDefAcc caps env log lhs with
    | (.ok va, log1) =>
      match evalDefAcc caps env log1 rhs with
      | (.ok vb, log2) => (evalBinOp op va vb, log2)
      | (other, log2) => (other, log2)
    | (other, log1) => (other, log1)
  | .perform c arg =>
    match evalDefAcc caps env log arg with
    | (.ok v, log1) =>
      if caps.allow c then (.ok v, (c, caps) :: log1)
      else (.blocked, log1)
    | (other, log1) => (other, log1)
  | .withCaps mask body =>
    evalDefAcc (caps.attenuate mask) env log body
  | .raise code => (.err code, log)
  | .catchE body handler =>
    match evalDefAcc caps env log body with
    | (.ok v, log1) => (.ok v, log1)
    | (.err _, log1) => evalDefAcc caps env log1 handler
    | (.wait, log1) => (.wait, log1)
    | (.outOfFuel, log1) => (.outOfFuel, log1)
    | (.blocked, log1) => (.blocked, log1)
  | .wait => (.wait, log)

/-- Top-level definitional big-step evaluator starting from an empty capability log. -/
def evalDef (caps : CapSet) (env : CekEnv) (e : CekExpr) : Outcome Int Nat × CapLog :=
  evalDefAcc caps env [] e

/-! ### Helper Lemmas & Calculational Adequacy Proofs -/

theorem capSet_attenuate_of_le {a b : CapSet} (h : a.le b) : a.attenuate b = a := by
  cases a with
  | mk fa =>
    cases b with
    | mk fb =>
      unfold CapSet.attenuate
      congr
      funext c
      dsimp only
      cases hfa : fa c with
      | false => rfl
      | true =>
        have hfb : fb c = true := h c hfa
        rw [hfb]
        rfl

theorem cekRun_halted : ∀ (n : Nat) (st : CekState),
    cekStep st = none → cekRun n st = st
  | 0, _, _ => rfl
  | n + 1, st, h => by
    unfold cekRun
    rw [h]

theorem cekRun_add : ∀ (a b : Nat) (st : CekState),
    cekRun (a + b) st = cekRun b (cekRun a st)
  | 0, b, st => by
    rw [Nat.zero_add]
    rfl
  | a + 1, b, st => by
    rw [Nat.succ_add]
    change (match cekStep st with | none => st | some st' => cekRun (a + b) st') =
      cekRun b (match cekStep st with | none => st | some st' => cekRun a st')
    cases h : cekStep st with
    | none => exact (cekRun_halted b st h).symm
    | some st' => exact cekRun_add a b st'

theorem cekRun_deterministic (fuel : Nat) (st : CekState) {r1 r2 : CekState}
    (h1 : cekRun fuel st = r1) (h2 : cekRun fuel st = r2) : r1 = r2 :=
  h1.symm.trans h2

theorem cekStep_none_of_ret_nil (st : CekState) (o : Outcome Int Nat)
    (hCtrl : st.ctrl = .ret o) (hFrames : st.frames = []) :
    cekStep st = none := by
  rcases st with ⟨ctrl, frames, caps, amb, log⟩
  dsimp only at hCtrl hFrames
  subst hCtrl; subst hFrames
  cases o <;> rfl

theorem cekRun_fuel_mono {f1 f2 : Nat} (hle : f1 ≤ f2) (st : CekState) (o : Outcome Int Nat)
    (hCtrl : (cekRun f1 st).ctrl = .ret o) (hFrames : (cekRun f1 st).frames = []) :
    cekRun f2 st = cekRun f1 st := by
  have hDiff : f1 + (f2 - f1) = f2 := Nat.add_sub_of_le hle
  rw [← hDiff, cekRun_add]
  exact cekRun_halted (f2 - f1) (cekRun f1 st) (cekStep_none_of_ret_nil _ o hCtrl hFrames)

theorem cekEval_fuel_mono {f1 f2 : Nat} (hle : f1 ≤ f2)
    (caps : CapSet) (env : CekEnv) (e : CekExpr)
    (hNotFuel : (cekEval f1 caps env e).1 ≠ .outOfFuel) :
    cekEval f2 caps env e = cekEval f1 caps env e := by
  unfold cekEval cekObserve at hNotFuel
  cases hCtrl : (cekRun f1 (CekState.init caps env e)).ctrl with
  | eval _ _ =>
    rw [hCtrl] at hNotFuel
    exact absurd rfl hNotFuel
  | ret o =>
    cases hFrames : (cekRun f1 (CekState.init caps env e)).frames with
    | cons _ _ =>
      rw [hCtrl, hFrames] at hNotFuel
      exact absurd rfl hNotFuel
    | nil =>
      have hEq := cekRun_fuel_mono hle (CekState.init caps env e) o hCtrl hFrames
      unfold cekEval
      rw [hEq]

theorem evalBinOp_ne_outOfFuel (op : BinOp) (a b : Int) :
    evalBinOp op a b ≠ .outOfFuel := by
  cases op with
  | add => intro h; cases h
  | sub => intro h; cases h
  | mul => intro h; cases h
  | div =>
    unfold evalBinOp
    dsimp only
    cases h : decide (b = 0) with
    | true =>
      have hb : b = 0 := of_decide_eq_true h
      rw [if_pos hb]
      intro hc; cases hc
    | false =>
      have hb : b ≠ 0 := of_decide_eq_false h
      rw [if_neg hb]
      intro hc; cases hc

theorem evalDefAcc_ne_outOfFuel : ∀ (e : CekExpr) (caps : CapSet) (env : CekEnv) (log : CapLog),
    (evalDefAcc caps env log e).1 ≠ .outOfFuel
  | .lit _, _, _, _ => fun h => by cases h
  | .var x, _, env, _ => by
    unfold evalDefAcc
    cases cekLookup env x <;> intro h <;> cases h
  | .letIn x rhs body, caps, env, log => by
    unfold evalDefAcc
    have ihR := evalDefAcc_ne_outOfFuel rhs caps env log
    cases hR : evalDefAcc caps env log rhs with
    | mk o1 log1 =>
      rw [hR] at ihR
      cases o1 with
      | ok v => exact evalDefAcc_ne_outOfFuel body caps ((x, v) :: env) log1
      | err _ => intro h; cases h
      | wait => intro h; cases h
      | outOfFuel => exact ihR
      | blocked => intro h; cases h
  | .binOp op a b, caps, env, log => by
    unfold evalDefAcc
    have ihA := evalDefAcc_ne_outOfFuel a caps env log
    cases hA : evalDefAcc caps env log a with
    | mk oa log1 =>
      rw [hA] at ihA
      cases oa with
      | ok va =>
        dsimp only
        have ihB := evalDefAcc_ne_outOfFuel b caps env log1
        cases hB : evalDefAcc caps env log1 b with
        | mk ob log2 =>
          rw [hB] at ihB
          cases ob with
          | ok vb => exact evalBinOp_ne_outOfFuel op va vb
          | err _ => intro h; cases h
          | wait => intro h; cases h
          | outOfFuel => exact ihB
          | blocked => intro h; cases h
      | err _ => intro h; cases h
      | wait => intro h; cases h
      | outOfFuel => exact ihA
      | blocked => intro h; cases h
  | .perform c arg, caps, env, log => by
    unfold evalDefAcc
    have ihA := evalDefAcc_ne_outOfFuel arg caps env log
    cases hA : evalDefAcc caps env log arg with
    | mk oa log1 =>
      rw [hA] at ihA
      cases oa with
      | ok v =>
        dsimp only
        cases caps.allow c <;> intro h <;> cases h
      | err _ => intro h; cases h
      | wait => intro h; cases h
      | outOfFuel => exact ihA
      | blocked => intro h; cases h
  | .withCaps mask body, caps, env, log =>
    evalDefAcc_ne_outOfFuel body (caps.attenuate mask) env log
  | .raise _, _, _, _ => fun h => by cases h
  | .catchE body handler, caps, env, log => by
    unfold evalDefAcc
    have ihB := evalDefAcc_ne_outOfFuel body caps env log
    cases hB : evalDefAcc caps env log body with
    | mk ob log1 =>
      rw [hB] at ihB
      cases ob with
      | ok _ => intro h; cases h
      | err _ => exact evalDefAcc_ne_outOfFuel handler caps env log1
      | wait => intro h; cases h
      | outOfFuel => exact ihB
      | blocked => intro h; cases h
  | .wait, _, _, _ => fun h => by cases h

theorem evalDef_ne_outOfFuel (caps : CapSet) (env : CekEnv) (e : CekExpr) :
    (evalDef caps env e).1 ≠ .outOfFuel :=
  evalDefAcc_ne_outOfFuel e caps env []

theorem evalDefAcc_fst_indep : ∀ (e : CekExpr) (caps : CapSet) (env : CekEnv) (l1 l2 : CapLog),
    (evalDefAcc caps env l1 e).1 = (evalDefAcc caps env l2 e).1
  | .lit _, _, _, _, _ => rfl
  | .var x, _, env, _, _ => by
    unfold evalDefAcc
    cases cekLookup env x <;> rfl
  | .letIn x rhs body, caps, env, l1, l2 => by
    unfold evalDefAcc
    have ihR := evalDefAcc_fst_indep rhs caps env l1 l2
    cases h1 : evalDefAcc caps env l1 rhs with
    | mk o1 log1 =>
      cases h2 : evalDefAcc caps env l2 rhs with
      | mk o2 log2 =>
        rw [h1, h2] at ihR
        dsimp only at ihR ⊢
        subst ihR
        cases o1 with
        | ok v => exact evalDefAcc_fst_indep body caps ((x, v) :: env) log1 log2
        | err _ | wait | outOfFuel | blocked => rfl
  | .binOp op a b, caps, env, l1, l2 => by
    unfold evalDefAcc
    have ihA := evalDefAcc_fst_indep a caps env l1 l2
    cases hA1 : evalDefAcc caps env l1 a with
    | mk oa1 log1 =>
      cases hA2 : evalDefAcc caps env l2 a with
      | mk oa2 log2 =>
        rw [hA1, hA2] at ihA
        dsimp only at ihA ⊢
        subst ihA
        cases oa1 with
        | ok va =>
          dsimp only
          have ihB := evalDefAcc_fst_indep b caps env log1 log2
          cases hB1 : evalDefAcc caps env log1 b with
          | mk ob1 log1' =>
            cases hB2 : evalDefAcc caps env log2 b with
            | mk ob2 log2' =>
              rw [hB1, hB2] at ihB
              dsimp only at ihB
              subst ihB
              cases ob1 <;> rfl
        | err _ | wait | outOfFuel | blocked => rfl
  | .perform c arg, caps, env, l1, l2 => by
    unfold evalDefAcc
    have ihA := evalDefAcc_fst_indep arg caps env l1 l2
    cases h1 : evalDefAcc caps env l1 arg with
    | mk o1 log1 =>
      cases h2 : evalDefAcc caps env l2 arg with
      | mk o2 log2 =>
        rw [h1, h2] at ihA
        dsimp only at ihA ⊢
        subst ihA
        cases o1 with
        | ok _ => cases caps.allow c <;> rfl
        | err _ | wait | outOfFuel | blocked => rfl
  | .withCaps mask body, caps, env, l1, l2 =>
    evalDefAcc_fst_indep body (caps.attenuate mask) env l1 l2
  | .raise _, _, _, _, _ => rfl
  | .catchE body handler, caps, env, l1, l2 => by
    unfold evalDefAcc
    have ihB := evalDefAcc_fst_indep body caps env l1 l2
    cases h1 : evalDefAcc caps env l1 body with
    | mk o1 log1 =>
      cases h2 : evalDefAcc caps env l2 body with
      | mk o2 log2 =>
        rw [h1, h2] at ihB
        dsimp only at ihB ⊢
        subst ihB
        cases o1 with
        | err _ => exact evalDefAcc_fst_indep handler caps env log1 log2
        | ok _ | wait | outOfFuel | blocked => rfl
  | .wait, _, _, _, _ => rfl

/-- Exact computable CEK step count needed to evaluate `e` to a return configuration. -/
def cekSteps (caps : CapSet) (env : CekEnv) : CekExpr → Nat
  | .lit _ => 1
  | .var _ => 1
  | .raise _ => 1
  | .wait => 1
  | .letIn x rhs body =>
    match (evalDefAcc caps env [] rhs).1 with
    | .ok v => 1 + cekSteps caps env rhs + 1 + cekSteps caps ((x, v) :: env) body
    | _ => 1 + cekSteps caps env rhs + 1
  | .binOp _ a b =>
    match (evalDefAcc caps env [] a).1 with
    | .ok _ => 1 + cekSteps caps env a + 1 + cekSteps caps env b + 1
    | _ => 1 + cekSteps caps env a + 1
  | .perform _ arg =>
    1 + cekSteps caps env arg + 1
  | .withCaps mask body =>
    1 + cekSteps (caps.attenuate mask) env body + 1
  | .catchE body handler =>
    match (evalDefAcc caps env [] body).1 with
    | .err _ => 1 + cekSteps caps env body + 1 + cekSteps caps env handler
    | _ => 1 + cekSteps caps env body + 1

private theorem cekRun_one_add (n : Nat) (st : CekState) :
    cekRun (1 + n) st = cekRun n (cekRun 1 st) :=
  cekRun_add 1 n st

/-- Master Calculational Adequacy Lemma over arbitrary continuation stacks:
    evaluating `e` on top of any frame stack `frames` under `caps ≤ amb` reaches
    the exact big-step return configuration `evalDefAcc caps env log e` in
    exactly `cekSteps caps env e` small steps! -/
theorem cekRun_adequacy_stack :
    ∀ (e : CekExpr) (caps amb : CapSet) (env : CekEnv) (frames : List CekFrame)
      (log : CapLog) (extra : Nat),
      caps.le amb →
      cekRun (cekSteps caps env e + extra) ⟨.eval e env, frames, caps, amb, log⟩ =
        cekRun extra ⟨.ret (evalDefAcc caps env log e).1, frames, caps, amb,
          (evalDefAcc caps env log e).2⟩
  | .lit n, caps, amb, env, frames, log, extra, _ => by
    unfold cekSteps evalDefAcc
    rw [Nat.add_comm 1 extra]
    rfl
  | .var x, caps, amb, env, frames, log, extra, _ => by
    unfold cekSteps evalDefAcc
    rw [Nat.add_comm 1 extra]
    cases h : cekLookup env x <;> simp only [cekRun, cekStep, h]
  | .raise code, caps, amb, env, frames, log, extra, _ => by
    unfold cekSteps evalDefAcc
    rw [Nat.add_comm 1 extra]
    rfl
  | .wait, caps, amb, env, frames, log, extra, _ => by
    unfold cekSteps evalDefAcc
    rw [Nat.add_comm 1 extra]
    rfl
  | .letIn x rhs body, caps, amb, env, frames, log, extra, hLe => by
    have hFst := evalDefAcc_fst_indep rhs caps env [] log
    cases hR : evalDefAcc caps env log rhs with
    | mk o1 log1 =>
      rw [hR] at hFst
      dsimp only at hFst
      unfold cekSteps
      rw [hFst]
      unfold evalDefAcc
      rw [hR]
      cases o1 with
      | ok v =>
        have hStep1 :
            cekRun (1 + cekSteps caps env rhs + 1 + cekSteps caps ((x, v) :: env) body + extra)
              ⟨.eval (.letIn x rhs body) env, frames, caps, amb, log⟩ =
            cekRun (cekSteps caps env rhs + (1 + cekSteps caps ((x, v) :: env) body + extra))
              ⟨.eval rhs env, .letBind x body env :: frames, caps, amb, log⟩ := by
          have hAssoc :
              1 + cekSteps caps env rhs + 1 + cekSteps caps ((x, v) :: env) body + extra =
              1 + (cekSteps caps env rhs + (1 + cekSteps caps ((x, v) :: env) body + extra)) := by
            omega
          rw [hAssoc, cekRun_one_add]
          rfl
        rw [hStep1]
        rw [cekRun_adequacy_stack rhs caps amb env (.letBind x body env :: frames) log _ hLe]
        rw [hR]
        dsimp only
        have hStep2 :
            cekRun (1 + cekSteps caps ((x, v) :: env) body + extra)
              ⟨.ret (.ok v), .letBind x body env :: frames, caps, amb, log1⟩ =
            cekRun (cekSteps caps ((x, v) :: env) body + extra)
              ⟨.eval body ((x, v) :: env), frames, caps, amb, log1⟩ := by
          have hAssoc2 :
              1 + cekSteps caps ((x, v) :: env) body + extra =
              1 + (cekSteps caps ((x, v) :: env) body + extra) := by omega
          rw [hAssoc2, cekRun_one_add]
          rfl
        rw [hStep2]
        exact cekRun_adequacy_stack body caps amb ((x, v) :: env) frames log1 extra hLe
      | err c =>
        have hAssoc : 1 + cekSteps caps env rhs + 1 + extra = 1 + (cekSteps caps env rhs + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack rhs caps amb env (.letBind x body env :: frames) log (1 + extra) hLe]
        rw [hR]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | wait =>
        have hAssoc : 1 + cekSteps caps env rhs + 1 + extra = 1 + (cekSteps caps env rhs + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack rhs caps amb env (.letBind x body env :: frames) log (1 + extra) hLe]
        rw [hR]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | outOfFuel =>
        have hAssoc : 1 + cekSteps caps env rhs + 1 + extra = 1 + (cekSteps caps env rhs + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack rhs caps amb env (.letBind x body env :: frames) log (1 + extra) hLe]
        rw [hR]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | blocked =>
        have hAssoc : 1 + cekSteps caps env rhs + 1 + extra = 1 + (cekSteps caps env rhs + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack rhs caps amb env (.letBind x body env :: frames) log (1 + extra) hLe]
        rw [hR]
        dsimp only
        rw [cekRun_one_add]
        rfl
  | .binOp op a b, caps, amb, env, frames, log, extra, hLe => by
    have hFstA := evalDefAcc_fst_indep a caps env [] log
    cases hA : evalDefAcc caps env log a with
    | mk oa log1 =>
      rw [hA] at hFstA
      dsimp only at hFstA
      unfold cekSteps
      rw [hFstA]
      unfold evalDefAcc
      rw [hA]
      cases oa with
      | ok va =>
        have hAssoc1 :
            1 + cekSteps caps env a + 1 + cekSteps caps env b + 1 + extra =
            1 + (cekSteps caps env a + (1 + (cekSteps caps env b + (1 + extra)))) := by omega
        rw [hAssoc1, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack a caps amb env (.binL op b env :: frames) log _ hLe]
        rw [hA]
        dsimp only
        rw [cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack b caps amb env (.binR op va :: frames) log1 (1 + extra) hLe]
        cases hB : evalDefAcc caps env log1 b with
        | mk ob log2 =>
          dsimp only
          cases ob <;> (rw [cekRun_one_add]; rfl)
      | err c =>
        have hAssoc : 1 + cekSteps caps env a + 1 + extra = 1 + (cekSteps caps env a + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack a caps amb env (.binL op b env :: frames) log (1 + extra) hLe]
        rw [hA]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | wait =>
        have hAssoc : 1 + cekSteps caps env a + 1 + extra = 1 + (cekSteps caps env a + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack a caps amb env (.binL op b env :: frames) log (1 + extra) hLe]
        rw [hA]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | outOfFuel =>
        have hAssoc : 1 + cekSteps caps env a + 1 + extra = 1 + (cekSteps caps env a + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack a caps amb env (.binL op b env :: frames) log (1 + extra) hLe]
        rw [hA]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | blocked =>
        have hAssoc : 1 + cekSteps caps env a + 1 + extra = 1 + (cekSteps caps env a + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack a caps amb env (.binL op b env :: frames) log (1 + extra) hLe]
        rw [hA]
        dsimp only
        rw [cekRun_one_add]
        rfl
  | .perform c arg, caps, amb, env, frames, log, extra, hLe => by
    unfold cekSteps evalDefAcc
    have hAssoc : 1 + cekSteps caps env arg + 1 + extra = 1 + (cekSteps caps env arg + (1 + extra)) := by omega
    rw [hAssoc, cekRun_one_add]
    dsimp only [cekRun, cekStep]
    rw [cekRun_adequacy_stack arg caps amb env (.perfWait c :: frames) log (1 + extra) hLe]
    cases hA : evalDefAcc caps env log arg with
    | mk oa log1 =>
      dsimp only
      cases oa with
      | ok v =>
        rw [cekRun_one_add]
        dsimp only [cekRun, cekStep]
        cases hAllow : caps.allow c <;> simp only [hAllow, Bool.false_eq_true, ↓reduceIte]
      | err _ | wait | outOfFuel | blocked =>
        rw [cekRun_one_add]
        rfl
  | .withCaps mask body, caps, amb, env, frames, log, extra, hLe => by
    unfold cekSteps evalDefAcc
    have hAssoc :
        1 + cekSteps (caps.attenuate mask) env body + 1 + extra =
        1 + (cekSteps (caps.attenuate mask) env body + (1 + extra)) := by omega
    rw [hAssoc, cekRun_one_add]
    dsimp only [cekRun, cekStep]
    have hSub : (caps.attenuate mask).le amb :=
      CapSet.le_trans (CapSet.attenuate_le_left caps mask) hLe
    rw [cekRun_adequacy_stack body (caps.attenuate mask) amb env (.capExit caps :: frames) log (1 + extra) hSub]
    have hRestore : caps.attenuate amb = caps := capSet_attenuate_of_le hLe
    cases hB : evalDefAcc (caps.attenuate mask) env log body with
    | mk ob log1 =>
      dsimp only
      cases ob <;> (rw [cekRun_one_add]; dsimp only [cekRun, cekStep]; rw [hRestore])
  | .catchE body handler, caps, amb, env, frames, log, extra, hLe => by
    have hFstB := evalDefAcc_fst_indep body caps env [] log
    cases hB : evalDefAcc caps env log body with
    | mk ob log1 =>
      rw [hB] at hFstB
      dsimp only at hFstB
      unfold cekSteps
      rw [hFstB]
      unfold evalDefAcc
      rw [hB]
      have hRestore : caps.attenuate amb = caps := capSet_attenuate_of_le hLe
      cases ob with
      | ok v =>
        have hAssoc : 1 + cekSteps caps env body + 1 + extra = 1 + (cekSteps caps env body + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack body caps amb env (.catchF handler env caps :: frames) log (1 + extra) hLe]
        rw [hB]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | err c =>
        have hAssoc :
            1 + cekSteps caps env body + 1 + cekSteps caps env handler + extra =
            1 + (cekSteps caps env body + (1 + (cekSteps caps env handler + extra))) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack body caps amb env (.catchF handler env caps :: frames) log _ hLe]
        rw [hB]
        dsimp only
        rw [cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [hRestore]
        exact cekRun_adequacy_stack handler caps amb env frames log1 extra hLe
      | wait =>
        have hAssoc : 1 + cekSteps caps env body + 1 + extra = 1 + (cekSteps caps env body + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack body caps amb env (.catchF handler env caps :: frames) log (1 + extra) hLe]
        rw [hB]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | outOfFuel =>
        have hAssoc : 1 + cekSteps caps env body + 1 + extra = 1 + (cekSteps caps env body + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack body caps amb env (.catchF handler env caps :: frames) log (1 + extra) hLe]
        rw [hB]
        dsimp only
        rw [cekRun_one_add]
        rfl
      | blocked =>
        have hAssoc : 1 + cekSteps caps env body + 1 + extra = 1 + (cekSteps caps env body + (1 + extra)) := by omega
        rw [hAssoc, cekRun_one_add]
        dsimp only [cekRun, cekStep]
        rw [cekRun_adequacy_stack body caps amb env (.catchF handler env caps :: frames) log (1 + extra) hLe]
        rw [hB]
        dsimp only
        rw [cekRun_one_add]
        rfl

/-- Forward Calculational Adequacy (Completeness): at or above the computable
    fuel bound `cekSteps caps env e`, the small-step CEK machine produces the
    EXACT same `(Outcome, CapLog)` as big-step `evalDef`. -/
theorem cekRun_eq_evalDef (caps : CapSet) (env : CekEnv) (e : CekExpr)
    (fuel : Nat) (hFuel : cekSteps caps env e ≤ fuel) :
    cekEval fuel caps env e = evalDef caps env e := by
  have hSplit : cekSteps caps env e + (fuel - cekSteps caps env e) = fuel :=
    Nat.add_sub_of_le hFuel
  unfold cekEval evalDef CekState.init
  rw [← hSplit]
  rw [cekRun_adequacy_stack e caps caps env [] [] (fuel - cekSteps caps env e) (CapSet.le_refl caps)]
  rw [cekRun_halted (fuel - cekSteps caps env e) _ (cekStep_none_of_ret_nil _ _ rfl rfl)]
  rfl

/-- Backward Calculational Adequacy (Soundness): if the small-step CEK machine
    terminates without `.outOfFuel` under ANY fuel budget `fuel`, its result
    equals big-step `evalDef`. -/
theorem cekRun_implies_evalDef (fuel : Nat) (caps : CapSet) (env : CekEnv) (e : CekExpr)
    (o : Outcome Int Nat) (log : CapLog)
    (hRun : cekEval fuel caps env e = (o, log))
    (hNotFuel : o ≠ .outOfFuel) :
    evalDef caps env e = (o, log) := by
  have hTarget := cekRun_eq_evalDef caps env e (fuel + cekSteps caps env e) (Nat.le_add_left _ _)
  have hMono := cekEval_fuel_mono (Nat.le_add_right fuel (cekSteps caps env e)) caps env e
    (by rw [hRun]; exact hNotFuel)
  rw [← hTarget, hMono, hRun]

/-- Full Bidirectional Calculational Adequacy (`evalDef_iff_cekRun`). -/
theorem evalDef_iff_cekRun (caps : CapSet) (env : CekEnv) (e : CekExpr)
    (o : Outcome Int Nat) (log : CapLog) (hNotFuel : o ≠ .outOfFuel) :
    evalDef caps env e = (o, log) ↔ ∃ fuel, cekEval fuel caps env e = (o, log) := by
  constructor
  · intro hDef
    exact ⟨cekSteps caps env e, by rw [cekRun_eq_evalDef caps env e _ (Nat.le_refl _), hDef]⟩
  · rintro ⟨fuel, hRun⟩
    exact cekRun_implies_evalDef fuel caps env e o log hRun hNotFuel

/-- Steering Isolation: `catchE` NEVER swallows `.wait`, `.blocked`, or `.outOfFuel`. -/
theorem evalDef_catch_preserves_steering (caps : CapSet) (env : CekEnv) (log : CapLog)
    (body handler : CekExpr) (o : Outcome Int Nat) (log1 : CapLog)
    (hBody : evalDefAcc caps env log body = (o, log1))
    (hSteer : o.isSteering = true) :
    evalDefAcc caps env log (.catchE body handler) = (o, log1) := by
  unfold evalDefAcc
  rw [hBody]
  cases o with
  | ok _ | err _ => cases hSteer
  | wait | outOfFuel | blocked => rfl

/-! ### Bridge to `ExtendedCore.evalExt` -/

def varName (n : Nat) : String := String.mk (List.replicate n 'x')

theorem varName_injective {a b : Nat} (h : varName a = varName b) : a = b := by
  unfold varName at h
  have hData : List.replicate a 'x' = List.replicate b 'x' := congrArg String.data h
  have hLen := congrArg List.length hData
  rw [List.length_replicate, List.length_replicate] at hLen
  exact hLen

def IsExtFragment : CekExpr → Prop
  | .lit _ => True
  | .var _ => True
  | .letIn _ rhs body => IsExtFragment rhs ∧ IsExtFragment body
  | .binOp .add lhs rhs => IsExtFragment lhs ∧ IsExtFragment rhs
  | .binOp _ _ _ => False
  | .perform _ _ => False
  | .withCaps _ _ => False
  | .raise _ => True
  | .catchE body handler => IsExtFragment body ∧ IsExtFragment handler
  | .wait => True

def toExtExpr : CekExpr → ExtExpr
  | .lit n => .eLit (.rat (QRat.ofInt n))
  | .var x => .eVar (varName x)
  | .letIn x rhs body => .eLet (varName x) (toExtExpr rhs) (toExtExpr body)
  | .binOp .add lhs rhs => .eAddInt (toExtExpr lhs) (toExtExpr rhs)
  | .binOp _ _ _ => .eBlocked
  | .perform _ _ => .eBlocked
  | .withCaps _ _ => .eBlocked
  | .raise code => .eRaise (varName code)
  | .catchE body handler => .eCatch (toExtExpr body) (toExtExpr handler)
  | .wait => .eWait

def extDepth : CekExpr → Nat
  | .lit _ => 1
  | .var _ => 1
  | .letIn _ rhs body => max (extDepth rhs) (extDepth body) + 1
  | .binOp _ lhs rhs => max (extDepth lhs) (extDepth rhs) + 1
  | .perform _ arg => extDepth arg + 1
  | .withCaps _ body => extDepth body + 1
  | .raise _ => 1
  | .catchE body handler => max (extDepth body) (extDepth handler) + 1
  | .wait => 1

def envToExt : CekEnv → EEnv
  | [] => []
  | (k, v) :: rest => (varName k, .data (.rat (QRat.ofInt v))) :: envToExt rest

def outcomeToExt : Outcome Int Nat → ExtOutcome
  | .ok n => .ok (.data (.rat (QRat.ofInt n)))
  | .err code => .err (varName code)
  | .wait => .wait
  | .outOfFuel => .outOfFuel
  | .blocked => .blocked

private theorem lookupEnv_envToExt : ∀ (env : CekEnv) (x : Nat),
    lookupEnv (varName x) (envToExt env) =
      match cekLookup env x with
      | some v => some (.data (.rat (QRat.ofInt v)))
      | none => none
  | [], _ => rfl
  | (k, v) :: rest, x => by
    unfold envToExt lookupEnv cekLookup
    cases hEq : decide (k = x) with
    | true =>
      have hkx : k = x := of_decide_eq_true hEq
      subst hkx
      rw [if_pos rfl]
      have hStr : (varName k == varName k) = true := beq_iff_eq.mpr rfl
      rw [hStr]
      rfl
    | false =>
      have hne : k ≠ x := of_decide_eq_false hEq
      rw [if_neg hne]
      have hStr : (varName x == varName k) = false := by
        cases hs : (varName x == varName k) with
        | false => rfl
        | true =>
          have heq := varName_injective (beq_iff_eq.mp hs)
          exact absurd heq.symm hne
      rw [hStr]
      exact lookupEnv_envToExt rest x

private theorem qrat_add_ofInt (a b : Int) :
    QRat.add (QRat.ofInt a) (QRat.ofInt b) = QRat.ofInt (a + b) := by
  unfold QRat.add QRat.ofInt
  dsimp only
  congr 1
  simp only [Int.natCast_one, Int.mul_one]

/-- Exact semantic bridge: on the pure/error/wait fragment `IsExtFragment`,
    `ExtendedCore.evalExt` agrees identically with `evalDef` (and preserves `ExtState`). -/
theorem extendedCore_evalDef_bridge :
    ∀ (e : CekExpr) (fuel : Nat) (w : LogicWorld) (st : ExtState)
      (caps : CapSet) (env : CekEnv),
      IsExtFragment e →
      extDepth e ≤ fuel →
      evalExt fuel w st (envToExt env) (toExtExpr e) =
        (outcomeToExt (evalDef caps env e).1, st)
  | .lit n, fuel, w, st, caps, env, _, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f => rfl
  | .var x, fuel, w, st, caps, env, _, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f =>
      unfold evalExt toExtExpr evalDef evalDefAcc
      dsimp only
      rw [lookupEnv_envToExt env x]
      cases cekLookup env x <;> rfl
  | .raise code, fuel, w, st, caps, env, _, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f => rfl
  | .wait, fuel, w, st, caps, env, _, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f => rfl
  | .letIn x rhs body, fuel, w, st, caps, env, ⟨hR, hB⟩, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f =>
      have hDf : max (extDepth rhs) (extDepth body) ≤ f := Nat.le_of_succ_le_succ hFuel
      have hDR : extDepth rhs ≤ f := Nat.le_trans (Nat.le_max_left _ _) hDf
      have hDB : extDepth body ≤ f := Nat.le_trans (Nat.le_max_right _ _) hDf
      simp only [toExtExpr, evalExt]
      rw [extendedCore_evalDef_bridge rhs f w st caps env hR hDR]
      unfold evalDef
      change
        (match (outcomeToExt (evalDefAcc caps env [] rhs).1, st) with
         | (.ok v, st1) => evalExt f w st1 (bindEEnv (envToExt env) (varName x) v) (toExtExpr body)
         | (other, st1) => (other, st1)) =
        (outcomeToExt (match evalDefAcc caps env [] rhs with
          | (.ok v, log1) => evalDefAcc caps ((x, v) :: env) log1 body
          | (other, log1) => (other, log1)).1, st)
      cases hER : evalDefAcc caps env [] rhs with
      | mk o1 log1 =>
        cases o1 with
        | ok v =>
          dsimp only [outcomeToExt]
          have hInd := evalDefAcc_fst_indep body caps ((x, v) :: env) log1 []
          rw [hInd]
          exact extendedCore_evalDef_bridge body f w st caps ((x, v) :: env) hB hDB
        | err _ | wait | outOfFuel | blocked => rfl
  | .binOp .add a b, fuel, w, st, caps, env, ⟨hA, hB⟩, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f =>
      have hDf : max (extDepth a) (extDepth b) ≤ f := Nat.le_of_succ_le_succ hFuel
      have hDA : extDepth a ≤ f := Nat.le_trans (Nat.le_max_left _ _) hDf
      have hDB : extDepth b ≤ f := Nat.le_trans (Nat.le_max_right _ _) hDf
      simp only [toExtExpr, evalExt]
      rw [extendedCore_evalDef_bridge a f w st caps env hA hDA]
      unfold evalDef
      change
        (match (outcomeToExt (evalDefAcc caps env [] a).1, st) with
         | (.ok (.data (.rat qa)), st1) =>
           match evalExt f w st1 (envToExt env) (toExtExpr b) with
           | (.ok (.data (.rat qb)), st2) => (.ok (.data (.rat (QRat.add qa qb))), st2)
           | (.ok _, st2) => (.err "type", st2)
           | (other, st2) => (other, st2)
         | (.ok _, st1) => (.err "type", st1)
         | (other, st1) => (other, st1)) =
        (outcomeToExt (match evalDefAcc caps env [] a with
          | (.ok va, log1) =>
            match evalDefAcc caps env log1 b with
            | (.ok vb, log2) => (evalBinOp .add va vb, log2)
            | (other, log2) => (other, log2)
          | (other, log1) => (other, log1)).1, st)
      cases hEA : evalDefAcc caps env [] a with
      | mk oa log1 =>
        cases oa with
        | ok va =>
          dsimp only [outcomeToExt]
          rw [extendedCore_evalDef_bridge b f w st caps env hB hDB]
          have hInd := evalDefAcc_fst_indep b caps env log1 []
          cases hEB1 : evalDefAcc caps env log1 b with
          | mk ob1 log2 =>
            cases hEB2 : evalDefAcc caps env [] b with
            | mk ob2 log2' =>
              rw [hEB1, hEB2] at hInd
              dsimp only at hInd
              subst hInd
              unfold evalDef
              rw [hEB2]
              cases ob1 with
              | ok vb =>
                dsimp only [outcomeToExt, evalBinOp]
                rw [qrat_add_ofInt]
              | err _ | wait | outOfFuel | blocked => rfl
        | err _ | wait | outOfFuel | blocked => rfl
  | .binOp .sub _ _, _, _, _, _, _, hF, _ => False.elim hF
  | .binOp .mul _ _, _, _, _, _, _, hF, _ => False.elim hF
  | .binOp .div _ _, _, _, _, _, _, hF, _ => False.elim hF
  | .perform _ _, _, _, _, _, _, hF, _ => False.elim hF
  | .withCaps _ _, _, _, _, _, _, hF, _ => False.elim hF
  | .catchE body handler, fuel, w, st, caps, env, ⟨hB, hH⟩, hFuel => by
    cases fuel with
    | zero => exact absurd hFuel (Nat.not_succ_le_zero _)
    | succ f =>
      have hDf : max (extDepth body) (extDepth handler) ≤ f := Nat.le_of_succ_le_succ hFuel
      have hDB : extDepth body ≤ f := Nat.le_trans (Nat.le_max_left _ _) hDf
      have hDH : extDepth handler ≤ f := Nat.le_trans (Nat.le_max_right _ _) hDf
      simp only [toExtExpr, evalExt]
      rw [extendedCore_evalDef_bridge body f w st caps env hB hDB]
      unfold evalDef
      change
        (match (outcomeToExt (evalDefAcc caps env [] body).1, st) with
         | (.ok v, st1) => (ExtOutcome.ok v, st1)
         | (.err _, st1) => evalExt f w st1 (envToExt env) (toExtExpr handler)
         | (.wait, st1) => (ExtOutcome.wait, st1)
         | (.outOfFuel, st1) => (ExtOutcome.outOfFuel, st1)
         | (.blocked, st1) => (ExtOutcome.blocked, st1)
         | (.eff tag arg kv kb ke, st1) => (ExtOutcome.eff tag arg kv kb ke, st1)) =
        (outcomeToExt (match evalDefAcc caps env [] body with
          | (.ok v, log1) => (Outcome.ok v, log1)
          | (.err _, log1) => evalDefAcc caps env log1 handler
          | (.wait, log1) => (Outcome.wait, log1)
          | (.outOfFuel, log1) => (Outcome.outOfFuel, log1)
          | (.blocked, log1) => (Outcome.blocked, log1)).1, st)
      cases hEB : evalDefAcc caps env [] body with
      | mk ob log1 =>
        cases ob with
        | ok _ => rfl
        | err _ =>
          dsimp only [outcomeToExt]
          have hInd := evalDefAcc_fst_indep handler caps env log1 []
          rw [hInd]
          exact extendedCore_evalDef_bridge handler f w st caps env hH hDH
        | wait | outOfFuel | blocked => rfl

/-- End-to-End `ExtendedCore` <-> CEK Adequacy Bridge: running the defunctionalized
    CEK machine at sufficient fuel matches `ExtendedCore.evalExt` identically! -/
theorem extendedCore_cekRun_bridge (e : CekExpr) (extFuel cekFuel : Nat)
    (w : LogicWorld) (st : ExtState) (caps : CapSet) (env : CekEnv)
    (hFrag : IsExtFragment e) (hExt : extDepth e ≤ extFuel) (hCek : cekSteps caps env e ≤ cekFuel) :
    evalExt extFuel w st (envToExt env) (toExtExpr e) =
      (outcomeToExt (cekEval cekFuel caps env e).1, st) := by
  rw [cekRun_eq_evalDef caps env e cekFuel hCek]
  exact extendedCore_evalDef_bridge e extFuel w st caps env hFrag hExt

/-! ### Capability Non-Escalation & `Fiber` Interface Attenuation Bridge -/

theorem cekStep_preserves_capInv {B : CapSet} (st st' : CekState)
    (hCaps : st.caps.le B) (hAmb : st.ambientCap.le B) (hLog : LogBounded B st.capLog)
    (hStep : cekStep st = some st') :
    st'.caps.le B ∧ st'.ambientCap.le B ∧ LogBounded B st'.capLog := by
  rcases st with ⟨ctrl, frames, caps, amb, log⟩
  dsimp only at hCaps hAmb hLog
  cases ctrl with
  | eval e env =>
    cases e with
    | lit _ | raise _ | wait | letIn _ _ _ | binOp _ _ _ | perform _ _ | catchE _ _ =>
      unfold cekStep at hStep
      injection hStep with hEq
      subst hEq
      exact ⟨hCaps, hAmb, hLog⟩
    | var x =>
      unfold cekStep at hStep
      dsimp only at hStep
      cases hL : cekLookup env x <;> (rw [hL] at hStep; injection hStep with hEq; subst hEq; exact ⟨hCaps, hAmb, hLog⟩)
    | withCaps mask body =>
      unfold cekStep at hStep
      injection hStep with hEq
      subst hEq
      exact ⟨CapSet.le_trans (CapSet.attenuate_le_left caps mask) hCaps, hAmb, hLog⟩
  | ret o =>
    cases o with
    | ok v =>
      cases frames with
      | nil => cases hStep
      | cons f rest =>
        cases f with
        | letBind _ _ _ | binL _ _ _ | binR _ _ | catchF _ _ _ =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨hCaps, hAmb, hLog⟩
        | perfWait c =>
          unfold cekStep at hStep
          dsimp only at hStep
          cases hA : caps.allow c with
          | true =>
            rw [hA] at hStep
            injection hStep with hEq
            subst hEq
            refine ⟨hCaps, hAmb, ?_⟩
            intro entry hMem
            cases hMem with
            | head => exact ⟨hCaps c hA, hCaps⟩
            | tail _ hTail => exact hLog entry hTail
          | false =>
            rw [hA] at hStep
            injection hStep with hEq
            subst hEq
            exact ⟨hCaps, hAmb, hLog⟩
        | capExit saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
    | err code =>
      cases frames with
      | nil => cases hStep
      | cons f rest =>
        cases f with
        | catchF handler env saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
        | capExit saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
        | letBind _ _ _ | binL _ _ _ | binR _ _ | perfWait _ =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨hCaps, hAmb, hLog⟩
    | wait =>
      cases frames with
      | nil => cases hStep
      | cons f rest =>
        cases f with
        | capExit saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
        | letBind _ _ _ | binL _ _ _ | binR _ _ | perfWait _ | catchF _ _ _ =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨hCaps, hAmb, hLog⟩
    | outOfFuel =>
      cases frames with
      | nil => cases hStep
      | cons f rest =>
        cases f with
        | capExit saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
        | letBind _ _ _ | binL _ _ _ | binR _ _ | perfWait _ | catchF _ _ _ =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨hCaps, hAmb, hLog⟩
    | blocked =>
      cases frames with
      | nil => cases hStep
      | cons f rest =>
        cases f with
        | capExit saved =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨CapSet.le_trans (CapSet.attenuate_le_right saved amb) hAmb, hAmb, hLog⟩
        | letBind _ _ _ | binL _ _ _ | binR _ _ | perfWait _ | catchF _ _ _ =>
          unfold cekStep at hStep
          injection hStep with hEq
          subst hEq
          exact ⟨hCaps, hAmb, hLog⟩

/-- Capability Non-Escalation (`cek_no_cap_escalation`): across ANY fuel budget
    and ANY initial frame stack, active capabilities and every emitted capability
    log entry remain strictly bounded by `B` whenever `st.caps ≤ B` and `st.ambientCap ≤ B`. -/
theorem cek_no_cap_escalation {B : CapSet} :
    ∀ (fuel : Nat) (st : CekState),
      st.caps.le B → st.ambientCap.le B → LogBounded B st.capLog →
      (cekRun fuel st).caps.le B ∧ LogBounded B (cekRun fuel st).capLog
  | 0, _, hCaps, _, hLog => ⟨hCaps, hLog⟩
  | fuel + 1, st, hCaps, hAmb, hLog => by
    unfold cekRun
    cases hStep : cekStep st with
    | none => exact ⟨hCaps, hLog⟩
    | some st' =>
      have ⟨hC', hA', hL'⟩ := cekStep_preserves_capInv st st' hCaps hAmb hLog hStep
      exact cek_no_cap_escalation fuel st' hC' hA' hL'

theorem cekEval_no_cap_escalation {B : CapSet} (fuel : Nat) (caps : CapSet)
    (env : CekEnv) (e : CekExpr) (hLe : caps.le B) :
    LogBounded B (cekEval fuel caps env e).2 := by
  have hRun := cek_no_cap_escalation fuel (CekState.init caps env e) hLe hLe
    (fun _ h => by cases h)
  unfold cekEval cekObserve
  cases (cekRun fuel (CekState.init caps env e)).ctrl with
  | eval _ _ => exact hRun.2
  | ret _ =>
    cases (cekRun fuel (CekState.init caps env e)).frames <;> exact hRun.2

/-- Host capability interface in `Lion.Interface` bridging CEK capability logs to `Fiber`. -/
def capHostInterface : Interface where
  World := CapSet
  Cmd := Cap
  Reply := fun _ => Unit
  step := fun c w _ v => w.allow c = true ∧ v = w

def capLogToRestrictedTree {B : CapSet} :
    (log : CapLog) → LogBounded B log →
    Tree (restrict capHostInterface (fun c => B.allow c = true)) Unit
  | [], _ => .ret ()
  | entry :: rest, hLog =>
    let hHead : B.allow entry.1 = true := (hLog entry (.head _)).1
    let hTail : LogBounded B rest := fun x hx => hLog x (.tail _ hx)
    .call ⟨entry.1, hHead⟩ (fun _ => capLogToRestrictedTree rest hTail)

/-- Bridge to `Fiber.restrict_blocks_forbidden`: no capability forbidden by `B`
    (`B.allow c = false`) can ever appear in the `Fiber`-translated interaction tree
    of a CEK execution bounded by `B`. -/
theorem cek_fiber_blocks_forbidden {B : CapSet} (fuel : Nat) (caps : CapSet)
    (env : CekEnv) (e : CekExpr) (hLe : caps.le B) (c : Cap) (hForbid : B.allow c = false) :
    let hBound := cekEval_no_cap_escalation fuel caps env e hLe
    let t := capLogToRestrictedTree (cekEval fuel caps env e).2 hBound
    ¬ usesCmd c (Morphism.mapTree (subMorphism capHostInterface (fun k => B.allow k = true)) t) := by
  intro hBound t
  exact restrict_blocks_forbidden capHostInterface (fun k => B.allow k = true) t c
    (fun hTrue => by dsimp only at hTrue; rw [hForbid] at hTrue; cases hTrue)

/-! ### Differential Conformance Equivalence Specification -/

abbrev EvalImpl := Nat → CapSet → CekEnv → CekExpr → Outcome Int Nat × CapLog

/-- An evaluator implementation satisfies `AdequateEval` iff it is fuel-monotone
    on non-`outOfFuel` outcomes and eventually agrees with definitional `evalDef`. -/
structure AdequateEval (E : EvalImpl) : Prop where
  fuelMono : ∀ f1 f2 caps env e, f1 ≤ f2 → (E f1 caps env e).1 ≠ .outOfFuel →
    E f2 caps env e = E f1 caps env e
  eventualDef : ∀ caps env e, ∃ k, ∀ fuel, k ≤ fuel → E fuel caps env e = evalDef caps env e

/-- Step-exact conformance: agrees with `cekEval` at EVERY fuel budget. -/
def StepExactEval (E : EvalImpl) : Prop :=
  ∀ fuel caps env e, E fuel caps env e = cekEval fuel caps env e

theorem cekEval_is_adequate : AdequateEval cekEval where
  fuelMono := fun _ _ caps env e hle hnf => cekEval_fuel_mono hle caps env e hnf
  eventualDef := fun caps env e => ⟨cekSteps caps env e, cekRun_eq_evalDef caps env e⟩

theorem cekEval_is_stepExact : StepExactEval cekEval :=
  fun _ _ _ _ => rfl

/-- Differential Conformance Equivalence: any two evaluators satisfying `AdequateEval`
    produce identical `(Outcome, CapLog)` on EVERY input and EVERY pair of fuel budgets
    where neither runs out of fuel, AND agree identically above `max k1 k2`. -/
theorem diffConformance_agrees {E1 E2 : EvalImpl}
    (h1 : AdequateEval E1) (h2 : AdequateEval E2)
    (caps : CapSet) (env : CekEnv) (e : CekExpr) :
    (∀ f1 f2, (E1 f1 caps env e).1 ≠ .outOfFuel → (E2 f2 caps env e).1 ≠ .outOfFuel →
      E1 f1 caps env e = E2 f2 caps env e) ∧
    (∃ k, ∀ fuel, k ≤ fuel → E1 fuel caps env e = E2 fuel caps env e) := by
  obtain ⟨k1, hk1⟩ := h1.eventualDef caps env e
  obtain ⟨k2, hk2⟩ := h2.eventualDef caps env e
  constructor
  · intro f1 f2 hnf1 hnf2
    have hBig1 : E1 (max f1 k1) caps env e = E1 f1 caps env e :=
      h1.fuelMono f1 (max f1 k1) caps env e (Nat.le_max_left _ _) hnf1
    have hDef1 : E1 (max f1 k1) caps env e = evalDef caps env e :=
      hk1 (max f1 k1) (Nat.le_max_right _ _)
    have hBig2 : E2 (max f2 k2) caps env e = E2 f2 caps env e :=
      h2.fuelMono f2 (max f2 k2) caps env e (Nat.le_max_left _ _) hnf2
    have hDef2 : E2 (max f2 k2) caps env e = evalDef caps env e :=
      hk2 (max f2 k2) (Nat.le_max_right _ _)
    rw [← hBig1, hDef1, ← hDef2, hBig2]
  · refine ⟨max k1 k2, fun fuel hle => ?_⟩
    rw [hk1 fuel (Nat.le_trans (Nat.le_max_left _ _) hle),
        hk2 fuel (Nat.le_trans (Nat.le_max_right _ _) hle)]

/-- Step-exact Differential Conformance Equivalence: two step-exact evaluators produce
    bit-identical outcomes on EVERY input and EVERY fuel budget (including `.outOfFuel`). -/
theorem diffConformance_exact_agrees {E1 E2 : EvalImpl}
    (h1 : StepExactEval E1) (h2 : StepExactEval E2)
    (fuel : Nat) (caps : CapSet) (env : CekEnv) (e : CekExpr) :
    E1 fuel caps env e = E2 fuel caps env e := by
  rw [h1 fuel caps env e, h2 fuel caps env e]

/-- Discrepancy Soundness: ANY single non-`outOfFuel` differential discrepancy against
    an adequate reference oracle `E1` constructively witnesses a semantic bug in `E2`. -/
theorem diffConformance_witnesses_bug {E1 E2 : EvalImpl}
    (h1 : AdequateEval E1)
    (caps : CapSet) (env : CekEnv) (e : CekExpr) (f1 f2 : Nat)
    (hnf1 : (E1 f1 caps env e).1 ≠ .outOfFuel)
    (hnf2 : (E2 f2 caps env e).1 ≠ .outOfFuel)
    (hDiff : E1 f1 caps env e ≠ E2 f2 caps env e) :
    ¬ AdequateEval E2 := by
  intro h2
  exact hDiff ((diffConformance_agrees h1 h2 caps env e).1 f1 f2 hnf1 hnf2)

/-! ## 2. Deterministic Simulation Testing (DST) Replay Invariance (`VirtualClock`, `FaultSchedule`, `SimTrace`) -/

abbrev NodeId := Nat
abbrev VirtualClock := Nat
abbrev SimSeed := Nat

/-- Pure deterministic LCG PRNG step over `Nat`. -/
def prngNext (s : SimSeed) : SimSeed × Nat :=
  let s' := (s * 1103515245 + 12345) % 2147483648
  (s', s' % 1024)

inductive FaultAction : Type where
  | drop (src dst : NodeId)
  | delay (src dst : NodeId) (delta : Nat)
  | partition (a b : NodeId)
  | crash (node : NodeId)
  | recover (node : NodeId)
  deriving DecidableEq, Repr

structure FaultSchedule : Type where
  faultsAt : VirtualClock → List FaultAction

def isCrashedTrigger (fs : FaultSchedule) (t : VirtualClock) (n : NodeId) : Bool :=
  (fs.faultsAt t).any fun
    | .crash m => decide (m = n)
    | _ => false

def isRecoverTrigger (fs : FaultSchedule) (t : VirtualClock) (n : NodeId) : Bool :=
  (fs.faultsAt t).any fun
    | .recover m => decide (m = n)
    | _ => false

def isDroppedOrPartitioned (fs : FaultSchedule) (t : VirtualClock) (src dst : NodeId) : Bool :=
  (fs.faultsAt t).any fun
    | .drop s d => decide (s = src) && decide (d = dst)
    | .partition a b =>
      (decide (a = src) && decide (b = dst)) || (decide (a = dst) && decide (b = src))
    | _ => false

def delayOf (fs : FaultSchedule) (t : VirtualClock) (src dst : NodeId) : Nat :=
  (fs.faultsAt t).foldl (fun acc act =>
    match act with
    | .delay s d delta =>
      if s = src ∧ d = dst then acc + delta else acc
    | _ => acc) 0

structure SimMsg : Type where
  src : NodeId
  dst : NodeId
  deliverAt : VirtualClock
  payload : Nat
  deriving DecidableEq, Repr

structure NodeState : Type where
  crashed : Bool
  stateVal : Nat
  deliveredCount : Nat
  deriving DecidableEq, Repr

structure SimCluster : Type where
  clock : VirtualClock
  seed : SimSeed
  nodeCount : Nat
  nodes : NodeId → NodeState
  queue : List SimMsg
  localEvent : VirtualClock → NodeId → Option Nat

structure SimEvent : Type where
  tick : VirtualClock
  prngSample : Nat
  delivered : List (NodeId × NodeId × Nat)
  invOk : Bool
  deriving DecidableEq, Repr

abbrev SimTrace := List SimEvent

def updateNode (nodes : NodeId → NodeState) (target : NodeId) (ns : NodeState) :
    NodeId → NodeState :=
  fun n => if n = target then ns else nodes n

def applyLifecycle (fs : FaultSchedule) (t : VirtualClock)
    (nodes : NodeId → NodeState) : NodeId → NodeState :=
  fun n =>
    let cur := nodes n
    if isCrashedTrigger fs t n then { cur with crashed := true }
    else if isRecoverTrigger fs t n then { cur with crashed := false }
    else cur

def applyLocalEvents (t : VirtualClock) (localEvent : VirtualClock → NodeId → Option Nat)
    (nodes : NodeId → NodeState) : NodeId → NodeState :=
  fun n =>
    let cur := nodes n
    if cur.crashed then cur
    else
      match localEvent t n with
      | some v => { cur with stateVal := cur.stateVal + v }
      | none => cur

/-- Deterministic ordered queue processing at tick `t`:
    - Future messages (`t < m.deliverAt`) remain queued.
    - Dropped / partitioned messages are discarded.
    - Delayed messages (`delayOf > 0`) are requeued at `t + delay`.
    - Messages to crashed nodes are discarded.
    - Remaining ready messages are delivered in exact queue order. -/
def processMsgs (fs : FaultSchedule) (t : VirtualClock) :
    List SimMsg → (NodeId → NodeState) →
    (NodeId → NodeState) × List SimMsg × List (NodeId × NodeId × Nat)
  | [], nodes => (nodes, [], [])
  | m :: rest, nodes =>
    if t < m.deliverAt then
      let (nodes', remQ, deliv) := processMsgs fs t rest nodes
      (nodes', m :: remQ, deliv)
    else if isDroppedOrPartitioned fs t m.src m.dst then
      processMsgs fs t rest nodes
    else
      let d := delayOf fs t m.src m.dst
      if 0 < d then
        let (nodes', remQ, deliv) := processMsgs fs t rest nodes
        (nodes', { m with deliverAt := t + d } :: remQ, deliv)
      else
        let dstSt := nodes m.dst
        if dstSt.crashed then
          processMsgs fs t rest nodes
        else
          let dstSt' : NodeState := {
            dstSt with
            stateVal := dstSt.stateVal + m.payload
            deliveredCount := dstSt.deliveredCount + 1
          }
          let nodes1 := updateNode nodes m.dst dstSt'
          let (nodes', remQ, deliv) := processMsgs fs t rest nodes1
          (nodes', remQ, (m.src, m.dst, m.payload) :: deliv)

/-- One deterministic simulation tick with an explicit safety monitor. -/
def simStep (monitor : SimCluster → Bool) (fs : FaultSchedule) (cl : SimCluster) :
    SimCluster × SimEvent :=
  let t := cl.clock
  let (seed', randVal) := prngNext cl.seed
  let nodes1 := applyLifecycle fs t cl.nodes
  let (nodes2, remQueue, delivered) := processMsgs fs t cl.queue nodes1
  let nodes3 := applyLocalEvents t cl.localEvent nodes2
  let gossipQueue :=
    if 0 < cl.nodeCount then
      let src := randVal % cl.nodeCount
      let dst := (randVal + 1) % cl.nodeCount
      if (nodes3 src).crashed then remQueue
      else remQueue ++ [{ src := src, dst := dst, deliverAt := t + 1, payload := (randVal % 7) + 1 }]
    else remQueue
  let cl' : SimCluster := {
    clock := t + 1
    seed := seed'
    nodeCount := cl.nodeCount
    nodes := nodes3
    queue := gossipQueue
    localEvent := cl.localEvent
  }
  let ev : SimEvent := {
    tick := t
    prngSample := randVal
    delivered := delivered
    invOk := monitor cl'
  }
  (cl', ev)

/-- Runs the deterministic simulator for `steps` logical ticks. -/
def simRun (monitor : SimCluster → Bool) :
    Nat → FaultSchedule → SimCluster → SimCluster × SimTrace
  | 0, _, cl => (cl, [])
  | n + 1, fs, cl =>
    let (cl1, ev) := simStep monitor fs cl
    let (clFinal, rest) := simRun monitor n fs cl1
    (clFinal, ev :: rest)

/-- External host metadata (wall-clock timestamp & host scheduling nonce) that
    a deterministic simulator MUST ignore. -/
structure HostContext : Type where
  wallClockNs : Nat
  hostOrderNonce : Nat
  deriving DecidableEq, Repr

def simRunWithHost (monitor : SimCluster → Bool) (_host : HostContext)
    (steps : Nat) (fs : FaultSchedule) (init : SimCluster) : SimCluster × SimTrace :=
  simRun monitor steps fs init

theorem simRun_deterministic (monitor : SimCluster → Bool) (steps : Nat)
    (fs : FaultSchedule) (init : SimCluster) {r1 r2 : SimCluster × SimTrace}
    (h1 : simRun monitor steps fs init = r1)
    (h2 : simRun monitor steps fs init = r2) : r1 = r2 :=
  h1.symm.trans h2

theorem simRun_host_independent (monitor : SimCluster → Bool) (h1 h2 : HostContext)
    (steps : Nat) (fs : FaultSchedule) (init : SimCluster) :
    simRunWithHost monitor h1 steps fs init = simRunWithHost monitor h2 steps fs init := rfl

theorem simRun_trace_length (monitor : SimCluster → Bool) :
    ∀ (k : Nat) (fs : FaultSchedule) (init : SimCluster),
      (simRun monitor k fs init).2.length = k
  | 0, _, _ => rfl
  | k + 1, fs, init => by
    unfold simRun
    dsimp only
    exact congrArg Nat.succ (simRun_trace_length monitor k fs (simStep monitor fs init).1)

theorem simRun_clock_advances (monitor : SimCluster → Bool) :
    ∀ (k : Nat) (fs : FaultSchedule) (init : SimCluster),
      (simRun monitor k fs init).1.clock = init.clock + k
  | 0, _, _ => rfl
  | k + 1, fs, init => by
    change (simRun monitor k fs (simStep monitor fs init).1).1.clock = init.clock + (k + 1)
    have ih := simRun_clock_advances monitor k fs (simStep monitor fs init).1
    have hStepClk : (simStep monitor fs init).1.clock = init.clock + 1 := rfl
    rw [ih, hStepClk]
    exact Nat.add_right_comm init.clock 1 k

/-- Prefix / Resume Consistency: running `k1 + k2` ticks produces the EXACT same
    final cluster and concatenated trace as pausing at `k1` and resuming for `k2`. -/
theorem simTrace_prefix_consistent (monitor : SimCluster → Bool) :
    ∀ (k1 k2 : Nat) (fs : FaultSchedule) (init : SimCluster),
      let r1 := simRun monitor k1 fs init
      let r2 := simRun monitor k2 fs r1.1
      simRun monitor (k1 + k2) fs init = (r2.1, r1.2 ++ r2.2)
  | 0, k2, fs, init => by
    rw [Nat.zero_add]
    rfl
  | k1 + 1, k2, fs, init => by
    rw [Nat.succ_add]
    dsimp only
    change
      (let p := simRun monitor (k1 + k2) fs (simStep monitor fs init).1
       (p.1, (simStep monitor fs init).2 :: p.2)) =
      let r1 := simRun monitor k1 fs (simStep monitor fs init).1
      let r2 := simRun monitor k2 fs r1.1
      (r2.1, ((simStep monitor fs init).2 :: r1.2) ++ r2.2)
    have ih := simTrace_prefix_consistent monitor k1 k2 fs (simStep monitor fs init).1
    dsimp only at ih
    rw [ih]
    rfl

/-- Delay Fault Semantics: a ready message subject to a positive delay `d > 0`
    (and not dropped/partitioned) is NOT delivered at tick `t` and is requeued
    with `deliverAt = t + d`. -/
theorem simRun_delay_defers_delivery (fs : FaultSchedule) (t : VirtualClock)
    (m : SimMsg) (nodes : NodeId → NodeState)
    (hReady : ¬ (t < m.deliverAt))
    (hNotDrop : isDroppedOrPartitioned fs t m.src m.dst = false)
    (hDelay : 0 < delayOf fs t m.src m.dst) :
    processMsgs fs t [m] nodes =
      (nodes, [{ m with deliverAt := t + delayOf fs t m.src m.dst }], []) := by
  unfold processMsgs
  rw [if_neg hReady, hNotDrop]
  simp only [Bool.false_eq_true, ↓reduceIte, hDelay, processMsgs]

/-- Queue Sender Validity Invariant: every queued message originates from a valid
    cluster node `src < c.nodeCount`. -/
def QueueSendersValid (c : SimCluster) : Prop :=
  ∀ m, m ∈ c.queue → m.src < c.nodeCount

private theorem processMsgs_preserves_senders (fs : FaultSchedule) (t : VirtualClock) (bound : Nat) :
    ∀ (q : List SimMsg) (nodes : NodeId → NodeState),
      (∀ m, m ∈ q → m.src < bound) →
      ∀ m, m ∈ (processMsgs fs t q nodes).2.1 → m.src < bound
  | [], _, _, _, hm => by cases hm
  | msg :: rest, nodes, hQ, m, hm => by
    have hMsg : msg.src < bound := hQ msg (.head _)
    have hRest : ∀ x, x ∈ rest → x.src < bound := fun x hx => hQ x (.tail _ hx)
    unfold processMsgs at hm
    cases hFut : decide (t < msg.deliverAt) with
    | true =>
      have hLt : t < msg.deliverAt := of_decide_eq_true hFut
      rw [if_pos hLt] at hm
      dsimp only at hm
      cases hm with
      | head => exact hMsg
      | tail _ hTail => exact processMsgs_preserves_senders fs t bound rest nodes hRest m hTail
    | false =>
      have hNotLt : ¬ (t < msg.deliverAt) := of_decide_eq_false hFut
      rw [if_neg hNotLt] at hm
      cases hDrop : isDroppedOrPartitioned fs t msg.src msg.dst with
      | true =>
        rw [hDrop] at hm
        simp only [↓reduceIte] at hm
        exact processMsgs_preserves_senders fs t bound rest nodes hRest m hm
      | false =>
        rw [hDrop] at hm
        simp only [Bool.false_eq_true, ↓reduceIte] at hm
        cases hDel : decide (0 < delayOf fs t msg.src msg.dst) with
        | true =>
          have hd : 0 < delayOf fs t msg.src msg.dst := of_decide_eq_true hDel
          rw [if_pos hd] at hm
          dsimp only at hm
          cases hm with
          | head => exact hMsg
          | tail _ hTail => exact processMsgs_preserves_senders fs t bound rest nodes hRest m hTail
        | false =>
          have hnd : ¬ (0 < delayOf fs t msg.src msg.dst) := of_decide_eq_false hDel
          rw [if_neg hnd] at hm
          cases hCr : (nodes msg.dst).crashed with
          | true =>
            rw [hCr] at hm
            simp only [↓reduceIte] at hm
            exact processMsgs_preserves_senders fs t bound rest nodes hRest m hm
          | false =>
            rw [hCr] at hm
            simp only [Bool.false_eq_true, ↓reduceIte] at hm
            exact processMsgs_preserves_senders fs t bound rest _ hRest m hm

/-- `simStep` preserves `QueueSendersValid` inductively: every retained, delayed,
    and newly generated gossip message has `src < cl.nodeCount`. -/
theorem simStep_preserves_queueSendersValid (monitor : SimCluster → Bool)
    (fs : FaultSchedule) (cl : SimCluster) (hValid : QueueSendersValid cl) :
    QueueSendersValid (simStep monitor fs cl).1 := by
  intro m hm
  unfold simStep at hm
  dsimp only at hm
  have hRem := processMsgs_preserves_senders fs cl.clock cl.nodeCount cl.queue
    (applyLifecycle fs cl.clock cl.nodes) hValid
  cases hPos : decide (0 < cl.nodeCount) with
  | false =>
    have hNotPos : ¬ (0 < cl.nodeCount) := of_decide_eq_false hPos
    rw [if_neg hNotPos] at hm
    exact hRem m hm
  | true =>
    have hGt : 0 < cl.nodeCount := of_decide_eq_true hPos
    rw [if_pos hGt] at hm
    cases hCr : (applyLocalEvents cl.clock cl.localEvent
      (processMsgs fs cl.clock cl.queue (applyLifecycle fs cl.clock cl.nodes)).1
      ((prngNext cl.seed).2 % cl.nodeCount)).crashed with
    | true =>
      rw [hCr] at hm
      simp only [↓reduceIte] at hm
      exact hRem m hm
    | false =>
      rw [hCr] at hm
      simp only [Bool.false_eq_true, ↓reduceIte] at hm
      cases List.mem_append.mp hm with
      | inl hInRem => exact hRem m hInRem
      | inr hInNew =>
        have hEq := List.mem_singleton.mp hInNew
        rw [hEq]
        exact Nat.mod_lt (prngNext cl.seed).2 hGt

private theorem processMsgs_isolated_node (fs : FaultSchedule) (t : VirtualClock)
    (n bound : Nat)
    (hIso : ∀ src, src < bound → isDroppedOrPartitioned fs t src n = true) :
    ∀ (q : List SimMsg) (nodes : NodeId → NodeState),
      (∀ m, m ∈ q → m.src < bound) →
      (processMsgs fs t q nodes).1 n = nodes n
  | [], _, _ => rfl
  | m :: rest, nodes, hQ => by
    have hMSrc : m.src < bound := hQ m (.head _)
    have hRest : ∀ x, x ∈ rest → x.src < bound := fun x hx => hQ x (.tail _ hx)
    unfold processMsgs
    cases hFut : decide (t < m.deliverAt) with
    | true =>
      have hLt : t < m.deliverAt := of_decide_eq_true hFut
      rw [if_pos hLt]
      exact processMsgs_isolated_node fs t n bound hIso rest nodes hRest
    | false =>
      have hNotLt : ¬ (t < m.deliverAt) := of_decide_eq_false hFut
      rw [if_neg hNotLt]
      cases hDrop : isDroppedOrPartitioned fs t m.src m.dst with
      | true =>
        simp only [↓reduceIte]
        exact processMsgs_isolated_node fs t n bound hIso rest nodes hRest
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        cases hDel : decide (0 < delayOf fs t m.src m.dst) with
        | true =>
          have hd : 0 < delayOf fs t m.src m.dst := of_decide_eq_true hDel
          rw [if_pos hd]
          exact processMsgs_isolated_node fs t n bound hIso rest nodes hRest
        | false =>
          have hnd : ¬ (0 < delayOf fs t m.src m.dst) := of_decide_eq_false hDel
          rw [if_neg hnd]
          cases hCr : (nodes m.dst).crashed with
          | true =>
            simp only [↓reduceIte]
            exact processMsgs_isolated_node fs t n bound hIso rest nodes hRest
          | false =>
            simp only [Bool.false_eq_true, ↓reduceIte]
            have hne : n ≠ m.dst := by
              intro hEq
              subst hEq
              have hT := hIso m.src hMSrc
              rw [hT] at hDrop
              cases hDrop
            exact (processMsgs_isolated_node fs t n bound hIso rest _ hRest).trans
              (by unfold updateNode; rw [if_neg hne])

/-- Monotone Partition/Drop Isolation (`simFault_monotone_isolation`):
    scoped over bounded active senders (`src < bound1` / `src < bound2`) with
    `QueueSendersValid` (preserved inductively by `simStep_preserves_queueSendersValid`):
    if finite schedules `fs1, fs2` drop or partition every valid sender to node `n`
    at every tick, and clusters `c1, c2` agree on initial `clock`, `n`'s initial
    state, `n`'s local events, and `n`'s crash/recover lifecycle faults, then `n`'s
    final local state after `steps` ticks is IDENTICAL — completely independent of
    message queues, PRNG seeds, cluster sizes, other nodes' states, and other faults! -/
theorem simFault_monotone_isolation (m1 m2 : SimCluster → Bool)
    (fs1 fs2 : FaultSchedule) (n bound1 bound2 : Nat)
    (hIso1 : ∀ t src, src < bound1 → isDroppedOrPartitioned fs1 t src n = true)
    (hIso2 : ∀ t src, src < bound2 → isDroppedOrPartitioned fs2 t src n = true)
    (hLife : ∀ t, isCrashedTrigger fs1 t n = isCrashedTrigger fs2 t n ∧
                  isRecoverTrigger fs1 t n = isRecoverTrigger fs2 t n) :
    ∀ (steps : Nat) (c1 c2 : SimCluster),
      c1.nodeCount = bound1 →
      c2.nodeCount = bound2 →
      QueueSendersValid c1 →
      QueueSendersValid c2 →
      c1.clock = c2.clock →
      c1.nodes n = c2.nodes n →
      (∀ t, c1.localEvent t n = c2.localEvent t n) →
      (simRun m1 steps fs1 c1).1.nodes n = (simRun m2 steps fs2 c2).1.nodes n
  | 0, _, _, _, _, _, _, _, hNode, _ => hNode
  | steps + 1, c1, c2, hB1, hB2, hQ1, hQ2, hClk, hNode, hLoc => by
    unfold simRun
    dsimp only
    have hQ1' : ∀ m, m ∈ c1.queue → m.src < bound1 := by
      intro m hm; rw [← hB1]; exact hQ1 m hm
    have hQ2' : ∀ m, m ∈ c2.queue → m.src < bound2 := by
      intro m hm; rw [← hB2]; exact hQ2 m hm
    have hStepNode : (simStep m1 fs1 c1).1.nodes n = (simStep m2 fs2 c2).1.nodes n := by
      unfold simStep applyLocalEvents
      dsimp only
      rw [processMsgs_isolated_node fs1 c1.clock n bound1 (hIso1 c1.clock) c1.queue _ hQ1',
          processMsgs_isolated_node fs2 c2.clock n bound2 (hIso2 c2.clock) c2.queue _ hQ2']
      unfold applyLifecycle
      dsimp only
      rw [hClk, hNode, (hLife c2.clock).1, (hLife c2.clock).2, hLoc c2.clock]
    exact simFault_monotone_isolation m1 m2 fs1 fs2 n bound1 bound2 hIso1 hIso2 hLife steps
      (simStep m1 fs1 c1).1 (simStep m2 fs2 c2).1
      hB1 hB2
      (simStep_preserves_queueSendersValid m1 fs1 c1 hQ1)
      (simStep_preserves_queueSendersValid m2 fs2 c2 hQ2)
      (by unfold simStep; dsimp only; rw [hClk])
      hStepNode
      hLoc

/-- Symmetric Partition Schedule Isolation: explicitly constructing finite fault
    schedules containing `.partition n src` (in `fs1`) and `.partition src n` (in `fs2`)
    for every bounded active sender `src < bound` satisfies `isDroppedOrPartitioned`
    (exercising partition symmetry in BOTH directions!) and monotonically isolates
    node `n` across arbitrarily many steps. -/
theorem simFault_partition_isolates (m1 m2 : SimCluster → Bool) (n bound1 bound2 : Nat)
    (fs1 fs2 : FaultSchedule)
    (hPart1 : ∀ t src, src < bound1 → FaultAction.partition n src ∈ fs1.faultsAt t)
    (hPart2 : ∀ t src, src < bound2 → FaultAction.partition src n ∈ fs2.faultsAt t)
    (hLife : ∀ t, isCrashedTrigger fs1 t n = isCrashedTrigger fs2 t n ∧
                  isRecoverTrigger fs1 t n = isRecoverTrigger fs2 t n)
    (steps : Nat) (c1 c2 : SimCluster)
    (hB1 : c1.nodeCount = bound1)
    (hB2 : c2.nodeCount = bound2)
    (hQ1 : QueueSendersValid c1)
    (hQ2 : QueueSendersValid c2)
    (hClk : c1.clock = c2.clock)
    (hNode : c1.nodes n = c2.nodes n)
    (hLoc : ∀ t, c1.localEvent t n = c2.localEvent t n) :
    (simRun m1 steps fs1 c1).1.nodes n = (simRun m2 steps fs2 c2).1.nodes n := by
  have hIso1 : ∀ t src, src < bound1 → isDroppedOrPartitioned fs1 t src n = true := by
    intro t src hLt
    unfold isDroppedOrPartitioned
    exact List.any_eq_true.mpr ⟨.partition n src, hPart1 t src hLt, by
      dsimp only
      rw [decide_eq_true (rfl : n = n), decide_eq_true (rfl : src = src)]
      simp only [Bool.and_true, Bool.or_true]⟩
  have hIso2 : ∀ t src, src < bound2 → isDroppedOrPartitioned fs2 t src n = true := by
    intro t src hLt
    unfold isDroppedOrPartitioned
    exact List.any_eq_true.mpr ⟨.partition src n, hPart2 t src hLt, by
      dsimp only
      rw [decide_eq_true (rfl : src = src), decide_eq_true (rfl : n = n)]
      simp only [Bool.and_true, Bool.true_or]⟩
  exact simFault_monotone_isolation m1 m2 fs1 fs2 n bound1 bound2 hIso1 hIso2 hLife steps
    c1 c2 hB1 hB2 hQ1 hQ2 hClk hNode hLoc

/-- Concrete Non-Vacuity Witness for `simFault_partition_isolates`:
    instantiates `simFault_partition_isolates` for ALL `steps : Nat` on two genuinely
    distinct 3-node clusters (different PRNG seeds `42` vs `9999`, different incoming
    message queues targeting node `0`, different remote local events) under finite
    asymmetric-order partition schedules `[.partition 0 0, .partition 0 1, .partition 0 2]`
    vs `[.partition 0 0, .partition 1 0, .partition 2 0]`, and also verifies concrete
    3-tick local progress (`stateVal = 6`, `deliveredCount = 0`) vs unpartitioned
    message delivery (`deliveredCount = 2`). -/
theorem simFault_partition_isolates_nonvacuous :
    let fsAsym : FaultSchedule := ⟨fun _ => [.partition 0 0, .partition 0 1, .partition 0 2]⟩
    let fsSym : FaultSchedule := ⟨fun _ => [.partition 0 0, .partition 1 0, .partition 2 0]⟩
    let fsNone : FaultSchedule := ⟨fun _ => []⟩
    let mon : SimCluster → Bool := fun _ => true
    let cA : SimCluster := {
      clock := 0
      seed := 42
      nodeCount := 3
      nodes := fun _ => ⟨false, 0, 0⟩
      queue := [{ src := 1, dst := 0, deliverAt := 0, payload := 100 },
                { src := 2, dst := 0, deliverAt := 1, payload := 200 }]
      localEvent := fun t m => if m = 0 then some (t + 1) else none
    }
    let cB : SimCluster := {
      clock := 0
      seed := 9999
      nodeCount := 3
      nodes := fun _ => ⟨false, 0, 0⟩
      queue := [{ src := 2, dst := 0, deliverAt := 0, payload := 777 }]
      localEvent := fun t m => if m = 0 then some (t + 1) else some 50
    }
    (∀ steps, (simRun mon steps fsAsym cA).1.nodes 0 = (simRun mon steps fsSym cB).1.nodes 0) ∧
    (simRun mon 3 fsAsym cA).1.nodes 0 = ⟨false, 6, 0⟩ ∧
    (simRun mon 1 fsNone cA).1.nodes 0 = ⟨false, 101, 1⟩ := by
  intro fsAsym fsSym fsNone mon cA cB
  have hPartAsym : ∀ t src, src < 3 → FaultAction.partition 0 src ∈ fsAsym.faultsAt t := by
    intro _ src hLt
    cases src with
    | zero => exact .head _
    | succ s1 =>
      cases s1 with
      | zero => exact .tail _ (.head _)
      | succ s2 =>
        cases s2 with
        | zero => exact .tail _ (.tail _ (.head _))
        | succ s3 =>
          exact False.elim (Nat.not_lt.mpr (Nat.le_add_left 3 s3) hLt)
  have hPartSym : ∀ t src, src < 3 → FaultAction.partition src 0 ∈ fsSym.faultsAt t := by
    intro _ src hLt
    cases src with
    | zero => exact .head _
    | succ s1 =>
      cases s1 with
      | zero => exact .tail _ (.head _)
      | succ s2 =>
        cases s2 with
        | zero => exact .tail _ (.tail _ (.head _))
        | succ s3 =>
          exact False.elim (Nat.not_lt.mpr (Nat.le_add_left 3 s3) hLt)
  have hQA : QueueSendersValid cA := by
    intro m hm
    cases hm with
    | head => exact Nat.lt_succ_of_lt (Nat.lt_succ_self 1)
    | tail _ h2 =>
      cases h2 with
      | head => exact Nat.lt_succ_self 2
      | tail _ hNil => cases hNil
  have hQB : QueueSendersValid cB := by
    intro m hm
    cases hm with
    | head => exact Nat.lt_succ_self 2
    | tail _ hNil => cases hNil
  refine ⟨?_, ?_, rfl⟩
  · intro steps
    exact simFault_partition_isolates mon mon 0 3 3 fsAsym fsSym hPartAsym hPartSym
      (fun _ => ⟨rfl, rfl⟩) steps cA cB rfl rfl hQA hQB rfl rfl (fun _ => rfl)
  · let cLocal : SimCluster := {
      clock := 0
      seed := 0
      nodeCount := 0
      nodes := fun _ => ⟨false, 0, 0⟩
      queue := []
      localEvent := fun t m => if m = 0 then some (t + 1) else none
    }
    have hEqLocal := simFault_partition_isolates mon mon 0 3 0 fsAsym fsNone hPartAsym
      (fun _ src hLt => absurd hLt (Nat.not_lt_zero src))
      (fun _ => ⟨rfl, rfl⟩) 3 cA cLocal rfl rfl hQA (fun _ hm => by cases hm) rfl rfl (fun _ => rfl)
    rw [hEqLocal]
    rfl

/-- Reachability & Safety Specification for DST Counterexample Soundness. -/
def SimReachable (monitor : SimCluster → Bool) (fs : FaultSchedule)
    (init st : SimCluster) : Prop :=
  ∃ k, (simRun monitor k fs init).1 = st

def SpecSafe (monitor : SimCluster → Bool) (fs : FaultSchedule)
    (init : SimCluster) (inv : SimCluster → Prop) : Prop :=
  ∀ st, SimReachable monitor fs init st → inv st

def MonitorSound (monitor : SimCluster → Bool) (inv : SimCluster → Prop) : Prop :=
  ∀ st, monitor st = false → ¬ inv st

theorem simTrace_violation_reachable (monitor : SimCluster → Bool)
    (inv : SimCluster → Prop) (hMon : MonitorSound monitor inv) :
    ∀ (k : Nat) (fs : FaultSchedule) (init : SimCluster) (ev : SimEvent),
      ev ∈ (simRun monitor k fs init).2 →
      ev.invOk = false →
      ∃ j, 1 ≤ j ∧ j ≤ k ∧ ¬ inv (simRun monitor j fs init).1
  | 0, _, _, _, hMem, _ => by cases hMem
  | k + 1, fs, init, ev, hMem, hBad => by
    unfold simRun at hMem
    dsimp only at hMem
    cases hMem with
    | head =>
      refine ⟨1, Nat.le_refl 1, Nat.succ_le_succ (Nat.zero_le k), ?_⟩
      exact hMon (simStep monitor fs init).1 hBad
    | tail _ hTail =>
      obtain ⟨j, hj1, hjk, hNotInv⟩ :=
        simTrace_violation_reachable monitor inv hMon k fs (simStep monitor fs init).1 ev hTail hBad
      refine ⟨j + 1, Nat.succ_le_succ (Nat.zero_le j), Nat.succ_le_succ hjk, ?_⟩
      exact hNotInv

/-- Counterexample Replay Soundness (`simReplay_detects_bug`):
    whenever a deterministic simulation trace emitted by `simRun` flags any
    invariant violation `ev.invOk = false` under a sound monitor, that trace
    validly refutes `SpecSafe` (witnessing a genuinely reachable violating state). -/
theorem simReplay_detects_bug (monitor : SimCluster → Bool)
    (inv : SimCluster → Prop) (hMon : MonitorSound monitor inv)
    (k : Nat) (fs : FaultSchedule) (init : SimCluster) (ev : SimEvent)
    (hMem : ev ∈ (simRun monitor k fs init).2)
    (hBad : ev.invOk = false) :
    ¬ SpecSafe monitor fs init inv := by
  intro hSafe
  obtain ⟨j, _, _, hNotInv⟩ := simTrace_violation_reachable monitor inv hMon k fs init ev hMem hBad
  exact hNotInv (hSafe (simRun monitor j fs init).1 ⟨j, rfl⟩)

/-- Spec vs. Implementation Replay Separation: if a specification `(fsSpec, initSpec)`
    satisfies safety invariant `inv` on all reachable states, then any counterexample
    trace emitted by `simRun` on an implementation `(fsImpl, initImpl)` with
    `ev.invOk = false` BOTH refutes the implementation's safety invariant AND proves
    the implementation's simulation trace strictly diverges from the spec's trace. -/
theorem simReplay_separates_impl_from_spec (monitor : SimCluster → Bool)
    (inv : SimCluster → Prop) (hMon : MonitorSound monitor inv)
    (k : Nat) (fsSpec fsImpl : FaultSchedule) (initSpec initImpl : SimCluster)
    (hSpecSafe : SpecSafe monitor fsSpec initSpec inv)
    (ev : SimEvent)
    (hMem : ev ∈ (simRun monitor k fsImpl initImpl).2)
    (hBad : ev.invOk = false) :
    ¬ SpecSafe monitor fsImpl initImpl inv ∧
    (simRun monitor k fsImpl initImpl).2 ≠ (simRun monitor k fsSpec initSpec).2 := by
  constructor
  · exact simReplay_detects_bug monitor inv hMon k fsImpl initImpl ev hMem hBad
  · intro hTraceEq
    have hMemSpec : ev ∈ (simRun monitor k fsSpec initSpec).2 := by
      rw [← hTraceEq]
      exact hMem
    exact simReplay_detects_bug monitor inv hMon k fsSpec initSpec ev hMemSpec hBad hSpecSafe

/-! ## 3. Unforgeable MCP Tool-Receipt Provenance Binding (`S-06`, `S-09`) -/

def allCaps : List Cap := [.pure, .readDb, .writeDb, .state, .eval, .prove, .clock]

def capSetSubB (a b : CapSet) : Bool :=
  allCaps.all (fun c => !a.allow c || b.allow c)

def capSetEqB (a b : CapSet) : Bool :=
  allCaps.all (fun c => decide (a.allow c = b.allow c))

private theorem capSetSubB_sound_aux {a b : CapSet}
    (h : capSetSubB a b = true) (c : Cap) : a.allow c = true → b.allow c = true := by
  unfold capSetSubB allCaps at h
  simp only [List.all_cons, List.all_nil, Bool.and_true, Bool.and_eq_true] at h
  intro ha
  cases c with
  | pure =>
    have hc := h.1
    rw [ha] at hc
    exact hc
  | readDb =>
    have hc := h.2.1
    rw [ha] at hc
    exact hc
  | writeDb =>
    have hc := h.2.2.1
    rw [ha] at hc
    exact hc
  | state =>
    have hc := h.2.2.2.1
    rw [ha] at hc
    exact hc
  | eval =>
    have hc := h.2.2.2.2.1
    rw [ha] at hc
    exact hc
  | prove =>
    have hc := h.2.2.2.2.2.1
    rw [ha] at hc
    exact hc
  | clock =>
    have hc := h.2.2.2.2.2.2
    rw [ha] at hc
    exact hc

private theorem imp_bool_or {x y : Bool} (h : x = true → y = true) : (!x || y) = true := by
  cases x with
  | false => rfl
  | true => exact h rfl

theorem capSetSubB_iff_le (a b : CapSet) : capSetSubB a b = true ↔ a.le b := by
  constructor
  · intro h c ha
    exact capSetSubB_sound_aux h c ha
  · intro h
    unfold capSetSubB allCaps
    simp only [List.all_cons, List.all_nil, Bool.and_true, Bool.and_eq_true]
    exact ⟨imp_bool_or (h .pure), imp_bool_or (h .readDb), imp_bool_or (h .writeDb),
           imp_bool_or (h .state), imp_bool_or (h .eval), imp_bool_or (h .prove),
           imp_bool_or (h .clock)⟩

theorem capSetEqB_iff_eq (a b : CapSet) : capSetEqB a b = true ↔ a = b := by
  constructor
  · intro h
    unfold capSetEqB allCaps at h
    simp only [List.all_cons, List.all_nil, Bool.and_true, Bool.and_eq_true, decide_eq_true_eq] at h
    cases a with
    | mk fa =>
      cases b with
      | mk fb =>
        congr
        funext c
        cases c with
        | pure => exact h.1
        | readDb => exact h.2.1
        | writeDb => exact h.2.2.1
        | state => exact h.2.2.2.1
        | eval => exact h.2.2.2.2.1
        | prove => exact h.2.2.2.2.2.1
        | clock => exact h.2.2.2.2.2.2
  · intro h
    subst h
    unfold capSetEqB allCaps
    simp only [List.all_cons, List.all_nil, Bool.and_true, Bool.and_eq_true, decide_eq_true_eq]
    exact ⟨trivial, trivial, trivial, trivial, trivial, trivial, trivial⟩

/-- Exact 7-bit canonical bitmask encoding of a `CapSet`. -/
def bitOf : Bool → Nat
  | true => 1
  | false => 0

def encodeCapSet (s : CapSet) : Nat :=
  bitOf (s.allow .pure) + 2 * (
  bitOf (s.allow .readDb) + 2 * (
  bitOf (s.allow .writeDb) + 2 * (
  bitOf (s.allow .state) + 2 * (
  bitOf (s.allow .eval) + 2 * (
  bitOf (s.allow .prove) + 2 *
  bitOf (s.allow .clock))))))

private theorem bit_step {b c : Bool} {x y : Nat}
    (h : bitOf b + 2 * x = bitOf c + 2 * y) : b = c ∧ x = y := by
  cases b <;> cases c <;> dsimp only [bitOf] at h
  · exact ⟨rfl, by omega⟩
  · omega
  · omega
  · exact ⟨rfl, by omega⟩

private theorem bit_last {b c : Bool} (h : bitOf b = bitOf c) : b = c := by
  cases b <;> cases c <;> dsimp only [bitOf] at h
  · rfl
  · omega
  · omega
  · rfl

theorem encodeCapSet_injective {a b : CapSet} (h : encodeCapSet a = encodeCapSet b) :
    a = b := by
  unfold encodeCapSet at h
  have ⟨h0, r1⟩ := bit_step h
  have ⟨h1, r2⟩ := bit_step r1
  have ⟨h2, r3⟩ := bit_step r2
  have ⟨h3, r4⟩ := bit_step r3
  have ⟨h4, r5⟩ := bit_step r4
  have ⟨h5, r6⟩ := bit_step r5
  have h6 := bit_last r6
  cases a with
  | mk fa =>
    cases b with
    | mk fb =>
      congr
      funext c
      cases c with
      | pure => exact h0
      | readDb => exact h1
      | writeDb => exact h2
      | state => exact h3
      | eval => exact h4
      | prove => exact h5
      | clock => exact h6

/-! ### Receipt Structure, Keyed-MAC Specification & Non-Vacuity Witness -/

structure ReceiptPayload : Type where
  callId : Nat
  toolName : String
  argsDigest : Nat
  resultDigest : Nat
  capMask : CapSet
  epoch : Nat

structure ToolReceipt : Type where
  callId : Nat
  toolName : String
  argsDigest : Nat
  resultDigest : Nat
  capMask : CapSet
  epoch : Nat
  hmacTag : Nat

abbrev KeyedMac := Nat → ReceiptPayload → Nat

def MacInjective (mac : KeyedMac) (secretKey : Nat) : Prop :=
  ∀ p1 p2, mac secretKey p1 = mac secretKey p2 → p1 = p2

/-! #### Constructive Non-Vacuity Witness for `MacInjective` (0 `Classical.choice`) -/

def tri : Nat → Nat
  | 0 => 0
  | n + 1 => tri n + n + 1

private theorem tri_mono : ∀ {m n : Nat}, m ≤ n → tri m ≤ tri n
  | m, _, h => by
    induction h with
    | refl => exact Nat.le_refl _
    | @step k _ ih =>
      show tri m ≤ tri k + k + 1
      omega

def natPair (a b : Nat) : Nat := tri (a + b) + b

private theorem natPair_lt_contra {a1 b1 a2 b2 : Nat}
    (hlt : a1 + b1 < a2 + b2) (h : tri (a1 + b1) + b1 = tri (a2 + b2) + b2) : False := by
  have h1 : tri (a1 + b1) + b1 + 1 ≤ tri (a1 + b1) + (a1 + b1) + 1 :=
    Nat.add_le_add_right (Nat.add_le_add_left (Nat.le_add_left b1 a1) (tri (a1 + b1))) 1
  have h2 : tri (a1 + b1 + 1) ≤ tri (a2 + b2) := tri_mono hlt
  have h3 : tri (a2 + b2) ≤ tri (a2 + b2) + b2 := Nat.le_add_right _ _
  have hLt : tri (a1 + b1) + b1 < tri (a2 + b2) + b2 :=
    Nat.le_trans h1 (Nat.le_trans h2 h3)
  rw [h] at hLt
  exact Nat.lt_irrefl _ hLt

private theorem natPair_inj {a1 b1 a2 b2 : Nat} (h : natPair a1 b1 = natPair a2 b2) :
    a1 = a2 ∧ b1 = b2 := by
  unfold natPair at h
  cases hLt1 : decide (a1 + b1 < a2 + b2) with
  | true =>
    exact False.elim (natPair_lt_contra (of_decide_eq_true hLt1) h)
  | false =>
    have hGe1 : a2 + b2 ≤ a1 + b1 := Nat.le_of_not_lt (of_decide_eq_false hLt1)
    cases hLt2 : decide (a2 + b2 < a1 + b1) with
    | true =>
      exact False.elim (natPair_lt_contra (of_decide_eq_true hLt2) h.symm)
    | false =>
      have hGe2 : a1 + b1 ≤ a2 + b2 := Nat.le_of_not_lt (of_decide_eq_false hLt2)
      have hSum : a1 + b1 = a2 + b2 := Nat.le_antisymm hGe2 hGe1
      rw [hSum] at h
      have hb : b1 = b2 := Nat.add_left_cancel h
      subst hb
      exact ⟨Nat.add_right_cancel hSum, rfl⟩

def encodeNatList : List Nat → Nat
  | [] => 0
  | x :: xs => natPair x (encodeNatList xs) + 1

private theorem encodeNatList_inj : ∀ {xs ys : List Nat},
    encodeNatList xs = encodeNatList ys → xs = ys
  | [], [], _ => rfl
  | [], _ :: _, h => by unfold encodeNatList at h; cases h
  | _ :: _, [], h => by unfold encodeNatList at h; cases h
  | x :: xs, y :: ys, h => by
    unfold encodeNatList at h
    have hPair : natPair x (encodeNatList xs) = natPair y (encodeNatList ys) := Nat.succ.inj h
    have ⟨hxy, hRest⟩ := natPair_inj hPair
    rw [hxy, encodeNatList_inj hRest]

def encodeString (s : String) : Nat :=
  encodeNatList (s.data.map (fun c => c.toNat))

private theorem char_toNat_inj {c1 c2 : Char} (h : c1.toNat = c2.toNat) : c1 = c2 := by
  cases c1 with
  | mk v1 _ =>
    cases c2 with
    | mk v2 _ =>
      cases v1 with
      | ofBitVec bv1 =>
        cases v2 with
        | ofBitVec bv2 =>
          have hBv : bv1 = bv2 := BitVec.eq_of_toNat_eq h
          subst hBv
          rfl

private theorem list_map_char_inj : ∀ {xs ys : List Char},
    xs.map Char.toNat = ys.map Char.toNat → xs = ys
  | [], [], _ => rfl
  | [], _ :: _, h => by cases h
  | _ :: _, [], h => by cases h
  | x :: xs, y :: ys, h => by
    simp only [List.map_cons, List.cons.injEq] at h
    rw [char_toNat_inj h.1, list_map_char_inj h.2]

private theorem encodeString_inj {s1 s2 : String} (h : encodeString s1 = encodeString s2) :
    s1 = s2 := by
  have hList := encodeNatList_inj h
  have hChars := list_map_char_inj hList
  cases s1; cases s2
  dsimp only at hChars
  subst hChars
  rfl

/-- Constructive injective keyed MAC witnessing non-vacuity of `MacInjective`. -/
def canonicalMac (secretKey : Nat) (p : ReceiptPayload) : Nat :=
  natPair secretKey
    (encodeNatList [p.callId, encodeString p.toolName, p.argsDigest,
                    p.resultDigest, encodeCapSet p.capMask, p.epoch])

theorem canonicalMac_injective (secretKey : Nat) : MacInjective canonicalMac secretKey := by
  intro p1 p2 h
  unfold canonicalMac at h
  have hList := encodeNatList_inj (natPair_inj h).2
  simp only [List.cons.injEq, and_true] at hList
  obtain ⟨hCall, hTool, hArgs, hRes, hCap, hEpoch⟩ := hList
  cases p1; cases p2
  dsimp only at hCall hTool hArgs hRes hCap hEpoch
  rw [hCall, encodeString_inj hTool, hArgs, hRes, encodeCapSet_injective hCap, hEpoch]

/-! ### Authoritative Receipt Minting & Verification -/

def mintReceipt (mac : KeyedMac) (secretKey : Nat)
    (callId : Nat) (toolName : String) (argsDigest resultDigest : Nat)
    (capMask : CapSet) (epoch : Nat) : ToolReceipt :=
  let payload : ReceiptPayload := ⟨callId, toolName, argsDigest, resultDigest, capMask, epoch⟩
  { callId := callId
    toolName := toolName
    argsDigest := argsDigest
    resultDigest := resultDigest
    capMask := capMask
    epoch := epoch
    hmacTag := mac secretKey payload }

/-- Authoritative MCP tool-receipt verifier: checks header binding, epoch freshness,
    capability containment (`capMask ≤ allowedCaps`), AND keyed-MAC authenticity over
    the canonical `(callId, toolName, argsDigest, resultDigest, capMask, expectedEpoch)`
    payload. -/
def verifyReceipt (mac : KeyedMac) (secretKey : Nat)
    (allowedCaps : CapSet) (expectedEpoch : Nat)
    (callId : Nat) (toolName : String) (argsDigest resultDigest : Nat)
    (receipt : ToolReceipt) : Bool :=
  let expectedPayload : ReceiptPayload :=
    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩
  decide (receipt.callId = callId) &&
  decide (receipt.toolName = toolName) &&
  decide (receipt.argsDigest = argsDigest) &&
  decide (receipt.resultDigest = resultDigest) &&
  decide (receipt.epoch = expectedEpoch) &&
  capSetSubB receipt.capMask allowedCaps &&
  decide (receipt.hmacTag = mac secretKey expectedPayload)

theorem verifyReceipt_complete (mac : KeyedMac) (secretKey : Nat)
    (allowedCaps capMask : CapSet) (epoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat)
    (hSub : capMask.le allowedCaps) :
    verifyReceipt mac secretKey allowedCaps epoch callId toolName argsDigest resultDigest
      (mintReceipt mac secretKey callId toolName argsDigest resultDigest capMask epoch) = true := by
  unfold verifyReceipt mintReceipt
  dsimp only
  have hCapB : capSetSubB capMask allowedCaps = true := (capSetSubB_iff_le capMask allowedCaps).mpr hSub
  rw [decide_eq_true (rfl : callId = callId),
      decide_eq_true (rfl : toolName = toolName),
      decide_eq_true (rfl : argsDigest = argsDigest),
      decide_eq_true (rfl : resultDigest = resultDigest),
      decide_eq_true (rfl : epoch = epoch),
      hCapB,
      decide_eq_true (rfl : mac secretKey ⟨callId, toolName, argsDigest, resultDigest, capMask, epoch⟩ =
                            mac secretKey ⟨callId, toolName, argsDigest, resultDigest, capMask, epoch⟩)]
  rfl

/-- Provenance Binding Soundness (`verifyReceipt_sound`):
    under an injective keyed MAC, any receipt whose tag came from `pOrig` that passes
    `verifyReceipt` binds the EXACT six-field payload `(callId, toolName, argsDigest,
    resultDigest, capMask, expectedEpoch)` AND proves `capMask ⊆ allowedCaps`. -/
theorem verifyReceipt_sound (mac : KeyedMac) (secretKey : Nat)
    (hMac : MacInjective mac secretKey)
    (allowedCaps : CapSet) (expectedEpoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat)
    (receipt : ToolReceipt) (pOrig : ReceiptPayload)
    (hTag : receipt.hmacTag = mac secretKey pOrig)
    (hOk : verifyReceipt mac secretKey allowedCaps expectedEpoch
             callId toolName argsDigest resultDigest receipt = true) :
    pOrig = ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩ ∧
    receipt.callId = callId ∧
    receipt.toolName = toolName ∧
    receipt.argsDigest = argsDigest ∧
    receipt.resultDigest = resultDigest ∧
    receipt.epoch = expectedEpoch ∧
    receipt.capMask.le allowedCaps := by
  unfold verifyReceipt at hOk
  simp only [Bool.and_eq_true, decide_eq_true_eq] at hOk
  obtain ⟨⟨⟨⟨⟨⟨hCall, hTool⟩, hArgs⟩, hRes⟩, hEpoch⟩, hCapB⟩, hMacEq⟩ := hOk
  have hCapLe : receipt.capMask.le allowedCaps := (capSetSubB_iff_le receipt.capMask allowedCaps).mp hCapB
  rw [hTag] at hMacEq
  have hPayload := hMac pOrig ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩ hMacEq
  exact ⟨hPayload, hCall, hTool, hArgs, hRes, hEpoch, hCapLe⟩

/-- Replay Protection (`verifyReceipt_blocks_replay`):
    changing `epoch` or `callId` invalidates ANY receipt carrying the tag of a
    previously issued receipt (even if the attacker rewrites plaintext fields!). -/
theorem verifyReceipt_blocks_replay (mac : KeyedMac) (secretKey : Nat)
    (hMac : MacInjective mac secretKey)
    (allowedCaps capMask : CapSet) (epoch1 epoch2 callId1 callId2 : Nat)
    (toolName : String) (argsDigest resultDigest : Nat)
    (forged : ToolReceipt)
    (hOrigTag : forged.hmacTag =
      (mintReceipt mac secretKey callId1 toolName argsDigest resultDigest capMask epoch1).hmacTag)
    (hDiff : epoch1 ≠ epoch2 ∨ callId1 ≠ callId2) :
    verifyReceipt mac secretKey allowedCaps epoch2 callId2 toolName argsDigest resultDigest forged = false := by
  cases hRes : verifyReceipt mac secretKey allowedCaps epoch2 callId2 toolName argsDigest resultDigest forged with
  | false => rfl
  | true =>
    exfalso
    have hSound := verifyReceipt_sound mac secretKey hMac allowedCaps epoch2 callId2 toolName
      argsDigest resultDigest forged
      ⟨callId1, toolName, argsDigest, resultDigest, capMask, epoch1⟩ hOrigTag hRes
    have hPay := hSound.1
    cases hDiff with
    | inl hEp => exact hEp (congrArg ReceiptPayload.epoch hPay)
    | inr hCid => exact hCid (congrArg ReceiptPayload.callId hPay)

/-- Capability Escalation Protection (`verifyReceipt_blocks_cap_escalation`):
    a receipt minted under wider capabilities `mintedCaps` is rejected under attenuated
    `Fiber` capabilities `allowedCaps` whenever `¬ mintedCaps.le allowedCaps`
    (even if the attacker forges `forged.capMask := allowedCaps` in the plaintext header!). -/
theorem verifyReceipt_blocks_cap_escalation (mac : KeyedMac) (secretKey : Nat)
    (hMac : MacInjective mac secretKey)
    (allowedCaps mintedCaps : CapSet) (epoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat)
    (forged : ToolReceipt)
    (hOrigTag : forged.hmacTag =
      (mintReceipt mac secretKey callId toolName argsDigest resultDigest mintedCaps epoch).hmacTag)
    (hExceed : ¬ mintedCaps.le allowedCaps) :
    verifyReceipt mac secretKey allowedCaps epoch callId toolName argsDigest resultDigest forged = false := by
  cases hRes : verifyReceipt mac secretKey allowedCaps epoch callId toolName argsDigest resultDigest forged with
  | false => rfl
  | true =>
    exfalso
    have hSound := verifyReceipt_sound mac secretKey hMac allowedCaps epoch callId toolName
      argsDigest resultDigest forged
      ⟨callId, toolName, argsDigest, resultDigest, mintedCaps, epoch⟩ hOrigTag hRes
    have hCapEq : mintedCaps = forged.capMask := congrArg ReceiptPayload.capMask hSound.1
    have hLe : forged.capMask.le allowedCaps := hSound.2.2.2.2.2.2
    rw [← hCapEq] at hLe
    exact hExceed hLe

/-- Payload Tamper Protection (`verifyReceipt_blocks_payload_tamper`):
    altering `argsDigest` or `resultDigest` invalidates ANY receipt carrying the
    original MAC tag (even if plaintext digests are rewritten!). -/
theorem verifyReceipt_blocks_payload_tamper (mac : KeyedMac) (secretKey : Nat)
    (hMac : MacInjective mac secretKey)
    (allowedCaps capMask : CapSet) (epoch callId : Nat)
    (toolName : String) (args1 args2 res1 res2 : Nat)
    (forged : ToolReceipt)
    (hOrigTag : forged.hmacTag =
      (mintReceipt mac secretKey callId toolName args1 res1 capMask epoch).hmacTag)
    (hTamper : args1 ≠ args2 ∨ res1 ≠ res2) :
    verifyReceipt mac secretKey allowedCaps epoch callId toolName args2 res2 forged = false := by
  cases hRes : verifyReceipt mac secretKey allowedCaps epoch callId toolName args2 res2 forged with
  | false => rfl
  | true =>
    exfalso
    have hSound := verifyReceipt_sound mac secretKey hMac allowedCaps epoch callId toolName
      args2 res2 forged
      ⟨callId, toolName, args1, res1, capMask, epoch⟩ hOrigTag hRes
    have hPay := hSound.1
    cases hTamper with
    | inl hA => exact hA (congrArg ReceiptPayload.argsDigest hPay)
    | inr hR => exact hR (congrArg ReceiptPayload.resultDigest hPay)

/-- `Fiber` Attenuation Bridge for MCP Tool Receipts:
    if a receipt is accepted under attenuated `outerCaps.attenuate scopeCaps`, then
    every capability in `receipt.capMask` is authorized in the `Fiber`-restricted
    tool interface and any forbidden capability `c` is blocked via `restrict_blocks_forbidden`. -/
def toolHostInterface : Interface where
  World := CapSet
  Cmd := String × Cap
  Reply := fun _ => Nat
  step := fun cmd w _ v => w.allow cmd.2 = true ∧ v = w

theorem verifyReceipt_fiber_attenuation (mac : KeyedMac) (secretKey : Nat)
    (hMac : MacInjective mac secretKey)
    (outerCaps scopeCaps : CapSet) (epoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat)
    (receipt : ToolReceipt) (pOrig : ReceiptPayload)
    (hTag : receipt.hmacTag = mac secretKey pOrig)
    (hOk : verifyReceipt mac secretKey (outerCaps.attenuate scopeCaps) epoch
             callId toolName argsDigest resultDigest receipt = true)
    (c : Cap) (hUsed : receipt.capMask.allow c = true) :
    let allowed := outerCaps.attenuate scopeCaps
    let t : Tree (restrict toolHostInterface (fun cmd => allowed.allow cmd.2 = true)) Unit :=
      .call ⟨(toolName, c), (verifyReceipt_sound mac secretKey hMac allowed epoch callId toolName
        argsDigest resultDigest receipt pOrig hTag hOk).2.2.2.2.2.2 c hUsed⟩ (fun _ => .ret ())
    ∀ (forbidTool : String) (forbidCap : Cap),
      allowed.allow forbidCap = false →
      ¬ usesCmd (forbidTool, forbidCap)
          (Morphism.mapTree (subMorphism toolHostInterface (fun cmd => allowed.allow cmd.2 = true)) t) := by
  intro allowed t forbidTool forbidCap hForbid
  exact restrict_blocks_forbidden toolHostInterface (fun cmd => allowed.allow cmd.2 = true) t
    (forbidTool, forbidCap) (fun hTrue => by dsimp only at hTrue; rw [hForbid] at hTrue; cases hTrue)

/-! ### `Evidence.ProofKernel` Packaging for Unforgeable MCP Receipts -/

/-- Authoritative receipt world carrying the secret key, MAC injectivity witness,
    active capability ceiling, current epoch, AND the authoritative `issuedLog` of
    tool calls actually executed/minted by the host. -/
structure ReceiptWorld (mac : KeyedMac) : Type where
  secretKey : Nat
  macInj : MacInjective mac secretKey
  allowedCaps : CapSet
  expectedEpoch : Nat
  issuedLog : List ReceiptPayload

def receiptInterface (mac : KeyedMac) : Interface where
  World := ReceiptWorld mac
  Cmd := String
  Reply := fun _ => Nat
  step := fun _ w _ v => v = w

structure ReceiptClaim : Type where
  callId : Nat
  toolName : String
  argsDigest : Nat
  resultDigest : Nat

/-- Non-tautological semantic truth of a tool-receipt claim: there exists an
    authorized capability mask `capMask ≤ w.allowedCaps` such that the exact
    six-field tool invocation payload is present in the authoritative `w.issuedLog`. -/
def receiptHolds (mac : KeyedMac) (w : ReceiptWorld mac) (q : ReceiptClaim) : Prop :=
  ∃ capMask : CapSet, capMask.le w.allowedCaps ∧
    ⟨q.callId, q.toolName, q.argsDigest, q.resultDigest, capMask, w.expectedEpoch⟩ ∈ w.issuedLog

def receiptNonVacuous (mac : KeyedMac) (w : ReceiptWorld mac) (q : ReceiptClaim) : Prop :=
  q.toolName ≠ "" ∧ receiptHolds mac w q

/-- Constructive check that a receipt's `hmacTag` matches at least one payload
    authentically recorded in `issuedLog` under `mac secretKey`. -/
def issuedTagPresent (mac : KeyedMac) (secretKey tag : Nat) : List ReceiptPayload → Bool
  | [] => false
  | p :: rest => decide (mac secretKey p = tag) || issuedTagPresent mac secretKey tag rest

private theorem issuedTagPresent_sound (mac : KeyedMac) (secretKey tag : Nat) :
    ∀ (log : List ReceiptPayload),
      issuedTagPresent mac secretKey tag log = true →
      ∃ p, p ∈ log ∧ mac secretKey p = tag
  | [], h => by cases h
  | p :: rest, h => by
    unfold issuedTagPresent at h
    cases hEq : decide (mac secretKey p = tag) with
    | true => exact ⟨p, .head _, of_decide_eq_true hEq⟩
    | false =>
      rw [hEq] at h
      simp only [Bool.false_or] at h
      obtain ⟨p', hMem, hMac⟩ := issuedTagPresent_sound mac secretKey tag rest h
      exact ⟨p', .tail _ hMem, hMac⟩

private theorem issuedTagPresent_of_mem (mac : KeyedMac) (secretKey : Nat)
    (p : ReceiptPayload) :
    ∀ (log : List ReceiptPayload),
      p ∈ log →
      issuedTagPresent mac secretKey (mac secretKey p) log = true
  | [], h => by cases h
  | hd :: rest, h => by
    unfold issuedTagPresent
    cases h with
    | head =>
      rw [decide_eq_true (rfl : mac secretKey p = mac secretKey p)]
      rfl
    | tail _ hTail =>
      rw [issuedTagPresent_of_mem mac secretKey p rest hTail]
      exact Bool.or_true _

/-- Authoritative `ProofKernel` checker: requires non-empty `toolName`, full
    cryptographic `verifyReceipt` pass, AND authoritative `issuedLog` tag presence. -/
def checkReceiptClaim (mac : KeyedMac) (w : ReceiptWorld mac)
    (r : ToolReceipt) (q : ReceiptClaim) : Bool :=
  decide (q.toolName ≠ "") &&
  verifyReceipt mac w.secretKey w.allowedCaps w.expectedEpoch
    q.callId q.toolName q.argsDigest q.resultDigest r &&
  issuedTagPresent mac w.secretKey r.hmacTag w.issuedLog

/-- Kernel Soundness (`receiptProofKernel_sound`): combines `issuedTagPresent_sound`,
    `verifyReceipt_sound`, and `w.macInj` to prove the verified claim's exact six-field
    payload was genuinely recorded in `w.issuedLog` under `r.capMask ≤ w.allowedCaps`. -/
theorem receiptProofKernel_sound (mac : KeyedMac) (w : ReceiptWorld mac)
    (r : ToolReceipt) (q : ReceiptClaim)
    (h : checkReceiptClaim mac w r q = true) :
    receiptHolds mac w q ∧ receiptNonVacuous mac w q := by
  unfold checkReceiptClaim at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  obtain ⟨⟨hNe, hVer⟩, hPres⟩ := h
  obtain ⟨pOrig, hMemOrig, hTagOrig⟩ :=
    issuedTagPresent_sound mac w.secretKey r.hmacTag w.issuedLog hPres
  have hSound := verifyReceipt_sound mac w.secretKey w.macInj w.allowedCaps w.expectedEpoch
    q.callId q.toolName q.argsDigest q.resultDigest r pOrig hTagOrig.symm hVer
  have hPayEq : pOrig = ⟨q.callId, q.toolName, q.argsDigest, q.resultDigest, r.capMask, w.expectedEpoch⟩ :=
    hSound.1
  have hCapLe : r.capMask.le w.allowedCaps := hSound.2.2.2.2.2.2
  rw [hPayEq] at hMemOrig
  have hHolds : receiptHolds mac w q := ⟨r.capMask, hCapLe, hMemOrig⟩
  exact ⟨hHolds, ⟨hNe, hHolds⟩⟩

/-- Kernel Completeness (`receiptProofKernel_complete`): any genuinely issued tool call
    in `w.issuedLog` with non-empty `toolName` and `capMask ≤ w.allowedCaps` produces a
    minted receipt accepted by `checkReceiptClaim`. -/
theorem receiptProofKernel_complete (mac : KeyedMac) (w : ReceiptWorld mac)
    (capMask : CapSet) (q : ReceiptClaim)
    (hNe : q.toolName ≠ "")
    (hSub : capMask.le w.allowedCaps)
    (hIssued : ⟨q.callId, q.toolName, q.argsDigest, q.resultDigest, capMask, w.expectedEpoch⟩ ∈ w.issuedLog) :
    checkReceiptClaim mac w
      (mintReceipt mac w.secretKey q.callId q.toolName q.argsDigest q.resultDigest capMask w.expectedEpoch)
      q = true := by
  unfold checkReceiptClaim
  have hVer := verifyReceipt_complete mac w.secretKey w.allowedCaps capMask
    w.expectedEpoch q.callId q.toolName q.argsDigest q.resultDigest hSub
  have hPres := issuedTagPresent_of_mem mac w.secretKey
    ⟨q.callId, q.toolName, q.argsDigest, q.resultDigest, capMask, w.expectedEpoch⟩
    w.issuedLog hIssued
  rw [decide_eq_true hNe, hVer]
  exact hPres

/-- Sound `Evidence.ProofKernel` wrapping authoritative MCP tool-receipt verification. -/
def receiptProofKernel (mac : KeyedMac) : ProofKernel (receiptInterface mac) where
  Claim := ReceiptClaim
  Cert := ToolReceipt
  Holds := receiptHolds mac
  NonVacuous := receiptNonVacuous mac
  check := checkReceiptClaim mac
  sound := receiptProofKernel_sound mac

/-! ## 4. Constructive Negative Controls (`Controls`) -/

namespace Controls

/-! ### Control 1: Skipping Capability Attenuation on Frame Unwind Allows Forbidden Escalation -/

/-- Buggy CEK step: identical to `cekStep`, EXCEPT when unwinding `.capExit saved`
    (or `.catchF _ _ saved`) it restores `saved` directly WITHOUT attenuating against
    `st.ambientCap`. -/
def cekStepBuggyUnwind (st : CekState) : Option CekState :=
  match st.ctrl, st.frames with
  | .ret (.ok v), .capExit saved :: rest =>
    -- BUG: omits `.attenuate st.ambientCap` on frame unwind!
    some { st with ctrl := .ret (.ok v), caps := saved, frames := rest }
  | .ret (.err _), .catchF handler env saved :: rest =>
    -- BUG: omits `.attenuate st.ambientCap` on catch unwind!
    some { st with ctrl := .eval handler env, caps := saved, frames := rest }
  | _, _ => cekStep st

def cekRunBuggyUnwind : Nat → CekState → CekState
  | 0, st => st
  | fuel + 1, st =>
    match cekStepBuggyUnwind st with
    | none => st
    | some st' => cekRunBuggyUnwind fuel st'

/-- Control 1: Unwinding a frame carrying `saved = hostAll` under `ambientCap = ruleSafe`
    followed by `perform .writeDb 42` escalates to `.ok 42` with `capLog = [.writeDb]`
    when unwind attenuation is skipped, whereas safe `cekRun` returns `.blocked` with
    empty `capLog` and preserves `LogBounded CapSet.ruleSafe`. -/
theorem control1_skip_unwind_attenuation_escalates :
    let st0 : CekState := {
      ctrl := .ret (.ok 42)
      frames := [.capExit CapSet.hostAll, .perfWait .writeDb]
      caps := CapSet.pureOnly
      ambientCap := CapSet.ruleSafe
      capLog := []
    }
    let stBuggy := cekRunBuggyUnwind 10 st0
    let stSafe := cekRun 10 st0
    (cekObserve stBuggy).1 = .ok 42 ∧
    stBuggy.capLog.map Prod.fst = [.writeDb] ∧
    ¬ LogBounded CapSet.ruleSafe stBuggy.capLog ∧
    (cekObserve stSafe).1 = .blocked ∧
    stSafe.capLog = [] := by
  refine ⟨rfl, rfl, ?_, rfl, rfl⟩
  intro hLog
  have hBad := (hLog (.writeDb, CapSet.hostAll) (.head _)).1
  cases hBad

/-! ### Control 2: Unseeded Host Wall-Clock Breaks Replay Reproducibility -/

/-- Buggy simulator step: mixes external host `wallClockNs` into the PRNG seed
    instead of advancing purely from `(cl.clock, cl.seed)`. -/
def simStepBuggyWallClock (host : HostContext) (monitor : SimCluster → Bool)
    (fs : FaultSchedule) (cl : SimCluster) : SimCluster × SimEvent :=
  let (cl', ev) := simStep monitor fs { cl with seed := cl.seed + host.wallClockNs }
  (cl', ev)

def simRunBuggyWallClock (host : HostContext) (monitor : SimCluster → Bool) :
    Nat → FaultSchedule → SimCluster → SimCluster × SimTrace
  | 0, _, cl => (cl, [])
  | n + 1, fs, cl =>
    let (cl1, ev) := simStepBuggyWallClock host monitor fs cl
    let (clFinal, rest) := simRunBuggyWallClock host monitor n fs cl1
    (clFinal, ev :: rest)

def emptyFaults : FaultSchedule := ⟨fun _ => []⟩

def sampleCluster : SimCluster where
  clock := 0
  seed := 42
  nodeCount := 3
  nodes := fun _ => ⟨false, 0, 0⟩
  queue := []
  localEvent := fun _ _ => none

def alwaysOkMonitor : SimCluster → Bool := fun _ => true

/-- Control 2: Two runs from the EXACT same logical `(init, seed, faults, steps)`
    diverge under different host wall-clocks when host time leaks into stepping,
    whereas `simRunWithHost` produces bit-identical traces. -/
theorem control2_unseeded_host_time_breaks_replay :
    let hA : HostContext := ⟨1000, 0⟩
    let hB : HostContext := ⟨1001, 0⟩
    (simRunBuggyWallClock hA alwaysOkMonitor 3 emptyFaults sampleCluster).2 ≠
      (simRunBuggyWallClock hB alwaysOkMonitor 3 emptyFaults sampleCluster).2 ∧
    (simRunWithHost alwaysOkMonitor hA 3 emptyFaults sampleCluster).2 =
      (simRunWithHost alwaysOkMonitor hB 3 emptyFaults sampleCluster).2 := by
  constructor
  · intro hEq
    cases hEq
  · rfl

/-! ### Control 3 & Control 4 & Control 6: Fast Concrete MAC for Receipt Controls -/

def fastDemoMac (secretKey : Nat) (p : ReceiptPayload) : Nat :=
  let sHash := p.toolName.data.foldl (fun acc c => acc * 131 + c.toNat) 7
  secretKey * 1000003 +
  p.callId * 919 +
  sHash * 577 +
  p.argsDigest * 313 +
  p.resultDigest * 179 +
  encodeCapSet p.capMask * 47 +
  p.epoch * 13

/-- Buggy unsigned receipt verifier: omits the keyed-MAC check completely. -/
def verifyReceiptUnsigned (allowedCaps : CapSet) (expectedEpoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat) (receipt : ToolReceipt) : Bool :=
  decide (receipt.callId = callId) &&
  decide (receipt.toolName = toolName) &&
  decide (receipt.argsDigest = argsDigest) &&
  decide (receipt.resultDigest = resultDigest) &&
  decide (receipt.epoch = expectedEpoch) &&
  capSetSubB receipt.capMask allowedCaps

/-- Control 3: Unsigned / MAC-less receipt verifier accepts a tampered `resultDigest`
    (`999` vs original `222`) with identical `callId`, whereas `verifyReceipt` rejects it! -/
theorem control3_unsigned_receipt_accepts_tampered_result :
    let orig := mintReceipt fastDemoMac 777 1 "db.query" 111 222 CapSet.ruleSafe 5
    let tampered : ToolReceipt := { orig with resultDigest := 999 }
    verifyReceiptUnsigned CapSet.ruleSafe 5 1 "db.query" 111 999 tampered = true ∧
    verifyReceipt fastDemoMac 777 CapSet.ruleSafe 5 1 "db.query" 111 999 tampered = false :=
  ⟨rfl, rfl⟩

/-- Buggy epoch-blind receipt verifier: omits the `expectedEpoch` binding check and
    verifies the MAC against `receipt.epoch` instead of `expectedEpoch`. -/
def verifyReceiptEpochBlind (mac : KeyedMac) (secretKey : Nat)
    (allowedCaps : CapSet) (_expectedEpoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat) (receipt : ToolReceipt) : Bool :=
  let stalePayload : ReceiptPayload :=
    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, receipt.epoch⟩
  decide (receipt.callId = callId) &&
  decide (receipt.toolName = toolName) &&
  decide (receipt.argsDigest = argsDigest) &&
  decide (receipt.resultDigest = resultDigest) &&
  capSetSubB receipt.capMask allowedCaps &&
  decide (receipt.hmacTag = mac secretKey stalePayload)

/-- Control 4: Epoch-blind receipt verifier accepts a stale epoch-1 receipt replayed
    after an epoch bump to epoch 2, whereas `verifyReceipt` rejects it! -/
theorem control4_epoch_blind_verifier_accepts_stale_replay :
    let stale := mintReceipt fastDemoMac 777 1 "db.read" 10 20 CapSet.ruleSafe 1
    verifyReceiptEpochBlind fastDemoMac 777 CapSet.ruleSafe 2 1 "db.read" 10 20 stale = true ∧
    verifyReceipt fastDemoMac 777 CapSet.ruleSafe 2 1 "db.read" 10 20 stale = false :=
  ⟨rfl, rfl⟩

/-! ### Control 5: Silent Fuel Truncation to `.ok 0` Violates Calculational Adequacy -/

def cekObserveBuggyTruncate (st : CekState) : Outcome Int Nat × CapLog :=
  match st.ctrl, st.frames with
  | .ret o, [] => (o, st.capLog)
  | _, _ => (.ok 0, st.capLog) -- BUG: silently truncates out-of-fuel to `.ok 0`!

def cekEvalBuggyTruncate : EvalImpl :=
  fun fuel caps env e => cekObserveBuggyTruncate (cekRun fuel (CekState.init caps env e))

def sampleAddProg : CekExpr :=
  .letIn 0 (.lit 40) (.binOp .add (.var 0) (.lit 2))

/-- Control 5: Silently truncating out-of-fuel to `.ok 0` instead of `.outOfFuel`
    disagrees with `evalDef` (`(.ok 0, []) ≠ (.ok 42, [])`) and constructively refutes
    `AdequateEval` via `diffConformance_witnesses_bug`! -/
theorem control5_silent_fuel_truncation_violates_adequacy :
    cekEvalBuggyTruncate 1 CapSet.pureOnly [] sampleAddProg = (.ok 0, []) ∧
    evalDef CapSet.pureOnly [] sampleAddProg = (.ok 42, []) ∧
    cekEvalBuggyTruncate 1 CapSet.pureOnly [] sampleAddProg ≠
      evalDef CapSet.pureOnly [] sampleAddProg ∧
    ¬ AdequateEval cekEvalBuggyTruncate := by
  refine ⟨rfl, rfl, ?_, ?_⟩
  · intro h; cases h
  · exact diffConformance_witnesses_bug cekEval_is_adequate CapSet.pureOnly [] sampleAddProg
      20 1 (fun h => by cases h) (fun h => by cases h) (fun h => by cases h)

/-! ### Control 6: Capability-Blind Receipt Verifier Accepts Escalated Capabilities -/

def verifyReceiptCapBlind (mac : KeyedMac) (secretKey : Nat)
    (_allowedCaps : CapSet) (expectedEpoch callId : Nat)
    (toolName : String) (argsDigest resultDigest : Nat) (receipt : ToolReceipt) : Bool :=
  let expectedPayload : ReceiptPayload :=
    ⟨callId, toolName, argsDigest, resultDigest, receipt.capMask, expectedEpoch⟩
  decide (receipt.callId = callId) &&
  decide (receipt.toolName = toolName) &&
  decide (receipt.argsDigest = argsDigest) &&
  decide (receipt.resultDigest = resultDigest) &&
  decide (receipt.epoch = expectedEpoch) &&
  decide (receipt.hmacTag = mac secretKey expectedPayload)

/-- Control 6: Omitting `capSetSubB receipt.capMask allowedCaps` lets a `hostAll`-minted
    receipt pass verification under `pureOnly` attenuated caps, whereas `verifyReceipt` rejects it! -/
theorem control6_cap_blind_receipt_accepts_escalation :
    let wide := mintReceipt fastDemoMac 777 9 "shell.exec" 33 44 CapSet.hostAll 3
    verifyReceiptCapBlind fastDemoMac 777 CapSet.pureOnly 3 9 "shell.exec" 33 44 wide = true ∧
    verifyReceipt fastDemoMac 777 CapSet.pureOnly 3 9 "shell.exec" 33 44 wide = false :=
  ⟨rfl, rfl⟩

/-! ### Control 7: Unissued / Fabricated Tool-Call Claim Rejected by `receiptProofKernel` -/

/-- Control 7: For a fabricated claim `qFake` NOT in `w.issuedLog`, `receiptHolds` is
    provably `False` and `checkReceiptClaim` rejects EVERY possible receipt `r`
    (even one forged using the real secret key!), while a genuinely issued claim `qReal`
    in `w.issuedLog` holds and is accepted by `checkReceiptClaim`. -/
theorem control7_unissued_claim_rejected :
    let issued : ReceiptPayload := ⟨1, "db.read", 10, 20, CapSet.ruleSafe, 5⟩
    let w : ReceiptWorld canonicalMac := {
      secretKey := 777
      macInj := canonicalMac_injective 777
      allowedCaps := CapSet.ruleSafe
      expectedEpoch := 5
      issuedLog := [issued]
    }
    let qFake : ReceiptClaim := ⟨2, "db.read", 10, 20⟩
    let qReal : ReceiptClaim := ⟨1, "db.read", 10, 20⟩
    let rReal := mintReceipt canonicalMac 777 1 "db.read" 10 20 CapSet.ruleSafe 5
    ¬ receiptHolds canonicalMac w qFake ∧
    (∀ r : ToolReceipt, checkReceiptClaim canonicalMac w r qFake = false) ∧
    receiptHolds canonicalMac w qReal ∧
    checkReceiptClaim canonicalMac w rReal qReal = true := by
  intro issued w qFake qReal rReal
  have hNotHolds : ¬ receiptHolds canonicalMac w qFake := by
    rintro ⟨capMask, _, hMem⟩
    have hEq := List.mem_singleton.mp hMem
    have hCall : (2 : Nat) = 1 := congrArg ReceiptPayload.callId hEq
    cases hCall
  refine ⟨hNotHolds, ?_, ⟨CapSet.ruleSafe, CapSet.le_refl _, .head _⟩, ?_⟩
  · intro r
    cases hChk : checkReceiptClaim canonicalMac w r qFake with
    | false => rfl
    | true =>
      exact False.elim (hNotHolds (receiptProofKernel_sound canonicalMac w r qFake hChk).1)
  · exact receiptProofKernel_complete canonicalMac w CapSet.ruleSafe qReal
      (by intro h; have hD := congrArg String.data h; cases hD) (CapSet.le_refl _) (.head _)

end Controls

end Lion.KernelV2.TrustClosure
