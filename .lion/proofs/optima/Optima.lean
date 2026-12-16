import Std

namespace Lion.Optima

/- A price vector fixes the order and arity of the decisions on both
   branches. Unfold sharing and insert a skip for each omitted position,
   also after a constant terminal. No assumption that subtrees differ. -/
inductive Diagram : List Nat → Type where
  | fail : Diagram []
  | pass : Diagram []
  | skip {ps} (p : Nat) (next : Diagram ps) : Diagram (p :: ps)
  | test {ps} (p : Nat) (lo hi : Diagram ps) : Diagram (p :: ps)

def constant (ok : Bool) : (ps : List Nat) → Diagram ps
  | [] => if ok then .pass else .fail
  | p :: ps => .skip p (constant ok ps)

-- Independent specification on full assignments. Wrong lengths fail.
def accepts : {ps : List Nat} → Diagram ps → List Bool → Bool
  | _, .pass, [] => true
  | _, .skip _ t, _ :: xs => accepts t xs
  | _, .test _ lo _, false :: xs => accepts lo xs
  | _, .test _ _ hi, true :: xs => accepts hi xs
  | _, _, _ => false

def cost : List Nat → List Bool → Nat
  | p :: ps, true :: xs => cost ps xs + p
  | _ :: ps, false :: xs => cost ps xs
  | _, _ => 0

variable {ps : List Nat}

def Best (t : Diagram ps) (xs : List Bool) :=
  accepts t xs = true ∧ ∀ ys, accepts t ys = true → cost ps xs ≤ cost ps ys

-- none denotes infinity. It remains infinity after any charge.
def charge (p : Nat) : Option Nat → Option Nat
  | none => none
  | some k => some (k + p)

def lower : Option Nat → Option Nat → Option Nat
  | none, r => r
  | l, none => l
  | some i, some j => if i ≤ j then some i else some j

def scalar : {ps : List Nat} → Diagram ps → Option Nat
  | _, .fail => none
  | _, .pass => some 0
  | _, .skip _ t => scalar t
  | _, .test p lo hi => lower (scalar lo) (charge p (scalar hi))

-- The family is represented by its Boolean membership test. A skipped
-- coordinate is forced low. The two comparisons are independent on ties.
structure Family where
  price : Option Nat
  member : List Bool → Bool

def merge (p : Nat) (lo hi : Family) : Family :=
  let h := charge p hi.price
  let best := lower lo.price h
  ⟨best, fun
    | [] => false
    | false :: xs => if best = lo.price then lo.member xs else false
    | true :: xs => if best = h then hi.member xs else false⟩

def rich : {ps : List Nat} → Diagram ps → Family
  | _, .fail => ⟨none,fun _ => false⟩
  | _, .pass => ⟨some 0,List.isEmpty⟩
  | _, .skip _ t => ⟨(rich t).price,fun
      | false :: xs => (rich t).member xs
      | _ => false⟩
  | _, .test p lo hi => merge p (rich lo) (rich hi)

theorem projection (t : Diagram ps) : (rich t).price = scalar t := by
  induction t with
  | fail | pass => rfl
  | skip _ _ ih => exact ih
  | test p lo hi l h =>
    change lower (rich lo).price (charge p (rich hi).price) = _
    rw [l,h]
    rfl

private theorem left (n : Nat) (r : Option Nat) :
    ∃ k, lower (some n) r = some k ∧ k ≤ n := by
  cases r with
  | none => exact ⟨n,rfl,Nat.le_refl _⟩
  | some m =>
    by_cases h : n ≤ m
    · exact ⟨n,if_pos h,Nat.le_refl _⟩
    · exact ⟨m,if_neg h,Nat.le_of_not_ge h⟩

private theorem right (l : Option Nat) (n : Nat) :
    ∃ k, lower l (some n) = some k ∧ k ≤ n := by
  cases l with
  | none => exact ⟨n,rfl,Nat.le_refl _⟩
  | some m =>
    by_cases h : m ≤ n
    · exact ⟨m,if_pos h,h⟩
    · exact ⟨n,if_neg h,Nat.le_refl _⟩

private theorem chosen (l r : Option Nat) (n : Nat) (h : lower l r = some n) :
    l = some n ∨ r = some n := by
  cases l with
  | none => cases r <;> exact .inr h
  | some i =>
    cases r with
    | none => exact .inl h
    | some j =>
      rw [lower] at h
      split at h
      · exact .inl h
      · exact .inr h

