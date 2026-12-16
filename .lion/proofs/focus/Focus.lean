import Std

namespace Lion.Focus

variable {W V S E : Type}

/- A candidate identifies a ground binding, including any occurrence identity.
   Projection can erase identity. Indicators need not be independent. -/
structure View (S W V : Type) where
  candidates : List W
  distinct : candidates.Nodup
  ground : S → W → Bool
  project : W → V
  valid : S → Prop
  covers : ∀ s, valid s → ∀ w, ground s w = true → w ∈ candidates

def rows (d : View S W V) (s : S) := d.candidates.filter (d.ground s)

def display (d : View S W V) (s : S) := (rows d s).map d.project

-- A conditional denotes (ground w ∧ yes) ∨ (¬ground w ∧ no).
inductive Formula (W : Type) where
  | lit (b : Bool)
  | test (w : W) (yes no : Formula W)

open Formula

def eval (f : W → Bool) : Formula W → Bool
  | .lit b => b
  | .test w y n => if f w then eval f y else eval f n

-- At each branch transform the requested observation of the remaining
-- rows. There is one atom name per binding, possibly repeated in the tree.
def compile (project : W → V) : List W → (List V → Bool) → Formula W
  | [], q => lit (q [])
  | w :: ws, q => test w (compile project ws (fun vs => q (project w :: vs)))
      (compile project ws q)

def pull (d : View S W V) (q : List V → Bool) := compile d.project d.candidates q

theorem expansion (f : W → Bool) (project : W → V) (ws : List W) (q : List V → Bool) :
    eval f (compile project ws q) = q ((ws.filter f).map project) := by
  induction ws generalizing q with
  | nil => rfl
  | cons w ws ih =>
    rw [compile,eval]
    cases e : f w with
    | true =>
      rw [List.filter_cons_of_pos e]
      exact ih (fun vs => q (project w :: vs))
    | false =>
      rw [List.filter_cons_of_neg (by rw [e]; intro bad; cases bad)]
      exact ih q

theorem pullback (d : View S W V) (q : List V → Bool) (s : S) :
    eval (d.ground s) (pull d q) = q (display d s) :=
  expansion _ _ _ _

-- Total Boolean reads. Equality detection need only be sound. It may
-- miss equal subfunctions and emit a longer formula.
theorem simplify (w : W) (y n : Formula W) (merge : Bool)
    (sound : merge = true → ∀ f, eval f y = eval f n) (f : W → Bool) :
    eval f (test w y n) =
      (if merge then eval f y else (f w && eval f y) || (!f w && eval f n)) := by
  rw [eval]
  cases merge with
  | true =>
    cases f w
    · exact (sound rfl f).symm
    · rfl
  | false => cases f w <;> cases eval f y <;> rfl

theorem constant (b : Bool) (w : W) (f : W → Bool) :
    eval f (lit b) = (if b then f w || !f w else f w && !f w) := by
  cases b <;> cases f w <;> rfl

private theorem selected (f : W → Bool) (ws : List W) (w : W) :
    w ∈ ws.filter f ↔ w ∈ ws ∧ f w = true := by
  induction ws with
  | nil => exact ⟨fun h => (by cases h),fun h => by cases h.1⟩
  | cons x xs ih =>
    cases e : f x with
    | true =>
      rw [List.filter_cons_of_pos e]
      constructor
      · intro h
        cases h with
        | head => exact ⟨.head _,e⟩
        | tail _ h => exact ⟨.tail _ (ih.mp h).1,(ih.mp h).2⟩
      · rintro ⟨m,h⟩
        cases m with
        | head => exact .head _
        | tail _ m => exact .tail _ (ih.mpr ⟨m,h⟩)
    | false =>
      rw [List.filter_cons_of_neg (by rw [e]; intro bad; cases bad)]
      apply ih.trans
      constructor
      · exact fun h => ⟨.tail _ h.1,h.2⟩
      · rintro ⟨m,h⟩
        cases m with
        | head => cases e.symm.trans h
        | tail _ m => exact ⟨m,h⟩

theorem uniqueRows (d : View S W V) (s : S) : (rows d s).Nodup := by
  unfold rows
  have nd := d.distinct
  generalize d.candidates = ws at nd ⊢
  induction nd with
  | nil => exact .nil
  | @cons w ws fresh _ ih =>
    cases e : d.ground s w with
    | true =>
      rw [List.filter_cons_of_pos e]
      exact .cons (fun x m => fresh x ((selected _ _ _).mp m).1) ih
    | false =>
      rw [List.filter_cons_of_neg (by rw [e]; intro bad; cases bad)]
      exact ih

def atom (w : W) := test w (lit true) (lit false)

theorem witness (d : View S W V) (s : S) (ok : d.valid s) (w : W) :
    eval (d.ground s) (atom w) = true ↔ w ∈ rows d s := by
  have h : eval (d.ground s) (atom w) = d.ground s w := by
    rw [atom,eval]
    cases d.ground s w <;> rfl
  rw [h]
  exact ⟨fun e => (selected _ _ _).mpr ⟨d.covers s ok w e,e⟩,
    fun m => ((selected _ _ _).mp m).2⟩

