import Choice

/- GF.RIVAL compares sets of accepted completions of the SAME holes over
   the SAME basis. Recovery means the original assignment itself. Neither
   a source change nor passing an external check implies a semantic change. -/
namespace Lion.Rival
open Choice

variable {I V : Type} {old more : (I → V) → Prop} {b r : I → V}
  {held before after : I → Prop} {cost : (I → Prop) → Nat}

def Extends (old more : (I → V) → Prop) := ∀ x, old x → more x

def Lower (ok : (I → V) → Prop) (b : I → V) (cost : (I → Prop) → Nat) (k : Nat) :=
  ∀ h, Recovers ok b h → k ≤ cost h

def Eliminates (old more : (I → V) → Prop) (b : I → V) (cost : (I → Prop) → Nat) :=
  ∀ h, Cheapest old b h cost → ¬Recovers more b h

-- Nonempty acceptance is part of Recovers. The old original must pass.
theorem restrict (inc : Extends old more) (ok : old b) (h : Recovers more b held) :
    Recovers old b held :=
  ⟨ok, fun x hx => h.2 x (inc x hx)⟩

theorem lower (inc : Extends old more) (ok : old b) {k : Nat} (h : Lower old b cost k) :
    Lower more b cost k :=
  fun s hs => h s (restrict inc ok hs)

theorem minimum (inc : Extends old more) (lo : Cheapest old b before cost)
    (hi : Cheapest more b after cost) : cost before ≤ cost after :=
  lower inc lo.1.1 lo.2 after hi.1

-- A common price function suffices. No additivity, independence, or
-- particular algorithm for finding the two optima is required.
theorem strict (inc : Extends old more) (lo : Cheapest old b before cost)
    (hi : Cheapest more b after cost) :
    cost before < cost after ↔ Eliminates old more b cost := by
  constructor
  · intro lt s best works
    exact Nat.not_le_of_lt lt (Nat.le_trans (hi.2 s works) (best.2 before lo.1))
  · intro loses
    apply Nat.lt_of_not_ge
    intro cheap
    exact loses after ⟨restrict inc lo.1.1 hi.1,
      fun s hs => Nat.le_trans cheap (lo.2 s hs)⟩ hi.1

theorem survives (inc : Extends old more) (lo : Cheapest old b before cost)
    (good : Recovers more b before) : Cheapest more b before cost :=
  ⟨good, fun s hs => lo.2 s (restrict inc lo.1.1 hs)⟩

def adjoin (old : (I → V) → Prop) (r : I → V) (x : I → V) := old x ∨ x = r

def reveal (held : I → Prop) (i j : I) := held j ∨ j = i

theorem inclusion : Extends old (adjoin old r) := fun _ h => .inl h

theorem one (h : Recovers old b held) (different : r ≠ b) :
    Recovers (adjoin old r) b held ↔ ¬Agrees b held r := by
  refine ⟨fun good same => different (good.2 r (.inr rfl) same), ?_⟩
  intro blocked
  refine ⟨.inl h.1, ?_⟩
  rintro x (hx | rfl) agree
  · exact h.2 x hx agree
  · exact False.elim (blocked agree)

-- If any one differing coordinate can be disclosed at charge p,
-- a single added completion increases the optimum by at most p.
theorem repair (h : Recovers old b held) (i : I) (diff : r i ≠ b i) :
    Recovers (adjoin old r) b (reveal held i) := by
  refine ⟨.inl h.1, ?_⟩
  rintro x (hx | rfl) agree
  · exact h.2 x hx (fun j fixed => agree j (.inl fixed))
  · exact False.elim (diff (agree i (.inr rfl)))

theorem increment (lo : Cheapest old b before cost)
    (hi : Cheapest (adjoin old r) b after cost) (i : I) (diff : r i ≠ b i)
    (p : Nat) (price : cost (reveal before i) ≤ cost before + p) :
    cost before ≤ cost after ∧ cost after ≤ cost before + p :=
  ⟨minimum inclusion lo hi, Nat.le_trans (hi.2 _ (repair lo.1 i diff)) price⟩

section
variable [DecidableEq I]

theorem mandatory (inc : Extends old more) (i : I) :
    Mandatory old b i → Mandatory more b i := by
  rintro ⟨v,h,diff⟩
  exact ⟨v,inc _ h,diff⟩

theorem newSite (i : I) (v : V) (diff : v ≠ b i) :
    Mandatory (adjoin old (edit b i v)) b i := ⟨v,.inr rfl,diff⟩

-- Constructive form of the obstruction, including for an infinite set
-- of sites or an undecidable family of admitted programs.
theorem hidden (i : I) (off : ¬held i) (need : Mandatory more b i) :
    ¬Recovers more b held := by
  obtain ⟨v,accepted,diff⟩ := need
  intro h
  have agree : Agrees b held (edit b i v) := by
    intro j fixed
    have ne : j ≠ i := fun e => off (e ▸ fixed)
    exact if_neg ne
  have atSite := congrFun (h.2 _ accepted agree) i
  rw [edit, if_pos rfl] at atSite
  exact diff atSite

