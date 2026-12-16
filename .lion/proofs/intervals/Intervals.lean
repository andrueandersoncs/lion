import Preference

namespace Lion.Intervals

open Preference
variable {A B I : Type}

-- A finite set is presented by any membership list. Works with no
-- DecidableEq on rows or answers and no fixed enumeration of the domain.
def Sub (xs ys : List A) := ∀ x, x ∈ xs → x ∈ ys

def Between (l x u : List A) := Sub l x ∧ Sub x u

variable (f : List A → B) (k : Nat)

def Support := ∀ x, ∃ l, l.length ≤ k ∧ Sub l x ∧
  ∀ y, Between l y x → f y = f x

def Cover := ∀ x, ∃ l u, l.length ≤ k ∧ Between l x u ∧
  ∀ y, Between l y u → f y = f l

def Upper (l : List A) (a : A) := f (a :: l) = f l

def Inside (l x : List A) := Sub l x ∧ ∀ a, a ∈ x → Upper f l a

def Joint := ∀ l, l.length ≤ k → ∀ x, Inside f l x → f x = f l

-- Equality of the complete set of claims, ruling out gaps and wrong labels.
def Exact := ∀ x b, f x = b ↔ ∃ l, l.length ≤ k ∧ Inside f l x ∧ f l = b

theorem coverIff : Cover f k ↔ Support f k := by
  constructor
  · intro cover x
    obtain ⟨l,u,n,b,h⟩ := cover x
    exact ⟨l,n,b.1,fun y m => (h y ⟨m.1,fun a e => b.2 a (m.2 a e)⟩).trans (h x b).symm⟩
  · intro ok x
    obtain ⟨l,n,b,h⟩ := ok x
    exact ⟨l,x,n,⟨b,fun _ e => e⟩,fun y m =>
      (h y m).trans (h l ⟨fun _ e => e,b⟩).symm⟩

theorem exactIff : Exact f k ↔ Support f k ∧ Joint f k := by
  constructor
  · intro h
    have joined : Joint f k := fun l n x m => (h x _).mpr ⟨l,n,m,rfl⟩
    refine ⟨?_,joined⟩
    intro x
    obtain ⟨l,n,m,e⟩ := (h x _).mp rfl
    exact ⟨l,n,m.1,fun y b =>
      (joined l n y ⟨b.1,fun a p => m.2 a (b.2 a p)⟩).trans e⟩
  · rintro ⟨ok,joint⟩ x b
    constructor
    · intro e
      obtain ⟨l,n,s,h⟩ := ok x
      have base := h l ⟨fun _ p => p,s⟩
      refine ⟨l,n,⟨s,?_⟩,base.trans e⟩
      intro a m
      apply Eq.trans _ base.symm
      refine h _ ⟨fun _ p => .tail _ p,?_⟩
      intro y p
      cases p with
      | head => exact m
      | tail _ p => exact s y p
    · rintro ⟨l,n,m,e⟩
      exact (joint l n x m).trans e

theorem bySet (h : Support f k) (xs ys : List A) (lh : Sub xs ys) (rh : Sub ys xs) :
    f ys = f xs := by
  obtain ⟨_,_,s,all⟩ := h xs
  exact all ys ⟨fun a m => lh a (s a m),rh⟩

private theorem togetherIn {xs ys : List A} (p : A → Prop)
    (x : ∀ a, a ∈ xs → p a) (y : ∀ a, a ∈ ys → p a) : ∀ a, a ∈ xs ++ ys → p a := by
  induction xs with
  | nil => exact y
  | cons _ _ ih =>
    intro a h
    cases h with
    | head => exact x _ (.head _)
    | tail _ m => exact ih (fun z e => x z (.tail _ e)) a m

