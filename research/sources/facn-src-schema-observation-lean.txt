/-
  Header-Only Schema Observation Soundness (`packages/fatedb/src/storage/operations.ts: tagsOf`).

  Each segment header summarizes per-(field, valueTag) counts `(asserted, retracted)` of tuples
  whose last write inside that segment asserts vs. retracts the tuple. `tagsOf` classifies a tag
  from those header counts alone as:
    - `active`   if some layer `i` asserts strictly more distinct tuples than the sum of
                 retractions across all later layers `j > i`;
    - `inactive` if no layer asserts any tuple of that tag;
    - `open`     otherwise (resolved by exact `activeFacts()` fallback).

  We prove zero false positives (`tagsOf_active_sound`), zero false negatives
  (`tagsOf_inactive_sound`), and exactness when `open` falls back to ground truth.
-/

namespace FateDB.SchemaObservation

/-- Per-layer summary counts for a fixed `(field, tag)`. -/
structure TagCount where
  asserted : Nat
  retracted : Nat
  deriving Repr, DecidableEq

/-- Classification produced by `tagsOf` from header summaries alone. -/
inductive TagStatus where
  | active
  | open_
  | inactive
  deriving Repr, DecidableEq

/-- Sum of retractions in a list of later layers. -/
def sumRetracted : List TagCount → Nat
  | [] => 0
  | c :: cs => c.retracted + sumRetracted cs

/-- Whether any layer `i` has `asserted_i > Σ_{j > i} retracted_j`. -/
def hasDominantLayer : List TagCount → Bool
  | [] => false
  | c :: cs => decide (c.asserted > sumRetracted cs) || hasDominantLayer cs

/-- Whether any layer asserts at least one tuple. -/
def hasAnyAsserted : List TagCount → Bool
  | [] => false
  | c :: cs => decide (c.asserted > 0) || hasAnyAsserted cs

/-- Header-only classifier matching `tagsOf` in `storage/operations.ts`. -/
def classifyTag (layers : List TagCount) : TagStatus :=
  if hasDominantLayer layers then .active
  else if hasAnyAsserted layers then .open_
  else .inactive

/-- Ground-truth per-layer lists of tuples whose last write in layer `i` asserts or retracts them. -/
structure ConcreteLayer (α : Type) where
  asserted : List α
  retracted : List α

/-- Abstract tuple activity after applying layers oldest-to-newest (a fold left over layers). -/
def activeAfterFold [DecidableEq α] (x : α) (acc : Bool) : List (ConcreteLayer α) → Bool
  | [] => acc
  | l :: ls =>
    let next := if x ∈ l.asserted then true else if x ∈ l.retracted then false else acc
    activeAfterFold x next ls

/-- Tuple `x` is active after applying layers `ls` starting from empty (`false`). -/
def activeAfter [DecidableEq α] (x : α) (ls : List (ConcreteLayer α)) : Bool :=
  activeAfterFold x false ls

/-- All retracted tuples across a list of layers. -/
def allRetracted : List (ConcreteLayer α) → List α
  | [] => []
  | l :: ls => l.retracted ++ allRetracted ls

/-- Once `acc = true`, if no remaining layer retracts `x`, `activeAfterFold` stays `true`. -/
theorem activeAfterFold_true_of_not_retracted [DecidableEq α]
    (x : α) (ls : List (ConcreteLayer α))
    (hNotR : ∀ l' ∈ ls, x ∉ l'.retracted) :
    activeAfterFold x true ls = true := by
  induction ls with
  | nil => rfl
  | cons l rest ih =>
    simp only [activeAfterFold]
    have hNotRL : x ∉ l.retracted := hNotR l (List.Mem.head _)
    have hNotRRest : ∀ l' ∈ rest, x ∉ l'.retracted := fun l' hm => hNotR l' (List.Mem.tail _ hm)
    by_cases hA : x ∈ l.asserted
    · simp only [hA, ↓reduceIte]; exact ih hNotRRest
    · simp only [hA, hNotRL, ↓reduceIte]; exact ih hNotRRest

