import Focus

namespace Lion.Grouping

open Focus
variable {V W : Type}

-- A permutation also preserves every further pointwise projection.
theorem project (f : V → W) {xs ys : List V} (h : xs.Perm ys) :
    (xs.map f).Perm (ys.map f) := by
  induction h with
  | nil => exact .nil
  | cons x _ ih => exact .cons (f x) ih
  | swap x y l => exact .swap (f x) (f y) (l.map f)
  | trans _ _ a b => exact .trans a b

private theorem size {xs ys : List V} (h : xs.Perm ys) : xs.length = ys.length := by
  induction h with
  | nil | swap => rfl
  | cons _ _ ih => exact congrArg Nat.succ ih
  | trans _ _ a b => exact a.trans b

variable [DecidableEq V]

theorem positive (v : V) (xs : List V) : 0 < count v xs ↔ v ∈ xs := by
  induction xs with
  | nil => exact ⟨fun h => (Nat.not_succ_le_zero 0 h).elim,fun h => by cases h⟩
  | cons x xs ih =>
    rw [count]
    split
    · rename_i e; subst x
      exact ⟨fun _ => .head _,fun _ => Nat.succ_pos _⟩
    · rename_i ne
      apply ih.trans
      constructor
      · exact List.Mem.tail _
      · intro h
        cases h with
        | head => exact False.elim (ne rfl)
        | tail _ m => exact m

omit [DecidableEq V] in
private theorem takeOne {x : V} {ys : List V} (h : x ∈ ys) :
    ∃ zs, (x :: zs).Perm ys := by
  induction h with
  | head => exact ⟨_,.refl _⟩
  | tail y _ ih =>
    obtain ⟨zs,p⟩ := ih
    exact ⟨y :: zs,.trans (.swap y x zs) (.cons y p)⟩

-- Match a fresh occurrence for each required row. There are two ways
-- to rule out a leftover row: by a size bound or by reverse containment.
def Covers (xs ys : List V) := ∀ v, count v xs ≤ count v ys

private theorem cancel {xs ys : List V} (x : V) (h : Covers (x :: xs) (x :: ys)) :
    Covers xs ys := by
  intro v
  have e := h v
  rw [count,count] at e
  split at e
  · exact Nat.le_of_succ_le_succ e
  · exact e

theorem exhaust (xs ys : List V) (h : Covers xs ys)
    (cap : ys.length ≤ xs.length ∨ Covers ys xs) : xs.Perm ys := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => exact .nil
    | cons y ys =>
      cases cap with
      | inl bound => exact (Nat.not_succ_le_zero _ bound).elim
      | inr rev =>
        have pos := (positive y (y :: ys)).mpr (.head _)
        exact (Nat.not_succ_le_zero 0 (Nat.lt_of_lt_of_le pos (rev y))).elim
  | cons x xs ih =>
    have pos := (positive x (x :: xs)).mpr (.head _)
    obtain ⟨zs,p⟩ := takeOne ((positive x ys).mp (Nat.lt_of_lt_of_le pos (h x)))
    refine .trans (.cons x (ih zs (cancel x ?_) ?_)) p
    · intro v
      rw [reorder v p]
      exact h v
    · cases cap with
      | inl bound =>
        rw [← size p] at bound
        exact .inl (Nat.le_of_succ_le_succ bound)
      | inr rev =>
        refine .inr (cancel x ?_)
        intro v
        rw [reorder v p]
        exact rev v

def retained (t : V) (xs : List V) := xs.filter (fun x => decide (x ≠ t))

theorem keptCount (t v : V) (xs : List V) :
    count v (retained t xs) = if v = t then 0 else count v xs := by
  unfold retained
  induction xs with
  | nil => split <;> rfl
  | cons x xs ih =>
    by_cases e : x = t
    · subst x
      rw [List.filter_cons_of_neg (a := t) (p := fun a => decide (a ≠ t))
        (fun h => of_decide_eq_true h rfl),ih,count]
      by_cases r : v = t
      · rw [if_pos r,if_pos r]
      · rw [if_neg (Ne.symm r)]
    · rw [List.filter_cons_of_pos (a := x) (p := fun a => decide (a ≠ t))
        (decide_eq_true e),count,ih,count]
      by_cases r : x = v
      · subst x
        rw [if_neg e,if_pos rfl,if_neg e]
      · rw [if_neg r,if_neg r]

private theorem subtract (a b : Nat) : a + b - b = a := by
  induction b with
  | zero => rfl
  | succ b ih => exact (Nat.succ_sub_succ (a + b) b).trans ih

