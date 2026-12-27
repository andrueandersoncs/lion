import CalmZSet
import ProllyMerge
import Temporal
import Fairness

/- Workstream W9 (CoordinationElision):
   CALM Coordination Elision, RAMP-Fast Read-Atomic Multi-Branch Visibility, and
   Anvil-Style Crash-Recovery Liveness (`L-03`, `T-06`, `P-06`, `S-02`, `S-03`, `S-04`).

   Constructively formalized (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Per-Stratum Complete-CALM Coordination Elision & Causal Epoch-Sealed Z-Set
        Envelopes ("Wrapping Rings in Lattices"):
        - `StratumMode` (`coordFree | barrierSealed`) classified from negation,
          aggregation, and retraction flags.
        - `SealedDelta` carrying `(epoch, writer, delta)` where `delta` supports
          arbitrary positive AND negative Z-set retractions, wrapped in a canonical
          strictly-sorted join-semilattice `EpochLattice` with monotone `watermark`.
        - Exact join-semilattice laws (`epochLattice_join_comm`, `epochLattice_join_assoc`,
          `epochLattice_join_idem`), bridge to `ProllyMerge.zMerge3` on concurrent
          disjoint branches (`epochJoin_matches_zMerge3_disjoint`), order/duplicate-
          invariant coordination-free confluence + retraction-free prefix streaming
          (`coordFree_stratum_confluent`, `coordFree_prefix_no_retraction`), and
          watermark-sealed determinism for non-monotone strata
          (`sealed_stratum_deterministic_at_watermark`,
          `sealed_stratum_blocks_before_watermark`).
     2. RAMP-Fast Read-Atomic Multi-Partition / Multi-Branch Visibility (Bailis et al.):
        - 2-phase write protocol (`txPrepare`, `txCommitKey`) preserving the
          `RampWellFormed` prepare-before-commit invariant.
        - 2-round `rampRead` protocol using sibling dependency metadata `md = deps`
          and `vLatest(k) = max { ts_j | k ∈ md_j }`.
        - Read Atomicity (`ramp_read_atomic`) eliminating fractured reads even across
          mid-commit partitions, Round-2 monotonicity (`rampReadKey_ge_round1`), and
          1-RTT Fast Path (`ramp_fast_path_single_round`) with zero Round-2 fetches
          when no concurrent transaction partially overlaps `readSet`.
     3. Anvil-Style Crash-Recovery Liveness under Weak Fairness:
        - Durable WAL + controller state machine `RecState` over `Temporal.System`
          with `crashAction`, `restartAction`, `reconcileAction`, `stutterAction`.
        - Crash-Safety & WAL Durability invariants via `Temporal.inductive_invariant_sound`
          (`crash_safety_invariant`, `durable_monotone_across_crashes`).
        - Constructive TLA+ Weak Fairness `WeaklyFair` (`□◇(¬Enabled A ∨ Occurs A)`),
          bridge `weaklyFair_implies_WF` to `Fairness.WF`, general constructive
          Manna-Pnueli ranking liveness (`constructive_ranking_liveness`), and
          Anvil eventual & permanent recovery (`anvil_wf_eventual_recovery`,
          `anvil_wf_permanent_recovery`) under weak fairness + finite-crash quiescence.
     4. Six constructive negative controls (`Controls`) proving necessity of every
        coordination barrier, Round-2 check, envelope deduplication, crash quiescence,
        and fairness hypothesis. -/
namespace Lion.KernelV2.CoordinationElision

open Lion.KernelV2.CalmZSet
open Lion.KernelV2.ProllyMerge
open Lion.KernelV2.Temporal
open Lion.KernelV2.Fairness

/-! ## 1. Per-Stratum Complete-CALM Coordination Elision & Epoch-Sealed Z-Set Envelopes -/

/-- Sparse finite-support Z-set payload allowing arbitrary positive and negative weights. -/
abbrev SparseZSet := List (Nat × Int)

/-- Convert a sparse finite-support Z-set payload into a `CalmZSet.ZSet Nat`. -/
def sparseToZSet : SparseZSet → ZSet Nat
  | [] => zZero
  | (k, w) :: rest => zAdd (zSingle k w) (sparseToZSet rest)

/-- Epoch-sealed causal Z-set envelope: pairs `(epoch, writer)` with a Z-set delta
    (which may contain negative retractions). -/
structure SealedDelta where
  epoch : Nat
  writer : Nat
  delta : SparseZSet
  deriving DecidableEq

/-- Materialize the `CalmZSet.ZSet Nat` carried by a `SealedDelta`. -/
def SealedDelta.zset (sd : SealedDelta) : ZSet Nat :=
  sparseToZSet sd.delta

/-- Constructive strict total order on `(Nat × Int)` entries. -/
def pairLtB (p q : Nat × Int) : Bool :=
  if p.1 < q.1 then true
  else if q.1 < p.1 then false
  else decide (p.2 < q.2)

theorem pairLtB_irrefl (p : Nat × Int) : pairLtB p p = false := by
  unfold pairLtB
  have h1 : ¬(p.1 < p.1) := Nat.lt_irrefl p.1
  have h2 : ¬(p.2 < p.2) := Int.lt_irrefl p.2
  rw [if_neg h1, if_neg h1]
  exact decide_eq_false h2

theorem pairLtB_trans {p q r : Nat × Int}
    (hpq : pairLtB p q = true) (hqr : pairLtB q r = true) : pairLtB p r = true := by
  unfold pairLtB at hpq hqr ⊢
  cases Nat.lt_or_ge p.1 q.1 with
  | inl h1 =>
    cases Nat.lt_or_ge q.1 r.1 with
    | inl h2 =>
      exact if_pos (Nat.lt_trans h1 h2)
    | inr h2 =>
      have hne : ¬(q.1 < r.1) := Nat.not_lt.mpr h2
      rw [if_neg hne] at hqr
      cases Nat.lt_or_ge r.1 q.1 with
      | inl h3 =>
        rw [if_pos h3] at hqr
        cases hqr
      | inr h3 =>
        have heq : q.1 = r.1 := Nat.le_antisymm h3 h2
        exact if_pos (heq ▸ h1)
  | inr h1 =>
    have hne1 : ¬(p.1 < q.1) := Nat.not_lt.mpr h1
    rw [if_neg hne1] at hpq
    cases Nat.lt_or_ge q.1 p.1 with
    | inl h2 =>
      rw [if_pos h2] at hpq
      cases hpq
    | inr h2 =>
      have heq1 : p.1 = q.1 := Nat.le_antisymm h2 h1
      have hne2 : ¬(q.1 < p.1) := Nat.not_lt.mpr h2
      rw [if_neg hne2] at hpq
      have hpq2 : p.2 < q.2 := of_decide_eq_true hpq
      cases Nat.lt_or_ge q.1 r.1 with
      | inl h3 =>
        exact if_pos (heq1.symm ▸ h3)
      | inr h3 =>
        have hne3 : ¬(q.1 < r.1) := Nat.not_lt.mpr h3
        rw [if_neg hne3] at hqr
        cases Nat.lt_or_ge r.1 q.1 with
        | inl h4 =>
          rw [if_pos h4] at hqr
          cases hqr
        | inr h4 =>
          have heq2 : q.1 = r.1 := Nat.le_antisymm h4 h3
          have hne4 : ¬(r.1 < q.1) := Nat.not_lt.mpr h4
          rw [if_neg hne4] at hqr
          have hqr2 : q.2 < r.2 := of_decide_eq_true hqr
          have heq3 : p.1 = r.1 := heq1.trans heq2
          have hneA : ¬(p.1 < r.1) := by omega
          have hneB : ¬(r.1 < p.1) := by omega
          rw [if_neg hneA, if_neg hneB]
          exact decide_eq_true (Int.lt_trans hpq2 hqr2)

theorem pairLtB_trichotomy (p q : Nat × Int) :
    pairLtB p q = true ∨ p = q ∨ pairLtB q p = true := by
  rcases p with ⟨p1, p2⟩
  rcases q with ⟨q1, q2⟩
  unfold pairLtB
  dsimp only
  cases Nat.lt_or_ge p1 q1 with
  | inl h => exact Or.inl (if_pos h)
  | inr h =>
    cases Nat.lt_or_ge q1 p1 with
    | inl h2 => exact Or.inr (Or.inr (if_pos h2))
    | inr h2 =>
      have heq1 : p1 = q1 := Nat.le_antisymm h2 h
      subst heq1
      have hne : ¬(p1 < p1) := Nat.lt_irrefl p1
      simp only [hne, ↓reduceIte]
      cases Int.decLt p2 q2 with
      | isTrue hl => exact Or.inl (by simp only [decide_eq_true_eq]; exact hl)
      | isFalse hnl =>
        cases Int.decLt q2 p2 with
        | isTrue hr => exact Or.inr (Or.inr (by simp only [decide_eq_true_eq]; exact hr))
        | isFalse hnr =>
          have heq2 : p2 = q2 := by omega
          subst heq2
          exact Or.inr (Or.inl rfl)

/-- Constructive lexicographic strict total order on `SparseZSet`. -/
def listPairLtB : SparseZSet → SparseZSet → Bool
  | [], [] => false
  | [], _ :: _ => true
  | _ :: _, [] => false
  | a :: as, b :: bs =>
    if pairLtB a b then true
    else if pairLtB b a then false
    else listPairLtB as bs

theorem listPairLtB_irrefl : ∀ xs : SparseZSet, listPairLtB xs xs = false
  | [] => rfl
  | x :: xs => by
    unfold listPairLtB
    rw [pairLtB_irrefl x]
    exact listPairLtB_irrefl xs

theorem listPairLtB_trans : ∀ {xs ys zs : SparseZSet},
    listPairLtB xs ys = true → listPairLtB ys zs = true → listPairLtB xs zs = true
  | [], [], _, h1, _ => by cases h1
  | [], _ :: _, [], _, h2 => by cases h2
  | [], _ :: _, _ :: _, _, _ => rfl
  | _ :: _, [], _, h1, _ => by cases h1
  | _ :: _, _ :: _, [], _, h2 => by cases h2
  | a :: as, b :: bs, c :: cs, h1, h2 => by
    unfold listPairLtB at h1 h2 ⊢
    cases hab : pairLtB a b with
    | true =>
      cases hbc : pairLtB b c with
      | true =>
        rw [pairLtB_trans hab hbc]
        rfl
      | false =>
        simp only [hbc, Bool.false_eq_true, ↓reduceIte] at h2
        cases hcb : pairLtB c b with
        | true =>
          simp only [hcb, ↓reduceIte] at h2
          cases h2
        | false =>
          rcases pairLtB_trichotomy b c with hlt | heq | hgt
          · rw [hbc] at hlt; cases hlt
          · subst heq
            rw [hab]
            rfl
          · rw [hcb] at hgt; cases hgt
    | false =>
      simp only [hab, Bool.false_eq_true, ↓reduceIte] at h1
      cases hba : pairLtB b a with
      | true =>
        simp only [hba, ↓reduceIte] at h1
        cases h1
      | false =>
        simp only [hba, Bool.false_eq_true, ↓reduceIte] at h1
        rcases pairLtB_trichotomy a b with hlt | heq | hgt
        · rw [hab] at hlt; cases hlt
        · subst heq
          cases hbc : pairLtB a c with
          | true => simp only [hbc, ↓reduceIte]
          | false =>
            simp only [hbc, Bool.false_eq_true, ↓reduceIte] at h2 ⊢
            cases hcb : pairLtB c a with
            | true =>
              simp only [hcb, ↓reduceIte] at h2
              cases h2
            | false =>
              simp only [hcb, Bool.false_eq_true, ↓reduceIte] at h2 ⊢
              exact listPairLtB_trans h1 h2
        · rw [hba] at hgt; cases hgt

theorem listPairLtB_trichotomy : ∀ xs ys : SparseZSet,
    listPairLtB xs ys = true ∨ xs = ys ∨ listPairLtB ys xs = true
  | [], [] => Or.inr (Or.inl rfl)
  | [], _ :: _ => Or.inl rfl
  | _ :: _, [] => Or.inr (Or.inr rfl)
  | a :: as, b :: bs => by
    unfold listPairLtB
    rcases pairLtB_trichotomy a b with hab | heq | hba
    · exact Or.inl (by simp only [hab, ↓reduceIte])
    · subst heq
      rw [pairLtB_irrefl a]
      simp only [Bool.false_eq_true, ↓reduceIte]
      rcases listPairLtB_trichotomy as bs with h1 | h2 | h3
      · exact Or.inl h1
      · exact Or.inr (Or.inl (congrArg (List.cons a) h2))
      · exact Or.inr (Or.inr h3)
    · exact Or.inr (Or.inr (by simp only [hba, ↓reduceIte]))

/-- Constructive strict total order on `SealedDelta` (ordered by `(epoch, writer, delta)`). -/
def sdLtB (a b : SealedDelta) : Bool :=
  if a.epoch < b.epoch then true
  else if b.epoch < a.epoch then false
  else if a.writer < b.writer then true
  else if b.writer < a.writer then false
  else listPairLtB a.delta b.delta

theorem sdLtB_irrefl (a : SealedDelta) : sdLtB a a = false := by
  unfold sdLtB
  have h1 : ¬(a.epoch < a.epoch) := Nat.lt_irrefl a.epoch
  have h2 : ¬(a.writer < a.writer) := Nat.lt_irrefl a.writer
  rw [if_neg h1, if_neg h1, if_neg h2, if_neg h2]
  exact listPairLtB_irrefl a.delta

theorem sdLtB_trans {a b c : SealedDelta}
    (hab : sdLtB a b = true) (hbc : sdLtB b c = true) : sdLtB a c = true := by
  unfold sdLtB at hab hbc ⊢
  cases Nat.lt_or_ge a.epoch b.epoch with
  | inl he1 =>
    cases Nat.lt_or_ge b.epoch c.epoch with
    | inl he2 => exact if_pos (Nat.lt_trans he1 he2)
    | inr he2 =>
      have hne : ¬(b.epoch < c.epoch) := Nat.not_lt.mpr he2
      rw [if_neg hne] at hbc
      cases Nat.lt_or_ge c.epoch b.epoch with
      | inl he3 => rw [if_pos he3] at hbc; cases hbc
      | inr he3 =>
        have heq : b.epoch = c.epoch := Nat.le_antisymm he3 he2
        exact if_pos (heq ▸ he1)
  | inr he1 =>
    have hne1 : ¬(a.epoch < b.epoch) := Nat.not_lt.mpr he1
    rw [if_neg hne1] at hab
    cases Nat.lt_or_ge b.epoch a.epoch with
    | inl he2 => rw [if_pos he2] at hab; cases hab
    | inr he2 =>
      have heqE1 : a.epoch = b.epoch := Nat.le_antisymm he2 he1
      have hne2 : ¬(b.epoch < a.epoch) := Nat.not_lt.mpr he2
      rw [if_neg hne2] at hab
      cases Nat.lt_or_ge b.epoch c.epoch with
      | inl he3 => exact if_pos (heqE1.symm ▸ he3)
      | inr he3 =>
        have hne3 : ¬(b.epoch < c.epoch) := Nat.not_lt.mpr he3
        rw [if_neg hne3] at hbc
        cases Nat.lt_or_ge c.epoch b.epoch with
        | inl he4 => rw [if_pos he4] at hbc; cases hbc
        | inr he4 =>
          have heqE2 : b.epoch = c.epoch := Nat.le_antisymm he4 he3
          have hne4 : ¬(c.epoch < b.epoch) := Nat.not_lt.mpr he4
          rw [if_neg hne4] at hbc
          have heqE : a.epoch = c.epoch := heqE1.trans heqE2
          have hneEA : ¬(a.epoch < c.epoch) := by omega
          have hneEB : ¬(c.epoch < a.epoch) := by omega
          rw [if_neg hneEA, if_neg hneEB]
          cases Nat.lt_or_ge a.writer b.writer with
          | inl hw1 =>
            cases Nat.lt_or_ge b.writer c.writer with
            | inl hw2 => exact if_pos (Nat.lt_trans hw1 hw2)
            | inr hw2 =>
              have hnw : ¬(b.writer < c.writer) := Nat.not_lt.mpr hw2
              rw [if_neg hnw] at hbc
              cases Nat.lt_or_ge c.writer b.writer with
              | inl hw3 => rw [if_pos hw3] at hbc; cases hbc
              | inr hw3 =>
                have heqW : b.writer = c.writer := Nat.le_antisymm hw3 hw2
                exact if_pos (heqW ▸ hw1)
          | inr hw1 =>
            have hnw1 : ¬(a.writer < b.writer) := Nat.not_lt.mpr hw1
            rw [if_neg hnw1] at hab
            cases Nat.lt_or_ge b.writer a.writer with
            | inl hw2 => rw [if_pos hw2] at hab; cases hab
            | inr hw2 =>
              have heqW1 : a.writer = b.writer := Nat.le_antisymm hw2 hw1
              have hnw2 : ¬(b.writer < a.writer) := Nat.not_lt.mpr hw2
              rw [if_neg hnw2] at hab
              cases Nat.lt_or_ge b.writer c.writer with
              | inl hw3 => exact if_pos (heqW1.symm ▸ hw3)
              | inr hw3 =>
                have hnw3 : ¬(b.writer < c.writer) := Nat.not_lt.mpr hw3
                rw [if_neg hnw3] at hbc
                cases Nat.lt_or_ge c.writer b.writer with
                | inl hw4 => rw [if_pos hw4] at hbc; cases hbc
                | inr hw4 =>
                  have heqW2 : b.writer = c.writer := Nat.le_antisymm hw4 hw3
                  have hnw4 : ¬(c.writer < b.writer) := Nat.not_lt.mpr hw4
                  rw [if_neg hnw4] at hbc
                  have heqW : a.writer = c.writer := heqW1.trans heqW2
                  have hnwA : ¬(a.writer < c.writer) := by omega
                  have hnwB : ¬(c.writer < a.writer) := by omega
                  rw [if_neg hnwA, if_neg hnwB]
                  exact listPairLtB_trans hab hbc

theorem sdLtB_asym {a b : SealedDelta}
    (hab : sdLtB a b = true) (hba : sdLtB b a = true) : False := by
  have h := sdLtB_trans hab hba
  rw [sdLtB_irrefl a] at h
  cases h

theorem sdLtB_trichotomy (a b : SealedDelta) :
    sdLtB a b = true ∨ a = b ∨ sdLtB b a = true := by
  rcases a with ⟨ea, wa, da⟩
  rcases b with ⟨eb, wb, db⟩
  unfold sdLtB
  dsimp only
  cases Nat.lt_or_ge ea eb with
  | inl h => exact Or.inl (if_pos h)
  | inr h =>
    cases Nat.lt_or_ge eb ea with
    | inl h2 => exact Or.inr (Or.inr (if_pos h2))
    | inr h2 =>
      have he : ea = eb := Nat.le_antisymm h2 h
      subst he
      have hne : ¬(ea < ea) := Nat.lt_irrefl ea
      simp only [hne, ↓reduceIte]
      cases Nat.lt_or_ge wa wb with
      | inl hw => exact Or.inl (if_pos hw)
      | inr hw =>
        cases Nat.lt_or_ge wb wa with
        | inl hw2 => exact Or.inr (Or.inr (if_pos hw2))
        | inr hw2 =>
          have hwe : wa = wb := Nat.le_antisymm hw2 hw
          subst hwe
          have hnw : ¬(wa < wa) := Nat.lt_irrefl wa
          simp only [hnw, ↓reduceIte]
          rcases listPairLtB_trichotomy da db with h1 | h2 | h3
          · exact Or.inl h1
          · subst h2; exact Or.inr (Or.inl rfl)
          · exact Or.inr (Or.inr h3)

/-- Every element in `xs` is strictly greater than `x` under `sdLtB`. -/
def AllGt (x : SealedDelta) : List SealedDelta → Prop
  | [] => True
  | y :: ys => sdLtB x y = true ∧ AllGt x ys

/-- Strictly increasing (hence deduplicated and canonically ordered) list of envelopes. -/
def StrictlySorted : List SealedDelta → Prop
  | [] => True
  | x :: xs => AllGt x xs ∧ StrictlySorted xs

theorem allGt_of_mem {x : SealedDelta} :
    ∀ {xs : List SealedDelta}, AllGt x xs → ∀ {y}, y ∈ xs → sdLtB x y = true
  | [], _, _, hy => by cases hy
  | _ :: _, ⟨hxz, hrest⟩, _, hy => by
    cases hy with
    | head => exact hxz
    | tail _ hmem => exact allGt_of_mem hrest hmem

theorem allGt_of_forall {x : SealedDelta} :
    ∀ {xs : List SealedDelta}, (∀ y, y ∈ xs → sdLtB x y = true) → AllGt x xs
  | [], _ => trivial
  | y :: ys, h => ⟨h y (List.Mem.head ys), allGt_of_forall (fun z hz => h z (List.Mem.tail y hz))⟩

theorem allGt_of_lt {x y : SealedDelta} {xs : List SealedDelta}
    (hxy : sdLtB x y = true) (hy : AllGt y xs) : AllGt x xs :=
  allGt_of_forall (fun _ hz => sdLtB_trans hxy (allGt_of_mem hy hz))

/-- Canonical uniqueness: two strictly sorted envelope lists with identical membership
    are propositionally EQUAL. -/
theorem strictlySorted_eq_of_mem_iff :
    ∀ {xs ys : List SealedDelta},
      StrictlySorted xs → StrictlySorted ys →
      (∀ z, z ∈ xs ↔ z ∈ ys) → xs = ys
  | [], [], _, _, _ => rfl
  | [], y :: _, _, _, hiff => by
    have hmem : y ∈ ([] : List SealedDelta) := (hiff y).mpr (List.Mem.head _)
    cases hmem
  | x :: _, [], _, _, hiff => by
    have hmem : x ∈ ([] : List SealedDelta) := (hiff x).mp (List.Mem.head _)
    cases hmem
  | x :: xs, y :: ys, ⟨hax, hsx⟩, ⟨hay, hsy⟩, hiff => by
    have hx_in_y : x ∈ y :: ys := (hiff x).mp (List.Mem.head xs)
    have hy_in_x : y ∈ x :: xs := (hiff y).mpr (List.Mem.head ys)
    have hxy : x = y := by
      cases hx_in_y with
      | head => rfl
      | tail _ hx_ys =>
        cases hy_in_x with
        | head => rfl
        | tail _ hy_xs =>
          exact False.elim (sdLtB_asym (allGt_of_mem hax hy_xs) (allGt_of_mem hay hx_ys))
    subst hxy
    have htail : ∀ z, z ∈ xs ↔ z ∈ ys := by
      intro z
      constructor
      · intro hz
        have hz_in : z ∈ x :: ys := (hiff z).mp (List.Mem.tail x hz)
        cases hz_in with
        | head =>
          have hlt := allGt_of_mem hax hz
          rw [sdLtB_irrefl x] at hlt
          cases hlt
        | tail _ h => exact h
      · intro hz
        have hz_in : z ∈ x :: xs := (hiff z).mpr (List.Mem.tail x hz)
        cases hz_in with
        | head =>
          have hlt := allGt_of_mem hay hz
          rw [sdLtB_irrefl x] at hlt
          cases hlt
        | tail _ h => exact h
    exact congrArg (List.cons x) (strictlySorted_eq_of_mem_iff hsx hsy htail)

/-- Structurally recursive deduplicating sorted insertion (reduces definitionally in kernel!). -/
def insertSorted (x : SealedDelta) : List SealedDelta → List SealedDelta
  | [] => [x]
  | y :: ys =>
    if sdLtB x y then x :: y :: ys
    else if sdLtB y x then y :: insertSorted x ys
    else x :: ys

/-- Structurally recursive deduplicating merge of two strictly sorted envelope lists. -/
def mergeSorted : List SealedDelta → List SealedDelta → List SealedDelta
  | [], ys => ys
  | x :: xs, ys => insertSorted x (mergeSorted xs ys)

theorem mem_insertSorted (x : SealedDelta) :
    ∀ (ys : List SealedDelta) (z : SealedDelta),
      z ∈ insertSorted x ys ↔ z = x ∨ z ∈ ys
  | [], z => by
    unfold insertSorted
    constructor
    · intro hz
      cases hz with
      | head => exact Or.inl rfl
      | tail _ h => cases h
    · intro hz
      cases hz with
      | inl heq => subst heq; exact List.Mem.head []
      | inr h => cases h
  | y :: ys, z => by
    unfold insertSorted
    cases hxy : sdLtB x y with
    | true =>
      simp only [↓reduceIte]
      constructor
      · intro hz
        cases hz with
        | head => exact Or.inl rfl
        | tail _ h => exact Or.inr h
      · intro hz
        cases hz with
        | inl heq => subst heq; exact List.Mem.head _
        | inr h => exact List.Mem.tail x h
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      cases hyx : sdLtB y x with
      | true =>
        simp only [↓reduceIte]
        constructor
        · intro hz
          cases hz with
          | head => exact Or.inr (List.Mem.head ys)
          | tail _ h =>
            rcases (mem_insertSorted x ys z).mp h with heq | hmem
            · exact Or.inl heq
            · exact Or.inr (List.Mem.tail y hmem)
        · intro hz
          cases hz with
          | inl heq => exact List.Mem.tail y ((mem_insertSorted x ys z).mpr (Or.inl heq))
          | inr h =>
            cases h with
            | head => exact List.Mem.head _
            | tail _ h' => exact List.Mem.tail y ((mem_insertSorted x ys z).mpr (Or.inr h'))
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        have heq : x = y := by
          rcases sdLtB_trichotomy x y with h1 | h2 | h3
          · rw [hxy] at h1; cases h1
          · exact h2
          · rw [hyx] at h3; cases h3
        subst heq
        constructor
        · intro hz
          cases hz with
          | head => exact Or.inl rfl
          | tail _ h => exact Or.inr (List.Mem.tail x h)
        · intro hz
          cases hz with
          | inl h => subst h; exact List.Mem.head _
          | inr h => exact h

