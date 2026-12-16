import Std

/- GF.WIRING. A Boolean example is a ground row, labelled by the target.
   The hypotheses are exactly the equality partitions on these positions.
   Block names, output order, hidden positions and work are not inferred. -/
namespace Lion.Teaching

structure Partition (I : Type) where
  same : I → I → Prop
  check : DecidableRel same
  refl : ∀ i, same i i
  symm : ∀ {i j}, same i j → same j i
  link : ∀ {i j k}, same i j → same j k → same i k

variable {I : Type}
abbrev Row (I : Type) := I → Bool

instance (p : Partition I) (i j : I) : Decidable (p.same i j) := p.check i j

def Accept (p : Partition I) (x : Row I) :=
  ∀ i j, p.same i j → x i = x j

def Teaches (p : Partition I) (tests : List (Row I)) :=
  ∀ q : Partition I, (∀ x ∈ tests, Accept p x ↔ Accept q x) →
    ∀ i j, p.same i j ↔ q.same i j

def Separates (p : Partition I) (tests : List (Row I)) :=
  ∀ i j, ¬p.same i j → ∃ x ∈ tests, Accept p x ∧ x i ≠ x j

-- The row is constant on every other block. Inside a's block its two
-- fibres must be exactly the proposed cut, with either Boolean orientation.
def Isolates (p : Partition I) (a : I) (cut x : Row I) :=
  ∀ i j, p.same i j → (x i = x j ↔ (p.same a i → cut i = cut j))

def Splits (p : Partition I) (tests : List (Row I)) :=
  ∀ a b, p.same a b → ∀ cut : Row I, cut a ≠ cut b →
    ∃ x ∈ tests, Isolates p a cut x

variable {p q : Partition I} {tests : List (Row I)} {a b : I} {cut x : Row I}

-- Positive examples alone reconstruct a block signature when the
-- accepted subfamily is given. Identifying its status needs negatives.
theorem signature (pos : Separates p tests) (i j : I) :
    p.same i j ↔ ∀ y ∈ tests, Accept p y → y i = y j := by
  refine ⟨fun h _ _ ok => ok i j h, ?_⟩
  intro agree
  by_cases h : p.same i j
  · exact h
  · obtain ⟨y,seen,ok,diff⟩ := pos i j h
    exact False.elim (diff (agree y seen ok))

theorem rejected (same : p.same a b) (diff : cut a ≠ cut b)
    (isolated : Isolates p a cut x) : ¬Accept p x :=
  fun hit => diff ((isolated a b same).mp (hit a b same) (p.refl a))

-- A negative example cannot pay for two different unordered cuts.
theorem singleCut (same : p.same a b) (diff : cut a ≠ cut b)
    (first : Isolates p a cut x) {c : I} {other : Row I}
    (second : Isolates p c other x) :
    p.same c a ∧ ∀ i j, p.same a i → p.same a j →
      (cut i = cut j ↔ other i = other j) := by
  have ca : p.same c a := by
    by_cases h : p.same c a
    · exact h
    · have eq := (second a b same).mpr (fun bad => False.elim (h bad))
      exact False.elim (diff ((first a b same).mp eq (p.refl a)))
  refine ⟨ca, ?_⟩
  intro i j hi hj
  have ij := p.link (p.symm hi) hj
  exact ⟨fun h => (second i j ij).mp ((first i j ij).mpr (fun _ => h)) (p.link ca hi),
         fun h => (first i j ij).mp ((second i j ij).mpr (fun _ => h)) hi⟩

-- Positive signatures exclude all accidental identifications. Then a
-- remaining rival breaks a target block. Use one of its own classes to cut.
theorem sufficient (pos : Separates p tests) (neg : Splits p tests) :
    Teaches p tests := by
  intro q agrees
  have sub : ∀ i j, q.same i j → p.same i j := by
    intro i j h
    by_cases yes : p.same i j
    · exact yes
    · obtain ⟨x,seen,ok,apart⟩ := pos i j yes
      exact False.elim (apart ((agrees x seen).mp ok i j h))
  intro a b
  refine ⟨?_, sub a b⟩
  intro ab
  by_cases h : q.same a b
  · exact h
  · let side := fun i => decide (q.same a i)
    have apart : side a ≠ side b := by
      unfold side
      rw [decide_eq_true (q.refl a), decide_eq_false h]
      exact Bool.noConfusion
    obtain ⟨x,seen,iso⟩ := neg a b ab side apart
    have hit : Accept q x := by
      intro i j ij
      apply (iso i j (sub i j ij)).mpr
      intro _
      unfold side
      by_cases ai : q.same a i
      · rw [decide_eq_true ai, decide_eq_true (q.link ai ij)]
      · have aj : ¬q.same a j := fun hj => ai (q.link hj (q.symm ij))
        rw [decide_eq_false ai, decide_eq_false aj]
    exact False.elim (rejected ab apart iso ((agrees x seen).mpr hit))