theorem targetSize (t : V) (xs : List V) :
    (retained t xs).length = xs.length - count t xs := by
  have partition : (retained t xs).length + count t xs = xs.length := by
    unfold retained
    induction xs with
    | nil => rfl
    | cons x xs ih =>
      rw [count]
      split
      · rename_i e; subst x
        rw [List.filter_cons_of_neg (a := t) (p := fun a => decide (a ≠ t))
          (fun h => of_decide_eq_true h rfl)]
        exact congrArg Nat.succ ih
      · rename_i ne
        rw [List.filter_cons_of_pos (a := x) (p := fun a => decide (a ≠ t))
          (decide_eq_true ne),List.length_cons,Nat.succ_add]
        exact congrArg Nat.succ ih
  rw [← partition]
  exact (subtract _ _).symm

-- Protected speaks about all values, including ones nobody has seen.
-- Known ranges only over the old display. It requires no universe list.
def Protected (t : V) (old new : List V) :=
  count t new = 0 ∧ ∀ v, v ≠ t → count v new = count v old

def Known (R : Nat → Nat → Prop) (t : V) (old new : List V) :=
  ∀ v, v ∈ old → v ≠ t → R (count v old) (count v new)

def Total (t : V) (old new : List V) := new.length = (retained t old).length

theorem permuted (t : V) (old new : List V) :
    Protected t old new ↔ (retained t old).Perm new := by
  constructor
  · rintro ⟨gone,fixed⟩
    have eq (v : V) : count v (retained t old) = count v new := by
      rw [keptCount]
      split
      · rename_i e; subst v; exact gone.symm
      · rename_i ne; exact (fixed v ne).symm
    exact exhaust _ _ (fun v => Nat.le_of_eq (eq v))
      (.inr (fun v => Nat.le_of_eq (eq v).symm))
  · intro p
    constructor
    · rw [← reorder t p,keptCount,if_pos rfl]
    · intro v ne
      rw [← reorder v p,keptCount,if_neg ne]

theorem upperBound (t : V) (old new : List V) :
    Protected t old new ↔ new.length ≤ (retained t old).length ∧ Known (· ≤ ·) t old new := by
  constructor
  · intro h
    exact ⟨Nat.le_of_eq (size ((permuted _ _ _).mp h)).symm,
      fun v _ ne => Nat.le_of_eq (h.2 v ne).symm⟩
  · rintro ⟨lim,known⟩
    apply (permuted _ _ _).mpr
    refine exhaust _ _ ?_ (.inl lim)
    intro v
    rw [keptCount]
    split
    · exact Nat.zero_le _
    · rename_i ne
      cases Nat.eq_zero_or_pos (count v old) with
      | inl e => rw [e]; exact Nat.zero_le _
      | inr pos => exact known v ((positive _ _).mp pos) ne

-- A common criterion covers both tests: exact counts and lower bounds.
theorem criterion (R : Nat → Nat → Prop)
    (self : ∀ n, R n n) (lower : ∀ a b, R a b → a ≤ b) (t : V) (old new : List V) :
    Protected t old new ↔ Total t old new ∧ Known R t old new := by
  constructor
  · intro h
    refine ⟨(size ((permuted _ _ _).mp h)).symm,?_⟩
    intro v _ ne
    rw [h.2 v ne]
    exact self _
  · rintro ⟨same,known⟩
    exact (upperBound _ _ _).mpr
      ⟨Nat.le_of_eq same,fun v m ne => lower _ _ (known v m ne)⟩

theorem atLeast (t : V) (old new : List V) :
    Protected t old new ↔ Total t old new ∧ Known (· ≤ ·) t old new :=
  criterion _ Nat.le_refl (fun _ _ h => h) t old new

theorem exactCounts (t : V) (old new : List V) :
    Protected t old new ↔ Total t old new ∧ Known Eq t old new :=
  criterion _ (fun _ => rfl) (fun _ _ e => Nat.le_of_eq e) t old new

theorem projected [DecidableEq W] (f : V → W) (t : V) (old new : List V)
    (ok : Protected t old new) (w : W) :
    count w (new.map f) = count w ((retained t old).map f) :=
  (reorder w (project f ((permuted _ _ _).mp ok))).symm

-- Only positive groups generate a row. Zero is tested by absence.
def report : Nat → Option Nat
  | 0 => none
  | n + 1 => some (n + 1)

