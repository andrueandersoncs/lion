import Effect
import Bilattice
import Evidence
import Temporal
import Refinement
import ReferenceCore
import Judgment
import Dialogue
import Reopen
import Cuts
import Optima
import Trace
import Orbits

/- KERNEL.P6 (BridgeRemaining).
   Bridges SEVEN additional standalone prior Lean 4.21.0 proof islands directly
   into the unified `kernel-v2` foundation in ONE single build (46 modules total):
     1. judgment/Judgment.lean -> Effect.Outcome (blocked/error steering & composition)
     2. dialogue/Dialogue.lean -> Effect.Comp (exact query-tree & log replay equivalence)
     3. reopen/Reopen.lean     -> Effect.Outcome.wait (wait-triggered guard reopening)
     4. cuts/Cuts.lean         -> Temporal.inductive_invariant_sound (CEGIS cut soundness)
     5. optima/Optima.lean     -> Evidence.ProofKernel (sound/complete optimality kernel)
     6. trace/Trace.lean       -> Effect.Outcome.outOfFuel (budget-cut steering & replay)
     7. orbits/Orbits.lean     -> ReferenceCore.findDistinguishingProbe (orbit completeness) -/
namespace Lion.KernelV2.BridgeRemaining

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.Evidence
open Lion.KernelV2.Temporal
open Lion.KernelV2.Refinement
open Lion.KernelV2.ReferenceCore

/-! ## Bridge 1: `judgment/Judgment.lean` -> `Effect.Outcome` Steering & Composition -/

def judgmentKindToOutcome {E : Type} : Judgment.Kind E → Outcome Bool E
  | .accept => .ok true
  | .reject => .ok false
  | .error e => .err e
  | .blocked => .blocked

theorem bridge1_judgment_blocked_stops_and_steers {W S T E : Type}
    (m : Judgment.Mode) (check : W → S → Judgment.Reply S T E)
    (xs ys : List W) (s : S)
    (h : (Judgment.run m check xs s).kind = .blocked) :
    judgmentKindToOutcome (Judgment.run m check (xs ++ ys) s).kind = .blocked ∧
    (judgmentKindToOutcome (Judgment.run m check (xs ++ ys) s).kind).isSteering = true := by
  rw [Judgment.blocked m check xs ys s h, h]
  exact ⟨rfl, rfl⟩

theorem bridge1_judgment_failure_short_circuits {W S T E : Type}
    (m : Judgment.Mode) (check : W → S → Judgment.Reply S T E)
    (xs ys : List W) (s : S) (e : E)
    (h : (Judgment.run m check xs s).kind = .error e) :
    judgmentKindToOutcome (Judgment.run m check (xs ++ ys) s).kind = .err e := by
  rw [Judgment.failure m check xs ys s e h, h]
  rfl

/-! ## Bridge 2: `dialogue/Dialogue.lean` -> `Effect.Comp` Linear Query-Tree Equivalence -/

def dialogueSig (I : Type) : Sig where
  Op := I
  Reply := fun _ => Bool

def dialogueToComp {I R : Type} : Dialogue.Tree I R → Comp (dialogueSig I) Empty R
  | .done r => .done (.ok r)
  | .ask i next => .perform i (fun b => dialogueToComp (next b))

def worldLogHandler {I R : Type} (w : Dialogue.World I) :
    LinearHandler (dialogueSig I) (Dialogue.Log I) Empty R where
  handle i acc :=
    let j : I := i
    .resume (w j) (acc ++ [(j, w j)])

private theorem runLinear_worldLog_eq {I R : Type} (w : Dialogue.World I) :
    ∀ (t : Dialogue.Tree I R) (acc : Dialogue.Log I),
      runLinear (worldLogHandler (R := R) w) (dialogueToComp t) acc =
        (.ok (Dialogue.run t w).2, acc ++ (Dialogue.run t w).1)
  | .done r, acc => by
    simp [dialogueToComp, runLinear, Dialogue.run]
  | .ask i next, acc => by
    change runLinear (worldLogHandler (R := R) w) (dialogueToComp (next (w i))) (acc ++ [(i, w i)]) =
      (.ok (Dialogue.run (next (w i)) w).2, acc ++ ((i, w i) :: (Dialogue.run (next (w i)) w).1))
    rw [runLinear_worldLog_eq w (next (w i)) (acc ++ [(i, w i)])]
    simp [List.append_assoc]

theorem bridge2_dialogue_comp_equiv {I R : Type} (t : Dialogue.Tree I R) (w : Dialogue.World I) :
    runLinear (worldLogHandler (R := R) w) (dialogueToComp t) [] =
      (.ok (Dialogue.run t w).2, (Dialogue.run t w).1) := by
  simpa using runLinear_worldLog_eq w t []

