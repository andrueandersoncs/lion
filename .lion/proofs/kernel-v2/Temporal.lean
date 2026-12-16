import Core
import Bilattice

/- KERNEL.P2 (Temporal). Infinite runs, Knaster-Tarski least (mu) and greatest (nu)
   fixpoints over arbitrary (possibly infinite) state spaces, LTL modalities,
   inductive invariants, unbounded k-induction, and Generalized Buchi lasso
   acceptance. Constructive (zero classical choice axioms). -/
namespace Lion.KernelV2.Temporal

-- General transition system over an arbitrary (finite or infinite) state type S.
structure System (S : Type) : Type where
  init : S → Prop
  step : S → S → Prop

-- Infinite execution trace.
abbrev Trace (S : Type) := Nat → S

def Run {S : Type} (sys : System S) (tr : Trace S) : Prop :=
  sys.init (tr 0) ∧ ∀ n, sys.step (tr n) (tr (n + 1))

def NonVacuous {S : Type} (sys : System S) : Prop :=
  ∃ s, sys.init s

-- Linear Temporal Logic (LTL) modalities over infinite traces.
def Always {S : Type} (P : S → Prop) (tr : Trace S) : Prop :=
  ∀ n, P (tr n)

def Eventually {S : Type} (P : S → Prop) (tr : Trace S) : Prop :=
  ∃ n, P (tr n)

def Until {S : Type} (P Q : S → Prop) (tr : Trace S) : Prop :=
  ∃ k, Q (tr k) ∧ ∀ j, j < k → P (tr j)

def Release {S : Type} (P Q : S → Prop) (tr : Trace S) : Prop :=
  (∀ n, Q (tr n)) ∨ ∃ k, P (tr k) ∧ ∀ j, j ≤ k → Q (tr j)

def LeadsTo {S : Type} (P Q : S → Prop) (tr : Trace S) : Prop :=
  ∀ n, P (tr n) → ∃ m, n ≤ m ∧ Q (tr m)

def InfOften {S : Type} (P : S → Prop) (tr : Trace S) : Prop :=
  ∀ n, ∃ m, n ≤ m ∧ P (tr m)

def EvAlways {S : Type} (P : S → Prop) (tr : Trace S) : Prop :=
  ∃ n, ∀ m, n ≤ m → P (tr m)

-- Knaster-Tarski least (lfp / mu) and greatest (gfp / nu) fixpoints on (S -> Prop).
def Monotone {S : Type} (F : (S → Prop) → (S → Prop)) : Prop :=
  ∀ X Y : S → Prop, (∀ s, X s → Y s) → ∀ s, F X s → F Y s

def lfp {S : Type} (F : (S → Prop) → (S → Prop)) : S → Prop :=
  fun s => ∀ X, (∀ x, F X x → X x) → X s

def gfp {S : Type} (F : (S → Prop) → (S → Prop)) : S → Prop :=
  fun s => ∃ X, X s ∧ ∀ x, X x → F X x

theorem lfp_least {S : Type} {F : (S → Prop) → (S → Prop)}
    (X : S → Prop) (pre : ∀ x, F X x → X x) :
    ∀ s, lfp F s → X s :=
  fun _ h => h X pre

theorem lfp_unfold {S : Type} {F : (S → Prop) → (S → Prop)} (mono : Monotone F) :
    ∀ s, F (lfp F) s → lfp F s :=
  fun s h X pre => pre s (mono (lfp F) X (lfp_least X pre) s h)

theorem lfp_fixed {S : Type} {F : (S → Prop) → (S → Prop)} (mono : Monotone F) (s : S) :
    lfp F s ↔ F (lfp F) s := by
  constructor
  · exact lfp_least (F (lfp F)) (fun x hx => mono (F (lfp F)) (lfp F) (lfp_unfold mono) x hx) s
  · exact lfp_unfold mono s

theorem gfp_greatest {S : Type} {F : (S → Prop) → (S → Prop)}
    (X : S → Prop) (post : ∀ x, X x → F X x) :
    ∀ s, X s → gfp F s :=
  fun _ xs => ⟨X, xs, post⟩

theorem gfp_unfold {S : Type} {F : (S → Prop) → (S → Prop)} (mono : Monotone F) :
    ∀ s, gfp F s → F (gfp F) s := by
  rintro s ⟨X, xs, post⟩
  exact mono X (gfp F) (gfp_greatest X post) s (post s xs)

