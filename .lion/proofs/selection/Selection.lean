import Std

/- SELECT.1. Every requirement tests one complete candidate at a fixed price.
   Only the retained list must be finite. Neither the original candidates
   nor the admitted requirements need be enumerable. -/
namespace Selection

variable {α : Type} (original : α → Prop) (admits : (α → Prop) → Prop)
  (cost : α → Nat) (kept : List α)

def Covers :=
  ∀ x, original x → ∀ p, admits p → p x → ∃ y ∈ kept, cost y ≤ cost x ∧ p y

def Replaces :=
  ∀ x, original x → ∃ y ∈ kept, cost y ≤ cost x ∧ ∀ p, admits p → p x → p y

-- Equality at every budget captures infeasibility and the least feasible price.
theorem budgets_iff (subset : ∀ y ∈ kept, original y) :
    (∀ p, admits p → ∀ b, (∃ x, original x ∧ cost x ≤ b ∧ p x) ↔
      (∃ y ∈ kept, cost y ≤ b ∧ p y)) ↔ Covers original admits cost kept := by
  constructor
  · intro h x hx p hp px
    exact (h p hp (cost x)).mp ⟨x, hx, Nat.le_refl _, px⟩
  · intro h p hp b
    constructor
    · rintro ⟨x, hx, cheap, px⟩
      obtain ⟨y, hy, le, py⟩ := h x hx p hp px
      exact ⟨y, hy, Nat.le_trans le cheap, py⟩
    · rintro ⟨y, hy, cheap, py⟩
      exact ⟨y, subset y hy, cheap, py⟩

-- A single retained candidate cannot change between tests.
theorem singleton_iff (top : admits (fun _ => True)) (y : α) :
    Covers original admits cost [y] ↔ Replaces original admits cost [y] := by
  simp only [Covers, Replaces, List.mem_singleton, exists_eq_left]
  constructor
  · exact fun h x hx => ⟨(h x hx _ top trivial).1, fun p hp px => (h x hx p hp px).2⟩
  · exact fun h x hx p hp px => ⟨(h x hx).1, (h x hx).2 p hp px⟩

variable (top : admits (fun _ => True))
  (conj : ∀ p q, admits p → admits q → admits (fun z => p z ∧ q z))

include top conj

-- For this x, conjoin one distinguishing test per retained candidate
-- that fails any demand of x. The resulting test still accepts x.
private theorem combined (x : α) :
    ∃ p, admits p ∧ p x ∧ ∀ y ∈ kept, p y → ∀ q, admits q → q x → q y := by
  classical
  induction kept with
  | nil => exact ⟨_, top, trivial, by simp⟩
  | cons y ys ih =>
    obtain ⟨p, hp, px, rest⟩ := ih
    by_cases diff : ∃ q, admits q ∧ q x ∧ ¬ q y
    · obtain ⟨q, hq, qx, fails⟩ := diff
      refine ⟨_, conj p q hp hq, ⟨px, qx⟩, ?_⟩
      intro z hz h
      rcases List.mem_cons.mp hz with rfl | hz
      · exact (fails h.2).elim
      · exact rest z hz h.1
    · refine ⟨p, hp, px, ?_⟩
      intro z hz h
      rcases List.mem_cons.mp hz with rfl | hz
      · intro q hq qx
        exact Classical.byContradiction fun fails => diff ⟨q, hq, qx, fails⟩
      · exact rest z hz h

theorem coverage_iff : Covers original admits cost kept ↔ Replaces original admits cost kept := by
  constructor
  · intro h x hx
    obtain ⟨p, hp, px, all⟩ := combined admits kept top conj x
    obtain ⟨y, hy, cheap, py⟩ := h x hx p hp px
    exact ⟨y, hy, cheap, all y hy py⟩
  · intro h x hx p hp px
    obtain ⟨y, hy, cheap, all⟩ := h x hx
    exact ⟨y, hy, cheap, all p hp px⟩

theorem profile_iff (neg : ∀ p, admits p → admits (fun z => ¬ p z)) :
    Covers original admits cost kept ↔
      ∀ x, original x → ∃ y ∈ kept, cost y ≤ cost x ∧ ∀ p, admits p → (p x ↔ p y) := by
  rw [coverage_iff original admits cost kept top conj]
  constructor
  · intro h x hx
    obtain ⟨y, hy, cheap, all⟩ := h x hx
    refine ⟨y, hy, cheap, fun p hp => ⟨all p hp, fun py => ?_⟩⟩
    exact Classical.byContradiction fun fails => all _ (neg p hp) fails py
  · intro h x hx
    obtain ⟨y, hy, cheap, all⟩ := h x hx
    exact ⟨y, hy, cheap, fun p hp => (all p hp).mp⟩

#print axioms budgets_iff
#print axioms singleton_iff
#print axioms coverage_iff
#print axioms profile_iff

end Selection
