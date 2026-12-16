import Bounds

namespace Lion.Witness

variable {I X K : Type}

-- Occurrences may repeat. Only the membership observation is used below.
private theorem anyTrue (xs : List X) (p : X → Bool) :
    xs.any p = true ↔ ∃ x ∈ xs, p x = true := by
  induction xs with
  | nil => exact ⟨fun h => False.elim (Bool.noConfusion h),fun ⟨_,m,_⟩ => by cases m⟩
  | cons x xs ih =>
    rw [List.any_cons]
    cases e : p x with
    | true => exact ⟨fun _ => ⟨x,.head _,e⟩,fun _ => rfl⟩
    | false =>
      constructor
      · intro h
        obtain ⟨y,m,yes⟩ := ih.mp h
        exact ⟨y,.tail _ m,yes⟩
      · rintro ⟨y,m,yes⟩
        cases m with
        | head => rw [e] at yes; cases yes
        | tail _ h => exact ih.mpr ⟨_,h,yes⟩

private theorem allTrue (xs : List X) (p : X → Bool) :
    xs.all p = true ↔ ∀ x ∈ xs, p x = true := by
  induction xs with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => rfl⟩
  | cons x xs ih =>
    rw [List.all_cons]
    constructor
    · intro h y m
      cases e : p x with
      | false => rw [e] at h; cases h
      | true =>
        rw [e] at h
        cases m with
        | head => exact e
        | tail _ h' => exact ih.mp h _ h'
    · intro h
      rw [h x (.head _)]
      exact ih.mpr (fun y m => h y (.tail _ m))

def keep (p : X → Bool) : List X → List X
  | [] => []
  | x :: xs => if p x then x :: keep p xs else keep p xs

theorem kept (p : X → Bool) (xs : List X) (x : X) :
    x ∈ keep p xs ↔ x ∈ xs ∧ p x = true := by
  induction xs with
  | nil => exact ⟨fun h => (by cases h),fun h => h.1⟩
  | cons y xs ih =>
    rw [keep]
    split
    · rename_i yes
      constructor
      · intro m
        cases m with
        | head => exact ⟨.head _,yes⟩
        | tail _ h => exact ⟨.tail _ (ih.mp h).1,(ih.mp h).2⟩
      · rintro ⟨m,ok⟩
        cases m with
        | head => exact .head _
        | tail _ h => exact .tail _ (ih.mpr ⟨h,ok⟩)
    · rename_i no
      constructor
      · exact fun h => ⟨.tail _ (ih.mp h).1,(ih.mp h).2⟩
      · rintro ⟨m,ok⟩
        cases m with
        | head => exact False.elim (no ok)
        | tail _ h => exact ih.mpr ⟨h,ok⟩

/- A question depends monotonically on the supplied parts. This follows
   from ordinary monotonicity when the list contains every index. The same
   x supplies every bit of an assignment. A source can overproduce. -/
def Increasing (parts : List I) (f : (I → Bool) → Bool) :=
  ∀ a b, (∀ i ∈ parts, a i = true → b i = true) → f a = true → f b = true

theorem inventory (parts : List I) (all : ∀ i, i ∈ parts) (f : (I → Bool) → Bool)
    (mono : ∀ a b, (∀ i, a i = true → b i = true) → f a = true → f b = true) :
    Increasing parts f :=
  fun a b h => mono a b (fun i => h i (all i))

def collect (use : I → Bool) (src : I → List X) : List I → List X
  | [] => []
  | i :: is => if use i then src i ++ collect use src is else collect use src is

def Complete (parts : List I) (use : I → Bool) (p : X → I → Bool) (src : I → List X) :=
  ∀ i ∈ parts, use i = true → ∀ x, p x i = true → x ∈ src i

def solve (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool)
    (p : X → I → Bool) (src : I → List X) :=
  keep (fun x => f (p x)) (collect use src parts)

def Exact (X : Type) (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool) :=
  ∀ (p : X → I → Bool) src, Complete parts use p src →
    ∀ x, x ∈ solve parts f use p src ↔ f (p x) = true

def uncovered (use : I → Bool) (i : I) := !use i

private theorem collected (parts : List I) (use : I → Bool) (src : I → List X)
    (x : X) (i : I) (m : i ∈ parts) (on : use i = true) (h : x ∈ src i) :
    x ∈ collect use src parts := by
  induction m with
  | head => rw [collect, if_pos on]; exact List.mem_append_left _ h
  | tail j _ ih =>
    rw [collect]
    split
    · exact List.mem_append_right _ ih
    · exact ih