theorem gfp_fixed {S : Type} {F : (S → Prop) → (S → Prop)} (mono : Monotone F) (s : S) :
    gfp F s ↔ F (gfp F) s := by
  constructor
  · exact gfp_unfold mono s
  · intro h
    exact gfp_greatest (F (gfp F)) (fun x hx => mono (gfp F) (F (gfp F)) (gfp_unfold mono) x hx) s h

theorem lfp_le_gfp {S : Type} {F : (S → Prop) → (S → Prop)} (mono : Monotone F) :
    ∀ s, lfp F s → gfp F s :=
  lfp_least (gfp F) (fun s h => (gfp_fixed mono s).mpr h)

-- Coinductive safety operator: SafeOp sys P X s := P s /\ forall t, step s t -> X t.
def SafeOp {S : Type} (sys : System S) (P : S → Prop) (X : S → Prop) (s : S) : Prop :=
  P s ∧ ∀ t, sys.step s t → X t

theorem safeOp_mono {S : Type} (sys : System S) (P : S → Prop) :
    Monotone (SafeOp sys P) := by
  intro X Y sub s ⟨ps, all⟩
  exact ⟨ps, fun t st => sub t (all t st)⟩

theorem gfp_safety_sound {S : Type} (sys : System S) (P : S → Prop) (tr : Trace S)
    (h0 : gfp (SafeOp sys P) (tr 0)) (steps : ∀ n, sys.step (tr n) (tr (n + 1))) :
    Always P tr := by
  have stay : ∀ n, gfp (SafeOp sys P) (tr n) := by
    intro n
    induction n with
    | zero => exact h0
    | succ k ih =>
      have unf := gfp_unfold (safeOp_mono sys P) (tr k) ih
      exact unf.2 (tr (k + 1)) (steps k)
  intro n
  exact (gfp_unfold (safeOp_mono sys P) (tr n) (stay n)).1

-- Standard k=1 inductive invariant reduces directly to gfp safety!
theorem inductive_invariant_sound {S : Type} (sys : System S) (Inv P : S → Prop)
    (initiation : ∀ s, sys.init s → Inv s)
    (consecution : ∀ s t, Inv s → sys.step s t → Inv t)
    (safety : ∀ s, Inv s → P s) :
    ∀ tr, Run sys tr → Always P tr := by
  intro tr ⟨hinit, hsteps⟩
  have h0 : gfp (SafeOp sys P) (tr 0) :=
    gfp_greatest Inv (fun x hx => ⟨safety x hx, fun t st => consecution x t hx st⟩)
      (tr 0) (initiation (tr 0) hinit)
  exact gfp_safety_sound sys P tr h0 hsteps