-- Query a partial world. A compatible completion exists exactly when
-- every required membership is permitted by both upper bounds.
theorem ask (h : Exact f k) (must may : List A) (b : B) :
    (∃ x, Between must x may ∧ f x = b) ↔
    ∃ l, l.length ≤ k ∧ f l = b ∧ Sub must may ∧ Sub l may ∧
      ∀ a, a ∈ must → Upper f l a := by
  constructor
  · rintro ⟨x,m,e⟩
    obtain ⟨l,n,s,eq⟩ := (h x b).mp e
    exact ⟨l,n,eq,fun a p => m.2 a (m.1 a p),fun a p => m.2 a (s.1 a p),
      fun a p => s.2 a (m.1 a p)⟩
  · rintro ⟨l,n,e,valid,lo,hi⟩
    refine ⟨must ++ l,⟨fun _ p => List.mem_append_left _ p,
      togetherIn (fun a => a ∈ may) valid lo⟩,?_⟩
    refine (h _ _).mpr ⟨l,n,⟨fun _ p => List.mem_append_right _ p,
      togetherIn (Upper f l) hi ?_⟩,e⟩
    intro a p
    apply bySet f k ((exactIff _ _).mp h).1 l (a :: l) (fun _ m => .tail _ m)
    intro y m
    cases m with
    | head => exact p
    | tail _ e => exact e

-- Compare original occurrence position last to obtain a unique extremum.
structure Selector (A B : Type) where
  order : Order A
  separate : ∀ x y, order.le x y → order.le y x → x = y
  project : A → B

def field (s : Selector A B) (xs : List A) := (scan s.order xs).map s.project

def tagged (o pos : Order A)
    (unique : ∀ x y, pos.le x y → pos.le y x → x = y) (p : A → B) : Selector A B where
  order := lex o pos
  separate x y a b := unique x y (a.2 b.1) (b.2 a.1)
  project := p

theorem positioned (o pos : Order A)
    (unique : ∀ x y, pos.le x y → pos.le y x → x = y) (p : A → B)
    (xs : List A) (original : Sorted pos xs) :
    field (tagged o pos unique p) xs = (scan o xs).map p :=
  congrArg (Option.map p) (ordered o pos xs original)

def answer (ss : List (Selector A B)) (xs : List A) :=
  ss.map (fun s => field s xs)

-- Only a surviving winner matters. The new enumeration may have another order.
theorem survives (s : Selector A B) (xs ys : List A) (sub : Sub ys xs)
    (keep : ∀ a, scan s.order xs = some a → a ∈ ys) :
    scan s.order ys = scan s.order xs := by
  cases e : scan s.order xs with
  | none =>
    have no := (empty _ _).mp e
    subst xs
    cases ys with
    | nil => rfl
    | cons y ys => cases sub y (.head _)
  | some x =>
    have m := keep x e
    cases h : scan s.order ys with
    | none =>
      rw [(empty _ _).mp h] at m
      cases m
    | some y =>
      obtain ⟨n,lower⟩ := minimum _ _ _ h
      exact congrArg some (s.separate y x (lower x m) ((minimum _ _ _ e).2 y (sub y n)))

theorem supports (ss : List (Selector A B)) : Support (answer ss) ss.length := by
  intro xs
  induction ss with
  | nil => exact ⟨[],Nat.zero_le _,(fun _ m => by cases m),fun _ _ => rfl⟩
  | cons s ss ih =>
    obtain ⟨l,n,b,h⟩ := ih
    have done (u : List A) (size : u.length ≤ (s :: ss).length)
        (below : Sub l u) (above : Sub u xs)
        (holds : ∀ x, scan s.order xs = some x → x ∈ u) :
        ∃ u, u.length ≤ (s :: ss).length ∧ Sub u xs ∧
          ∀ y, Between u y xs → answer (s :: ss) y = answer (s :: ss) xs := by
      refine ⟨u,size,above,?_⟩
      intro y m
      have same := survives s xs y m.2 (fun x e => m.1 x (holds x e))
      change field s y :: answer ss y = field s xs :: answer ss xs
      rw [field,same,h y ⟨fun x p => m.1 x (below x p),m.2⟩]
      rfl
    cases e : scan s.order xs with
    | none =>
      exact done l (Nat.le.step n) (fun _ p => p) b
        (fun _ h => by rw [e] at h; cases h)
    | some x =>
      refine done (x :: l) (Nat.succ_le_succ n) (fun _ p => .tail _ p) ?_ ?_
      · intro a m
        cases m with
        | head => exact (minimum _ _ _ e).1
        | tail _ p => exact b _ p
      · intro a eq
        rw [e] at eq
        cases eq
        exact .head _

