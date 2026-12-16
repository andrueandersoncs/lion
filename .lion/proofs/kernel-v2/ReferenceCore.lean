import Effect
import CanonicalData
import DeBruijnKernel

/- KERNEL.P4 (ReferenceCore).
   1. Minimal executable fuel-bounded reference semantics of Lion's Layer-A
      5-in-1 core unifying:
        - Lisp expressions, lexical bindings, exact rationals, Value-as-Schema
        - 5-outcome algebraic effects with strictly uncatchable steering signals
        - Cooperative fuel termination (`outOfFuel`)
        - Datalog world fact reads & non-mutating counterfactual `assuming`
        - Integrated 9-primitive De Bruijn proof kernel (`DeBruijnKernel.checkUnified`)
   2. Self-hosted compiler soundness (`bootstrap_preserves_semantics`) &
      Ken Thompson trusting-trust trojan detection (`Controls.unverified_trojan_detected`).
   3. Decision #10: Abstract Active Disambiguation / Distinguishing-Witness Synthesis
      with proved soundness, completeness, and indistinguishability equivalence. -/
namespace Lion.KernelV2.ReferenceCore

open Lion.KernelV2.Effect
open Lion.KernelV2.CanonicalData
open Lion.KernelV2.DeBruijnKernel

/-! ## 1. Minimal Executable 5-in-1 Layer-A Core Reference Semantics -/

inductive CoreExpr where
  | cLit (v : Val)
  | cVar (name : String)
  | cLet (name : String) (rhs body : CoreExpr)
  | cAddRat (a b : CoreExpr)
  | cFits (e : CoreExpr) (s : Schema)
  | cIf (cond tBranch eBranch : CoreExpr)
  | cRaise (msg : String)
  | cCatch (body handler : CoreExpr)
  | cWait
  | cBlocked
  | cAskFact (atom : Nat)
  | cAssuming (atom : Nat) (body : CoreExpr)
  | cCheckCert (cert : UnifiedCert) (claim : UnifiedClaim)

abbrev Env := String → Option Val

def bindEnv (env : Env) (x : String) (v : Val) : Env :=
  fun y => if y = x then some v else env y

def withFact (w : LogicWorld) (a : Nat) : LogicWorld where
  bound := max w.bound (a + 1)
  base := fun x => if x = a then true else w.base x
  rules := w.rules

-- Total, executable, fuel-bounded reference evaluator for the Layer-A core.
def evalCore : Nat → LogicWorld → Env → CoreExpr → Outcome Val String
  | 0, _, _, _ => .outOfFuel
  | _ + 1, _, _, .cLit v => .ok v
  | _ + 1, _, env, .cVar x =>
    match env x with
    | some v => .ok v
    | none => .wait
  | fuel + 1, w, env, .cLet x rhs body =>
    match evalCore fuel w env rhs with
    | .ok v => evalCore fuel w (bindEnv env x v) body
    | .err e => .err e
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | fuel + 1, w, env, .cAddRat a b =>
    match evalCore fuel w env a with
    | .ok (.rat qa) =>
      match evalCore fuel w env b with
      | .ok (.rat qb) => .ok (.rat (QRat.add qa qb))
      | .ok _ => .err "type"
      | .err e => .err e
      | .wait => .wait
      | .outOfFuel => .outOfFuel
      | .blocked => .blocked
    | .ok _ => .err "type"
    | .err e => .err e
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | fuel + 1, w, env, .cFits e s =>
    match evalCore fuel w env e with
    | .ok v => .ok (.bool (fits v s))
    | .err err => .err err
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | fuel + 1, w, env, .cIf c t e =>
    match evalCore fuel w env c with
    | .ok (.bool true) => evalCore fuel w env t
    | .ok (.bool false) => evalCore fuel w env e
    | .ok _ => .err "type"
    | .err err => .err err
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | _ + 1, _, _, .cRaise msg => .err msg
  | fuel + 1, w, env, .cCatch body handler =>
    match evalCore fuel w env body with
    | .ok v => .ok v
    | .err _ => evalCore fuel w env handler
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | _ + 1, _, _, .cWait => .wait
  | _ + 1, _, _, .cBlocked => .blocked
  | _ + 1, w, _, .cAskFact a => .ok (.bool (w.base a))
  | fuel + 1, w, env, .cAssuming a body =>
    evalCore fuel (withFact w a) env body
  | _ + 1, w, _, .cCheckCert cert claim =>
    .ok (.bool (checkUnified w cert claim))

