import Std

namespace Lion.Preference

-- Equal rank need not imply equal observed payload or occurrence.
structure Order (A : Type) where
  le : A → A → Prop
  dec : ∀ x y, Decidable (le x y)
  trans : ∀ {x y z}, le x y → le y z → le x z
  total : ∀ x y, le x y ∨ le y x

variable {A : Type} (k v : Order A)
instance decidableLe (x y : A) : Decidable (k.le x y) := k.dec x y

def reverse : Order A where
  le x y := k.le y x
  dec x y := k.dec y x
  trans h e := k.trans e h
  total x y := k.total y x

def lex : Order A where
  le x y := k.le x y ∧ (k.le y x → v.le x y)
  dec x y := inferInstanceAs (Decidable (k.le x y ∧ (k.le y x → v.le x y)))
  trans h e := ⟨k.trans h.1 e.1,fun back =>
    v.trans (h.2 (k.trans e.1 back)) (e.2 (k.trans back h.1))⟩
  total x y := by
    by_cases xy : k.le x y
    · by_cases yx : k.le y x
      · cases v.total x y with
        | inl h => exact .inl ⟨xy,fun _ => h⟩
        | inr h => exact .inr ⟨yx,fun _ => h⟩
      · exact .inl ⟨xy,fun h => (yx h).elim⟩
    · exact .inr ⟨(k.total x y).resolve_left xy,fun h => (xy h).elim⟩

def pick (x y : A) := if k.le x y then x else y

-- Replace the incumbent on a strictly better key or on tied keys and
-- a strictly better value. Both orders may independently be reversed.
def improves (next best : A) :=
  ¬k.le best next ∨ (k.le best next ∧ k.le next best ∧ ¬v.le best next)

theorem strict (best next : A) :
    ¬(lex k v).le best next ↔ improves k v next best := by
  constructor
  · intro no
    by_cases a : k.le best next
    · by_cases b : k.le next best
      · exact .inr ⟨a,b,fun better => no ⟨a,fun _ => better⟩⟩
      · exact (no ⟨a,fun h => (b h).elim⟩).elim
    · exact .inl a
  · rintro (better | ⟨_,back,better⟩) old
    · exact better old.1
    · exact better (old.2 back)

theorem associative (x y z : A) :
    pick k (pick k x y) z = pick k x (pick k y z) := by
  by_cases xy : k.le x y
  · by_cases yz : k.le y z
    · unfold pick
      rw [if_pos xy,if_pos yz,if_pos (k.trans xy yz),if_pos xy]
    · unfold pick
      rw [if_pos xy,if_neg yz]
  · by_cases yz : k.le y z
    · unfold pick
      rw [if_neg xy,if_pos yz,if_neg xy]
    · have xz : ¬k.le x z := fun h => xy (k.trans h ((k.total y z).resolve_left yz))
      unfold pick
      rw [if_neg xy,if_neg yz,if_neg xz]

def merge : Option A → Option A → Option A
  | none, b => b
  | a, none => a
  | some x, some y => some (pick k x y)

theorem regroup (a b c : Option A) :
    merge k (merge k a b) c = merge k a (merge k b c) := by
  cases a <;> cases b <;> cases c <;> first | rfl | exact congrArg some (associative _ _ _ _)

def scan : List A → Option A
  | [] => none
  | x :: xs => merge k (some x) (scan xs)

theorem segments (xs ys : List A) :
    scan k (xs ++ ys) = merge k (scan k xs) (scan k ys) := by
  induction xs with
  | nil => rw [List.nil_append,scan]; cases scan k ys <;> rfl
  | cons x xs ih =>
    rw [List.cons_append,scan,scan,ih,regroup]

theorem running (xs : List A) (initial : Option A) :
    xs.foldl (fun best y => merge k best (some y)) initial = merge k initial (scan k xs) := by
  induction xs generalizing initial with
  | nil => cases initial <;> rfl
  | cons x xs ih => rw [List.foldl_cons,ih,regroup,scan]