/-- Monotonicity of `activeAfterFold` in the initial accumulator (`false ≤ acc`). -/
theorem activeAfterFold_mono [DecidableEq α] (x : α) (acc : Bool) (ls : List (ConcreteLayer α))
    (h : activeAfterFold x false ls = true) : activeAfterFold x acc ls = true := by
  induction ls generalizing acc with
  | nil => cases h
  | cons l rest ih =>
    simp only [activeAfterFold] at h ⊢
    by_cases hA : x ∈ l.asserted
    · simp only [hA, ↓reduceIte] at h ⊢; exact h
    · by_cases hR : x ∈ l.retracted
      · simp only [hA, hR, ↓reduceIte] at h ⊢; exact h
      · simp only [hA, hR, ↓reduceIte] at h ⊢; exact ih acc h

/-- A tuple asserted in layer `l` and never retracted in any later layer `ls` is active! -/
theorem asserted_not_retracted_is_active [DecidableEq α]
    (x : α) (l : ConcreteLayer α) (ls : List (ConcreteLayer α))
    (hA : x ∈ l.asserted)
    (hNotR : ∀ l' ∈ ls, x ∉ l'.retracted) :
    activeAfter x (l :: ls) = true := by
  simp only [activeAfter, activeAfterFold, hA, ↓reduceIte]
  exact activeAfterFold_true_of_not_retracted x ls hNotR

/-- Pigeonhole lemma: if a nodup list `xs` is strictly longer than `ys`, some `x ∈ xs` is not in `ys`. -/
theorem exists_mem_not_mem_of_length_gt [DecidableEq α]
    (xs ys : List α) (hNodup : xs.Nodup) (hLen : ys.length < xs.length) :
    ∃ x ∈ xs, x ∉ ys := by
  induction xs generalizing ys with
  | nil => simp at hLen
  | cons a as ih =>
    by_cases ha : a ∈ ys
    · have hNodupAs : as.Nodup := (List.nodup_cons.mp hNodup).2
      have haNotAs : a ∉ as := (List.nodup_cons.mp hNodup).1
      let ys' := ys.erase a
      have hEraseLen : ys'.length < ys.length := by
        have hEq : ys'.length = ys.length - 1 := List.length_erase_of_mem ha
        have hPos : 0 < ys.length := List.length_pos_of_mem ha
        omega
      have hLen' : ys'.length < as.length := by
        simp only [List.length_cons] at hLen
        omega
      rcases ih ys' hNodupAs hLen' with ⟨x, hxAs, hxNotYs'⟩
      refine ⟨x, List.Mem.tail _ hxAs, ?_⟩
      intro hxYs
      have hNe : x ≠ a := fun hEq => haNotAs (hEq ▸ hxAs)
      have : x ∈ ys' := (List.mem_erase_of_ne hNe).mpr hxYs
      exact hxNotYs' this
    · exact ⟨a, List.Mem.head _, ha⟩

/-- Length of `allRetracted` equals `sumRetracted` of the summary counts. -/
theorem length_allRetracted_eq_sum (ls : List (ConcreteLayer α)) :
    (allRetracted ls).length = sumRetracted (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) := by
  induction ls with
  | nil => rfl
  | cons l rest ih =>
    simp [allRetracted, sumRetracted, List.length_append, ih]

/-- If `x ∉ allRetracted ls`, then no layer in `ls` retracts `x`. -/
theorem not_mem_allRetracted_implies (x : α) (ls : List (ConcreteLayer α))
    (h : x ∉ allRetracted ls) : ∀ l ∈ ls, x ∉ l.retracted := by
  induction ls with
  | nil => intro _ hm; cases hm
  | cons l rest ih =>
    simp only [allRetracted, List.mem_append, not_or] at h
    intro l' hm
    cases hm with
    | head => exact h.1
    | tail _ hmr => exact ih h.2 l' hmr

