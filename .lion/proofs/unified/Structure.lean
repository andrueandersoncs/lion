import Core

namespace Lion

structure Functor {X Y : Type 1} (C : Category X) (D : Category Y) where
  obj : X → Y
  map : {a b : X} → C.Hom a b → D.Hom (obj a) (obj b)
  ident : ∀ a, map (C.ident a) = D.ident (obj a)
  seq : ∀ {a b c : X} (f : C.Hom a b) (g : C.Hom b c),
    map (C.seq f g) = D.seq (map f) (map g)

variable {I : Interface} {A B C D O : Type} (M : Reindex I)

def forget : Functor (questions M) (programs I) where
  obj X := X.Answer
  map f := f.val
  ident _ := rfl
  seq _ _ := rfl

def pre (Y : Question I) (f : A → Tree I Y.Answer) : Question I :=
  ⟨A, M.pull f Y.accepts⟩

def lift (Y : Question I) (f : A → Tree I Y.Answer) :
    (questions M).Hom (pre M Y f) Y :=
  ⟨f, fun _ _ ok => ok⟩

-- Any correct program over g followed by f factors uniquely over g.
-- The required intermediate question is fixed by f and its target.
theorem cartesian (X Y : Question I) (f : A → Tree I Y.Answer)
    (g : X.Answer → Tree I A) (h : (questions M).Hom X Y)
    (over : (forget M).map h = (programs I).seq g f) :
    ∃ u : (questions M).Hom X (pre M Y f),
      (forget M).map u = g ∧ (questions M).seq u (lift M Y f) = h ∧
      ∀ v : (questions M).Hom X (pre M Y f),
        (forget M).map v = g → (questions M).seq v (lift M Y f) = h → v = u := by
  have proof : Valid M X (pre M Y f) g := by
    change ∀ w a, X.accepts w a → M.pull g (M.pull f Y.accepts) w a
    rw [← M.seq, ← over]
    exact h.property
  exact ⟨⟨g,proof⟩,rfl,Subtype.ext over.symm,fun _ e _ => Subtype.ext e⟩

-- A client may append any available program and ask the terminal question T.
-- The terminal result can be a Boolean. The tests need not see the world.
def Same (T : Test I O) (f g : A → Tree I B) :=
  ∀ k : B → Tree I O, M.pull ((programs I).seq f k) T =
    M.pull ((programs I).seq g k) T

theorem same_equivalence (T : Test I O) :
    Equivalence (Same (A:=A) (B:=B) M T) :=
  ⟨fun _ _ => rfl, fun h k => (h k).symm, fun h j k => (h k).trans (j k)⟩

theorem substitute (T : Test I O) (f g : A → Tree I B) (eq : Same M T f g)
    (before : C → Tree I A) (after : B → Tree I D) :
    Same M T ((programs I).seq before ((programs I).seq f after))
      ((programs I).seq before ((programs I).seq g after)) := by
  intro k
  rw [(programs I).assoc, (programs I).assoc, (programs I).assoc, (programs I).assoc,
    M.seq before, M.seq before, eq]

theorem terminal (T : Test I O) (f g : A → Tree I O) (eq : Same M T f g) :
    M.pull f T = M.pull g T := by
  have e := eq ((programs I).ident O)
  rw [(programs I).right, (programs I).right] at e
  exact e

-- Any comparison respected by later programs and sound for terminal
-- observations is contained in Same. Hence no such comparison forgets more.
theorem coarsest (T : Test I O)
    (R : {X Y : Type} → (X → Tree I Y) → (X → Tree I Y) → Prop)
    (closed : ∀ {X Y Z} (f g : X → Tree I Y) (k : Y → Tree I Z),
      R f g → R ((programs I).seq f k) ((programs I).seq g k))
    (sound : ∀ {X} (f g : X → Tree I O), R f g → M.pull f T = M.pull g T)
    (f g : A → Tree I B) (eq : R f g) : Same M T f g :=
  fun k => sound _ _ (closed f g k eq)

#print axioms forget
#print axioms cartesian
#print axioms same_equivalence
#print axioms substitute
#print axioms terminal
#print axioms coarsest

end Lion
