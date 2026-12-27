import CalmZSet

/- W1 (IncrementalWfs).
   Formalizes Lion's Live Incremental & Differential Execution algebra:
   1. DBSP Discrete-Time Z-Set Stream Calculus (`zDelay`, `zIntegrate`, `zDifferentiate`):
      exact fundamental theorems `D(I(s)) = s`, `I(D(s)) = s`, stream chain rule
      `I(Q^Δ(D(s))) = Q(s)` and composition `(Q2 ∘ Q1)^Δ = Q2^Δ ∘ Q1^Δ`, linear
      self-incrementalization (`zFilter`), exact bilinear join delta stream
      `zJoinDeltaStream`, and stream-lifted `O(|delta|)` `zDistinctDelta`.
   2. Constructive Finite Termination (`posIter_fixed_at_len`) and Positive Datalog
      Least-Fixpoint Sandwich Theorem: incremental insertion equivalence
      (`incInsert_eq_full_lfp`, `incInsert_eq_full_lfp_canonical`) for positive/CALM-monotone
      rules without any unproved termination hypothesis.
   3. DRed (Delete & Rederive) & Proof-Guided Over-Deletion Soundness + Completeness:
      - Constructive executable minimal over-deletion closure (`overDelMin_closed`,
        `overDelMin_least`) proving `dred_eq_full_lfp` and `dred_eq_full_lfp_canonical`
        for arbitrary retractions + insertions.
      - Inductive `PosProof` soundness (`proofValid_sound_iter`), completeness
        (`posIter_complete_proof`), preservation (`proofValid_preserved`), and
        `proofGuided_dred_eq_full_lfp` (justifying positive derivation-tree preservation
        for `why` and positive WFS lower-bound proofs).
   4. Demanded Relation-Cone Disjoint Invariance — BOTH positive (`cone_disjoint_invariance`)
      AND full stratified/alternating WFS (`wfs_cone_disjoint_invariance` covering both
      `posBody` and `negBody` edges, justifying selective cone invalidation over rules
      with negation).
   5. Six Constructive Negative Controls proving necessity of:
      (1) bilinear join cross-term, (2) DRed over-deletion, (3) DRed re-derivation,
      (4) `ConeClosed` + cone-overlap invalidation, (5) well-founded proofs against
      cyclic self-support (`1 ↔ 2`), and (6) positive-only incrementalization/cones
      failing under negation (`1 ← ¬0`).
   Purely constructive: 0 sorry, 0 custom axioms, 0 Classical.choice, 0 warnings. -/
namespace Lion.KernelV2.IncrementalWfs

open Lion.KernelV2.CalmZSet

/-! ## 1. DBSP Discrete-Time Stream Calculus over Z-Sets -/

abbrev ZStream (K : Type) := Nat → ZSet K

def zStreamAdd {K : Type} (a b : ZStream K) : ZStream K :=
  fun t => zAdd (a t) (b t)

def zDelay {K : Type} (s : ZStream K) : ZStream K
  | 0 => zZero
  | n + 1 => s n

def zIntegrate {K : Type} (s : ZStream K) : ZStream K
  | 0 => s 0
  | n + 1 => zAdd (zIntegrate s n) (s (n + 1))

def zDifferentiate {K : Type} (s : ZStream K) : ZStream K :=
  fun t => zSub (s t) (zDelay s t)

theorem zSub_zero_right {K : Type} (a : ZSet K) : zSub a zZero = a := by
  funext k
  unfold zSub zZero
  omega

/-- DBSP Fundamental Theorem (Part 1): differentiation is a left inverse of integration (`D(I(s)) = s`). -/
theorem zDiff_integrate_cancel {K : Type} (s : ZStream K) :
    zDifferentiate (zIntegrate s) = s := by
  funext t
  cases t with
  | zero =>
    simp only [zDifferentiate, zDelay, zIntegrate]
    exact zSub_zero_right (s 0)
  | succ n =>
    simp only [zDifferentiate, zDelay, zIntegrate]
    exact zAdd_sub_cancel (zIntegrate s n) (s (n + 1))

/-- DBSP Fundamental Theorem (Part 2): integration is a left inverse of differentiation (`I(D(s)) = s`). -/
theorem zIntegrate_diff_cancel {K : Type} (s : ZStream K) :
    zIntegrate (zDifferentiate s) = s := by
  funext t
  induction t with
  | zero =>
    simp only [zIntegrate, zDifferentiate, zDelay]
    exact zSub_zero_right (s 0)
  | succ n ih =>
    change zAdd (zIntegrate (zDifferentiate s) n) (zDifferentiate s (n + 1)) = s (n + 1)
    rw [ih]
    simp only [zDifferentiate, zDelay]
    exact zSub_add_cancel (s n) (s (n + 1))

theorem zDelay_linear {K : Type} (a b : ZStream K) :
    zDelay (zStreamAdd a b) = zStreamAdd (zDelay a) (zDelay b) := by
  funext t
  cases t with
  | zero =>
    simp only [zDelay, zStreamAdd]
    exact (zAdd_zero_left zZero).symm
  | succ n => rfl

theorem zIntegrate_linear {K : Type} (a b : ZStream K) :
    zIntegrate (zStreamAdd a b) = zStreamAdd (zIntegrate a) (zIntegrate b) := by
  funext t
  induction t with
  | zero => rfl
  | succ n ih =>
    change zAdd (zIntegrate (zStreamAdd a b) n) (zStreamAdd a b (n + 1)) =
      zAdd (zIntegrate a (n + 1)) (zIntegrate b (n + 1))
    rw [ih]
    funext k
    simp only [zIntegrate, zStreamAdd, zAdd]
    omega

theorem zDiff_linear {K : Type} (a b : ZStream K) :
    zDifferentiate (zStreamAdd a b) = zStreamAdd (zDifferentiate a) (zDifferentiate b) := by
  funext t
  change zSub (zStreamAdd a b t) (zDelay (zStreamAdd a b) t) =
    zAdd (zDifferentiate a t) (zDifferentiate b t)
  rw [zDelay_linear]
  funext k
  simp only [zDifferentiate, zSub, zAdd, zStreamAdd]
  omega

def zLift {A B : Type} (f : ZSet A → ZSet B) (s : ZStream A) : ZStream B :=
  fun t => f (s t)

/-- DBSP incrementalized operator `Q^Δ = D ∘ Q ∘ I`. -/
def zInc {A B : Type} (Q : ZStream A → ZStream B) (ds : ZStream A) : ZStream B :=
  zDifferentiate (Q (zIntegrate ds))

/-- DBSP Chain / Incrementalization Theorem: `I(Q^Δ(D(s))) = Q(s)`. -/
theorem zInc_sound {A B : Type} (Q : ZStream A → ZStream B) (s : ZStream A) :
    zIntegrate (zInc Q (zDifferentiate s)) = Q s := by
  unfold zInc
  rw [zIntegrate_diff_cancel, zIntegrate_diff_cancel]

/-- DBSP Composition Chain Rule: `(Q2 ∘ Q1)^Δ = Q2^Δ ∘ Q1^Δ`. -/
theorem zInc_comp {A B C : Type}
    (Q1 : ZStream A → ZStream B) (Q2 : ZStream B → ZStream C) (ds : ZStream A) :
    zInc (fun s => Q2 (Q1 s)) ds = zInc Q2 (zInc Q1 ds) := by
  unfold zInc
  rw [zIntegrate_diff_cancel]

/-- Any subtraction-preserving Z-set operator is its own DBSP incremental operator (`L^Δ = L`). -/
theorem zLinear_inc_eq_self {A B : Type} (f : ZSet A → ZSet B)
    (hSub : ∀ x y, f (zSub x y) = zSub (f x) (f y))
    (ds : ZStream A) :
    zInc (zLift f) ds = zLift f ds := by
  funext t
  cases t with
  | zero =>
    simp only [zInc, zDifferentiate, zDelay, zLift, zIntegrate]
    exact zSub_zero_right (f (ds 0))
  | succ n =>
    simp only [zInc, zDifferentiate, zDelay, zLift, zIntegrate]
    rw [← hSub (zAdd (zIntegrate ds n) (ds (n + 1))) (zIntegrate ds n),
        zAdd_sub_cancel]