-- Unbounded k-induction soundness over arbitrary infinite state spaces (k >= 1).
-- Base: for any run, P holds at all indices i < k.
-- Step: for any trace segment where P holds at indices m .. m + k - 1 along steps,
--       P holds at index m + k.
theorem k_induction_sound {S : Type} (sys : System S) (P : S → Prop) (k : Nat)
    (base : ∀ tr, Run sys tr → ∀ i, i < k → P (tr i))
    (stepK : ∀ tr : Trace S, (∀ n, sys.step (tr n) (tr (n + 1))) →
      ∀ m, (∀ j, j < k → P (tr (m + j))) → P (tr (m + k))) :
    ∀ tr, Run sys tr → Always P tr := by
  intro tr hrun
  -- Strong induction: show ∀ n, ∀ i ≤ n, P (tr i).
  have strong : ∀ n, ∀ i, i ≤ n → P (tr i) := by
    intro n
    induction n with
    | zero =>
      intro i hi
      cases Nat.eq_zero_of_le_zero hi
      cases k with
      | zero =>
        have h0 := stepK tr hrun.2 0 (fun _ hj => False.elim (Nat.not_lt_zero _ hj))
        simpa using h0
      | succ k' =>
        exact base tr hrun 0 (Nat.zero_lt_succ k')
    | succ n ih =>
      intro i hi
      cases Nat.lt_or_eq_of_le hi with
      | inl hlt => exact ih i (Nat.le_of_lt_succ hlt)
      | inr heq =>
        subst heq
        cases Nat.lt_or_ge (n + 1) k with
        | inl hlt => exact base tr hrun (n + 1) hlt
        | inr hge =>
          have hsub : (n + 1 - k) + k = n + 1 := Nat.sub_add_cancel hge
          have prev : ∀ j, j < k → P (tr ((n + 1 - k) + j)) := by
            intro j hj
            have hle : (n + 1 - k) + j ≤ n := by
              have hlt' : (n + 1 - k) + j < (n + 1 - k) + k := Nat.add_lt_add_left hj _
              rw [hsub] at hlt'
              exact Nat.le_of_lt_succ hlt'
            exact ih ((n + 1 - k) + j) hle
          have hres := stepK tr hrun.2 (n + 1 - k) prev
          rwa [hsub] at hres
  intro n
  exact strong n n (Nat.le_refl n)

-- Generalized Buchi acceptance & finite lasso witnesses.
def GeneralizedBuchi {S : Type} (accepting : List (S → Prop)) (tr : Trace S) : Prop :=
  ∀ F, F ∈ accepting → InfOften F tr

-- A concrete finite lasso: prefix `pre` followed by repeating non-empty loop `loop` (length L + 1).
structure Lasso (S : Type) : Type where
  pre : List S
  loopHead : S
  loopTail : List S

namespace Lasso

def loopList {S : Type} (l : Lasso S) : List S :=
  l.loopHead :: l.loopTail

def loopLen {S : Type} (l : Lasso S) : Nat :=
  l.loopTail.length + 1

def loopAt {S : Type} (l : Lasso S) (i : Nat) : S :=
  let idx := i % l.loopLen
  (l.loopList)[idx]?.getD l.loopHead

def trace {S : Type} (l : Lasso S) (n : Nat) : S :=
  if h : n < l.pre.length then
    l.pre[n]
  else
    l.loopAt (n - l.pre.length)

theorem loopAt_mem {S : Type} (l : Lasso S) (i : Nat) (h : i < l.loopLen) :
    l.loopAt i = (l.loopList)[i]?.getD l.loopHead := by
  unfold loopAt
  rw [Nat.mod_eq_of_lt h]

-- If every accepting set F in `accepting` is satisfied at some offset idx < loopLen,
-- then the lasso trace satisfies Generalized Buchi acceptance (InfOften F for every F)!
theorem lasso_accepts_buchi {S : Type} (l : Lasso S) (accepting : List (S → Prop))
    (hits : ∀ F, F ∈ accepting → ∃ idx, idx < l.loopLen ∧ F (l.loopAt idx)) :
    GeneralizedBuchi accepting l.trace := by
  intro F hF n
  obtain ⟨idx, hlt, hsat⟩ := hits F hF
  -- Pick m = l.pre.length + (n + 1) * l.loopLen + idx, which is >= n and >= pre.length.
  let m := l.pre.length + ((n + 1) * l.loopLen + idx)
  have hge_n : n ≤ m := by
    have h1 : n ≤ (n + 1) * l.loopLen := by
      have hpos : 1 ≤ l.loopLen := Nat.succ_le_succ (Nat.zero_le _)
      have hmul : (n + 1) * 1 ≤ (n + 1) * l.loopLen := Nat.mul_le_mul_left (n + 1) hpos
      rw [Nat.mul_one] at hmul
      exact Nat.le_trans (Nat.le_succ n) hmul
    exact Nat.le_trans h1 (Nat.le_trans (Nat.le_add_right _ _) (Nat.le_add_left _ _))
  have hnotlt : ¬(m < l.pre.length) := by
    intro h
    exact Nat.not_lt.mpr (Nat.le_add_right l.pre.length _) h
  refine ⟨m, hge_n, ?_⟩
  unfold trace
  rw [dif_neg hnotlt]
  have hsub : m - l.pre.length = (n + 1) * l.loopLen + idx := Nat.add_sub_cancel_left _ _
  rw [hsub]
  unfold loopAt at hsat ⊢
  have hmod : ((n + 1) * l.loopLen + idx) % l.loopLen = idx % l.loopLen := by
    rw [Nat.add_comm, Nat.add_mul_mod_self_right]
  rw [hmod]
  exact hsat

end Lasso

namespace Controls

-- Negative Control: Vacuous initial state makes Always False hold trivially unless NonVacuous is checked!
def emptySys : System Bool where
  init := fun _ => False
  step := fun _ _ => False

theorem vacuous_init_rejected :
    (∀ tr, Run emptySys tr → Always (fun _ => False) tr) ∧ ¬NonVacuous emptySys :=
  ⟨fun _ ⟨h0, _⟩ => False.elim h0, fun ⟨_, h⟩ => h⟩

end Controls

#print axioms lfp_fixed
#print axioms gfp_fixed
#print axioms lfp_le_gfp
#print axioms gfp_safety_sound
#print axioms inductive_invariant_sound
#print axioms k_induction_sound
#print axioms Lasso.lasso_accepts_buchi
#print axioms Controls.vacuous_init_rejected

end Lion.KernelV2.Temporal