-- If several additions change one field, the new winning occurrence
-- changes it on its own. The old and new projections may coincide.
theorem fieldJoint (s : Selector A B) (l x : List A) (sub : Sub l x)
    (all : ∀ a, a ∈ x → field s (a :: l) = field s l) : field s x = field s l := by
  cases e : scan s.order x with
  | none =>
    have no := (empty _ _).mp e
    subst x
    cases l with
    | nil => rfl
    | cons a l => cases sub a (.head _)
  | some a =>
    have m := (minimum _ _ _ e).1
    have below : Sub (a :: l) x := by
      intro y p
      cases p with
      | head => exact m
      | tail _ h => exact sub y h
    have hit := survives s x (a :: l) below (by
      intro y h; rw [e] at h; cases h; exact .head _)
    apply Eq.trans _ (all a m)
    exact congrArg (Option.map s.project) hit.symm

theorem simultaneous (ss : List (Selector A B)) : Joint (answer ss) k := by
  induction ss with
  | nil => exact fun _ _ _ _ => rfl
  | cons s ss ih =>
    rintro l n x ⟨sub,all⟩
    have pieces (a : A) (m : a ∈ x) :
        field s (a :: l) = field s l ∧ answer ss (a :: l) = answer ss l :=
      List.cons.inj (all a m)
    change field s x :: answer ss x = field s l :: answer ss l
    rw [fieldJoint s l x sub (fun a m => (pieces a m).1),
      ih l n x ⟨sub,fun a m => (pieces a m).2⟩]

theorem projected (ss : List (Selector A B)) : Exact (answer ss) ss.length :=
  (exactIff _ _).mpr ⟨supports ss,simultaneous _ ss⟩

abbrev Bits (A : Type) := A → Bool

structure Box (A : Type) where
  lo : Bits A
  hi : Bits A

def Within (r : Box A) (x : Bits A) :=
  ∀ a, (r.lo a = true → x a = true) ∧ (x a = true → r.hi a = true)

-- This bridge states exactly which sets the three supplied masks encode.
theorem encoded (l xs : List A) (r : Box A) (x : Bits A)
    (lower : ∀ a, r.lo a = true ↔ a ∈ l)
    (upper : ∀ a, r.hi a = true ↔ Upper f l a)
    (world : ∀ a, x a = true ↔ a ∈ xs) :
    Within r x ↔ Inside f l xs :=
  ⟨fun m => ⟨fun a h => (world a).mp ((m a).1 ((lower a).mpr h)),
    fun a h => (upper a).mp ((m a).2 ((world a).mpr h))⟩,
   fun m a => ⟨fun h => (world a).mpr (m.1 a ((lower a).mp h)),
    fun h => (upper a).mpr (m.2 a ((world a).mp h))⟩⟩

-- Permissions and prices are independent per row and destination bit.
abbrev Permit (A : Type) := A → Bool → Prop
abbrev Price (A : Type) := A → Bool → Nat

def Legal (allow : Permit A) (start x : Bits A) :=
  ∀ a, x a ≠ start a → allow a (x a)

def clamp (r : Box A) (start : Bits A) : Bits A :=
  fun a => if r.lo a then true else if r.hi a then start a else false

def charge (p : Price A) (start x : Bits A) (a : A) :=
  if x a = start a then 0 else p a (x a)

def cost (p : Price A) (start x : Bits A) : List A → Nat
  | [] => 0
  | a :: rest => charge p start x a + cost p start x rest

variable (r : Box A) (start x : Bits A) (allow : Permit A) (p : Price A) (ids : List A)

theorem point (h : Within r x) (a : A) :
    clamp r start a = start a ∨ clamp r start a = x a := by
  unfold clamp
  split
  · rename_i forced; exact .inr ((h a).1 forced).symm
  · split
    · exact .inl rfl
    · rename_i excluded
      right
      cases e : x a with
      | false => rfl
      | true => exact (excluded ((h a).2 e)).elim

