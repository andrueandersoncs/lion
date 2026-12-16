import CanonicalData
import CalmZSet

/- KERNEL.P4 (ProllyMerge).
   Layer-B content-addressed Prolly/Merkle trees and 3-way CALM merge algebras
   built compositionally above Phase 3's `CanonicalData` and `CalmZSet`:
   1. Canonical content-addressed Merkle/Prolly trees over `canonFields`:
      history-independent root identity (key-insertion order invariant),
      canonical idempotence, and collision-resistant tamper detection.
   2. Exact 3-way CALM Z-set delta merge: commutativity, branch identity,
      disjoint-edit exactness, and CALM monotone convergence + lower bounds.
   3. Key-value 3-way merge with explicit divergent-overwrite conflict detection
      (never silently picks a winner on concurrent conflicting edits!). -/
namespace Lion.KernelV2.ProllyMerge

open Lion.KernelV2.CanonicalData
open Lion.KernelV2.CalmZSet

/-! ## 1. Content-Addressed Canonical Merkle / Prolly Trees -/

structure HashAlg (H : Type) where
  emptyHash : H
  leafHash : String → Val → H
  branchHash : H → H → H

structure CollisionFree {H : Type} (alg : HashAlg H) : Prop where
  empty_ne_branch : ∀ a b, alg.emptyHash ≠ alg.branchHash a b
  leaf_inj : ∀ k1 v1 k2 v2, alg.leafHash k1 v1 = alg.leafHash k2 v2 → k1 = k2 ∧ v1 = v2
  branch_inj : ∀ a1 b1 a2 b2, alg.branchHash a1 b1 = alg.branchHash a2 b2 → a1 = a2 ∧ b1 = b2

def hashEntries {H : Type} (alg : HashAlg H) : List (String × Val) → H
  | [] => alg.emptyHash
  | (k, v) :: rest => alg.branchHash (alg.leafHash k v) (hashEntries alg rest)

-- Canonical Prolly/Merkle root: recursively canonicalizes all nested values
-- (exact rational reduction + nested key-sorted objects) via `canonFieldList`
-- AND sorts/deduplicates top-level keys via `canonFields` before hashing!
def prollyRoot {H : Type} (alg : HashAlg H) (fs : List (String × Val)) : H :=
  hashEntries alg (canonFields (canonFieldList fs))

-- History independence: inserting distinct keys in either order yields the EXACT same root!
theorem prolly_history_independent_swap {H : Type} (alg : HashAlg H)
    {k1 k2 : String} (v1 v2 : Val) (hne : k1 ≠ k2) :
    prollyRoot alg [(k1, v1), (k2, v2)] = prollyRoot alg [(k2, v2), (k1, v1)] := by
  unfold prollyRoot canonFieldList
  exact congrArg (hashEntries alg) (canonFields_swap_distinct (canonVal v1) (canonVal v2) hne)

-- Nested semantic value invariance: equivalent rationals (`1/2` vs `2/4`) and
-- key-reordered nested objects produce the EXACT SAME Prolly root!
theorem prolly_nested_rat_canonical {H : Type} (alg : HashAlg H) :
    prollyRoot alg [("x", .rat ⟨1, 2, by decide⟩)] =
    prollyRoot alg [("x", .rat ⟨2, 4, by decide⟩)] := by
  rfl

theorem prolly_nested_obj_canonical {H : Type} (alg : HashAlg H) :
    prollyRoot alg [("x", .obj [("b", .null), ("a", .null)])] =
    prollyRoot alg [("x", .obj [("a", .null), ("b", .null)])] := by
  unfold prollyRoot
  simp only [canonFieldList, canonVal]
  have hswap := canonFields_swap_distinct Val.null Val.null (k1 := "b") (k2 := "a") (by decide)
  rw [hswap]

private theorem hashEntries_inj {H : Type} (alg : HashAlg H) (hCF : CollisionFree alg) :
    ∀ xs ys : List (String × Val), hashEntries alg xs = hashEntries alg ys → xs = ys
  | [], [], _ => rfl
  | [], (_, _) :: _, h => False.elim (hCF.empty_ne_branch _ _ h)
  | (_, _) :: _, [], h => False.elim (hCF.empty_ne_branch _ _ h.symm)
  | (k1, v1) :: xs, (k2, v2) :: ys, h => by
    unfold hashEntries at h
    have ⟨hleaf, hrest⟩ := hCF.branch_inj _ _ _ _ h
    have ⟨hk, hv⟩ := hCF.leaf_inj _ _ _ _ hleaf
    subst hk; subst hv
    rw [hashEntries_inj alg hCF xs ys hrest]

-- Merkle Tamper Detection: any distinct canonicalized state strictly changes the Prolly root!
theorem merkle_tamper_detection {H : Type} (alg : HashAlg H) (hCF : CollisionFree alg)
    (fs gs : List (String × Val))
    (hne : canonFields (canonFieldList fs) ≠ canonFields (canonFieldList gs)) :
    prollyRoot alg fs ≠ prollyRoot alg gs := by
  intro heq
  exact hne (hashEntries_inj alg hCF _ _ heq)

/-! ## 2. Exact 3-Way CALM Z-Set Merge -/

def zMerge3 {K : Type} (base left right : ZSet K) : ZSet K :=
  zAdd base (zAdd (zSub left base) (zSub right base))

