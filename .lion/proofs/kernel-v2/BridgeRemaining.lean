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
     5. optima/Optima.lean     -> Evidence optimality certification (`rich` = all optima)
     6. trace/Trace.lean       -> ReferenceCore deterministic stack/budget verification
     7. orbits/Orbits.lean     -> Refinement finite orbit-representative completeness -/
namespace Lion.KernelV2.BridgeRemaining

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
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

/-! ## Bridge 5: `optima/Optima.lean` -> Exact Minimum-Cost Optimality Certification -/

theorem bridge5_optima_certifies_all_best {ps : List Nat}
    (t : Optima.Diagram ps) (hPos : ∀ p ∈ ps, 0 < p) (xs : List Bool) :
    (Optima.rich t).member xs = true ↔
      (Optima.Best t xs ∧ (Optima.rich t).price = some (Optima.cost ps xs)) := by
  rw [Optima.positivePrices t hPos xs, Optima.projection t]
  constructor
  · intro hBest
    exact ⟨hBest, ((Optima.scalarBest t xs).mp hBest).2⟩
  · exact And.left

/-! ## Bridge 6: `trace/Trace.lean` -> Deterministic Stack Replay & Budget Soundness -/

theorem bridge6_trace_verify_and_budget {P E : Type}
    (cost : P → Nat) (measure check : Trace.Oracle P E) (budget : Nat)
    (hSame : ∀ p, check p = measure p) (f : Trace.Forest P)
    (visits : List (Trace.Visit P E)) (answer : Trace.Result P E) :
    (Trace.verify cost check budget f visits answer ↔
      answer = Trace.search cost measure budget f Trace.start ∧ visits = answer.visits) ∧
    ((Trace.search cost measure budget f Trace.start).cut = true ↔
      budget < (Trace.unlimited cost measure f Trace.start).visits.length) :=
  ⟨Trace.checked cost measure check budget hSame f visits answer,
   Trace.cutExactly cost measure budget f⟩

/-! ## Bridge 7: `orbits/Orbits.lean` -> Finite Orbit-Representative Completeness -/

-- Any finite representative suite covering every order-isomorphic orbit (`Orbits.Same`)
-- certifies equality across the entire (possibly infinite) domain!
theorem bridge7_orbits_representative_completeness {I C B : Type} {t : Orbits.Ty}
    (literal : C → Int) (domain : Orbits.Env I B → Prop)
    (reps : List (Orbits.Env I B))
    (hValid : ∀ p, p ∈ reps → domain p)
    (hCover : ∀ p, domain p → ∃ q, q ∈ reps ∧ Orbits.Same (Orbits.extend literal q) (Orbits.extend literal p))
    (a b : Orbits.Expr (I ⊕ C) B t) :
    (∀ p, p ∈ reps → Orbits.read (Orbits.extend literal p) a = Orbits.read (Orbits.extend literal p) b) ↔
    (∀ p, domain p → Orbits.read (Orbits.extend literal p) a = Orbits.read (Orbits.extend literal p) b) :=
  Orbits.complete literal domain (fun p => p ∈ reps) hValid hCover a b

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
