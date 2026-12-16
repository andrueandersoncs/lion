import Std

/- GF.ARGS. A slot lists visible binding identities whose annotations
   match. Resolution and shadowing have already been checked externally.
   A is syntax, not an evaluated value. An omitted reference is restored
   in its original position before any effects run. -/
namespace Lion.Arguments

abbrev Slots (I : Type) := List (List I)
variable {I J A B : Type}

def marked : List I → Option I
  | [x] => some x
  | _ => none

def width : Slots I → Nat
  | [] => 0
  | s :: ss => if (marked s).isSome then width ss else width ss + 1

def Fits (ref : I → A) : Slots I → List A → Prop
  | [], [] => True
  | s :: ss, x :: xs =>
    (∀ id, marked s = some id → x = ref id) ∧ Fits ref ss xs
  | _, _ => False

def erase : Slots I → List A → List A
  | s :: ss, x :: xs =>
    if (marked s).isSome then erase ss xs else x :: erase ss xs
  | _, xs => xs

def fill (ref : I → A) : Slots I → List A → Option (List A)
  | [], [] => some []
  | [], _ :: _ => none
  | s :: ss, xs =>
    match marked s with
    | some id => (fill ref ss xs).map (List.cons (ref id))
    | none =>
      match xs with
      | [] => none
      | a :: rest => (fill ref ss rest).map (List.cons a)

def expand (ref : I → A) (slots : Slots I) (given : List A) : Option (List A) :=
  if given.length = slots.length then some given else fill ref slots given

variable {ref : I → A} {slots : Slots I} {xs ys : List A}

theorem explicit (ref : I → A) (arity : ys.length = slots.length) :
    expand ref slots ys = some ys := by
  unfold expand
  rw [if_pos arity]

-- One exact description of the successful shortened form. Every marked
-- position is supplied by its binding. All other occurrences stay in order.
theorem decode (ref : I → A) (slots : Slots I) (ys xs : List A) :
    fill ref slots ys = some xs ↔ Fits ref slots xs ∧ erase slots xs = ys := by
  induction slots generalizing ys xs with
  | nil =>
    cases ys <;> cases xs <;> constructor <;> intro h <;>
      first | exact ⟨trivial,rfl⟩ | rfl | exact False.elim h.1 | cases h.2 | cases h
  | cons s ss ih =>
    dsimp only [fill]
    cases m : marked s with
    | some id =>
      constructor
      · intro h
        cases e : fill ref ss ys with
        | none => rw [e] at h; cases h
        | some zs =>
          rw [e] at h
          cases h
          obtain ⟨fit, kept⟩ := (ih ys zs).mp e
          dsimp only [Fits, erase]
          rw [m]
          exact ⟨⟨fun j h => by cases h; rfl, fit⟩, kept⟩
      · cases xs with
        | nil => exact fun h => False.elim h.1
        | cons x xs =>
          dsimp only [Fits, erase]
          rw [m]
          rintro ⟨⟨matchId, fit⟩, kept⟩
          rw [matchId id rfl, (ih ys xs).mpr ⟨fit, kept⟩]
          rfl
    | none =>
      constructor
      · cases ys with
        | nil => intro h; cases h
        | cons y ys =>
          intro h
          dsimp only at h
          cases e : fill ref ss ys with
          | none => rw [e] at h; cases h
          | some zs =>
            rw [e] at h
            cases h
            obtain ⟨fit, kept⟩ := (ih ys zs).mp e
            dsimp only [Fits, erase]
            rw [m]
            exact ⟨⟨fun _ h => (by cases h), fit⟩, congrArg (List.cons y) kept⟩
      · cases xs with
        | nil => exact fun h => False.elim h.1
        | cons x xs =>
          dsimp only [Fits, erase]
          rw [m]
          rintro ⟨⟨_, fit⟩, rfl⟩
          change (fill ref ss (erase ss xs)).map (List.cons x) = _
          rw [(ih _ xs).mpr ⟨fit,rfl⟩]
          rfl

