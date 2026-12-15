import Core

/- UNIFY.U. A successful leaf records both the final world and the public
   answer. A blocked call contributes none even if a sibling succeeds.
   This semantics observes neither the number of paths nor their order. -/
namespace Lion.Outcome

variable {I : Interface} {A B : Type}

def leaf : Tree I A → I.World → Option (I.World × A) → Prop
  | .ret a, w, e => e = some (w, a)
  | .call c next, w, e =>
      (e = none ∧ ¬ ∃ r v, I.step c w r v) ∨
      ∃ r v, I.step c w r v ∧ leaf (next r) v e

theorem serial (t : Tree I A) (w : I.World) : ∃ e, leaf t w e := by
  induction t generalizing w with
  | ret a => exact ⟨some (w, a), rfl⟩
  | call c next ih =>
    by_cases h : ∃ r v, I.step c w r v
    · obtain ⟨r, v, move⟩ := h
      obtain ⟨e, hit⟩ := ih r v
      exact ⟨e, .inr ⟨r, v, move, hit⟩⟩
    · exact ⟨none, .inl ⟨rfl, h⟩⟩

-- Continue only on successful returns. The hidden world reaches the
-- interpreter, whereas the continuation itself receives only the answer.
def resume (k : A → Tree I B) : Option (I.World × A) → Option (I.World × B) → Prop
  | none, e => e = none
  | some (v, a), e => leaf (k a) v e

theorem leaf_bind (t : Tree I A) (k : A → Tree I B) (w : I.World) (e : Option (I.World × B)) :
    leaf (t.bind k) w e ↔ ∃ d, leaf t w d ∧ resume k d e := by
  induction t generalizing w with
  | ret a => simp only [Tree.bind, leaf, exists_eq_left, resume]
  | call c next ih =>
    constructor
    · rintro (⟨rfl, blocked⟩ | ⟨r, v, move, hit⟩)
      · exact ⟨none, .inl ⟨rfl, blocked⟩, rfl⟩
      · obtain ⟨d, first, rest⟩ := (ih r v).mp hit
        exact ⟨d, .inr ⟨r, v, move, first⟩, rest⟩
    · rintro ⟨d, (⟨rfl, blocked⟩ | ⟨r, v, move, first⟩), rest⟩
      · exact .inl ⟨rest, blocked⟩
      · exact .inr ⟨r, v, move, (ih r v).mpr ⟨d, first, rest⟩⟩

def accepts (Q : Test I A) : Option (I.World × A) → Prop
  | none => False
  | some (v, a) => Q v a

theorem may_iff (t : Tree I A) (Q : Test I A) (w : I.World) :
    t.may Q w ↔ ∃ e, leaf t w e ∧ accepts Q e := by
  induction t generalizing w with
  | ret a => simp only [Tree.may, leaf, exists_eq_left, accepts]
  | call c next ih =>
    constructor
    · rintro ⟨r, v, move, ok⟩
      obtain ⟨e, hit, pass⟩ := (ih r v).mp ok
      exact ⟨e, .inr ⟨r, v, move, hit⟩, pass⟩
    · rintro ⟨e, (⟨rfl, _⟩ | ⟨r, v, move, hit⟩), pass⟩
      · exact False.elim pass
      · exact ⟨r, v, move, (ih r v).mpr ⟨e, hit, pass⟩⟩

theorem must_iff (t : Tree I A) (Q : Test I A) (w : I.World) :
    t.must Q w ↔ ∀ e, leaf t w e → accepts Q e := by
  induction t generalizing w with
  | ret a => simp only [Tree.must, leaf, forall_eq, accepts]
  | call c next ih =>
    constructor
    · rintro ⟨enabled, all⟩ e (⟨_, blocked⟩ | ⟨r, v, move, hit⟩)
      · exact (blocked enabled).elim
      · exact (ih r v).mp (all r v move) e hit
    · intro all
      refine ⟨Classical.byContradiction (fun h => all none (.inl ⟨rfl, h⟩)), ?_⟩
      exact fun r v move => (ih r v).mpr (fun e hit => all e (.inr ⟨r, v, move, hit⟩))

-- A singleton possibility test recovers a success. Guaranteeing even
-- the trivial postcondition fails exactly when there is a blocked path.
theorem leaf_iff (t u : Tree I A) (w : I.World) :
    (∀ e, leaf t w e ↔ leaf u w e) ↔
    (∀ Q, t.may Q w ↔ u.may Q w) ∧ (∀ Q, t.must Q w ↔ u.must Q w) := by
  constructor
  · intro eq
    constructor <;> intro Q <;> simp only [may_iff, must_iff, eq]
  · rintro ⟨possible, guaranteed⟩ (_ | ⟨v, a⟩)
    · have blocked (s : Tree I A) : leaf s w none ↔ ¬s.must (fun _ _ => True) w := by
        rw [must_iff]
        constructor
        · exact fun hit all => all none hit
        · intro fails
          apply Classical.byContradiction
          intro no
          apply fails
          rintro (_ | ⟨_, _⟩) hit
          · exact (no hit).elim
          · trivial
      rw [blocked t, blocked u, guaranteed]
    · have hit (s : Tree I A) :
          leaf s w (some (v, a)) ↔ s.may (fun x y => (x, y) = (v, a)) w := by
        rw [may_iff]
        constructor
        · exact fun h => ⟨some (v, a), h, rfl⟩
        · rintro ⟨(_ | ⟨x, y⟩), h, same⟩
          · exact False.elim same
          · change (x, y) = (v, a) at same
            rw [← same]
            exact h
      rw [hit t, hit u, possible]

#print axioms serial
#print axioms leaf_bind
#print axioms may_iff
#print axioms must_iff
#print axioms leaf_iff

end Lion.Outcome
