import Std

/- UNIFY.C. The program chooses a command using public data. Its interpretation
   quantifies over the hidden state. A missing transition blocks a command.
   A tree is well founded, though its branching need not be finite. -/
namespace Lion

structure Interface where
  World : Type
  Cmd : Type
  Reply : Cmd → Type
  step : (c : Cmd) → World → Reply c → World → Prop

inductive Tree (I : Interface) (A : Type) : Type where
  | ret (a : A)
  | call (c : I.Cmd) (next : I.Reply c → Tree I A)

variable {I : Interface} {A B C D : Type}

abbrev Test (I : Interface) (A : Type) := I.World → A → Prop

namespace Tree
def bind : Tree I A → (A → Tree I B) → Tree I B
  | ret a, k => k a
  | call c next, k => call c (fun r => bind (next r) k)

theorem bind_ret (t : Tree I A) : t.bind ret = t := by
  induction t with
  | ret => rfl
  | call c next ih => exact congrArg (call c) (funext ih)

theorem bind_assoc (t : Tree I A) (k : A → Tree I B) (l : B → Tree I C) :
    (t.bind k).bind l = t.bind (fun a => (k a).bind l) := by
  induction t with
  | ret => rfl
  | call c next ih => exact congrArg (call c) (funext ih)

-- Two observations of one tree. Empty alternatives never establish success.
def may : Tree I A → Test I A → I.World → Prop
  | ret a, Q, w => Q w a
  | call c next, Q, w => ∃ r v, I.step c w r v ∧ may (next r) Q v

def must : Tree I A → Test I A → I.World → Prop
  | ret a, Q, w => Q w a
  | call c next, Q, w => (∃ r v, I.step c w r v) ∧
      ∀ r v, I.step c w r v → must (next r) Q v

theorem must_may (t : Tree I A) (Q : Test I A) (w : I.World) :
    t.must Q w → t.may Q w := by
  induction t generalizing w with
  | ret => exact id
  | call c next ih =>
    rintro ⟨⟨r,v,move⟩,all⟩
    exact ⟨r,v,move,ih r v (all r v move)⟩

theorem may_mono (t : Tree I A) {P Q : Test I A} (h : ∀ w a, P w a → Q w a)
    (w : I.World) : t.may P w → t.may Q w := by
  induction t generalizing w with
  | ret a => exact h w a
  | call c next ih =>
    rintro ⟨r,v,move,ok⟩
    exact ⟨r,v,move,ih r v ok⟩

theorem must_mono (t : Tree I A) {P Q : Test I A} (h : ∀ w a, P w a → Q w a)
    (w : I.World) : t.must P w → t.must Q w := by
  induction t generalizing w with
  | ret a => exact h w a
  | call c next ih =>
    exact fun ⟨enabled,all⟩ => ⟨enabled,fun r v move => ih r v (all r v move)⟩

theorem may_bind (t : Tree I A) (k : A → Tree I B) (Q : Test I B) (w : I.World) :
    (t.bind k).may Q w ↔ t.may (fun v a => (k a).may Q v) w := by
  induction t generalizing w with
  | ret => rfl
  | call c next ih => simp only [bind, may, ih]

theorem must_bind (t : Tree I A) (k : A → Tree I B) (Q : Test I B) (w : I.World) :
    (t.bind k).must Q w ↔ t.must (fun v a => (k a).must Q v) w := by
  induction t generalizing w with
  | ret => rfl
  | call c next ih => simp only [bind, must, ih]
end Tree

-- Explicit category laws. No dependency on a particular category library.
structure Category (Obj : Type 1) where
  Hom : Obj → Obj → Type
  ident : (X : Obj) → Hom X X
  seq : {X Y Z : Obj} → Hom X Y → Hom Y Z → Hom X Z
  left : ∀ {X Y} (f : Hom X Y), seq (ident X) f = f
  right : ∀ {X Y} (f : Hom X Y), seq f (ident Y) = f
  assoc : ∀ {X Y Z T} (f : Hom X Y) (g : Hom Y Z) (h : Hom Z T),
    seq (seq f g) h = seq f (seq g h)

def programs (I : Interface) : Category Type where
  Hom A B := A → Tree I B
  ident _ := Tree.ret
  seq f g := fun a => (f a).bind g
  left _ := rfl
  right f := funext (fun a => (f a).bind_ret)
  assoc f g h := funext (fun a => (f a).bind_assoc g h)

-- A contravariant action on the inclusion orders of tests.
structure Reindex (I : Interface) where
  pull : {A B : Type} → (programs I).Hom A B → Test I B → Test I A
  mono : ∀ {A B} (f : (programs I).Hom A B) {P Q : Test I B},
    (∀ v b, P v b → Q v b) → ∀ w a, pull f P w a → pull f Q w a
  ident : ∀ {A} (P : Test I A), pull ((programs I).ident A) P = P
  seq : ∀ {A B C} (f : (programs I).Hom A B) (g : (programs I).Hom B C) (P : Test I C),
    pull ((programs I).seq f g) P = pull f (pull g P)

def possible (I : Interface) : Reindex I where
  pull f Q w a := (f a).may Q w
  mono {_A _B} f {_P _Q} h w a := (f a).may_mono h w
  ident _ := rfl
  seq f g P := funext (fun w => funext (fun a => propext ((f a).may_bind g P w)))

def guaranteed (I : Interface) : Reindex I where
  pull f Q w a := (f a).must Q w
  mono {_A _B} f {_P _Q} h w a := (f a).must_mono h w
  ident _ := rfl
  seq f g P := funext (fun w => funext (fun a => propext ((f a).must_bind g P w)))

structure Question (I : Interface) where
  Answer : Type
  accepts : Test I Answer

-- The category of elements of an indexed preorder. The witness of an
-- inequality is proof irrelevant. The program itself remains part of the map.
def Valid (M : Reindex I) (X Y : Question I) (f : X.Answer → Tree I Y.Answer) :=
  ∀ w a, X.accepts w a → M.pull f Y.accepts w a

def questions (M : Reindex I) : Category (Question I) where
  Hom X Y := { f : X.Answer → Tree I Y.Answer // Valid M X Y f }
  ident X := ⟨(programs I).ident X.Answer, by
    unfold Valid
    rw [M.ident]
    exact fun _ _ h => h⟩
  seq {X Y Z} f g := ⟨(programs I).seq f.val g.val, by
    unfold Valid
    rw [M.seq]
    exact fun w a h => M.mono f.val g.property w a (f.property w a h)⟩
  left f := Subtype.ext ((programs I).left f.val)
  right f := Subtype.ext ((programs I).right f.val)
  assoc f g h := Subtype.ext ((programs I).assoc f.val g.val h.val)

-- Lifting a map to a given question has a greatest admissible source.
theorem greatest (M : Reindex I) (P : Test I A) (Q : Test I B) (f : A → Tree I B) :
    Valid M ⟨A, P⟩ ⟨B, Q⟩ f ↔ ∀ w a, P w a → M.pull f Q w a := Iff.rfl

#print axioms programs
#print axioms Tree.must_may
#print axioms possible
#print axioms guaranteed
#print axioms questions

end Lion
