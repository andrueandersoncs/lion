import Balance

/- GF.BALANCE. Compute by repeating one step, and check by applying
   that same step once to the supplied table. Only the two raw columns
   matter. Input parsing and enumeration of all atom keys are external. -/
namespace Lion.Balance
open Rank.Local Rank.Produce

variable {A : Type} {n : Nat} {t : Table A} {r : Rules A}

def iterate (r : Rules A) (n : Nat) : Nat → Table A
  | 0 => ⟨fun _ => 0,fun _ => 0,fun _ => 0⟩
  | k+1 => step r n (iterate r n k)

def budget (n : Nat) := (n + 1 + cap n) * n

def compute (as : List A) (r : Rules A) : Table A :=
  iterate r as.length (budget as.length)

theorem climbs (r : Rules A) (n k : Nat) :
    Below (iterate r n k) (iterate r n (k+1)) := by
  induction k with
  | zero => exact fun _ => ⟨Nat.zero_le _,Nat.zero_le _⟩
  | succ k ih => exact monotone ih r n

theorem least (ok : Fixed r n t) (k : Nat) : Below (iterate r n k) t := by
  induction k with
  | zero => exact fun _ => ⟨Nat.zero_le _,Nat.zero_le _⟩
  | succ k ih =>
    intro a
    have h := monotone ih r n a
    exact ⟨Nat.le_trans h.1 (Nat.le_of_eq (ok a).1.symm),
      Nat.le_trans h.2 (Nat.le_of_eq (ok a).2.symm)⟩

theorem boundedWeight (r : Rules A) (n k : Nat) (as : List A) :
    weight (iterate r n k) as ≤ (n + 1 + cap n) * as.length := by
  induction as with
  | nil => exact Nat.le_refl _
  | cons a as ih =>
    rw [List.length_cons,Nat.mul_succ,Nat.add_comm,weight]
    apply Nat.add_le_add _ ih
    cases k with
    | zero => exact Nat.zero_le _
    | succ k =>
      exact Nat.add_le_add (ceiling _ _)
        (Nat.le_trans (Nat.pred_le _) (ceilingRaw r n (iterate r n k) a))

-- A stable step persists even though the two tables need not be equal
-- as functions and an incoming table may carry arbitrary height fields.
theorem stable (ok : Fixed r n t) : Fixed r n (step r n t) := by
  have forward : Below t (step r n t) := fun a =>
    ⟨Nat.le_of_eq (ok a).1,Nat.le_of_eq (ok a).2⟩
  have backward : Below (step r n t) t := fun a =>
    ⟨Nat.le_of_eq (ok a).1.symm,Nat.le_of_eq (ok a).2.symm⟩
  intro a
  have p := monotone forward r n a
  have q := monotone backward r n a
  exact ⟨Nat.le_antisymm p.1 q.1,Nat.le_antisymm p.2 q.2⟩

theorem cutoff (as : List A) (all : ∀ a, a ∈ as) (r : Rules A) (n k : Nat) :
    Fixed r n (iterate r n k) ∨ k < weight (iterate r n (k+1)) as := by
  have test (j : Nat) (bound : j ≤ weight (iterate r n j) as) :
      Fixed r n (iterate r n j) ∨ j < weight (iterate r n (j+1)) as := by
    rcases Nat.lt_or_ge (weight (iterate r n j) as) (weight (iterate r n (j+1)) as)
      with up | flat
    · exact .inr (Nat.lt_of_le_of_lt bound up)
    · exact .inl (fun a => same (climbs r n j) flat a (all a))
  induction k with
  | zero => exact test 0 (Nat.zero_le _)
  | succ k ih =>
    rcases ih with done | enough
    · exact .inl (stable done)
    · exact test (k+1) enough

theorem computed (as : List A) (all : ∀ a, a ∈ as) (r : Rules A) :
    Fixed r as.length (compute as r) := by
  rcases cutoff as all r as.length (budget as.length) with done | tooLarge
  · exact done
  · exact False.elim (Nat.not_lt_of_le (boundedWeight r as.length _ as) tooLarge)

def matchesAt (t u : Table A) (a : A) : Bool :=
  decide (t.P a = u.P a ∧ t.N a = u.N a)

def check (as : List A) (r : Rules A) (t : Table A) : Bool :=
  as.all (matchesAt t (step r as.length t))

-- Without completeness the test says exactly that all *listed* keys
-- agree. Duplicates are harmless, but one missing key can hide a fault.
theorem listed (as : List A) (t u : Table A) :
    as.all (matchesAt t u) = true ↔ ∀ a ∈ as, t.P a = u.P a ∧ t.N a = u.N a := by
  induction as with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => rfl⟩
  | cons a as ih =>
    change (matchesAt t u a && as.all (matchesAt t u)) = true ↔ _
    constructor
    · intro ok x mem
      cases h : matchesAt t u a with
      | false => rw [h] at ok; cases ok
      | true =>
        rw [h] at ok
        cases mem with
        | head => exact of_decide_eq_true h
        | tail _ hit => exact ih.mp ok _ hit
    · intro ok
      have h : matchesAt t u a = true := decide_eq_true (ok a (.head _))
      rw [h]
      exact ih.mpr (fun x hit => ok _ (.tail _ hit))

theorem checked (as : List A) (all : ∀ a, a ∈ as) (r : Rules A) (t : Table A) :
    check as r t = true ↔ Fixed r as.length t :=
  (listed as t (step r as.length t)).trans
    ⟨fun onList a => onList a (all a),fun fixed a _ => fixed a⟩

theorem replay (as : List A) (all : ∀ a, a ∈ as) (r : Rules A) :
    check as r (compute as r) = true :=
  (checked as all r _).mpr (computed as all r)

namespace IterationControls

def odd : Rules Unit := fun _ => [[.neg ()]]

def sample (p q : Nat) : Table Unit := ⟨fun _ => p,fun _ => q,fun _ => 77⟩

-- A one-atom negative cycle needs more than n+1 steps. The checker
-- rejects an incorrect positive or raw denial, regardless of height.
theorem cycle :
    budget 1 = 6 ∧ (iterate odd 1 0).P () = 0 ∧ (iterate odd 1 0).N () = 0 ∧
    (iterate odd 1 2).P () = 1 ∧ (iterate odd 1 2).N () = 1 ∧
    (compute [()] odd).P () = 2 ∧ (compute [()] odd).N () = 3 ∧
    check [()] odd (sample 2 3) = true ∧
    check [()] odd (sample 1 3) = false ∧ check [()] odd (sample 2 1) = false :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl,rfl,rfl,rfl,rfl⟩

def missed : Table Bool := ⟨fun a => if a then 0 else 2,fun _ => 0,fun _ => 0⟩

theorem incomplete :
    check [false] (fun _ => []) missed = true ∧ ¬Fixed (fun _ => []) 1 missed := by
  refine ⟨rfl,?_⟩
  intro h
  have bad : 0 = 2 := (h true).1
  cases bad
end IterationControls

#print axioms climbs
#print axioms least
#print axioms boundedWeight
#print axioms stable
#print axioms cutoff
#print axioms computed
#print axioms listed
#print axioms checked
#print axioms replay
#print axioms IterationControls.cycle
#print axioms IterationControls.incomplete

end Lion.Balance