theorem leftScan (xs : List A) :
    xs.foldl (fun best y => merge k best (some y)) none = scan k xs := by
  rw [running]
  cases scan k xs <;> rfl

theorem empty (xs : List A) : scan k xs = none ↔ xs = [] := by
  cases xs with
  | nil => exact ⟨fun _ => rfl,fun _ => rfl⟩
  | cons x xs =>
    rw [scan]
    cases scan k xs <;> exact ⟨fun h => (by cases h),fun h => by cases h⟩

theorem minimum (xs : List A) (x : A) (hit : scan k xs = some x) :
    x ∈ xs ∧ ∀ y, y ∈ xs → k.le x y := by
  have refl (a : A) : k.le a a := (k.total a a).elim id id
  induction xs generalizing x with
  | nil => cases hit
  | cons a xs ih =>
    rw [scan] at hit
    cases h : scan k xs with
    | none =>
      rw [h] at hit
      cases hit
      rw [(empty _ _).mp h]
      refine ⟨.head _,?_⟩
      intro _ m
      cases m with
      | head => exact refl _
      | tail _ e => cases e
    | some b =>
      obtain ⟨mem,best⟩ := ih b h
      rw [h,merge,pick] at hit
      split at hit
      · rename_i ab
        cases hit
        refine ⟨.head _,?_⟩
        intro y m
        cases m with
        | head => exact refl _
        | tail _ e => exact k.trans ab (best y e)
      · rename_i ab
        cases hit
        refine ⟨.tail _ mem,?_⟩
        intro y m
        cases m with
        | head => exact (k.total _ _).resolve_left ab
        | tail _ e => exact best y e

-- The solver quantifies over every other position in this order.
def Guard (before : List A) (x : A) (after : List A) :=
  (∀ y, y ∈ before → ¬k.le y x) ∧ (∀ y, y ∈ after → k.le x y)

theorem active (xs : List A) (x : A) :
    scan k xs = some x ↔ ∃ l r, xs = l ++ x :: r ∧ Guard k l x r := by
  constructor
  · intro h
    induction xs with
    | nil => cases h
    | cons a xs ih =>
      have least := (minimum k (a :: xs) x h).2
      rw [scan] at h
      cases e : scan k xs with
      | none =>
        rw [e] at h
        cases h
        exact ⟨[],xs,rfl,(fun _ m => by cases m),fun y m => least y (.tail _ m)⟩
      | some b =>
        rw [e,merge,pick] at h
        split at h
        · cases h
          exact ⟨[],xs,rfl,(fun _ m => by cases m),fun y m => least y (.tail _ m)⟩
        · rename_i loses
          cases h
          obtain ⟨l,r,eq,g,h⟩ := ih e
          refine ⟨_ :: l,r,congrArg (List.cons _) eq,?_,h⟩
          intro y m
          cases m with
          | head => exact loses
          | tail _ w => exact g y w
  · rintro ⟨l,r,rfl,before,after⟩
    induction l with
    | nil =>
      rw [List.nil_append,scan]
      cases e : scan k r with
      | none => rfl
      | some y => rw [merge,pick,if_pos (after y (minimum k r y e).1)]
    | cons a l ih =>
      rw [List.cons_append,scan,ih (fun y m => before y (.tail _ m)),
        merge,pick,if_neg (before a (.head _))]