theorem sufficient (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool)
    (mono : Increasing parts f) (cut : f (uncovered use) = false) : Exact X parts f use := by
  intro p src cover x
  apply (kept _ _ _).trans
  refine ⟨fun h => h.2,fun yes => ⟨?_,yes⟩⟩
  cases e : parts.any (fun i => use i && p x i) with
  | true =>
    obtain ⟨i,m,hit⟩ := (anyTrue _ _).mp e
    cases on : use i with
    | false => rw [on] at hit; cases hit
    | true =>
      rw [on] at hit
      exact collected parts use src x i m on (cover i m on x hit)
  | false =>
    apply False.elim
    apply Bool.noConfusion (cut.symm.trans (mono (p x) _ _ yes))
    intro i m hi
    unfold uncovered
    cases on : use i with
    | false => rfl
    | true =>
      have bad := (anyTrue _ (fun i => use i && p x i)).mpr
        (show ∃ j ∈ parts, (use j && p x j) = true from ⟨i,m,by rw [on,hi]; rfl⟩)
      rw [e] at bad
      cases bad

-- The converse needs one candidate and no monotonicity. Make precisely
-- the uncovered bits true, then every selected source may be empty.
theorem necessary (x : X) (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool)
    (exactness : Exact X parts f use) : f (uncovered use) = false := by
  have empty : collect use (fun _ => ([] : List X)) parts = [] := by
    clear exactness
    induction parts with
    | nil => rfl
    | cons i is ih => rw [collect, ih]; split <;> rfl
  have ok : Complete parts use (fun _ : X => uncovered use) (fun _ => []) := by
    intro i _ on _ h
    change (!use i) = true at h
    rw [on] at h
    cases h
  apply Bool.eq_false_iff.mpr
  intro pass
  have m := (exactness _ _ ok x).mpr pass
  rw [solve,empty] at m
  cases m

theorem criterion (x : X) (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool)
    (mono : Increasing parts f) : Exact X parts f use ↔ f (uncovered use) = false :=
  ⟨necessary x _ _ _,sufficient _ _ _ mono⟩

theorem conjunction (x : X) (parts : List I) (use : I → Bool) :
    Exact X parts parts.all use ↔ ∃ i ∈ parts, use i = true := by
  have mono : Increasing parts parts.all :=
    fun a b sub h => (allTrue parts b).mpr (fun i m => sub i m ((allTrue _ _).mp h i m))
  apply (criterion x parts _ use mono).trans
  constructor
  · intro cut
    apply (anyTrue parts use).mp
    cases e : parts.any use with
    | true => rfl
    | false =>
      apply False.elim
      apply Bool.noConfusion (cut.symm.trans ((allTrue _ _).mpr _))
      intro i m
      unfold uncovered
      cases h : use i with
      | false => rfl
      | true => exact Bool.noConfusion (e.symm.trans ((anyTrue _ _).mpr ⟨i,m,h⟩))
  · rintro ⟨i,m,on⟩
    apply Bool.eq_false_iff.mpr
    intro all
    have h := (allTrue _ _).mp all i m
    unfold uncovered at h
    rw [on] at h
    cases h

theorem disjunction (x : X) (parts : List I) (use : I → Bool) :
    Exact X parts parts.any use ↔ ∀ i ∈ parts, use i = true := by
  have mono : Increasing parts parts.any := by
    intro a b sub h
    obtain ⟨i,m,on⟩ := (anyTrue _ _).mp h
    exact (anyTrue _ _).mpr ⟨i,m,sub i m on⟩
  apply (criterion x parts _ use mono).trans
  constructor
  · intro cut i m
    cases h : use i with
    | true => rfl
    | false =>
      apply Bool.noConfusion (cut.symm.trans ((anyTrue _ _).mpr ⟨i,m,?_⟩))
      unfold uncovered
      rw [h]
      rfl
  · intro all
    apply Bool.eq_false_iff.mpr
    intro h
    obtain ⟨i,m,hit⟩ := (anyTrue _ _).mp h
    unfold uncovered at hit
    rw [all i m] at hit
    cases hit

theorem emptyParts (x : X) (use : I → Bool) :
    ¬ Exact X [] [].all use ∧ Exact X [] [].any use := by
  constructor
  · intro h
    obtain ⟨_,m,_⟩ := (conjunction x _ _).mp h
    cases m
  · exact (disjunction x _ _).mpr (fun _ m => by cases m)

theorem noSharedWitness :
    (∀ i : Bool, ∃ x : Bool, (x == i) = true) ∧
    ¬∃ x : Bool, [false,true].all (fun i => x == i) = true := by
  constructor
  · exact fun i => ⟨i, by cases i <;> rfl⟩
  · rintro ⟨x,h⟩
    cases x <;> cases h