theorem zMerge3_comm {K : Type} (base left right : ZSet K) :
    zMerge3 base left right = zMerge3 base right left := by
  unfold zMerge3
  rw [zAdd_comm (zSub left base) (zSub right base)]

theorem zMerge3_left_id {K : Type} (base right : ZSet K) :
    zMerge3 base base right = right := by
  funext k
  unfold zMerge3 zAdd zSub
  omega

theorem zMerge3_right_id {K : Type} (base left : ZSet K) :
    zMerge3 base left base = left := by
  rw [zMerge3_comm]
  exact zMerge3_left_id base left

-- Disjoint-key exactness: whenever at most one branch changes key `k`, 3-way merge
-- recovers the updated branch's weight with zero lost updates or double counting!
theorem zMerge3_disjoint_exact {K : Type} (base left right : ZSet K) (k : K) :
    (left k = base k → zMerge3 base left right k = right k) ∧
    (right k = base k → zMerge3 base left right k = left k) := by
  constructor
  · intro hl
    unfold zMerge3 zAdd zSub
    omega
  · intro hr
    unfold zMerge3 zAdd zSub
    omega

-- 3-Way CALM Monotonicity Theorem: for positive concurrent branch additions
-- (`left = base + d1`, `right = base + d2`), any monotone query Q converges
-- identically under either merge order and bounds both branch views from above!
theorem zMerge3_calm_monotone {K Out : Type} (Q : ZSet K → ZSet Out)
    (hMono : Monotone Q) (base d1 d2 : ZSet K)
    (hd1 : IsPos d1) (hd2 : IsPos d2) :
    let left := zAdd base d1
    let right := zAdd base d2
    Q (zMerge3 base left right) = Q (zMerge3 base right left) ∧
    zLe (Q left) (Q (zMerge3 base left right)) ∧
    zLe (Q right) (Q (zMerge3 base left right)) := by
  intro left right
  have hEq : zMerge3 base left right = zAdd (zAdd base d1) d2 := by
    funext k
    unfold zMerge3 left right zAdd zSub
    dsimp only
    omega
  refine ⟨congrArg Q (zMerge3_comm base left right), ?_, ?_⟩
  · rw [hEq]
    exact (calm_monotone_confluent Q hMono base d1 d2 hd1 hd2).2.1
  · rw [hEq]
    exact (calm_monotone_confluent Q hMono base d1 d2 hd1 hd2).2.2

/-! ## 3. Key-Value 3-Way Merge with Explicit Conflict Detection -/

inductive MergeCell (V : Type) where
  | ok (v : Option V)
  | conflict (leftVal rightVal : Option V)
  deriving DecidableEq

def kvMerge3Cell {V : Type} [DecidableEq V] (base left right : Option V) : MergeCell V :=
  if left = right then .ok left
  else if left = base then .ok right
  else if right = base then .ok left
  else .conflict left right

theorem kvMerge3_comm_ok {V : Type} [DecidableEq V] (base left right : Option V)
    (v : Option V) (h : kvMerge3Cell base left right = .ok v) :
    kvMerge3Cell base right left = .ok v := by
  unfold kvMerge3Cell at h ⊢
  by_cases hlr : left = right
  · subst hlr
    simpa using h
  · have hrl : right ≠ left := fun heq => hlr heq.symm
    simp only [hlr, hrl, ↓reduceIte] at h ⊢
    by_cases hlb : left = base
    · have hrb : right ≠ base := fun heq => hlr (hlb.trans heq.symm)
      simp only [hlb, hrb, ↓reduceIte] at h ⊢
      exact h
    · by_cases hrb : right = base
      · simp only [hlb, hrb, ↓reduceIte] at h ⊢
        exact h
      · simp only [hlb, hrb, ↓reduceIte] at h
        cases h

/-! ## 4. Concrete Positive & Negative Controls -/

namespace Controls

-- Divergent concurrent overwrites of the same key MUST produce `.conflict`,
-- never silently drop either branch!
theorem divergent_overwrite_conflicts :
    kvMerge3Cell (some (0 : Nat)) (some 1) (some 2) = .conflict (some 1) (some 2) :=
  rfl

-- Convergent identical concurrent edits merge cleanly without false conflict!
theorem convergent_edit_ok :
    kvMerge3Cell (some (0 : Nat)) (some 5) (some 5) = .ok (some 5) :=
  rfl

-- Non-conflicting single-branch edit wins cleanly regardless of side.
theorem single_side_edit_ok :
    kvMerge3Cell (some (0 : Nat)) (some 0) (some 9) = .ok (some 9) ∧
    kvMerge3Cell (some (0 : Nat)) (some 9) (some 0) = .ok (some 9) :=
  ⟨rfl, rfl⟩

end Controls

#print axioms prolly_history_independent_swap
#print axioms prolly_nested_rat_canonical
#print axioms prolly_nested_obj_canonical
#print axioms merkle_tamper_detection
#print axioms zMerge3_comm
#print axioms zMerge3_left_id
#print axioms zMerge3_right_id
#print axioms zMerge3_disjoint_exact
#print axioms zMerge3_calm_monotone
#print axioms kvMerge3_comm_ok
#print axioms Controls.divergent_overwrite_conflicts
#print axioms Controls.convergent_edit_ok

end Lion.KernelV2.ProllyMerge