-- If occurrences are identified, the guard decides a particular position.
theorem occurrence (l : List A) (x : A) (r : List A) (fresh : x ∉ l) :
    scan k (l ++ x :: r) = some x ↔ Guard k l x r := by
  constructor
  · induction l with
    | nil =>
      intro h
      exact ⟨(fun _ m => by cases m),fun y m =>
        (minimum k (x :: r) x h).2 y (.tail _ m)⟩
    | cons a l ih =>
      intro h
      rw [List.cons_append,scan] at h
      have different : a ≠ x := by
        intro e; subst a; exact fresh (.head _)
      cases e : scan k (l ++ x :: r) with
      | none =>
        rw [e] at h
        exact False.elim (different (Option.some.inj h))
      | some b =>
        rw [e,merge,pick] at h
        split at h
        · exact False.elim (different (Option.some.inj h))
        · rename_i loses; cases h
          obtain ⟨left,right⟩ := ih (fun m => fresh (.tail _ m)) e
          refine ⟨?_,right⟩
          intro y m
          cases m with
          | head => exact loses
          | tail _ w => exact left y w
  · exact fun g => (active k _ x).mpr ⟨l,r,rfl,g⟩

def Sorted : List A → Prop
  | [] => True
  | x :: xs => (∀ y, y ∈ xs → k.le x y) ∧ Sorted xs

-- On runs already sorted by the secondary key, stability supplies it for free.
theorem ordered (xs : List A) (ok : Sorted v xs) :
    scan (lex k v) xs = scan k xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rw [scan,scan,ih ok.2]
    cases h : scan k xs with
    | none => rfl
    | some y =>
      have xy := ok.1 y (minimum k xs y h).1
      by_cases e : k.le x y
      · have eq : (lex k v).le x y := ⟨e,fun _ => xy⟩
        rw [merge,merge,pick,pick,if_pos eq,if_pos e]
      · have ne : ¬(lex k v).le x y := fun h => e h.1
        rw [merge,merge,pick,pick,if_neg ne,if_neg e]

-- Stable insertion puts an earlier record before all equal-value peers.
def put (x : A) : List A → List A
  | [] => [x]
  | y :: ys => if v.le x y then x :: y :: ys else y :: put x ys

def sort : List A → List A
  | [] => []
  | x :: xs => put v x (sort xs)

private theorem fromPut (x z : A) (xs : List A) (m : z ∈ put v x xs) :
    z = x ∨ z ∈ xs := by
  induction xs with
  | nil =>
    cases m with
    | head => exact .inl rfl
    | tail _ h => cases h
  | cons y ys ih =>
    rw [put] at m
    split at m
    · cases m with
      | head => exact .inl rfl
      | tail _ h => exact .inr h
    · cases m with
      | head => exact .inr (.head _)
      | tail _ h => exact (ih h).imp_right (List.Mem.tail _)

private theorem orderedPut (x : A) (xs : List A) (ok : Sorted v xs) :
    Sorted v (put v x xs) := by
  induction xs with
  | nil => exact ⟨(fun _ h => by cases h),trivial⟩
  | cons y ys ih =>
    rw [put]
    split
    · rename_i xy
      refine ⟨?_,ok⟩
      intro z m
      cases m with
      | head => exact xy
      | tail _ h => exact v.trans xy (ok.1 _ h)
    · rename_i xy
      refine ⟨?_,ih ok.2⟩
      intro z m
      cases fromPut v x z ys m with
      | inl e => subst z; exact (v.total x y).resolve_left xy
      | inr h => exact ok.1 z h

theorem sorted (xs : List A) : Sorted v (sort v xs) := by
  induction xs with
  | nil => trivial
  | cons x xs ih => exact orderedPut _ x _ ih

-- A strict inversion in value can never be a complete tie.
theorem swap (x y : A) (inv : ¬v.le x y) :
    pick (lex k v) x y = pick (lex k v) y x := by
  by_cases xy : (lex k v).le x y
  · have ne : ¬(lex k v).le y x := fun h => inv (xy.2 h.1)
    rw [pick,pick,if_pos xy,if_neg ne]
  · rw [pick,pick,if_neg xy,if_pos (((lex k v).total x y).resolve_left xy)]

private theorem exchange (x y : A) (xs : List A) (inv : ¬v.le x y) :
    scan (lex k v) (y :: x :: xs) = scan (lex k v) (x :: y :: xs) := by
  rw [scan,scan,scan,scan,← regroup,← regroup,merge,merge,swap k v x y inv]

