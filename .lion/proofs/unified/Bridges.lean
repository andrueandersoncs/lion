import Core
import Answers
import Preserve
import Step
import Selection

/- UNIFY.U. Use the earlier specifications unchanged. Validity of a return
   translates an answer. Validity of a call quantifies over live successors.
   In the last two examples the hidden state is the *request*. -/
namespace Lion.Bridge

variable {W A B O J : Type}

-- No commands. The input answer is the program's only information.
def staticWorld (W : Type) : Interface :=
  ⟨W, Empty, fun _ => Empty, fun c => nomatch c⟩

def Pure (P : W → A → Prop) (Q : W → B → Prop) (f : A → B) :=
  Valid (guaranteed (staticWorld W)) ⟨A, P⟩ ⟨B, Q⟩ (fun a => .ret (f a))

theorem translation_iff (P : W → A → Prop) (Q : W → B → Prop) (f : A → B) :
    Pure P Q f ↔ Answers.Translates P Q f := Iff.rfl

theorem determination_iff [Nonempty B] (P : W → A → Prop) (Q : W → B → Prop) :
    Answers.Determines P Q ↔ ∃ f, Pure P Q f :=
  Answers.translation_iff

theorem exact_iff [Nonempty B] (q : W → A) (r : W → B) :
    (∃ f, Pure (Answers.Exact q) (Answers.Exact r) f) ↔
      ∀ w v, q w = q v → r w = r v :=
  (determination_iff _ _).symm.trans (Answers.exact_iff q r)

-- A single command with visible report O. Neither w nor v is passed to f.
def single (T : W → O → W → Prop) : Interface := ⟨W, Unit, fun _ => O, fun _ => T⟩

def Respond (T : W → O → W → Prop) (S : W → Prop) (Q : W → A → Prop) (f : O → A) :=
  Valid (guaranteed (single T)) ⟨Unit, fun w _ => S w⟩ ⟨A, Q⟩
    (fun _ => .call () (fun o => .ret (f o)))

theorem step_iff (T : W → O → W → Prop) (S : W → Prop) (Q : W → A → Prop) (f : O → A) :
    Respond T S Q f ↔ ∀ w, S w → Step.Before T Q w f :=
  ⟨fun h w => h w (), fun h w _ => h w⟩

theorem policy_iff [Nonempty A] (T : W → O → W → Prop) (S : W → Prop) (Q : W → A → Prop) :
    (∃ f, Respond T S Q f) ↔
      (∀ w, S w → Step.Enabled T w) ∧
      ∀ o, (∃ v, Step.After T S o v) → ∃ a, ∀ v, Step.After T S o v → Q v a :=
  (exists_congr (step_iff T S Q)).trans (Step.policy_iff T Q S)

theorem read_iff (P : W → O → Prop) (Q : W → A → Prop) (f : O → A)
    (total : ∀ w, ∃ o, P w o) :
    Respond (Step.readOnly P) (fun _ => True) Q f ↔ Pure P Q f := by
  rw [step_iff, translation_iff]
  simpa only [true_implies] using Step.read_iff P Q f total

-- none demands permission even if no particular observation can be saved.
-- some i demands that the permitted answer keep observation i unchanged.
def requested (C : W → Prop) (Q : J → W → A) (s : W) : Option J → Unit → Prop
  | none, _ => True
  | some i, _ => ∃ y, C y ∧ Q i y = Q i s

def kept (C : W → Prop) (Q : J → W → A) (s : W) : Option J → W → Prop
  | none, x => C x
  | some i, x => C x ∧ Q i x = Q i s

theorem least_iff (C : W → Prop) (Q : J → W → A) (s x : W) :
    Preserve.Least C Q s x ↔ Pure (requested C Q s) (kept C Q s) (fun _ => x) := by
  rw [translation_iff]
  constructor
  · rintro ⟨allowed, best⟩ (_ | i) _ h
    · exact allowed
    · obtain ⟨y, cy, same⟩ := h
      exact ⟨allowed, Classical.byContradiction (fun diff => best y cy i diff same)⟩
  · intro h
    exact ⟨h none () trivial, fun y cy i diff same => diff (h (some i) () ⟨y, cy, same⟩).2⟩

