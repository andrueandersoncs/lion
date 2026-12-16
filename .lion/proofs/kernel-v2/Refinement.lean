import Temporal
import Fairness
import Fiber

/- KERNEL.P2 (Refinement). TLA+ stuttering-invariant refinement mappings ([A]_v),
   category composition, safety and fair-liveness preservation, and the exact
   scalarset symmetry soundness boundary (sound for Always safety, unsound for
   Weak Fairness liveness via an explicit 3-state counterexample). -/
namespace Lion.KernelV2.Refinement

open Lion.KernelV2.Temporal
open Lion.KernelV2.Fairness

-- Stuttering closure of a transition system: TLA+ [Next]_v (step or unchanged).
def stutterClose {S : Type} (sys : System S) : System S where
  init := sys.init
  step := fun s t => sys.step s t ∨ s = t

-- Stuttering-invariant refinement mapping from concrete system C to abstract system A.
structure StutterRefinement {C A : Type} (conc : System C) (abs : System A) : Type where
  map : C → A
  init_map : ∀ c, conc.init c → abs.init (map c)
  step_map : ∀ c c', conc.step c c' → abs.step (map c) (map c') ∨ map c = map c'

namespace StutterRefinement

def id {S : Type} (sys : System S) : StutterRefinement sys sys where
  map := fun s => s
  init_map := fun _ h => h
  step_map := fun _ _ h => Or.inl h

def comp {C M A : Type} {sysC : System C} {sysM : System M} {sysA : System A}
    (r1 : StutterRefinement sysC sysM) (r2 : StutterRefinement sysM sysA) :
    StutterRefinement sysC sysA where
  map := fun c => r2.map (r1.map c)
  init_map := fun c h => r2.init_map (r1.map c) (r1.init_map c h)
  step_map := fun c c' h =>
    match r1.step_map c c' h with
    | Or.inl hstep => r2.step_map (r1.map c) (r1.map c') hstep
    | Or.inr heq => Or.inr (congrArg r2.map heq)

theorem comp_assoc {C M1 M2 A : Type}
    {sC : System C} {sM1 : System M1} {sM2 : System M2} {sA : System A}
    (r1 : StutterRefinement sC sM1)
    (r2 : StutterRefinement sM1 sM2)
    (r3 : StutterRefinement sM2 sA) :
    comp (comp r1 r2) r3 = comp r1 (comp r2 r3) := rfl

-- Every concrete run projects to a stuttering-closed abstract run!
theorem map_run {C A : Type} {conc : System C} {abs : System A}
    (r : StutterRefinement conc abs) (tr : Trace C) (hrun : Run conc tr) :
    Run (stutterClose abs) (fun n => r.map (tr n)) :=
  ⟨r.init_map (tr 0) hrun.1, fun n => r.step_map (tr n) (tr (n + 1)) (hrun.2 n)⟩

-- Stuttering refinement preserves ALL safety (Always) properties!
theorem preserves_safety {C A : Type} {conc : System C} {abs : System A}
    (r : StutterRefinement conc abs) (P : A → Prop)
    (hAbs : ∀ atr, Run (stutterClose abs) atr → Always P atr) :
    ∀ ctr, Run conc ctr → Always (fun c => P (r.map c)) ctr :=
  fun ctr hrun => hAbs (fun n => r.map (ctr n)) (r.map_run ctr hrun)

-- Stuttering refinement preserves LeadsTo whenever concrete fairness lifts to abstract fairness!
theorem preserves_leadsTo {C A : Type} {conc : System C} {abs : System A}
    (r : StutterRefinement conc abs) (P Q : A → Prop)
    (FairC : Trace C → Prop) (FairA : Trace A → Prop)
    (liftFair : ∀ ctr, Run conc ctr → FairC ctr → FairA (fun n => r.map (ctr n)))
    (hAbs : ∀ atr, Run (stutterClose abs) atr → FairA atr → LeadsTo P Q atr) :
    ∀ ctr, Run conc ctr → FairC ctr →
      LeadsTo (fun c => P (r.map c)) (fun c => Q (r.map c)) ctr :=
  fun ctr hrun hfc => hAbs (fun n => r.map (ctr n)) (r.map_run ctr hrun) (liftFair ctr hrun hfc)

end StutterRefinement

-- Symmetry Reduction (scalarset quotient) Soundness Boundary:
-- (1) POSITIVE: Symmetry canonicalization (with an explicit involutive symmetry
--     automorphism `perm` preserving `init` and `step` and invariant under `canon`)
--     is SOUND for ALL safety (Always) properties!
structure SymmetryQuotient {S Q : Type} (conc : System S) (quot : System Q) : Type where
  perm : S → S
  perm_inv : ∀ s, perm (perm s) = s
  perm_init : ∀ s, conc.init s → conc.init (perm s)
  perm_step : ∀ s t, conc.step s t → conc.step (perm s) (perm t)
  canon : S → Q
  canon_perm : ∀ s, canon (perm s) = canon s
  init_canon : ∀ s, conc.init s → quot.init (canon s)
  step_canon : ∀ s t, conc.step s t → quot.step (canon s) (canon t) ∨ canon s = canon t

def SymmetryQuotient.toRefinement {S Q : Type} {conc : System S} {quot : System Q}
    (sq : SymmetryQuotient conc quot) : StutterRefinement conc quot where
  map := sq.canon
  init_map := sq.init_canon
  step_map := sq.step_canon

theorem symmetry_preserves_safety {S Q : Type} {conc : System S} {quot : System Q}
    (sq : SymmetryQuotient conc quot) (Pq : Q → Prop) (P : S → Prop)
    (inv : ∀ s, Pq (sq.canon s) → P s)
    (hQuot : ∀ qtr, Run (stutterClose quot) qtr → Always Pq qtr) :
    ∀ ctr, Run conc ctr → Always P ctr := by
  intro ctr hrun n
  exact inv (ctr n) (sq.toRefinement.preserves_safety Pq hQuot ctr hrun n)

-- (2) NEGATIVE COUNTEREXAMPLE: Symmetry quotienting is UNSOUND for Weak Fairness liveness!
-- Genuinely symmetric 3-state system {a, b, done} under involution `swap (a <-> b, done <-> done)`:
-- `init` is `{a, b}`, and both `a` and `b` can toggle (`a <-> b`) OR exit to `done`.
-- Per-process progress action `concActA` exits specifically from `a` (`a -> done`).
-- On alternating run `a, b, a, b, ...`: `concActA` is disabled at every odd step `b`,
-- so `WF concActA` holds vacuously, yet `done` is NEVER reached!
-- In the quotient `{ab, qdone}`, `canon a = canon b = ab` merges `a` and `b`, making
-- `quotActA` (`ab -> qdone`) continuously enabled at `ab`, so `WF quotActA` FALSELY
-- certifies `Eventually qdone` on ALL quotient runs!
namespace Controls

inductive ConcState where
  | a | b | done
  deriving DecidableEq

inductive QuotState where
  | ab | qdone
  deriving DecidableEq

def symSwap : ConcState → ConcState
  | .a => .b
  | .b => .a
  | .done => .done

def symCanon : ConcState → QuotState
  | .a => .ab
  | .b => .ab
  | .done => .qdone

def concSys : System ConcState where
  init := fun s => s = .a ∨ s = .b
  step := fun s t =>
    (s = .a ∧ (t = .b ∨ t = .done)) ∨
    (s = .b ∧ (t = .a ∨ t = .done)) ∨
    (s = .done ∧ t = .done)

def quotSys : System QuotState where
  init := fun q => q = .ab
  step := fun q q' =>
    (q = .ab ∧ (q' = .ab ∨ q' = .qdone)) ∨
    (q = .qdone ∧ q' = .qdone)

def symQuot : SymmetryQuotient concSys quotSys where
  perm := symSwap
  perm_inv := fun s => by cases s <;> rfl
  perm_init := fun s h => by
    rcases h with rfl | rfl
    · exact Or.inr rfl
    · exact Or.inl rfl
  perm_step := fun s t h => by
    rcases h with ⟨rfl, rfl | rfl⟩ | ⟨rfl, rfl | rfl⟩ | ⟨rfl, rfl⟩
    · exact Or.inr (Or.inl ⟨rfl, Or.inl rfl⟩)
    · exact Or.inr (Or.inl ⟨rfl, Or.inr rfl⟩)
    · exact Or.inl ⟨rfl, Or.inl rfl⟩
    · exact Or.inl ⟨rfl, Or.inr rfl⟩
    · exact Or.inr (Or.inr ⟨rfl, rfl⟩)
  canon := symCanon
  canon_perm := fun s => by cases s <;> rfl
  init_canon := fun s h => by rcases h with rfl | rfl <;> rfl
  step_canon := fun s t h => by
    rcases h with ⟨rfl, rfl | rfl⟩ | ⟨rfl, rfl | rfl⟩ | ⟨rfl, rfl⟩
    · exact Or.inl (Or.inl ⟨rfl, Or.inl rfl⟩)
    · exact Or.inl (Or.inl ⟨rfl, Or.inr rfl⟩)
    · exact Or.inl (Or.inl ⟨rfl, Or.inl rfl⟩)
    · exact Or.inl (Or.inl ⟨rfl, Or.inr rfl⟩)
    · exact Or.inl (Or.inr ⟨rfl, rfl⟩)

def concActA : Action ConcState := fun s t => s = .a ∧ t = .done
def quotActA : Action QuotState := fun q q' => q = .ab ∧ q' = .qdone

def concCounterTrace : Trace ConcState :=
  fun n => if n % 2 == 0 then .a else .b

theorem symmetry_breaks_fair_liveness :
    -- (a) Quotient satisfies WF quotActA -> Eventually qdone on ALL runs!
    (∀ qtr, Run quotSys qtr → WF quotActA qtr → Eventually (fun q => q = .qdone) qtr) ∧
    -- (b) Yet genuinely symmetric concrete system has a valid, weakly-fair run that NEVER reaches done!
    (Run concSys concCounterTrace ∧
     WF concActA concCounterTrace ∧
     ¬Eventually (fun s => s = .done) concCounterTrace) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · -- (a) Quotient liveness holds via symbolic_ranking_liveness!
    intro qtr hrun hfair
    have hprog := symbolic_ranking_liveness quotSys (fun _ => True) (fun q => q = .qdone)
      quotActA (· < ·) Nat.lt_wfRel.wf (fun q => match q with | .qdone => 0 | .ab => 1)
      (fun _ _ _ => trivial)
      (fun q _ hnq => by cases q with | ab => exact ⟨.qdone, rfl, rfl⟩ | qdone => exact False.elim (hnq rfl))
      (fun q q' _ hnq _ => by
        cases q with
        | qdone => exact False.elim (hnq rfl)
        | ab =>
          cases q' with
          | qdone => exact Or.inl rfl
          | ab => exact Or.inr (Or.inl rfl))
      (fun _ q' _ _ ⟨_, hq'⟩ => Or.inl hq')
      qtr hrun hfair 0
    obtain ⟨m, _, hm⟩ := hprog
    exact ⟨m, hm⟩
  · -- (b1) concCounterTrace is a valid concrete Run.
    refine ⟨Or.inl rfl, fun n => ?_⟩
    unfold concCounterTrace
    by_cases he : n % 2 = 0
    · have h1 : (n % 2 == 0) = true := by simp [he]
      have h2 : ((n + 1) % 2 == 0) = false := by
        have : (n + 1) % 2 = 1 := by omega
        simp [this]
      rw [h1, h2]
      exact Or.inl ⟨rfl, Or.inl rfl⟩
    · have hodd : n % 2 = 1 := by omega
      have h1 : (n % 2 == 0) = false := by simp [hodd]
      have h2 : ((n + 1) % 2 == 0) = true := by
        have : (n + 1) % 2 = 0 := by omega
        simp [this]
      rw [h1, h2]
      exact Or.inr (Or.inl ⟨rfl, Or.inl rfl⟩)
  · -- (b2) WF concActA holds vacuously on concCounterTrace (disabled at every odd index).
    intro ⟨k, h⟩
    have hodd : (2 * k + 1) % 2 = 1 := by omega
    have hen := h (2 * k + 1) (by omega)
    rcases hen with ⟨t, ha, _⟩
    unfold concCounterTrace at ha
    have hf : ((2 * k + 1) % 2 == 0) = false := by simp [hodd]
    rw [hf] at ha
    cases ha
  · -- (b3) concCounterTrace never reaches .done.
    rintro ⟨n, hd⟩
    unfold concCounterTrace at hd
    split at hd <;> cases hd

end Controls

#print axioms StutterRefinement.comp_assoc
#print axioms StutterRefinement.preserves_safety
#print axioms StutterRefinement.preserves_leadsTo
#print axioms symmetry_preserves_safety
#print axioms Controls.symmetry_breaks_fair_liveness

end Lion.KernelV2.Refinement