/- Equal keys need not mean equal candidates. Retain the first occurrence
   of each key. No cost, effect, enumeration order or count law is implied. -/
variable (key : X → K) [DecidableEq K]

def first : List X → List X
  | [] => []
  | x :: xs => x :: keep (fun y => decide (key x ≠ key y)) (first xs)

def Stable (p : X → Bool) := ∀ x y, key x = key y → p x = p y

def Covers (p : X → Bool) (xs : List X) :=
  ∀ x, p x = true → ∃ y ∈ xs, key y = key x

private theorem keepPairwise (p : X → Bool) {r : X → X → Prop}
    {xs : List X} (h : xs.Pairwise r) : (keep p xs).Pairwise r := by
  induction h with
  | nil => exact .nil
  | cons all _ ih =>
    rw [keep]
    split
    · exact .cons (fun y m => all y ((kept _ _ _).mp m).1) ih
    · exact ih

theorem unique (xs : List X) :
    (first key xs).Pairwise (fun x y => key x ≠ key y) := by
  induction xs with
  | nil => exact .nil
  | cons x xs ih =>
    rw [first]
    exact .cons (fun y m => of_decide_eq_true ((kept _ _ _).mp m).2) (keepPairwise _ ih)

theorem representative (xs : List X) (x : X) :
    x ∈ xs → ∃ y ∈ first key xs, key y = key x := by
  induction xs with
  | nil => intro h; cases h
  | cons z xs ih =>
    intro h
    by_cases e : key z = key x
    · exact ⟨z,.head _,e⟩
    · cases h with
      | head => exact False.elim (e rfl)
      | tail _ m =>
        obtain ⟨y,mem,eq⟩ := ih m
        have ne : key z ≠ key y := fun zy => e (zy.trans eq)
        exact ⟨y,.tail _ ((kept _ _ _).mpr ⟨mem,decide_eq_true ne⟩),eq⟩

theorem retained (xs : List X) (x : X) : x ∈ first key xs → x ∈ xs := by
  induction xs with
  | nil => exact id
  | cons z xs ih =>
    rw [first]
    intro h
    cases h with
    | head => exact .head _
    | tail _ m => exact .tail _ (ih ((kept _ _ _).mp m).1)

theorem covered (p : X → Bool) (xs : List X) (h : Covers key p xs) :
    Covers key p (first key xs) := by
  intro x yes
  obtain ⟨y,m,e⟩ := h x yes
  obtain ⟨z,n,f⟩ := representative key xs y m
  exact ⟨z,n,f.trans e⟩

theorem membership (p : X → Bool) (xs : List X) (h : Covers key p xs)
    (s : Stable key p) (x : X) :
    (∃ y ∈ keep p (first key xs), key y = key x) ↔ p x = true := by
  constructor
  · rintro ⟨y,m,e⟩
    exact (s x y e.symm).trans ((kept _ _ _).mp m).2
  · intro ok
    obtain ⟨y,m,e⟩ := covered key p xs h x ok
    exact ⟨y,(kept _ _ _).mpr ⟨m,(s _ _ e).trans ok⟩,e⟩

-- Invariance is necessary if the same test must work for every input
-- list. For one fixed list an unstable test might happen to be preserved.
theorem observers (p : X → Bool) :
    Stable key p ↔ ∀ xs, (first key xs).any p = xs.any p := by
  constructor
  · intro stable xs
    have iffAny : (first key xs).any p = true ↔ xs.any p = true := by
      constructor
      · intro h
        obtain ⟨x,m,yes⟩ := (anyTrue _ _).mp h
        exact (anyTrue _ _).mpr ⟨x,retained key xs x m,yes⟩
      · intro h
        obtain ⟨x,m,yes⟩ := (anyTrue _ _).mp h
        obtain ⟨y,n,e⟩ := representative key xs x m
        exact (anyTrue _ _).mpr ⟨y,n,(stable y x e).trans yes⟩
    cases e : (first key xs).any p with
    | true => exact (iffAny.mp e).symm
    | false => exact (Bool.eq_false_iff.mpr
        (fun yes => Bool.noConfusion (e.symm.trans (iffAny.mpr yes)))).symm
  · intro preserved
    have one (x y : X) (e : key x = key y) (yes : p y = true) : p x = true := by
      have same : first key [x,y] = [x] := by
        rw [first,first,first]
        change x :: keep _ [y] = [x]
        rw [keep,if_neg (fun bad => (of_decide_eq_true (p := key x ≠ key y) bad) e)]
        rfl
      have hit := (anyTrue [x,y] p).mpr ⟨y,.tail _ (.head _),yes⟩
      rw [← preserved,same] at hit
      obtain ⟨z,m,h⟩ := (anyTrue _ _).mp hit
      cases m with
      | head => exact h
      | tail _ m => cases m
    intro x y e
    cases hx : p x with
    | true => exact (one y x e.symm hx).symm
    | false =>
      cases hy : p y with
      | false => rfl
      | true => exact Bool.noConfusion (hx.symm.trans (one x y e hy))