theorem zFilter_sub {K : Type} (p : K → Bool) (a b : ZSet K) :
    zFilter p (zSub a b) = zSub (zFilter p a) (zFilter p b) := by
  funext k
  unfold zFilter zSub
  cases h : p k <;> simp [h]

/-- Corollary: `zFilter p` is strictly self-incremental (`(zFilter p)^Δ = zFilter p`). -/
theorem zFilter_inc_eq_self {K : Type} (p : K → Bool) (ds : ZStream K) :
    zInc (zLift (zFilter p)) ds = zLift (zFilter p) ds :=
  zLinear_inc_eq_self (zFilter p) (zFilter_sub p) ds

/-! ## 2. Exact DBSP Bilinear Incremental Join & Stream-Lifted O(|delta|) Distinct-Positive Delta -/

def zJoinStream {A B : Type} (sa : ZStream A) (sb : ZStream B) : ZStream (A × B) :=
  fun t => zJoin (sa t) (sb t)

/-- DBSP incremental bilinear join stream:
    `Δ(a ⋈ b)[t] = Δa[t] ⋈ I(b)[t] + z⁻¹(I(a))[t] ⋈ Δb[t]`. -/
def zJoinDeltaStream {A B : Type} (da : ZStream A) (db : ZStream B) : ZStream (A × B) :=
  fun t =>
    zAdd (zJoin (da t) (zIntegrate db t))
         (zJoin (zDelay (zIntegrate da) t) (db t))

theorem zJoin_zero_left {A B : Type} (b : ZSet B) :
    zJoin (zZero : ZSet A) b = zZero := by
  funext xy
  unfold zJoin zZero
  exact Int.zero_mul (b xy.2)

/-- Exact DBSP Bilinear Join Stream Theorem:
    integrating `zJoinDeltaStream da db` yields `I(da) ⋈ I(db)` at every tick `t`. -/
theorem zJoinDeltaStream_exact {A B : Type} (da : ZStream A) (db : ZStream B) :
    zIntegrate (zJoinDeltaStream da db) = zJoinStream (zIntegrate da) (zIntegrate db) := by
  funext t
  induction t with
  | zero =>
    simp only [zIntegrate, zJoinDeltaStream, zJoinStream, zDelay]
    rw [zJoin_zero_left, zAdd_zero_right]
  | succ n ih =>
    change zAdd (zIntegrate (zJoinDeltaStream da db) n) (zJoinDeltaStream da db (n + 1)) =
      zJoin (zIntegrate da (n + 1)) (zIntegrate db (n + 1))
    rw [ih]
    simp only [zJoinStream, zJoinDeltaStream, zDelay, zIntegrate]
    rw [zJoin_bilinear (zIntegrate da n) (da (n + 1)) (zIntegrate db n) (db (n + 1))]
    funext xy
    rcases xy with ⟨x, y⟩
    simp only [zAdd, zJoin]
    rw [Int.mul_add]
    omega

/-- Distinct positive support projection (`distinct` over positive Z-set weights). -/
def zDistinctPos {K : Type} (z : ZSet K) : ZSet K :=
  fun k => if 0 < z k then 1 else 0

/-- Exact DBSP `distinct^Δ(prev, delta)` operator: touches ONLY keys where `delta k ≠ 0`. -/
def zDistinctDelta {K : Type} (prev delta : ZSet K) : ZSet K :=
  fun k =>
    if prev k ≤ 0 ∧ 0 < prev k + delta k then 1
    else if 0 < prev k ∧ prev k + delta k ≤ 0 then -1
    else 0

theorem zDistinctDelta_exact {K : Type} (prev delta : ZSet K) :
    zAdd (zDistinctPos prev) (zDistinctDelta prev delta) =
    zDistinctPos (zAdd prev delta) := by
  funext k
  unfold zAdd zDistinctPos zDistinctDelta
  by_cases h1 : 0 < prev k <;> by_cases h2 : 0 < prev k + delta k <;> simp [h1, h2] <;> omega

theorem zDistinctDelta_zero_outside_support {K : Type} (prev delta : ZSet K) (k : K)
    (hz : delta k = 0) : zDistinctDelta prev delta k = 0 := by
  unfold zDistinctDelta
  rw [hz, Int.add_zero]
  by_cases h : prev k ≤ 0 <;> simp [h] <;> omega

/-- Stream-lifted DBSP `distinct^Δ` theorem:
    `zInc (zLift zDistinctPos) ds t = zDistinctDelta (zDelay (zIntegrate ds) t) (ds t)`. -/
theorem zDistinct_inc_stream {K : Type} (ds : ZStream K) :
    zInc (zLift zDistinctPos) ds =
    fun t => zDistinctDelta (zDelay (zIntegrate ds) t) (ds t) := by
  funext t
  cases t with
  | zero =>
    simp only [zInc, zDifferentiate, zDelay, zLift, zIntegrate]
    funext k
    unfold zSub zZero zDistinctPos zDistinctDelta
    by_cases h : 0 < ds 0 k <;> simp [h] <;> omega
  | succ n =>
    simp only [zInc, zDifferentiate, zDelay, zLift, zIntegrate]
    have hEq := zDistinctDelta_exact (zIntegrate ds n) (ds (n + 1))
    rw [← hEq, zAdd_sub_cancel]

/-! ## 3. Positive Datalog: Constructive Termination, Incremental Insert & DRed -/

structure PosRule where
  head : Nat
  body : List Nat

def setUnion (a b : Nat → Bool) : Nat → Bool :=
  fun x => a x || b x

def setDiff (a b : Nat → Bool) : Nat → Bool :=
  fun x => a x && !(b x)

def setSub (a b : Nat → Bool) : Prop :=
  ∀ x, a x = true → b x = true

theorem setSub_refl (a : Nat → Bool) : setSub a a :=
  fun _ h => h

theorem setSub_trans {a b c : Nat → Bool} (hab : setSub a b) (hbc : setSub b c) :
    setSub a c :=
  fun x hx => hbc x (hab x hx)

theorem setSub_antisymm {a b : Nat → Bool} (hab : setSub a b) (hba : setSub b a) :
    a = b := by
  funext x
  cases hax : a x <;> cases hbx : b x
  · rfl
  · exact (Bool.false_ne_true (hax ▸ hba x hbx)).elim
  · exact (Bool.false_ne_true (hbx ▸ hab x hax)).elim
  · rfl

theorem setSub_union_right (a b : Nat → Bool) : setSub b (setUnion a b) := by
  intro x hx; unfold setUnion; simp [hx]

theorem setSub_union_lub {a b c : Nat → Bool} (ha : setSub a c) (hb : setSub b c) :
    setSub (setUnion a b) c := by
  intro x hx
  unfold setUnion at hx
  cases Bool.or_eq_true_iff.mp hx with
  | inl h1 => exact ha x h1
  | inr h2 => exact hb x h2

def posStep (rules : List PosRule) (S : Nat → Bool) : Nat → Bool :=
  fun x => S x || rules.any (fun r => decide (r.head = x) && r.body.all S)

def posIter (rules : List PosRule) (S : Nat → Bool) : Nat → (Nat → Bool)
  | 0 => S
  | n + 1 => posStep rules (posIter rules S n)

def IsFixed (rules : List PosRule) (S : Nat → Bool) : Prop :=
  posStep rules S = S

theorem posStep_inflationary (rules : List PosRule) (S : Nat → Bool) :
    setSub S (posStep rules S) := by
  intro x hx
  unfold posStep
  simp [hx]

