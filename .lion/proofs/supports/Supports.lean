import Conflict

namespace Lion.Supports
open Conflict

variable {W P : Type} [DecidableEq W]

-- Each edge is finite, even when the universe and families are infinite.
def present : List W → Belief W
  | [], _ => false
  | x :: xs, w => if w = x then true else present xs w

theorem occurs (e : List W) (w : W) : present e w = true ↔ w ∈ e := by
  induction e with
  | nil => exact ⟨fun h => Bool.noConfusion h,fun h => by cases h⟩
  | cons x xs ih =>
    rw [present]
    split
    · rename_i eq
      exact ⟨fun _ => eq.symm ▸ List.Mem.head xs,fun _ => rfl⟩
    · rename_i ne
      constructor
      · exact fun h => .tail x (ih.mp h)
      · intro m
        cases m with
        | head => exact False.elim (ne rfl)
        | tail _ i => exact ih.mpr i

theorem feasible (f g : Family W) :
    Refines f g ↔ ∀ b, Blocks f b → Blocks g b := by
  constructor
  · exact fun h b => transport h b
  · intro h e m
    obtain ⟨d,n,sub⟩ := h (present e) ⟨e,m,fun w i => (occurs _ _).mpr i⟩
    exact ⟨d,n,fun w i => (occurs _ _).mp (sub w i)⟩

/- Assumptions on nonnegative charges. Adding a charge cannot decrease
   the bill. Adjacent charges commute. A zero budget forbids any nonzero
   charge. The concrete scale below includes an unreachable price. -/
structure Scale (P : Type) where
  zero : P
  add : P → P → P
  le : P → P → Prop
  refl : ∀ p, le p p
  trans : ∀ {p q r}, le p q → le q r → le p r
  unit : ∀ p, add zero p = p
  extend : ∀ p q, le q (add p q)
  mono : ∀ p {q r}, le q r → le (add p q) (add p r)
  swap : ∀ p q r, add p (add q r) = add q (add p r)
  strict : ∀ p q, le (add p q) zero → p = zero

namespace Scale
variable (s : Scale P)

def waive (p : W → P) (x w : W) := if w = x then s.zero else p w

-- After one charge all later occurrences of that ingredient are free.
def bill (p : W → P) : List W → P
  | [] => s.zero
  | x :: xs => s.add (p x) (bill (s.waive p x) xs)

def Within (f : Family W) (p : W → P) (k : P) :=
  ∃ e, f e ∧ s.le (s.bill p e) k

def Dominates (g f : Family W) := ∀ p k, s.Within f p k → s.Within g p k

private theorem congruent (e : List W) (p q : W → P) (h : ∀ w, p w = q w) :
    s.bill p e = s.bill q e := by
  induction e generalizing p q with
  | nil => rfl
  | cons x xs ih =>
    rw [bill,bill,h x]
    apply congrArg
    apply ih
    intro w
    unfold waive
    rw [h w]

-- Paying for x up front always suffices, whether or not it occurs.
theorem prepay (d : List W) (p : W → P) (x : W) :
    s.le (s.bill p d) (s.add (p x) (s.bill (s.waive p x) d)) := by
  induction d generalizing p with
  | nil => exact s.extend _ _
  | cons y ys ih =>
    rw [bill,bill]
    by_cases e : y = x
    · subst y
      have twice : s.bill (s.waive (s.waive p x) x) ys = s.bill (s.waive p x) ys := by
        apply s.congruent
        intro w
        unfold waive
        split <;> rfl
      have free : s.waive p x x = s.zero := if_pos rfl
      rw [free,twice,s.unit]
      exact s.refl _
    · have commute : s.bill (s.waive (s.waive p x) y) ys =
          s.bill (s.waive (s.waive p y) x) ys := by
        apply s.congruent
        intro w
        unfold waive
        split <;> split <;> rfl
      have unchanged : s.waive p x y = p y := if_neg e
      have price : s.waive p y x = p x := if_neg (Ne.symm e)
      have h := ih (s.waive p y)
      rw [price] at h
      rw [unchanged,commute,s.swap]
      exact s.mono _ h

