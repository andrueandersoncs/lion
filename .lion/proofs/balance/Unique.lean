import Project
import Iterate
import Connect
import Forest

namespace Lion.Balance
open Rank.Local Rank.Produce
open Rank

variable {A : Type} {r : Rules A} {t u : Table A} {as : List A}

-- If two fixed tables disagree after agreeing on positives, a larger
-- denial forces a still larger disagreement on another denial.
theorem compareRaw (ok : Fixed r as.length t) (ok' : Fixed r as.length u)
    (hp : ∀ a, t.P a = u.P a) (a : A) : t.N a ≤ u.N a := by
  let n := as.length
  have climb (k : Nat) : ∀ c, cap n - t.N c < k → t.N c ≤ u.N c := by
    induction k with
    | zero => intro c h; cases h
    | succ k ih =>
      intro c small
      apply Nat.le_of_not_lt
      intro lowerU
      have gt : 0 < t.N c := Nat.lt_of_le_of_lt (Nat.zero_le _) lowerU
      have ht : t.N c = (challenge r n t c).pred := (ok c).2
      have hu : u.N c = (challenge r n u c).pred := (ok' c).2
      have le : challenge r n u c ≤ t.N c := Nat.le_of_pred_lt
        (Nat.lt_of_le_of_lt (Nat.le_of_eq hu.symm) lowerU)
      have pos := Nat.lt_of_lt_of_le gt (Nat.le_trans (Nat.le_of_eq ht) (Nat.pred_le _))
      have rise : t.N c < challenge r n t c :=
        Nat.lt_of_le_of_lt (Nat.le_of_eq ht) (Nat.pred_lt (Nat.ne_of_gt pos))
      obtain ⟨b,hb,ge⟩ := frontier r n t c pos
      obtain ⟨l,hl,cheap⟩ := (lower b (Nat.lt_of_lt_of_le rise (ceilingRaw r n t c))).mp
        ((upper (r c)).mp le b hb)
      have highT := Nat.lt_of_lt_of_le rise (ge l hl)
      cases l with
      | pos y =>
        have bound := reverseBound highT (rawBound ok y)
        have inc := ih y (Nat.lt_of_lt_of_le bound (Nat.le_of_lt_succ small))
        exact Nat.not_le.mpr highT (Nat.le_trans inc cheap)
      | neg y =>
        change u.P y * (n+1) ≤ _ at cheap
        rw [← hp y] at cheap
        exact Nat.not_le.mpr highT cheap
  exact climb _ a (Nat.lt_succ_self _)

theorem one (all : ∀ a, a ∈ as) (ok : Fixed r as.length t) (ok' : Fixed r as.length u) :
    Flat t u := by
  have h := Local.unique (project all ok) (project all ok')
  have hp : ∀ a, t.P a = u.P a := fun a => (h a).1
  exact fun a => ⟨hp a,Nat.le_antisymm (compareRaw ok ok' hp a)
    (compareRaw ok' ok (fun a => (hp a).symm) a)⟩

theorem precisely (as : List A) (all : ∀ a, a ∈ as) (r : Rules A) (t : Table A) :
    check as r t = true ↔ Flat t (compute as r) := by
  apply Iff.trans (checked as all r t)
  constructor
  · exact fun ok => one all ok (computed as all r)
  · intro eq
    have le : Below t (compute as r) :=
      fun a => ⟨Nat.le_of_eq (eq a).1,Nat.le_of_eq (eq a).2⟩
    have ge : Below (compute as r) t :=
      fun a => ⟨Nat.le_of_eq (eq a).1.symm,Nat.le_of_eq (eq a).2.symm⟩
    intro a
    have h := computed as all r a
    have l := monotone le r as.length a
    have g := monotone ge r as.length a
    exact ⟨((eq a).1.trans h.1).trans (Nat.le_antisymm g.1 l.1),
      ((eq a).2.trans h.2).trans (Nat.le_antisymm g.2 l.2)⟩

theorem signed [DecidableEq A] (cs : List (Signed.Clause A))
    (as : List A) (all : Signed.Complete as) (a : A) :
    let t := decode as.length (compute as (Connect.rules cs))
    let model := Signed.run Signed.scalar cs Bridge.empty as.length (2 * as.length)
    (t.P a ≤ as.length ↔ Signed.lower Signed.scalar model (.pos a) = true) ∧
    (t.N a ≤ as.length ↔ Signed.lower Signed.scalar model (.neg a) = true) :=
  Connect.verdicts cs all (project all (computed as all _)) a

section
variable {B V : Type} {I : Interface} [DecidableEq B]
  (g : Strategy.Game I V B) (tab : Strategy.Table g)

def value := decode tab.atoms.length
  (compute tab.atoms (Connect.rules (Strategy.compile g tab.rows)))

def depth := Connect.rankOf (value g tab) tab.atoms.length

theorem optimal : Strategy.Local g (depth g tab) :=
  Connect.localGame g tab (project tab.all (computed _ tab.all _))

theorem minimum (d : Nat) (b : B) :
    depth g tab b = some d ↔ Strategy.Wins g (d+1) b ∧ ¬Strategy.Wins g d b :=
  Strategy.optimal (optimal g tab) b d

theorem loss (b : B) :
    (value g tab).N b = 0 ↔ ¬∃ d, Strategy.Wins g (d+1) b :=
  Connect.impossible g tab (project tab.all (computed _ tab.all _)) b

theorem programs (groups : Forest.Grouped g) (b : B) (p : Forest.Plan I V) (d : Nat)
    (h : depth g tab b = some d) :
    p ∈ Forest.plans g tab (depth g tab) d b ↔ Forest.Cheapest g b p := by
  apply Iff.trans (Forest.exactPlans g tab _ (optimal g tab) groups d b p)
  constructor
  · rintro ⟨t,x,eq⟩
    exact ⟨d,t,x,((minimum _ _ _ b).mp h).2,eq⟩
  · rintro ⟨j,t,x,no,eq⟩
    have same := h.symm.trans ((minimum g tab j b).mpr ⟨⟨t,x⟩,no⟩)
    cases same
    exact ⟨t,x,eq⟩
end

#print axioms compareRaw
#print axioms one
#print axioms precisely
#print axioms signed
#print axioms optimal
#print axioms minimum
#print axioms loss
#print axioms programs
end Lion.Balance