private theorem projected (p : W → V) (ws : List W) (v : V) :
    v ∈ ws.map p ↔ ∃ w, w ∈ ws ∧ p w = v := by
  induction ws with
  | nil => exact ⟨fun h => (by cases h),fun ⟨_,h,_⟩ => by cases h⟩
  | cons w ws ih =>
    rw [List.map_cons]
    constructor
    · intro m
      cases m with
      | head => exact ⟨w,.head _,rfl⟩
      | tail _ m =>
        obtain ⟨x,h,e⟩ := ih.mp m
        exact ⟨x,.tail _ h,e⟩
    · rintro ⟨x,h,rfl⟩
      cases h with
      | head => exact .head _
      | tail _ m => exact .tail _ (ih.mpr ⟨x,m,rfl⟩)

variable [DecidableEq V]

def member (v : V) : List V → Bool
  | [] => false
  | x :: xs => if x = v then true else member v xs

theorem containsIff (v : V) (vs : List V) : member v vs = true ↔ v ∈ vs := by
  induction vs with
  | nil => exact ⟨fun h => (by cases h),fun h => by cases h⟩
  | cons x xs ih =>
    rw [member]
    split
    · rename_i e; subst x; exact ⟨fun _ => .head _,fun _ => rfl⟩
    · rename_i ne
      apply ih.trans
      constructor
      · exact List.Mem.tail _
      · intro h
        cases h with
        | head => exact False.elim (ne rfl)
        | tail _ m => exact m

theorem membership (d : View S W V) (s : S) (ok : d.valid s) (v : V) :
    eval (d.ground s) (pull d (member v)) = true ↔
      ∃ w, d.ground s w = true ∧ d.project w = v := by
  rw [pullback]
  constructor
  · intro e
    obtain ⟨w,h,m⟩ := (projected _ _ _).mp ((containsIff _ _).mp e)
    exact ⟨w,((selected _ _ _).mp h).2,m⟩
  · rintro ⟨w,h,m⟩
    exact (containsIff _ _).mpr ((projected _ _ _).mpr
      ⟨w,(selected _ _ _).mpr ⟨d.covers s ok w h,h⟩,m⟩)

def count (v : V) : List V → Nat
  | [] => 0
  | x :: xs => if x = v then count v xs + 1 else count v xs

def exactly (v : V) (n : Nat) (vs : List V) := decide (count v vs = n)

theorem fibers (v : V) (p : W → V) (ws : List W) :
    count v (ws.map p) = (ws.filter (fun w => decide (p w = v))).length := by
  induction ws with
  | nil => rfl
  | cons w ws ih =>
    rw [List.map_cons,count]
    split
    · rename_i e
      rw [List.filter_cons_of_pos (a := w) (p := fun x => decide (p x = v))
        (decide_eq_true e),ih]
      rfl
    · rename_i ne
      rw [List.filter_cons_of_neg (a := w) (p := fun x => decide (p x = v))
        (fun h => ne (of_decide_eq_true h))]
      exact ih

theorem multiplicity (d : View S W V) (s : S) (v : V) (n : Nat) :
    eval (d.ground s) (pull d (exactly v n)) = true ↔
      ((rows d s).filter (fun w => decide (d.project w = v))).length = n := by
  rw [pullback,exactly,display,fibers]
  exact ⟨of_decide_eq_true,decide_eq_true⟩

private theorem absent (v : V) (vs : List V) (no : v ∉ vs) : count v vs = 0 := by
  induction vs with
  | nil => rfl
  | cons x xs ih =>
    rw [count]
    split
    · rename_i e; subst x; exact False.elim (no (.head _))
    · exact ih (fun m => no (.tail _ m))

private theorem every (f : W → Bool) (xs : List W) :
    xs.all f = true ↔ ∀ w, w ∈ xs → f w = true := by
  induction xs with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => rfl⟩
  | cons x xs ih =>
    rw [List.all_cons]
    cases e : f x with
    | false =>
      exact ⟨fun h => (by cases h),fun h => e.symm.trans (h x (.head _))⟩
    | true =>
      constructor
      · intro h w m
        cases m with
        | head => exact e
        | tail _ m => exact ih.mp h w m
      · exact fun h => ih.mpr (fun w m => h w (.tail _ m))

-- Test only the finite projected alphabet. Values outside it have zero
-- occurrences at every basis, so the resulting frame is unrestricted.
def frame (d : View S W V) (old : S) (target : V) (vs : List V) :=
  (d.candidates.map d.project).all (fun v =>
    if v = target then true else exactly v (count v (display d old)) vs)