theorem strictlySorted_insertSorted (x : SealedDelta) :
    ∀ {ys : List SealedDelta}, StrictlySorted ys → StrictlySorted (insertSorted x ys)
  | [], _ => ⟨trivial, trivial⟩
  | y :: ys, ⟨hay, hsy⟩ => by
    unfold insertSorted
    cases hxy : sdLtB x y with
    | true =>
      simp only [↓reduceIte]
      exact ⟨⟨hxy, allGt_of_lt hxy hay⟩, ⟨hay, hsy⟩⟩
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      cases hyx : sdLtB y x with
      | true =>
        simp only [↓reduceIte]
        constructor
        · apply allGt_of_forall
          intro z hz
          rcases (mem_insertSorted x ys z).mp hz with heq | hmem
          · subst heq; exact hyx
          · exact allGt_of_mem hay hmem
        · exact strictlySorted_insertSorted x hsy
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        have heq : x = y := by
          rcases sdLtB_trichotomy x y with h1 | h2 | h3
          · rw [hxy] at h1; cases h1
          · exact h2
          · rw [hyx] at h3; cases h3
        subst heq
        exact ⟨hay, hsy⟩

theorem mem_mergeSorted :
    ∀ (xs ys : List SealedDelta) (z : SealedDelta),
      z ∈ mergeSorted xs ys ↔ z ∈ xs ∨ z ∈ ys
  | [], ys, z => by
    unfold mergeSorted
    exact ⟨Or.inr, fun h => by cases h with | inl h0 => cases h0 | inr h1 => exact h1⟩
  | x :: xs, ys, z => by
    unfold mergeSorted
    rw [mem_insertSorted, mem_mergeSorted xs ys z]
    constructor
    · intro h
      rcases h with heq | h1 | h2
      · subst heq; exact Or.inl (List.Mem.head xs)
      · exact Or.inl (List.Mem.tail x h1)
      · exact Or.inr h2
    · intro h
      rcases h with h1 | h2
      · cases h1 with
        | head => exact Or.inl rfl
        | tail _ h1' => exact Or.inr (Or.inl h1')
      · exact Or.inr (Or.inr h2)

theorem strictlySorted_mergeSorted :
    ∀ {xs ys : List SealedDelta},
      StrictlySorted xs → StrictlySorted ys → StrictlySorted (mergeSorted xs ys)
  | [], _, _, hsy => hsy
  | x :: _, _, ⟨_, hsx⟩, hsy =>
    strictlySorted_insertSorted x (strictlySorted_mergeSorted hsx hsy)

/-- Causal Epoch-Sealed Z-Set Lattice ("Wrapping Rings in Lattices"):
    holds a canonical deduplicated set of `SealedDelta` envelopes (possibly containing
    negative Z-set retractions) together with a monotone sealing `watermark` (`Nat`). -/
structure EpochLattice where
  envelopes : List SealedDelta
  sorted : StrictlySorted envelopes
  watermark : Nat

theorem epochLattice_ext {a b : EpochLattice}
    (he : a.envelopes = b.envelopes) (hw : a.watermark = b.watermark) : a = b := by
  cases a; cases b
  dsimp only at he hw
  subst he; subst hw
  rfl

