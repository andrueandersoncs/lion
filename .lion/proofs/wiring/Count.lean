/- GF.WIRING. Each column names an equality class. A partial function from
   classes to values represents consistent prebindings, including constants.
   Ground equality is decidable. Tables are finite ordered bags. -/
namespace Lion.Wiring

variable {n : Nat} {N A : Type} [DecidableEq N] [DecidableEq A]
  (name : Fin n → N) (known : N → Option A)

abbrev Row (n : Nat) (A : Type) := Fin n → A

-- The direct check tests *all* pairs, including those with a supplied value.
def anchored (r : Row n A) : Prop :=
  ∀ i, (known (name i)).getD (r i) = r i

def matchesRow (r : Row n A) : Prop :=
  anchored name known r ∧ ∀ i j, name i = name j → r i = r j

def residual (r : Row n A) : Prop :=
  ∀ i j, name i = name j → known (name i) = none → r i = r j

def linear : Prop :=
  ∀ i j, name i = name j → known (name i) = none → i = j

instance (r : Row n A) : Decidable (anchored name known r) := by
  unfold anchored
  infer_instance

instance (r : Row n A) : Decidable (matchesRow name known r) := by
  unfold matchesRow
  infer_instance

instance (r : Row n A) : Decidable (residual name known r) := by
  unfold residual
  infer_instance

omit [DecidableEq N] [DecidableEq A] in
theorem factor (r : Row n A) :
    matchesRow name known r ↔ anchored name known r ∧ residual name known r := by
  constructor
  · exact fun h => ⟨h.1, fun i j e _ => h.2 i j e⟩
  · rintro ⟨a, h⟩
    refine ⟨a, fun i j e => ?_⟩
    cases k : known (name i) with
    | none => exact h i j e k
    | some v =>
      have pi := a i
      have pj := a j
      rw [k] at pi
      rw [← e, k] at pj
      exact pi.symm.trans pj

def keep {T : Type} (p : T → Prop) [DecidablePred p] : List T → List T
  | [] => []
  | r :: rs => if p r then r :: keep p rs else keep p rs

def bucket (db : List (Row n A)) := keep (anchored name known) db

def indexed (db : List (Row n A)) := keep (residual name known) (bucket name known db)

def direct (db : List (Row n A)) := keep (matchesRow name known) db

-- Multiplicities and the order of all surviving occurrences agree.
theorem ordered (db : List (Row n A)) : indexed name known db = direct name known db := by
  unfold indexed bucket direct
  induction db with
  | nil => rfl
  | cons r rs ih =>
    rw [keep, keep.eq_2 (matchesRow name known)]
    by_cases a : anchored name known r
    · rw [if_pos a, keep.eq_2 (residual name known), ih]
      by_cases h : residual name known r
      · rw [if_pos h, if_pos ((factor name known r).mpr ⟨a,h⟩)]
      · rw [if_neg h, if_neg (fun m => h ((factor name known r).mp m).2)]
    · rw [if_neg a, ih, if_neg (fun m => a m.1)]

theorem hit {T : Type} (p : T → Prop) [DecidablePred p] (xs : List T) :
    (keep p xs).length ≠ 0 ↔ ∃ x, x ∈ xs ∧ p x := by
  induction xs with
  | nil =>
    constructor
    · exact fun h => False.elim (h rfl)
    · rintro ⟨_, m, _⟩
      cases m
  | cons r rs ih =>
    rw [keep]
    by_cases h : p r
    · rw [if_pos h]
      exact ⟨fun _ => ⟨r,.head _,h⟩,fun _ z => Nat.noConfusion z⟩
    · rw [if_neg h]
      constructor
      · intro ne
        obtain ⟨x,m,q⟩ := ih.mp ne
        exact ⟨x,.tail _ m,q⟩
      · rintro ⟨x,m,q⟩
        cases m with
        | head => exact False.elim (h q)
        | tail _ m => exact ih.mpr ⟨x,m,q⟩

def absent (db : List (Row n A)) : Prop := ¬ ∃ r, r ∈ db ∧ matchesRow name known r

