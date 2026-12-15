import Outcomes

/- UNIFY.L. The order of predicates is implication. Projection is the
   ordinary program returning the first component, ignoring the witness. -/
namespace Lion.Logic
open Outcome
variable {I : Interface} {A B : Type}

def sub (P Q : Test I A) := ∀ w a, P w a → Q w a
def drop (x : A × B) : Tree I A := .ret x.1
def someB (P : Test I (A × B)) : Test I A := fun w a => ∃ b, P w (a,b)
def allB (P : Test I (A × B)) : Test I A := fun w a => ∀ b, P w (a,b)

theorem projection (Q : Test I A) :
    (possible I).pull (drop (B:=B)) Q = (guaranteed I).pull drop Q := rfl

-- The two adjunctions in the predicate orders, for every context A.
theorem left (P : Test I (A × B)) (Q : Test I A) :
    sub (someB P) Q ↔ sub P ((guaranteed I).pull drop Q) := by
  constructor
  · exact fun h w ab p => h w ab.1 ⟨ab.2,p⟩
  · rintro h w a ⟨b,p⟩
    exact h w (a,b) p

theorem right (P : Test I (A × B)) (Q : Test I A) :
    sub ((guaranteed I).pull drop Q) P ↔ sub Q (allB P) :=
  ⟨fun h w a q b => h w (a,b) q, fun h w ab q => h w ab.1 q ab.2⟩

-- Pull a postcondition back through any program by ordinary logical
-- quantification on its graph. The leaf type includes blockage.
theorem quantify (f : A → Tree I B) (Q : Test I B) :
    (possible I).pull f Q =
      someB (I:=I) (fun w ae => leaf (f ae.1) w ae.2 ∧ accepts Q ae.2) ∧
    (guaranteed I).pull f Q =
      allB (I:=I) (fun w ae => leaf (f ae.1) w ae.2 → accepts Q ae.2) :=
  ⟨funext fun w => funext fun a => propext (may_iff (f a) Q w),
   funext fun w => funext fun a => propext (must_iff (f a) Q w)⟩

-- Counterexample to the original prediction in UNIFY.L. A blocked
-- command gives two negative answers to every success test.
def stop : Interface := ⟨Unit,Unit,fun _ => Unit,fun _ _ _ _ => False⟩
def stuck : Tree stop Bool := .call () (fun _ => .ret false)
theorem counterexample :
    (∀ Q, stuck.may Q () ↔ stuck.must Q ()) ∧ ¬ ∃ v b, leaf stuck () (some (v,b)) := by
  simp [stuck,Tree.may,Tree.must,stop,leaf]

def preserve (f : A → Tree I B) :=
  ∀ a w, (f a).must (fun v _ => w = v) w

def uniform (f : A → Tree I B) :=
  ∀ a, ∃ b, ∀ w, (f a).must (fun _ z => z = b) w

def replaces (f : A → Tree I B) (g : A → B) :=
  ∀ a w, (∀ Q, (f a).may Q w ↔ (Tree.ret (I:=I) (g a)).may Q w) ∧
         (∀ Q, (f a).must Q w ↔ (Tree.ret (I:=I) (g a)).must Q w)

theorem replacement (f : A → Tree I B) :
    (∃ g, replaces f g) ↔ preserve f ∧ uniform f := by
  constructor
  · rintro ⟨g,ok⟩
    exact ⟨fun a w => ((ok a w).2 _).mpr rfl,
           fun a => ⟨g a,fun w => ((ok a w).2 _).mpr rfl⟩⟩
  · rintro ⟨same,each⟩
    obtain ⟨g,hg⟩ := Classical.axiomOfChoice each
    refine ⟨g, fun a w => (leaf_iff (f a) (.ret (g a)) w).mp ?_⟩
    have unique : ∀ e, leaf (f a) w e → e = some (w,g a) := by
      intro e hit
      have u := (must_iff _ _ _).mp (same a w) e hit
      have b := (must_iff _ _ _).mp (hg a w) e hit
      rcases e with _ | ⟨v,z⟩
      · exact False.elim u
      · exact congrArg some (Prod.ext (Eq.symm u) b)
    obtain ⟨e,hit⟩ := serial (f a) w
    exact fun d => ⟨unique d,fun eq => (show e = d from (unique e hit).trans eq.symm) ▸ hit⟩

-- A different witness at each world does not give one visible witness.
theorem witness_gap :
    (∀ w : Bool, ∃ a : Bool, w = a) ∧ ¬ ∃ f : Unit → Bool, ∀ w : Bool, w = f () :=
  ⟨fun w => ⟨w,rfl⟩, fun ⟨_,h⟩ => Bool.noConfusion ((h true).trans (h false).symm)⟩

#print axioms projection
#print axioms left
#print axioms right
#print axioms quantify
#print axioms counterexample
#print axioms replacement
#print axioms witness_gap

end Lion.Logic