theorem sizes (ok : Fits ref slots xs) :
    xs.length = slots.length ∧ (erase slots xs).length = width slots ∧
    width slots ≤ slots.length := by
  induction slots generalizing xs with
  | nil => cases xs with
    | nil => exact ⟨rfl,rfl,Nat.le_refl _⟩
    | cons _ _ => cases ok
  | cons s ss ih =>
    cases xs with
    | nil => cases ok
    | cons x xs =>
      obtain ⟨arity, kept, bound⟩ := ih ok.2
      refine ⟨congrArg Nat.succ arity, ?_⟩
      dsimp only [erase,width]
      cases marked s with
      | none => exact ⟨congrArg Nat.succ kept,Nat.succ_le_succ bound⟩
      | some _ => exact ⟨kept,Nat.le.step bound⟩

theorem shortened (short : ys.length ≠ slots.length) :
    expand ref slots ys = some xs ↔
    Fits ref slots xs ∧ erase slots xs = ys ∧ ys.length = width slots ∧
    ys.length < slots.length := by
  unfold expand
  rw [if_neg short]
  constructor
  · intro h
    obtain ⟨ok,rfl⟩ := (decode ref slots ys xs).mp h
    obtain ⟨_,size,le⟩ := sizes ok
    exact ⟨ok,rfl,size,Nat.lt_of_le_of_ne (size.symm ▸ le) short⟩
  · exact fun h => (decode ref slots ys xs).mpr ⟨h.1,h.2.1⟩

-- Erase requires the supplied expressions to be the selected references.
-- When every slot is explicit the same call has ordinary full arity.
theorem roundtrip (ok : Fits ref slots xs) :
    expand ref slots (erase slots xs) = some xs := by
  have good := (decode ref slots (erase slots xs) xs).mpr ⟨ok,rfl⟩
  unfold expand
  split
  · rename_i eq
    suffices erase slots xs = xs by rw [this]
    clear good
    induction slots generalizing xs with
    | nil => cases xs with
      | nil => rfl
      | cons _ _ => cases ok
    | cons s ss ih =>
      cases xs with
      | nil => cases ok
      | cons x xs =>
        dsimp only [erase] at eq ⊢
        cases m : marked s with
        | none =>
          rw [m] at eq
          exact congrArg (List.cons x) (ih ok.2 (Nat.succ.inj eq))
        | some id =>
          obtain ⟨_,size,le⟩ := sizes ok.2
          rw [m] at eq
          change (erase ss xs).length = ss.length.succ at eq
          rw [size] at eq
          rw [eq] at le
          exact False.elim (Nat.not_succ_le_self ss.length le)
  · exact good

-- Renaming preserves all occurrence counts. Injection prevents conflating
-- distinct binding identities, including two worlds of the same type.
theorem renamed (r : I → J) (slot : List I) :
    marked (slot.map r) = (marked slot).map r := by
  cases slot with
  | nil => rfl
  | cons _ xs => cases xs <;> rfl

theorem stable (r : I → J) (inj : ∀ a b, r a = r b → a = b) (slot : List I) (i : I) :
    marked (slot.map r) = some (r i) ↔ marked slot = some i := by
  rw [renamed]
  cases marked slot with
  | none => exact ⟨fun h => (by cases h), fun h => by cases h⟩
  | some j =>
    constructor
    · intro h
      exact congrArg some (inj j i (Option.some.inj h))
    · intro h; cases h; rfl