def counter (p q : X → Bool) (x : X) := p x && !q x

def included (p q : X → Bool) (xs : List X) := !xs.any (counter p q)

omit [DecidableEq K] in
theorem compatible (p q : X → Bool) (sp : Stable key p) (sq : Stable key q) :
    Stable key (counter p q) := by
  intro x y e
  unfold counter
  rw [sp x y e,sq x y e]

-- Only counterexamples require cover and key invariance.
theorem inclusion (p q : X → Bool) (xs : List X)
    (h : Covers key (counter p q) xs) (s : Stable key (counter p q)) :
    included p q (first key xs) = true ↔ ∀ x, p x = true → q x = true := by
  unfold included
  constructor
  · intro ok x yes
    cases e : q x with
    | true => rfl
    | false =>
      have fail : counter p q x = true := by unfold counter; rw [yes,e]; rfl
      obtain ⟨y,m,eq⟩ := covered key _ _ h x fail
      have found := (anyTrue _ _).mpr ⟨y,m,(s _ _ eq).trans fail⟩
      rw [found] at ok
      cases ok
  · intro sub
    cases e : (first key xs).any (counter p q) with
    | false => rfl
    | true =>
      obtain ⟨x,_,hit⟩ := (anyTrue _ _).mp e
      unfold counter at hit
      cases yes : p x with
      | false => rw [yes] at hit; cases hit
      | true => rw [yes,sub x yes] at hit; cases hit

/- GF.BOUNDS checks the same obligation at a stable, total assignment.
   The two atom names at a given candidate denote source and destination. -/
def atoms (p q : X → Bool) (a : X × Bool) := if a.2 then q a.1 else p a.1

def query (p q : X → Bool) (xs : List X) :=
  Bounds.run (Bounds.stable (fun a => Bounds.total (atoms p q a)))
    (Bounds.obligation (fun x => .atom (x,false)) (fun x => .atom (x,true)) xs)
    .lower true false

theorem sameQuery (p q : X → Bool) (xs : List X) :
    query p q xs = included p q xs := by
  unfold query included
  rw [Bounds.sameObligation, Bounds.composition, Bounds.finiteAll]
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rw [List.all_cons, List.any_cons, Bounds.symbolic]
    change (if ((!p x || q x) && _) then true else false) =
      (!((p x && !q x) || xs.any (counter p q)))
    cases p x <;> cases q x <;> first | exact ih | rfl

theorem solveInclusion (parts : List I) (f : (I → Bool) → Bool) (use : I → Bool)
    (mono : Increasing parts f) (cut : f (uncovered use) = false)
    (p : X → I → Bool) (src : I → List X) (sources : Complete parts use p src)
    (q : X → Bool) (s : Stable key (counter (fun x => f (p x)) q)) :
    query (fun x => f (p x)) q (first key (solve parts f use p src)) = true ↔
      ∀ x, f (p x) = true → q x = true := by
  rw [sameQuery]
  apply inclusion key _ _ _ _ s
  intro x h
  refine ⟨x,(sufficient _ _ _ mono cut p src sources x).mpr ?_,rfl⟩
  change (f (p x) && !q x) = true at h
  cases e : f (p x) with
  | false => rw [e] at h; cases h
  | true => rfl

-- An observer of a hidden distinction can lose the failing witness.
def flat : Bool → Unit := fun _ => ()

theorem hidden :
    included (fun _ => true) id [true,false] = false ∧
    included (fun _ => true) id (first flat [true,false]) = true ∧
    included (fun _ => true) id (first flat [false,true]) = false ∧
    ¬Stable flat (counter (fun _ => true) id) :=
  ⟨rfl,rfl,rfl,fun h => Bool.noConfusion (h true false rfl)⟩

#print axioms kept
#print axioms inventory
#print axioms sufficient
#print axioms necessary
#print axioms criterion
#print axioms conjunction
#print axioms disjunction
#print axioms emptyParts
#print axioms noSharedWitness
#print axioms unique
#print axioms representative
#print axioms retained
#print axioms covered
#print axioms membership
#print axioms observers
#print axioms compatible
#print axioms inclusion
#print axioms sameQuery
#print axioms solveInclusion
#print axioms hidden

end Lion.Witness