theorem posStep_mono (rules : List PosRule) {a b : Nat → Bool} (h : setSub a b) :
    setSub (posStep rules a) (posStep rules b) := by
  intro x hx
  unfold posStep at hx ⊢
  cases Bool.or_eq_true_iff.mp hx with
  | inl hS => simp [h x hS]
  | inr hAny =>
    apply Bool.or_eq_true_iff.mpr
    right
    rw [List.any_eq_true] at hAny ⊢
    rcases hAny with ⟨r, hr, hmatch⟩
    refine ⟨r, hr, ?_⟩
    simp only [Bool.and_eq_true, List.all_eq_true] at hmatch ⊢
    exact ⟨hmatch.1, fun p hp => h p (hmatch.2 p hp)⟩

theorem posIter_mono (rules : List PosRule) {a b : Nat → Bool} (h : setSub a b) :
    ∀ n, setSub (posIter rules a n) (posIter rules b n)
  | 0 => h
  | n + 1 => posStep_mono rules (posIter_mono rules h n)

theorem posIter_base_sub (rules : List PosRule) (S : Nat → Bool) :
    ∀ n, setSub S (posIter rules S n)
  | 0 => setSub_refl S
  | n + 1 => setSub_trans (posIter_base_sub rules S n) (posStep_inflationary rules _)

theorem posIter_step_mono (rules : List PosRule) (S : Nat → Bool) :
    ∀ m n, m ≤ n → setSub (posIter rules S m) (posIter rules S n) := by
  intro m n hle
  induction hle with
  | refl => exact setSub_refl _
  | step _ ih => exact setSub_trans ih (posStep_inflationary rules _)

theorem posIter_of_fixed (rules : List PosRule) {S : Nat → Bool} (hF : IsFixed rules S) :
    ∀ n, posIter rules S n = S
  | 0 => rfl
  | n + 1 => by
    unfold posIter
    rw [posIter_of_fixed rules hF n]
    exact hF

theorem posIter_add (rules : List PosRule) (S : Nat → Bool) (m n : Nat) :
    posIter rules (posIter rules S m) n = posIter rules S (m + n) := by
  induction n with
  | zero => rfl
  | succ k ih =>
    unfold posIter
    rw [ih]
    rfl

theorem posIter_fixed_ge (rules : List PosRule) {S : Nat → Bool} {b : Nat}
    (hF : IsFixed rules (posIter rules S b)) :
    ∀ n, b ≤ n → posIter rules S n = posIter rules S b := by
  intro n hle
  obtain ⟨d, rfl⟩ := Nat.exists_eq_add_of_le hle
  rw [← posIter_add, posIter_of_fixed rules hF d]

/-! ### 3a. Constructive Finite Termination of Positive Fixpoint Iteration (0 Choice) -/

/-- Number of rules whose head is NOT yet in `S`. Strictly decreases on every non-fixed step. -/
def unfiredHeads (rules : List PosRule) (S : Nat → Bool) : Nat :=
  (rules.filter (fun r => !(S r.head))).length

private theorem filter_len_le {α : Type} (p q : α → Bool) (l : List α)
    (h : ∀ x, x ∈ l → p x = true → q x = true) :
    (l.filter p).length ≤ (l.filter q).length := by
  induction l with
  | nil => exact Nat.le_refl 0
  | cons a as ih =>
    have htl := ih (fun x hx => h x (.tail _ hx))
    cases hp : p a <;> cases hq : q a
    · simp [hp, hq, htl]
    · simp [hp, hq]; omega
    · have hc := h a (.head _) hp
      rw [hq] at hc; cases hc
    · simp [hp, hq]; omega

private theorem filter_len_lt {α : Type} (p q : α → Bool) (l : List α)
    (h : ∀ x, x ∈ l → p x = true → q x = true)
    (w : α) (hw : w ∈ l) (hwp : p w = false) (hwq : q w = true) :
    (l.filter p).length < (l.filter q).length := by
  induction l with
  | nil => cases hw
  | cons a as ih =>
    cases hw with
    | head =>
      have htl := filter_len_le p q as (fun x hx => h x (.tail _ hx))
      simp [hwp, hwq]
      omega
    | tail _ hmem =>
      have htl := ih (fun x hx => h x (.tail _ hx)) hmem
      cases hp : p a <;> cases hq : q a
      · simp [hp, hq, htl]
      · simp [hp, hq]; omega
      · have hc := h a (.head _) hp
        rw [hq] at hc; cases hc
      · simp [hp, hq]; omega

/-- Boolean check whether any rule in `rules` fires a brand-new head not yet in `S`. -/
def hasNewFiring (rules : List PosRule) (S : Nat → Bool) : Bool :=
  rules.any (fun r => !(S r.head) && r.body.all S)

theorem isFixed_of_no_new_firing (rules : List PosRule) (S : Nat → Bool)
    (hNone : hasNewFiring rules S = false) : IsFixed rules S := by
  funext x
  unfold posStep
  cases hSx : S x with
  | true => simp
  | false =>
    simp only [Bool.false_or]
    cases hAny : rules.any (fun r => decide (r.head = x) && r.body.all S) with
    | false => rfl
    | true =>
      exfalso
      rcases List.any_eq_true.mp hAny with ⟨r, hr, hmatch⟩
      simp only [Bool.and_eq_true, decide_eq_true_eq] at hmatch
      have hFire : hasNewFiring rules S = true := by
        unfold hasNewFiring
        rw [List.any_eq_true]
        refine ⟨r, hr, ?_⟩
        rw [hmatch.1, hSx]
        simp [hmatch.2]
      rw [hNone] at hFire
      cases hFire