/-- Empty epoch lattice at a given initial watermark. -/
def emptyLatticeAt (w : Nat) : EpochLattice :=
  ⟨[], trivial, w⟩

/-- Empty epoch lattice at watermark `0`. -/
def emptyLattice : EpochLattice :=
  emptyLatticeAt 0

/-- Singleton epoch lattice containing a single `SealedDelta` envelope at watermark `w`. -/
def singletonLattice (sd : SealedDelta) (w : Nat := 0) : EpochLattice :=
  ⟨[sd], ⟨trivial, trivial⟩, w⟩

/-- Join operation on `EpochLattice`: canonical union of envelopes + `max` watermark. -/
def epochJoin (a b : EpochLattice) : EpochLattice :=
  ⟨mergeSorted a.envelopes b.envelopes,
   strictlySorted_mergeSorted a.sorted b.sorted,
   Nat.max a.watermark b.watermark⟩

/-- Join-semilattice commutativity (holds even when inner deltas have negative retractions!). -/
theorem epochLattice_join_comm (a b : EpochLattice) :
    epochJoin a b = epochJoin b a := by
  apply epochLattice_ext
  · apply strictlySorted_eq_of_mem_iff
      (strictlySorted_mergeSorted a.sorted b.sorted)
      (strictlySorted_mergeSorted b.sorted a.sorted)
    intro z
    rw [mem_mergeSorted, mem_mergeSorted]
    exact Or.comm
  · exact Nat.max_comm a.watermark b.watermark

/-- Join-semilattice associativity. -/
theorem epochLattice_join_assoc (a b c : EpochLattice) :
    epochJoin (epochJoin a b) c = epochJoin a (epochJoin b c) := by
  apply epochLattice_ext
  · apply strictlySorted_eq_of_mem_iff
      (strictlySorted_mergeSorted (strictlySorted_mergeSorted a.sorted b.sorted) c.sorted)
      (strictlySorted_mergeSorted a.sorted (strictlySorted_mergeSorted b.sorted c.sorted))
    intro z
    rw [mem_mergeSorted, mem_mergeSorted, mem_mergeSorted, mem_mergeSorted]
    exact or_assoc
  · exact Nat.max_assoc a.watermark b.watermark c.watermark

/-- Join-semilattice idempotence (holds even with negative Z-set retractions!). -/
theorem epochLattice_join_idem (a : EpochLattice) :
    epochJoin a a = a := by
  apply epochLattice_ext
  · apply strictlySorted_eq_of_mem_iff
      (strictlySorted_mergeSorted a.sorted a.sorted)
      a.sorted
    intro z
    rw [mem_mergeSorted]
    exact ⟨fun h => by cases h with | inl h1 => exact h1 | inr h1 => exact h1, Or.inl⟩
  · exact Nat.max_self a.watermark

/-- Deliver a batch of envelopes into an `EpochLattice` in arrival order. -/
def deliverAll (init : EpochLattice) : List SealedDelta → EpochLattice
  | [] => init
  | sd :: rest => deliverAll (epochJoin init (singletonLattice sd init.watermark)) rest

theorem mem_deliverAll (init : EpochLattice) :
    ∀ (msgs : List SealedDelta) (z : SealedDelta),
      z ∈ (deliverAll init msgs).envelopes ↔ z ∈ init.envelopes ∨ z ∈ msgs
  | [], z => by
    unfold deliverAll
    exact ⟨Or.inl, fun h => by cases h with | inl h0 => exact h0 | inr h1 => cases h1⟩
  | sd :: rest, z => by
    unfold deliverAll
    rw [mem_deliverAll (epochJoin init (singletonLattice sd init.watermark)) rest z]
    unfold epochJoin singletonLattice
    dsimp only
    rw [mem_mergeSorted]
    constructor
    · intro h
      rcases h with (h1 | h2) | h3
      · exact Or.inl h1
      · cases h2 with
        | head => exact Or.inr (List.Mem.head rest)
        | tail _ h0 => cases h0
      · exact Or.inr (List.Mem.tail sd h3)
    · intro h
      rcases h with h1 | h2
      · exact Or.inl (Or.inl h1)
      · cases h2 with
        | head => exact Or.inl (Or.inr (List.Mem.head []))
        | tail _ h2' => exact Or.inr h2'

theorem watermark_deliverAll (init : EpochLattice) :
    ∀ (msgs : List SealedDelta), (deliverAll init msgs).watermark = init.watermark
  | [] => rfl
  | _ :: rest => by
    unfold deliverAll
    rw [watermark_deliverAll]
    unfold epochJoin singletonLattice
    dsimp only
    exact Nat.max_self init.watermark

/-- Sum the `ZSet Nat` deltas of a list of envelopes. -/
def sumEnvelopes : List SealedDelta → ZSet Nat
  | [] => zZero
  | sd :: rest => zAdd sd.zset (sumEnvelopes rest)

/-- Materialize all received envelopes in an `EpochLattice` (no watermark barrier). -/
def materializeAll (lat : EpochLattice) : ZSet Nat :=
  sumEnvelopes lat.envelopes

/-- Filter envelopes with `epoch ≤ cutoff`, preserving strict sort order. -/
def filterEpoch (cutoff : Nat) : List SealedDelta → List SealedDelta
  | [] => []
  | sd :: rest =>
    if sd.epoch ≤ cutoff then sd :: filterEpoch cutoff rest
    else filterEpoch cutoff rest

theorem mem_filterEpoch (cutoff : Nat) :
    ∀ (xs : List SealedDelta) (z : SealedDelta),
      z ∈ filterEpoch cutoff xs ↔ z ∈ xs ∧ z.epoch ≤ cutoff
  | [], z => by
    unfold filterEpoch
    constructor
    · intro h; cases h
    · intro ⟨h, _⟩; cases h
  | sd :: rest, z => by
    unfold filterEpoch
    cases Nat.decLe sd.epoch cutoff with
    | isTrue hle =>
      rw [if_pos hle]
      constructor
      · intro hz
        cases hz with
        | head => exact ⟨List.Mem.head rest, hle⟩
        | tail _ hmem =>
          have ⟨h1, h2⟩ := (mem_filterEpoch cutoff rest z).mp hmem
          exact ⟨List.Mem.tail sd h1, h2⟩
      · intro ⟨hz, hze⟩
        cases hz with
        | head => exact List.Mem.head _
        | tail _ hmem =>
          exact List.Mem.tail sd ((mem_filterEpoch cutoff rest z).mpr ⟨hmem, hze⟩)
    | isFalse hnot =>
      rw [if_neg hnot]
      constructor
      · intro hz
        have ⟨h1, h2⟩ := (mem_filterEpoch cutoff rest z).mp hz
        exact ⟨List.Mem.tail sd h1, h2⟩
      · intro ⟨hz, hze⟩
        cases hz with
        | head => exact False.elim (hnot hze)
        | tail _ hmem => exact (mem_filterEpoch cutoff rest z).mpr ⟨hmem, hze⟩

theorem strictlySorted_filterEpoch (cutoff : Nat) :
    ∀ {xs : List SealedDelta}, StrictlySorted xs → StrictlySorted (filterEpoch cutoff xs)
  | [], _ => trivial
  | sd :: rest, ⟨ha, hs⟩ => by
    unfold filterEpoch
    cases Nat.decLe sd.epoch cutoff with
    | isTrue hle =>
      rw [if_pos hle]
      constructor
      · apply allGt_of_forall
        intro z hz
        exact allGt_of_mem ha ((mem_filterEpoch cutoff rest z).mp hz).1
      · exact strictlySorted_filterEpoch cutoff hs
    | isFalse hnot =>
      rw [if_neg hnot]
      exact strictlySorted_filterEpoch cutoff hs

/-- Materialize only sealed envelopes with `epoch ≤ cutoff`. -/
def materializeEpochUpTo (lat : EpochLattice) (cutoff : Nat) : ZSet Nat :=
  sumEnvelopes (filterEpoch cutoff lat.envelopes)

/-- Disjointness predicate on envelope lists. -/
def EnvelopesDisjoint (xs ys : List SealedDelta) : Prop :=
  ∀ z, z ∈ xs → z ∈ ys → False

