import CalmZSet

/- KERNEL.P4 (BitemporalStorage).
   Layer-B persistence & concurrency algebras built compositionally on top of
   Layer-A `CalmZSet`:
   1. Bitemporal `(tx, valid)` event logs: orthogonal slicing commutation
      (`sliceValid v (sliceTx t log) = sliceTx t (sliceValid v log)`),
      transaction-time history immutability, and exact Z-set materialization.
   2. Audit-preserving physical excision: erases target key across EVERY
      `(tx, valid)` coordinate, leaves all non-target keys untouched, preserves
      append-only audit receipts, and strictly separates physical excision from
      logical retraction (which leaks in past `asOfTx` views).
   3. OCC (Optimistic Concurrency Control): stale-revision rejection & concurrent
      two-writer conflict guarantee.
   4. Non-mutating Overlay isolation (backing counterfactual `assuming` & local
      transaction buffers). -/
namespace Lion.KernelV2.BitemporalStorage

open Lion.KernelV2.CalmZSet

/-! ## 1. Bitemporal `(tx, valid)` Log & Orthogonal Slicing Commutation -/

structure BiEvent (K : Type) where
  tx : Nat
  validFrom : Nat
  validTo : Option Nat
  key : K
  weight : Int
  deriving DecidableEq

def txVisible {K : Type} (asOfTx : Nat) (e : BiEvent K) : Bool :=
  decide (e.tx ≤ asOfTx)

def validVisible {K : Type} (asOfValid : Nat) (e : BiEvent K) : Bool :=
  decide (e.validFrom ≤ asOfValid) &&
  match e.validTo with
  | none => true
  | some u => decide (asOfValid < u)

def sliceTx {K : Type} (asOfTx : Nat) (log : List (BiEvent K)) : List (BiEvent K) :=
  log.filter (txVisible asOfTx)

def sliceValid {K : Type} (asOfValid : Nat) (log : List (BiEvent K)) : List (BiEvent K) :=
  log.filter (validVisible asOfValid)

-- Orthogonal `(tx, valid)` slicing commutes identically (0 axioms!).
theorem bitemporal_slice_commute {K : Type} (asOfTx asOfValid : Nat)
    (log : List (BiEvent K)) :
    sliceValid asOfValid (sliceTx asOfTx log) =
    sliceTx asOfTx (sliceValid asOfValid log) := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    unfold sliceValid sliceTx at ih ⊢
    dsimp only [List.filter]
    cases ht : txVisible asOfTx e <;> cases hv : validVisible asOfValid e
    · exact ih
    · dsimp only [List.filter]; rw [ht]; exact ih
    · dsimp only [List.filter]; rw [hv]; exact ih
    · dsimp only [List.filter]; rw [hv, ht]; exact congrArg (List.cons e) ih

def materialize {K : Type} [DecidableEq K] : List (BiEvent K) → ZSet K
  | [] => zZero
  | e :: rest => zAdd (zSingle e.key e.weight) (materialize rest)

theorem materialize_append {K : Type} [DecidableEq K] (l1 l2 : List (BiEvent K)) :
    materialize (l1 ++ l2) = zAdd (materialize l1) (materialize l2) := by
  induction l1 with
  | nil =>
    simp only [List.nil_append, materialize, zAdd_zero_left]
  | cons e rest ih =>
    simp only [List.cons_append, materialize, ih, zAdd_assoc]

def queryBi {K : Type} [DecidableEq K] (asOfTx asOfValid : Nat)
    (log : List (BiEvent K)) : ZSet K :=
  materialize (sliceValid asOfValid (sliceTx asOfTx log))

theorem bitemporal_query_commute {K : Type} [DecidableEq K] (asOfTx asOfValid : Nat)
    (log : List (BiEvent K)) :
    queryBi asOfTx asOfValid log =
    materialize (sliceTx asOfTx (sliceValid asOfValid log)) := by
  unfold queryBi
  rw [bitemporal_slice_commute]

-- Transaction-time history immutability: committing a newer event (`asOfTx < e.tx`)
-- NEVER mutates any historical `asOfTx` query!
theorem bitemporal_history_immutable {K : Type} [DecidableEq K]
    (asOfTx asOfValid : Nat) (e : BiEvent K) (log : List (BiEvent K))
    (hFuture : asOfTx < e.tx) :
    queryBi asOfTx asOfValid (e :: log) = queryBi asOfTx asOfValid log := by
  have hFalse : txVisible asOfTx e = false := by
    unfold txVisible
    exact decide_eq_false (by omega)
  unfold queryBi sliceTx
  simp [List.filter_cons, hFalse]