-- Two explicit rivals, merging a pair of classes or splitting exactly one.
def merge (p : Partition I) (a b : I) : Partition I where
  same i j := p.same i j ∨
    ((p.same a i ∨ p.same b i) ∧ (p.same a j ∨ p.same b j))
  check := fun _ _ => inferInstance
  refl i := .inl (p.refl i)
  symm h := h.elim (fun e => .inl (p.symm e)) (fun s => .inr ⟨s.2,s.1⟩)
  link := by
    intro i j k left right
    cases left with
    | inl ij =>
      cases right with
      | inl jk => exact .inl (p.link ij jk)
      | inr jk =>
        exact .inr ⟨jk.1.imp (fun e => p.link e (p.symm ij))
          (fun e => p.link e (p.symm ij)),jk.2⟩
    | inr ij =>
      cases right with
      | inl jk => exact .inr ⟨ij.1,ij.2.imp (fun e => p.link e jk) (fun e => p.link e jk)⟩
      | inr jk => exact .inr ⟨ij.1,jk.2⟩

theorem acceptsMerge (ok : Accept p x) (eq : x a = x b) :
    Accept (merge p a b) x := by
  have equal : ∀ i, p.same a i ∨ p.same b i → x a = x i := by
    intro i hit
    exact hit.elim (ok a i) (fun h => eq.trans (ok b i h))
  intro i j ij
  exact ij.elim (ok i j) (fun h => (equal i h.1).symm.trans (equal j h.2))

def divide (p : Partition I) (a : I) (cut : Row I) : Partition I where
  same i j := p.same i j ∧ (p.same a i → cut i = cut j)
  check := fun _ _ => inferInstance
  refl i := ⟨p.refl i,fun _ => rfl⟩
  symm h := ⟨p.symm h.1, fun e => (h.2 (p.link e (p.symm h.1))).symm⟩
  link h k := ⟨p.link h.1 k.1, fun e => (h.2 e).trans (k.2 (p.link e h.1))⟩

private theorem twoSides {l r : Bool} (diff : l ≠ r) (v : Bool) :
    v = l ∨ v = r := by
  cases l <;> cases r <;> cases v <;>
    first | exact .inl rfl | exact .inr rfl | exact False.elim (diff rfl)

-- If a row constant on each side fails the original partition, the two
-- sides must differ. This argument uses exactly two sides, not their names.
theorem isolated (ok : Accept (divide p a cut) x) (bad : ¬Accept p x) :
    Isolates p a cut x := by
  intro i j ij
  refine ⟨?_, fun f => ok i j ⟨ij,f⟩⟩
  intro eq ai
  by_cases diff : cut i = cut j
  · exact diff
  · have flat : ∀ k, p.same a k → x i = x k := by
      intro k ak
      cases twoSides diff (cut k) with
      | inl ki => exact ok i k ⟨p.link (p.symm ai) ak,fun _ => ki.symm⟩
      | inr kj => exact eq.trans (ok j k ⟨p.link (p.symm (p.link ai ij)) ak,fun _ => kj.symm⟩)
    apply False.elim
    apply bad
    intro k l kl
    by_cases ak : p.same a k
    · exact (flat k ak).symm.trans (flat l (p.link ak kl))
    · exact ok k l ⟨kl,fun h => False.elim (ak h)⟩

-- A complete Boolean table really can supply both kinds of test.
-- Extensional coverage is sufficient, without equality of functions.
def bit (p : Partition I) (a i : I) := decide (p.same a i)