theorem bridge2_dialogue_comp_replay {I R : Type} (t : Dialogue.Tree I R)
    (u v : Dialogue.World I) (hFits : Dialogue.fits v (Dialogue.run t u).1) :
    runLinear (worldLogHandler (R := R) v) (dialogueToComp t) [] =
    runLinear (worldLogHandler (R := R) u) (dialogueToComp t) [] := by
  rw [bridge2_dialogue_comp_equiv t v, bridge2_dialogue_comp_equiv t u,
      (Dialogue.replay t u v).mpr hFits]

/-! ## Bridge 3: `reopen/Reopen.lean` -> `Effect.Outcome.wait` Guard Reopening -/

def reopenExitToOutcome {L : Type} : Reopen.Exit L → Outcome L Empty
  | .select l => .ok l
  | .wait => .wait

theorem bridge3_reopen_wait_steers_and_replays {G L O W A : Type}
    (r : Reopen.Rules G L O W A) (last : L)
    (pre post : List G) (g : G) (o p q : O) (w : W)
    (passed : Reopen.walk r.early pre o = (p, none))
    (waiting : r.early g p = (q, some .wait)) :
    (reopenExitToOutcome (Reopen.Exit.wait : Reopen.Exit L)).isSteering = true ∧
    Reopen.run (Reopen.machine r last (pre ++ g :: post)) o w =
      (q, Reopen.replay r last (pre ++ g :: post) (r.enter q w)) :=
  ⟨rfl, Reopen.atWait r last pre post g o p q w passed waiting⟩

/-! ## Bridge 4: `cuts/Cuts.lean` -> `Temporal.inductive_invariant_sound` -/

def cutsSystem {P E : Type} (price : P → Nat) (goal : P → Prop) (hits : P → E → Prop) :
    System (Cuts.State P E) where
  init := fun s => s = ⟨[], []⟩
  step := Cuts.Advance price goal hits

theorem bridge4_cuts_valid_is_always_invariant {P E : Type}
    (price : P → Nat) (goal : P → Prop) (hits : P → E → Prop) :
    ∀ tr, Run (cutsSystem price goal hits) tr → Always (Cuts.Valid price goal hits) tr := by
  apply inductive_invariant_sound (cutsSystem price goal hits)
    (Cuts.Valid price goal hits) (Cuts.Valid price goal hits)
  · intro s hs
    subst hs
    exact Cuts.initial price goal hits
  · intro s t hValid hStep
    exact Cuts.transition price goal hits hValid hStep
  · intro _ h
    exact h

/-! ## Bridge 5: `optima/Optima.lean` -> `Evidence.ProofKernel` Optimality Kernel -/

def optimaInterface (ps : List Nat) : Interface where
  World := Optima.Diagram ps
  Cmd := Empty
  Reply := Empty.elim
  step c _ _ _ := Empty.elim c

-- Genuine `Evidence.ProofKernel` instance certifying minimum-cost optimality
-- with explicit price certificate `Cert := Nat` and non-vacuous price binding.
def optimaProofKernel (ps : List Nat) (hPos : ∀ p ∈ ps, 0 < p) :
    ProofKernel (optimaInterface ps) where
  Claim := List Bool
  Cert := Nat
  Holds := fun t xs => Optima.Best t xs
  NonVacuous := fun t xs => (Optima.rich t).price = some (Optima.cost ps xs)
  check := fun t c xs => (Optima.rich t).member xs && decide ((Optima.rich t).price = some c)
  sound := by
    intro t c xs hOk
    simp only [Bool.and_eq_true, decide_eq_true_eq] at hOk
    have hBest : Optima.Best t xs := (Optima.positivePrices t hPos xs).mp hOk.1
    have hPrice : (Optima.rich t).price = some (Optima.cost ps xs) := by
      rw [Optima.projection t]
      exact ((Optima.scalarBest t xs).mp hBest).2
    exact ⟨hBest, hPrice⟩

theorem bridge5_optima_certifies_all_best {ps : List Nat}
    (hPos : ∀ p ∈ ps, 0 < p) (t : Optima.Diagram ps) (c : Nat) (xs : List Bool) :
    ((optimaProofKernel ps hPos).check t c xs = true →
      Optima.Best t xs ∧ c = Optima.cost ps xs) ∧
    (Optima.Best t xs → (optimaProofKernel ps hPos).check t (Optima.cost ps xs) xs = true) := by
  constructor
  · intro hOk
    have hSnd := (optimaProofKernel ps hPos).sound t c xs hOk
    simp only [optimaProofKernel, Bool.and_eq_true, decide_eq_true_eq] at hOk
    have hEq : some c = some (Optima.cost ps xs) := hOk.2.symm.trans hSnd.2
    exact ⟨hSnd.1, Option.some.inj hEq⟩
  · intro hBest
    have hMem : (Optima.rich t).member xs = true := (Optima.positivePrices t hPos xs).mpr hBest
    have hPrice : (Optima.rich t).price = some (Optima.cost ps xs) := by
      rw [Optima.projection t]
      exact ((Optima.scalarBest t xs).mp hBest).2
    simp [optimaProofKernel, hMem, hPrice]