private theorem free (d : List W) (p : W → P) (h : ∀ w ∈ d, p w = s.zero) :
    s.bill p d = s.zero := by
  induction d generalizing p with
  | nil => rfl
  | cons x xs ih =>
    rw [bill,h x (.head _),s.unit]
    apply ih
    intro w m
    unfold waive
    split
    · rfl
    · exact h w (.tail _ m)

private theorem subsetOrFree (d e : List W) (p : W → P)
    (sub : ∀ w ∈ d, w ∈ e ∨ p w = s.zero) : s.le (s.bill p d) (s.bill p e) := by
  induction e generalizing p with
  | nil =>
    have all : ∀ w ∈ d, p w = s.zero := by
      intro w h
      rcases sub w h with m | z
      · cases m
      · exact z
    rw [s.free d p all]
    exact s.refl _
  | cons x xs ih =>
    apply s.trans (s.prepay d p x)
    apply s.mono
    apply ih
    intro w m
    rcases sub w m with i | z
    · cases i with
      | head => exact .inr (if_pos rfl)
      | tail _ n => exact .inl n
    · right
      unfold waive
      rw [z]
      split <;> rfl

theorem subset (d e : List W) (p : W → P) (sub : ∀ w ∈ d, w ∈ e) :
    s.le (s.bill p d) (s.bill p e) :=
  s.subsetOrFree d e p (fun w m => .inl (sub w m))

theorem cheaper (f g : Family W) (h : Refines f g) : s.Dominates g f := by
  rintro p k ⟨e,m,b⟩
  obtain ⟨d,n,sub⟩ := h e m
  exact ⟨d,n,s.trans (s.subset d e p sub) b⟩

theorem atZero (e : List W) (p : W → P) :
    s.le (s.bill p e) s.zero ↔ ∀ w ∈ e, p w = s.zero := by
  constructor
  · induction e generalizing p with
    | nil => intro _ _ m; cases m
    | cons x xs ih =>
      intro h w m
      have z := s.strict _ _ h
      cases m with
      | head => exact z
      | tail _ i =>
        have tail := s.trans (s.extend _ _) h
        have v := ih _ tail w i
        unfold waive at v
        split at v
        · rename_i e; exact e.symm ▸ z
        · exact v
  · intro h
    rw [s.free e p h]
    exact s.refl _

def toll (fee : P) (b : Belief W) (w : W) := if b w then s.zero else fee

theorem zeroTest (fee : P) (paid : fee ≠ s.zero) (b : Belief W) (f : Family W) :
    s.Within f (s.toll fee b) s.zero ↔ Blocks f b := by
  constructor
  · rintro ⟨e,m,h⟩
    refine ⟨e,m,?_⟩
    intro w i
    have z := (s.atZero _ _).mp h w i
    unfold toll at z
    split at z
    · assumption
    · exact False.elim (paid z)
  · rintro ⟨e,m,h⟩
    refine ⟨e,m,(s.atZero _ _).mpr ?_⟩
    exact fun w i => if_pos (h w i)

theorem comparison (fee : P) (paid : fee ≠ s.zero) (f g : Family W) :
    s.Dominates g f ↔ Refines f g := by
  constructor
  · intro h
    apply (feasible _ _).mpr
    intro b yes
    exact (s.zeroTest fee paid b g).mp (h _ _ ((s.zeroTest fee paid b f).mpr yes))
  · exact s.cheaper _ _

end Scale

-- Natural charges extended with infinity. The comparison below only
-- inspects finite budgets, so any inaccessible support is unaffordable.
def pay : Option Nat → Option Nat → Option Nat
  | some p, some q => some (p + q)
  | _, _ => none

def below : Option Nat → Option Nat → Prop
  | _, none => True
  | none, some _ => False
  | some p, some q => p ≤ q

