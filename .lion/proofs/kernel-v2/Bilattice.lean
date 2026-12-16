import Core

/- KERNEL.P1 (Bilattice). Four-valued epistemic truth and precision bilattice
   (lo, hi) unifying three-valued Well-Founded Semantics, live typed holes,
   and non-monotonic proof blocking over Lion.Tree.
   Every theorem here is constructive (zero classical choice axioms). -/
namespace Lion.KernelV2.Bilattice

open Lion

-- Four-valued truth/knowledge bilattice over propositions.
-- lo = definitely true; hi = possibly true (not definitely false).
-- T = (True, True), F = (False, False), U (Unknown / Hole) = (False, True), C (Conflict) = (True, False).
structure Bel : Type where
  lo : Prop
  hi : Prop

namespace Bel

def T : Bel := ⟨True, True⟩
def F : Bel := ⟨False, False⟩
def U : Bel := ⟨False, True⟩
def C : Bel := ⟨True, False⟩

-- Consistent (3-valued Kleene / WFS / Typed-Hole) fragment: lo -> hi.
def Consistent (b : Bel) : Prop := b.lo → b.hi

-- Truth order (F <=_t U <=_t T).
def leT (a b : Bel) : Prop := (a.lo → b.lo) ∧ (a.hi → b.hi)

-- Knowledge / precision order (U <=_k T, U <=_k F, T <=_k C, F <=_k C).
def leK (a b : Bel) : Prop := (a.lo → b.lo) ∧ (b.hi → a.hi)

-- Bilattice logical connectives.
def neg (b : Bel) : Bel := ⟨¬b.hi, ¬b.lo⟩
def andB (a b : Bel) : Bel := ⟨a.lo ∧ b.lo, a.hi ∧ b.hi⟩
def orB (a b : Bel) : Bel := ⟨a.lo ∨ b.lo, a.hi ∨ b.hi⟩
def meetK (a b : Bel) : Bel := ⟨a.lo ∧ b.lo, a.hi ∨ b.hi⟩

-- Exact embedding of classical/two-valued propositions and Booleans.
def ofProp (P : Prop) : Bel := ⟨P, P⟩
def ofBool (b : Bool) : Bel := ⟨b = true, b = true⟩

-- Consistency preservation (100% constructive).
theorem consistent_T : Consistent T := fun _ => trivial
theorem consistent_F : Consistent F := fun h => h
theorem consistent_U : Consistent U := fun h => False.elim h
theorem not_consistent_C : ¬Consistent C := fun h => h trivial

theorem consistent_and {a b : Bel} (ha : Consistent a) (hb : Consistent b) :
    Consistent (andB a b) :=
  fun ⟨al, bl⟩ => ⟨ha al, hb bl⟩

theorem consistent_or {a b : Bel} (ha : Consistent a) (hb : Consistent b) :
    Consistent (orB a b) :=
  fun h => h.elim (fun al => Or.inl (ha al)) (fun bl => Or.inr (hb bl))

theorem consistent_neg {a : Bel} (ha : Consistent a) :
    Consistent (neg a) :=
  fun nhi al => nhi (ha al)

-- Unknown (Typed Hole / Undecided WFS atom) is least in the precision order <=_k.
theorem U_leastK (b : Bel) : leK U b :=
  ⟨fun h => False.elim h, fun _ => trivial⟩

-- Truth-order monotonicity and anti-monotonicity.
theorem andB_monoT {a a' b b' : Bel} (ha : leT a a') (hb : leT b b') :
    leT (andB a b) (andB a' b') :=
  ⟨fun ⟨x, y⟩ => ⟨ha.1 x, hb.1 y⟩, fun ⟨x, y⟩ => ⟨ha.2 x, hb.2 y⟩⟩