theorem feasible (h : Within r x) : Within r (clamp r start) := by
  intro a
  unfold clamp
  constructor
  · intro forced; rw [if_pos forced]
  · split
    · rename_i forced; exact fun _ => (h a).2 ((h a).1 forced)
    · split
      · rename_i inside; exact fun _ => inside
      · intro bad; cases bad

theorem possible (h : Within r x) (ok : Legal allow start x) :
    Legal allow start (clamp r start) := by
  intro a change
  have e := (point r start x h a).resolve_left change
  rw [e]
  exact ok a (fun m => change (e.trans m))

-- Use a complete duplicate-free price inventory for one charge per row.
-- Optional changes account for the entire cost above the interval optimum.
theorem splitCost (h : Within r x) :
    cost p start x ids =
      cost p start (clamp r start) ids + cost p (clamp r start) x ids := by
  induction ids with
  | nil => rfl
  | cons a ids ih =>
    rw [cost,cost,cost,ih]
    unfold charge
    cases point r start x h a with
    | inl same =>
      rw [same,if_pos rfl,Nat.zero_add,Nat.add_left_comm]
    | inr same =>
      rw [same,if_pos rfl,Nat.zero_add,Nat.add_assoc]

theorem least (h : Within r x) :
    cost p start (clamp r start) ids ≤ cost p start x ids := by
  rw [splitCost r start x p ids h]
  exact Nat.le_add_right _ _

theorem free :
    cost p start x ids = 0 ↔ ∀ a, a ∈ ids → x a ≠ start a → p a (x a) = 0 := by
  induction ids with
  | nil => exact ⟨(fun _ _ m => by cases m),fun _ => rfl⟩
  | cons a ids ih =>
    rw [cost]
    apply Nat.add_eq_zero_iff.trans
    constructor
    · rintro ⟨zero,tail⟩ y m ne
      cases m with
      | head =>
        rw [charge,if_neg ne] at zero
        exact zero
      | tail _ w => exact ih.mp tail _ w ne
    · intro all
      refine ⟨?_,ih.mpr (fun y m => all y (.tail _ m))⟩
      rw [charge]
      split
      · rfl
      · rename_i ne; exact all a (.head _) ne

private theorem noExtra (a b : Nat) : a + b = a ↔ b = 0 := by
  cases b with
  | zero => exact ⟨fun _ => rfl,fun _ => rfl⟩
  | succ n =>
    constructor
    · intro e
      have h := Nat.succ_le_succ (Nat.le_add_right a n)
      exact (Nat.not_succ_le_self a (Nat.le_trans h (Nat.le_of_eq e))).elim
    · intro h; cases h

theorem ties (h : Within r x) :
    cost p start x ids = cost p start (clamp r start) ids ↔
      ∀ a, a ∈ ids → x a ≠ clamp r start a → p a (x a) = 0 := by
  rw [splitCost r start x p ids h]
  exact (noExtra _ _).trans (free _ _ _ _)

-- Each index is one accepted range. No disjointness or existence is
-- assumed. An empty index type permits no accepted endpoint.
variable (boxes : I → Box A)

def Reach (y : Bits A) := Legal allow start y ∧ ∃ i, Within (boxes i) y

def Best := Reach start allow boxes x ∧
  ∀ y, Reach start allow boxes y → cost p start x ids ≤ cost p start y ids

theorem existsIff :
    (∃ y, Reach start allow boxes y) ↔
      ∃ i, Within (boxes i) (clamp (boxes i) start) ∧
        Legal allow start (clamp (boxes i) start) := by
  constructor
  · rintro ⟨y,ok,i,h⟩
    exact ⟨i,feasible _ _ _ h,possible _ _ _ _ h ok⟩
  · rintro ⟨i,h,ok⟩
    exact ⟨_,ok,i,h⟩

