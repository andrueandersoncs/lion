import Produce

namespace Lion.Balance
open Rank.Local Rank.Produce

variable {A : Type} {n d i j : Nat} {r : Rules A} {t u : Table A}

-- The least k within the bound with q ≤ k(n+1), saturating at the bound.
def rounded (n q : Nat) : Nat → Nat
  | 0 => 0
  | k+1 => if q ≤ k*(n+1) then rounded n q k else k+1

def cap (n : Nat) := (n+1)*(n+1)

def decode (n : Nat) (t : Table A) : Table A :=
  ⟨t.P, fun a => rounded n (t.N a) (n+1), fun a => cap n - t.N a⟩

def dual (n : Nat) (t : Table A) : Lit A → Nat
  | .pos a => t.N a
  | .neg a => t.P a * (n+1)

def challenge (r : Rules A) (n : Nat) (t : Table A) (a : A) :=
  high (low (dual n t) (cap n)) (r a)

def step (r : Rules A) (n : Nat) (t : Table A) : Table A :=
  ⟨yes r n (decode n t), fun a => (challenge r n t a).pred, fun _ => 0⟩

def Fixed (r : Rules A) (n : Nat) (t : Table A) := Flat t (step r n t)

theorem roundCap (n q k : Nat) : rounded n q k ≤ k := by
  induction k with
  | zero => exact Nat.le_refl _
  | succ k ih =>
    rw [rounded]; split
    · exact Nat.le_succ_of_le ih
    · exact Nat.le_refl _

theorem roundCut (n q k : Nat) (lt : d < k) :
    rounded n q k ≤ d ↔ q ≤ d * (n+1) := by
  induction k with
  | zero => cases lt
  | succ k ih =>
    rw [rounded]
    split
    · rename_i h
      cases Nat.eq_or_lt_of_le (Nat.le_of_lt_succ lt) with
      | inl e => cases e; exact ⟨fun _ => h, fun _ => roundCap _ _ _⟩
      | inr smaller => exact ih smaller
    · rename_i h
      exact ⟨fun v => False.elim (Nat.not_le.mpr lt v),
        fun v => False.elim (h (Nat.le_trans v
          (Nat.mul_le_mul_right _ (Nat.le_of_lt_succ lt))))⟩

theorem roundMap (h : i ≤ j) (n k : Nat) : rounded n i k ≤ rounded n j k := by
  cases Nat.eq_or_lt_of_le (roundCap n j k) with
  | inl e => rw [e]; exact roundCap _ _ _
  | inr lt => exact (roundCut n i k lt).mpr (Nat.le_trans h
      ((roundCut n j k lt).mp (Nat.le_refl _)))

theorem monotone (h : Below t u) (r : Rules A) (n : Nat) :
    Below (step r n t) (step r n u) := by
  have dec : Below (decode n t) (decode n u) :=
    fun a => ⟨(h a).1,roundMap (h a).2 n _⟩
  have more (l : Lit A) : dual n t l ≤ dual n u l := by
    cases l with
    | pos a => exact (h a).2
    | neg a => exact Nat.mul_le_mul_right _ (h a).1
  exact fun a => ⟨(stepUp dec r n 0 0 a).1,
    Nat.pred_le_pred (highMap (lowMap more _) (r a))⟩

theorem ceilingRaw (r : Rules A) (n : Nat) (t : Table A) (a : A) :
    challenge r n t a ≤ cap n :=
  (upper _).mpr fun _ _ => ceiling _ _

#print axioms roundCap
#print axioms roundCut
#print axioms roundMap
#print axioms monotone
#print axioms ceilingRaw
end Lion.Balance
