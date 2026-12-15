import Std

/- ANS.1, Blass's question morphisms with identity on instances.
   The translator sees only the source answer, never the hidden world. -/
namespace Answers

variable {W A B C : Type}

def Resolves (Q : W → A → Prop) (S : W → Prop) (a : A) :=
  ∀ w, S w → Q w a

def Determines (Q : W → A → Prop) (R : W → B → Prop) :=
  ∀ S : W → Prop, (∃ w, S w) → (∃ a, Resolves Q S a) → ∃ b, Resolves R S b

def Translates (Q : W → A → Prop) (R : W → B → Prop) (f : A → B) :=
  ∀ w a, Q w a → R w (f a)

variable {Q : W → A → Prop} {R : W → B → Prop} {T : W → C → Prop}

-- Each answer must work on its entire support. Only unused answers need
-- an arbitrary target value to make the function total.
theorem translation_iff [Nonempty B] : Determines Q R ↔ ∃ f, Translates Q R f := by
  constructor
  · intro keep
    have each : ∀ a, ∃ b, ∀ w, Q w a → R w b := by
      intro a
      by_cases used : ∃ w, Q w a
      · exact keep (fun w => Q w a) used ⟨a, fun _ h => h⟩
      · exact ⟨Classical.choice ‹Nonempty B›, fun w h => (used ⟨w, h⟩).elim⟩
    obtain ⟨f, hf⟩ := Classical.axiomOfChoice each
    exact ⟨f, fun w a => hf a w⟩
  · rintro ⟨f, hf⟩ S _ ⟨a, ha⟩
    exact ⟨f a, fun w hw => hf w a (ha w hw)⟩

theorem compose {f : A → B} {g : B → C}
    (hf : Translates Q R f) (hg : Translates R T g) : Translates Q T (g ∘ f) :=
  fun w a h => hg w (f a) (hf w a h)

def Exact (q : W → A) (w : W) (a : A) := q w = a

theorem exact_iff (q : W → A) (r : W → B) :
    Determines (Exact q) (Exact r) ↔ ∀ w v, q w = q v → r w = r v := by
  constructor
  · intro keep w v same
    obtain ⟨b, hb⟩ := keep (fun z => q z = q v) ⟨v, rfl⟩ ⟨q v, fun _ h => h⟩
    exact Eq.trans (hb w same) (Eq.symm (hb v rfl))
  · rintro refine S ⟨w, hw⟩ ⟨a, ha⟩
    exact ⟨r w, fun v hv => refine v w (Eq.trans (ha v hv) (Eq.symm (ha w hw)))⟩

#print axioms translation_iff
#print axioms compose
#print axioms exact_iff

end Answers