theorem unfiredHeads_strict_decrease (rules : List PosRule) (S : Nat → Bool)
    (hNew : hasNewFiring rules S = true) :
    unfiredHeads rules (posStep rules S) < unfiredHeads rules S := by
  rcases List.any_eq_true.mp hNew with ⟨r, hr, hmatch⟩
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hmatch
  have hStepHead : posStep rules S r.head = true := by
    unfold posStep
    apply Bool.or_eq_true_iff.mpr
    right
    rw [List.any_eq_true]
    exact ⟨r, hr, by simp [hmatch.2]⟩
  unfold unfiredHeads
  refine filter_len_lt
    (fun r' => !(posStep rules S r'.head))
    (fun r' => !(S r'.head))
    rules ?_ r hr (by simp [hStepHead]) (by simp [hmatch.1])
  intro r' _ hNotNext
  simp only [Bool.not_eq_true'] at hNotNext ⊢
  cases hSr : S r'.head with
  | false => rfl
  | true =>
    have hNext := posStep_inflationary rules S r'.head hSr
    rw [hNext] at hNotNext
    cases hNotNext

theorem posIter_fixed_of_unfired_le (rules : List PosRule) :
    ∀ n S, unfiredHeads rules S ≤ n → IsFixed rules (posIter rules S n) := by
  intro n
  induction n with
  | zero =>
    intro S hle
    apply isFixed_of_no_new_firing
    cases h : hasNewFiring rules S with
    | false => exact h
    | true =>
      have hlt := unfiredHeads_strict_decrease rules S h
      omega
  | succ k ih =>
    intro S hle
    cases h : hasNewFiring rules S with
    | false =>
      have hF := isFixed_of_no_new_firing rules S h
      unfold IsFixed
      rw [posIter_of_fixed rules hF (k + 1)]
      exact hF
    | true =>
      have hlt := unfiredHeads_strict_decrease rules S h
      have hle' : unfiredHeads rules (posStep rules S) ≤ k := by omega
      have hStep := ih (posStep rules S) hle'
      have hShift : posIter rules S (k + 1) = posIter rules (posStep rules S) k := by
        have h1 := posIter_add rules S 1 k
        simpa [posIter, Nat.add_comm] using h1.symm
      rw [hShift]
      exact hStep

/-- Constructive Finite Termination Theorem (0 Choice):
    every finite positive Datalog rule set reaches its exact fixpoint within `rules.length` steps. -/
theorem posIter_fixed_at_len (rules : List PosRule) (S : Nat → Bool) :
    IsFixed rules (posIter rules S rules.length) := by
  apply posIter_fixed_of_unfired_le
  unfold unfiredHeads
  exact List.length_filter_le _ _

/-- Canonical least fixpoint of positive rules `rules` starting from `base`. -/
def posLfp (rules : List PosRule) (base : Nat → Bool) : Nat → Bool :=
  posIter rules base rules.length

theorem posLfp_isFixed (rules : List PosRule) (base : Nat → Bool) :
    IsFixed rules (posLfp rules base) :=
  posIter_fixed_at_len rules base

/-! ### 3b. Sandwich Theorem & Incremental Insertion Equivalence -/

/-- Least-Fixpoint Sandwich Theorem:
    Any sound seed `S_seed` sandwiched between `base` and `lfp(base)` reaches the exact
    same fixpoint as from-scratch evaluation `posIter rules base bound`. -/
theorem lfp_unique_of_sandwich (rules : List PosRule)
    (base seed : Nat → Bool) (b1 b2 : Nat)
    (hBaseSub : setSub base seed)
    (hSeedSound : setSub seed (posIter rules base b1))
    (hFixBase : IsFixed rules (posIter rules base b1))
    (hFixSeed : IsFixed rules (posIter rules seed b2)) :
    posIter rules seed b2 = posIter rules base b1 := by
  apply setSub_antisymm
  · have h1 := posIter_mono rules hSeedSound b2
    rw [posIter_of_fixed rules hFixBase b2] at h1
    exact h1
  · let m := max b1 b2
    have hm1 : b1 ≤ m := Nat.le_max_left b1 b2
    have hm2 : b2 ≤ m := Nat.le_max_right b1 b2
    have h1 := posIter_mono rules hBaseSub m
    rw [posIter_fixed_ge rules hFixBase m hm1,
        posIter_fixed_ge rules hFixSeed m hm2] at h1
    exact h1

/-- Incremental Positive Insertion Equivalence:
    continuing from `lfp(B) ∪ B'` for any monotone extension `B ⊆ B'` yields exact `lfp(B')`. -/
theorem incInsert_eq_full_lfp (rules : List PosRule)
    (baseOld baseNew : Nat → Bool) (bOld bNew bInc : Nat)
    (hGrow : setSub baseOld baseNew)
    (hFixOld : IsFixed rules (posIter rules baseOld bOld))
    (hFixNew : IsFixed rules (posIter rules baseNew bNew))
    (hFixInc : IsFixed rules (posIter rules (setUnion (posIter rules baseOld bOld) baseNew) bInc)) :
    posIter rules (setUnion (posIter rules baseOld bOld) baseNew) bInc =
    posIter rules baseNew bNew := by
  have hOldInNew : setSub (posIter rules baseOld bOld) (posIter rules baseNew bNew) := by
    let m := max bOld bNew
    have h1 := posIter_mono rules hGrow m
    rw [posIter_fixed_ge rules hFixOld m (Nat.le_max_left _ _),
        posIter_fixed_ge rules hFixNew m (Nat.le_max_right _ _)] at h1
    exact h1
  have hSeedSub : setSub (setUnion (posIter rules baseOld bOld) baseNew)
                         (posIter rules baseNew bNew) :=
    setSub_union_lub hOldInNew (posIter_base_sub rules baseNew bNew)
  exact lfp_unique_of_sandwich rules baseNew _ bNew bInc
    (setSub_union_right _ _) hSeedSub hFixNew hFixInc

/-- Unconditional Canonical Incremental Insertion Theorem (zero `IsFixed` hypotheses). -/
theorem incInsert_eq_full_lfp_canonical (rules : List PosRule)
    (baseOld baseNew : Nat → Bool) (hGrow : setSub baseOld baseNew) :
    posLfp rules (setUnion (posLfp rules baseOld) baseNew) = posLfp rules baseNew :=
  incInsert_eq_full_lfp rules baseOld baseNew rules.length rules.length rules.length
    hGrow (posLfp_isFixed rules baseOld) (posLfp_isFixed rules baseNew)
    (posLfp_isFixed rules _)

/-! ### 3c. Constructive Executable DRed Over-Deletion & Exact Equivalence -/

/-- Forward dependency closure of deleted base facts `B \ B'` under `rules`. -/
structure OverDelClosed (rules : List PosRule) (baseOld baseNew overDel : Nat → Bool) : Prop where
  covers_retracted : ∀ x, baseOld x = true → baseNew x = false → overDel x = true
  rule_propagates : ∀ r, r ∈ rules → (∃ p, p ∈ r.body ∧ overDel p = true) → overDel r.head = true

/-- Executable single-step forward dependency propagation of deleted atoms. -/
def overDelStep (rules : List PosRule) (D : Nat → Bool) : Nat → Bool :=
  fun x => D x || rules.any (fun r => decide (r.head = x) && r.body.any D)

def overDelIter (rules : List PosRule) (D : Nat → Bool) : Nat → (Nat → Bool)
  | 0 => D
  | n + 1 => overDelStep rules (overDelIter rules D n)

/-- Reduces `overDelStep` to `posStep` over expanded 1-premise dependency rules so
    finite termination reuses the exact same constructive measure! -/
def depRulesOf (rules : List PosRule) : List PosRule :=
  rules.flatMap (fun r => r.body.map (fun p => { head := r.head, body := [p] }))

private theorem overDelStep_eq_posStep_depRules (rules : List PosRule) (D : Nat → Bool) :
    overDelStep rules D = posStep (depRulesOf rules) D := by
  funext x
  unfold overDelStep posStep depRulesOf
  cases hDx : D x with
  | true => simp
  | false =>
    simp only [Bool.false_or]
    apply Bool.eq_iff_iff.mpr
    simp only [List.any_eq_true, List.mem_flatMap, List.mem_map, Bool.and_eq_true,
      decide_eq_true_eq, List.all_cons, List.all_nil, Bool.and_true]
    constructor
    · rintro ⟨r, hr, hhd, p, hp, hDp⟩
      refine ⟨{ head := r.head, body := [p] }, ⟨r, hr, p, hp, rfl⟩, hhd, ?_⟩
      simpa using hDp
    · rintro ⟨r', ⟨r, hr, p, hp, rfl⟩, hhd, hDp⟩
      refine ⟨r, hr, hhd, p, hp, ?_⟩
      simpa using hDp

private theorem overDelIter_eq_posIter_depRules (rules : List PosRule) (D : Nat → Bool) :
    ∀ n, overDelIter rules D n = posIter (depRulesOf rules) D n
  | 0 => rfl
  | n + 1 => by
    unfold overDelIter posIter
    rw [overDelIter_eq_posIter_depRules rules D n, overDelStep_eq_posStep_depRules]

/-- Executable minimal forward over-deletion closure `overDelIter ... (depRulesOf rules).length`
    constructively satisfies `OverDelClosed`! -/
def overDelMin (rules : List PosRule) (baseOld baseNew : Nat → Bool) : Nat → Bool :=
  overDelIter rules (setDiff baseOld baseNew) (depRulesOf rules).length

theorem overDelMin_closed (rules : List PosRule) (baseOld baseNew : Nat → Bool) :
    OverDelClosed rules baseOld baseNew (overDelMin rules baseOld baseNew) := by
  have hEq : overDelMin rules baseOld baseNew =
      posIter (depRulesOf rules) (setDiff baseOld baseNew) (depRulesOf rules).length :=
    overDelIter_eq_posIter_depRules rules (setDiff baseOld baseNew) (depRulesOf rules).length
  have hFix : posStep (depRulesOf rules) (overDelMin rules baseOld baseNew) =
      overDelMin rules baseOld baseNew := by
    rw [hEq]
    exact posIter_fixed_at_len (depRulesOf rules) (setDiff baseOld baseNew)
  refine ⟨?_, ?_⟩
  · intro x hOld hNew
    rw [hEq]
    apply posIter_base_sub (depRulesOf rules) (setDiff baseOld baseNew) _ x
    unfold setDiff
    simp [hOld, hNew]
  · intro r hr ⟨p, hp, hDelP⟩
    rw [← hFix, ← overDelStep_eq_posStep_depRules]
    unfold overDelStep
    apply Bool.or_eq_true_iff.mpr
    right
    rw [List.any_eq_true]
    refine ⟨r, hr, ?_⟩
    simp only [Bool.and_eq_true, decide_eq_true_eq, List.any_eq_true]
    exact ⟨trivial, p, hp, hDelP⟩

/-- Minimality Theorem: `overDelMin` is the LEAST relation satisfying `OverDelClosed`
    (falsifying trivial full-wipe over-deletion stubs like `fun _ => true`). -/
theorem overDelMin_least (rules : List PosRule) (baseOld baseNew D : Nat → Bool)
    (hD : OverDelClosed rules baseOld baseNew D) :
    setSub (overDelMin rules baseOld baseNew) D := by
  have hIter : ∀ n, setSub (overDelIter rules (setDiff baseOld baseNew) n) D := by
    intro n
    induction n with
    | zero =>
      intro x hx
      unfold overDelIter setDiff at hx
      simp only [Bool.and_eq_true, Bool.not_eq_true'] at hx
      exact hD.covers_retracted x hx.1 hx.2
    | succ k ih =>
      intro x hx
      unfold overDelIter overDelStep at hx
      cases Bool.or_eq_true_iff.mp hx with
      | inl hPrev => exact ih x hPrev
      | inr hAny =>
        rcases List.any_eq_true.mp hAny with ⟨r, hr, hmatch⟩
        simp only [Bool.and_eq_true, decide_eq_true_eq, List.any_eq_true] at hmatch
        rcases hmatch with ⟨hhd, p, hp, hDelP⟩
        rw [← hhd]
        exact hD.rule_propagates r hr ⟨p, hp, ih p hDelP⟩
  exact hIter (depRulesOf rules).length

/-- Every atom derived in `posIter rules baseOld n` that is NOT in `overDel`
    remains derivable in `posIter rules baseNew n`. -/
theorem dred_surv_in_new_iter (rules : List PosRule)
    (baseOld baseNew overDel : Nat → Bool)
    (hOD : OverDelClosed rules baseOld baseNew overDel) :
    ∀ n x, posIter rules baseOld n x = true → overDel x = false →
      posIter rules baseNew n x = true := by
  intro n
  induction n with
  | zero =>
    intro x hx hnot
    unfold posIter at hx ⊢
    cases hnew : baseNew x with
    | true => rfl
    | false =>
      have hod := hOD.covers_retracted x hx hnew
      rw [hod] at hnot
      cases hnot
  | succ k ih =>
    intro x hx hnot
    unfold posIter posStep at hx ⊢
    cases Bool.or_eq_true_iff.mp hx with
    | inl hPrev =>
      simp [ih x hPrev hnot]
    | inr hAny =>
      apply Bool.or_eq_true_iff.mpr
      right
      rw [List.any_eq_true] at hAny ⊢
      rcases hAny with ⟨r, hr, hmatch⟩
      refine ⟨r, hr, ?_⟩
      simp only [Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq] at hmatch ⊢
      rcases hmatch with ⟨hhead, hbody⟩
      refine ⟨hhead, fun p hp => ?_⟩
      have hpNotDel : overDel p = false := by
        cases hop : overDel p with
        | false => rfl
        | true =>
          have hheadDel := hOD.rule_propagates r hr ⟨p, hp, hop⟩
          rw [hhead] at hheadDel
          rw [hheadDel] at hnot
          cases hnot
      exact ih p (hbody p hp) hpNotDel

/-- DRed Exact Equivalence Theorem (arbitrary retractions AND insertions):
    seeding re-derivation from `(lfp(B) \ overDel) ∪ B'` yields the exact from-scratch `lfp(B')`. -/
theorem dred_eq_full_lfp (rules : List PosRule)
    (baseOld baseNew overDel : Nat → Bool) (bOld bNew bDred : Nat)
    (hOD : OverDelClosed rules baseOld baseNew overDel)
    (hFixNew : IsFixed rules (posIter rules baseNew bNew))
    (hFixDred : IsFixed rules
      (posIter rules (setUnion (setDiff (posIter rules baseOld bOld) overDel) baseNew) bDred)) :
    posIter rules (setUnion (setDiff (posIter rules baseOld bOld) overDel) baseNew) bDred =
    posIter rules baseNew bNew := by
  have hSurv : setSub (setDiff (posIter rules baseOld bOld) overDel)
                      (posIter rules baseNew bNew) := by
    intro x hx
    unfold setDiff at hx
    simp only [Bool.and_eq_true, Bool.not_eq_true'] at hx
    have hAtOld := dred_surv_in_new_iter rules baseOld baseNew overDel hOD bOld x hx.1 hx.2
    let m := max bOld bNew
    have hUp := posIter_step_mono rules baseNew bOld m (Nat.le_max_left _ _) x hAtOld
    rw [posIter_fixed_ge rules hFixNew m (Nat.le_max_right _ _)] at hUp
    exact hUp
  have hSeedSub := setSub_union_lub hSurv (posIter_base_sub rules baseNew bNew)
  exact lfp_unique_of_sandwich rules baseNew _ bNew bDred
    (setSub_union_right _ _) hSeedSub hFixNew hFixDred

/-- Unconditional Canonical Executable DRed Theorem (zero `IsFixed` / `OverDelClosed` hypotheses). -/
theorem dred_eq_full_lfp_canonical (rules : List PosRule)
    (baseOld baseNew : Nat → Bool) :
    posLfp rules (setUnion (setDiff (posLfp rules baseOld) (overDelMin rules baseOld baseNew)) baseNew) =
    posLfp rules baseNew :=
  dred_eq_full_lfp rules baseOld baseNew (overDelMin rules baseOld baseNew)
    rules.length rules.length rules.length
    (overDelMin_closed rules baseOld baseNew)
    (posLfp_isFixed rules baseNew)
    (posLfp_isFixed rules _)

/-! ### 3d. Proof-Guided DRed: Soundness, Completeness & Derivation-Tree Validity Preservation -/

inductive PosProof where
  | base (atom : Nat)
  | rule (r : PosRule) (subs : List PosProof)

mutual
def proofHead : PosProof → Nat
  | .base a => a
  | .rule r _ => r.head

def proofValid (rules : List PosRule) (B : Nat → Bool) : PosProof → Prop
  | .base a => B a = true
  | .rule r subs =>
      r ∈ rules ∧ proofListMatches rules B r.body subs

def proofListMatches (rules : List PosRule) (B : Nat → Bool) : List Nat → List PosProof → Prop
  | [], [] => True
  | p :: ps, t :: ts =>
      proofHead t = p ∧ proofValid rules B t ∧ proofListMatches rules B ps ts
  | _, _ => False

def proofUsesBase (pred : Nat → Bool) : PosProof → Prop
  | .base a => pred a = true
  | .rule _ subs => proofListUsesBase pred subs

def proofListUsesBase (pred : Nat → Bool) : List PosProof → Prop
  | [] => False
  | t :: ts => proofUsesBase pred t ∨ proofListUsesBase pred ts
end

mutual
/-- Proof-Tree Preservation Theorem:
    any well-founded positive derivation tree valid under `baseOld` that uses no retracted
    base fact remains 100% valid under `baseNew` (justifying positive proof-guided DRed
    and positive derivation witnesses in `why`). -/
theorem proofValid_preserved (rules : List PosRule) (baseOld baseNew : Nat → Bool) :
    ∀ pt : PosProof,
      proofValid rules baseOld pt →
      ¬ proofUsesBase (fun a => baseOld a && !(baseNew a)) pt →
      proofValid rules baseNew pt
  | .base a, hVal, hNoDel => by
    unfold proofValid at hVal ⊢
    cases hNew : baseNew a with
    | true => rfl
    | false =>
      exfalso
      apply hNoDel
      unfold proofUsesBase
      simp [hVal, hNew]
  | .rule r subs, ⟨hr, hList⟩, hNoDel =>
      ⟨hr, proofListMatches_preserved rules baseOld baseNew r.body subs hList hNoDel⟩

theorem proofListMatches_preserved (rules : List PosRule) (baseOld baseNew : Nat → Bool) :
    ∀ (ps : List Nat) (subs : List PosProof),
      proofListMatches rules baseOld ps subs →
      ¬ proofListUsesBase (fun a => baseOld a && !(baseNew a)) subs →
      proofListMatches rules baseNew ps subs
  | [], [], _, _ => trivial
  | _ :: ps, t :: ts, ⟨hh, hv, htl⟩, hNoDel =>
      ⟨hh,
       proofValid_preserved rules baseOld baseNew t hv (fun h => hNoDel (Or.inl h)),
       proofListMatches_preserved rules baseOld baseNew ps ts htl (fun h => hNoDel (Or.inr h))⟩
  | [], _ :: _, h, _ => False.elim h
  | _ :: _, [], h, _ => False.elim h
end

mutual
/-- Every valid derivation tree implies derivability in any closed fixpoint `posIter rules B bound`. -/
theorem proofValid_sound_iter (rules : List PosRule) (B : Nat → Bool) (bound : Nat)
    (hFix : IsFixed rules (posIter rules B bound)) :
    ∀ pt : PosProof, proofValid rules B pt →
      posIter rules B bound (proofHead pt) = true
  | .base a, hVal => posIter_base_sub rules B bound a hVal
  | .rule r subs, ⟨hr, hList⟩ => by
    have hBodyAll : r.body.all (posIter rules B bound) = true :=
      List.all_eq_true.mpr (proofListMatches_sound_iter rules B bound hFix r.body subs hList)
    have hStep : posStep rules (posIter rules B bound) r.head = true := by
      unfold posStep
      apply Bool.or_eq_true_iff.mpr
      right
      rw [List.any_eq_true]
      refine ⟨r, hr, ?_⟩
      simp [hBodyAll]
    rw [hFix] at hStep
    exact hStep

theorem proofListMatches_sound_iter (rules : List PosRule) (B : Nat → Bool) (bound : Nat)
    (hFix : IsFixed rules (posIter rules B bound)) :
    ∀ (ps : List Nat) (subs : List PosProof),
      proofListMatches rules B ps subs →
      ∀ p, p ∈ ps → posIter rules B bound p = true
  | [], [], _, _, hp => nomatch hp
  | _ :: ps, t :: ts, ⟨hh, hv, htl⟩, q, hq => by
    cases hq with
    | head =>
      rw [← hh]
      exact proofValid_sound_iter rules B bound hFix t hv
    | tail _ hmem =>
      exact proofListMatches_sound_iter rules B bound hFix ps ts htl q hmem
  | [], _ :: _, h, _, _ => False.elim h
  | _ :: _, [], h, _, _ => False.elim h
end

/-- Constructive Completeness of `PosProof` (0 Choice):
    every atom derived by `posIter rules B n` has a genuine finite well-founded `PosProof` tree! -/
theorem posIter_complete_proof (rules : List PosRule) (B : Nat → Bool) :
    ∀ n x, posIter rules B n x = true →
      ∃ pt : PosProof, proofHead pt = x ∧ proofValid rules B pt := by
  intro n
  induction n with
  | zero =>
    intro x hx
    exact ⟨.base x, rfl, hx⟩
  | succ k ih =>
    intro x hx
    unfold posIter posStep at hx
    cases Bool.or_eq_true_iff.mp hx with
    | inl hPrev => exact ih x hPrev
    | inr hAny =>
      rcases List.any_eq_true.mp hAny with ⟨r, hr, hmatch⟩
      simp only [Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq] at hmatch
      rcases hmatch with ⟨hhd, hbody⟩
      have hBuild : ∀ (ps : List Nat), (∀ p, p ∈ ps → posIter rules B k p = true) →
          ∃ subs : List PosProof, proofListMatches rules B ps subs := by
        intro ps
        induction ps with
        | nil => intro _; exact ⟨[], trivial⟩
        | cons p ps' ihP =>
          intro hAll
          rcases ih p (hAll p (.head _)) with ⟨pt, hph, hpv⟩
          rcases ihP (fun q hq => hAll q (.tail _ hq)) with ⟨subs', hsm⟩
          exact ⟨pt :: subs', hph, hpv, hsm⟩
      rcases hBuild r.body hbody with ⟨subs, hSubs⟩
      exact ⟨.rule r subs, hhd, hr, hSubs⟩

/-- Proof-Guided DRed Equivalence Theorem:
    if every surviving atom `x` in `surv` carries a valid well-founded `baseOld` derivation
    tree avoiding retracted base facts, then seeding from `surv ∪ baseNew` equals exact `lfp(baseNew)`. -/
theorem proofGuided_dred_eq_full_lfp (rules : List PosRule)
    (baseOld baseNew surv : Nat → Bool) (bNew bDred : Nat)
    (hSurvProof : ∀ x, surv x = true →
      ∃ pt : PosProof, proofHead pt = x ∧
        proofValid rules baseOld pt ∧
        ¬ proofUsesBase (fun a => baseOld a && !(baseNew a)) pt)
    (hFixNew : IsFixed rules (posIter rules baseNew bNew))
    (hFixDred : IsFixed rules (posIter rules (setUnion surv baseNew) bDred)) :
    posIter rules (setUnion surv baseNew) bDred = posIter rules baseNew bNew := by
  have hSurvSub : setSub surv (posIter rules baseNew bNew) := by
    intro x hx
    rcases hSurvProof x hx with ⟨pt, hhd, hval, hno⟩
    rw [← hhd]
    exact proofValid_sound_iter rules baseNew bNew hFixNew pt
      (proofValid_preserved rules baseOld baseNew pt hval hno)
  have hSeedSub := setSub_union_lub hSurvSub (posIter_base_sub rules baseNew bNew)
  exact lfp_unique_of_sandwich rules baseNew _ bNew bDred
    (setSub_union_right _ _) hSeedSub hFixNew hFixDred

/-! ## 4. Demanded Relation-Cone Disjoint Invariance (Positive & Full Alternating WFS) -/

/-- A relation set `cone` is dependency-closed under positive `rules`. -/
def ConeClosed (rules : List PosRule) (atomRel : Nat → Nat) (cone : Nat → Bool) : Prop :=
  ∀ r, r ∈ rules → cone (atomRel r.head) = true → ∀ p, p ∈ r.body → cone (atomRel p) = true

private theorem list_all_congr {α : Type} (l : List α) (f g : α → Bool)
    (h : ∀ x, x ∈ l → f x = g x) : l.all f = l.all g := by
  induction l with
  | nil => rfl
  | cons a as ih =>
    simp only [List.all_cons]
    rw [h a (.head _), ih (fun x hx => h x (.tail _ hx))]

private theorem list_any_congr {α : Type} (l : List α) (f g : α → Bool)
    (h : ∀ x, x ∈ l → f x = g x) : l.any f = l.any g := by
  induction l with
  | nil => rfl
  | cons a as ih =>
    simp only [List.any_cons]
    rw [h a (.head _), ih (fun x hx => h x (.tail _ hx))]

/-- Positive Demanded Relation-Cone Disjoint Invariance Theorem. -/
theorem cone_disjoint_invariance (rules : List PosRule)
    (atomRel : Nat → Nat) (cone base1 base2 : Nat → Bool)
    (hClosed : ConeClosed rules atomRel cone)
    (hAgree : ∀ a, cone (atomRel a) = true → base1 a = base2 a) :
    ∀ n a, cone (atomRel a) = true →
      posIter rules base1 n a = posIter rules base2 n a := by
  intro n
  induction n with
  | zero => exact hAgree
  | succ k ih =>
    intro a ha
    unfold posIter posStep
    rw [ih a ha]
    congr 1
    apply list_any_congr
    intro r hr
    by_cases hhd : r.head = a
    · subst hhd
      simp only [decide_true, Bool.true_and]
      exact list_all_congr r.body _ _ (fun p hp => ih p (hClosed r hr ha p hp))
    · simp [hhd]

/-! ### 4b. Full Stratified / Alternating WFS Cone Disjoint Invariance (with Negation) -/

structure WfsRule where
  head : Nat
  posBody : List Nat
  negBody : List Nat

/-- Full dependency-closed cone over BOTH positive AND negative rule premises. -/
def WfsConeClosed (rules : List WfsRule) (atomRel : Nat → Nat) (cone : Nat → Bool) : Prop :=
  ∀ r, r ∈ rules → cone (atomRel r.head) = true →
    (∀ p, p ∈ r.posBody → cone (atomRel p) = true) ∧
    (∀ n, n ∈ r.negBody → cone (atomRel n) = true)

/-- Positive fixpoint step relative to a fixed negative oracle `negCtx`. -/
def wfsPosStep (rules : List WfsRule) (negCtx S : Nat → Bool) : Nat → Bool :=
  fun x => S x ||
    rules.any (fun r =>
      decide (r.head = x) &&
      r.posBody.all S &&
      r.negBody.all (fun n => !(negCtx n)))

def wfsPosIter (rules : List WfsRule) (negCtx S : Nat → Bool) : Nat → (Nat → Bool)
  | 0 => S
  | n + 1 => wfsPosStep rules negCtx (wfsPosIter rules negCtx S n)

/-- Alternating WFS `(lo, hi)` sequence over `rules` and `base` with `innerSteps` per pass. -/
def wfsAltLo (rules : List WfsRule) (base : Nat → Bool) (innerSteps : Nat) : Nat → (Nat → Bool)
  | 0 => fun _ => false
  | k + 1 =>
    let hiPrev := wfsPosIter rules (wfsAltLo rules base innerSteps k) base innerSteps
    wfsPosIter rules hiPrev base innerSteps

def wfsAltHi (rules : List WfsRule) (base : Nat → Bool) (innerSteps : Nat) (k : Nat) : Nat → Bool :=
  wfsPosIter rules (wfsAltLo rules base innerSteps k) base innerSteps

theorem wfsPosIter_cone_invariance (rules : List WfsRule)
    (atomRel : Nat → Nat) (cone base1 base2 neg1 neg2 : Nat → Bool)
    (hClosed : WfsConeClosed rules atomRel cone)
    (hBaseAgree : ∀ a, cone (atomRel a) = true → base1 a = base2 a)
    (hNegAgree : ∀ a, cone (atomRel a) = true → neg1 a = neg2 a) :
    ∀ n a, cone (atomRel a) = true →
      wfsPosIter rules neg1 base1 n a = wfsPosIter rules neg2 base2 n a := by
  intro n
  induction n with
  | zero => exact hBaseAgree
  | succ k ih =>
    intro a ha
    unfold wfsPosIter wfsPosStep
    rw [ih a ha]
    congr 1
    apply list_any_congr
    intro r hr
    by_cases hhd : r.head = a
    · subst hhd
      have ⟨hPosC, hNegC⟩ := hClosed r hr ha
      simp only [decide_true, Bool.true_and]
      have hP : r.posBody.all (wfsPosIter rules neg1 base1 k) =
                r.posBody.all (wfsPosIter rules neg2 base2 k) :=
        list_all_congr r.posBody _ _ (fun p hp => ih p (hPosC p hp))
      have hN : r.negBody.all (fun n => !(neg1 n)) =
                r.negBody.all (fun n => !(neg2 n)) :=
        list_all_congr r.negBody _ _ (fun m hm => congrArg (!·) (hNegAgree m (hNegC m hm)))
      rw [hP, hN]
    · simp [hhd]

/-- Full Alternating WFS Cone Disjoint Invariance Theorem:
    if `cone` is closed under BOTH positive and negative rule dependencies, edits outside
    `cone` leave BOTH `lo` and `hi` alternating WFS bounds pointwise identical on `cone`! -/
theorem wfs_cone_disjoint_invariance (rules : List WfsRule)
    (atomRel : Nat → Nat) (cone base1 base2 : Nat → Bool) (innerSteps : Nat)
    (hClosed : WfsConeClosed rules atomRel cone)
    (hBaseAgree : ∀ a, cone (atomRel a) = true → base1 a = base2 a) :
    ∀ k a, cone (atomRel a) = true →
      wfsAltLo rules base1 innerSteps k a = wfsAltLo rules base2 innerSteps k a ∧
      wfsAltHi rules base1 innerSteps k a = wfsAltHi rules base2 innerSteps k a := by
  have hLo : ∀ k a, cone (atomRel a) = true →
      wfsAltLo rules base1 innerSteps k a = wfsAltLo rules base2 innerSteps k a := by
    intro k
    induction k with
    | zero => intro _ _; rfl
    | succ m ih =>
      intro a ha
      unfold wfsAltLo
      have hHiAgree : ∀ b, cone (atomRel b) = true →
          wfsPosIter rules (wfsAltLo rules base1 innerSteps m) base1 innerSteps b =
          wfsPosIter rules (wfsAltLo rules base2 innerSteps m) base2 innerSteps b :=
        wfsPosIter_cone_invariance rules atomRel cone base1 base2 _ _
          hClosed hBaseAgree ih innerSteps
      exact wfsPosIter_cone_invariance rules atomRel cone base1 base2 _ _
        hClosed hBaseAgree hHiAgree innerSteps a ha
  intro k a ha
  refine ⟨hLo k a ha, ?_⟩
  unfold wfsAltHi
  exact wfsPosIter_cone_invariance rules atomRel cone base1 base2 _ _
    hClosed hBaseAgree (hLo k) innerSteps a ha

/-! ## 5. Constructive Negative Controls (6 Discriminative Fault Witnesses) -/

namespace Controls

/-- Broken join delta that drops the `zDelay (zIntegrate da) ⋈ db` cross-term. -/
def brokenJoinDeltaStream (da db : ZStream Nat) : ZStream (Nat × Nat) :=
  fun t => zJoin (da t) (zIntegrate db t)

def ctrlDa : ZStream Nat
  | 0 => zSingle 1 1
  | _ => zZero

def ctrlDb : ZStream Nat
  | 0 => zZero
  | 1 => zSingle 2 1
  | _ => zZero

/-- Negative Control 1: dropping the delayed cross-term makes incremental join unsound at tick 1. -/
theorem dropped_bilinear_cross_term_unsound :
    zIntegrate (brokenJoinDeltaStream ctrlDa ctrlDb) 1 (1, 2) = 0 ∧
    zJoinStream (zIntegrate ctrlDa) (zIntegrate ctrlDb) 1 (1, 2) = 1 ∧
    zIntegrate (zJoinDeltaStream ctrlDa ctrlDb) 1 (1, 2) = 1 := by
  refine ⟨?_, ?_, ?_⟩ <;> decide

/-- Simple 1-rule program: `0 → 1`. -/
def chainRule : List PosRule := [{ head := 1, body := [0] }]

def baseOnly0 : Nat → Bool := fun x => decide (x = 0)
def baseEmpty : Nat → Bool := fun _ => false

/-- Negative Control 2: skipping DRed over-deletion on retraction of `0` retains phantom atom `1`. -/
theorem skip_overdel_retains_phantom :
    posIter chainRule baseOnly0 2 1 = true ∧
    posIter chainRule baseEmpty 2 1 = false ∧
    posIter chainRule (setUnion (posIter chainRule baseOnly0 2) baseEmpty) 2 1 = true := by
  refine ⟨?_, ?_, ?_⟩ <;> decide

/-- Diamond program: `0 → 2`, `1 → 2`. Retracting `0` leaves alternative proof `1 → 2`. -/
def diamondRules : List PosRule :=
  [{ head := 2, body := [0] }, { head := 2, body := [1] }]

def base01 : Nat → Bool := fun x => decide (x = 0) || decide (x = 1)
def baseOnly1 : Nat → Bool := fun x => decide (x = 1)

/-- Negative Control 3: stopping after minimal over-deletion (`overDelMin`) WITHOUT re-derivation
    drops valid atom `2`, whereas full DRed recovers `2 = true` matching `posLfp diamondRules baseOnly1`. -/
theorem skip_rederive_drops_alt_proof :
    setDiff (posLfp diamondRules base01) (overDelMin diamondRules base01 baseOnly1) 2 = false ∧
    posLfp diamondRules baseOnly1 2 = true ∧
    posLfp diamondRules
      (setUnion (setDiff (posLfp diamondRules base01) (overDelMin diamondRules base01 baseOnly1))
        baseOnly1) 2 = true := by
  refine ⟨?_, ?_, ?_⟩ <;> decide

def idRel : Nat → Nat := fun x => x
def unclosedCone : Nat → Bool := fun r => decide (r = 1)
def closedCone : Nat → Bool := fun r => decide (r = 0) || decide (r = 1)

/-- Negative Control 4: explicitly proves BOTH `ConeClosed` AND disjointness are load-bearing:
    (a) `unclosedCone = {1}` agrees on `baseOnly0` vs `baseEmpty`, yet `¬ ConeClosed` and `1` diverges;
    (b) `closedCone = {0, 1}` IS `ConeClosed`, has an overlapping edit at `0`, and `1` diverges. -/
theorem non_disjoint_cone_stale :
    (∀ a, unclosedCone (idRel a) = true → baseOnly0 a = baseEmpty a) ∧
    ¬ ConeClosed chainRule idRel unclosedCone ∧
    ConeClosed chainRule idRel closedCone ∧
    closedCone (idRel 0) = true ∧ baseOnly0 0 ≠ baseEmpty 0 ∧
    posIter chainRule baseOnly0 2 1 = true ∧
    posIter chainRule baseEmpty 2 1 = false := by
  refine ⟨?_, ?_, ?_, by decide, by decide, by decide, by decide⟩
  · intro a ha
    unfold unclosedCone idRel at ha
    have ha1 : a = 1 := decide_eq_true_eq.mp ha
    subst ha1
    decide
  · intro hC
    have h0 := hC { head := 1, body := [0] } (.head _) (by decide) 0 (.head _)
    simp [unclosedCone, idRel] at h0
  · intro r hr hhd p hp
    cases hr with
    | head =>
      cases hp with
      | head => decide
      | tail _ hnil => cases hnil
    | tail _ hnil => cases hnil

/-- Non-inflationary immediate consequence operator `T_P(B, S)`: an atom stays true ONLY if
    it is in `B` or actively justified by a 1-step firing rule whose body holds in `S`. -/
def immediateStep (rules : List PosRule) (B S : Nat → Bool) : Nat → Bool :=
  fun x => B x || rules.any (fun r => decide (r.head = x) && r.body.all S)

/-- Cyclic self-support program: `0 → 1`, `1 → 2`, `2 → 1`. -/
def cycleRules : List PosRule :=
  [{ head := 1, body := [0] }, { head := 2, body := [1] }, { head := 1, body := [2] }]

def phantomCycle : Nat → Bool := fun x => decide (x = 1) || decide (x = 2)
def justOne : Nat → Bool := fun x => decide (x = 1)

/-- Negative Control 5 (Cyclic Self-Support vs. 1-Step Immediate Support):
    when `0` is retracted (`baseEmpty`), EVERY atom in the phantom cycle `{1, 2}` still has an
    active 1-step firing rule in `{1, 2}` (`immediateStep cycleRules baseEmpty phantomCycle = phantomCycle`),
    unlike acyclic `chainRule` (`immediateStep chainRule baseEmpty justOne 1 = false`) — proving
    1-step alternative-support checks falsely keep cyclic phantoms, whereas `posLfp` and inductive
    `PosProof` reject them completely! -/
theorem cyclic_self_support_retains_phantom :
    immediateStep cycleRules baseEmpty phantomCycle = phantomCycle ∧
    immediateStep chainRule baseEmpty justOne 1 = false ∧
    phantomCycle 1 = true ∧
    posLfp cycleRules baseEmpty 1 = false ∧
    (∀ pt : PosProof, proofHead pt = 1 → ¬ proofValid cycleRules baseEmpty pt) := by
  refine ⟨?_, by decide, by decide, by decide, ?_⟩
  · funext x
    unfold immediateStep baseEmpty phantomCycle cycleRules
    by_cases h1 : x = 1
    · subst h1; decide
    · by_cases h2 : x = 2
      · subst h2; decide
      · have h1' : 1 ≠ x := fun h => h1 h.symm
        have h2' : 2 ≠ x := fun h => h2 h.symm
        simp [h1, h2, h1', h2']
  · intro pt hhd hval
    have hInLfp := proofValid_sound_iter cycleRules baseEmpty cycleRules.length
      (posLfp_isFixed cycleRules baseEmpty) pt hval
    rw [hhd] at hInLfp
    have hFalse : posIter cycleRules baseEmpty cycleRules.length 1 = false := by decide
    rw [hFalse] at hInLfp
    cases hInLfp

/-- Non-monotone stratified negation rule: `1 ← ¬0`. -/
def negRule : List WfsRule := [{ head := 1, posBody := [], negBody := [0] }]

/-- Negative Control 6 (Non-Monotone Negation Boundary):
    under pure base addition `baseEmpty ⊆ baseOnly0`, WFS flips `1` from `true` to `false`
    (both `lo` and `hi`), AND `unclosedCone = {1}` agrees on base facts yet violates `WfsConeClosed`! -/
theorem negation_breaks_positive_inc_and_cone :
    setSub baseEmpty baseOnly0 ∧
    (∀ a, unclosedCone (idRel a) = true → baseEmpty a = baseOnly0 a) ∧
    wfsAltLo negRule baseEmpty 2 2 1 = true ∧
    wfsAltLo negRule baseOnly0 2 2 1 = false ∧
    wfsAltHi negRule baseOnly0 2 2 1 = false ∧
    ¬ WfsConeClosed negRule idRel unclosedCone := by
  refine ⟨(fun _ h => by cases h), ?_, ?_, ?_, ?_, ?_⟩
  · intro a ha
    unfold unclosedCone idRel at ha
    have ha1 : a = 1 := decide_eq_true_eq.mp ha
    subst ha1
    decide
  · decide
  · decide
  · decide
  · intro hC
    have hNeg := (hC { head := 1, posBody := [], negBody := [0] } (.head _) (by decide)).2 0 (.head _)
    simp [unclosedCone, idRel] at hNeg

end Controls

#print axioms zDiff_integrate_cancel
#print axioms zIntegrate_diff_cancel
#print axioms zDelay_linear
#print axioms zIntegrate_linear
#print axioms zDiff_linear
#print axioms zInc_sound
#print axioms zInc_comp
#print axioms zLinear_inc_eq_self
#print axioms zFilter_inc_eq_self
#print axioms zJoinDeltaStream_exact
#print axioms zDistinctDelta_exact
#print axioms zDistinctDelta_zero_outside_support
#print axioms zDistinct_inc_stream
#print axioms posIter_fixed_at_len
#print axioms lfp_unique_of_sandwich
#print axioms incInsert_eq_full_lfp
#print axioms incInsert_eq_full_lfp_canonical
#print axioms overDelMin_closed
#print axioms overDelMin_least
#print axioms dred_surv_in_new_iter
#print axioms dred_eq_full_lfp
#print axioms dred_eq_full_lfp_canonical
#print axioms proofValid_preserved
#print axioms proofValid_sound_iter
#print axioms posIter_complete_proof
#print axioms proofGuided_dred_eq_full_lfp
#print axioms cone_disjoint_invariance
#print axioms wfs_cone_disjoint_invariance
#print axioms Controls.dropped_bilinear_cross_term_unsound
#print axioms Controls.skip_overdel_retains_phantom
#print axioms Controls.skip_rederive_drops_alt_proof
#print axioms Controls.non_disjoint_cone_stale
#print axioms Controls.cyclic_self_support_retains_phantom
#print axioms Controls.negation_breaks_positive_inc_and_cone

end Lion.KernelV2.IncrementalWfs