-- One isolated alternative discards exactly those old disclosures that
-- omitted its site. This equivalence uses decidability at that site.
theorem isolated (ok : old b) (i : I) [Decidable (held i)] (v : V) (diff : v ≠ b i) :
    Recovers (adjoin old (edit b i v)) b held ↔ Recovers old b held ∧ held i := by
  constructor
  · intro h
    exact ⟨restrict inclusion ok h,
      Decidable.byContradiction fun off => hidden i off (newSite i v diff) h⟩
  · rintro ⟨h,fixed⟩
    refine ⟨.inl ok, ?_⟩
    rintro x (hx | rfl) agree
    · exact h.2 x hx agree
    · have e := agree i fixed
      rw [edit, if_pos rfl] at e
      exact False.elim (diff e)

theorem strictSite (inc : Extends old more) (lo : Cheapest old b before cost)
    (hi : Cheapest more b after cost) (i : I) (need : Mandatory more b i)
    (omitted : ∀ s, Cheapest old b s cost → ¬s i) :
    cost before < cost after :=
  (strict inc lo hi).mpr (fun s best => hidden i (omitted s best) need)
end

namespace Controls
open Choice.Controls

def only (x : Bool → Bool) := x = pair false

def flip := edit (pair false) false true

def noneShown (_ : Bool) := False

def left (i : Bool) := i = false

theorem empty : Recovers only (pair false) noneShown :=
  ⟨rfl,fun _ eq _ => eq⟩

theorem rejection :
    Extends (fun _ => False) only ∧
    ¬Recovers (fun _ => False) (pair false) noneShown :=
  ⟨fun _ h => h.elim,fun h => h.1⟩

-- Unit charge for each shown bit satisfies these price assumptions.
-- One extra completion forces exactly one extra bit of disclosure.
theorem increase (price : (Bool → Prop) → Nat) (free : price noneShown = 0)
    (unit : price left = 1) (positive : ∀ h, price h = 0 → ¬h false) :
    Cheapest only (pair false) noneShown price ∧
    Cheapest (adjoin only flip) (pair false) left price ∧
    price noneShown < price left := by
  have diff : true ≠ pair false false := fun h => by cases h
  refine ⟨⟨empty,fun s _ => free ▸ Nat.zero_le (price s)⟩,⟨?_,?_⟩,?_⟩
  · refine ⟨.inl rfl,?_⟩
    rintro x (hx | rfl) agree
    · exact hx
    · exact False.elim (diff (agree false rfl))
  · intro s h
    rw [unit]
    exact Nat.pos_of_ne_zero (fun e =>
      hidden false (positive s e) (newSite false true diff) h)
  · rw [free,unit]
    exact Nat.zero_lt_one

-- Adjoining 11 after 10 leaves the disclosure of the first bit valid.
-- Any previously optimal such choice therefore stays optimal.
theorem tie :
    ¬adjoin only flip (pair true) ∧
    Recovers (adjoin only flip) (pair false) left ∧
    Recovers (adjoin (adjoin only flip) (pair true)) (pair false) left := by
  have diff : true ≠ pair false false := fun h => by cases h
  have h : Recovers (adjoin only flip) (pair false) left := by
    refine ⟨.inl rfl,?_⟩
    rintro x (hx | rfl) agree
    · exact hx
    · exact False.elim (diff (agree false rfl))
  refine ⟨?_,h,(one h (fun e => diff (congrFun e false))).mpr
    (fun agree => diff (agree false rfl))⟩
  rintro (eq | eq)
  · exact diff (congrFun eq false)
  · exact diff (congrFun eq true)

-- Conversely, 00 and 11 together require some disclosure without
-- making either one-site change admissible.
theorem coupled :
    ¬Recovers (adjoin only (pair true)) (pair false) noneShown ∧
    ∀ i, ¬Mandatory (adjoin only (pair true)) (pair false) i := by
  have diff : true ≠ pair false false := fun h => by cases h
  refine ⟨fun h => diff (congrFun (h.2 _ (.inr rfl) (fun _ e => e.elim)) false),?_⟩
  rintro i ⟨v,(eq | eq),ne⟩
  · have atSite := congrFun eq i
    rw [edit,if_pos rfl] at atSite
    exact ne atSite
  · cases i
    · exact diff (congrFun eq true).symm
    · exact diff (congrFun eq false).symm
end Controls

#print axioms restrict
#print axioms lower
#print axioms minimum
#print axioms strict
#print axioms survives
#print axioms inclusion
#print axioms one
#print axioms repair
#print axioms increment
#print axioms mandatory
#print axioms newSite
#print axioms hidden
#print axioms isolated
#print axioms strictSite
#print axioms Controls.empty
#print axioms Controls.rejection
#print axioms Controls.increase
#print axioms Controls.tie
#print axioms Controls.coupled

end Lion.Rival