def extended : Scale (Option Nat) where
  zero := some 0
  add := pay
  le := below
  refl p := by cases p <;> first | exact trivial | exact Nat.le_refl _
  trans := by
    intro p q r h i
    cases p <;> cases q <;> cases r <;>
      first | exact trivial | exact False.elim h | exact False.elim i | exact Nat.le_trans h i
  unit p := by
    cases p with
    | none => rfl
    | some n => exact congrArg some (Nat.zero_add n)
  extend p q := by cases p <;> cases q <;> first | exact trivial | exact Nat.le_add_left _ _
  mono := by
    intro p q r h
    cases p <;> cases q <;> cases r <;>
      first | exact trivial | exact False.elim h | exact Nat.add_le_add_left h _
  swap p q r := by
    cases p <;> cases q <;> cases r <;>
      first | rfl | exact congrArg some (Nat.add_left_comm _ _ _)
  strict p q h := by
    cases p <;> cases q <;> first | exact False.elim h |
      exact congrArg some (Nat.add_eq_zero_iff.mp (Nat.eq_zero_of_le_zero h)).1

theorem prices (f g : Family W) :
    (∀ (p : W → Option Nat) (k : Nat), extended.Within f p (some k) →
      extended.Within g p (some k)) ↔ ∀ b, Blocks f b → Blocks g b := by
  constructor
  · intro h b block
    have pos : some 1 ≠ extended.zero := by intro h; cases h
    exact (extended.zeroTest _ pos b g).mp
      (h _ 0 ((extended.zeroTest _ pos b f).mpr block))
  · intro h p k
    exact extended.cheaper f g ((feasible _ _).mpr h) p (some k)

theorem unreachable (f : Family W) (b : Belief W) (k : Nat) :
    extended.Within f (extended.toll none b) (some k) → Blocks f b := by
  rintro ⟨e,m,payable⟩
  refine ⟨e,m,?_⟩
  intro w i
  have sub : ∀ x ∈ [w], x ∈ e := by
    intro x h
    cases h with
    | head => exact i
    | tail _ t => cases t
  have le := extended.trans (extended.subset [w] e _ sub) payable
  cases h : b w with
  | true => rfl
  | false =>
    rw [Scale.bill] at le
    have inf : extended.toll none b w = none := by unfold Scale.toll; rw [h]; rfl
    rw [inf] at le
    exact False.elim le

def listed (xs : List (List W)) : Family W := fun e => e ∈ xs

-- Finite search extracts a failing edge constructively, avoiding a
-- classical conversion of a negated universal into an existential.
private theorem inspect {A : Type} (xs : List A) (p : A → Prop)
    (test : ∀ x, p x ∨ ¬p x) : (∀ x ∈ xs, p x) ∨ ∃ x ∈ xs, ¬p x := by
  induction xs with
  | nil => exact .inl (fun _ m => by cases m)
  | cons x xs ih =>
    rcases test x with h | no
    · rcases ih with rest | ⟨y,m,bad⟩
      · left
        intro y m
        cases m with
        | head => exact h
        | tail _ i => exact rest y i
      · exact .inr ⟨y,.tail _ m,bad⟩
    · exact .inr ⟨x,.head _,no⟩

omit [DecidableEq W] in
private theorem checkList (xs : List (List W)) (b : Belief W) :
    Blocks (listed xs) b ∨ ¬Blocks (listed xs) b := by
  induction xs with
  | nil => exact .inr (fun ⟨_,m,_⟩ => by cases m)
  | cons e es ih =>
    rcases inspect e (fun w => b w = true) (fun w => by
      change b w = true ∨ b w ≠ true
      cases b w
      · exact .inr (fun h => Bool.noConfusion h)
      · exact .inl rfl) with inside | ⟨w,i,no⟩
    · exact .inl ⟨e,.head _,inside⟩
    · rcases ih with ⟨d,m,h⟩ | missing
      · exact .inl ⟨d,.tail _ m,h⟩
      · right
        rintro ⟨d,m,h⟩
        cases m with
        | head => exact no (h w i)
        | tail _ j => exact missing ⟨d,j,h⟩

theorem separatingEdge (fs gs : List (List W)) (bad : ¬Refines (listed fs) (listed gs)) :
    ∃ e ∈ fs, ¬Blocks (listed gs) (present e) := by
  rcases inspect fs (fun e => Blocks (listed gs) (present e))
    (fun e => checkList gs (present e)) with all | counter
  · apply False.elim
    apply bad
    intro e m
    obtain ⟨d,n,h⟩ := all e m
    exact ⟨d,n,fun w i => (occurs _ _).mp (h w i)⟩
  · exact counter