theorem sumEnvelopes_insertSorted_fresh (x : SealedDelta) :
    ∀ {ys : List SealedDelta}, (x ∈ ys → False) →
      sumEnvelopes (insertSorted x ys) = zAdd x.zset (sumEnvelopes ys)
  | [], _ => rfl
  | y :: ys, hfresh => by
    unfold insertSorted
    cases hxy : sdLtB x y with
    | true =>
      simp only [↓reduceIte]
      rfl
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      cases hyx : sdLtB y x with
      | true =>
        simp only [↓reduceIte]
        have hfresh' : x ∈ ys → False := fun hx => hfresh (List.Mem.tail y hx)
        dsimp only [sumEnvelopes]
        rw [sumEnvelopes_insertSorted_fresh x hfresh']
        rw [← zAdd_assoc, zAdd_comm y.zset x.zset, zAdd_assoc]
      | false =>
        have heq : x = y := by
          rcases sdLtB_trichotomy x y with h1 | h2 | h3
          · rw [hxy] at h1; cases h1
          · exact h2
          · rw [hyx] at h3; cases h3
        subst heq
        exact False.elim (hfresh (List.Mem.head ys))

theorem sumEnvelopes_mergeSorted_disjoint :
    ∀ {xs ys : List SealedDelta},
      StrictlySorted xs → EnvelopesDisjoint xs ys →
      sumEnvelopes (mergeSorted xs ys) = zAdd (sumEnvelopes xs) (sumEnvelopes ys)
  | [], ys, _, _ => by
    dsimp only [mergeSorted, sumEnvelopes]
    rw [zAdd_zero_left]
  | x :: xs, ys, ⟨hax, hsx⟩, hdisj => by
    dsimp only [mergeSorted, sumEnvelopes]
    have hfresh : x ∈ mergeSorted xs ys → False := by
      intro hx
      rcases (mem_mergeSorted xs ys x).mp hx with h1 | h2
      · have hlt := allGt_of_mem hax h1
        rw [sdLtB_irrefl x] at hlt
        cases hlt
      · exact hdisj x (List.Mem.head xs) h2
    have hsub : EnvelopesDisjoint xs ys := fun z hz1 hz2 => hdisj z (List.Mem.tail x hz1) hz2
    rw [sumEnvelopes_insertSorted_fresh x hfresh,
        sumEnvelopes_mergeSorted_disjoint hsx hsub,
        zAdd_assoc]

theorem materializeAll_epochJoin_disjoint (a b : EpochLattice)
    (hdisj : EnvelopesDisjoint a.envelopes b.envelopes) :
    materializeAll (epochJoin a b) = zAdd (materializeAll a) (materializeAll b) :=
  sumEnvelopes_mergeSorted_disjoint a.sorted hdisj

/-- Direct bridge to `ProllyMerge.zMerge3`: joining two concurrent branches derived
    from a shared base with disjoint branch envelopes equals the exact 3-way Z-set
    merge `ProllyMerge.zMerge3` (even when envelopes carry negative retractions!). -/
theorem epochJoin_matches_zMerge3_disjoint (base leftOnly rightOnly : EpochLattice)
    (hbl : EnvelopesDisjoint base.envelopes leftOnly.envelopes)
    (hbr : EnvelopesDisjoint base.envelopes rightOnly.envelopes)
    (hlr : EnvelopesDisjoint leftOnly.envelopes rightOnly.envelopes) :
    let left := epochJoin base leftOnly
    let right := epochJoin base rightOnly
    materializeAll (epochJoin left right) =
      zMerge3 (materializeAll base) (materializeAll left) (materializeAll right) := by
  intro left right
  have hJoinEq : epochJoin left right = epochJoin base (epochJoin leftOnly rightOnly) := by
    unfold left right
    rw [epochLattice_join_assoc base leftOnly (epochJoin base rightOnly)]
    rw [← epochLattice_join_assoc leftOnly base rightOnly]
    rw [epochLattice_join_comm leftOnly base]
    rw [epochLattice_join_assoc base leftOnly rightOnly]
    rw [← epochLattice_join_assoc base base (epochJoin leftOnly rightOnly)]
    rw [epochLattice_join_idem base]
  have hDisjB_LR : EnvelopesDisjoint base.envelopes (epochJoin leftOnly rightOnly).envelopes := by
    intro z hzb hzlr
    unfold epochJoin at hzlr
    dsimp only at hzlr
    rcases (mem_mergeSorted leftOnly.envelopes rightOnly.envelopes z).mp hzlr with hl | hr
    · exact hbl z hzb hl
    · exact hbr z hzb hr
  rw [hJoinEq, materializeAll_epochJoin_disjoint base (epochJoin leftOnly rightOnly) hDisjB_LR,
      materializeAll_epochJoin_disjoint leftOnly rightOnly hlr]
  have hL : materializeAll left = zAdd (materializeAll base) (materializeAll leftOnly) :=
    materializeAll_epochJoin_disjoint base leftOnly hbl
  have hR : materializeAll right = zAdd (materializeAll base) (materializeAll rightOnly) :=
    materializeAll_epochJoin_disjoint base rightOnly hbr
  rw [hL, hR]
  unfold zMerge3
  rw [zAdd_sub_cancel, zAdd_sub_cancel]

/-- Coordination mode for each stratum in a stratified Datalog / dataflow program. -/
inductive StratumMode where
  | coordFree
  | barrierSealed
  deriving DecidableEq

/-- A stratified query operator classified by whether it uses negation, aggregation,
    or retraction. -/
structure Stratum where
  id : Nat
  hasNegation : Bool
  hasAggregation : Bool
  hasRetraction : Bool
  eval : ZSet Nat → ZSet Nat

/-- Complete-CALM stratum classifier: any negation, aggregation, or retraction
    requires an epoch watermark barrier; pure positive monotone strata elide
    coordination completely (`coordFree`). -/
def stratumMode (s : Stratum) : StratumMode :=
  if s.hasNegation || s.hasAggregation || s.hasRetraction then
    .barrierSealed
  else
    .coordFree

/-- CALM soundness obligation: `coordFree` strata have `CalmZSet.Monotone` semantics. -/
def StratumSound (s : Stratum) : Prop :=
  stratumMode s = .coordFree → CalmZSet.Monotone s.eval

/-- Per-stratum evaluator at target epoch `e`:
    - `coordFree` strata materialize immediately without waiting for `watermark`.
    - `barrierSealed` strata block (`none`) until `e ≤ lat.watermark`, then
      deterministically materialize epochs `≤ e`. -/
def evalStratumAt (s : Stratum) (lat : EpochLattice) (e : Nat) : Option (ZSet Nat) :=
  match stratumMode s with
  | .coordFree => some (s.eval (materializeAll lat))
  | .barrierSealed =>
    if e ≤ lat.watermark then
      some (s.eval (materializeEpochUpTo lat e))
    else
      none

/-- Set-equivalence of two network delivery streams (subsumes every permutation AND
    arbitrary at-least-once duplicate retransmissions). -/
def SameEnvelopes (xs ys : List SealedDelta) : Prop :=
  ∀ z, z ∈ xs ↔ z ∈ ys

/-- Per-Stratum CALM Coordination-Free Confluence:
    For any `coordFree` stratum `s`, delivering the same envelopes in ANY permutation
    (even with duplicate retransmissions and arbitrary unsealed watermarks `w1, w2`),
    materializes the exact same output WITHOUT waiting for any watermark barrier! -/
theorem coordFree_stratum_confluent (s : Stratum) (hMode : stratumMode s = .coordFree)
    (msgs1 msgs2 : List SealedDelta) (hSame : SameEnvelopes msgs1 msgs2)
    (w1 w2 e : Nat) :
    evalStratumAt s (deliverAll (emptyLatticeAt w1) msgs1) e =
    evalStratumAt s (deliverAll (emptyLatticeAt w2) msgs2) e := by
  unfold evalStratumAt
  rw [hMode]
  apply congrArg (fun z => some (s.eval z))
  unfold materializeAll
  apply congrArg sumEnvelopes
  apply strictlySorted_eq_of_mem_iff
    (deliverAll (emptyLatticeAt w1) msgs1).sorted
    (deliverAll (emptyLatticeAt w2) msgs2).sorted
  intro z
  rw [mem_deliverAll, mem_deliverAll]
  unfold emptyLatticeAt
  dsimp only
  constructor
  · intro h
    cases h with
    | inl h0 => cases h0
    | inr h1 => exact Or.inr ((hSame z).mp h1)
  · intro h
    cases h with
    | inl h0 => cases h0
    | inr h1 => exact Or.inr ((hSame z).mpr h1)

/-- Explicit `List.Perm` specialization of `coordFree_stratum_confluent`:
    delivering envelopes in ANY permutation produces the exact same output
    without waiting for a watermark barrier. -/
theorem coordFree_stratum_confluent_perm (s : Stratum) (hMode : stratumMode s = .coordFree)
    (msgs1 msgs2 : List SealedDelta) (hPerm : List.Perm msgs1 msgs2)
    (w1 w2 e : Nat) :
    evalStratumAt s (deliverAll (emptyLatticeAt w1) msgs1) e =
    evalStratumAt s (deliverAll (emptyLatticeAt w2) msgs2) e :=
  coordFree_stratum_confluent s hMode msgs1 msgs2 (fun _ => hPerm.mem_iff) w1 w2 e

/-- Positivity predicate for sparse Z-set deltas. -/
def AllPosEnvelopes (xs : List SealedDelta) : Prop :=
  ∀ sd, sd ∈ xs → IsPos sd.zset

private theorem sumEnvelopes_isPos :
    ∀ {xs : List SealedDelta}, AllPosEnvelopes xs → IsPos (sumEnvelopes xs)
  | [], _ => fun _ => Int.le_refl 0
  | sd :: rest, hpos => by
    unfold sumEnvelopes
    exact zAdd_isPos (hpos sd (List.Mem.head rest))
      (sumEnvelopes_isPos (fun x hx => hpos x (List.Mem.tail sd hx)))

private theorem zLe_sumEnvelopes_sublist :
    ∀ {xs ys : List SealedDelta},
      StrictlySorted xs → StrictlySorted ys →
      (∀ z, z ∈ xs → z ∈ ys) → AllPosEnvelopes ys →
      zLe (sumEnvelopes xs) (sumEnvelopes ys)
  | [], ys, _, _, _, hpos => fun k => sumEnvelopes_isPos hpos k
  | x :: _, [], _, _, hsub, _ => by
    have h := hsub x (List.Mem.head _)
    cases h
  | x :: xs, y :: ys, ⟨hax, hsx⟩, ⟨hay, hsy⟩, hsub, hpos => by
    have hx_in : x ∈ y :: ys := hsub x (List.Mem.head xs)
    cases hx_in with
    | head =>
      have hsub' : ∀ z, z ∈ xs → z ∈ ys := by
        intro z hz
        have hzy : z ∈ x :: ys := hsub z (List.Mem.tail x hz)
        cases hzy with
        | head =>
          have hlt := allGt_of_mem hax hz
          rw [sdLtB_irrefl x] at hlt
          cases hlt
        | tail _ h => exact h
      have ih := zLe_sumEnvelopes_sublist hsx hsy hsub'
        (fun z hz => hpos z (List.Mem.tail x hz))
      intro k
      have hk := ih k
      have h1 : sumEnvelopes (x :: xs) k = x.zset k + sumEnvelopes xs k := rfl
      have h2 : sumEnvelopes (x :: ys) k = x.zset k + sumEnvelopes ys k := rfl
      omega
    | tail _ hx_ys =>
      have hyx : sdLtB y x = true := allGt_of_mem hay hx_ys
      have hsub' : ∀ z, z ∈ x :: xs → z ∈ ys := by
        intro z hz
        have hzy : z ∈ y :: ys := hsub z hz
        cases hzy with
        | head =>
          cases hz with
          | head =>
            rw [sdLtB_irrefl x] at hyx
            cases hyx
          | tail _ hz_xs =>
            exact False.elim (sdLtB_asym hyx (allGt_of_mem hax hz_xs))
        | tail _ h => exact h
      have hxsSorted : StrictlySorted (x :: xs) := ⟨hax, hsx⟩
      have ih := zLe_sumEnvelopes_sublist hxsSorted hsy hsub'
        (fun z hz => hpos z (List.Mem.tail y hz))
      have hyPos : IsPos y.zset := hpos y (List.Mem.head ys)
      intro k
      have hk1 := ih k
      have hk2 := hyPos k
      have h2 : sumEnvelopes (y :: ys) k = y.zset k + sumEnvelopes ys k := rfl
      omega

/-- CALM Retraction-Free Streaming for `coordFree` Strata:
    For any sound `coordFree` stratum and any positive envelope stream, emitting
    after receiving ANY prefix/subset `sub` produces a monotone lower bound (`zLe`)
    of the final materialized output — zero emitted facts ever need retraction! -/
theorem coordFree_prefix_no_retraction (s : Stratum)
    (hSound : StratumSound s) (hMode : stratumMode s = .coordFree)
    (sub full : List SealedDelta)
    (hSub : ∀ z, z ∈ sub → z ∈ full)
    (hPos : AllPosEnvelopes full) (w1 w2 : Nat) :
    zLe (s.eval (materializeAll (deliverAll (emptyLatticeAt w1) sub)))
        (s.eval (materializeAll (deliverAll (emptyLatticeAt w2) full))) := by
  apply hSound hMode
  unfold materializeAll
  apply zLe_sumEnvelopes_sublist
    (deliverAll (emptyLatticeAt w1) sub).sorted
    (deliverAll (emptyLatticeAt w2) full).sorted
  · intro z hz
    rw [mem_deliverAll] at hz ⊢
    unfold emptyLatticeAt at hz ⊢
    dsimp only at hz ⊢
    cases hz with
    | inl h0 => cases h0
    | inr h1 => exact Or.inr (hSub z h1)
  · intro z hz
    rw [mem_deliverAll] at hz
    unfold emptyLatticeAt at hz
    dsimp only at hz
    cases hz with
    | inl h0 => cases h0
    | inr h1 => exact hPos z h1

/-- Epoch Completeness Invariant at watermark `e`:
    A replica's watermark has advanced to `≥ e` only after it has received every
    envelope with `epoch ≤ e` from the authoritative epoch stream `allMsgs`
    (envelopes with `epoch > e` may differ arbitrarily across replicas!). -/
def WatermarkComplete (allMsgs : List SealedDelta) (lat : EpochLattice) (e : Nat) : Prop :=
  e ≤ lat.watermark ∧
  ∀ sd, sd.epoch ≤ e → (sd ∈ lat.envelopes ↔ sd ∈ allMsgs)

/-- Barrier-Sealed Determinism at Watermark:
    For ANY `barrierSealed` stratum (including negation, aggregation, and negative
    Z-set retractions), once two replicas both satisfy `WatermarkComplete allMsgs lat e`
    (regardless of delivery order, duplicates, different watermarks `≥ e`, or arbitrary
    divergent unsealed future envelopes with `epoch > e`), `evalStratumAt s lat e`
    returns the EXACT SAME `some z` on both replicas! -/
theorem sealed_stratum_deterministic_at_watermark (s : Stratum)
    (hMode : stratumMode s = .barrierSealed)
    (allMsgs : List SealedDelta) (lat1 lat2 : EpochLattice) (e : Nat)
    (hC1 : WatermarkComplete allMsgs lat1 e)
    (hC2 : WatermarkComplete allMsgs lat2 e) :
    evalStratumAt s lat1 e = evalStratumAt s lat2 e ∧
    evalStratumAt s lat1 e = some (s.eval (materializeEpochUpTo lat1 e)) := by
  unfold evalStratumAt
  rw [hMode, if_pos hC1.1, if_pos hC2.1]
  refine ⟨?_, rfl⟩
  apply congrArg (fun z => some (s.eval z))
  unfold materializeEpochUpTo
  apply congrArg sumEnvelopes
  apply strictlySorted_eq_of_mem_iff
    (strictlySorted_filterEpoch e lat1.sorted)
    (strictlySorted_filterEpoch e lat2.sorted)
  intro z
  rw [mem_filterEpoch, mem_filterEpoch]
  constructor
  · intro ⟨hz1, hle⟩
    exact ⟨(hC2.2 z hle).mpr ((hC1.2 z hle).mp hz1), hle⟩
  · intro ⟨hz2, hle⟩
    exact ⟨(hC1.2 z hle).mpr ((hC2.2 z hle).mp hz2), hle⟩

/-- Before `watermark` reaches `e`, a `barrierSealed` stratum refuses premature emission. -/
theorem sealed_stratum_blocks_before_watermark (s : Stratum)
    (hMode : stratumMode s = .barrierSealed)
    (lat : EpochLattice) (e : Nat) (hUnsealed : lat.watermark < e) :
    evalStratumAt s lat e = none := by
  unfold evalStratumAt
  rw [hMode, if_neg (Nat.not_le.mpr hUnsealed)]

/-! ## 2. RAMP-Fast Read-Atomic Multi-Partition / Multi-Branch Visibility -/

abbrev Key := Nat
abbrev RVal := Nat

/-- Constructive membership check on `List Key` (avoids `BEq` / `Classical.choice`). -/
def keyIn (k : Key) : List Key → Bool
  | [] => false
  | x :: xs => if x = k then true else keyIn k xs

theorem keyIn_iff_mem (k : Key) : ∀ xs : List Key, keyIn k xs = true ↔ k ∈ xs
  | [] => by
    unfold keyIn
    constructor
    · intro h; cases h
    · intro h; cases h
  | x :: xs => by
    unfold keyIn
    cases Nat.decEq x k with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl]
      exact ⟨fun _ => List.Mem.head xs, fun _ => rfl⟩
    | isFalse hne =>
      rw [if_neg hne, keyIn_iff_mem k xs]
      constructor
      · intro h; exact List.Mem.tail x h
      · intro h
        cases h with
        | head => exact False.elim (hne rfl)
        | tail _ h' => exact h'

/-- Multi-partition key-value transaction carrying sibling key dependency metadata `deps`. -/
structure Tx where
  ts : Nat
  writes : List (Key × RVal)
  deps : List Key
  deriving DecidableEq

/-- Version stored at a partition: value, commit timestamp, and sibling key metadata `md`. -/
structure Version where
  val : RVal
  ts : Nat
  md : List Key
  deriving DecidableEq

/-- Multi-partition / multi-branch RAMP-Fast storage state:
    - `versions k t`: prepared or committed version of key `k` at timestamp `t`.
    - `latest k`: highest committed version currently visible at partition `k`. -/
structure RampStore where
  versions : Key → Nat → Option Version
  latest : Key → Version

/-- Initial empty RAMP store: every key has genesis version `(val = 0, ts = 0, md = [])`. -/
def genesisVersion : Version := ⟨0, 0, []⟩

def emptyRampStore : RampStore where
  versions := fun _ t => if t = 0 then some genesisVersion else none
  latest := fun _ => genesisVersion

/-- Well-formedness invariant maintained by RAMP-Fast's 2-phase write protocol:
    1. Every `latest k` is stored in `versions k (latest k).ts`.
    2. Every stored version at `(k, t)` has matching timestamp `v.ts = t`.
    3. Transaction metadata consistency: all versions written under the same unique
       transaction timestamp `t` carry identical sibling dependency metadata `md`.
    4. Prepare-Before-Commit: whenever any partition exposes a committed version `latest k1`
       whose sibling metadata lists `k2`, version `(latest k1).ts` is ALREADY prepared
       in `versions k2` (available for Round-2 fetch!). -/
structure RampWellFormed (store : RampStore) : Prop where
  latest_stored : ∀ k, store.versions k (store.latest k).ts = some (store.latest k)
  version_ts_match : ∀ k t v, store.versions k t = some v → v.ts = t
  same_tx_same_md :
    ∀ k1 k2 t v1 v2,
      store.versions k1 t = some v1 → store.versions k2 t = some v2 → v1.md = v2.md
  prepare_before_commit :
    ∀ k1 k2, k2 ∈ (store.latest k1).md →
      ∃ v2, store.versions k2 (store.latest k1).ts = some v2

theorem emptyRampStore_wf : RampWellFormed emptyRampStore where
  latest_stored := fun _ => rfl
  version_ts_match := fun _ t v h => by
    unfold emptyRampStore at h
    dsimp only at h
    cases Nat.decEq t 0 with
    | isTrue h0 =>
      subst h0
      rw [if_pos rfl] at h
      cases h
      rfl
    | isFalse hne =>
      rw [if_neg hne] at h
      cases h
  same_tx_same_md := fun _ _ t v1 v2 h1 h2 => by
    unfold emptyRampStore at h1 h2
    dsimp only at h1 h2
    cases Nat.decEq t 0 with
    | isTrue h0 =>
      subst h0
      rw [if_pos rfl] at h1 h2
      cases h1; cases h2
      rfl
    | isFalse hne =>
      rw [if_neg hne] at h1
      cases h1
  prepare_before_commit := fun _ _ h => by cases h

