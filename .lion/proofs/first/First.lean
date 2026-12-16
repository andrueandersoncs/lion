import Std

/- GF.FIRST. Formulas are interpreted by their truth at a world. The
   predicate belongs to the occurrence. Even equal values may give
   different replies. No equality test on values or worlds is needed. -/
namespace Lion.First

abbrev Guard (W : Type) := W → Bool
abbrev Item (W A : Type) := A × Guard W
abbrev Slot (A : Type) := Option (Nat × A)
abbrev Row (W A : Type) := Slot A × Guard W

variable {W A : Type}

-- none is a real outcome (the uncovered remainder). No visible rows
-- means that even the initial guard did not hold.
def choose (w : W) (i : Nat) : List (Item W A) → Slot A
  | [] => none
  | (a,p) :: xs => if p w then some (i,a) else choose w (i+1) xs

def view (w : W) : List (Row W A) → List (Slot A)
  | [] => []
  | (s,g) :: xs => if g w then s :: view w xs else view w xs

-- Separate the formula simplifier from the possibly-incomplete test for
-- emptiness. A false alarm about reachability is allowed in either test.
structure Policy (W : Type) where
  prune : Guard W → Guard W
  keep : Guard W → Bool
  visit : Guard W → Bool

structure Lawful (q : Policy W) (ambient : Guard W) : Prop where
  exactAt : ∀ w, ambient w → ∀ g, q.prune g w = g w
  keeps : ∀ w, ambient w → ∀ g, g w → q.keep g
  visits : ∀ w, ambient w → ∀ g, g w → q.visit g

def hit (r p : Guard W) : Guard W := fun w => r w && p w
def miss (r p : Guard W) : Guard W := fun w => r w && !p w

def emit (q : Policy W) (s : Slot A) (g : Guard W) (tail : List (Row W A)) :=
  if q.keep g then (s,g) :: tail else tail

def split (q : Policy W) (r : Guard W) (i : Nat) : List (Item W A) → List (Row W A)
  | [] => emit q none r []
  | (a,p) :: xs =>
    if q.visit r then
      emit q (some (i,a)) (q.prune (hit r p))
        (split q (q.prune (miss r p)) (i+1) xs)
    else []

variable {q : Policy W} {ambient : Guard W} {w : W}

theorem emission (ok : Lawful q ambient) (here : ambient w)
    (s : Slot A) (g : Guard W) (tail : List (Row W A)) :
    view w (emit q s g tail) = if g w then s :: view w tail else view w tail := by
  unfold emit
  cases h : g w with
  | true => rw [ok.keeps w here g h]; rw [if_pos rfl, view, h]
  | false => cases q.keep g <;> first | rfl | rw [if_pos rfl, view, h]

-- Equality of lists establishes both coverage and multiplicity one.
-- It also fixes the occurrence index and value of the sole visible row.
theorem partition (ok : Lawful q ambient) (here : ambient w)
    (r : Guard W) (i : Nat) (xs : List (Item W A)) :
    view w (split q r i xs) = if r w then [choose w i xs] else [] := by
  induction xs generalizing r i with
  | nil => rw [split, emission ok here]; rfl
  | cons x xs ih =>
    rcases x with ⟨a,p⟩
    dsimp only [split, choose]
    cases e : q.visit r with
    | false =>
      cases h : r w with
      | false => rfl
      | true => have bad := ok.visits w here r h; rw [e] at bad; cases bad
    | true =>
      rw [if_pos rfl]
      rw [emission ok here, ih, ok.exactAt w here, ok.exactAt w here]
      unfold hit miss
      cases r w <;> cases p w <;> rfl

-- Any observation of the selected values, including a fallback on none.
theorem observe {B : Type} (test : Slot A → B) (ok : Lawful q ambient)
    (here : ambient w) {r : Guard W} (active : r w) (i : Nat)
    (xs : List (Item W A)) :
    (view w (split q r i xs)).map test = [test (choose w i xs)] := by
  rw [partition ok here, active]
  rfl

theorem priority (pre : List (Item W A)) (skips : ∀ x ∈ pre, x.2 w = false)
    (a : A) (p : Guard W) (yes : p w) (tail : List (Item W A)) (i : Nat) :
    choose w i (pre ++ (a,p) :: tail) = some (i + pre.length,a) := by
  induction pre generalizing i with
  | nil => dsimp only [List.nil_append, choose]; rw [yes]; rfl
  | cons x xs ih =>
    rcases x with ⟨b,t⟩
    have no : t w = false := skips (b,t) (.head _)
    dsimp only [List.cons_append, choose, List.length_cons]
    rw [no, if_neg (by decide : ¬false = true), ih (fun x hx => skips x (.tail _ hx)),
        Nat.add_right_comm i 1 xs.length]
    rfl