theorem reported (n : Nat) (pos : 0 < n) : report n = some n := by
  cases n with
  | zero => exact (Nat.not_succ_le_zero 0 pos).elim
  | succ => rfl

theorem reportExact (a b : Nat) : report a = report b ↔ a = b := by
  constructor
  · cases a <;> cases b <;> intro h
    · rfl
    · cases h
    · cases h
    · exact Option.some.inj h
  · exact congrArg report

theorem missing (v : V) (xs : List V) : report (count v xs) = none ↔ v ∉ xs := by
  apply (reportExact _ 0).trans
  constructor
  · intro e m
    have h := (positive _ _).mpr m
    rw [e] at h
    exact Nat.not_succ_le_zero _ h
  · intro no
    exact (Nat.eq_zero_or_pos (count v xs)).elim id
      (fun pos => False.elim (no ((positive _ _).mp pos)))

theorem aggregate (t : V) (old new : List V) :
    Protected t old new ↔
      report new.length = report (old.length - count t old) ∧
      Known (fun a b => report a = report b) t old new := by
  rw [← targetSize]
  apply (criterion (fun a b => report a = report b) (fun _ => rfl)
    (fun _ _ h => Nat.le_of_eq ((reportExact _ _).mp h)) _ _ _).trans
  exact ⟨fun h => ⟨(reportExact _ _).mpr h.1,h.2⟩,
    fun h => ⟨(reportExact _ _).mp h.1,h.2⟩⟩

theorem emptyResult (t : V) (old new : List V) (all : ∀ v, v ∈ old → v = t) :
    Protected t old new ↔ new = [] := by
  have empty : retained t old = [] := by
    unfold retained
    induction old with
    | nil => rfl
    | cons x xs ih =>
      rw [List.filter_cons_of_neg (a := x) (p := fun a => decide (a ≠ t))
        (fun h => of_decide_eq_true h (all x (.head _)))]
      exact ih (fun v m => all v (.tail _ m))
  apply (permuted _ _ _).trans
  rw [empty]
  constructor
  · intro p
    have e := size p
    cases new with
    | nil => rfl
    | cons => cases e
  · intro e; rw [e]

namespace Controls

def before : List Nat := [0,1,1,2]

def substitute : List Nat := [1,2,3]

def extra : List Nat := [1,1,2,3]

-- One retained value loses one copy. Every other old check and the
-- total still pass, even if the client explicitly requires zero targets.
theorem totalOnly :
    Total 0 before substitute ∧ count 0 substitute = 0 ∧
      count 2 substitute = count 2 before ∧ ¬Protected 0 before substitute := by
  refine ⟨rfl,rfl,rfl,?_⟩
  intro h
  have bad : 1 = 2 := h.2 1 (fun e => by cases e)
  have impossible : 1 = 0 := (Nat.succ.inj bad).symm
  cases impossible

-- Even exact quotas for all old keys miss an additional unseen value.
theorem oldOnly :
    Known Eq 0 before extra ∧ count 0 extra = 0 ∧ ¬Protected 0 before extra := by
  refine ⟨?_,rfl,?_⟩
  · intro v m ne
    cases m with
    | head => exact False.elim (ne rfl)
    | tail _ m =>
      cases m with
      | head => rfl
      | tail _ m =>
        cases m with
        | head => rfl
        | tail _ m =>
          cases m with
          | head => rfl
          | tail _ m => cases m
  · intro h
    have bad : 1 = 0 := h.2 3 (fun e => by cases e)
    cases bad

theorem reordered : Protected 0 before [2,1,1] :=
  (permuted _ _ _).mpr (.trans (.cons 1 (.swap 2 1 [])) (.swap 2 1 [1]))

theorem zeroGroup :
    Protected (0 : Nat) [0,0] [] ∧ report (count (0 : Nat) []) = none ∧
      report (count (0 : Nat) []) ≠ some 0 := by
  exact ⟨(permuted _ _ _).mpr .nil,rfl,fun h => by cases h⟩

end Controls

#print axioms project
#print axioms positive
#print axioms exhaust
#print axioms keptCount
#print axioms targetSize
#print axioms permuted
#print axioms upperBound
#print axioms criterion
#print axioms atLeast
#print axioms exactCounts
#print axioms projected
#print axioms reported
#print axioms reportExact
#print axioms missing
#print axioms aggregate
#print axioms emptyResult
#print axioms Controls.totalOnly
#print axioms Controls.oldOnly
#print axioms Controls.reordered
#print axioms Controls.zeroGroup

end Lion.Grouping