/-! ## 2. Audit-Preserving Physical Excision -/

structure ExciseReceipt (K : Type) where
  excisedKey : K
  reason : String
  atTx : Nat
  deriving DecidableEq

structure AuditedStore (K : Type) where
  log : List (BiEvent K)
  audit : List (ExciseReceipt K)

def excise {K : Type} [DecidableEq K] (target : K) (reason : String) (atTx : Nat)
    (st : AuditedStore K) : AuditedStore K where
  log := st.log.filter (fun e => decide (e.key ≠ target))
  audit := ⟨target, reason, atTx⟩ :: st.audit

private theorem materialize_filter_absent {K : Type} [DecidableEq K]
    (target : K) (log : List (BiEvent K))
    (hNo : ∀ e, e ∈ log → e.key ≠ target) :
    materialize log target = 0 := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    have hne : e.key ≠ target := hNo e (.head _)
    have hrest := ih (fun x hx => hNo x (.tail _ hx))
    unfold materialize zAdd zSingle
    have hne' : target ≠ e.key := hne.symm
    simp [hne', hrest]

private theorem filter_commute {A : Type} (p q : A → Bool) (xs : List A) :
    (xs.filter p).filter q = (xs.filter q).filter p := by
  induction xs with
  | nil => rfl
  | cons x rest ih =>
    simp only [List.filter_cons]
    cases hp : p x <;> cases hq : q x <;> simp [hp, hq, ih]

private theorem materialize_excise_other {K : Type} [DecidableEq K]
    (target k : K) (hne : k ≠ target) (log : List (BiEvent K)) :
    materialize (log.filter (fun e => decide (e.key ≠ target))) k = materialize log k := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    simp only [List.filter_cons]
    by_cases he : e.key = target
    · have hfalse : decide (e.key ≠ target) = false := by simp [he]
      have hkne : k ≠ e.key := he ▸ hne
      simp only [hfalse, Bool.false_eq_true, ↓reduceIte, ih]
      change materialize rest k = (if k = e.key then e.weight else 0) + materialize rest k
      simp [hkne]
    · have htrue : decide (e.key ≠ target) = true := by simp [he]
      simp only [htrue, ↓reduceIte]
      unfold materialize zAdd
      rw [ih]

-- Physical excision erases `target` across ALL `(tx, valid)` coordinates (past & present!).
theorem excise_erases_all_views {K : Type} [DecidableEq K]
    (target : K) (reason : String) (atTx : Nat) (st : AuditedStore K)
    (asOfTx asOfValid : Nat) :
    queryBi asOfTx asOfValid (excise target reason atTx st).log target = 0 := by
  unfold queryBi sliceValid sliceTx excise
  apply materialize_filter_absent
  intro e he
  have h1 := (List.mem_filter.mp he).1
  have h2 := (List.mem_filter.mp h1).1
  have h3 := (List.mem_filter.mp h2).2
  exact of_decide_eq_true h3

-- Physical excision preserves EVERY unrelated key `k != target` at every `(tx, valid)`.
theorem excise_preserves_other_keys {K : Type} [DecidableEq K]
    (target k : K) (hne : k ≠ target) (reason : String) (atTx : Nat)
    (st : AuditedStore K) (asOfTx asOfValid : Nat) :
    queryBi asOfTx asOfValid (excise target reason atTx st).log k =
    queryBi asOfTx asOfValid st.log k := by
  unfold queryBi sliceValid sliceTx excise
  dsimp only
  rw [filter_commute (fun e => decide (e.key ≠ target)) (txVisible asOfTx),
      filter_commute (fun e => decide (e.key ≠ target)) (validVisible asOfValid)]
  exact materialize_excise_other target k hne _

-- Physical excision preserves every prior audit receipt and appends the new receipt.
theorem excise_preserves_audit {K : Type} [DecidableEq K]
    (target : K) (reason : String) (atTx : Nat) (st : AuditedStore K) :
    (∀ r, r ∈ st.audit → r ∈ (excise target reason atTx st).audit) ∧
    ⟨target, reason, atTx⟩ ∈ (excise target reason atTx st).audit :=
  ⟨fun _ hr => .tail _ hr, .head _⟩

/-! ## 3. Optimistic Concurrency Control (OCC) & Non-Mutating Overlays -/

structure OccStore (K : Type) where
  rev : Nat
  state : ZSet K

inductive CommitOutcome (K : Type) where
  | committed (next : OccStore K)
  | conflict (expected actual : Nat)

def occCommit {K : Type} (st : OccStore K) (expectedRev : Nat)
    (delta : ZSet K) : CommitOutcome K :=
  if expectedRev = st.rev then
    .committed ⟨st.rev + 1, zAdd st.state delta⟩
  else
    .conflict expectedRev st.rev

theorem occ_stale_write_rejected {K : Type} (st : OccStore K)
    (expectedRev : Nat) (delta : ZSet K) (hstale : expectedRev ≠ st.rev) :
    occCommit st expectedRev delta = .conflict expectedRev st.rev := by
  unfold occCommit
  rw [if_neg hstale]

theorem occ_fresh_write_advances {K : Type} (st : OccStore K) (delta : ZSet K) :
    occCommit st st.rev delta = .committed ⟨st.rev + 1, zAdd st.state delta⟩ := by
  unfold occCommit
  rw [if_pos rfl]

-- Two concurrent transactions starting at `rev = 0`: first commits, second MUST conflict!
theorem occ_sequential_conflict_control {K : Type} (base d1 d2 : ZSet K) :
    ∃ next : OccStore K,
      occCommit ⟨0, base⟩ 0 d1 = .committed next ∧
      occCommit next 0 d2 = .conflict 0 1 := by
  refine ⟨⟨1, zAdd base d1⟩, occ_fresh_write_advances ⟨0, base⟩ d1, ?_⟩
  exact occ_stale_write_rejected ⟨1, zAdd base d1⟩ 0 d2 Nat.zero_ne_one

-- Non-mutating Overlay (models counterfactual `assuming` & isolated tx write buffer).
structure Overlay (K : Type) where
  base : ZSet K
  localDelta : ZSet K

def overlayOpen {K : Type} (base : ZSet K) : Overlay K := ⟨base, zZero⟩

def overlayRead {K : Type} (ov : Overlay K) : ZSet K :=
  zAdd ov.base ov.localDelta

def overlayWrite {K : Type} (ov : Overlay K) (d : ZSet K) : Overlay K :=
  ⟨ov.base, zAdd ov.localDelta d⟩

def overlayDiscard {K : Type} (ov : Overlay K) : ZSet K := ov.base

theorem overlay_isolation {K : Type} (ov : Overlay K) (d : ZSet K) :
    (overlayWrite ov d).base = ov.base ∧
    overlayRead (overlayWrite ov d) = zAdd (overlayRead ov) d ∧
    overlayDiscard (overlayWrite ov d) = ov.base := by
  refine ⟨rfl, ?_, rfl⟩
  unfold overlayRead overlayWrite
  exact (zAdd_assoc ov.base ov.localDelta d).symm

/-! ## 4. Negative Control: Logical Retraction Leaks Past `asOfTx` vs. Physical Excision -/

namespace Controls

def secretInsert : BiEvent Nat := ⟨1, 0, none, 0, 1⟩
def secretRetract : BiEvent Nat := ⟨2, 0, none, 0, -1⟩
def publicInsert : BiEvent Nat := ⟨1, 0, none, 1, 1⟩

def retractedLog : List (BiEvent Nat) := [secretRetract, secretInsert, publicInsert]
def excisedStore : AuditedStore Nat := excise 0 "gdpr" 3 ⟨retractedLog, []⟩

-- Retraction hides key 0 at tx=2 (weight 0), YET LEAKS key 0 at tx=1 (weight 1)!
-- Physical excision erases key 0 at BOTH tx=1 and tx=2 while preserving key 1 and audit!
theorem retraction_leaks_past_tx_vs_excision :
    queryBi 2 0 retractedLog 0 = 0 ∧
    queryBi 1 0 retractedLog 0 = 1 ∧
    queryBi 1 0 excisedStore.log 0 = 0 ∧
    queryBi 2 0 excisedStore.log 0 = 0 ∧
    queryBi 1 0 excisedStore.log 1 = 1 ∧
    ⟨0, "gdpr", 3⟩ ∈ excisedStore.audit := by
  refine ⟨by decide, by decide, by decide, by decide, by decide, .head _⟩

end Controls

#print axioms bitemporal_slice_commute
#print axioms bitemporal_query_commute
#print axioms bitemporal_history_immutable
#print axioms materialize_append
#print axioms excise_erases_all_views
#print axioms excise_preserves_other_keys
#print axioms excise_preserves_audit
#print axioms occ_stale_write_rejected
#print axioms occ_fresh_write_advances
#print axioms occ_sequential_conflict_control
#print axioms overlay_isolation
#print axioms Controls.retraction_leaks_past_tx_vs_excision

end Lion.KernelV2.BitemporalStorage