private theorem scanPut (x : A) (xs : List A) :
    scan (lex k v) (put v x xs) = scan (lex k v) (x :: xs) := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    rw [put]
    split
    · rfl
    · rename_i inv
      rw [scan,ih]
      exact exchange k v x y ys inv

theorem specialize (xs : List A) :
    scan (lex k v) xs = scan k (sort v xs) := by
  apply Eq.trans _ (ordered k v _ (sorted v xs))
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [sort,scanPut,scan,scan,ih]

theorem symbolic (xs : List A) (x : A) :
    scan (lex k v) xs = some x ↔
      ∃ l r, sort v xs = l ++ x :: r ∧ Guard k l x r := by
  rw [specialize]
  exact active k _ _

theorem symbolicAt (xs l : List A) (x : A) (r : List A)
    (splitAt : sort v xs = l ++ x :: r) (fresh : x ∉ l) :
    scan (lex k v) xs = some x ↔ Guard k l x r := by
  rw [specialize,splitAt]
  exact occurrence k l x r fresh

-- All positions are relative to the original stream. Two rows with the
-- same position must be the very same record even after reordering.
theorem marked (xs ys : List A) (initial : Sorted v xs)
    (same : ∀ x, x ∈ xs ↔ x ∈ ys)
    (identity : ∀ x, x ∈ xs → ∀ y, y ∈ xs → v.le x y → v.le y x → x = y) :
    scan (lex k v) ys = scan k xs := by
  rw [← ordered k v xs initial]
  cases a : scan (lex k v) xs with
  | none =>
    have h := (empty _ _).mp a
    subst xs
    cases ys with
    | nil => rfl
    | cons y ys => cases (same y).mpr (.head _)
  | some x =>
    obtain ⟨xm,first⟩ := minimum _ _ _ a
    cases b : scan (lex k v) ys with
    | none =>
      have hit := (same x).mp xm
      rw [(empty _ _).mp b] at hit
      cases hit
    | some y =>
      obtain ⟨ym,second⟩ := minimum _ _ _ b
      have hit := (same y).mpr ym
      have xy := first _ hit
      have yx := second _ ((same x).mp xm)
      exact congrArg some (identity y hit x xm (yx.2 xy.1) (xy.2 yx.1))

private theorem levels (pos : Order A) (xs : List A) :
    scan (lex (lex k v) pos) xs = scan (lex k (lex v pos)) xs := by
  have same (x y : A) : (lex (lex k v) pos).le x y ↔ (lex k (lex v pos)).le x y := by
    constructor
    · exact fun h => ⟨h.1.1,fun back => ⟨h.1.2 back,fun b => h.2 ⟨back,fun _ => b⟩⟩⟩
    · exact fun h => ⟨⟨h.1,fun back => (h.2 back).1⟩,fun b => (h.2 b.1).2 (b.2 h.1)⟩
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rw [scan,scan,ih]
    cases scan (lex k (lex v pos)) xs with
    | none => rfl
    | some y =>
      rw [merge,merge,pick,pick]
      split
      · rename_i h; rw [if_pos ((same x y).mp h)]
      · rename_i h; rw [if_neg (fun e => h ((same x y).mpr e))]

-- This version accepts the result of ANY stable value sort: the keys
-- are not needed until the guard is evaluated.
theorem stable (pos : Order A) (xs ys : List A) (x : A)
    (initial : Sorted pos xs) (orderedValues : Sorted (lex v pos) ys)
    (same : ∀ a, a ∈ xs ↔ a ∈ ys)
    (identity : ∀ a, a ∈ xs → ∀ b, b ∈ xs → pos.le a b → pos.le b a → a = b) :
    scan (lex k v) xs = some x ↔ ∃ l r, ys = l ++ x :: r ∧ Guard k l x r := by
  rw [← marked (lex k v) pos xs ys initial same identity,levels,ordered k _ ys orderedValues]
  exact active k _ _