theorem lowerBound (t : Diagram ps) (xs : List Bool) (ok : accepts t xs = true) :
    ∃ k, scalar t = some k ∧ k ≤ cost ps xs := by
  induction t generalizing xs with
  | fail => cases xs <;> cases ok
  | pass =>
    cases xs with
    | nil => exact ⟨0,rfl,Nat.zero_le _⟩
    | cons => cases ok
  | skip p t ih =>
    cases xs with
    | nil => cases ok
    | cons a xs =>
      obtain ⟨k,e,h⟩ := ih xs ok
      refine ⟨k,e,?_⟩
      cases a
      · exact h
      · exact Nat.le_trans h (Nat.le_add_right _ _)
  | test p lo hi l h =>
    cases xs with
    | nil => cases ok
    | cons a xs =>
      cases a
      · obtain ⟨k,e,le⟩ := l xs ok
        obtain ⟨i,m,b⟩ := left k (charge p (scalar hi))
        rw [scalar,e]
        exact ⟨i,m,Nat.le_trans b le⟩
      · obtain ⟨k,e,le⟩ := h xs ok
        obtain ⟨i,m,b⟩ := right (scalar lo) (k+p)
        rw [scalar,e]
        exact ⟨i,m,Nat.le_trans b (Nat.add_le_add_right le p)⟩

theorem attained (t : Diagram ps) (k : Nat) (price : scalar t = some k) :
    ∃ xs, accepts t xs = true ∧ cost ps xs = k := by
  induction t generalizing k with
  | fail => cases price
  | pass => exact ⟨[],rfl,Option.some.inj price⟩
  | skip p t ih =>
    obtain ⟨xs,yes,e⟩ := ih k price
    exact ⟨false::xs,yes,e⟩
  | test p lo hi l h =>
    rcases chosen _ _ _ price with low|high
    · obtain ⟨xs,yes,e⟩ := l k low
      exact ⟨false::xs,yes,e⟩
    · cases e : scalar hi with
      | none => rw [e] at high; cases high
      | some j =>
        rw [e] at high
        obtain ⟨xs,yes,v⟩ := h j e
        exact ⟨true::xs,yes,(congrArg (· + p) v).trans (Option.some.inj high)⟩

theorem infeasible (t : Diagram ps) :
    scalar t = none ↔ ∀ xs, accepts t xs = false := by
  constructor
  · intro h xs
    apply Bool.eq_false_iff.mpr
    intro yes
    obtain ⟨_,e,_⟩ := lowerBound t xs yes
    rw [h] at e
    cases e
  · intro h
    cases e : scalar t with
    | none => rfl
    | some k =>
      obtain ⟨xs,yes,_⟩ := attained t k e
      exact Bool.noConfusion ((h xs).symm.trans yes)

theorem scalarBest (t : Diagram ps) (xs : List Bool) :
    Best t xs ↔ accepts t xs = true ∧ scalar t = some (cost ps xs) := by
  constructor
  · rintro ⟨yes,least⟩
    obtain ⟨k,e,b⟩ := lowerBound t xs yes
    obtain ⟨ys,ok,h⟩ := attained t k e
    exact ⟨yes,e.trans (congrArg some (Nat.le_antisymm b (h ▸ least ys ok)))⟩
  · rintro ⟨yes,e⟩
    refine ⟨yes,?_⟩
    intro ys ok
    obtain ⟨_,f,b⟩ := lowerBound t ys ok
    exact Option.some.inj (f.symm.trans e) ▸ b

theorem skippedLow (p : Nat) (t : Diagram ps) (positive : 0 < p)
    (a : Bool) (xs : List Bool) (h : Best (.skip p t) (a :: xs)) : a = false := by
  cases a
  · rfl
  · have impossible : cost ps xs + p ≤ cost ps xs := h.2 (false::xs) h.1
    exact False.elim (Nat.not_lt.mpr impossible (Nat.lt_add_of_pos_right positive))

private theorem cancel {a b : Nat} (p : Nat) (le : a + p ≤ b + p) : a ≤ b := by
  induction p with
  | zero => exact le
  | succ p ih => exact ih (Nat.le_of_succ_le_succ le)