/-- Lookup written value for key `k` in a transaction's write set. -/
def txLookup (k : Key) : List (Key × RVal) → Option RVal
  | [] => none
  | (k', v) :: rest => if k' = k then some v else txLookup k rest

theorem txLookup_some_iff_keyIn_keys (k : Key) :
    ∀ ws : List (Key × RVal),
      (∃ v, txLookup k ws = some v) ↔ k ∈ ws.map Prod.fst
  | [] => by
    unfold txLookup
    constructor
    · rintro ⟨_, h⟩; cases h
    · intro h; cases h
  | (k', v) :: rest => by
    unfold txLookup
    dsimp only [List.map_cons]
    cases Nat.decEq k' k with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl]
      exact ⟨fun _ => List.Mem.head _, fun _ => ⟨v, rfl⟩⟩
    | isFalse hne =>
      rw [if_neg hne, txLookup_some_iff_keyIn_keys k rest]
      constructor
      · intro h; exact List.Mem.tail k' h
      · intro h
        cases h with
        | head => exact False.elim (hne rfl)
        | tail _ h' => exact h'

/-- RAMP-Fast Phase 1 (`PREPARE`): writes all `(k, val, tx.ts, tx.deps)` across all
    participating partitions without advancing `latest`. -/
def txPrepare (store : RampStore) (tx : Tx) : RampStore where
  versions := fun k t =>
    if t = tx.ts then
      match txLookup k tx.writes with
      | some v => some ⟨v, tx.ts, tx.deps⟩
      | none => store.versions k t
    else
      store.versions k t
  latest := store.latest

/-- RAMP-Fast Phase 2 (`COMMIT` at single partition `k`): advances `latest k` to `tx`'s
    prepared version if `tx.ts > (store.latest k).ts` (models asynchronous per-partition
    commit arrival, including mid-flight partial commits!). -/
def txCommitKey (store : RampStore) (k : Key) (t : Nat) : RampStore where
  versions := store.versions
  latest := fun k' =>
    if k' = k then
      match store.versions k t with
      | some v => if (store.latest k).ts < t then v else store.latest k
      | none => store.latest k
    else
      store.latest k'

/-- Validity of a transaction's dependency metadata: every key in `tx.deps` is written
    by `tx` (so Phase 1 prepares a version for every sibling key). -/
def TxValid (tx : Tx) : Prop :=
  ∀ k, k ∈ tx.deps → k ∈ tx.writes.map Prod.fst

/-- `txPrepare` preserves `RampWellFormed` whenever `tx.ts` is fresh (strictly newer than
    all committed timestamps and unused in `store.versions`). -/
theorem txPrepare_preserves_wf (store : RampStore) (tx : Tx)
    (hWF : RampWellFormed store)
    (hFresh : ∀ k, (store.latest k).ts < tx.ts)
    (hUnused : ∀ k, store.versions k tx.ts = none) :
    RampWellFormed (txPrepare store tx) where
  latest_stored := fun k => by
    unfold txPrepare
    dsimp only
    rw [if_neg (Nat.ne_of_lt (hFresh k))]
    exact hWF.latest_stored k
  version_ts_match := fun k t v h => by
    unfold txPrepare at h
    dsimp only at h
    cases Nat.decEq t tx.ts with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl] at h
      cases hlk : txLookup k tx.writes with
      | some val =>
        rw [hlk] at h
        cases h
        rfl
      | none =>
        rw [hlk] at h
        exact hWF.version_ts_match k tx.ts v h
    | isFalse hne =>
      rw [if_neg hne] at h
      exact hWF.version_ts_match k t v h
  same_tx_same_md := fun k1 k2 t v1 v2 h1 h2 => by
    unfold txPrepare at h1 h2
    dsimp only at h1 h2
    cases Nat.decEq t tx.ts with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl] at h1 h2
      cases hlk1 : txLookup k1 tx.writes with
      | none =>
        rw [hlk1, hUnused k1] at h1
        cases h1
      | some val1 =>
        rw [hlk1] at h1
        cases h1
        cases hlk2 : txLookup k2 tx.writes with
        | none =>
          rw [hlk2, hUnused k2] at h2
          cases h2
        | some val2 =>
          rw [hlk2] at h2
          cases h2
          rfl
    | isFalse hne =>
      rw [if_neg hne] at h1 h2
      exact hWF.same_tx_same_md k1 k2 t v1 v2 h1 h2
  prepare_before_commit := fun k1 k2 hmem => by
    unfold txPrepare
    dsimp only
    rw [if_neg (Nat.ne_of_lt (hFresh k1))]
    exact hWF.prepare_before_commit k1 k2 hmem

/-- `txCommitKey` at a single partition `k` preserves `RampWellFormed` whenever the
    prepared version at `(k, t)` already has all sibling keys prepared in `store.versions`
    (guaranteed after Phase 1 `txPrepare`!). -/