theorem preservation (d : View S W V) (old s : S) (target : V) :
    eval (d.ground s) (pull d (frame d old target)) = true ↔
      ∀ v, v ≠ target → count v (display d s) = count v (display d old) := by
  rw [pullback,frame]
  apply (every _ _).trans
  constructor
  · intro all v ne
    cases e : member v (d.candidates.map d.project) with
    | true =>
      have h := all v ((containsIff _ _).mp e)
      rw [if_neg ne] at h
      exact of_decide_eq_true h
    | false =>
      have zero (t : S) : count v (display d t) = 0 := by
        apply absent
        intro m
        obtain ⟨w,h,r⟩ := (projected _ _ _).mp m
        have bad := (containsIff _ _).mpr
          ((projected _ _ _).mpr ⟨w,((selected _ _ _).mp h).1,r⟩)
        cases e.symm.trans bad
      exact (zero s).trans (zero old).symm
  · intro good v _
    split
    · rfl
    · rename_i ne; exact decide_eq_true (good v ne)

-- All ties, over arbitrary allowed edits and arbitrary natural prices.
def Best (allowed : E → Prop) (price : E → Nat) (ok : E → Bool) (x : E) :=
  allowed x ∧ ok x = true ∧ ∀ y, allowed y → ok y = true → price x ≤ price y

omit [DecidableEq V] in
theorem cheapest (d : View S W V) (q : List V → Bool) (after : E → S)
    (allowed : E → Prop) (price : E → Nat) (x : E) :
    Best allowed price (fun y => eval (d.ground (after y)) (pull d q)) x ↔
      Best allowed price (fun y => q (display d (after y))) x := by
  constructor
  · rintro ⟨yes,ok,low⟩
    exact ⟨yes,(pullback _ _ _).symm.trans ok,
      fun y h e => low y h ((pullback _ _ _).trans e)⟩
  · rintro ⟨yes,ok,low⟩
    exact ⟨yes,(pullback _ _ _).trans ok,
      fun y h e => low y h ((pullback _ _ _).symm.trans e)⟩

-- The equation for all observations uses candidate order. A consumer
-- depending only on counts is also correct for any reordering of the bag.
theorem reorder (v : V) {xs ys : List V} (perm : xs.Perm ys) :
    count v xs = count v ys := by
  induction perm with
  | nil => rfl
  | cons x _ ih => rw [count,count,ih]
  | swap x y xs =>
    rw [count,count,count,count]
    split <;> split <;> rfl
  | trans _ _ first second => exact first.trans second

theorem bag (d : View S W V) (q : List V → Bool)
    (stable : ∀ xs ys, (∀ v, count v xs = count v ys) → q xs = q ys)
    (s : S) (observed : List V) (same : (display d s).Perm observed) :
    eval (d.ground s) (pull d q) = q observed :=
  (pullback d q s).trans (stable _ _ (fun v => reorder v same))

namespace Controls

-- Two different ground bindings with the same visible projection.
-- At 0 only the first holds, at 1 both hold, later only the second.
def active : Nat → Bool → Bool
  | 0, b => !b
  | 1, _ => true
  | _, b => b

def sample : View Nat Bool Bool where
  candidates := [false,true]
  distinct := by
    refine .cons ?_ (.cons ?_ .nil)
    · intro x m
      cases m with
      | head => exact Bool.false_ne_true
      | tail _ m => cases m
    · intro _ m; cases m
  project _ := true
  ground := active
  valid _ := True
  covers := by
    intro _ _ w _
    cases w
    · exact .head _
    · exact .tail _ (.head _)

theorem duplicates :
    eval (active 1) (pull sample (exactly true 2)) = true ∧
    eval (active 1) (pull sample (exactly true 1)) = false := ⟨rfl,rfl⟩

theorem replaced :
    display sample 0 = display sample 2 ∧
    eval (active 0) (atom false) = true ∧ eval (active 2) (atom false) = false :=
  ⟨rfl,rfl,rfl⟩

theorem stale :
    eval (active 2) (compile sample.project (rows sample 0) (member true)) = false ∧
    eval (active 2) (pull sample (member true)) = true := ⟨rfl,rfl⟩

-- Changes 0 and 2 tie. A cheaper change displays two copies and fails.
def qualifies (x : Nat) := eval (active x) (pull sample (exactly true 1))

def price (x : Nat) := if x = 1 then 0 else 1

theorem ties :
    Best (fun _ => True) price qualifies 0 ∧ Best (fun _ => True) price qualifies 2 ∧
      ¬Best (fun _ => True) price qualifies 1 := by
  have bound (x : Nat) (_ : True) (h : qualifies x = true) : 1 ≤ price x := by
    unfold price
    split
    · rename_i e; subst x; cases h
    · exact Nat.le.refl
  exact ⟨⟨trivial,rfl,bound⟩,⟨trivial,rfl,bound⟩,fun h => by cases h.2.1⟩

end Controls

#print axioms expansion
#print axioms pullback
#print axioms simplify
#print axioms constant
#print axioms uniqueRows
#print axioms witness
#print axioms containsIff
#print axioms membership
#print axioms fibers
#print axioms multiplicity
#print axioms preservation
#print axioms cheapest
#print axioms reorder
#print axioms bag
#print axioms Controls.duplicates
#print axioms Controls.replaced
#print axioms Controls.stale
#print axioms Controls.ties

end Lion.Focus