theorem search (db : List (Row n A)) :
    (indexed name known db).length = 0 ↔ absent name known db := by
  rw [ordered]
  have h := hit (matchesRow name known) db
  constructor
  · exact fun z w => h.mpr w z
  · intro a
    by_cases z : (direct name known db).length = 0
    · exact z
    · exact False.elim (a (h.mp z))

def exactAt (db : List (Row n A)) : Prop :=
  (bucket name known db).length = 0 ↔ absent name known db

-- A fixed nonempty bucket only needs one hit, even if other rows disagree.
theorem fixed (db : List (Row n A)) :
    exactAt name known db ↔
      ((bucket name known db).length ≠ 0 →
        ∃ r, r ∈ bucket name known db ∧ residual name known r) := by
  have h := hit (residual name known) (bucket name known db)
  constructor
  · exact fun e ne => h.mp (fun z => ne (e.mpr ((search name known db).mp z)))
  · intro useful
    constructor
    · intro z
      rintro ⟨r,m,q⟩
      exact (hit (anchored name known) db).mpr ⟨r,m,q.1⟩ z
    · intro a
      by_cases z : (bucket name known db).length = 0
      · exact z
      · exact False.elim (h.mpr (useful z) ((search name known db).mpr a))

theorem sufficient (one : linear name known) (db : List (Row n A)) :
    exactAt name known db := by
  apply (fixed name known db).mpr
  intro ne
  cases b : bucket name known db with
  | nil => rw [b] at ne; exact False.elim (ne rfl)
  | cons r rs => exact ⟨r,.head _,fun i j e k => congrArg r (one i j e k)⟩

-- Separate two occurrences using a single row in a single bucket.
def probe (i : Fin n) (a b : A) (k : Fin n) :=
  (known (name k)).getD (if k = i then a else b)

omit [DecidableEq N] in
theorem oneCount (i : Fin n) (a b : A) :
    (bucket name known [probe name known i a b]).length = 1 := by
  have h : anchored name known (probe name known i a b) := by
    intro k
    unfold probe
    cases known (name k) <;> rfl
  unfold bucket
  rw [keep, if_pos h]
  rfl

omit [DecidableEq N] [DecidableEq A] in
theorem different (a b : A) (ab : a ≠ b) (i j : Fin n)
    (ij : i ≠ j) (same : name i = name j) (free : known (name i) = none) :
    absent name known [probe name known i a b] ∧
    ¬ absent name known [probe name known i a a] := by
  constructor
  · rintro ⟨r,m,q⟩
    cases m with
    | tail _ m => cases m
    | head =>
      have e := q.2 i j same
      unfold probe at e
      rw [← same, free, if_pos rfl, if_neg (Ne.symm ij)] at e
      exact ab e
  · intro noneFound
    apply noneFound
    refine ⟨_,.head _,?_,?_⟩
    · intro k
      unfold probe
      cases known (name k) <;> rfl
    · intro k l e
      unfold probe
      rw [e, ite_self, ite_self]

-- Even an arbitrary decision on the bucket count must separate those rows.
omit [DecidableEq N] in
theorem necessary (a b : A) (ab : a ≠ b) (answer : Nat → Prop)
    (ok : ∀ db, answer (bucket name known db).length ↔ absent name known db) :
    linear name known := by
  intro i j e k
  by_cases ij : i = j
  · exact ij
  · have d := different name known a b ab i j ij e k
    have yes := (ok _).mpr d.1
    rw [oneCount, ← oneCount name known i a a] at yes
    exact False.elim (d.2 ((ok _).mp yes))

theorem uniform (a b : A) (ab : a ≠ b) :
    (∀ db, exactAt name known db) ↔ linear name known :=
  ⟨necessary name known a b ab (fun count => count = 0), sufficient name known⟩

#print axioms factor
#print axioms ordered
#print axioms hit
#print axioms search
#print axioms fixed
#print axioms sufficient
#print axioms oneCount
#print axioms different
#print axioms necessary
#print axioms uniform
end Lion.Wiring
