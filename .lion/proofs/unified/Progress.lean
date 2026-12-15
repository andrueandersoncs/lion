import Outcomes

namespace Lion.Progress
open Outcome
variable {I : Interface} {A : Type}

def agrees (t : Tree I A) (w : I.World) :=
  ∀ Q, t.may Q w ↔ t.must Q w

def single (t : Tree I A) (w : I.World) :=
  ∃ v a, ∀ e, leaf t w e ↔ e = some (v,a)

-- UNIFY.R. Equality of tests needs a separate witness of success.
theorem corrected (t : Tree I A) (w : I.World) :
    single t w ↔ t.may (fun _ _ => True) w ∧ agrees t w := by
  constructor
  · rintro ⟨v,a,only⟩
    constructor
    · exact (may_iff _ _ _).mpr ⟨some (v,a),(only _).mpr rfl,trivial⟩
    · intro Q
      simp only [may_iff,must_iff,only,exists_eq_left,forall_eq]
  · rintro ⟨success,same⟩
    obtain ⟨e,hit,ok⟩ := (may_iff _ _ _).mp success
    rcases e with _ | ⟨v,a⟩
    · exact False.elim ok
    let Q : Test I A := fun x b => (x,b) = (v,a)
    have seen := (may_iff t Q w).mpr ⟨some (v,a),hit,rfl⟩
    have every := (must_iff t Q w).mp ((same Q).mp seen)
    refine ⟨v,a,fun e => ⟨fun h => ?_,fun eq => eq.symm ▸ hit⟩⟩
    have pass := every e h
    cases e with
    | none => exact False.elim pass
    | some pair => exact congrArg some pass

-- The original forecast missed exactly the second disjunct.
theorem classify (t : Tree I A) (w : I.World) :
    agrees t w ↔ single t w ∨ (∀ e, leaf t w e ↔ e = none) := by
  constructor
  · intro same
    by_cases success : t.may (fun _ _ => True) w
    · exact .inl ((corrected t w).mpr ⟨success,same⟩)
    have blocked : ∀ e, leaf t w e → e = none := by
      rintro (_ | ⟨v,a⟩) hit
      · rfl
      · exact False.elim (success ((may_iff _ _ _).mpr ⟨some (v,a),hit,trivial⟩))
    obtain ⟨d,hit⟩ := serial t w
    exact .inr (fun e => ⟨blocked e,fun h => (show d = e from (blocked d hit).trans h.symm) ▸ hit⟩)
  · rintro (one | empty)
    · exact ((corrected t w).mp one).2
    · intro Q
      simp only [may_iff,must_iff,empty,exists_eq_left,forall_eq]

#print axioms corrected
#print axioms classify
end Lion.Progress