theorem separator (fs gs : List (List W)) (bad : ¬Refines (listed fs) (listed gs)) :
    ∃ e ∈ fs,
      (∀ fee, fee ≠ extended.zero →
        extended.Within (listed fs) (extended.toll fee (present e)) (some 0) ∧
        ¬extended.Within (listed gs) (extended.toll fee (present e)) (some 0)) ∧
      ∀ k : Nat, ¬extended.Within (listed gs) (extended.toll none (present e)) (some k) := by
  obtain ⟨e,m,no⟩ := separatingEdge fs gs bad
  refine ⟨e,m,?_,fun k h => no (unreachable _ _ k h)⟩
  intro fee pos
  exact ⟨(extended.zeroTest fee pos _ _).mpr ⟨e,m,fun w i => (occurs e w).mpr i⟩,
    fun h => no ((extended.zeroTest fee pos _ _).mp h)⟩

namespace Controls

def byOccurrence (p : W → Option Nat) : List W → Option Nat
  | [] => some 0
  | w :: ws => pay (p w) (byOccurrence p ws)

def bid (w : Bool) : Option Nat := if w then some 3 else some 2

-- Repeating an ingredient is invisible to Boolean feasibility, but
-- charging its occurrences makes the other alternative strictly cheaper.
omit [DecidableEq W] in
theorem repeatInvisible (b : Belief W) (x : W) :
    Inside [x,x] b ↔ Inside [x] b := by
  constructor
  · exact fun h w m => h w (.tail _ m)
  · intro h w i
    cases i with
    | head => exact h _ (.head _)
    | tail _ m => exact h _ m

theorem reversal :
    extended.bill bid [false,false] = some 2 ∧ extended.bill bid [true] = some 3 ∧
    byOccurrence bid [false,false] = some 4 ∧ byOccurrence bid [true] = some 3 ∧
    ¬extended.le (byOccurrence bid [false,false]) (byOccurrence bid [true]) :=
  ⟨rfl,rfl,rfl,rfl,(by decide : ¬4 ≤ 3)⟩

def base : Family Bool := fun e => e = [false]
def larger : Family Bool := fun e => e = [false] ∨ e = [false,true]

def freeExtra (w : Bool) : Option Nat := if w then some 0 else some 2

def Winner (f : Family Bool) (e : List Bool) :=
  f e ∧ ∀ d, f d → extended.le (extended.bill freeExtra e) (extended.bill freeExtra d)

theorem lostTie :
    (∀ p k, extended.Within base p k ↔ extended.Within larger p k) ∧
    Winner larger [false] ∧ Winner larger [false,true] ∧ ¬Winner base [false,true] := by
  have up : Refines base larger := fun e m => ⟨e,.inl m,fun _ i => i⟩
  have down : Refines larger base := by
    rintro e (rfl|rfl)
    · exact ⟨_,rfl,fun _ i => i⟩
    · refine ⟨_,rfl,?_⟩
      intro w i
      cases i with
      | head => exact .head _
      | tail _ m => cases m
  refine ⟨fun p k => ⟨extended.cheaper _ _ up p k,extended.cheaper _ _ down p k⟩,
    ⟨.inl rfl,?_⟩,⟨.inr rfl,?_⟩,fun h => by cases h.1⟩
  · rintro d (rfl|rfl) <;> exact Nat.le_refl 2
  · rintro d (rfl|rfl) <;> exact Nat.le_refl 2

end Controls

#print axioms occurs
#print axioms feasible
#print axioms Scale.prepay
#print axioms Scale.subset
#print axioms Scale.cheaper
#print axioms Scale.atZero
#print axioms Scale.zeroTest
#print axioms Scale.comparison
#print axioms extended
#print axioms prices
#print axioms unreachable
#print axioms separatingEdge
#print axioms separator
#print axioms Controls.repeatInvisible
#print axioms Controls.reversal
#print axioms Controls.lostTie

end Lion.Supports