-- A branch attaining the global bound has an optimal suffix. Conversely
-- every optimal suffix on a tying branch must survive, including on high.
private theorem retain (p : Nat) (t : Diagram ps) (xs : List Bool) (best : Option Nat)
    (bound : ∀ k, scalar t = some k → ∃ j, best = some j ∧ j ≤ k + p)
    (child : (rich t).member xs = true ↔ accepts t xs = true ∧ scalar t = some (cost ps xs)) :
    (if best = charge p (rich t).price then (rich t).member xs else false) = true ↔
      accepts t xs = true ∧ best = some (cost ps xs + p) := by
  rw [projection]
  constructor
  · intro h
    split at h
    · rename_i eq
      obtain ⟨yes,m⟩ := child.mp h
      rw [eq,m]
      exact ⟨yes,rfl⟩
    · cases h
  · rintro ⟨yes,m⟩
    obtain ⟨k,s,le⟩ := lowerBound t xs yes
    obtain ⟨j,e,b⟩ := bound k s
    have h : j = cost ps xs + p := Option.some.inj (e.symm.trans m)
    have same := Nat.le_antisymm le (cancel p (h ▸ b : cost ps xs + p ≤ k + p))
    have price := s.trans (congrArg some same)
    have tie : best = charge p (scalar t) := by rw [price]; exact m
    rw [if_pos tie]
    exact child.mpr ⟨yes,price⟩

def PaidSkips : {ps : List Nat} → Diagram ps → Prop
  | _, .fail => True
  | _, .pass => True
  | _, .skip p t => 0 < p ∧ PaidSkips t
  | _, .test _ lo hi => PaidSkips lo ∧ PaidSkips hi

theorem positive (t : Diagram ps) (h : ∀ p ∈ ps, 0 < p) : PaidSkips t := by
  induction t with
  | pass | fail => trivial
  | skip p t ih => exact ⟨h p (.head _),ih (fun n m => h n (.tail _ m))⟩
  | test _ _ _ l r => exact ⟨l (fun n m => h n (.tail _ m)),r (fun n m => h n (.tail _ m))⟩

private theorem free (x : Option Nat) : charge 0 x = x := by cases x <;> rfl

theorem familyPrice (t : Diagram ps) (h : PaidSkips t) (xs : List Bool) :
    (rich t).member xs = true ↔ accepts t xs = true ∧ scalar t = some (cost ps xs) := by
  induction t generalizing xs with
  | fail => exact ⟨fun e => False.elim (Bool.noConfusion e),fun e => by cases e.2⟩
  | pass =>
    cases xs with
    | nil => exact ⟨fun _ => ⟨rfl,rfl⟩,fun _ => rfl⟩
    | cons => exact ⟨fun e => False.elim (Bool.noConfusion e),fun e => e.1⟩
  | skip p t ih =>
    cases xs with
    | nil => exact ⟨fun e => False.elim (Bool.noConfusion e),fun e => e.1⟩
    | cons a xs =>
      cases a
      · exact ih h.2 xs
      · constructor
        · intro e; cases e
        · intro e
          exact Bool.noConfusion (skippedLow p t h.1 true xs
            ((scalarBest (.skip p t) (true :: xs)).mpr e))
  | test p lo hi l r =>
    cases xs with
    | nil => exact ⟨fun e => False.elim (Bool.noConfusion e),fun e => e.1⟩
    | cons a xs =>
      let m := lower (scalar lo) (charge p (scalar hi))
      cases a
      · have bound (k) (e : scalar lo = some k) : ∃ j, m = some j ∧ j ≤ k + 0 := by
          unfold m
          rw [e]
          exact left _ _
        have low := retain 0 lo xs m bound (l h.1 xs)
        rw [free] at low
        change (if lower (rich lo).price (charge p (rich hi).price) = (rich lo).price
          then (rich lo).member xs else false) = true ↔ _
        rw [projection lo,projection hi]
        rw [projection lo] at low
        exact low
      · have bound (k) (e : scalar hi = some k) : ∃ j, m = some j ∧ j ≤ k + p := by
          unfold m
          rw [e]
          exact right _ _
        have high := retain p hi xs m bound (r h.2 xs)
        change (if lower (rich lo).price (charge p (rich hi).price) = charge p (rich hi).price
          then (rich hi).member xs else false) = true ↔ _
        rw [projection lo,projection hi]
        rw [projection hi] at high
        exact high

theorem allOptima (t : Diagram ps) (h : PaidSkips t) (xs : List Bool) :
    (rich t).member xs = true ↔ Best t xs :=
  (familyPrice t h xs).trans (scalarBest t xs).symm

theorem positivePrices (t : Diagram ps) (h : ∀ p ∈ ps, 0 < p) (xs : List Bool) :
    (rich t).member xs = true ↔ Best t xs := allOptima t (positive _ h) xs