-- Check every reachable canonical cost once. The last conjunct retains
-- every permitted zero-price variation, including ties across boxes.
theorem union :
    Best start x allow p ids boxes ↔ Legal allow start x ∧
      ∃ i, Within (boxes i) x ∧
        (∀ j, Within (boxes j) (clamp (boxes j) start) →
          Legal allow start (clamp (boxes j) start) →
          cost p start (clamp (boxes i) start) ids ≤ cost p start (clamp (boxes j) start) ids) ∧
        ∀ a, a ∈ ids → x a ≠ clamp (boxes i) start a → p a (x a) = 0 := by
  constructor
  · rintro ⟨⟨ok,i,h⟩,best⟩
    have bound := least _ start x p ids h
    refine ⟨ok,i,h,?_,?_⟩
    · exact fun j m valid => Nat.le_trans bound (best _ ⟨valid,j,m⟩)
    · exact (ties _ _ _ _ _ h).mp (Nat.le_antisymm
        (best _ ⟨possible _ _ _ _ h ok,i,feasible _ _ _ h⟩) bound)
  · rintro ⟨ok,i,h,low,extra⟩
    refine ⟨⟨ok,i,h⟩,?_⟩
    rintro y ⟨valid,j,m⟩
    rw [(ties _ _ _ _ _ h).mpr extra]
    exact Nat.le_trans (low j (feasible _ _ _ m) (possible _ _ _ _ m valid))
      (least _ _ _ _ _ m)

namespace Controls

-- Hidden keys 0 and 2 show the same answer, yet adding key 1 changes
-- only the latter. Neither lower requirements nor exclusions may be lost.
def hidden : Selector Nat Bool where
  order := rank id
  separate _ _ := Nat.le_antisymm
  project x := decide (x = 1)

theorem omissions :
    field hidden [0] = field hidden [2] ∧ Upper (field hidden) [0] 1 ∧
    ¬Upper (field hidden) [2] 1 ∧ field hidden [] ≠ field hidden [2] :=
  ⟨rfl,rfl,(fun h => by cases h),fun h => by cases h⟩

-- The lower end of any common interval would have to be empty.
theorem multiple :
    ¬∃ l, Inside (field hidden) l [0] ∧ Inside (field hidden) l [2] ∧
      field hidden l = field hidden [0] := by
  rintro ⟨l,a,b,h⟩
  cases l with
  | nil => cases h
  | cons x xs =>
    have eq (n : Nat) (m : x ∈ [n]) : x = n := by
      cases m with
      | head => rfl
      | tail _ e => cases e
    have bad := (eq _ (a.1 x (.head _))).symm.trans (eq _ (b.1 x (.head _)))
    cases bad

-- A two-input join is empty until both bits are present. Each bit
-- separately is harmless at the empty set, but the pair is not.
def both (xs : List Bool) := xs.any id && xs.any (!·)

theorem together (n : Nat) : ¬Exact both n := by
  intro ok
  have clash := ((exactIff _ _).mp ok).2 [] (Nat.zero_le _) [false,true]
    ⟨(fun _ m => by cases m),fun a _ => by cases a <;> rfl⟩
  cases clash

def range : Box Bool := ⟨id,fun _ => true⟩

def initial : Bits Bool := fun _ => false

def full : Bits Bool := fun _ => true

def linked (y : Bits Bool) := y false = y true

theorem coupled :
    Within range full ∧ linked full ∧ ¬linked (clamp range initial) := by
  exact ⟨(fun _ => ⟨fun _ => rfl,fun _ => rfl⟩),rfl,fun bad => by cases bad⟩

def price : Price Bool := fun a _ => if a then 2 else 0

theorem zero :
    full false ≠ clamp range initial false ∧
    cost price initial full [false,true] = cost price initial (clamp range initial) [false,true] ∧
    cost price initial full [false,true] = 2 :=
  ⟨(fun h => by cases h),rfl,rfl⟩

end Controls

#print axioms coverIff
#print axioms exactIff
#print axioms bySet
#print axioms ask
#print axioms positioned
#print axioms survives
#print axioms supports
#print axioms fieldJoint
#print axioms simultaneous
#print axioms projected
#print axioms encoded
#print axioms point
#print axioms feasible
#print axioms possible
#print axioms splitCost
#print axioms least
#print axioms free
#print axioms ties
#print axioms existsIff
#print axioms union
#print axioms Controls.omissions
#print axioms Controls.multiple
#print axioms Controls.together
#print axioms Controls.coupled
#print axioms Controls.zero

end Lion.Intervals
