import Std

/- BRANCH.1 assumes each branch expands exactly the vertices reachable
   without touching an already visited vertex. This file proves consequences
   of that assumption. The separate experiment checks it against Lion. -/
namespace Branches

variable {α : Type} (E : α → α → Prop) (V : α → Prop)

inductive Reach (seed : α) : α → Prop where
  | start : ¬ V seed → Reach seed seed
  | step {x y} : Reach seed x → E x y → ¬ V y → Reach seed y

def mark (a x : α) := V x ∨ Reach E V a x

variable (a b x : α)

-- Once a path from b enters a's region, every remaining vertex is also
-- reachable from a. So paths ending outside that region avoid it entirely.
theorem second_iff :
    Reach E (mark E V a) b x ↔ Reach E V b x ∧ ¬ Reach E V a x := by
  constructor
  · intro path
    induction path with
    | start fresh => exact ⟨.start (fun v => fresh (.inl v)), fun r => fresh (.inr r)⟩
    | step _ edge fresh ih =>
      exact ⟨.step ih.1 edge (fun v => fresh (.inl v)), fun r => fresh (.inr r)⟩
  · rintro ⟨path, outside⟩
    induction path with
    | start fresh => exact .start (fun h => h.elim fresh outside)
    | step _ edge fresh ih =>
      exact .step (ih (fun r => outside (.step r edge fresh))) edge
        (fun h => h.elim fresh outside)

-- Compare the same branch in the two orders, even when a and b coincide.
def SameOwners :=
  (Reach E V a x ↔ Reach E (mark E V b) a x) ∧
  (Reach E V b x ↔ Reach E (mark E V a) b x)

theorem stable_iff : SameOwners E V a b x ↔ ¬ (Reach E V a x ∧ Reach E V b x) := by
  unfold SameOwners
  rw [second_iff, second_iff]
  constructor
  · exact fun h both => (h.1.mp both.1).2 both.2
  · intro disjoint
    exact ⟨⟨fun ha => ⟨ha, fun hb => disjoint ⟨ha, hb⟩⟩, And.left⟩,
           ⟨fun hb => ⟨hb, fun ha => disjoint ⟨ha, hb⟩⟩, And.left⟩⟩

theorem order_law :
    (∀ v, mark E (mark E V a) b v ↔ mark E (mark E V b) a v) ∧
    (∀ v, ¬ SameOwners E V a b v ↔ Reach E V a v ∧ Reach E V b v) ∧
    ((∀ v, SameOwners E V a b v) ↔ ∀ v, ¬ (Reach E V a v ∧ Reach E V b v)) := by
  refine ⟨?_, ?_, ?_⟩
  · intro v
    show (mark E V a v ∨ Reach E (mark E V a) b v) ↔
         (mark E V b v ∨ Reach E (mark E V b) a v)
    rw [second_iff, second_iff]
    by_cases ha : Reach E V a v <;> by_cases hb : Reach E V b v <;> simp [mark, ha, hb]
  · intro v
    rw [stable_iff, Classical.not_not]
  · simp only [stable_iff]

#print axioms second_iff
#print axioms order_law

end Branches
