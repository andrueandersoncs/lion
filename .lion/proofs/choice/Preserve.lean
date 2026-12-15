import Std

/- CHOICE.1. C includes permission and success. Each index in Q names
   a question whose old answer matters. We impose no prices or priorities. -/
namespace Preserve

variable {W V I A : Type}

def Changed (Q : I → W → A) (s x : W) (i : I) := Q i x ≠ Q i s

def NoMore (Q : I → W → A) (s x y : W) :=
  ∀ i, Changed Q s x i → Changed Q s y i

def Least (C : W → Prop) (Q : I → W → A) (s x : W) :=
  C x ∧ ∀ y, C y → NoMore Q s x y

variable (C : W → Prop) (Q : I → W → A) (s x : W)

theorem least_iff : Least C Q s x ↔
    C x ∧ ∀ i, Changed Q s x i ↔ ∀ y, C y → Changed Q s y i := by
  constructor
  · rintro ⟨ok, best⟩
    exact ⟨ok, fun i => ⟨fun h y cy => best y cy i h, fun h => h x ok⟩⟩
  · rintro ⟨ok, forced⟩
    exact ⟨ok, fun y cy i h => (forced i).mp h y cy⟩

-- Every bijection works. Surjectivity alone suffices with these two laws.
theorem transport_iff (D : V → Prop) (R : I → V → A) (e : W → V)
    (onto : ∀ v, ∃ w, e w = v) (allowed : ∀ w, D (e w) ↔ C w)
    (observe : ∀ i w, R i (e w) = Q i w) :
    Least C Q s x ↔ Least D R (e s) (e x) := by
  have change (w : W) (i : I) : Changed R (e s) (e w) i ↔ Changed Q s w i := by
    unfold Changed
    rw [observe, observe]
  constructor
  · rintro ⟨ok, best⟩
    refine ⟨(allowed x).mpr ok, ?_⟩
    intro v dv i h
    obtain ⟨y, rfl⟩ := onto v
    exact (change y i).mpr (best y ((allowed y).mp dv) i ((change x i).mp h))
  · rintro ⟨ok, best⟩
    exact ⟨(allowed x).mp ok, fun y cy i h =>
      (change y i).mp (best (e y) ((allowed y).mpr cy) i ((change x i).mpr h))⟩

def allTests (p : W → Bool) (w : W) := p w

-- The singleton test for x changes at x and stays fixed at y.
theorem incomparable (y : W) (xs : x ≠ s) (ys : y ≠ s) (xy : x ≠ y) :
    ¬ NoMore allTests s x y ∧ ¬ NoMore allTests s y x := by
  classical
  have separate (a b : W) (fresh : a ≠ s) (distinct : a ≠ b) :
      ¬ NoMore allTests s a b := by
    intro h
    have bad := h (fun w => decide (w = a)) (by simp [Changed, allTests, Ne.symm fresh])
    simp [Changed, allTests, Ne.symm fresh, Ne.symm distinct] at bad
  exact ⟨separate x y xs xy, separate y x ys (Ne.symm xy)⟩

-- At an unchanged input a symmetry-respecting selector must return a fixed point.
theorem no_fixed_choice (y : W) (swap : W → W) (xy : x ≠ y)
    (only : ∀ z, C z → z = x ∨ z = y) (left : swap x = y) (right : swap y = x) :
    ¬ ∃ z, C z ∧ swap z = z := by
  rintro ⟨z, ok, fixed⟩
  rcases only z ok with rfl | rfl
  · exact xy (fixed.symm.trans left)
  · exact xy (right.symm.trans fixed)

#print axioms least_iff
#print axioms transport_iff
#print axioms incomparable
#print axioms no_fixed_choice

end Preserve