-- The input type contains only available candidates. An admitted predicate
-- and a budget form a hidden instance shared by the two questions.
def offer (admits : (A → Prop) → Prop) (cost : A → Nat) (pool : A → Prop)
    (w : {p // admits p} × Nat) (x : {a // pool a}) :=
  cost x.val ≤ w.2 ∧ w.1.val x.val

theorem selection_iff (original : A → Prop) (admits : (A → Prop) → Prop)
    (cost : A → Nat) (remaining : List A)
    (subset : ∀ y ∈ remaining, original y) (top : admits (fun _ => True))
    (conj : ∀ p q, admits p → admits q → admits (fun z => p z ∧ q z)) :
    (∀ p, admits p → ∀ b, (∃ x, original x ∧ cost x ≤ b ∧ p x) ↔
      (∃ y ∈ remaining, cost y ≤ b ∧ p y)) ↔
    ∃ f, Pure (offer admits cost original) (offer admits cost (· ∈ remaining)) f := by
  rw [Selection.budgets_iff original admits cost remaining subset,
    Selection.coverage_iff original admits cost remaining top conj]
  constructor
  · intro replace
    have each : ∀ x : {a // original a}, ∃ y : {a // a ∈ remaining},
        cost y.val ≤ cost x.val ∧ ∀ p, admits p → p x.val → p y.val := by
      intro x
      obtain ⟨y, hy, price, keeps⟩ := replace x.val x.property
      exact ⟨⟨y, hy⟩, price, keeps⟩
    obtain ⟨f, hf⟩ := Classical.axiomOfChoice each
    refine ⟨f, (translation_iff _ _ _).mpr ?_⟩
    rintro ⟨⟨p,hp⟩,b⟩ x ⟨price,yes⟩
    exact ⟨Nat.le_trans (hf x).1 price, (hf x).2 p hp yes⟩
  · rintro ⟨f, valid⟩ x hx
    have translate := (translation_iff _ _ _).mp valid
    let a : {x // original x} := ⟨x,hx⟩
    have base := translate (⟨_,top⟩,cost x) a ⟨Nat.le_refl _,trivial⟩
    exact ⟨(f a).val, (f a).property, base.1,
      fun p hp yes => (translate (⟨p,hp⟩,cost x) a ⟨Nat.le_refl _,yes⟩).2⟩

-- Nonemptiness is needed by the general determination theorem for unused
-- inputs. The subtype argument above works even for an empty retained list.
theorem selection_determines (original : A → Prop) (admits : (A → Prop) → Prop)
    (cost : A → Nat) (remaining : List A) (inhabited : ∃ y, y ∈ remaining)
    (subset : ∀ y ∈ remaining, original y) (top : admits (fun _ => True))
    (conj : ∀ p q, admits p → admits q → admits (fun z => p z ∧ q z)) :
    (∀ p, admits p → ∀ b, (∃ x, original x ∧ cost x ≤ b ∧ p x) ↔
      (∃ y ∈ remaining, cost y ≤ b ∧ p y)) ↔
    Answers.Determines (offer admits cost original) (offer admits cost (· ∈ remaining)) := by
  obtain ⟨y,hy⟩ := inhabited
  letI : Nonempty {a // a ∈ remaining} := ⟨⟨y,hy⟩⟩
  exact (selection_iff original admits cost remaining subset top conj).trans
    (determination_iff _ _).symm

#print axioms translation_iff
#print axioms determination_iff
#print axioms exact_iff
#print axioms step_iff
#print axioms policy_iff
#print axioms read_iff
#print axioms least_iff
#print axioms selection_iff
#print axioms selection_determines

end Lion.Bridge