-- Row evidence is sufficient exactly when it entails the promised
-- observation of that row's projection. Singleton inputs force necessity.
theorem transfer {B : Type} (premise : A → Prop) (project : A → B) (claim : B → Prop) :
    (∀ xs : List A, (∀ y, y ∈ xs → premise y) →
      ∀ x, scan k xs = some x → claim (project x)) ↔
    ∀ x, premise x → claim (project x) := by
  constructor
  · intro h x valid
    refine h [x] ?_ x rfl
    intro y m
    cases m with
    | head => exact valid
    | tail _ e => cases e
  · exact fun h xs all x win => h x (all x (minimum k xs x win).1)

def rank (f : A → Nat) : Order A where
  le x y := f x ≤ f y
  dec _ _ := Nat.decLe _ _
  trans := Nat.le_trans
  total := fun _ _ => Nat.le_total _ _

namespace Controls

-- Tag models different physical records of equal comparison rank.
structure Row where
  key : Nat
  value : Nat
  pos : Nat
  tag : Bool

def rule := lex (rank Row.key) (rank Row.value)

def early : Row := ⟨0,0,0,false⟩

def fringe : Row := ⟨0,0,16,true⟩

def middle : Row := ⟨1,1,1,false⟩

def late : Row := ⟨2,0,0,false⟩

def shown (xs : List Row) := (scan rule xs).map Row.value

-- Identical displayed state, different effects of appending the same row.
theorem noProjectedMerge :
    ¬∃ combine : Option Nat → Option Nat → Option Nat,
      ∀ xs ys, combine (shown xs) (shown ys) = shown (xs ++ ys) := by
  rintro ⟨_,law⟩
  have bad : some 0 = some 1 :=
    (law [early] [middle]).symm.trans (law [late] [middle])
  cases bad

-- Even knowing what was removed, the winner, and that one row remains
-- cannot recover the new winner.
theorem noWithdrawal :
    ¬∃ undo : Option Row → Row → Option Row,
      ∀ x y, scan rule [x,y] = some x → undo (scan rule [x,y]) x = scan rule [y] := by
  rintro ⟨_,law⟩
  have bad : some middle = some fringe :=
    (law early middle rfl).symm.trans (law early fringe rfl)
  cases bad

-- The first argument is the winning summary of the first block.
theorem fringeFirst :
    merge rule (some early) (some fringe) = some early ∧
    merge rule (some fringe) (some early) = some fringe ∧
    early.tag ≠ fringe.tag ∧
    merge (lex rule (rank Row.pos)) (some fringe) (some early) = some early :=
  ⟨rfl,rfl,(fun h => by cases h),rfl⟩

def opposite : Row := ⟨0,1,1,false⟩

theorem policy :
    scan rule [early,opposite] = some early ∧
    scan (lex (rank Row.key) (reverse (rank Row.value))) [early,opposite] = some opposite ∧
    scan (lex (reverse (rank Row.key)) (rank Row.value)) [early,middle] = some middle :=
  ⟨rfl,rfl,rfl⟩

theorem projectionGap :
    opposite.key = 0 ∧ shown [opposite] = some 1 ∧ ¬opposite.value = 0 :=
  ⟨rfl,rfl,fun h => by cases h⟩

end Controls

#print axioms strict
#print axioms associative
#print axioms regroup
#print axioms segments
#print axioms running
#print axioms leftScan
#print axioms empty
#print axioms minimum
#print axioms active
#print axioms occurrence
#print axioms ordered
#print axioms sorted
#print axioms swap
#print axioms specialize
#print axioms symbolic
#print axioms symbolicAt
#print axioms marked
#print axioms stable
#print axioms transfer
#print axioms Controls.noProjectedMerge
#print axioms Controls.noWithdrawal
#print axioms Controls.fringeFirst
#print axioms Controls.policy
#print axioms Controls.projectionGap

end Lion.Preference