/-- Dominant layer helper directly on `hasDominantLayer`. -/
theorem hasDominantLayer_implies_exists_active [DecidableEq α] (ls : List (ConcreteLayer α))
    (hNodup : ∀ l ∈ ls, l.asserted.Nodup)
    (hDom : hasDominantLayer (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = true) :
    ∃ x, activeAfter x ls = true := by
  induction ls with
  | nil => simp [hasDominantLayer] at hDom
  | cons l rest ih =>
    simp only [List.map_cons, hasDominantLayer, Bool.or_eq_true, decide_eq_true_eq] at hDom
    rcases hDom with hGt | hRest
    · rw [← length_allRetracted_eq_sum] at hGt
      have hNodupL : l.asserted.Nodup := hNodup l (List.Mem.head _)
      rcases exists_mem_not_mem_of_length_gt l.asserted (allRetracted rest) hNodupL hGt with ⟨x, hxA, hxNotR⟩
      exact ⟨x, asserted_not_retracted_is_active x l rest hxA (not_mem_allRetracted_implies x rest hxNotR)⟩
    · rcases ih (fun l' hm => hNodup l' (List.Mem.tail _ hm)) hRest with ⟨x, hxAct⟩
      refine ⟨x, ?_⟩
      simp only [activeAfter, activeAfterFold]
      exact activeAfterFold_mono x _ rest hxAct

/--
  **Main Theorem 1a (Zero False Positives):**
  Whenever `classifyTag` returns `.active` from header counts alone, there MUST exist at least one
  tuple `x` that is genuinely active in the merged graph.
-/
theorem tagsOf_active_sound [DecidableEq α] (ls : List (ConcreteLayer α))
    (hNodup : ∀ l ∈ ls, l.asserted.Nodup)
    (hCls : classifyTag (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = .active) :
    ∃ x, activeAfter x ls = true := by
  have hDom : hasDominantLayer (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = true := by
    unfold classifyTag at hCls
    split at hCls
    · assumption
    · split at hCls <;> cases hCls
  exact hasDominantLayer_implies_exists_active ls hNodup hDom

/-- No asserted helper directly on `hasAnyAsserted = false`. -/
theorem not_hasAnyAsserted_implies_none_active [DecidableEq α] (ls : List (ConcreteLayer α))
    (hNoA : hasAnyAsserted (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = false) :
    ∀ x, activeAfter x ls = false := by
  intro x
  induction ls with
  | nil => rfl
  | cons l rest ih =>
    simp only [List.map_cons, hasAnyAsserted, Bool.or_eq_false_iff, decide_eq_false_iff_not] at hNoA
    have hNil : l.asserted = [] := List.eq_nil_of_length_eq_zero (Nat.eq_zero_of_not_pos hNoA.1)
    have hRest : activeAfter x rest = false := ih hNoA.2
    simp only [activeAfter, activeAfterFold, hNil, List.not_mem_nil, ↓reduceIte]
    split <;> exact hRest

/--
  **Main Theorem 1b (Zero False Negatives):**
  Whenever `classifyTag` returns `.inactive`, NO tuple can be active in the merged graph.
-/
theorem tagsOf_inactive_sound [DecidableEq α] (ls : List (ConcreteLayer α))
    (hCls : classifyTag (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = .inactive) :
    ∀ x, activeAfter x ls = false := by
  have hNoA : hasAnyAsserted (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) = false := by
    unfold classifyTag at hCls
    split at hCls
    · cases hCls
    · split at hCls
      · cases hCls
      · rename_i hF; exact Bool.eq_false_iff.mpr hF
  exact not_hasAnyAsserted_implies_none_active ls hNoA

/--
  **Main Theorem 1c (Exact Resolution with Open Fallback):**
  Resolving `.active => true`, `.inactive => false`, and `.open_ => exactOracle` matches exact
  ground-truth tag activity on every input.
-/
theorem tagsOf_with_fallback_exact [DecidableEq α] (ls : List (ConcreteLayer α))
    (hNodup : ∀ l ∈ ls, l.asserted.Nodup)
    (hasActive : Bool) (hOracle : hasActive = true ↔ ∃ x, activeAfter x ls = true) :
    (match classifyTag (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩) with
     | .active => true
     | .inactive => false
     | .open_ => hasActive) = true ↔ ∃ x, activeAfter x ls = true := by
  cases hC : classifyTag (ls.map fun l => ⟨l.asserted.length, l.retracted.length⟩)
  · simp only [true_iff]
    exact tagsOf_active_sound ls hNodup hC
  · exact hOracle
  · simp only [Bool.false_eq_true, false_iff, not_exists]
    intro x hAct
    have hF := tagsOf_inactive_sound ls hC x
    rw [hF] at hAct; cases hAct

end FateDB.SchemaObservation