theorem mapped (r : I → J) (f : A → B) (ref' : J → B)
    (links : ∀ i, f (ref i) = ref' (r i)) (ok : Fits ref slots xs) :
    Fits ref' (slots.map (List.map r)) (xs.map f) ∧
    erase (slots.map (List.map r)) (xs.map f) = (erase slots xs).map f := by
  induction slots generalizing xs with
  | nil => cases xs with
    | nil => exact ⟨trivial,rfl⟩
    | cons _ _ => cases ok
  | cons s ss ih =>
    cases xs with
    | nil => cases ok
    | cons x xs =>
      obtain ⟨fit,eq⟩ := ih ok.2
      dsimp only [List.map_cons,Fits,erase]
      rw [renamed]
      refine ⟨⟨?_,fit⟩,?_⟩
      · intro j h
        cases e : marked s with
        | none => rw [e] at h; cases h
        | some i =>
          rw [e] at h
          cases h
          rw [ok.1 i e, links]
      · cases marked s with
        | none => exact congrArg (List.cons (f x)) eq
        | some _ => exact eq

theorem renamedRoundtrip (r : I → J) (f : A → B) (ref' : J → B)
    (links : ∀ i, f (ref i) = ref' (r i)) (ok : Fits ref slots xs) :
    expand ref' (slots.map (List.map r)) ((erase slots xs).map f) = some (xs.map f) := by
  obtain ⟨fit,eq⟩ := mapped r f ref' links ok
  rw [← eq]
  exact roundtrip fit

-- All retained subcalls are expanded first. A call constructor can be
-- arbitrary. The explicit case covers any override at full arity.
inductive Restored (ref : I → A) : A → A → Prop where
  | leaf (x : A) : Restored ref x x
  | call (build : List A → A) (p : Slots I) (original kept actual out : List A)
      (allowed : (original.length = p.length ∧ kept = original) ∨
        (Fits ref p original ∧ kept = erase p original))
      (arity : kept.length = actual.length)
      (children : ∀ (i : Nat) (a b : A), kept[i]? = some a → actual[i]? = some b → Restored ref a b)
      (parsed : expand ref p actual = some out) :
      Restored ref (build original) (build out)

private theorem byIndex (as bs : List A) (same : as.length = bs.length)
    (eq : ∀ (i : Nat) (a b : A), as[i]? = some a → bs[i]? = some b → a = b) : as = bs := by
  induction as generalizing bs with
  | nil => cases bs <;> first | rfl | cases same
  | cons a as ih =>
    cases bs with
    | nil => cases same
    | cons b bs =>
      have e := eq 0 a b rfl rfl
      rw [e,ih bs (Nat.succ.inj same) (fun i => eq (i+1))]

theorem nested {x y : A} (ok : Restored ref x y) : x = y := by
  induction ok with
  | leaf => rfl
  | call build p original kept actual out allowed arity _ parsed ih =>
    have same := byIndex kept actual arity ih
    subst actual
    have success : expand ref p kept = some original := by
      rcases allowed with ⟨size,rfl⟩ | ⟨fit,rfl⟩
      · exact explicit ref size
      · exact roundtrip fit
    exact congrArg build (Option.some.inj (success.symm.trans parsed))

theorem contextual {x y : A} (ok : Restored ref x y) (test : A → B) :
    test x = test y := congrArg test (nested ok)

namespace Controls

theorem competing :
    expand id [[1,2]] ([] : List Nat) = none ∧
    expand id [[1,2]] [1] = some [1] ∧ expand id [[1,2]] [2] = some [2] :=
  ⟨rfl,rfl,rfl⟩

theorem rebinding :
    expand id [[1]] ([] : List Nat) = some [1] ∧
    expand id [[2]] ([] : List Nat) = some [2] ∧
    expand id [[2]] [1] = some [1] := ⟨rfl,rfl,rfl⟩

-- Same shortened arity, different singleton slots. There is no stable
-- omission under a scope change without rechecking the whole call.
theorem shifted :
    expand id [[1],[]] [9] = some [1,9] ∧
    expand id [[],[2]] [9] = some [9,2] ∧
    expand id [[1],[2]] [9] = (none : Option (List Nat)) := ⟨rfl,rfl,rfl⟩

end Controls

#print axioms explicit
#print axioms decode
#print axioms sizes
#print axioms shortened
#print axioms roundtrip
#print axioms renamed
#print axioms stable
#print axioms mapped
#print axioms renamedRoundtrip
#print axioms nested
#print axioms contextual
#print axioms Controls.competing
#print axioms Controls.rebinding
#print axioms Controls.shifted

end Lion.Arguments