def isolate (p : Partition I) (a : I) (cut : Row I) (i : I) :=
  if p.same a i then cut i else false

theorem full (cover : ∀ y : Row I, ∃ z ∈ tests, ∀ i, z i = y i) :
    Teaches p tests := by
  apply sufficient
  · intro a b apart
    obtain ⟨y,seen,h⟩ := cover (bit p a)
    refine ⟨y,seen,?_,?_⟩
    · intro i j ij
      rw [h i, h j, bit, bit]
      by_cases ai : p.same a i
      · rw [decide_eq_true ai, decide_eq_true (p.link ai ij)]
      · have aj : ¬p.same a j := fun hj => ai (p.link hj (p.symm ij))
        rw [decide_eq_false ai, decide_eq_false aj]
    · rw [h a,h b,bit,bit,decide_eq_true (p.refl a),decide_eq_false apart]
      exact Bool.noConfusion
  · intro a b _ side _
    obtain ⟨y,seen,h⟩ := cover (isolate p a side)
    refine ⟨y,seen,?_⟩
    intro i j ij
    rw [h i,h j,isolate,isolate]
    by_cases ai : p.same a i
    · rw [if_pos ai, if_pos (p.link ai ij)]
      exact ⟨fun e _ => e,fun f => f ai⟩
    · have aj : ¬p.same a j := fun hj => ai (p.link hj (p.symm ij))
      rw [if_neg ai, if_neg aj]
      exact ⟨fun _ v => False.elim (ai v),fun _ => rfl⟩

-- Any complete position listing suffices, even with repetitions. Only
-- extraction of a distinguishing example from uniqueness needs this.
variable (positions : List I) (all : ∀ i, i ∈ positions)

private def verdict (p : Partition I) (x : Row I) : Decidable (Accept p x) :=
  decidable_of_iff (∀ i ∈ positions, ∀ j ∈ positions, p.same i j → x i = x j)
    ⟨fun h i j => h i (all i) j (all j),fun h i _ j _ => h i j⟩

include all

private theorem witness (finer coarser : Partition I)
    (sub : ∀ i j, finer.same i j → coarser.same i j)
    (exclude : (∀ x ∈ tests, Accept finer x ↔ Accept coarser x) → False) :
    ∃ x ∈ tests, Accept finer x ∧ ¬Accept coarser x := by
  letI f := verdict positions all finer
  letI c := verdict positions all coarser
  apply Decidable.byContradiction
  intro none
  apply exclude
  intro x seen
  constructor
  · intro ok
    exact Decidable.byContradiction (fun bad => none ⟨x,seen,ok,bad⟩)
  · exact fun h i j ij => h i j (sub i j ij)

theorem necessaryPositive (id : Teaches p tests) : Separates p tests := by
  intro a b apart
  let q := merge p a b
  have joined : q.same a b := Or.inr ⟨.inl (p.refl a),.inr (p.refl b)⟩
  obtain ⟨x,seen,ok,bad⟩ := witness positions all (tests := tests) p q
    (fun _ _ h => Or.inl h) (fun same => apart ((id q same a b).mpr joined))
  exact ⟨x,seen,ok,fun eq => bad (acceptsMerge ok eq)⟩

theorem necessaryNegative (id : Teaches p tests) : Splits p tests := by
  intro a b ab cut diff
  let q := divide p a cut
  have apart : ¬q.same a b := fun h => diff (h.2 (p.refl a))
  obtain ⟨x,seen,ok,bad⟩ := witness positions all (tests := tests) q p
    (fun _ _ h => h.1)
    (fun same => apart ((id q (fun y hy => (same y hy).symm) a b).mp ab))
  exact ⟨x,seen,isolated ok bad⟩

theorem criterion : Teaches p tests ↔ Separates p tests ∧ Splits p tests :=
  ⟨fun h => ⟨necessaryPositive positions all h,necessaryNegative positions all h⟩,
   fun h => sufficient h.1 h.2⟩

#print axioms signature
#print axioms rejected
#print axioms singleCut
#print axioms sufficient
#print axioms merge
#print axioms acceptsMerge
#print axioms divide
#print axioms isolated
#print axioms full
#print axioms necessaryPositive
#print axioms necessaryNegative
#print axioms criterion

end Lion.Teaching