/- The diagram may overapproximate actual paths. To certify optimality,
   a separately feasible path must meet its lower bound. This does not
   certify feasibility of arbitrary models or decide public tie order. -/
section Paths
variable {Path : Type} (t : Diagram ps) (valid : Path → Prop)
    (bits : Path → List Bool) (bill : Path → Nat)
    (cover : ∀ x, valid x → accepts t (bits x) = true ∧ cost ps (bits x) = bill x)
include cover

theorem certified (x : Path) (ok : valid x) (meet : scalar t = some (bill x)) :
    valid x ∧ ∀ y, valid y → bill x ≤ bill y := by
  refine ⟨ok,?_⟩
  intro y hy
  obtain ⟨yes,price⟩ := cover y hy
  obtain ⟨k,h,le⟩ := lowerBound t (bits y) yes
  have e := Option.some.inj (h.symm.trans meet)
  rw [price,e] at le
  exact le

theorem tiedPaths (h : PaidSkips t) (x : Path) (ok : valid x)
    (meet : scalar t = some (bill x)) (y : Path) (hy : valid y) :
    (rich t).member (bits y) = true ↔ ∀ z, valid z → bill y ≤ bill z := by
  apply (familyPrice t h _).trans
  obtain ⟨yes,price⟩ := cover y hy
  rw [price]
  have optimal := (certified t valid bits bill cover x ok meet).2
  constructor
  · rintro ⟨_,e⟩
    exact (certified t valid bits bill cover y hy e).2
  · intro least
    exact ⟨yes,meet.trans (congrArg some (Nat.le_antisymm (optimal y hy) (least x ok)))⟩
end Paths

namespace Controls

-- Exactly one high bit. The low branch forces the more distant decision.
def exclusive (a b : Nat) : Diagram [a,b] :=
  .test a (.test b .fail .pass) (.test b .pass .fail)

theorem ties : (rich (exclusive 1 1)).price = some 1 ∧
    (rich (exclusive 1 1)).member [false,true] = true ∧
    (rich (exclusive 1 1)).member [true,false] = true := ⟨rfl,rfl,rfl⟩

def onlyHigh : Diagram [1,1] := .test 1 (.skip 1 .fail) (.test 1 .pass .fail)

theorem lostTie : scalar onlyHigh = scalar (exclusive 1 1) ∧
    (rich onlyHigh).member [false,true] ≠ (rich (exclusive 1 1)).member [false,true] :=
  ⟨rfl,fun e => Bool.noConfusion e⟩

theorem zeroSkip :
    Best (constant true [0]) [true] ∧ Best (constant true [0]) [false] ∧
    (rich (constant true [0])).member [true] = false ∧
    (rich (constant true [0])).member [false] = true :=
  ⟨(scalarBest _ _).mpr ⟨rfl,rfl⟩,(scalarBest _ _).mpr ⟨rfl,rfl⟩,rfl,rfl⟩

-- Prefix priority is sound only with enough evidence about the suffix.
-- Deliberately select any feasible low branch before comparing charges.
def lowFirst : {ps : List Nat} → Diagram ps → Option (List Bool)
  | _, .fail => none
  | _, .pass => some []
  | _, .skip _ t => (lowFirst t).map (false :: ·)
  | _, .test _ lo hi =>
    match lowFirst lo with
    | some xs => some (false :: xs)
    | none => (lowFirst hi).map (true :: ·)

theorem greedy :
    lowFirst (exclusive 1 3) = some [false,true] ∧
    accepts (exclusive 1 3) [false,true] = true ∧
    cost [1,3] [false,true] = 3 ∧ scalar (exclusive 1 3) = some 1 ∧
    Best (exclusive 1 3) [true,false] ∧ ¬Best (exclusive 1 3) [false,true] := by
  refine ⟨rfl,rfl,rfl,rfl,(scalarBest _ _).mpr ⟨rfl,rfl⟩,?_⟩
  intro h
  have bad : 3 ≤ 1 := h.2 [true,false] rfl
  exact (by decide : ¬3 ≤ 1) bad

end Controls

#print axioms projection
#print axioms lowerBound
#print axioms attained
#print axioms infeasible
#print axioms scalarBest
#print axioms skippedLow
#print axioms positive
#print axioms familyPrice
#print axioms allOptima
#print axioms positivePrices
#print axioms certified
#print axioms tiedPaths
#print axioms Controls.ties
#print axioms Controls.lostTie
#print axioms Controls.zeroSkip
#print axioms Controls.greedy

end Lion.Optima