/-! ## Bridge 6: `trace/Trace.lean` -> `Effect.Outcome.outOfFuel` Steering & Stack Replay -/

def traceResultToOutcome {P E : Type} (r : Trace.Result P E) :
    Outcome (Option P × List (Trace.Visit P E)) Empty :=
  if r.cut then .outOfFuel else .ok (r.best, r.visits)

theorem bridge6_trace_verify_and_budget {P E : Type}
    (cost : P → Nat) (measure check : Trace.Oracle P E) (budget : Nat)
    (hSame : ∀ p, check p = measure p) (f : Trace.Forest P)
    (visits : List (Trace.Visit P E)) (answer : Trace.Result P E) :
    (Trace.verify cost check budget f visits answer ↔
      answer = Trace.search cost measure budget f Trace.start ∧ visits = answer.visits) ∧
    (traceResultToOutcome (Trace.search cost measure budget f Trace.start) = .outOfFuel ↔
      budget < (Trace.unlimited cost measure f Trace.start).visits.length) ∧
    ((traceResultToOutcome (Trace.search cost measure budget f Trace.start)).isSteering = true ↔
      budget < (Trace.unlimited cost measure f Trace.start).visits.length) := by
  have hCut := Trace.cutExactly cost measure budget f
  refine ⟨Trace.checked cost measure check budget hSame f visits answer, ?_, ?_⟩
  · unfold traceResultToOutcome
    cases hc : (Trace.search cost measure budget f Trace.start).cut with
    | true =>
      simp only [↓reduceIte, true_iff]
      exact hCut.mp hc
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte, reduceCtorEq, false_iff]
      intro hLt
      have ht := hCut.mpr hLt
      rw [hc] at ht
      cases ht
  · unfold traceResultToOutcome
    cases hc : (Trace.search cost measure budget f Trace.start).cut with
    | true =>
      simp only [↓reduceIte, Outcome.isSteering, true_iff]
      exact hCut.mp hc
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte, Outcome.isSteering, Bool.false_eq_true, false_iff]
      intro hLt
      have ht := hCut.mpr hLt
      rw [hc] at ht
      cases ht

/-! ## Bridge 7: `orbits/Orbits.lean` -> `ReferenceCore.findDistinguishingProbe` Completeness -/

def orbitsValueDecEq : ∀ (t : Orbits.Ty), DecidableEq (Orbits.Value Int t)
  | .num => inferInstanceAs (DecidableEq Int)
  | .bit => inferInstanceAs (DecidableEq Bool)

-- Composes `ReferenceCore.active_disambig_none_iff` with `Orbits.complete`:
-- Active disambiguation over a finite orbit-representative probe suite returns `none`
-- if and only if the two expressions agree on the entire (possibly infinite) domain!
theorem bridge7_orbits_representative_completeness {I C B : Type} {t : Orbits.Ty}
    (literal : C → Int) (domain : Orbits.Env I B → Prop)
    (reps : List (Orbits.Env I B))
    (hValid : ∀ p, p ∈ reps → domain p)
    (hCover : ∀ p, domain p → ∃ q, q ∈ reps ∧ Orbits.Same (Orbits.extend literal q) (Orbits.extend literal p))
    (a b : Orbits.Expr (I ⊕ C) B t) :
    @ReferenceCore.findDistinguishingProbe
      (Orbits.Expr (I ⊕ C) B t) (Orbits.Env I B) (Orbits.Value Int t) (orbitsValueDecEq t)
      (fun p e => Orbits.read (Orbits.extend literal p) e) reps a b = none ↔
    (∀ p, domain p → Orbits.read (Orbits.extend literal p) a = Orbits.read (Orbits.extend literal p) b) := by
  letI : DecidableEq (Orbits.Value Int t) := orbitsValueDecEq t
  rw [ReferenceCore.active_disambig_none_iff]
  exact Orbits.complete literal domain (fun p => p ∈ reps) hValid hCover a b

#print axioms bridge1_judgment_blocked_stops_and_steers
#print axioms bridge1_judgment_failure_short_circuits
#print axioms bridge2_dialogue_comp_equiv
#print axioms bridge2_dialogue_comp_replay
#print axioms bridge3_reopen_wait_steers_and_replays
#print axioms bridge4_cuts_valid_is_always_invariant
#print axioms bridge5_optima_certifies_all_best
#print axioms bridge6_trace_verify_and_budget
#print axioms bridge7_orbits_representative_completeness

end Lion.KernelV2.BridgeRemaining
