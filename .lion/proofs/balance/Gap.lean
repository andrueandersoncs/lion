import Std

namespace Lion.Balance

-- Count occurrences strictly below k. Repeated entries can only increase
-- the inventory size. No equality test on the entries themselves is used.
def below {A : Type} (f : A → Nat) (k : Nat) : List A → Nat
  | [] => 0
  | x :: xs => if f x < k then below f k xs + 1 else below f k xs

theorem bounded {A : Type} (xs : List A) (f : A → Nat) (k : Nat) :
    below f k xs ≤ xs.length := by
  induction xs with
  | nil => exact Nat.le_refl _
  | cons x xs ih =>
    rw [below]
    split
    · exact Nat.succ_le_succ ih
    · exact Nat.le.step ih

-- Crossing a represented level counts at least one additional occurrence.
theorem crossing {A : Type} (xs : List A) (f : A → Nat) (k : Nat) :
    below f k xs ≤ below f (k+1) xs ∧
    (∀ a ∈ xs, f a = k → below f k xs < below f (k+1) xs) := by
  induction xs with
  | nil => exact ⟨Nat.le_refl _,fun _ h => by cases h⟩
  | cons x xs ih =>
    rw [below,below]
    by_cases lt : f x < k
    · rw [if_pos lt,if_pos (Nat.lt_succ_of_lt lt)]
      refine ⟨Nat.succ_le_succ ih.1,?_⟩
      intro a mem eq
      cases mem with
      | head => exact False.elim (Nat.ne_of_lt lt eq)
      | tail _ hit => exact Nat.succ_lt_succ (ih.2 a hit eq)
    rw [if_neg lt]
    by_cases next : f x < k+1
    · rw [if_pos next]
      exact ⟨Nat.le.step ih.1,fun _ _ _ => Nat.lt_succ_of_le ih.1⟩
    rw [if_neg next]
    refine ⟨ih.1,?_⟩
    intro a mem eq
    cases mem with
    | head => exact False.elim (next (Nat.lt_succ_of_le (Nat.le_of_eq eq)))
    | tail _ hit => exact ih.2 a hit eq

theorem interval {A : Type} (xs : List A) (f : A → Nat) (start width : Nat)
    (covers : ∀ i, i < width → ∃ a ∈ xs, f a = start + i) :
    width ≤ xs.length := by
  apply Nat.le_trans _ (bounded xs f (start + width))
  induction width with
  | zero => exact Nat.zero_le _
  | succ i ih =>
    obtain ⟨x,mem,eq⟩ := covers i (Nat.lt_succ_self i)
    exact Nat.lt_of_le_of_lt (ih (fun j h => covers j (Nat.lt_succ_of_lt h)))
      ((crossing xs f (start+i)).2 x mem eq)

-- The first level would force the entire block of length n+1 to occur.
theorem gap {A : Type} (as : List A) (all : ∀ a, a ∈ as) (f : A → Nat) (d : Nat)
    (rise : ∀ a, d * (as.length + 1) ≤ f a →
      f a < (d+1) * (as.length + 1) - 1 → ∃ b, f b = f a + 1)
    (a : A) : f a ≠ d * (as.length + 1) := by
  intro start
  apply Nat.not_succ_le_self as.length
  apply interval as f (d * (as.length + 1))
  intro i hi
  induction i with
  | zero => exact ⟨a,all a,start⟩
  | succ i ih =>
    obtain ⟨x,_,eq⟩ := ih (Nat.lt_of_succ_lt hi)
    have lo := Nat.le_add_right (d * (as.length + 1)) i
    have up : d * (as.length + 1) + i < (d+1) * (as.length + 1) - 1 := by
      rw [Nat.succ_mul]
      exact Nat.add_lt_add_left (Nat.lt_of_succ_lt_succ hi) _
    obtain ⟨b,hit⟩ := rise x (eq.symm ▸ lo) (eq.symm ▸ up)
    exact ⟨b,all b,hit.trans (congrArg Nat.succ eq)⟩

#print axioms bounded
#print axioms crossing
#print axioms interval
#print axioms gap

end Lion.Balance