theorem uncovered (xs : List (Item W A)) (i : Nat) :
    choose w i xs = none ↔ ∀ x ∈ xs, x.2 w = false := by
  induction xs generalizing i with
  | nil => exact ⟨fun _ _ mem => (by cases mem), fun _ => rfl⟩
  | cons x xs ih =>
    rcases x with ⟨a,p⟩
    dsimp only [choose]
    cases e : p w with
    | true =>
      constructor
      · intro h; cases h
      · intro f; have no : p w = false := f (a,p) (.head _); rw [e] at no; cases no
    | false =>
      constructor
      · intro h x hx
        cases hx with
        | head => exact e
        | tail _ m => exact (ih (i+1)).mp h _ m
      · intro f
        exact (ih (i+1)).mpr (fun x m => f x (.tail _ m))

def allRows : Policy W := ⟨id, fun _ => true, fun _ => true⟩

theorem allLawful (ambient : Guard W) : Lawful allRows ambient :=
  ⟨fun _ _ _ => rfl, fun _ _ _ _ => rfl, fun _ _ _ _ => rfl⟩

theorem pruning (ok : Lawful q ambient) (here : ambient w)
    (r : Guard W) (i : Nat) (xs : List (Item W A)) :
    view w (split q r i xs) = view w (split allRows r i xs) := by
  rw [partition ok here, partition (allLawful ambient) here]

-- For the interface exposing the final remainder, the condition for
-- erasing a suffix, including its miss row, is exact.
theorem mayStop (ok : Lawful q ambient) (r : Guard W)
    (i : Nat) (xs : List (Item W A)) :
    (∀ v, ambient v → view v (split q r i xs) = []) ↔
    (∀ v, ambient v → r v = false) := by
  constructor
  · intro h v hv
    have empty := h v hv
    rw [partition ok hv] at empty
    cases e : r v with
    | false => rfl
    | true => rw [e] at empty; cases empty
  · intro h v hv
    rw [partition ok hv, h v hv]
    rfl

theorem certifiedStop (ok : Lawful q ambient) {r : Guard W}
    (dead : q.visit r = false) (i : Nat) (xs : List (Item W A)) :
    ∀ v, ambient v → view v (split allRows r i xs) = [] := by
  apply (mayStop (allLawful ambient) r i xs).mpr
  intro v hv
  cases e : r v with
  | false => rfl
  | true => have bad := ok.visits v hv r e; rw [dead] at bad; cases bad

namespace Controls

def yes : Guard Bool := fun _ => true

theorem duplicates :
    choose true 0 [(7,yes),(7,yes)] = some (0,7) ∧
    choose true 0 [(7,not),(7,yes)] = some (1,7) := ⟨rfl,rfl⟩

-- Merely intersecting each predicate with the original guard gives
-- two replies in a world where only the first occurrence is permitted.
theorem overlap :
    view true [(some (0,7),yes),(some (1,7),yes)] ≠
      view true (split allRows yes 0 [(7,yes),(7,yes)]) := by decide

def onlyTrue : Policy Bool := ⟨id, fun g => g true, fun g => g true⟩

theorem soundInside : Lawful onlyTrue id := by
  constructor
  · intro _ _ _; rfl
  · intro v hv g yes; cases v <;> first | exact yes | cases hv
  · intro v hv g yes; cases v <;> first | exact yes | cases hv

theorem wrongOutside :
    view false (split onlyTrue not 0 [(7,yes)]) ≠
      view false (split allRows not 0 [(7,yes)]) := by decide

theorem liveRemainder :
    view false (split allRows yes 0 [(7,id)]) = [none] ∧
    view false (split allRows id 0 [(7,id)]) = [] := ⟨rfl,rfl⟩

-- Even a sound omission may change which callbacks fail. Here acquiring
-- the predicate for item 9 fails. The supplied formulas describe what
-- the predicates would mean if construction succeeded.
def checks (q : Policy Bool) (r : Guard Bool) :
    List (Item Bool Nat) → Except Nat Unit
  | [] => .ok ()
  | (a,p) :: xs =>
    if q.visit r then
      if a == 9 then .error a else checks q (q.prune (miss r p)) xs
    else .ok ()

theorem failedSuffix :
    let xs := [(7,yes),(9,yes)]
    view true (split onlyTrue yes 0 xs) = view true (split allRows yes 0 xs) ∧
    checks onlyTrue yes xs = .ok () ∧ checks allRows yes xs = .error 9 :=
  ⟨rfl,rfl,rfl⟩

end Controls

#print axioms emission
#print axioms partition
#print axioms observe
#print axioms priority
#print axioms uncovered
#print axioms allLawful
#print axioms pruning
#print axioms mayStop
#print axioms certifiedStop
#print axioms Controls.duplicates
#print axioms Controls.overlap
#print axioms Controls.soundInside
#print axioms Controls.wrongOutside
#print axioms Controls.liveRemainder
#print axioms Controls.failedSuffix

end Lion.First