theorem txCommitKey_preserves_wf (store : RampStore) (k : Key) (t : Nat)
    (hWF : RampWellFormed store)
    (hPrepared : ∀ v, store.versions k t = some v →
      ∀ k2, k2 ∈ v.md → ∃ v2, store.versions k2 t = some v2) :
    RampWellFormed (txCommitKey store k t) where
  latest_stored := fun k' => by
    unfold txCommitKey
    dsimp only
    cases Nat.decEq k' k with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl]
      cases hv : store.versions k' t with
      | none => exact hWF.latest_stored k'
      | some v =>
        dsimp only
        cases Nat.lt_or_ge (store.latest k').ts t with
        | inl hlt =>
          rw [if_pos hlt]
          have hts : v.ts = t := hWF.version_ts_match k' t v hv
          rw [hts]
          exact hv
        | inr hge =>
          rw [if_neg (Nat.not_lt.mpr hge)]
          exact hWF.latest_stored k'
    | isFalse hne =>
      rw [if_neg hne]
      exact hWF.latest_stored k'
  version_ts_match := hWF.version_ts_match
  same_tx_same_md := hWF.same_tx_same_md
  prepare_before_commit := fun k1 k2 hmem => by
    unfold txCommitKey at hmem ⊢
    dsimp only at hmem ⊢
    cases Nat.decEq k1 k with
    | isTrue heq =>
      subst heq
      rw [if_pos rfl] at hmem ⊢
      cases hv : store.versions k1 t with
      | none =>
        rw [hv] at hmem
        exact hWF.prepare_before_commit k1 k2 hmem
      | some v =>
        rw [hv] at hmem
        dsimp only at hmem ⊢
        cases Nat.lt_or_ge (store.latest k1).ts t with
        | inl hlt =>
          rw [if_pos hlt] at hmem ⊢
          have hts : v.ts = t := hWF.version_ts_match k1 t v hv
          rw [hts]
          exact hPrepared v hv k2 hmem
        | inr hge =>
          rw [if_neg (Nat.not_lt.mpr hge)] at hmem ⊢
          exact hWF.prepare_before_commit k1 k2 hmem
    | isFalse hne =>
      rw [if_neg hne] at hmem ⊢
      exact hWF.prepare_before_commit k1 k2 hmem

/-- `txPrepare` guarantees that every sibling key in `tx.deps` is prepared at `tx.ts`,
    satisfying `txCommitKey_preserves_wf`'s `hPrepared` precondition! -/
theorem txPrepare_all_deps_prepared (store : RampStore) (tx : Tx)
    (hValid : TxValid tx) (k : Key) (v : Version)
    (hNew : (txPrepare store tx).versions k tx.ts = some v)
    (hInTx : k ∈ tx.writes.map Prod.fst) :
    ∀ k2, k2 ∈ v.md → ∃ v2, (txPrepare store tx).versions k2 tx.ts = some v2 := by
  unfold txPrepare at hNew
  dsimp only at hNew
  rw [if_pos rfl] at hNew
  rcases (txLookup_some_iff_keyIn_keys k tx.writes).mpr hInTx with ⟨val, hlk⟩
  rw [hlk] at hNew
  cases hNew
  intro k2 hk2
  rcases (txLookup_some_iff_keyIn_keys k2 tx.writes).mpr (hValid k2 hk2) with ⟨val2, hlk2⟩
  refine ⟨⟨val2, tx.ts, tx.deps⟩, ?_⟩
  unfold txPrepare
  dsimp only
  rw [if_pos rfl, hlk2]

/-- RAMP-Fast Round-1 maximum dependency timestamp computation:
    `vLatest(k) = max { ts_j | k ∈ md_j }` across all Round-1 responses. -/
def maxDepTs (k : Key) : List Version → Nat
  | [] => 0
  | v :: vs =>
    let rest := maxDepTs k vs
    if keyIn k v.md then max v.ts rest else rest

def vLatest (store : RampStore) (readSet : List Key) (k : Key) : Nat :=
  maxDepTs k (readSet.map store.latest)

/-- Whether key `k` requires a Round-2 exact-timestamp fetch. -/
def needsRound2Key (store : RampStore) (readSet : List Key) (k : Key) : Bool :=
  decide ((store.latest k).ts < vLatest store readSet k)

/-- Keys in `readSet` that trigger a Round-2 fetch (empty on the 1-RTT fast path!). -/
def round2FetchKeys (store : RampStore) (readSet : List Key) : List Key :=
  readSet.filter (needsRound2Key store readSet)

/-- RAMP-Fast 2-round read for a single key `k` within `readSet`. -/
def rampReadKey (store : RampStore) (readSet : List Key) (k : Key) : Version :=
  let r1 := store.latest k
  let vl := vLatest store readSet k
  if r1.ts < vl then
    match store.versions k vl with
    | some v2 => v2
    | none => r1
  else
    r1

/-- RAMP-Fast multi-partition / multi-branch read protocol. -/
def rampRead (store : RampStore) (readSet : List Key) : List (Key × Version) :=
  readSet.map (fun k => (k, rampReadKey store readSet k))

theorem maxDepTs_ge_of_mem (k : Key) :
    ∀ {vs : List Version} {v : Version},
      v ∈ vs → k ∈ v.md → v.ts ≤ maxDepTs k vs
  | [], _, hv, _ => by cases hv
  | hd :: tl, v, hv, hmd => by
    unfold maxDepTs
    cases hv with
    | head =>
      have hin : keyIn k hd.md = true := (keyIn_iff_mem k hd.md).mpr hmd
      rw [if_pos hin]
      exact Nat.le_max_left hd.ts (maxDepTs k tl)
    | tail _ hmem =>
      have ih := maxDepTs_ge_of_mem k hmem hmd
      cases keyIn k hd.md with
      | true =>
        simp only [↓reduceIte]
        exact Nat.le_trans ih (Nat.le_max_right hd.ts (maxDepTs k tl))
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        exact ih

theorem maxDepTs_witness (k : Key) :
    ∀ (vs : List Version),
      maxDepTs k vs = 0 ∨ ∃ v, v ∈ vs ∧ v.ts = maxDepTs k vs ∧ k ∈ v.md
  | [] => Or.inl rfl
  | hd :: tl => by
    unfold maxDepTs
    cases hin : keyIn k hd.md with
    | true =>
      simp only [↓reduceIte]
      have hmd : k ∈ hd.md := (keyIn_iff_mem k hd.md).mp hin
      cases Nat.le_total (maxDepTs k tl) hd.ts with
      | inl hle =>
        have hmax : max hd.ts (maxDepTs k tl) = hd.ts := Nat.max_eq_left hle
        rw [hmax]
        exact Or.inr ⟨hd, List.Mem.head tl, rfl, hmd⟩
      | inr hle =>
        have hmax : max hd.ts (maxDepTs k tl) = maxDepTs k tl := Nat.max_eq_right hle
        rw [hmax]
        rcases maxDepTs_witness k tl with h0 | ⟨v, hmem, hts, hvmd⟩
        · exact Or.inl h0
        · exact Or.inr ⟨v, List.Mem.tail hd hmem, hts, hvmd⟩
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      rcases maxDepTs_witness k tl with h0 | ⟨v, hmem, hts, hvmd⟩
      · exact Or.inl h0
      · exact Or.inr ⟨v, List.Mem.tail hd hmem, hts, hvmd⟩

theorem maxDepTs_le_of_all (k : Key) (bound : Nat) :
    ∀ {vs : List Version},
      (∀ v, v ∈ vs → k ∈ v.md → v.ts ≤ bound) → maxDepTs k vs ≤ bound
  | [], _ => Nat.zero_le bound
  | hd :: tl, hall => by
    unfold maxDepTs
    have ih := maxDepTs_le_of_all k bound (fun v hv => hall v (List.Mem.tail hd hv))
    cases hin : keyIn k hd.md with
    | true =>
      simp only [↓reduceIte]
      have hhd := hall hd (List.Mem.head tl) ((keyIn_iff_mem k hd.md).mp hin)
      cases Nat.le_total (maxDepTs k tl) hd.ts with
      | inl hle =>
        have hmax : max hd.ts (maxDepTs k tl) = hd.ts := Nat.max_eq_left hle
        rw [hmax]; exact hhd
      | inr hle =>
        have hmax : max hd.ts (maxDepTs k tl) = maxDepTs k tl := Nat.max_eq_right hle
        rw [hmax]; exact ih
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      exact ih

private theorem mem_map_latest {store : RampStore} {v : Version} :
    ∀ {ks : List Key}, v ∈ ks.map store.latest → ∃ k, k ∈ ks ∧ store.latest k = v
  | [], h => by cases h
  | k :: ks, h => by
    dsimp only [List.map_cons] at h
    cases h with
    | head => exact ⟨k, List.Mem.head ks, rfl⟩
    | tail _ hrest =>
      obtain ⟨k', hk', heq⟩ := mem_map_latest hrest
      exact ⟨k', List.Mem.tail k hk', heq⟩

private theorem mem_map_latest_intro {store : RampStore} {k : Key} :
    ∀ {ks : List Key}, k ∈ ks → store.latest k ∈ ks.map store.latest
  | [], h => by cases h
  | _ :: _, h => by
    dsimp only [List.map_cons]
    cases h with
    | head => exact List.Mem.head _
    | tail _ hrest => exact List.Mem.tail _ (mem_map_latest_intro hrest)

/-- Round-2 Monotonicity: RAMP-Fast Round 2 NEVER returns an older version than Round 1. -/
theorem rampReadKey_ge_round1 (store : RampStore) (readSet : List Key) (k : Key)
    (hWF : RampWellFormed store) :
    (store.latest k).ts ≤ (rampReadKey store readSet k).ts := by
  unfold rampReadKey
  dsimp only
  cases Nat.lt_or_ge (store.latest k).ts (vLatest store readSet k) with
  | inl hlt =>
    rw [if_pos hlt]
    cases hv : store.versions k (vLatest store readSet k) with
    | none => exact Nat.le_refl _
    | some v2 =>
      have hts := hWF.version_ts_match k (vLatest store readSet k) v2 hv
      rw [hts]
      exact Nat.le_of_lt hlt
  | inr hge =>
    rw [if_neg (Nat.not_lt.mpr hge)]
    exact Nat.le_refl _

/-- Core RAMP-Fast Upgrade Lemma: for any key `k`, `rampReadKey` returns a version with
    timestamp at least `vLatest store readSet k` (whenever `RampWellFormed store`). -/
theorem rampReadKey_ge_vLatest (store : RampStore) (readSet : List Key) (k : Key)
    (hWF : RampWellFormed store) :
    vLatest store readSet k ≤ (rampReadKey store readSet k).ts := by
  unfold rampReadKey
  dsimp only
  cases Nat.lt_or_ge (store.latest k).ts (vLatest store readSet k) with
  | inl hlt =>
    rw [if_pos hlt]
    rcases maxDepTs_witness k (readSet.map store.latest) with h0 | ⟨v, hvMem, hvTs, hvMd⟩
    · unfold vLatest at hlt
      rw [h0] at hlt
      exact False.elim (Nat.not_lt_zero _ hlt)
    · obtain ⟨kStar, _, hkStar⟩ := mem_map_latest hvMem
      have hmd' : k ∈ (store.latest kStar).md := hkStar.symm ▸ hvMd
      have hts' : (store.latest kStar).ts = vLatest store readSet k := by
        unfold vLatest
        rw [hkStar]
        exact hvTs
      obtain ⟨v2, hv2⟩ := hWF.prepare_before_commit kStar k hmd'
      rw [hts'] at hv2
      rw [hv2]
      have hv2ts := hWF.version_ts_match k (vLatest store readSet k) v2 hv2
      rw [hv2ts]
      exact Nat.le_refl _
  | inr hge =>
    rw [if_neg (Nat.not_lt.mpr hge)]
    exact hge

/-- Unconditional Output-to-Output RAMP-Fast Read Atomicity (`ramp_read_atomic_output`):
    For EVERY pair of keys `k1, k2 ∈ readSet`, regardless of whether `rampRead` obtained
    `k1`'s version in Round 1 OR via Round-2 upgrade, if `k2` is in that version's sibling
    transaction metadata `md`, then `rampRead` NEVER returns a version of `k2` strictly
    older than `k1`'s returned timestamp! -/
theorem ramp_read_atomic_output (store : RampStore) (hWF : RampWellFormed store)
    (readSet : List Key) (k1 k2 : Key)
    (hk1 : k1 ∈ readSet) (_hk2 : k2 ∈ readSet)
    (hDep : k2 ∈ (rampReadKey store readSet k1).md) :
    (rampReadKey store readSet k1).ts ≤ (rampReadKey store readSet k2).ts := by
  have hK2 : vLatest store readSet k2 ≤ (rampReadKey store readSet k2).ts :=
    rampReadKey_ge_vLatest store readSet k2 hWF
  have hK1 : (rampReadKey store readSet k1).ts ≤ vLatest store readSet k2 := by
    unfold rampReadKey at hDep ⊢
    dsimp only at hDep ⊢
    cases Nat.lt_or_ge (store.latest k1).ts (vLatest store readSet k1) with
    | inl hlt =>
      rw [if_pos hlt] at hDep ⊢
      rcases maxDepTs_witness k1 (readSet.map store.latest) with h0 | ⟨vStar, hvMem, hvTs, _⟩
      · unfold vLatest at hlt
        rw [h0] at hlt
        exact False.elim (Nat.not_lt_zero _ hlt)
      · obtain ⟨kStar, hkStarMem, hkStarEq⟩ := mem_map_latest hvMem
        have htsStar : (store.latest kStar).ts = vLatest store readSet k1 := by
          unfold vLatest
          rw [hkStarEq]
          exact hvTs
        cases hv1 : store.versions k1 (vLatest store readSet k1) with
        | none =>
          rw [hv1] at hDep
          dsimp only at hDep ⊢
          unfold vLatest
          exact maxDepTs_ge_of_mem k2 (mem_map_latest_intro hk1) hDep
        | some v1 =>
          rw [hv1] at hDep
          dsimp only at hDep ⊢
          have hv1ts : v1.ts = vLatest store readSet k1 :=
            hWF.version_ts_match k1 (vLatest store readSet k1) v1 hv1
          have hStarStored : store.versions kStar (vLatest store readSet k1) = some (store.latest kStar) := by
            rw [← htsStar]
            exact hWF.latest_stored kStar
          have hMdEq : v1.md = (store.latest kStar).md :=
            hWF.same_tx_same_md k1 kStar (vLatest store readSet k1) v1 (store.latest kStar) hv1 hStarStored
          have hk2InStar : k2 ∈ (store.latest kStar).md := hMdEq ▸ hDep
          rw [hv1ts, ← htsStar]
          unfold vLatest
          exact maxDepTs_ge_of_mem k2 (mem_map_latest_intro hkStarMem) hk2InStar
    | inr hge =>
      rw [if_neg (Nat.not_lt.mpr hge)] at hDep ⊢
      unfold vLatest
      exact maxDepTs_ge_of_mem k2 (mem_map_latest_intro hk1) hDep
  exact Nat.le_trans hK1 hK2

/-- RAMP-Fast Read Atomicity Theorem (`ramp_read_atomic`):
    For EVERY multi-key transaction `T` with `{k1, k2} ⊆ readSet` and `k2 ∈ T.deps`,
    in any `RampWellFormed` store:
      1. If `rampRead` observes `T`'s write to `k1` (even while `T`'s commit to `k2`
         is still in flight!), OR
      2. If `T` has already committed `k2` (`T.ts ≤ (store.latest k2).ts`, e.g. even
         after an unrelated newer transaction overwrites `k1`), OR
      3. If `k1` carries a newer overwrite (`T.ts ≤ (store.latest k1).ts`) that also
         covers sibling key `k2 ∈ (store.latest k1).md`,
    then `rampRead` NEVER returns a version of `k2` strictly older than `T.ts`
    (`T.ts ≤ (rampReadKey store readSet k2).ts`) — zero fractured reads! -/
theorem ramp_read_atomic (store : RampStore) (hWF : RampWellFormed store)
    (T : Tx) (readSet : List Key) (k1 k2 : Key)
    (hk1 : k1 ∈ readSet) (_hk2 : k2 ∈ readSet) (hDep : k2 ∈ T.deps)
    (hObs :
      ((store.latest k1).ts = T.ts ∧ (store.latest k1).md = T.deps) ∨
      (T.ts ≤ (store.latest k2).ts) ∨
      (T.ts ≤ (store.latest k1).ts ∧ k2 ∈ (store.latest k1).md)) :
    T.ts ≤ (rampReadKey store readSet k2).ts := by
  rcases hObs with ⟨hts1, hmd1⟩ | hComm2 | ⟨hts1, hmd1⟩
  · have hvl : T.ts ≤ vLatest store readSet k2 := by
      unfold vLatest
      rw [← hts1]
      exact maxDepTs_ge_of_mem k2 (mem_map_latest_intro hk1) (hmd1.symm ▸ hDep)
    exact Nat.le_trans hvl (rampReadKey_ge_vLatest store readSet k2 hWF)
  · exact Nat.le_trans hComm2 (rampReadKey_ge_round1 store readSet k2 hWF)
  · have hvl : (store.latest k1).ts ≤ vLatest store readSet k2 := by
      unfold vLatest
      exact maxDepTs_ge_of_mem k2 (mem_map_latest_intro hk1) hmd1
    exact Nat.le_trans hts1 (Nat.le_trans hvl (rampReadKey_ge_vLatest store readSet k2 hWF))

/-- Condition characterizing a quiescent read window with no partially-committed
    concurrent transaction overlapping `readSet`. -/
def NoPartialOverlap (store : RampStore) (readSet : List Key) : Prop :=
  ∀ k1, k1 ∈ readSet → ∀ k2, k2 ∈ readSet →
    k2 ∈ (store.latest k1).md → (store.latest k1).ts ≤ (store.latest k2).ts

private theorem filter_eq_nil_of_all_false {α : Type} (p : α → Bool) :
    ∀ {xs : List α}, (∀ x, x ∈ xs → p x = false) → xs.filter p = []
  | [], _ => rfl
  | x :: xs, hall => by
    simp only [List.filter_cons, hall x (List.Mem.head xs)]
    exact filter_eq_nil_of_all_false p (fun y hy => hall y (List.Mem.tail x hy))

private theorem map_eq_of_pointwise {α β : Type} (f g : α → β) :
    ∀ {xs : List α}, (∀ x, x ∈ xs → f x = g x) → xs.map f = xs.map g
  | [], _ => rfl
  | x :: xs, h => by
    dsimp only [List.map_cons]
    rw [h x (List.Mem.head xs), map_eq_of_pointwise f g (fun y hy => h y (List.Mem.tail x hy))]

/-- RAMP-Fast 1-RTT Fast Path Theorem (`ramp_fast_path_single_round`):
    Whenever no concurrent transaction partially overlaps `readSet`, Round 2 fetches
    ZERO keys (`round2FetchKeys = []`) and `rampRead` returns the exact Round-1
    results in a single round-trip! -/
theorem ramp_fast_path_single_round (store : RampStore) (readSet : List Key)
    (hNoOverlap : NoPartialOverlap store readSet) :
    round2FetchKeys store readSet = [] ∧
    rampRead store readSet = readSet.map (fun k => (k, store.latest k)) := by
  have hVlLe : ∀ k, k ∈ readSet → vLatest store readSet k ≤ (store.latest k).ts := by
    intro k hk
    unfold vLatest
    apply maxDepTs_le_of_all
    intro v hv hmd
    obtain ⟨k1, hk1, hk1eq⟩ := mem_map_latest hv
    rw [← hk1eq] at hmd ⊢
    exact hNoOverlap k1 hk1 k hk hmd
  constructor
  · unfold round2FetchKeys
    apply filter_eq_nil_of_all_false
    intro k hk
    unfold needsRound2Key
    exact decide_eq_false (Nat.not_lt.mpr (hVlLe k hk))
  · unfold rampRead
    apply map_eq_of_pointwise
    intro k hk
    apply congrArg (Prod.mk k)
    unfold rampReadKey
    dsimp only
    rw [if_neg (Nat.not_lt.mpr (hVlLe k hk))]

/-! ## 3. Anvil-Style Crash-Recovery Liveness under Weak Fairness (`Temporal` & `Fairness`) -/

/-- Durable WAL + controller state for Anvil-style crash-recovery verification. -/
structure RecState where
  desired : Nat
  durable : Nat
  crashed : Bool
  deriving DecidableEq

/-- Controller crash: transitions from running to crashed while preserving WAL durability. -/
def crashAction : Action RecState :=
  fun s t => s.crashed = false ∧ t = { s with crashed := true }

/-- Controller restart: recovers from crashed state reading durable WAL. -/
def restartAction : Action RecState :=
  fun s t => s.crashed = true ∧ t = { s with crashed := false }

/-- Controller reconciliation: while running with WAL lag (`durable < desired`), advances
    `durable` strictly toward `desired` without ever exceeding `desired`. -/
def reconcileAction : Action RecState :=
  fun s t =>
    s.crashed = false ∧
    s.durable < s.desired ∧
    t.desired = s.desired ∧
    t.crashed = false ∧
    s.durable < t.durable ∧
    t.durable ≤ s.desired

/-- Stuttering (idle) transition. -/
def stutterAction : Action RecState :=
  fun s t => t = s

/-- Anvil crash-recovery transition system over `Temporal.System`. -/
def recSys : System RecState where
  init := fun s => s.durable ≤ s.desired
  step := fun s t =>
    crashAction s t ∨ restartAction s t ∨ reconcileAction s t ∨ stutterAction s t

theorem recSys_nonVacuous : NonVacuous recSys :=
  ⟨⟨1, 0, false⟩, Nat.zero_le 1⟩

/-- Crash-Safety Invariant (via `Temporal.inductive_invariant_sound`):
    Across arbitrary crashes, restarts, reconciliations, and stutters, `durable`
    NEVER corrupts or exceeds committed `desired`. -/
theorem crash_safety_invariant (tr : Trace RecState) (hrun : Run recSys tr) :
    Always (fun s => s.durable ≤ s.desired) tr := by
  apply inductive_invariant_sound recSys (fun s => s.durable ≤ s.desired) (fun s => s.durable ≤ s.desired)
  · intro _ hinit; exact hinit
  · intro s t hinv hstep
    rcases hstep with ⟨_, ht⟩ | ⟨_, ht⟩ | ⟨_, _, hdes, _, _, hle⟩ | ht
    · subst ht; exact hinv
    · subst ht; exact hinv
    · rw [hdes]; exact hle
    · subst ht; exact hinv
  · intro _ hinv; exact hinv
  · exact hrun

/-- WAL Durability Monotonicity: crashes and restarts NEVER lose committed WAL progress. -/
theorem durable_monotone_step {s t : RecState} (hstep : recSys.step s t) :
    s.durable ≤ t.durable ∧ t.desired = s.desired := by
  rcases hstep with ⟨_, ht⟩ | ⟨_, ht⟩ | ⟨_, _, hdes, _, hlt, _⟩ | ht
  · subst ht; exact ⟨Nat.le_refl _, rfl⟩
  · subst ht; exact ⟨Nat.le_refl _, rfl⟩
  · exact ⟨Nat.le_of_lt hlt, hdes⟩
  · subst ht; exact ⟨Nat.le_refl _, rfl⟩

theorem durable_monotone_across_crashes (tr : Trace RecState) (hrun : Run recSys tr) :
    ∀ n m, n ≤ m → (tr n).durable ≤ (tr m).durable ∧ (tr m).desired = (tr n).desired := by
  intro n m hnm
  have h : ∀ k, (tr n).durable ≤ (tr (n + k)).durable ∧ (tr (n + k)).desired = (tr n).desired := by
    intro k
    induction k with
    | zero => exact ⟨Nat.le_refl _, rfl⟩
    | succ j ih =>
      have ⟨hd, hdes⟩ := durable_monotone_step (hrun.2 (n + j))
      exact ⟨Nat.le_trans ih.1 hd, hdes.trans ih.2⟩
  have heq : n + (m - n) = m := Nat.add_sub_of_le hnm
  rw [← heq]
  exact h (m - n)

/-- Constructive TLA+ Weak Fairness (`□◇(¬Enabled A ∨ Occurs A)`):
    Classically equivalent to `Fairness.WF`, constructively implies `Fairness.WF`,
    and constructively yields explicit liveness witness ticks with ZERO `Classical.choice`! -/
def WeaklyFair {S : Type} (A : Action S) (tr : Trace S) : Prop :=
  ∀ n, ∃ m, n ≤ m ∧ (¬Enabled A (tr m) ∨ Occurs A tr m)

theorem weaklyFair_implies_WF {S : Type} (A : Action S) (tr : Trace S) :
    WeaklyFair A tr → WF A tr := by
  intro hwf ⟨k, hEvEn⟩ n
  let start := Nat.max n k
  obtain ⟨m, hge, hdisj⟩ := hwf start
  have hkm : k ≤ m := Nat.le_trans (Nat.le_max_right n k) hge
  have hnm : n ≤ m := Nat.le_trans (Nat.le_max_left n k) hge
  rcases hdisj with hNotEn | hOcc
  · exact False.elim (hNotEn (hEvEn m hkm))
  · exact ⟨m, hnm, hOcc⟩

/-- General Constructive Manna-Pnueli / TLA+ Ranking Liveness (ZERO `Classical.choice`!):
    For any transition system over any (possibly infinite) state space `S` and any
    well-founded order `lt` on `R`, Weak Fairness of helpful action `H` guarantees
    eventually reaching decidable goal `Q` from every tick `n`. -/
theorem constructive_ranking_liveness {S R : Type}
    (sys : System S) (Inv Q : S → Prop) (hDecQ : ∀ s, Decidable (Q s))
    (H : Action S) (lt : R → R → Prop) (wf : WellFounded lt) (rank : S → R)
    (hInv : ∀ tr, Run sys tr → Always Inv tr)
    (hHelpfulEnabled : ∀ s, Inv s → ¬Q s → Enabled H s)
    (hNonInc : ∀ s t, Inv s → ¬Q s → sys.step s t →
      Q t ∨ rank t = rank s ∨ lt (rank t) (rank s))
    (hHelpfulDec : ∀ s t, Inv s → ¬Q s → H s t → Q t ∨ lt (rank t) (rank s))
    (tr : Trace S) (hrun : Run sys tr) (hfair : WeaklyFair H tr) :
    ∀ n, ∃ m, n ≤ m ∧ Q (tr m) := by
  have key : ∀ r, ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m) := by
    intro r
    refine wf.induction (C := fun r => ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m)) r ?_
    intro r ih n hrank
    cases hDecQ (tr n) with
    | isTrue hqn => exact ⟨n, Nat.le_refl n, hqn⟩
    | isFalse hnqn =>
      obtain ⟨m, hnm, hfair_m⟩ := hfair n
      have hseg : ∀ k, (∃ p, n ≤ p ∧ Q (tr p)) ∨
          (¬Q (tr (n + k)) ∧ rank (tr (n + k)) = r) := by
        intro k
        induction k with
        | zero => exact Or.inr ⟨hnqn, hrank⟩
        | succ j ihj =>
          rcases ihj with hfound | ⟨hnqj, hrj⟩
          · exact Or.inl hfound
          · have hstep := hrun.2 (n + j)
            have hinvj := hInv tr hrun (n + j)
            rcases hNonInc (tr (n + j)) (tr (n + j + 1)) hinvj hnqj hstep with hq1 | heq1 | hlt1
            · exact Or.inl ⟨n + j + 1, Nat.le_trans (Nat.le_add_right n j) (Nat.le_succ _), hq1⟩
            · cases hDecQ (tr (n + j + 1)) with
              | isTrue hq1 =>
                exact Or.inl ⟨n + j + 1, Nat.le_trans (Nat.le_add_right n j) (Nat.le_succ _), hq1⟩
              | isFalse hnq1 =>
                exact Or.inr ⟨hnq1, heq1.trans hrj⟩
            · have hlt_r : lt (rank (tr (n + j + 1))) r := hrj ▸ hlt1
              obtain ⟨p, hjp, hqp⟩ := ih (rank (tr (n + j + 1))) hlt_r (n + j + 1) rfl
              exact Or.inl ⟨p, Nat.le_trans (Nat.le_trans (Nat.le_add_right n j) (Nat.le_succ _)) hjp, hqp⟩
      have hm_eq : n + (m - n) = m := Nat.add_sub_of_le hnm
      have hseg_m := hseg (m - n)
      rw [hm_eq] at hseg_m
      rcases hseg_m with hfound | ⟨hnqm, hrm⟩
      · exact hfound
      · rcases hfair_m with hNotEn | hOcc
        · exact False.elim (hNotEn (hHelpfulEnabled (tr m) (hInv tr hrun m) hnqm))
        · rcases hHelpfulDec (tr m) (tr (m + 1)) (hInv tr hrun m) hnqm hOcc with hq1 | hlt1
          · exact ⟨m + 1, Nat.le_trans hnm (Nat.le_succ m), hq1⟩
          · have hlt_r : lt (rank (tr (m + 1))) r := hrm ▸ hlt1
            obtain ⟨p, hmp, hqp⟩ := ih (rank (tr (m + 1))) hlt_r (m + 1) rfl
            exact ⟨p, Nat.le_trans (Nat.le_trans hnm (Nat.le_succ m)) hmp, hqp⟩
  intro n
  exact key (rank (tr n)) n rfl