/-! ## 2. Metatheorems of the 5-in-1 Reference Core -/

theorem evalCore_zero_fuel (w : LogicWorld) (env : Env) (e : CoreExpr) :
    evalCore 0 w env e = .outOfFuel := rfl

theorem evalCore_deterministic (fuel : Nat) (w : LogicWorld) (env : Env) (e : CoreExpr)
    {r1 r2 : Outcome Val String}
    (h1 : evalCore fuel w env e = r1) (h2 : evalCore fuel w env e = r2) : r1 = r2 :=
  h1.symm.trans h2

-- Steering Isolation inside the executable core: `cCatch` handles `.err` ONLY,
-- NEVER swallowing `.wait`, `.blocked`, or `.outOfFuel`!
theorem evalCore_catch_handles_err (fuel : Nat) (w : LogicWorld) (env : Env)
    (msg : String) (h : CoreExpr) :
    evalCore (fuel + 2) w env (.cCatch (.cRaise msg) h) = evalCore (fuel + 1) w env h := rfl

theorem evalCore_catch_never_swallows_wait (fuel : Nat) (w : LogicWorld) (env : Env)
    (h : CoreExpr) :
    evalCore (fuel + 2) w env (.cCatch .cWait h) = .wait := rfl

theorem evalCore_catch_never_swallows_blocked (fuel : Nat) (w : LogicWorld) (env : Env)
    (h : CoreExpr) :
    evalCore (fuel + 2) w env (.cCatch .cBlocked h) = .blocked := rfl

theorem evalCore_catch_never_swallows_fuel (w : LogicWorld) (env : Env)
    (body handler : CoreExpr) :
    evalCore 1 w env (.cCatch body handler) = .outOfFuel := rfl

-- Counterfactual `assuming`: body sees the assumed fact while outer world stays untouched!
theorem evalCore_assuming_isolated (fuel : Nat) (w : LogicWorld) (env : Env) (a : Nat) :
    evalCore (fuel + 2) w env (.cAssuming a (.cAskFact a)) = .ok (.bool true) ∧
    evalCore (fuel + 1) w env (.cAskFact a) = .ok (.bool (w.base a)) := by
  constructor
  · simp [evalCore, withFact]
  · rfl

-- End-to-End 5-in-1 Soundness: whenever `evalCore` accepts a `cCheckCert` expression,
-- Phase 3's `UnifiedHolds` AND `UnifiedNonVacuous` hold semantically!
theorem evalCore_cert_sound (fuel : Nat) (w : LogicWorld) (env : Env)
    (cert : UnifiedCert) (claim : UnifiedClaim)
    (h : evalCore (fuel + 1) w env (.cCheckCert cert claim) = .ok (.bool true)) :
    UnifiedHolds w claim ∧ UnifiedNonVacuous w claim := by
  unfold evalCore at h
  injection h with hval
  injection hval with hcheck
  exact checkUnified_sound w cert claim hcheck

/-! ## 3. Self-Hosted Bootstrap Soundness & Trusting-Trust Trojan Detection -/

def SemanticPreserving (pass : CoreExpr → CoreExpr) : Prop :=
  ∀ fuel w env e, evalCore fuel w env (pass e) = evalCore fuel w env e

theorem bootstrap_preserves_semantics (p1 p2 : CoreExpr → CoreExpr)
    (h1 : SemanticPreserving p1) (h2 : SemanticPreserving p2) :
    SemanticPreserving (fun e => p2 (p1 e)) := by
  intro fuel w env e
  rw [h2 fuel w env (p1 e), h1 fuel w env e]

/-! ## 4. Decision #10: Abstract Active Disambiguation / Distinguishing-Witness Synthesis -/

def Separates {H P R : Type} (obs : P → H → R) (p : P) (h1 h2 : H) : Prop :=
  obs p h1 ≠ obs p h2

def findDistinguishingProbe {H P R : Type} [DecidableEq R]
    (obs : P → H → R) (probes : List P) (h1 h2 : H) : Option P :=
  probes.find? (fun p => decide (obs p h1 ≠ obs p h2))

