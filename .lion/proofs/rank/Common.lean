import Produce
import Connect
import Check
import Forest

/- A single concrete algorithm delivers the signed decisions and all
   minimum program trees. Inputs are decoded, finite and completely listed.
   The last update can be skipped as soon as no price changes. -/
namespace Lion.Rank.Common
open Produce

variable {A B V : Type} {I : Interface} {r : Local.Rules A} {n i j : Nat}

theorem stays (h : Flat (seq r n i) (seq r n (i+1))) (le : i ≤ j) :
    Flat (seq r n j) (seq r n (j+1)) := by
  induction le with
  | refl => exact h
  | @step k _ ih =>
    have back : Below (seq r n (k+1)) (seq r n k) :=
      fun a => ⟨Nat.le_of_eq (ih a).1.symm, Nat.le_of_eq (ih a).2.symm⟩
    have lower : Below (seq r n (k+1+1)) (seq r n (k+1)) :=
      stepUp back r n (k+1) k
    have upper := grows r n (k+1)
    exact fun a => ⟨Nat.le_antisymm (upper a).1 (lower a).1,
      Nat.le_antisymm (upper a).2 (lower a).2⟩

def cutoff (n : Nat) := ((n+1)+(n+1))*n

def compute (as : List A) (r : Local.Rules A) : Local.Table A :=
  seq r as.length (cutoff as.length)

theorem certified (as : List A) (all : Signed.Complete as) (r : Local.Rules A) :
    Local.Accept r as.length (compute as r) := by
  obtain ⟨k,le,fixed⟩ := reaches r as.length as all
  exact verified (k:=cutoff as.length) (witness r as.length _) (stays fixed le)

theorem checked (as : List A) (all : Signed.Complete as) (r : Local.Rules A) :
    Check.check as r (compute as r) = true :=
  (Check.checkIff as all).mpr (certified as all r)

theorem agreement (as : List A) (all : Signed.Complete as) (t : Local.Table A)
    (ok : Check.check as r t = true) : Flat t (compute as r) :=
  Local.unique ((Check.checkIff as all).mp ok) (certified as all r)

theorem early (as : List A) (all : Signed.Complete as)
    (stable : Flat (seq r as.length i) (seq r as.length (i+1))) :
    Flat (seq r as.length i) (compute as r) :=
  Local.unique (verified (k:=i) (witness r as.length i) stable) (certified as all r)

theorem query [DecidableEq A] (cs : List (Signed.Clause A))
    (as : List A) (all : Signed.Complete as) (a : A) :
    let t := compute as (Connect.rules cs)
    let b := Signed.run Signed.scalar cs Bridge.empty as.length (2 * as.length)
    (t.P a ≤ as.length ↔ Signed.lower Signed.scalar b (.pos a) = true) ∧
    (t.N a ≤ as.length ↔ Signed.lower Signed.scalar b (.neg a) = true) :=
  Connect.verdicts cs all (certified as all _) a

section
variable [DecidableEq B] (g : Strategy.Game I V B) (tab : Strategy.Table g)

def scores := compute tab.atoms (Connect.rules (Strategy.compile g tab.rows))

def depth := Connect.rankOf (scores g tab) tab.atoms.length

theorem sound : Strategy.Local g (depth g tab) :=
  Connect.localGame g tab (certified _ tab.all _)

theorem minimum (d : Nat) (b : B) :
    depth g tab b = some d ↔ Strategy.Wins g (d+1) b ∧ ¬Strategy.Wins g d b :=
  Strategy.optimal (sound g tab) b d

theorem loss (b : B) :
    (scores g tab).N b = 0 ↔ ¬∃ d, Strategy.Wins g (d+1) b :=
  Connect.impossible g tab (certified _ tab.all _) b

def programs (b : B) : List (Forest.Plan I V) :=
  match depth g tab b with
  | none => []
  | some d => Forest.plans g tab (depth g tab) d b

theorem plan (groups : Forest.Grouped g) (b : B) (p : Forest.Plan I V) :
    p ∈ programs g tab b ↔ Forest.Cheapest g b p := by
  unfold programs
  cases e : depth g tab b with
  | none =>
    constructor
    · intro h; cases h
    · rintro ⟨d,t,h,_,_⟩
      exact False.elim ((Strategy.impossible (sound g tab) b).mp e ⟨d,t,h⟩)
  | some d =>
    apply Iff.trans (Forest.exactPlans g tab _ (sound g tab) groups d b p)
    constructor
    · rintro ⟨t,h,eq⟩
      exact ⟨d,t,h,((minimum _ _ _ b).mp e).2,eq⟩
    · rintro ⟨j,t,h,no,eq⟩
      have same := e.symm.trans ((minimum g tab j b).mpr ⟨⟨t,h⟩,no⟩)
      cases same
      exact ⟨t,h,eq⟩
end

-- Make sharing explicit for the exhaustive executable comparison.
-- The function model of a row can recompute the entire preceding tree.
@[noinline]
def saved (x y : Nat) : Bool → Nat := fun b => if b then y else x

def pair (f : Bool → Nat) := (f false, f true)

def readPair (p : Nat × Nat) := saved p.1 p.2

@[noinline]
def unpack (p q h : Nat × Nat) : Local.Table Bool :=
  ⟨readPair p, readPair q, readPair h⟩

def snapshot (t : Local.Table Bool) : Local.Table Bool :=
  unpack (pair t.P) (pair t.N) (pair t.height)

def finite (r : Local.Rules Bool) : Nat → Local.Table Bool
  | 0 => seq r 2 0
  | k+1 => snapshot (next r 2 k (finite r k))

theorem cached (f : Bool → Nat) (a : Bool) : readPair (pair f) a = f a := by
  cases a <;> rfl

theorem finiteAt (r : Local.Rules Bool) (k : Nat) :
    Flat (finite r k) (seq r 2 k) ∧ ∀ a, (finite r k).height a = (seq r 2 k).height a := by
  induction k with
  | zero => exact ⟨fun _ => ⟨rfl,rfl⟩,fun _ => rfl⟩
  | succ k ih =>
    have both : Flat (next r 2 k (finite r k)) (next r 2 k (seq r 2 k)) := by
      have le : Below (finite r k) (seq r 2 k) :=
        fun a => ⟨Nat.le_of_eq (ih.1 a).1,Nat.le_of_eq (ih.1 a).2⟩
      have ge : Below (seq r 2 k) (finite r k) :=
        fun a => ⟨Nat.le_of_eq (ih.1 a).1.symm,Nat.le_of_eq (ih.1 a).2.symm⟩
      have l := stepUp le r 2 k k
      have g := stepUp ge r 2 k k
      exact fun a => ⟨Nat.le_antisymm (l a).1 (g a).1,Nat.le_antisymm (l a).2 (g a).2⟩
    constructor
    · exact fun a => ⟨(cached _ a).trans (both a).1,(cached _ a).trans (both a).2⟩
    · intro a
      refine (cached (next r 2 k (finite r k)).height a).trans ?_
      have h : no r 2 (finite r k) a = no r 2 (seq r 2 k) a := (both a).2
      rw [seq, next, next]
      dsimp
      rw [h, (ih.1 a).2, ih.2 a]

#print axioms cached
#print axioms finiteAt
#print axioms stays
#print axioms certified
#print axioms checked
#print axioms agreement
#print axioms early
#print axioms query
#print axioms sound
#print axioms minimum
#print axioms loss
#print axioms plan

end Lion.Rank.Common
