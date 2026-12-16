import Core
import Total
import Behavior
import Invariant
import Fiber
import Bilattice
import Temporal
import Fairness
import Refinement

/- KERNEL.P2 (BridgeTemporal). Compiles Phase 2 temporal/fairness/refinement
   modules together with three previously separate state-machine Lean modules
   in one Lean 4.21.0 build and proves exact embedding theorems:
   (1) cycle/Total.lean      (unfair total termination vs infinite Temporal.Run + WF)
   (2) mode/Invariant.lean   (finite checked Graph n -> infinite-run Always safety + NonVacuous)
   (3) parity/Behavior.lean  (strong Simulation -> zero-stutter StutterRefinement) -/
namespace Lion.KernelV2.BridgeTemporal

open Lion
open Lion.KernelV2.Temporal
open Lion.KernelV2.Fairness
open Lion.KernelV2.Refinement

-- Bridge 1: Embed Lion.Cycle.Graph into Temporal.System.
-- Every Cycle.Holds .must proof forbids all infinite non-terminating Temporal.Run traces!
def cycleToSystem {S A : Type} (g : Lion.Cycle.Graph S A) (start : S) : System S where
  init := fun s => s = start
  step := fun s t => g.result s = none ∧ g.move s t

theorem bridge1_cycle_terminates {S A : Type} (g : Lion.Cycle.Graph S A)
    (q : A → Prop) (start : S) (h : Lion.Cycle.Holds .must g q start) :
    ¬∃ tr, Run (cycleToSystem g start) tr := by
  rintro ⟨tr, h0, hsteps⟩
  exact Lion.Cycle.terminates h ⟨tr, h0, hsteps⟩

-- Bridge 2: Embed checked finite Lion.Invariant.Graph n into Temporal.System (Fin n).
-- Whenever Lion.Invariant.replay g = true, g induces a NonVacuous Temporal.System whose
-- EVERY infinite run satisfies Always g.inv and Always p (when g.property = some p)!
def modeToSystem {n : Nat} (g : Lion.Invariant.Graph n) : System (Fin n) where
  init := fun i => i ∈ g.initial
  step := fun i j => (i, j) ∈ g.edges

theorem bridge2_mode_invariant {n : Nat} (g : Lion.Invariant.Graph n)
    (accepted : Lion.Invariant.replay g = true) :
    NonVacuous (modeToSystem g) ∧
    (∀ tr, Run (modeToSystem g) tr → Always (fun i => g.inv i = true) tr) ∧
    (∀ p, g.property = some p → ∀ tr, Run (modeToSystem g) tr → Always (fun i => p i = true) tr) := by
  have hagree := (Lion.Invariant.agreement g id).mp accepted
  have hnonempty : g.initial ≠ [] := hagree.1
  have hnonvac : NonVacuous (modeToSystem g) := by
    cases h : g.initial with
    | nil => exact False.elim (hnonempty h)
    | cons i _ => exact ⟨i, by unfold modeToSystem; rw [h]; exact List.Mem.head _⟩
  have hreach : ∀ tr, Run (modeToSystem g) tr → ∀ k, Lion.Invariant.Reachable g (tr k) := by
    intro tr ⟨h0, hsteps⟩ k
    induction k with
    | zero => exact .start h0
    | succ m ih => exact .step ih (hsteps m)
  refine ⟨hnonvac, ?_, ?_⟩
  · intro tr hrun k
    exact (Lion.Invariant.reachable g accepted (tr k) (hreach tr hrun k)).1
  · intro p hp tr hrun k
    exact (Lion.Invariant.reachable g accepted (tr k) (hreach tr hrun k)).2 p hp

-- Bridge 3: Embed strong Lion.Parity.Simulation (parity/Behavior.lean) as a
-- zero-stutter special case of TLA+ StutterRefinement!
def behaviorToSystem {I : Lion.Parity.Interface} {S : Type}
    (M : Lion.Parity.Machine I S) (start : S) : System S where
  init := fun s => s = start
  step := fun s u => ∃ ev, M.step s ev u

def bridge3_behavior_stutter {I : Lion.Parity.Interface} {S T : Type}
    (M : Lion.Parity.Machine I S) (N : Lion.Parity.Machine I T)
    (f : S → T) (start : S)
    (hsim : Lion.Parity.Simulation M N (fun s t => t = f s)) :
    StutterRefinement (behaviorToSystem M start) (behaviorToSystem N (f start)) where
  map := f
  init_map := fun s hs => by subst hs; rfl
  step_map := fun s u ⟨ev, hstep⟩ => by
    obtain ⟨v, hNstep, hv⟩ := hsim.next rfl hstep
    subst hv
    exact Or.inl ⟨ev, hNstep⟩

theorem bridge3_preserves_safety {I : Lion.Parity.Interface} {S T : Type}
    (M : Lion.Parity.Machine I S) (N : Lion.Parity.Machine I T)
    (f : S → T) (start : S)
    (hsim : Lion.Parity.Simulation M N (fun s t => t = f s))
    (P : T → Prop)
    (hN : ∀ tr, Run (stutterClose (behaviorToSystem N (f start))) tr → Always P tr) :
    ∀ tr, Run (behaviorToSystem M start) tr → Always (fun s => P (f s)) tr :=
  (bridge3_behavior_stutter M N f start hsim).preserves_safety P hN

#print axioms bridge1_cycle_terminates
#print axioms bridge2_mode_invariant
#print axioms bridge3_behavior_stutter
#print axioms bridge3_preserves_safety

end Lion.KernelV2.BridgeTemporal