theorem orB_monoT {a a' b b' : Bel} (ha : leT a a') (hb : leT b b') :
    leT (orB a b) (orB a' b') :=
  ⟨fun h => h.elim (fun x => Or.inl (ha.1 x)) (fun y => Or.inr (hb.1 y)),
   fun h => h.elim (fun x => Or.inl (ha.2 x)) (fun y => Or.inr (hb.2 y))⟩

theorem neg_antiT {a b : Bel} (h : leT a b) : leT (neg b) (neg a) :=
  ⟨fun nbh ah => nbh (h.2 ah), fun nbl al => nbl (h.1 al)⟩

-- Precision-order (knowledge) monotonicity: ALL three connectives, INCLUDING negation,
-- are monotone in <=_k! This makes both 3-valued WFS and typed-hole propagation sound.
theorem andB_monoK {a a' b b' : Bel} (ha : leK a a') (hb : leK b b') :
    leK (andB a b) (andB a' b') :=
  ⟨fun ⟨x, y⟩ => ⟨ha.1 x, hb.1 y⟩, fun ⟨x, y⟩ => ⟨ha.2 x, hb.2 y⟩⟩

theorem orB_monoK {a a' b b' : Bel} (ha : leK a a') (hb : leK b b') :
    leK (orB a b) (orB a' b') :=
  ⟨fun h => h.elim (fun x => Or.inl (ha.1 x)) (fun y => Or.inr (hb.1 y)),
   fun h => h.elim (fun x => Or.inl (ha.2 x)) (fun y => Or.inr (hb.2 y))⟩

theorem neg_monoK {a b : Bel} (h : leK a b) : leK (neg a) (neg b) :=
  ⟨fun nah bh => nah (h.2 bh), fun nbl al => nbl (h.1 al)⟩

-- Negation of Unknown/Hole stays Unknown (never certifies definite truth or falsity).
theorem neg_U_lo : ¬(neg U).lo := fun h => h trivial
theorem neg_U_hi : (neg U).hi := fun h => h

-- Definite proof acceptance requires definite lower-bound truth (lo).
def certifies (b : Bel) : Prop := b.lo

theorem hole_blocks_proof : ¬certifies U ∧ ¬certifies (neg U) :=
  ⟨fun h => h, neg_U_lo⟩

-- Precision refinement preserves every definite proof certificate.
theorem certifies_monoK {a b : Bel} (h : leK a b) : certifies a → certifies b := h.1

end Bel

-- Bilattice predicate transformers lifted over Lion.Tree.
abbrev BTest (I : Interface) (A : Type) := I.World → A → Bel

def mayB {I : Interface} {A : Type} (t : Tree I A) (Q : BTest I A) (w : I.World) : Bel where
  lo := t.may (fun v a => (Q v a).lo) w
  hi := t.may (fun v a => (Q v a).hi) w

def mustB {I : Interface} {A : Type} (t : Tree I A) (Q : BTest I A) (w : I.World) : Bel where
  lo := t.must (fun v a => (Q v a).lo) w
  hi := t.must (fun v a => (Q v a).hi) w

-- Consistency preservation across interactive trees.
theorem mayB_consistent {I : Interface} {A : Type} (t : Tree I A) (Q : BTest I A)
    (cons : ∀ w a, (Q w a).Consistent) (w : I.World) :
    (mayB t Q w).Consistent :=
  Tree.may_mono t (fun v a => cons v a) w

theorem mustB_consistent {I : Interface} {A : Type} (t : Tree I A) (Q : BTest I A)
    (cons : ∀ w a, (Q w a).Consistent) (w : I.World) :
    (mustB t Q w).Consistent :=
  Tree.must_mono t (fun v a => cons v a) w

-- mustB is always below mayB in the truth order <=_t.
theorem mustB_leT_mayB {I : Interface} {A : Type} (t : Tree I A) (Q : BTest I A) (w : I.World) :
    Bel.leT (mustB t Q w) (mayB t Q w) :=
  ⟨Tree.must_may t (fun v a => (Q v a).lo) w, Tree.must_may t (fun v a => (Q v a).hi) w⟩