theorem active_disambig_sound {H P R : Type} [DecidableEq R]
    (obs : P → H → R) (probes : List P) (h1 h2 : H) (p : P)
    (h : findDistinguishingProbe obs probes h1 h2 = some p) :
    p ∈ probes ∧ Separates obs p h1 h2 := by
  unfold findDistinguishingProbe at h
  induction probes with
  | nil => cases h
  | cons q rest ih =>
    simp only [List.find?_cons] at h
    cases hq : decide (obs q h1 ≠ obs q h2) with
    | true =>
      rw [hq] at h
      cases h
      exact ⟨.head _, show obs p h1 ≠ obs p h2 from of_decide_eq_true hq⟩
    | false =>
      rw [hq] at h
      have ⟨hmem, hsep⟩ := ih h
      exact ⟨.tail _ hmem, hsep⟩

theorem active_disambig_complete {H P R : Type} [DecidableEq R]
    (obs : P → H → R) (probes : List P) (h1 h2 : H)
    (hex : ∃ p, p ∈ probes ∧ Separates obs p h1 h2) :
    ∃ p, findDistinguishingProbe obs probes h1 h2 = some p := by
  rcases hex with ⟨p, hmem, hsep⟩
  unfold findDistinguishingProbe
  cases hres : probes.find? (fun q => decide (obs q h1 ≠ obs q h2)) with
  | some q => exact ⟨q, rfl⟩
  | none =>
    exfalso
    have hnone := List.find?_eq_none.mp hres p hmem
    have htrue : decide (obs p h1 ≠ obs p h2) = true := decide_eq_true hsep
    exact hnone htrue

theorem active_disambig_none_iff {H P R : Type} [DecidableEq R]
    (obs : P → H → R) (probes : List P) (h1 h2 : H) :
    findDistinguishingProbe obs probes h1 h2 = none ↔
    ∀ p, p ∈ probes → obs p h1 = obs p h2 := by
  constructor
  · intro hnone p hmem
    have hfalse := List.find?_eq_none.mp hnone p hmem
    by_cases heq : obs p h1 = obs p h2
    · exact heq
    · exact False.elim (hfalse (decide_eq_true heq))
  · intro hall
    unfold findDistinguishingProbe
    apply List.find?_eq_none.mpr
    intro p hmem htrue
    exact (of_decide_eq_true htrue) (hall p hmem)

/-! ## 5. Concrete Positive & Negative Controls -/

namespace Controls

-- Ken Thompson / Trusting-Trust Trojan Control:
-- A poisoned compiler pass silently rewrites a vacuous proof check into `true`.
-- Checking against `evalCore` immediately detects & refutes the trojan!
def trojanPass : CoreExpr → CoreExpr
  | .cCheckCert .vacuous _ => .cLit (.bool true)
  | e => e

def emptyEnv : Env := fun _ => none

theorem unverified_trojan_detected : ¬ SemanticPreserving trojanPass := by
  intro hPres
  have h := hPres 1 DeBruijnKernel.Controls.emptyW emptyEnv
    (.cCheckCert .vacuous (.polyNonneg DeBruijnKernel.Controls.samplePoly))
  unfold trojanPass evalCore at h
  simp [DeBruijnKernel.Controls.vacuous_always_rejected] at h

-- Concrete Active Disambiguation control: probe 1 separates h1 = (0, 1) from h2 = (0, 2),
-- whereas probe 0 cannot distinguish them.
def obsPair (p : Nat) (h : Nat × Nat) : Nat :=
  if p = 0 then h.1 else h.2

theorem active_disambig_finds_minimal_probe :
    findDistinguishingProbe obsPair [0, 1] (10, 1) (10, 2) = some 1 ∧
    findDistinguishingProbe obsPair [0] (10, 1) (10, 2) = none := by
  exact ⟨by decide, by decide⟩

end Controls

#print axioms evalCore_zero_fuel
#print axioms evalCore_deterministic
#print axioms evalCore_catch_never_swallows_wait
#print axioms evalCore_catch_never_swallows_blocked
#print axioms evalCore_catch_never_swallows_fuel
#print axioms evalCore_assuming_isolated
#print axioms evalCore_cert_sound
#print axioms bootstrap_preserves_semantics
#print axioms active_disambig_sound
#print axioms active_disambig_complete
#print axioms active_disambig_none_iff
#print axioms Controls.unverified_trojan_detected
#print axioms Controls.active_disambig_finds_minimal_probe

end Lion.KernelV2.ReferenceCore