/-- Finite-crash quiescence: no crash occurs at or after tick `T`. -/
def CrashQuiescent (tr : Trace RecState) (T : Nat) : Prop :=
  ∀ n, T ≤ n → ¬Occurs crashAction tr n

/-- Crash-free suffix transition system (valid from the quiescence tick `T` onward). -/
def noCrashSys : System RecState where
  init := fun s => s.durable ≤ s.desired ∧ s.crashed = false
  step := fun s t => restartAction s t ∨ reconcileAction s t ∨ stutterAction s t

private theorem running_stays_running (tr : Trace RecState) (hrun : Run recSys tr)
    (T : Nat) (hQ : CrashQuiescent tr T) (t1 : Nat) (ht1 : T ≤ t1)
    (hRun1 : (tr t1).crashed = false) :
    ∀ k, (tr (t1 + k)).crashed = false := by
  intro k
  induction k with
  | zero => exact hRun1
  | succ j ih =>
    have hstep := hrun.2 (t1 + j)
    have hNoCrash : ¬Occurs crashAction tr (t1 + j) :=
      hQ (t1 + j) (Nat.le_trans ht1 (Nat.le_add_right t1 j))
    rcases hstep with hCrash | ⟨hc, _⟩ | ⟨_, _, _, hc', _, _⟩ | hStut
    · exact False.elim (hNoCrash hCrash)
    · rw [ih] at hc; cases hc
    · exact hc'
    · unfold stutterAction at hStut
      rw [← Nat.add_assoc, hStut]
      exact ih

private theorem eventually_running_after_quiescence (tr : Trace RecState)
    (hrun : Run recSys tr) (hWF_restart : WeaklyFair restartAction tr)
    (T : Nat) (hQ : CrashQuiescent tr T) :
    ∃ t1, T ≤ t1 ∧ ∀ n, t1 ≤ n → (tr n).crashed = false := by
  cases hT : (tr T).crashed with
  | false =>
    refine ⟨T, Nat.le_refl T, ?_⟩
    intro n hn
    have heq : T + (n - T) = n := Nat.add_sub_of_le hn
    rw [← heq]
    exact running_stays_running tr hrun T hQ T (Nat.le_refl T) hT (n - T)
  | true =>
    obtain ⟨m, hTm, hdisj⟩ := hWF_restart T
    rcases hdisj with hNotEn | hOcc
    · have hRunM : (tr m).crashed = false := by
        cases hcm : (tr m).crashed with
        | false => rfl
        | true =>
          exact False.elim (hNotEn ⟨{ tr m with crashed := false }, hcm, rfl⟩)
      refine ⟨m, hTm, ?_⟩
      intro n hn
      have heq : m + (n - m) = n := Nat.add_sub_of_le hn
      rw [← heq]
      exact running_stays_running tr hrun T hQ m hTm hRunM (n - m)
    · obtain ⟨_, hnext⟩ := hOcc
      have hRunM1 : (tr (m + 1)).crashed = false := by rw [hnext]
      have hTm1 : T ≤ m + 1 := Nat.le_trans hTm (Nat.le_succ m)
      refine ⟨m + 1, hTm1, ?_⟩
      intro n hn
      have heq : (m + 1) + (n - (m + 1)) = n := Nat.add_sub_of_le hn
      rw [← heq]
      exact running_stays_running tr hrun T hQ (m + 1) hTm1 hRunM1 (n - (m + 1))

/-- Anvil-Style Permanent Recovery Liveness (`◇□(durable = desired ∧ running)`):
    Under Weak Fairness of `restartAction` and `reconcileAction` plus finite-crash
    quiescence, every trace eventually reaches `durable = desired` and stays
    permanently recovered and running forever after! -/