-- Precision monotonicity of mayB and mustB: refining holes into concrete answers
-- can only sharpen lower/upper bounds, never overturn a definite verdict.
theorem mayB_monoK {I : Interface} {A : Type} (t : Tree I A) {P Q : BTest I A}
    (refines : ∀ w a, Bel.leK (P w a) (Q w a)) (w : I.World) :
    Bel.leK (mayB t P w) (mayB t Q w) :=
  ⟨Tree.may_mono t (fun v a => (refines v a).1) w,
   Tree.may_mono t (fun v a => (refines v a).2) w⟩

theorem mustB_monoK {I : Interface} {A : Type} (t : Tree I A) {P Q : BTest I A}
    (refines : ∀ w a, Bel.leK (P w a) (Q w a)) (w : I.World) :
    Bel.leK (mustB t P w) (mustB t Q w) :=
  ⟨Tree.must_mono t (fun v a => (refines v a).1) w,
   Tree.must_mono t (fun v a => (refines v a).2) w⟩

-- Typed-Hole Membrane Soundness Theorem:
-- If Q_hole approximates every admissible completion Q_fill (pointwise <=_k), then:
-- (1) every guaranteed definite truth under Q_hole remains guaranteed under Q_fill, AND
-- (2) every definite refutation (not mayB.hi) under Q_hole remains refuted under Q_fill.
theorem hole_completion_sound {I : Interface} {A : Type} (t : Tree I A)
    (Q_hole Q_fill : BTest I A)
    (admissible : ∀ w a, Bel.leK (Q_hole w a) (Q_fill w a)) (w : I.World) :
    ((mustB t Q_hole w).lo → (mustB t Q_fill w).lo) ∧
    (¬(mayB t Q_hole w).hi → ¬(mayB t Q_fill w).hi) :=
  ⟨(mustB_monoK t admissible w).1,
   fun no yes => no ((mayB_monoK t admissible w).2 yes)⟩

-- Exact conservative embedding of 2-valued Core tests into Bilattice tests.
theorem two_valued_embed {I : Interface} {A : Type} (t : Tree I A) (Q : Test I A) (w : I.World) :
    (mayB t (fun v a => Bel.ofProp (Q v a)) w = Bel.ofProp (t.may Q w)) ∧
    (mustB t (fun v a => Bel.ofProp (Q v a)) w = Bel.ofProp (t.must Q w)) :=
  ⟨rfl, rfl⟩

namespace Controls

-- Negative Control: Checking hi (possible truth) instead of lo (definite truth)
-- illegally certifies an unfilled hole U, even though filling it with F refutes it!
theorem holeFalseCertainty :
    Bel.U.hi ∧ Bel.leK Bel.U Bel.F ∧ ¬Bel.F.lo ∧ ¬Bel.certifies Bel.U :=
  ⟨trivial, Bel.U_leastK Bel.F, fun h => h, fun h => h⟩

-- Negative Control: An inconsistent pair C = (True, False) violates lo -> hi
-- and certifies truth while simultaneously refuting possibility.
theorem conflictLeak :
    Bel.certifies Bel.C ∧ ¬Bel.C.hi ∧ ¬Bel.Consistent Bel.C :=
  ⟨trivial, fun h => h, Bel.not_consistent_C⟩

end Controls

#print axioms Bel.consistent_and
#print axioms Bel.consistent_or
#print axioms Bel.consistent_neg
#print axioms Bel.andB_monoK
#print axioms Bel.orB_monoK
#print axioms Bel.neg_monoK
#print axioms Bel.hole_blocks_proof
#print axioms mayB_consistent
#print axioms mustB_consistent
#print axioms mustB_leT_mayB
#print axioms mayB_monoK
#print axioms mustB_monoK
#print axioms hole_completion_sound
#print axioms two_valued_embed
#print axioms Controls.holeFalseCertainty
#print axioms Controls.conflictLeak

end Lion.KernelV2.Bilattice