theorem anvil_wf_permanent_recovery (tr : Trace RecState)
    (hrun : Run recSys tr)
    (hWF_restart : WeaklyFair restartAction tr)
    (hWF_reconcile : WeaklyFair reconcileAction tr)
    (hQuiescent : ∃ T, CrashQuiescent tr T) :
    EvAlways (fun s => s.durable = s.desired ∧ s.crashed = false) tr := by
  obtain ⟨T, hQ⟩ := hQuiescent
  obtain ⟨t1, ht1T, hAlwaysRun⟩ := eventually_running_after_quiescence tr hrun hWF_restart T hQ
  let tr' : Trace RecState := fun k => tr (t1 + k)
  have hRun' : Run noCrashSys tr' := by
    constructor
    · exact ⟨crash_safety_invariant tr hrun t1, hAlwaysRun t1 (Nat.le_refl t1)⟩
    · intro k
      have hstep := hrun.2 (t1 + k)
      have hNoCrash : ¬Occurs crashAction tr (t1 + k) :=
        hQ (t1 + k) (Nat.le_trans ht1T (Nat.le_add_right t1 k))
      rcases hstep with hC | hR | hRec | hS
      · exact False.elim (hNoCrash hC)
      · exact Or.inl hR
      · exact Or.inr (Or.inl hRec)
      · exact Or.inr (Or.inr hS)
  have hWF_rec' : WeaklyFair reconcileAction tr' := by
    intro n
    obtain ⟨m, hm, hdisj⟩ := hWF_reconcile (t1 + n)
    refine ⟨m - t1, by omega, ?_⟩
    have heq : t1 + (m - t1) = m := Nat.add_sub_of_le (Nat.le_trans (Nat.le_add_right t1 n) hm)
    have heq1 : t1 + (m - t1 + 1) = m + 1 := by omega
    unfold Occurs
    dsimp only [tr']
    rw [heq, heq1]
    exact hdisj
  have hInv' : ∀ t, Run noCrashSys t → Always (fun s => s.durable ≤ s.desired ∧ s.crashed = false) t := by
    apply inductive_invariant_sound noCrashSys
      (fun s => s.durable ≤ s.desired ∧ s.crashed = false)
      (fun s => s.durable ≤ s.desired ∧ s.crashed = false)
    · intro _ hi; exact hi
    · intro s t ⟨hle, hcr⟩ hst
      rcases hst with ⟨hc, _⟩ | ⟨_, _, hdes, hcr', _, hle'⟩ | hstut
      · rw [hcr] at hc; cases hc
      · rw [hdes]; exact ⟨hle', hcr'⟩
      · unfold stutterAction at hstut; rw [hstut]; exact ⟨hle, hcr⟩
    · intro _ hi; exact hi
  have hLive := constructive_ranking_liveness
    noCrashSys
    (fun s => s.durable ≤ s.desired ∧ s.crashed = false)
    (fun s => s.durable = s.desired)
    (fun s => Nat.decEq s.durable s.desired)
    reconcileAction
    (· < ·)
    Nat.lt_wfRel.wf
    (fun s => s.desired - s.durable)
    hInv'
    (fun s ⟨hle, hcr⟩ hneq => by
      have hlt : s.durable < s.desired := Nat.lt_of_le_of_ne hle hneq
      exact ⟨{ s with durable := s.durable + 1 }, hcr, hlt, rfl, hcr, Nat.lt_succ_self _, hlt⟩)
    (fun s t ⟨_, hcr⟩ _ hst => by
      rcases hst with ⟨hc, _⟩ | ⟨_, _, hdes, _, hlt, hle'⟩ | hstut
      · rw [hcr] at hc; cases hc
      · right; right; dsimp only; rw [hdes]; omega
      · unfold stutterAction at hstut; rw [hstut]; right; left; rfl)
    (fun s t _ _ ⟨_, _, hdes, _, hlt, hle'⟩ => by
      right; dsimp only; rw [hdes]; omega)
    tr' hRun' hWF_rec' 0
  obtain ⟨k, _, hk⟩ := hLive
  refine ⟨t1 + k, ?_⟩
  intro m hm
  have ⟨hDurMono, hDesEq⟩ := durable_monotone_across_crashes tr hrun (t1 + k) m hm
  have hSafeM := crash_safety_invariant tr hrun m
  have hEqM : (tr m).durable = (tr m).desired := by
    have hKeq : (tr (t1 + k)).durable = (tr (t1 + k)).desired := hk
    omega
  exact ⟨hEqM, hAlwaysRun m (Nat.le_trans (Nat.le_add_right t1 k) hm)⟩

/-- Anvil-Style Eventual Recovery Liveness (`anvil_wf_eventual_recovery`):
    Under Weak Fairness of `restartAction` and `reconcileAction` + finite-crash
    quiescence, every execution reaches `durable = desired`! -/
theorem anvil_wf_eventual_recovery (tr : Trace RecState)
    (hrun : Run recSys tr)
    (hWF_restart : WeaklyFair restartAction tr)
    (hWF_reconcile : WeaklyFair reconcileAction tr)
    (hQuiescent : ∃ T, CrashQuiescent tr T) :
    Eventually (fun s => s.durable = s.desired) tr := by
  obtain ⟨k, hAlways⟩ := anvil_wf_permanent_recovery tr hrun hWF_restart hWF_reconcile hQuiescent
  exact ⟨k, (hAlways k (Nat.le_refl k)).1⟩

/-! ## 4. Constructive Negative Controls -/

namespace Controls

/-- Negated stratum emitting weight 1 at key 0 iff key 0 has weight ≤ 0 (non-monotone!). -/
def negZeroStratum : Stratum where
  id := 1
  hasNegation := true
  hasAggregation := false
  hasRetraction := false
  eval := fun z => fun k => if k = 0 then CalmZSet.Controls.notPresent 0 z () else 0

/-- Naive flawed evaluator that ignores the watermark barrier and evaluates immediately. -/
def prematureEval (s : Stratum) (lat : EpochLattice) : ZSet Nat :=
  s.eval (materializeAll lat)

def envOther : SealedDelta := ⟨1, 1, [(1, 1)]⟩
def envZero : SealedDelta := ⟨1, 2, [(0, 1)]⟩

/-- Control 1 (Premature Emission Before Watermark):
    Evaluating a negated `barrierSealed` stratum before `watermark` seals epoch `1`
    yields divergent outputs (`1` vs `0`) under two valid partial delivery orders,
    whereas `evalStratumAt` safely blocks (`none`) until epoch `1` is sealed and then
    agrees identically (`0`) on both replicas! -/
theorem premature_nonmono_diverges :
    let repA := deliverAll (emptyLatticeAt 0) [envOther]
    let repB := deliverAll (emptyLatticeAt 0) [envZero]
    let sealedA := deliverAll (emptyLatticeAt 1) [envOther, envZero]
    let sealedB := deliverAll (emptyLatticeAt 1) [envZero, envOther]
    stratumMode negZeroStratum = .barrierSealed ∧
    prematureEval negZeroStratum repA 0 = 1 ∧
    prematureEval negZeroStratum repB 0 = 0 ∧
    prematureEval negZeroStratum repA 0 ≠ prematureEval negZeroStratum repB 0 ∧
    evalStratumAt negZeroStratum repA 1 = none ∧
    evalStratumAt negZeroStratum repB 1 = none ∧
    evalStratumAt negZeroStratum sealedA 1 = evalStratumAt negZeroStratum sealedB 1 := by
  refine ⟨rfl, ?_, ?_, ?_, rfl, rfl, ?_⟩
  · decide
  · decide
  · decide
  · have hC1 : WatermarkComplete [envOther, envZero] (deliverAll (emptyLatticeAt 1) [envOther, envZero]) 1 := by
      refine ⟨Nat.le_refl 1, fun sd _ => ?_⟩
      rw [mem_deliverAll]
      unfold emptyLatticeAt
      dsimp only
      exact ⟨fun h => by cases h with | inl h0 => cases h0 | inr h1 => exact h1, fun h => Or.inr h⟩
    have hC2 : WatermarkComplete [envOther, envZero] (deliverAll (emptyLatticeAt 1) [envZero, envOther]) 1 := by
      refine ⟨Nat.le_refl 1, fun sd _ => ?_⟩
      rw [mem_deliverAll]
      unfold emptyLatticeAt
      dsimp only
      constructor
      · intro h
        cases h with
        | inl h0 => cases h0
        | inr h1 =>
          cases h1 with
          | head => exact List.Mem.tail _ (List.Mem.head _)
          | tail _ h2 =>
            cases h2 with
            | head => exact List.Mem.head _
            | tail _ h3 => cases h3
      · intro h
        apply Or.inr
        cases h with
        | head => exact List.Mem.tail _ (List.Mem.head _)
        | tail _ h2 =>
          cases h2 with
          | head => exact List.Mem.head _
          | tail _ h3 => cases h3
    exact (sealed_stratum_deterministic_at_watermark negZeroStratum rfl [envOther, envZero] _ _ 1 hC1 hC2).1

/-- Single-round naive multi-partition reader that skips RAMP's Round-2 metadata check. -/
def naiveRead (store : RampStore) (readSet : List Key) : List (Key × Version) :=
  readSet.map (fun k => (k, store.latest k))

def tx2Key : Tx := ⟨1, [(0, 42), (1, 99)], [0, 1]⟩

/-- Mid-commit store: `tx2Key` prepared on both keys `{0, 1}`, committed on key `0` ONLY. -/
def partialCommitStore : RampStore :=
  txCommitKey (txPrepare emptyRampStore tx2Key) 0 1

/-- Control 2 (Single-Round Naive Multi-Partition Read Fractures Transaction):
    Skipping RAMP's Round-2 check returns `(0 ↦ val 42 @ ts 1, 1 ↦ val 0 @ ts 0)` —
    a fractured read observing `tx2Key` on key 0 while missing it on key 1 — whereas
    `rampRead` on the exact same `RampWellFormed` store atomically returns
    `(0 ↦ val 42 @ ts 1, 1 ↦ val 99 @ ts 1)`! -/
theorem naive_read_fractures_tx :
    RampWellFormed partialCommitStore ∧
    (partialCommitStore.latest 0).val = 42 ∧
    (partialCommitStore.latest 0).ts = 1 ∧
    (partialCommitStore.latest 1).val = 0 ∧
    (partialCommitStore.latest 1).ts = 0 ∧
    (partialCommitStore.latest 1).ts < tx2Key.ts ∧
    naiveRead partialCommitStore [0, 1] =
      [(0, ⟨42, 1, [0, 1]⟩), (1, ⟨0, 0, []⟩)] ∧
    rampRead partialCommitStore [0, 1] =
      [(0, ⟨42, 1, [0, 1]⟩), (1, ⟨99, 1, [0, 1]⟩)] := by
  have hPrepWF : RampWellFormed (txPrepare emptyRampStore tx2Key) :=
    txPrepare_preserves_wf emptyRampStore tx2Key emptyRampStore_wf
      (fun _ => Nat.zero_lt_one) (fun _ => rfl)
  have hTxValid : TxValid tx2Key := by
    intro k hk
    cases hk with
    | head => exact List.Mem.head _
    | tail _ hk' =>
      cases hk' with
      | head => exact List.Mem.tail _ (List.Mem.head _)
      | tail _ hk'' => cases hk''
  have hPartialWF : RampWellFormed partialCommitStore := by
    apply txCommitKey_preserves_wf (txPrepare emptyRampStore tx2Key) 0 1 hPrepWF
    intro v hv
    exact txPrepare_all_deps_prepared emptyRampStore tx2Key hTxValid 0 v hv (List.Mem.head _)
  refine ⟨hPartialWF, rfl, rfl, rfl, rfl, Nat.zero_lt_one, rfl, rfl⟩

/-- Infinite alternating crash-restart trace: crashes at every even tick, restarts at every odd tick. -/
def crashLoopTrace : Trace RecState :=
  fun n => if n % 2 = 0 then ⟨1, 0, false⟩ else ⟨1, 0, true⟩

/-- Control 3 (Unbounded Repeated Crashes Break Liveness):
    Without crash quiescence, BOTH `WeaklyFair restartAction` and `WeaklyFair reconcileAction`
    (and `Fairness.WF` for both!) hold on `crashLoopTrace`, yet `durable = desired` is NEVER reached! -/
theorem infinite_crash_blocks_liveness :
    Run recSys crashLoopTrace ∧
    WeaklyFair restartAction crashLoopTrace ∧
    WeaklyFair reconcileAction crashLoopTrace ∧
    WF restartAction crashLoopTrace ∧
    WF reconcileAction crashLoopTrace ∧
    ¬Eventually (fun s => s.durable = s.desired) crashLoopTrace := by
  have hRun : Run recSys crashLoopTrace := by
    constructor
    · exact Nat.zero_le 1
    · intro n
      unfold recSys crashLoopTrace
      dsimp only
      cases hmod : n % 2 with
      | zero =>
        have h1 : (n + 1) % 2 = 1 := by omega
        simp only [h1, ↓reduceIte]
        exact Or.inl ⟨rfl, rfl⟩
      | succ k =>
        have h1 : n % 2 = 1 := by omega
        have h2 : (n + 1) % 2 = 0 := by omega
        have hne : ¬(Nat.succ k = 0) := Nat.succ_ne_zero k
        simp only [hne, h2, ↓reduceIte]
        exact Or.inr (Or.inl ⟨rfl, rfl⟩)
  have hWFRestart : WeaklyFair restartAction crashLoopTrace := by
    intro n
    refine ⟨2 * n + 1, by omega, Or.inr ?_⟩
    unfold Occurs restartAction crashLoopTrace
    have h1 : (2 * n + 1) % 2 = 1 := by omega
    have h2 : (2 * n + 1 + 1) % 2 = 0 := by omega
    simp only [h1, h2, ↓reduceIte]
    exact ⟨rfl, rfl⟩
  have hWFReconcile : WeaklyFair reconcileAction crashLoopTrace := by
    intro n
    refine ⟨2 * n + 1, by omega, Or.inl ?_⟩
    rintro ⟨_, hc, _⟩
    unfold crashLoopTrace at hc
    have h1 : (2 * n + 1) % 2 = 1 := by omega
    simp only [h1, ↓reduceIte] at hc
    cases hc
  have hNever : ¬Eventually (fun s => s.durable = s.desired) crashLoopTrace := by
    rintro ⟨n, hn⟩
    unfold crashLoopTrace at hn
    cases Nat.decEq (n % 2) 0 with
    | isTrue h0 => simp only [h0, ↓reduceIte] at hn; cases hn
    | isFalse h1 => simp only [h1, ↓reduceIte] at hn; cases hn
  exact ⟨hRun, hWFRestart, hWFReconcile,
    weaklyFair_implies_WF restartAction crashLoopTrace hWFRestart,
    weaklyFair_implies_WF reconcileAction crashLoopTrace hWFReconcile,
    hNever⟩

/-- Control 4 (Raw Unwrapped Z-Set Merge Not Idempotent):
    Adding the same non-zero Z-set retraction `d` twice doubles its weight (`-2 ≠ -1`),
    breaking idempotence; wrapping `d` in `EpochLattice` restores exact idempotence! -/
theorem raw_zset_not_idempotent :
    let d : ZSet Nat := zSingle 0 (-1)
    let env : SealedDelta := ⟨1, 0, [(0, -1)]⟩
    let lat : EpochLattice := singletonLattice env 1
    zAdd d d 0 = -2 ∧
    d 0 = -1 ∧
    zAdd d d ≠ d ∧
    epochJoin lat lat = lat ∧
    materializeAll (epochJoin lat lat) 0 = -1 := by
  refine ⟨by decide, by decide, ?_, epochLattice_join_idem _, by decide⟩
  intro heq
  have h0 : zAdd (zSingle 0 (-1)) (zSingle 0 (-1)) 0 = zSingle 0 (-1) 0 :=
    congrFun heq 0
  have hL : zAdd (zSingle 0 (-1)) (zSingle 0 (-1)) 0 = -2 := by decide
  have hR : zSingle 0 (-1) 0 = -1 := by decide
  omega

/-- Stuttering trace with zero crashes ever, running forever with `durable = 0 < desired = 1`. -/
def starvedTrace : Trace RecState :=
  fun _ => ⟨1, 0, false⟩

/-- Control 5 (Unfair Scheduler Starves Recovery):
    Even with ZERO crashes (`CrashQuiescent starvedTrace 0`) and `WeaklyFair restartAction`,
    dropping weak fairness on `reconcileAction` allows stuttering forever at `durable ≠ desired`! -/
theorem unfair_scheduler_starves_recovery :
    Run recSys starvedTrace ∧
    CrashQuiescent starvedTrace 0 ∧
    WeaklyFair restartAction starvedTrace ∧
    ¬WeaklyFair reconcileAction starvedTrace ∧
    ¬WF reconcileAction starvedTrace ∧
    ¬Eventually (fun s => s.durable = s.desired) starvedTrace := by
  have hRun : Run recSys starvedTrace :=
    ⟨Nat.zero_le 1, fun _ => Or.inr (Or.inr (Or.inr rfl))⟩
  have hQ : CrashQuiescent starvedTrace 0 := by
    intro n _ hC
    rcases hC with ⟨_, ht⟩
    unfold starvedTrace at ht
    cases ht
  have hWFRestart : WeaklyFair restartAction starvedTrace := by
    intro n
    refine ⟨n, Nat.le_refl n, Or.inl ?_⟩
    rintro ⟨_, hc, _⟩
    unfold starvedTrace at hc
    cases hc
  have hNotWF : ¬WF reconcileAction starvedTrace := by
    intro hwf
    have hEv : EvAlways (Enabled reconcileAction) starvedTrace := by
      refine ⟨0, fun _ _ => ⟨⟨1, 1, false⟩, rfl, Nat.zero_lt_one, rfl, rfl, Nat.zero_lt_one, Nat.le_refl 1⟩⟩
    obtain ⟨m, _, _, _, _, _, hlt, _⟩ := hwf hEv 0
    unfold starvedTrace at hlt
    exact Nat.lt_irrefl 0 hlt
  have hNotWeaklyFair : ¬WeaklyFair reconcileAction starvedTrace :=
    fun h => hNotWF (weaklyFair_implies_WF reconcileAction starvedTrace h)
  have hNever : ¬Eventually (fun s => s.durable = s.desired) starvedTrace := by
    rintro ⟨_, hn⟩
    unfold starvedTrace at hn
    cases hn
  exact ⟨hRun, hQ, hWFRestart, hNotWeaklyFair, hNotWF, hNever⟩

/-- Trace stuck crashed forever after tick 0 (zero subsequent crashes, unfair `restartAction`). -/
def stuckCrashedTrace : Trace RecState :=
  fun _ => ⟨1, 0, true⟩

/-- Control 6 (Unfair Restart Starves Crashed Controller):
    Even with zero subsequent crashes and `WeaklyFair reconcileAction`, dropping weak
    fairness on `restartAction` leaves a crashed controller unrecovered forever! -/
theorem unfair_restart_starves_crashed_recovery :
    Run recSys stuckCrashedTrace ∧
    CrashQuiescent stuckCrashedTrace 0 ∧
    WeaklyFair reconcileAction stuckCrashedTrace ∧
    ¬WeaklyFair restartAction stuckCrashedTrace ∧
    ¬Eventually (fun s => s.durable = s.desired) stuckCrashedTrace := by
  have hRun : Run recSys stuckCrashedTrace :=
    ⟨Nat.zero_le 1, fun _ => Or.inr (Or.inr (Or.inr rfl))⟩
  have hQ : CrashQuiescent stuckCrashedTrace 0 := by
    intro _ _ ⟨hc, _⟩
    unfold stuckCrashedTrace at hc
    cases hc
  have hWFRec : WeaklyFair reconcileAction stuckCrashedTrace := by
    intro n
    refine ⟨n, Nat.le_refl n, Or.inl ?_⟩
    rintro ⟨_, hc, _⟩
    unfold stuckCrashedTrace at hc
    cases hc
  have hNotRestart : ¬WeaklyFair restartAction stuckCrashedTrace := by
    intro hwf
    obtain ⟨m, _, hdisj⟩ := hwf 0
    rcases hdisj with hNotEn | ⟨_, ht⟩
    · exact hNotEn ⟨⟨1, 0, false⟩, rfl, rfl⟩
    · unfold stuckCrashedTrace at ht
      cases ht
  have hNever : ¬Eventually (fun s => s.durable = s.desired) stuckCrashedTrace := by
    rintro ⟨_, hn⟩
    unfold stuckCrashedTrace at hn
    cases hn
  exact ⟨hRun, hQ, hWFRec, hNotRestart, hNever⟩

end Controls

end Lion.KernelV2.CoordinationElision
