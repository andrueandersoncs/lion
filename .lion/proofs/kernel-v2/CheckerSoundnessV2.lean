import CanonicalData
import DeBruijnKernel
import ChaseEUF
import Temporal
import Fairness

/- KERNEL.P6 (CheckerSoundnessV2).
   Closes the five remaining De Bruijn proof-checker & temporal verification gaps
   between `kernel-v2` Lean proofs and `@lionlang/core`:
     1. Exact-Q strict & non-strict Farkas + generalized integer linear dichotomy
        (`linSplit`) soundness (`checkFarkasRat_sound`, `checkFarkasSplitRat_sound`).
     2. Exact-Q multivariate polynomial Sum-of-Squares soundness (`checkSosMultiRat_sound`).
     3. DPLL(T) UNSAT + theory-lemma combination soundness (`checkDpllT_sound`),
        instantiated for exact-Q Farkas and ChaseEUF congruence conflict clauses.
     4. Executable O(k) k-induction checker soundness (`checkFinKInduction_sound`),
        bridging directly to Phase 2 `Temporal.k_induction_sound`.
     5. Strong-Fairness (`SF`) well-founded ranking liveness (`sf_ranking_liveness`)
        and Run-verified Büchi lasso acceptance (`lasso_run_accepts_buchi`). -/
namespace Lion.KernelV2.CheckerSoundnessV2

open Lion.KernelV2.CanonicalData
open Lion.KernelV2.DeBruijnKernel
open Lion.KernelV2.ChaseEUF
open Lion.KernelV2.Temporal
open Lion.KernelV2.Fairness

/-! ## 0. Exact Rational (`QRat`) Order & Field Helpers -/

namespace QRatExt

def zero : QRat := QRat.ofInt 0
def one : QRat := QRat.ofInt 1

def lt (a b : QRat) : Prop :=
  a.num * (b.den : Int) < b.num * (a.den : Int)

def ltB (a b : QRat) : Bool :=
  decide (a.num * (b.den : Int) < b.num * (a.den : Int))

theorem ltB_iff (a b : QRat) : ltB a b = true ↔ lt a b := by
  simp [ltB, lt]

theorem lt_irrefl (a : QRat) : ¬ lt a a := by
  unfold lt; omega

theorem lt_of_le_of_lt {a b c : QRat} (hab : QRat.le a b) (hbc : lt b c) : lt a c := by
  have hb0 : (0 : Int) < (b.den : Int) := by have := b.denPos; omega
  have ha0 : (0 : Int) < (a.den : Int) := by have := a.denPos; omega
  have hc0 : (0 : Int) < (c.den : Int) := by have := c.denPos; omega
  have h1 : a.num * (b.den : Int) * (c.den : Int) ≤ b.num * (a.den : Int) * (c.den : Int) :=
    Int.mul_le_mul_of_nonneg_right hab (by omega)
  have h2 : b.num * (c.den : Int) * (a.den : Int) < c.num * (b.den : Int) * (a.den : Int) :=
    Int.mul_lt_mul_of_pos_right hbc ha0
  have e1 : a.num * (c.den : Int) * (b.den : Int) = a.num * (b.den : Int) * (c.den : Int) := by
    rw [Int.mul_right_comm]
  have e2 : b.num * (a.den : Int) * (c.den : Int) = b.num * (c.den : Int) * (a.den : Int) := by
    rw [Int.mul_right_comm]
  have e3 : c.num * (b.den : Int) * (a.den : Int) = c.num * (a.den : Int) * (b.den : Int) := by
    rw [Int.mul_right_comm]
  have hmul : a.num * (c.den : Int) * (b.den : Int) < c.num * (a.den : Int) * (b.den : Int) := by
    rw [e1, ← e3]
    exact Int.lt_of_le_of_lt h1 (e2 ▸ h2)
  by_cases hlt : a.num * (c.den : Int) < c.num * (a.den : Int)
  · exact hlt
  · exfalso
    have hge : c.num * (a.den : Int) ≤ a.num * (c.den : Int) := by omega
    have hgeM := Int.mul_le_mul_of_nonneg_right hge (show (0 : Int) ≤ (b.den : Int) by omega)
    omega

theorem lt_of_lt_of_le {a b c : QRat} (hab : lt a b) (hbc : QRat.le b c) : lt a c := by
  have hb0 : (0 : Int) < (b.den : Int) := by have := b.denPos; omega
  have ha0 : (0 : Int) < (a.den : Int) := by have := a.denPos; omega
  have hc0 : (0 : Int) < (c.den : Int) := by have := c.denPos; omega
  have h1 : a.num * (b.den : Int) * (c.den : Int) < b.num * (a.den : Int) * (c.den : Int) :=
    Int.mul_lt_mul_of_pos_right hab hc0
  have h2 : b.num * (c.den : Int) * (a.den : Int) ≤ c.num * (b.den : Int) * (a.den : Int) :=
    Int.mul_le_mul_of_nonneg_right hbc (by omega)
  have e1 : a.num * (c.den : Int) * (b.den : Int) = a.num * (b.den : Int) * (c.den : Int) := by
    rw [Int.mul_right_comm]
  have e2 : b.num * (a.den : Int) * (c.den : Int) = b.num * (c.den : Int) * (a.den : Int) := by
    rw [Int.mul_right_comm]
  have e3 : c.num * (b.den : Int) * (a.den : Int) = c.num * (a.den : Int) * (b.den : Int) := by
    rw [Int.mul_right_comm]
  have hmul : a.num * (c.den : Int) * (b.den : Int) < c.num * (a.den : Int) * (b.den : Int) := by
    rw [e1, ← e3]
    exact Int.lt_of_lt_of_le h1 (e2 ▸ h2)
  by_cases hlt : a.num * (c.den : Int) < c.num * (a.den : Int)
  · exact hlt
  · exfalso
    have hge : c.num * (a.den : Int) ≤ a.num * (c.den : Int) := by omega
    have hgeM := Int.mul_le_mul_of_nonneg_right hge (show (0 : Int) ≤ (b.den : Int) by omega)
    omega

theorem le_of_equiv {a b : QRat} (h : QRat.equiv a b) : QRat.le a b := by
  unfold QRat.le; unfold QRat.equiv at h; omega

theorem le_of_lt {a b : QRat} (h : lt a b) : QRat.le a b := by
  unfold QRat.le; unfold lt at h; omega

theorem equiv_le_iff {a a' b b' : QRat} (ha : QRat.equiv a a') (hb : QRat.equiv b b') :
    QRat.le a b ↔ QRat.le a' b' :=
  ⟨fun h => QRat.le_trans (le_of_equiv ha.symm) (QRat.le_trans h (le_of_equiv hb)),
   fun h => QRat.le_trans (le_of_equiv ha) (QRat.le_trans h (le_of_equiv hb.symm))⟩

theorem equiv_lt_iff {a a' b b' : QRat} (ha : QRat.equiv a a') (hb : QRat.equiv b b') :
    lt a b ↔ lt a' b' :=
  ⟨fun h => lt_of_le_of_lt (le_of_equiv ha.symm) (lt_of_lt_of_le h (le_of_equiv hb)),
   fun h => lt_of_le_of_lt (le_of_equiv ha) (lt_of_lt_of_le h (le_of_equiv hb.symm))⟩

theorem add_equiv_congr {a a' b b' : QRat} (ha : QRat.equiv a a') (hb : QRat.equiv b b') :
    QRat.equiv (QRat.add a b) (QRat.add a' b') := by
  unfold QRat.equiv QRat.add at *
  dsimp only at *
  have h1 : a.num * (b.den : Int) * ((a'.den : Int) * (b'.den : Int)) =
            (a.num * (a'.den : Int)) * ((b.den : Int) * (b'.den : Int)) := by
    rw [Int.mul_assoc, Int.mul_left_comm (b.den : Int), ← Int.mul_assoc]
  have h2 : b.num * (a.den : Int) * ((a'.den : Int) * (b'.den : Int)) =
            (b.num * (b'.den : Int)) * ((a.den : Int) * (a'.den : Int)) := by
    rw [Int.mul_assoc, Int.mul_comm (a'.den : Int) (b'.den : Int),
        Int.mul_left_comm (a.den : Int), ← Int.mul_assoc]
  have h3 : a'.num * (b'.den : Int) * ((a.den : Int) * (b.den : Int)) =
            (a'.num * (a.den : Int)) * ((b.den : Int) * (b'.den : Int)) := by ac_rfl
  have h4 : b'.num * (a'.den : Int) * ((a.den : Int) * (b.den : Int)) =
            (b'.num * (b.den : Int)) * ((a.den : Int) * (a'.den : Int)) := by ac_rfl
  simp only [Int.natCast_mul, Int.add_mul]
  rw [h1, h2, h3, h4, ha, hb]

theorem mul_equiv_congr {a a' b b' : QRat} (ha : QRat.equiv a a') (hb : QRat.equiv b b') :
    QRat.equiv (QRat.mul a b) (QRat.mul a' b') := by
  unfold QRat.equiv QRat.mul at *
  dsimp only at *
  simp only [Int.natCast_mul]
  have h1 : a.num * b.num * ((a'.den : Int) * (b'.den : Int)) =
            (a.num * (a'.den : Int)) * (b.num * (b'.den : Int)) := by ac_rfl
  have h2 : a'.num * b'.num * ((a.den : Int) * (b.den : Int)) =
            (a'.num * (a.den : Int)) * (b'.num * (b.den : Int)) := by ac_rfl
  rw [h1, h2, ha, hb]

theorem add_assoc (a b c : QRat) :
    QRat.equiv (QRat.add (QRat.add a b) c) (QRat.add a (QRat.add b c)) := by
  unfold QRat.equiv QRat.add
  dsimp only
  simp only [Int.natCast_mul, Int.add_mul, Int.mul_add]
  have e1 : a.num * (b.den : Int) * (c.den : Int) * ((a.den : Int) * ((b.den : Int) * (c.den : Int))) =
            a.num * ((b.den : Int) * (c.den : Int)) * ((a.den : Int) * (b.den : Int) * (c.den : Int)) := by ac_rfl
  have e2 : b.num * (a.den : Int) * (c.den : Int) * ((a.den : Int) * ((b.den : Int) * (c.den : Int))) =
            b.num * (c.den : Int) * (a.den : Int) * ((a.den : Int) * (b.den : Int) * (c.den : Int)) := by ac_rfl
  have e3 : c.num * ((a.den : Int) * (b.den : Int)) * ((a.den : Int) * ((b.den : Int) * (c.den : Int))) =
            c.num * (b.den : Int) * (a.den : Int) * ((a.den : Int) * (b.den : Int) * (c.den : Int)) := by ac_rfl
  rw [e1, e2, e3, Int.add_assoc]

theorem zero_add (a : QRat) : QRat.equiv (QRat.add zero a) a := by
  exact QRat.equiv_trans (QRat.add_comm zero a) (QRat.add_zero a)

theorem mul_one (a : QRat) : QRat.equiv (QRat.mul a one) a := by
  unfold QRat.equiv QRat.mul one QRat.ofInt
  dsimp only
  simp

theorem one_mul (a : QRat) : QRat.equiv (QRat.mul one a) a :=
  QRat.equiv_trans (QRat.mul_comm one a) (mul_one a)

theorem zero_mul (a : QRat) : QRat.equiv (QRat.mul zero a) zero := by
  unfold QRat.equiv QRat.mul zero QRat.ofInt
  dsimp only
  simp

theorem mul_zero (a : QRat) : QRat.equiv (QRat.mul a zero) zero :=
  QRat.equiv_trans (QRat.mul_comm a zero) (zero_mul a)

theorem mul_assoc (a b c : QRat) :
    QRat.equiv (QRat.mul (QRat.mul a b) c) (QRat.mul a (QRat.mul b c)) := by
  unfold QRat.equiv QRat.mul
  dsimp only
  simp only [Int.natCast_mul]
  ac_rfl

theorem mul_add (a b c : QRat) :
    QRat.equiv (QRat.mul a (QRat.add b c)) (QRat.add (QRat.mul a b) (QRat.mul a c)) := by
  unfold QRat.equiv QRat.mul QRat.add
  dsimp only
  simp only [Int.natCast_mul, Int.mul_add, Int.add_mul]
  have h1 : a.num * (b.num * (c.den : Int)) * ((a.den : Int) * (b.den : Int) * ((a.den : Int) * (c.den : Int))) =
            a.num * b.num * ((a.den : Int) * (c.den : Int)) * ((a.den : Int) * ((b.den : Int) * (c.den : Int))) := by ac_rfl
  have h2 : a.num * (c.num * (b.den : Int)) * ((a.den : Int) * (b.den : Int) * ((a.den : Int) * (c.den : Int))) =
            a.num * c.num * ((a.den : Int) * (b.den : Int)) * ((a.den : Int) * ((b.den : Int) * (c.den : Int))) := by ac_rfl
  rw [h1, h2]

theorem add_mul (a b c : QRat) :
    QRat.equiv (QRat.mul (QRat.add a b) c) (QRat.add (QRat.mul a c) (QRat.mul b c)) := by
  exact QRat.equiv_trans (QRat.mul_comm _ _)
    (QRat.equiv_trans (mul_add c a b)
      (add_equiv_congr (QRat.mul_comm c a) (QRat.mul_comm c b)))

theorem add_le_add {a b c d : QRat} (hab : QRat.le a b) (hcd : QRat.le c d) :
    QRat.le (QRat.add a c) (QRat.add b d) := by
  unfold QRat.le QRat.add at *
  dsimp only
  simp only [Int.natCast_mul, Int.add_mul]
  have ha0 : (0 : Int) ≤ (a.den : Int) := by omega
  have hb0 : (0 : Int) ≤ (b.den : Int) := by omega
  have hc0 : (0 : Int) ≤ (c.den : Int) := by omega
  have hd0 : (0 : Int) ≤ (d.den : Int) := by omega
  have h1 : a.num * (b.den : Int) * ((c.den : Int) * (d.den : Int)) ≤
            b.num * (a.den : Int) * ((c.den : Int) * (d.den : Int)) :=
    Int.mul_le_mul_of_nonneg_right hab (Int.mul_nonneg hc0 hd0)
  have h2 : c.num * (d.den : Int) * ((a.den : Int) * (b.den : Int)) ≤
            d.num * (c.den : Int) * ((a.den : Int) * (b.den : Int)) :=
    Int.mul_le_mul_of_nonneg_right hcd (Int.mul_nonneg ha0 hb0)
  have e1 : a.num * (c.den : Int) * ((b.den : Int) * (d.den : Int)) =
            a.num * (b.den : Int) * ((c.den : Int) * (d.den : Int)) := by ac_rfl
  have e2 : b.num * (d.den : Int) * ((a.den : Int) * (c.den : Int)) =
            b.num * (a.den : Int) * ((c.den : Int) * (d.den : Int)) := by ac_rfl
  have e3 : c.num * (a.den : Int) * ((b.den : Int) * (d.den : Int)) =
            c.num * (d.den : Int) * ((a.den : Int) * (b.den : Int)) := by ac_rfl
  have e4 : d.num * (b.den : Int) * ((a.den : Int) * (c.den : Int)) =
            d.num * (c.den : Int) * ((a.den : Int) * (b.den : Int)) := by ac_rfl
  rw [e1, e2, e3, e4]
  omega

theorem add_lt_add_of_lt_of_le {a b c d : QRat} (hab : lt a b) (hcd : QRat.le c d) :
    lt (QRat.add a c) (QRat.add b d) := by
  unfold lt QRat.le QRat.add at *
  dsimp only
  simp only [Int.natCast_mul, Int.add_mul]
  have ha0 : (0 : Int) ≤ (a.den : Int) := by omega
  have hb0 : (0 : Int) ≤ (b.den : Int) := by omega
  have hc0 : (0 : Int) < (c.den : Int) := by have := c.denPos; omega
  have hd0 : (0 : Int) < (d.den : Int) := by have := d.denPos; omega
  have h1 : a.num * (b.den : Int) * ((c.den : Int) * (d.den : Int)) <
            b.num * (a.den : Int) * ((c.den : Int) * (d.den : Int)) :=
    Int.mul_lt_mul_of_pos_right hab (Int.mul_pos hc0 hd0)
  have h2 : c.num * (d.den : Int) * ((a.den : Int) * (b.den : Int)) ≤
            d.num * (c.den : Int) * ((a.den : Int) * (b.den : Int)) :=
    Int.mul_le_mul_of_nonneg_right hcd (Int.mul_nonneg ha0 hb0)
  have e1 : a.num * (c.den : Int) * ((b.den : Int) * (d.den : Int)) =
            a.num * (b.den : Int) * ((c.den : Int) * (d.den : Int)) := by ac_rfl
  have e2 : b.num * (d.den : Int) * ((a.den : Int) * (c.den : Int)) =
            b.num * (a.den : Int) * ((c.den : Int) * (d.den : Int)) := by ac_rfl
  have e3 : c.num * (a.den : Int) * ((b.den : Int) * (d.den : Int)) =
            c.num * (d.den : Int) * ((a.den : Int) * (b.den : Int)) := by ac_rfl
  have e4 : d.num * (b.den : Int) * ((a.den : Int) * (c.den : Int)) =
            d.num * (c.den : Int) * ((a.den : Int) * (b.den : Int)) := by ac_rfl
  rw [e1, e2, e3, e4]
  omega

theorem add_lt_add_of_le_of_lt {a b c d : QRat} (hab : QRat.le a b) (hcd : lt c d) :
    lt (QRat.add a c) (QRat.add b d) := by
  exact (equiv_lt_iff (QRat.add_comm a c) (QRat.add_comm b d)).mpr (add_lt_add_of_lt_of_le hcd hab)

theorem nonneg_iff (w : QRat) : QRat.le zero w ↔ 0 ≤ w.num := by
  unfold QRat.le zero QRat.ofInt
  dsimp only
  simp

theorem pos_iff (w : QRat) : lt zero w ↔ 0 < w.num := by
  unfold lt zero QRat.ofInt
  dsimp only
  simp

theorem eq_zero_iff (w : QRat) : QRat.equiv w zero ↔ w.num = 0 := by
  unfold QRat.equiv zero QRat.ofInt
  dsimp only
  simp

theorem mul_le_mul_of_nonneg_left {w a b : QRat} (hw : QRat.le zero w) (hab : QRat.le a b) :
    QRat.le (QRat.mul w a) (QRat.mul w b) := by
  have hwn : 0 ≤ w.num := (nonneg_iff w).mp hw
  have hwd : (0 : Int) ≤ (w.den : Int) := by omega
  unfold QRat.le QRat.mul at *
  dsimp only
  simp only [Int.natCast_mul]
  have h1 : w.num * (a.num * (b.den : Int)) ≤ w.num * (b.num * (a.den : Int)) :=
    Int.mul_le_mul_of_nonneg_left hab hwn
  have h2 := Int.mul_le_mul_of_nonneg_right h1 hwd
  have e1 : w.num * a.num * ((w.den : Int) * (b.den : Int)) =
            w.num * (a.num * (b.den : Int)) * (w.den : Int) := by ac_rfl
  have e2 : w.num * b.num * ((w.den : Int) * (a.den : Int)) =
            w.num * (b.num * (a.den : Int)) * (w.den : Int) := by ac_rfl
  rw [e1, e2]
  exact h2

theorem mul_lt_mul_of_pos_left {w a b : QRat} (hw : lt zero w) (hab : lt a b) :
    lt (QRat.mul w a) (QRat.mul w b) := by
  have hwn : 0 < w.num := (pos_iff w).mp hw
  have hwd : (0 : Int) < (w.den : Int) := by have := w.denPos; omega
  unfold lt QRat.mul at *
  dsimp only
  simp only [Int.natCast_mul]
  have h1 : w.num * (a.num * (b.den : Int)) < w.num * (b.num * (a.den : Int)) :=
    Int.mul_lt_mul_of_pos_left hab hwn
  have h2 := Int.mul_lt_mul_of_pos_right h1 hwd
  have e1 : w.num * a.num * ((w.den : Int) * (b.den : Int)) =
            w.num * (a.num * (b.den : Int)) * (w.den : Int) := by ac_rfl
  have e2 : w.num * b.num * ((w.den : Int) * (a.den : Int)) =
            w.num * (b.num * (a.den : Int)) * (w.den : Int) := by ac_rfl
  rw [e1, e2]
  exact h2

theorem sq_nonneg (a : QRat) : QRat.le zero (QRat.mul a a) := by
  rw [nonneg_iff]
  unfold QRat.mul
  dsimp only
  by_cases ha : 0 ≤ a.num
  · exact Int.mul_nonneg ha ha
  · have hpos : 0 ≤ -a.num := by omega
    have hmul : 0 ≤ (-a.num) * (-a.num) := Int.mul_nonneg hpos hpos
    simpa [Int.neg_mul_neg] using hmul

theorem ofInt_add (a b : Int) :
    QRat.equiv (QRat.add (QRat.ofInt a) (QRat.ofInt b)) (QRat.ofInt (a + b)) := by
  unfold QRat.equiv QRat.add QRat.ofInt; dsimp only; simp

theorem ofInt_mul (a b : Int) :
    QRat.equiv (QRat.mul (QRat.ofInt a) (QRat.ofInt b)) (QRat.ofInt (a * b)) := rfl

theorem ofInt_le_iff (a b : Int) : QRat.le (QRat.ofInt a) (QRat.ofInt b) ↔ a ≤ b := by
  simp [QRat.le, QRat.ofInt]

end QRatExt

/-! ## 1. Exact-Q Strict/Non-Strict Farkas & Generalized Integer `linSplit` Soundness -/

structure RatLinIneq where
  coeffs : List QRat
  rhs : QRat
  strict : Bool := false

def evalRatLin : List QRat → (Nat → QRat) → Nat → QRat
  | [], _, _ => QRatExt.zero
  | c :: cs, x, idx => QRat.add (QRat.mul c (x idx)) (evalRatLin cs x (idx + 1))

def SatRatIneq (x : Nat → QRat) (q : RatLinIneq) : Prop :=
  if q.strict then QRatExt.lt (evalRatLin q.coeffs x 0) q.rhs
  else QRat.le (evalRatLin q.coeffs x 0) q.rhs

def SatRatSys (x : Nat → QRat) (sys : List RatLinIneq) : Prop :=
  ∀ q, q ∈ sys → SatRatIneq x q

def rVecAdd : List QRat → List QRat → List QRat
  | [], ys => ys
  | xs, [] => xs
  | x :: xs, y :: ys => QRat.add x y :: rVecAdd xs ys

def rVecScale (w : QRat) : List QRat → List QRat
  | [] => []
  | c :: cs => QRat.mul w c :: rVecScale w cs

theorem evalRatLin_rVecAdd (a b : List QRat) (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalRatLin (rVecAdd a b) x idx)
      (QRat.add (evalRatLin a x idx) (evalRatLin b x idx)) := by
  induction a generalizing b idx with
  | nil =>
    simp only [rVecAdd, evalRatLin]
    exact (QRatExt.zero_add _).symm
  | cons ca as ih =>
    cases b with
    | nil =>
      simp only [rVecAdd, evalRatLin]
      exact (QRat.add_zero _).symm
    | cons cb bs =>
      simp only [rVecAdd, evalRatLin]
      have hHead := QRatExt.add_mul ca cb (x idx)
      have hTail := ih bs (idx + 1)
      have hStep := QRatExt.add_equiv_congr hHead hTail
      -- Reassociate `(a1 + b1) + (a2 + b2) ~ (a1 + a2) + (b1 + b2)`.
      have hReassoc :
          QRat.equiv
            (QRat.add (QRat.add (QRat.mul ca (x idx)) (QRat.mul cb (x idx)))
              (QRat.add (evalRatLin as x (idx + 1)) (evalRatLin bs x (idx + 1))))
            (QRat.add (QRat.add (QRat.mul ca (x idx)) (evalRatLin as x (idx + 1)))
              (QRat.add (QRat.mul cb (x idx)) (evalRatLin bs x (idx + 1)))) := by
        apply QRat.equiv_trans (QRatExt.add_assoc _ _ _)
        apply QRat.equiv_trans ?_ (QRatExt.add_assoc _ _ _).symm
        apply QRatExt.add_equiv_congr (QRat.equiv_refl _)
        apply QRat.equiv_trans (QRatExt.add_assoc _ _ _).symm
        apply QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.add_comm _ _) (QRat.equiv_refl _))
        exact QRatExt.add_assoc _ _ _
      exact QRat.equiv_trans hStep hReassoc

theorem evalRatLin_rVecScale (w : QRat) (a : List QRat) (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalRatLin (rVecScale w a) x idx) (QRat.mul w (evalRatLin a x idx)) := by
  induction a generalizing idx with
  | nil =>
    simp only [rVecScale, evalRatLin]
    exact (QRatExt.mul_zero w).symm
  | cons ca as ih =>
    simp only [rVecScale, evalRatLin]
    have h1 := QRatExt.mul_assoc w ca (x idx)
    have h2 := ih (idx + 1)
    exact QRat.equiv_trans (QRatExt.add_equiv_congr h1 h2) (QRatExt.mul_add _ _ _).symm

def allZeroRatVec : List QRat → Bool
  | [] => true
  | c :: cs => QRat.eqB c QRatExt.zero && allZeroRatVec cs

theorem evalRatLin_allZero (cs : List QRat) (h : allZeroRatVec cs = true)
    (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalRatLin cs x idx) QRatExt.zero := by
  induction cs generalizing idx with
  | nil => exact QRat.equiv_refl _
  | cons c rest ih =>
    simp only [allZeroRatVec, Bool.and_eq_true, QRat.eqB_iff] at h
    simp only [evalRatLin]
    have hHead : QRat.equiv (QRat.mul c (x idx)) QRatExt.zero :=
      QRat.equiv_trans (QRatExt.mul_equiv_congr h.1 (QRat.equiv_refl _)) (QRatExt.zero_mul _)
    exact QRat.equiv_trans (QRatExt.add_equiv_congr hHead (ih h.2 (idx + 1))) (QRat.add_zero _)

def allNonnegRat : List QRat → Bool
  | [] => true
  | w :: ws => QRat.leB QRatExt.zero w && allNonnegRat ws

def combineRatLin : List QRat → List RatLinIneq → List QRat × QRat × Bool
  | [], _ => ([], QRatExt.zero, false)
  | _, [] => ([], QRatExt.zero, false)
  | w :: ws, q :: qs =>
    let (cs, r, usedStrict) := combineRatLin ws qs
    let nowStrict := q.strict && !(QRat.eqB w QRatExt.zero)
    (rVecAdd (rVecScale w q.coeffs) cs, QRat.add (QRat.mul w q.rhs) r, nowStrict || usedStrict)

theorem combineRatLin_sound (ws : List QRat) (sys : List RatLinIneq) (x : Nat → QRat)
    (hlen : ws.length = sys.length)
    (hpos : allNonnegRat ws = true)
    (hsat : SatRatSys x sys) :
    let comb := combineRatLin ws sys
    if comb.2.2 then QRatExt.lt (evalRatLin comb.1 x 0) comb.2.1
    else QRat.le (evalRatLin comb.1 x 0) comb.2.1 := by
  induction ws generalizing sys with
  | nil =>
    cases sys with
    | nil => exact QRat.le_refl _
    | cons _ _ => cases hlen
  | cons w ws ih =>
    cases sys with
    | nil => cases hlen
    | cons q qs =>
      simp only [List.length_cons, Nat.succ.injEq] at hlen
      simp only [allNonnegRat, Bool.and_eq_true, QRat.leB_iff] at hpos
      have hq : SatRatIneq x q := hsat q (.head _)
      have hrest := ih qs hlen hpos.2 (fun r hr => hsat r (.tail _ hr))
      dsimp only [combineRatLin] at hrest ⊢
      have hEqLhs :
          QRat.equiv
            (evalRatLin (rVecAdd (rVecScale w q.coeffs) (combineRatLin ws qs).1) x 0)
            (QRat.add (QRat.mul w (evalRatLin q.coeffs x 0)) (evalRatLin (combineRatLin ws qs).1 x 0)) :=
        QRat.equiv_trans (evalRatLin_rVecAdd _ _ x 0)
          (QRatExt.add_equiv_congr (evalRatLin_rVecScale w q.coeffs x 0) (QRat.equiv_refl _))
      have hqLe : QRat.le (evalRatLin q.coeffs x 0) q.rhs := by
        unfold SatRatIneq at hq
        cases hs : q.strict <;> simp [hs] at hq
        · exact hq
        · exact QRatExt.le_of_lt hq
      have hScaleLe : QRat.le (QRat.mul w (evalRatLin q.coeffs x 0)) (QRat.mul w q.rhs) :=
        QRatExt.mul_le_mul_of_nonneg_left hpos.1 hqLe
      cases hStrictNow : (q.strict && !(QRat.eqB w QRatExt.zero)) with
      | true =>
        simp only [Bool.true_or, ↓reduceIte]
        simp only [Bool.and_eq_true, Bool.not_eq_true'] at hStrictNow
        have hwPos : QRatExt.lt QRatExt.zero w := by
          have hwGe := (QRatExt.nonneg_iff w).mp hpos.1
          have hwNe : w.num ≠ 0 := by
            intro h0
            have heq : QRat.eqB w QRatExt.zero = true := (QRat.eqB_iff _ _).mpr ((QRatExt.eq_zero_iff w).mpr h0)
            rw [heq] at hStrictNow
            cases hStrictNow.2
          exact (QRatExt.pos_iff w).mpr (by omega)
        have hqLt : QRatExt.lt (evalRatLin q.coeffs x 0) q.rhs := by
          unfold SatRatIneq at hq; simp [hStrictNow.1] at hq; exact hq
        have hScaleLt : QRatExt.lt (QRat.mul w (evalRatLin q.coeffs x 0)) (QRat.mul w q.rhs) :=
          QRatExt.mul_lt_mul_of_pos_left hwPos hqLt
        have hRestLe : QRat.le (evalRatLin (combineRatLin ws qs).1 x 0) (combineRatLin ws qs).2.1 := by
          cases hru : (combineRatLin ws qs).2.2 <;> simp [hru] at hrest
          · exact hrest
          · exact QRatExt.le_of_lt hrest
        exact (QRatExt.equiv_lt_iff hEqLhs (QRat.equiv_refl _)).mpr
          (QRatExt.add_lt_add_of_lt_of_le hScaleLt hRestLe)
      | false =>
        simp only [Bool.false_or]
        cases hru : (combineRatLin ws qs).2.2 with
        | true =>
          simp only [hru, ↓reduceIte] at hrest ⊢
          exact (QRatExt.equiv_lt_iff hEqLhs (QRat.equiv_refl _)).mpr
            (QRatExt.add_lt_add_of_le_of_lt hScaleLe hrest)
        | false =>
          simp only [hru, Bool.false_eq_true, ↓reduceIte] at hrest ⊢
          exact (QRatExt.equiv_le_iff hEqLhs (QRat.equiv_refl _)).mpr
            (QRatExt.add_le_add hScaleLe hrest)

def checkFarkasRat (sys : List RatLinIneq) (ws : List QRat) : Bool :=
  !(ws.isEmpty) &&
  (ws.length == sys.length) &&
  allNonnegRat ws &&
  let comb := combineRatLin ws sys
  allZeroRatVec comb.1 &&
    (QRatExt.ltB comb.2.1 QRatExt.zero || (comb.2.2 && QRat.leB comb.2.1 QRatExt.zero))

theorem checkFarkasRat_sound (sys : List RatLinIneq) (ws : List QRat)
    (h : checkFarkasRat sys ws = true) : ∀ x : Nat → QRat, ¬ SatRatSys x sys := by
  intro x hsat
  unfold checkFarkasRat at h
  simp only [Bool.and_eq_true, Bool.or_eq_true, beq_iff_eq,
    QRatExt.ltB_iff, QRat.leB_iff] at h
  rcases h with ⟨⟨⟨_, hlen⟩, hpos⟩, ⟨hzero, hcontra⟩⟩
  have hcomb := combineRatLin_sound ws sys x hlen hpos hsat
  have hlhs := evalRatLin_allZero (combineRatLin ws sys).1 hzero x 0
  rcases hcontra with hlt0 | ⟨hstrict, hle0⟩
  · cases hru : (combineRatLin ws sys).2.2 <;> simp [hru] at hcomb
    · have h0le : QRat.le QRatExt.zero (combineRatLin ws sys).2.1 :=
        (QRatExt.equiv_le_iff hlhs (QRat.equiv_refl _)).mp hcomb
      exact QRatExt.lt_irrefl QRatExt.zero (QRatExt.lt_of_le_of_lt h0le hlt0)
    · have h0lt : QRatExt.lt QRatExt.zero (combineRatLin ws sys).2.1 :=
        (QRatExt.equiv_lt_iff hlhs (QRat.equiv_refl _)).mp hcomb
      exact QRatExt.lt_irrefl QRatExt.zero (QRatExt.lt_of_lt_of_le h0lt (QRatExt.le_of_lt hlt0))
  · simp [hstrict] at hcomb
    have h0lt : QRatExt.lt QRatExt.zero (combineRatLin ws sys).2.1 :=
      (QRatExt.equiv_lt_iff hlhs (QRat.equiv_refl _)).mp hcomb
    exact QRatExt.lt_irrefl QRatExt.zero (QRatExt.lt_of_lt_of_le h0lt hle0)

-- Generalized Farkas-Split over exact Q including integer linear dichotomy (`linSplit`).
inductive RatFarkasSplitCert where
  | farkas (weights : List QRat)
  | split (varIdx : Nat) (bound : Int) (left right : RatFarkasSplitCert)
  | linSplit (coeffs : List Int) (bound : Int) (left right : RatFarkasSplitCert)

def intVecToRat (cs : List Int) : List QRat := cs.map QRat.ofInt
def intValToRat (x : Nat → Int) : Nat → QRat := fun i => QRat.ofInt (x i)

theorem evalRatLin_intVec (cs : List Int) (x : Nat → Int) (idx : Nat) :
    QRat.equiv (evalRatLin (intVecToRat cs) (intValToRat x) idx) (QRat.ofInt (evalLin cs x idx)) := by
  induction cs generalizing idx with
  | nil => exact QRat.equiv_refl _
  | cons c rest ih =>
    simp only [intVecToRat, List.map_cons, evalRatLin, evalLin, intValToRat]
    exact QRat.equiv_trans
      (QRatExt.add_equiv_congr (QRatExt.ofInt_mul c (x idx)) (ih (idx + 1)))
      (QRatExt.ofInt_add _ _)

def checkFarkasSplitRat (sys : List RatLinIneq) : RatFarkasSplitCert → Bool
  | .farkas ws => checkFarkasRat sys ws
  | .split v k left right =>
    let leIneq : RatLinIneq := ⟨intVecToRat (unitVec v 1), QRat.ofInt k, false⟩
    let geIneq : RatLinIneq := ⟨intVecToRat (unitVec v (-1)), QRat.ofInt (-(k + 1)), false⟩
    checkFarkasSplitRat (leIneq :: sys) left && checkFarkasSplitRat (geIneq :: sys) right
  | .linSplit coeffs k left right =>
    let leIneq : RatLinIneq := ⟨intVecToRat coeffs, QRat.ofInt k, false⟩
    let geIneq : RatLinIneq := ⟨intVecToRat (coeffs.map (- ·)), QRat.ofInt (-(k + 1)), false⟩
    checkFarkasSplitRat (leIneq :: sys) left && checkFarkasSplitRat (geIneq :: sys) right

theorem evalLin_neg (cs : List Int) (x : Nat → Int) (idx : Nat) :
    evalLin (cs.map (- ·)) x idx = -(evalLin cs x idx) := by
  induction cs generalizing idx with
  | nil => rfl
  | cons c rest ih =>
    simp only [List.map_cons, evalLin, ih (idx + 1), Int.neg_mul]
    omega

theorem checkFarkasSplitRat_sound :
    ∀ (cert : RatFarkasSplitCert) (sys : List RatLinIneq),
      checkFarkasSplitRat sys cert = true → ∀ x : Nat → Int, ¬ SatRatSys (intValToRat x) sys
  | .farkas ws, sys, h, x => checkFarkasRat_sound sys ws h (intValToRat x)
  | .split v k left right, sys, h, x => by
    simp only [checkFarkasSplitRat, Bool.and_eq_true] at h
    intro hsat
    by_cases hle : x v ≤ k
    · apply checkFarkasSplitRat_sound left _ h.1 x
      intro q hq
      cases hq with
      | head =>
        unfold SatRatIneq; dsimp only
        have hEq := evalRatLin_intVec (unitVec v 1) x 0
        rw [evalLin_unitVec] at hEq
        simp only [Nat.zero_add, Int.one_mul] at hEq
        exact (QRatExt.equiv_le_iff hEq (QRat.equiv_refl _)).mpr ((QRatExt.ofInt_le_iff _ _).mpr hle)
      | tail _ hm => exact hsat q hm
    · apply checkFarkasSplitRat_sound right _ h.2 x
      intro q hq
      cases hq with
      | head =>
        unfold SatRatIneq; dsimp only
        have hEq := evalRatLin_intVec (unitVec v (-1)) x 0
        rw [evalLin_unitVec] at hEq
        simp only [Nat.zero_add] at hEq
        exact (QRatExt.equiv_le_iff hEq (QRat.equiv_refl _)).mpr
          ((QRatExt.ofInt_le_iff _ _).mpr (by omega))
      | tail _ hm => exact hsat q hm
  | .linSplit coeffs k left right, sys, h, x => by
    simp only [checkFarkasSplitRat, Bool.and_eq_true] at h
    intro hsat
    by_cases hle : evalLin coeffs x 0 ≤ k
    · apply checkFarkasSplitRat_sound left _ h.1 x
      intro q hq
      cases hq with
      | head =>
        unfold SatRatIneq; dsimp only
        exact (QRatExt.equiv_le_iff (evalRatLin_intVec coeffs x 0) (QRat.equiv_refl _)).mpr
          ((QRatExt.ofInt_le_iff _ _).mpr hle)
      | tail _ hm => exact hsat q hm
    · apply checkFarkasSplitRat_sound right _ h.2 x
      intro q hq
      cases hq with
      | head =>
        unfold SatRatIneq; dsimp only
        have hEq := evalRatLin_intVec (coeffs.map (- ·)) x 0
        rw [evalLin_neg] at hEq
        exact (QRatExt.equiv_le_iff hEq (QRat.equiv_refl _)).mpr
          ((QRatExt.ofInt_le_iff _ _).mpr (by omega))
      | tail _ hm => exact hsat q hm

/-! ## 2. Exact-Q Multivariate Polynomial Sum-of-Squares Soundness -/

abbrev ExpVec := List Nat
abbrev MultiPoly := List (ExpVec × QRat)

def qPow (a : QRat) : Nat → QRat
  | 0 => QRatExt.one
  | n + 1 => QRat.mul a (qPow a n)

theorem qPow_add (a : QRat) (m n : Nat) :
    QRat.equiv (qPow a (m + n)) (QRat.mul (qPow a m) (qPow a n)) := by
  induction m with
  | zero =>
    simp only [Nat.zero_add, qPow]
    exact (QRatExt.one_mul _).symm
  | succ k ih =>
    simp only [Nat.succ_add, qPow]
    exact QRat.equiv_trans (QRatExt.mul_equiv_congr (QRat.equiv_refl _) ih)
      (QRatExt.mul_assoc _ _ _).symm

def expAdd : ExpVec → ExpVec → ExpVec
  | [], bs => bs
  | as, [] => as
  | a :: as, b :: bs => (a + b) :: expAdd as bs

def expNorm : ExpVec → ExpVec
  | [] => []
  | a :: as =>
    match expNorm as with
    | [] => if a == 0 then [] else [a]
    | rest => a :: rest

def evalMono : ExpVec → (Nat → QRat) → Nat → QRat
  | [], _, _ => QRatExt.one
  | d :: ds, x, idx => QRat.mul (qPow (x idx) d) (evalMono ds x (idx + 1))

theorem evalMono_expAdd (a b : ExpVec) (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalMono (expAdd a b) x idx)
      (QRat.mul (evalMono a x idx) (evalMono b x idx)) := by
  induction a generalizing b idx with
  | nil =>
    simp only [expAdd, evalMono]
    exact (QRatExt.one_mul _).symm
  | cons da as ih =>
    cases b with
    | nil =>
      simp only [expAdd, evalMono]
      exact (QRatExt.mul_one _).symm
    | cons db bs =>
      simp only [expAdd, evalMono]
      have h1 := qPow_add (x idx) da db
      have h2 := ih bs (idx + 1)
      have hStep := QRatExt.mul_equiv_congr h1 h2
      have hReassoc :
          QRat.equiv
            (QRat.mul (QRat.mul (qPow (x idx) da) (qPow (x idx) db))
              (QRat.mul (evalMono as x (idx + 1)) (evalMono bs x (idx + 1))))
            (QRat.mul (QRat.mul (qPow (x idx) da) (evalMono as x (idx + 1)))
              (QRat.mul (qPow (x idx) db) (evalMono bs x (idx + 1)))) := by
        apply QRat.equiv_trans (QRatExt.mul_assoc _ _ _)
        apply QRat.equiv_trans ?_ (QRatExt.mul_assoc _ _ _).symm
        apply QRatExt.mul_equiv_congr (QRat.equiv_refl _)
        apply QRat.equiv_trans (QRatExt.mul_assoc _ _ _).symm
        apply QRat.equiv_trans (QRatExt.mul_equiv_congr (QRat.mul_comm _ _) (QRat.equiv_refl _))
        exact QRatExt.mul_assoc _ _ _
      exact QRat.equiv_trans hStep hReassoc

theorem evalMono_expNorm (e : ExpVec) (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalMono (expNorm e) x idx) (evalMono e x idx) := by
  induction e generalizing idx with
  | nil => exact QRat.equiv_refl _
  | cons d ds ih =>
    unfold expNorm
    have hTail := ih (idx + 1)
    cases hNorm : expNorm ds with
    | nil =>
      rw [hNorm] at hTail
      cases hd : (d == 0) with
      | true =>
        have hd0 : d = 0 := by simp at hd; exact hd
        subst hd0
        simp only [↓reduceIte, evalMono, qPow]
        exact QRat.equiv_trans (QRatExt.one_mul _).symm
          (QRatExt.mul_equiv_congr (QRat.equiv_refl _) hTail)
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte, evalMono]
        exact QRatExt.mul_equiv_congr (QRat.equiv_refl _) hTail
    | cons r rs =>
      rw [hNorm] at hTail
      simp only [evalMono]
      exact QRatExt.mul_equiv_congr (QRat.equiv_refl _) hTail

def evalMP : MultiPoly → (Nat → QRat) → QRat
  | [], _ => QRatExt.zero
  | (e, c) :: rest, x => QRat.add (QRat.mul c (evalMono e x 0)) (evalMP rest x)

def mpAdd (p q : MultiPoly) : MultiPoly := p ++ q

def mpScale (s : QRat) : MultiPoly → MultiPoly
  | [] => []
  | (e, c) :: rest => (e, QRat.mul s c) :: mpScale s rest

def mpMulTerm (e : ExpVec) (c : QRat) : MultiPoly → MultiPoly
  | [] => []
  | (e2, c2) :: rest => (expAdd e e2, QRat.mul c c2) :: mpMulTerm e c rest

def mpMul : MultiPoly → MultiPoly → MultiPoly
  | [], _ => []
  | (e, c) :: rest, q => mpAdd (mpMulTerm e c q) (mpMul rest q)

theorem evalMP_add (p q : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpAdd p q) x) (QRat.add (evalMP p x) (evalMP q x)) := by
  induction p with
  | nil => exact (QRatExt.zero_add _).symm
  | cons t rest ih =>
    rcases t with ⟨e, c⟩
    simp only [mpAdd, List.cons_append, evalMP]
    exact QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) ih)
      (QRatExt.add_assoc _ _ _).symm

theorem evalMP_scale (s : QRat) (p : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpScale s p) x) (QRat.mul s (evalMP p x)) := by
  induction p with
  | nil => exact (QRatExt.mul_zero s).symm
  | cons t rest ih =>
    rcases t with ⟨e, c⟩
    simp only [mpScale, evalMP]
    exact QRat.equiv_trans
      (QRatExt.add_equiv_congr (QRatExt.mul_assoc s c _) ih)
      (QRatExt.mul_add _ _ _).symm

theorem evalMP_mulTerm (e : ExpVec) (c : QRat) (q : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpMulTerm e c q) x)
      (QRat.mul (QRat.mul c (evalMono e x 0)) (evalMP q x)) := by
  induction q with
  | nil => exact (QRatExt.mul_zero _).symm
  | cons t rest ih =>
    rcases t with ⟨e2, c2⟩
    simp only [mpMulTerm, evalMP]
    have hHead :
        QRat.equiv
          (QRat.mul (QRat.mul c c2) (evalMono (expAdd e e2) x 0))
          (QRat.mul (QRat.mul c (evalMono e x 0)) (QRat.mul c2 (evalMono e2 x 0))) := by
      apply QRat.equiv_trans (QRatExt.mul_equiv_congr (QRat.equiv_refl _) (evalMono_expAdd e e2 x 0))
      apply QRat.equiv_trans (QRatExt.mul_assoc _ _ _)
      apply QRat.equiv_trans ?_ (QRatExt.mul_assoc _ _ _).symm
      apply QRatExt.mul_equiv_congr (QRat.equiv_refl _)
      apply QRat.equiv_trans (QRatExt.mul_assoc _ _ _).symm
      apply QRat.equiv_trans (QRatExt.mul_equiv_congr (QRat.mul_comm _ _) (QRat.equiv_refl _))
      exact QRatExt.mul_assoc _ _ _
    exact QRat.equiv_trans (QRatExt.add_equiv_congr hHead ih) (QRatExt.mul_add _ _ _).symm

theorem evalMP_mul (p q : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpMul p q) x) (QRat.mul (evalMP p x) (evalMP q x)) := by
  induction p with
  | nil => exact (QRatExt.zero_mul _).symm
  | cons t rest ih =>
    rcases t with ⟨e, c⟩
    simp only [mpMul, evalMP]
    exact QRat.equiv_trans (evalMP_add _ _ x)
      (QRat.equiv_trans (QRatExt.add_equiv_congr (evalMP_mulTerm e c q x) ih)
        (QRatExt.add_mul _ _ _).symm)

-- Canonical term collection merges duplicate exponent vectors by summing rational coefficients.
def mpInsert (e : ExpVec) (c : QRat) : MultiPoly → MultiPoly
  | [] => [(e, c)]
  | (e', c') :: rest =>
    if e == e' then (e', QRat.add c c') :: rest
    else (e', c') :: mpInsert e c rest

theorem evalMP_mpInsert (e : ExpVec) (c : QRat) (acc : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpInsert e c acc) x)
      (QRat.add (QRat.mul c (evalMono e x 0)) (evalMP acc x)) := by
  induction acc with
  | nil => exact QRat.equiv_refl _
  | cons t rest ih =>
    rcases t with ⟨e', c'⟩
    unfold mpInsert
    cases heq : (e == e') with
    | true =>
      have hSame : e = e' := by simp at heq; exact heq
      subst hSame
      simp only [↓reduceIte, evalMP]
      exact QRat.equiv_trans
        (QRatExt.add_equiv_congr (QRatExt.add_mul c c' _) (QRat.equiv_refl _))
        (QRatExt.add_assoc _ _ _)
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte, evalMP]
      apply QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) ih)
      apply QRat.equiv_trans (QRatExt.add_assoc _ _ _).symm
      apply QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.add_comm _ _) (QRat.equiv_refl _))
      exact QRatExt.add_assoc _ _ _

def mpCollect : MultiPoly → MultiPoly
  | [] => []
  | (e, c) :: rest => mpInsert (expNorm e) c (mpCollect rest)

theorem evalMP_mpCollect (p : MultiPoly) (x : Nat → QRat) :
    QRat.equiv (evalMP (mpCollect p) x) (evalMP p x) := by
  induction p with
  | nil => exact QRat.equiv_refl _
  | cons t rest ih =>
    rcases t with ⟨e, c⟩
    simp only [mpCollect, evalMP]
    exact QRat.equiv_trans (evalMP_mpInsert (expNorm e) c (mpCollect rest) x)
      (QRatExt.add_equiv_congr
        (QRatExt.mul_equiv_congr (QRat.equiv_refl _) (evalMono_expNorm e x 0)) ih)

def mpAllZero : MultiPoly → Bool
  | [] => true
  | (_, c) :: rest => QRat.eqB c QRatExt.zero && mpAllZero rest

theorem evalMP_allZero (p : MultiPoly) (h : mpAllZero p = true) (x : Nat → QRat) :
    QRat.equiv (evalMP p x) QRatExt.zero := by
  induction p with
  | nil => exact QRat.equiv_refl _
  | cons t rest ih =>
    rcases t with ⟨e, c⟩
    simp only [mpAllZero, Bool.and_eq_true, QRat.eqB_iff] at h
    simp only [evalMP]
    have hHead : QRat.equiv (QRat.mul c (evalMono e x 0)) QRatExt.zero :=
      QRat.equiv_trans (QRatExt.mul_equiv_congr h.1 (QRat.equiv_refl _)) (QRatExt.zero_mul _)
    exact QRat.equiv_trans (QRatExt.add_equiv_congr hHead (ih h.2)) (QRat.add_zero _)

def mpEq (p q : MultiPoly) : Bool :=
  mpAllZero (mpCollect (mpAdd p (mpScale (QRat.ofInt (-1)) q)))

theorem mpEq_sound (p q : MultiPoly) (h : mpEq p q = true) (x : Nat → QRat) :
    QRat.equiv (evalMP p x) (evalMP q x) := by
  have hz := evalMP_allZero _ h x
  have hcol := evalMP_mpCollect (mpAdd p (mpScale (QRat.ofInt (-1)) q)) x
  have hsum := QRat.equiv_trans (evalMP_add p (mpScale (QRat.ofInt (-1)) q) x).symm
    (QRat.equiv_trans hcol.symm hz)
  have hsc := evalMP_scale (QRat.ofInt (-1)) q x
  have hcomb : QRat.equiv (QRat.add (evalMP p x) (QRat.mul (QRat.ofInt (-1)) (evalMP q x))) QRatExt.zero :=
    QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) hsc.symm) hsum
  unfold QRatExt.zero at hcomb
  unfold QRat.equiv QRat.add QRat.mul QRat.ofInt at hcomb
  unfold QRat.equiv
  dsimp only at hcomb ⊢
  simp only [Nat.one_mul, Int.ofNat_one, Int.mul_one, Int.zero_mul, Int.neg_mul, Int.one_mul] at hcomb
  omega

def sosMultiSum : List (QRat × MultiPoly) → MultiPoly
  | [] => []
  | (c, q) :: rest => mpAdd (mpScale c (mpMul q q)) (sosMultiSum rest)

def checkSosMultiTerms : List (QRat × MultiPoly) → Bool
  | [] => true
  | (c, _) :: rest => QRat.leB QRatExt.zero c && checkSosMultiTerms rest

theorem sosMultiSum_nonneg (terms : List (QRat × MultiPoly))
    (h : checkSosMultiTerms terms = true) (x : Nat → QRat) :
    QRat.le QRatExt.zero (evalMP (sosMultiSum terms) x) := by
  induction terms with
  | nil => exact QRat.le_refl _
  | cons t rest ih =>
    rcases t with ⟨c, q⟩
    simp only [checkSosMultiTerms, Bool.and_eq_true, QRat.leB_iff] at h
    simp only [sosMultiSum]
    have hEq := evalMP_add (mpScale c (mpMul q q)) (sosMultiSum rest) x
    have hTermEq :
        QRat.equiv (evalMP (mpScale c (mpMul q q)) x)
          (QRat.mul c (QRat.mul (evalMP q x) (evalMP q x))) :=
      QRat.equiv_trans (evalMP_scale c (mpMul q q) x)
        (QRatExt.mul_equiv_congr (QRat.equiv_refl _) (evalMP_mul q q x))
    have hTermGe : QRat.le QRatExt.zero (QRat.mul c (QRat.mul (evalMP q x) (evalMP q x))) := by
      have hMul0 := QRatExt.mul_le_mul_of_nonneg_left h.1 (QRatExt.sq_nonneg (evalMP q x))
      exact (QRatExt.equiv_le_iff (QRatExt.mul_zero c) (QRat.equiv_refl _)).mp hMul0
    have hTermGe' : QRat.le QRatExt.zero (evalMP (mpScale c (mpMul q q)) x) :=
      (QRatExt.equiv_le_iff (QRat.equiv_refl _) hTermEq.symm).mp hTermGe
    have hSumGe : QRat.le (QRat.add QRatExt.zero QRatExt.zero)
        (QRat.add (evalMP (mpScale c (mpMul q q)) x) (evalMP (sosMultiSum rest) x)) :=
      QRatExt.add_le_add hTermGe' (ih h.2)
    have hSumGe0 : QRat.le QRatExt.zero
        (QRat.add (evalMP (mpScale c (mpMul q q)) x) (evalMP (sosMultiSum rest) x)) :=
      (QRatExt.equiv_le_iff (QRat.add_zero _) (QRat.equiv_refl _)).mp hSumGe
    exact (QRatExt.equiv_le_iff (QRat.equiv_refl _) hEq.symm).mp hSumGe0

def checkSosMultiRat (target : MultiPoly) (terms : List (QRat × MultiPoly)) : Bool :=
  !(terms.isEmpty) && checkSosMultiTerms terms && mpEq target (sosMultiSum terms)

theorem checkSosMultiRat_sound (target : MultiPoly) (terms : List (QRat × MultiPoly))
    (h : checkSosMultiRat target terms = true) :
    ∀ x : Nat → QRat, QRat.le QRatExt.zero (evalMP target x) := by
  simp only [checkSosMultiRat, Bool.and_eq_true] at h
  intro x
  have hEq := mpEq_sound target (sosMultiSum terms) h.2 x
  exact (QRatExt.equiv_le_iff (QRat.equiv_refl _) hEq.symm).mp (sosMultiSum_nonneg terms h.1.2 x)

/-! ## 3. DPLL(T) UNSAT / Theory-Lemma Combination Soundness -/

def TheoryConsistent {M : Type} (atomHolds : M → Nat → Prop) (m : M) (σ : Nat → Bool) : Prop :=
  ∀ v, σ v = true ↔ atomHolds m v

def TheoryValid {M : Type} (atomHolds : M → Nat → Prop) (cl : Clause) : Prop :=
  ∀ m σ, TheoryConsistent atomHolds m σ → evalClause σ cl = true

theorem evalLit_iff_theory {M : Type} {atomHolds : M → Nat → Prop} {m : M} {σ : Nat → Bool}
    (hCon : TheoryConsistent atomHolds m σ) (l : Lit) :
    evalLit σ l = true ↔ (if l.2 then atomHolds m l.1 else ¬ atomHolds m l.1) := by
  rcases l with ⟨v, p⟩
  unfold evalLit
  cases p with
  | true =>
    simp only [beq_true, ↓reduceIte]
    exact hCon v
  | false =>
    simp only [beq_false, Bool.not_eq_true', Bool.false_eq_true, ↓reduceIte]
    constructor
    · intro hf hhold
      have ht := (hCon v).mpr hhold
      rw [hf] at ht; cases ht
    · intro hnot
      cases hv : σ v with
      | false => rfl
      | true => exact False.elim (hnot ((hCon v).mp hv))

-- Core DPLL(T) soundness: if every theory lemma is valid in T and RUP refutes `cnf ++ lemmas`,
-- then NO T-consistent Boolean assignment can satisfy `cnf`!
theorem checkDpllT_sound {M : Type} (atomHolds : M → Nat → Prop)
    (cnf lemmas : CNF) (steps : List RUPStep)
    (hLemmas : ∀ cl, cl ∈ lemmas → TheoryValid atomHolds cl)
    (hRup : checkRUP (cnf ++ lemmas) steps = true) :
    ∀ m σ, TheoryConsistent atomHolds m σ → evalCNF σ cnf = false := by
  intro m σ hCon
  have hAllFalse := checkRUP_sound steps (cnf ++ lemmas) hRup σ
  have hLemSat : evalCNF σ lemmas = true := by
    unfold evalCNF
    apply List.all_eq_true.mpr
    intro cl hcl
    exact hLemmas cl hcl m σ hCon
  unfold evalCNF at hAllFalse hLemSat ⊢
  rw [List.all_append, hLemSat, Bool.and_true] at hAllFalse
  exact hAllFalse

-- Theory-Lemma Instantiation A: Exact-Q Linear Arithmetic Farkas conflict clause.
def negRatLinIneq (q : RatLinIneq) : RatLinIneq :=
  ⟨q.coeffs.map QRat.neg, QRat.neg q.rhs, !q.strict⟩

theorem evalRatLin_neg (cs : List QRat) (x : Nat → QRat) (idx : Nat) :
    QRat.equiv (evalRatLin (cs.map QRat.neg) x idx) (QRat.neg (evalRatLin cs x idx)) := by
  induction cs generalizing idx with
  | nil =>
    unfold evalRatLin QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; dsimp only; simp
  | cons c rest ih =>
    simp only [List.map_cons, evalRatLin]
    have hHead : QRat.equiv (QRat.mul (QRat.neg c) (x idx)) (QRat.neg (QRat.mul c (x idx))) := by
      unfold QRat.equiv QRat.mul QRat.neg; dsimp only; rw [Int.neg_mul]
    have hSumNeg :
        ∀ a b : QRat, QRat.equiv (QRat.add (QRat.neg a) (QRat.neg b)) (QRat.neg (QRat.add a b)) := by
      intro a b
      unfold QRat.equiv QRat.add QRat.neg; dsimp only
      rw [Int.neg_mul, Int.neg_mul, ← Int.neg_add]
    exact QRat.equiv_trans (QRatExt.add_equiv_congr hHead (ih (idx + 1))) (hSumNeg _ _)

theorem not_satRatIneq_iff_neg (x : Nat → QRat) (q : RatLinIneq) :
    ¬ SatRatIneq x q ↔ SatRatIneq x (negRatLinIneq q) := by
  unfold SatRatIneq negRatLinIneq
  have hEq := evalRatLin_neg q.coeffs x 0
  cases hs : q.strict with
  | false =>
    simp only [Bool.false_eq_true, ↓reduceIte, Bool.not_false]
    rw [QRatExt.equiv_lt_iff hEq (QRat.equiv_refl _)]
    unfold QRat.le QRatExt.lt QRat.neg; dsimp only
    rw [Int.neg_mul, Int.neg_mul]
    exact ⟨fun h => Int.neg_lt_neg (Int.lt_of_not_ge h), fun h hle => Int.not_lt.mpr (Int.neg_le_neg hle) h⟩
  | true =>
    simp only [↓reduceIte, Bool.not_true, Bool.false_eq_true]
    rw [QRatExt.equiv_le_iff hEq (QRat.equiv_refl _)]
    unfold QRat.le QRatExt.lt QRat.neg; dsimp only
    rw [Int.neg_mul, Int.neg_mul]
    exact ⟨fun h => Int.neg_le_neg (Int.le_of_not_gt h), fun h hlt => Int.not_le.mpr (Int.neg_lt_neg hlt) h⟩

def litToRatIneq (varIneq : Nat → RatLinIneq) (l : Lit) : RatLinIneq :=
  if l.2 then varIneq l.1 else negRatLinIneq (varIneq l.1)

theorem dpllT_farkas_lemma_valid (varIneq : Nat → RatLinIneq)
    (conflict : List Lit) (ws : List QRat)
    (hCheck : checkFarkasRat (conflict.map (litToRatIneq varIneq)) ws = true) :
    TheoryValid (fun (x : Nat → QRat) v => SatRatIneq x (varIneq v)) (conflict.map negLit) := by
  intro x σ hCon
  cases hcl : evalClause σ (conflict.map negLit) with
  | true => rfl
  | false =>
    exfalso
    apply checkFarkasRat_sound _ ws hCheck x
    intro q hq
    rcases List.mem_map.mp hq with ⟨l, hlMem, rfl⟩
    have hlNegFalse : evalLit σ (negLit l) = false := by
      cases he : evalLit σ (negLit l) with
      | false => rfl
      | true =>
        have hSat : evalClause σ (conflict.map negLit) = true := by
          unfold evalClause
          exact List.any_eq_true.mpr ⟨negLit l, List.mem_map.mpr ⟨l, hlMem, rfl⟩, he⟩
        rw [hcl] at hSat; cases hSat
    have hlTrue : evalLit σ l = true := by
      rw [evalLit_neg] at hlNegFalse
      cases h0 : evalLit σ l <;> simp [h0] at hlNegFalse ⊢
    have hHold := (evalLit_iff_theory hCon l).mp hlTrue
    unfold litToRatIneq
    cases hp : l.2 with
    | true => simp only [hp, ↓reduceIte] at hHold ⊢; exact hHold
    | false =>
      simp only [hp, Bool.false_eq_true, ↓reduceIte] at hHold ⊢
      exact (not_satRatIneq_iff_neg x (varIneq l.1)).mp hHold

-- Theory-Lemma Instantiation B: ChaseEUF rigid-constant conflict clause.
theorem dpllT_euf_lemma_valid {D : Type} (varEq : Nat → FTerm × FTerm)
    (eqVars : List Nat) (cert : CongCert) (c1 c2 : Nat)
    (hne : c1 ≠ c2)
    (hCheck : checkCong (eqVars.map varEq) cert (.const c1) (.const c2) = true) :
    TheoryValid
      (fun (I : { I : Interp D // RigidInterp I }) v =>
        evalTerm I.1 (varEq v).1 = evalTerm I.1 (varEq v).2)
      (eqVars.map (fun v => (v, false))) := by
  intro I σ hCon
  cases hcl : evalClause σ (eqVars.map (fun v => (v, false))) with
  | true => rfl
  | false =>
    exfalso
    have hCong := checkCong_sound (eqVars.map varEq) cert (.const c1) (.const c2) hCheck
    apply contradiction_unsat (eqVars.map varEq) hne hCong D I.1 I.2
    intro p hp
    rcases List.mem_map.mp hp with ⟨v, hvMem, rfl⟩
    have hvFalse : evalLit σ (v, false) = false := by
      cases he : evalLit σ (v, false) with
      | false => rfl
      | true =>
        have hSat : evalClause σ (eqVars.map (fun w => (w, false))) = true := by
          unfold evalClause
          exact List.any_eq_true.mpr ⟨(v, false), List.mem_map.mpr ⟨v, hvMem, rfl⟩, he⟩
        rw [hcl] at hSat; cases hSat
    have hvTrue : σ v = true := by
      unfold evalLit at hvFalse
      cases h0 : σ v <;> simp [h0] at hvFalse ⊢
    exact (hCon v).mp hvTrue

-- Theory-Lemma Instantiation C: Integer Linear Arithmetic (`checkFarkasSplitRat` / `linSplit`) conflict clause.
theorem dpllT_farkasSplit_lemma_valid (varIneq : Nat → RatLinIneq)
    (conflict : List Lit) (cert : RatFarkasSplitCert)
    (hCheck : checkFarkasSplitRat (conflict.map (litToRatIneq varIneq)) cert = true) :
    TheoryValid
      (fun (x : Nat → Int) v => SatRatIneq (intValToRat x) (varIneq v))
      (conflict.map negLit) := by
  intro x σ hCon
  cases hcl : evalClause σ (conflict.map negLit) with
  | true => rfl
  | false =>
    exfalso
    apply checkFarkasSplitRat_sound cert _ hCheck x
    intro q hq
    rcases List.mem_map.mp hq with ⟨l, hlMem, rfl⟩
    have hlNegFalse : evalLit σ (negLit l) = false := by
      cases he : evalLit σ (negLit l) with
      | false => rfl
      | true =>
        have hSat : evalClause σ (conflict.map negLit) = true := by
          unfold evalClause
          exact List.any_eq_true.mpr ⟨negLit l, List.mem_map.mpr ⟨l, hlMem, rfl⟩, he⟩
        rw [hcl] at hSat; cases hSat
    have hlTrue : evalLit σ l = true := by
      rw [evalLit_neg] at hlNegFalse
      cases h0 : evalLit σ l <;> simp [h0] at hlNegFalse ⊢
    have hHold := (evalLit_iff_theory hCon l).mp hlTrue
    unfold litToRatIneq
    cases hp : l.2 with
    | true => simp only [hp, ↓reduceIte] at hHold ⊢; exact hHold
    | false =>
      simp only [hp, Bool.false_eq_true, ↓reduceIte] at hHold ⊢
      exact (not_satRatIneq_iff_neg (intValToRat x) (varIneq l.1)).mp hHold

-- Theory-Lemma Instantiation D: ChaseEUF positive equality propagation (`congEq`) clause
-- `¬(e_1) ∨ ... ∨ ¬(e_k) ∨ (u = v)`, matching `@lionlang/core` `eval-prove-smt.ts` `congEq`.
theorem dpllT_euf_eq_lemma_valid {D : Type} (varEq : Nat → FTerm × FTerm)
    (eqVars : List Nat) (conclVar : Nat) (cert : CongCert)
    (hCheck : checkCong (eqVars.map varEq) cert (varEq conclVar).1 (varEq conclVar).2 = true) :
    TheoryValid
      (fun (I : Interp D) v => evalTerm I (varEq v).1 = evalTerm I (varEq v).2)
      ((conclVar, true) :: eqVars.map (fun v => (v, false))) := by
  intro I σ hCon
  cases hcl : evalClause σ ((conclVar, true) :: eqVars.map (fun v => (v, false))) with
  | true => rfl
  | false =>
    exfalso
    have hCong := checkCong_sound (eqVars.map varEq) cert (varEq conclVar).1 (varEq conclVar).2 hCheck
    have hConclFalse : σ conclVar = false := by
      cases hc : σ conclVar with
      | false => rfl
      | true =>
        have hSat : evalClause σ ((conclVar, true) :: eqVars.map (fun v => (v, false))) = true := by
          unfold evalClause
          exact List.any_eq_true.mpr ⟨(conclVar, true), .head _, by simp [evalLit, hc]⟩
        rw [hcl] at hSat; cases hSat
    have hPremises : ∀ p, p ∈ eqVars.map varEq → evalTerm I p.1 = evalTerm I p.2 := by
      intro p hp
      rcases List.mem_map.mp hp with ⟨v, hvMem, rfl⟩
      have hvTrue : σ v = true := by
        cases hv : σ v with
        | true => rfl
        | false =>
          have hSat : evalClause σ ((conclVar, true) :: eqVars.map (fun w => (w, false))) = true := by
            unfold evalClause
            exact List.any_eq_true.mpr
              ⟨(v, false), .tail _ (List.mem_map.mpr ⟨v, hvMem, rfl⟩), by simp [evalLit, hv]⟩
          rw [hcl] at hSat; cases hSat
      exact (hCon v).mp hvTrue
    have hEq := cong_sound I (eqVars.map varEq) hPremises hCong
    have hShouldTrue := (hCon conclVar).mpr hEq
    rw [hConclFalse] at hShouldTrue
    cases hShouldTrue

/-! ## 4. Executable O(k) `checkFinKInduction` Soundness -/

def stepImage (fs : FinSys) (S : Nat → Bool) : Nat → Bool :=
  fun t => decide (t < fs.bound) && anyBelow fs.bound (fun s => S s && fs.stepB s t)

def initFront (fs : FinSys) : Nat → Nat → Bool
  | 0 => fun s => decide (s < fs.bound) && fs.initB s
  | d + 1 => stepImage fs (initFront fs d)

def propChain (fs : FinSys) (propB : Nat → Bool) : Nat → Nat → Bool
  | 0 => fun s => decide (s < fs.bound) && propB s
  | d + 1 => fun t =>
      decide (t < fs.bound) && propB t &&
        anyBelow fs.bound (fun s => propChain fs propB d s && fs.stepB s t)

def checkFinKInduction (fs : FinSys) (propB : Nat → Bool) (k : Nat) : Bool :=
  decide (0 < k) &&
  anyBelow fs.bound fs.initB &&
  allBelow fs.bound (fun s => !(propB s) || anyBelow fs.bound (fun t => fs.stepB s t)) &&
  allBelow k (fun d => allBelow fs.bound (fun s => !(initFront fs d s) || propB s)) &&
  allBelow fs.bound (fun s =>
    !(propChain fs propB (k - 1) s) ||
      allBelow fs.bound (fun t => !(fs.stepB s t) || propB t))

private theorem initFront_complete (fs : FinSys) (tr : Trace Nat) (hrun : Run fs.toSystem tr) :
    ∀ d, initFront fs d (tr d) = true
  | 0 => by
    simp only [initFront, Bool.and_eq_true, decide_eq_true_eq]
    exact hrun.1
  | d + 1 => by
    have ih := initFront_complete fs tr hrun d
    have ⟨hsLt, htLt, hStep⟩ := hrun.2 d
    simp only [initFront, stepImage, Bool.and_eq_true, decide_eq_true_eq]
    refine ⟨htLt, ?_⟩
    unfold anyBelow
    exact List.any_eq_true.mpr ⟨tr d, List.mem_range.mpr hsLt, by simp [ih, hStep]⟩

private theorem propChain_complete (fs : FinSys) (propB : Nat → Bool) (tr : Trace Nat)
    (hsteps : ∀ n, fs.toSystem.step (tr n) (tr (n + 1))) (m : Nat) :
    ∀ d, (∀ j, j ≤ d → propB (tr (m + j)) = true) → propChain fs propB d (tr (m + d)) = true
  | 0, hP => by
    have ⟨hsLt, _, _⟩ := hsteps m
    simp only [Nat.add_zero, propChain, Bool.and_eq_true, decide_eq_true_eq]
    exact ⟨hsLt, hP 0 (Nat.le_refl 0)⟩
  | d + 1, hP => by
    have ih := propChain_complete fs propB tr hsteps m d (fun j hj => hP j (Nat.le_trans hj (Nat.le_succ d)))
    have ⟨hsLt, htLt, hStep⟩ := hsteps (m + d)
    have hPnext := hP (d + 1) (Nat.le_refl (d + 1))
    have hIdx : m + (d + 1) = m + d + 1 := by omega
    rw [hIdx] at hPnext ⊢
    simp only [propChain, Bool.and_eq_true, decide_eq_true_eq]
    refine ⟨⟨htLt, hPnext⟩, ?_⟩
    unfold anyBelow
    exact List.any_eq_true.mpr ⟨tr (m + d), List.mem_range.mpr hsLt, by simp [ih, hStep]⟩

theorem checkFinKInduction_sound (fs : FinSys) (propB : Nat → Bool) (k : Nat)
    (h : checkFinKInduction fs propB k = true) :
    NonVacuous fs.toSystem ∧
    (∀ s, s < fs.bound → propB s = true → ∃ t, t < fs.bound ∧ fs.stepB s t = true) ∧
    (∀ tr, Run fs.toSystem tr → Always (fun s => propB s = true) tr) := by
  unfold checkFinKInduction at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  rcases h with ⟨⟨⟨⟨hkPos, hNonEmpty⟩, hSerial⟩, hBase⟩, hStepK⟩
  rcases anyBelow_sound hNonEmpty with ⟨s0, hs0Lt, hs0Init⟩
  refine ⟨⟨s0, hs0Lt, hs0Init⟩, ?_, ?_⟩
  · intro s hsLt hps
    have h1 := allBelow_sound hSerial s hsLt
    simp only [hps, Bool.not_true, Bool.false_or] at h1
    exact anyBelow_sound h1
  · apply k_induction_sound fs.toSystem (fun s => propB s = true) k
    · intro tr hrun i hi
      have hFront := initFront_complete fs tr hrun i
      have hLt : tr i < fs.bound := by
        cases i with
        | zero => exact hrun.1.1
        | succ d => exact (hrun.2 d).2.1
      have hCheckD := allBelow_sound hBase i hi
      have hCheckS := allBelow_sound hCheckD (tr i) hLt
      simp [hFront] at hCheckS
      exact hCheckS
    · intro tr hsteps m hPrev
      have hKm1 : m + (k - 1) + 1 = m + k := by omega
      have hChain := propChain_complete fs propB tr hsteps m (k - 1)
        (fun j hj => hPrev j (by omega))
      have ⟨hsLt, htLt, hStep⟩ := hsteps (m + (k - 1))
      have h1 := allBelow_sound hStepK (tr (m + (k - 1))) hsLt
      simp only [hChain, Bool.not_true, Bool.false_or] at h1
      have h2 := allBelow_sound h1 (tr (m + (k - 1) + 1)) htLt
      simp only [hStep, Bool.not_true, Bool.false_or] at h2
      rwa [hKm1] at h2

/-! ## 5. Strong-Fairness (`SF`) Ranking Liveness & Run-Verified Büchi Lassos -/

-- Strong-Fairness Well-Founded Ranking Liveness:
-- Strictly stronger than `Fairness.symbolic_ranking_liveness` (WF): `H` only needs
-- to become enabled *intermittently* (infinitely often) whenever `¬Q` persists!
theorem sf_ranking_liveness {S R : Type}
    (sys : System S) (Inv Q : S → Prop) (H : Action S)
    (lt : R → R → Prop) (wf : WellFounded lt) (rank : S → R)
    (hInv : ∀ tr, Run sys tr → Always Inv tr)
    (hIntermittent : ∀ tr, Run sys tr → ∀ k, (∀ m, k ≤ m → ¬Q (tr m)) →
      ∃ m, k ≤ m ∧ Enabled H (tr m))
    (hNonInc : ∀ s t, Inv s → ¬Q s → sys.step s t →
      Q t ∨ rank t = rank s ∨ lt (rank t) (rank s))
    (hHelpfulDec : ∀ s t, Inv s → ¬Q s → H s t → Q t ∨ lt (rank t) (rank s))
    (tr : Trace S) (hrun : Run sys tr) (hfair : SF H tr) :
    ∀ n, ∃ m, n ≤ m ∧ Q (tr m) := by
  have key : ∀ r, ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m) := by
    intro r
    refine wf.induction (C := fun r => ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m)) r ?_
    intro r ih n hrank
    by_cases hQ : ∃ m, n ≤ m ∧ Q (tr m)
    · exact hQ
    · have hnoQ : ∀ m, n ≤ m → ¬Q (tr m) := fun m hge hqm => hQ ⟨m, hge, hqm⟩
      have hInfEn : InfOften (Enabled H) tr := by
        intro k
        obtain ⟨m, hkm, hEn⟩ := hIntermittent tr hrun (Nat.max n k)
          (fun j hj => hnoQ j (Nat.le_trans (Nat.le_max_left n k) hj))
        exact ⟨m, Nat.le_trans (Nat.le_max_right n k) hkm, hEn⟩
      obtain ⟨m, hnm, hocc⟩ := hfair hInfEn n
      have hreach : ∀ k, rank (tr (n + k)) = r ∨ lt (rank (tr (n + k))) r := by
        intro k
        induction k with
        | zero => exact Or.inl hrank
        | succ j ihj =>
          have hstep := hrun.2 (n + j)
          have hinvj := hInv tr hrun (n + j)
          have hnoqj := hnoQ (n + j) (Nat.le_add_right n j)
          have hnoqj1 := hnoQ (n + j + 1) (Nat.le_trans (Nat.le_add_right n j) (Nat.le_succ _))
          rcases ihj with heq | hlt
          · rcases hNonInc (tr (n + j)) (tr (n + j + 1)) hinvj hnoqj hstep with hq | heq' | hlt'
            · exact False.elim (hnoqj1 hq)
            · exact Or.inl (heq'.trans heq)
            · exact Or.inr (heq ▸ hlt')
          · exact False.elim (by
              obtain ⟨p, hjp, hqp⟩ := ih (rank (tr (n + j))) hlt (n + j) rfl
              exact hnoQ p (Nat.le_trans (Nat.le_add_right n j) hjp) hqp)
      have hm_eq : n + (m - n) = m := Nat.add_sub_of_le hnm
      have hrm : rank (tr m) = r ∨ lt (rank (tr m)) r := by
        rw [← hm_eq]; exact hreach (m - n)
      rcases hrm with heq | hlt
      · rcases hHelpfulDec (tr m) (tr (m + 1)) (hInv tr hrun m) (hnoQ m hnm) hocc with hq1 | hlt1
        · exact ⟨m + 1, Nat.le_trans hnm (Nat.le_succ m), hq1⟩
        · have hlt_r : lt (rank (tr (m + 1))) r := heq ▸ hlt1
          obtain ⟨p, hmp, hqp⟩ := ih (rank (tr (m + 1))) hlt_r (m + 1) rfl
          exact ⟨p, Nat.le_trans (Nat.le_trans hnm (Nat.le_succ m)) hmp, hqp⟩
      · obtain ⟨p, hmp, hqp⟩ := ih (rank (tr m)) hlt m rfl
        exact ⟨p, Nat.le_trans hnm hmp, hqp⟩
  intro n
  exact key (rank (tr n)) n rfl

-- Run-verified finite lasso predicate closing the missing `Run sys l.trace` obligation
-- on Phase 2 `Temporal.Lasso.lasso_accepts_buchi`.
structure ValidLasso {S : Type} (sys : System S) (l : Lasso S) : Prop where
  initOk : sys.init (l.trace 0)
  preSteps : ∀ i, (h : i + 1 < l.pre.length) → sys.step l.pre[i] l.pre[i + 1]
  bridgeStep : ∀ (h : 0 < l.pre.length), sys.step l.pre[l.pre.length - 1] l.loopHead
  loopSteps : ∀ i, i + 1 < l.loopLen → sys.step (l.loopAt i) (l.loopAt (i + 1))
  wrapStep : sys.step (l.loopAt (l.loopLen - 1)) l.loopHead

private theorem loopAt_zero {S : Type} (l : Lasso S) : l.loopAt 0 = l.loopHead := by
  unfold Lasso.loopAt Lasso.loopLen Lasso.loopList
  have h0 : 0 % (l.loopTail.length + 1) = 0 := Nat.zero_mod _
  rw [h0]
  rfl

theorem ValidLasso.toRun {S : Type} {sys : System S} {l : Lasso S} (hv : ValidLasso sys l) :
    Run sys l.trace := by
  refine ⟨hv.initOk, fun n => ?_⟩
  by_cases h1 : n + 1 < l.pre.length
  · have h0 : n < l.pre.length := Nat.lt_trans (Nat.lt_succ_self n) h1
    unfold Lasso.trace
    rw [dif_pos h0, dif_pos h1]
    exact hv.preSteps n h1
  · by_cases h0 : n < l.pre.length
    · have heq : n = l.pre.length - 1 := by omega
      have hpos : 0 < l.pre.length := by omega
      unfold Lasso.trace
      rw [dif_pos h0, dif_neg h1]
      have hsub : n + 1 - l.pre.length = 0 := by omega
      rw [hsub, loopAt_zero]
      have hbr := hv.bridgeStep hpos
      have hidx : l.pre[n] = l.pre[l.pre.length - 1] := by congr
      rw [hidx]
      exact hbr
    · have hnot1 : ¬ (n + 1 < l.pre.length) := by omega
      unfold Lasso.trace
      rw [dif_neg h0, dif_neg h1]
      let k := n - l.pre.length
      have hsub1 : n + 1 - l.pre.length = k + 1 := by omega
      rw [hsub1]
      have hLpos : 0 < l.loopLen := Nat.succ_pos _
      let r := k % l.loopLen
      have hrLt : r < l.loopLen := Nat.mod_lt k hLpos
      have hAtK : l.loopAt k = l.loopAt r := by
        unfold Lasso.loopAt; rw [Nat.mod_mod]
      rw [hAtK]
      by_cases hWrap : r + 1 < l.loopLen
      · have hModNext : (k + 1) % l.loopLen = (r + 1) % l.loopLen := by
          rw [Nat.add_mod, Nat.add_mod r 1, Nat.mod_mod]
        have hAtNext : l.loopAt (k + 1) = l.loopAt (r + 1) := by
          unfold Lasso.loopAt; rw [hModNext]
        rw [hAtNext]
        exact hv.loopSteps r hWrap
      · have hrLast : r = l.loopLen - 1 := by omega
        have hModNext : (k + 1) % l.loopLen = 0 := by
          rw [Nat.add_mod]
          have hkr : k % l.loopLen = r := rfl
          rw [hkr]
          by_cases hlen1 : l.loopLen = 1
          · simp [hlen1, Nat.mod_one]
          · have h1m : 1 % l.loopLen = 1 := Nat.mod_eq_of_lt (by omega)
            have hr1 : r + 1 = l.loopLen := by omega
            rw [h1m, hr1, Nat.mod_self]
        have hAtNext : l.loopAt (k + 1) = l.loopHead := by
          unfold Lasso.loopAt; rw [hModNext]; rfl
        rw [hrLast, hAtNext]
        exact hv.wrapStep

theorem lasso_run_accepts_buchi {S : Type} (sys : System S) (l : Lasso S)
    (accepting : List (S → Prop))
    (hv : ValidLasso sys l)
    (hits : ∀ F, F ∈ accepting → ∃ idx, idx < l.loopLen ∧ F (l.loopAt idx)) :
    Run sys l.trace ∧ GeneralizedBuchi accepting l.trace :=
  ⟨hv.toRun, Lasso.lasso_accepts_buchi l accepting hits⟩

/-! ## 6. Concrete Positive & Negative Controls -/

namespace Controls

-- Control 1 (Positive): Strict exact-Q Farkas refutes `x <= 1/2 /\ -x < -1/2` (no integer rounding!).
def strictSys : List RatLinIneq :=
  [⟨[QRatExt.one], ⟨1, 2, by decide⟩, false⟩,
   ⟨[QRat.ofInt (-1)], ⟨-1, 2, by decide⟩, true⟩]

theorem strict_farkas_refutes_boundary :
    checkFarkasRat strictSys [QRatExt.one, QRatExt.one] = true ∧
    ∀ x : Nat → QRat, ¬ SatRatSys x strictSys :=
  ⟨by decide, checkFarkasRat_sound strictSys [QRatExt.one, QRatExt.one] (by decide)⟩

-- Control 2 (Positive): Generalized `linSplit` refutes unbounded GCD-infeasible `2x - 2y = 1` in O(1)!
def gcdParitySys : List RatLinIneq :=
  [⟨[QRat.ofInt 2, QRat.ofInt (-2)], QRat.ofInt 1, false⟩,
   ⟨[QRat.ofInt (-2), QRat.ofInt 2], QRat.ofInt (-1), false⟩]

def gcdParityCert : RatFarkasSplitCert :=
  .linSplit [1, -1] 0
    (.farkas [QRat.ofInt 2, QRatExt.zero, QRatExt.one])
    (.farkas [QRat.ofInt 2, QRatExt.one, QRatExt.zero])

theorem gcd_linSplit_refutes_unbounded_parity :
    checkFarkasSplitRat gcdParitySys gcdParityCert = true ∧
    ∀ x : Nat → Int, ¬ SatRatSys (intValToRat x) gcdParitySys :=
  ⟨by decide, checkFarkasSplitRat_sound gcdParityCert gcdParitySys (by decide)⟩

-- Control 3 (Positive): Bivariate exact-Q SOS `(1/2)(x - y)^2 + (1/2)(x + y)^2 = x^2 + y^2 >= 0`!
def bivTarget : MultiPoly := [([2], QRatExt.one), ([0, 2], QRatExt.one)]
def halfQ : QRat := ⟨1, 2, by decide⟩
def bivTerms : List (QRat × MultiPoly) :=
  [(halfQ, [([1], QRatExt.one), ([0, 1], QRat.ofInt (-1))]),
   (halfQ, [([1], QRatExt.one), ([0, 1], QRatExt.one)])]

theorem sos_multivariate_rat_sound :
    checkSosMultiRat bivTarget bivTerms = true ∧
    ∀ x : Nat → QRat, QRat.le QRatExt.zero (evalMP bivTarget x) :=
  ⟨by decide, checkSosMultiRat_sound bivTarget bivTerms (by decide)⟩

-- Control 4 (Positive + Negative): 2-induction succeeds where 1-induction fails!
-- States {0,1,2,3}, init={0}, step: 0->1, 1->1, 2->3, 3->3, prop={0,1,2}.
-- State 2 ∈ prop transitions to 3 ∉ prop, so k=1 fails; but no 2-step chain ends at 2, so k=2 succeeds!
def kIndSys : FinSys where
  bound := 4
  initB := fun s => s == 0
  stepB := fun s t => (s == 0 && t == 1) || (s == 1 && t == 1) || (s == 2 && t == 3) || (s == 3 && t == 3)

def kIndProp : Nat → Bool := fun s => s != 3

theorem kInd_2_beats_1 :
    checkFinKInduction kIndSys kIndProp 1 = false ∧
    checkFinKInduction kIndSys kIndProp 2 = true ∧
    (∀ tr, Run kIndSys.toSystem tr → Always (fun s => kIndProp s = true) tr) :=
  ⟨by decide, by decide, (checkFinKInduction_sound kIndSys kIndProp 2 (by decide)).2.2⟩

-- Control 5 (Positive): SF ranking liveness solves intermittent-enabling toggle where WF fails!
def sfToggleSys : System Nat where
  init := fun s => s = 0
  step := fun s t =>
    (s = 0 ∧ (t = 1 ∨ t = 2)) ∨
    (s = 1 ∧ t = 0) ∨
    (s = 2 ∧ t = 2)

def sfEscape : Action Nat := fun s t => s = 0 ∧ t = 2

theorem sf_solves_intermittent_toggle :
    (∀ tr, Run sfToggleSys tr → SF sfEscape tr → Eventually (fun s => s = 2) tr) ∧
    (Run sfToggleSys Fairness.Controls.toggleTrace ∧
     WF sfEscape Fairness.Controls.toggleTrace ∧
     ¬ Eventually (fun s => s = 2) Fairness.Controls.toggleTrace) := by
  constructor
  · intro tr hrun hsf
    have hprog := sf_ranking_liveness sfToggleSys
      (fun s => s = 0 ∨ s = 1 ∨ s = 2)
      (fun s => s = 2)
      sfEscape (· < ·) Nat.lt_wfRel.wf (fun s => if s = 2 then 0 else 1)
      (fun t hr => inductive_invariant_sound sfToggleSys
        (fun s => s = 0 ∨ s = 1 ∨ s = 2) (fun s => s = 0 ∨ s = 1 ∨ s = 2)
        (fun _ hs => Or.inl hs)
        (fun s u _ hst => by
          rcases hst with ⟨_, rfl | rfl⟩ | ⟨_, rfl⟩ | ⟨_, rfl⟩
          · exact Or.inr (Or.inl rfl)
          · exact Or.inr (Or.inr rfl)
          · exact Or.inl rfl
          · exact Or.inr (Or.inr rfl))
        (fun _ h => h) t hr)
      (fun t hr k hnoQ => by
        have hInvK : t k = 0 ∨ t k = 1 ∨ t k = 2 := by
          have := inductive_invariant_sound sfToggleSys
            (fun s => s = 0 ∨ s = 1 ∨ s = 2) (fun s => s = 0 ∨ s = 1 ∨ s = 2)
            (fun _ hs => Or.inl hs)
            (fun s u _ hst => by
              rcases hst with ⟨_, rfl | rfl⟩ | ⟨_, rfl⟩ | ⟨_, rfl⟩
              · exact Or.inr (Or.inl rfl)
              · exact Or.inr (Or.inr rfl)
              · exact Or.inl rfl
              · exact Or.inr (Or.inr rfl))
            (fun _ h => h) t hr k
          exact this
        rcases hInvK with h0 | h1 | h2
        · exact ⟨k, Nat.le_refl k, 2, h0, rfl⟩
        · have hst := hr.2 k
          rw [h1] at hst
          rcases hst with ⟨hbad, _⟩ | ⟨_, hnext⟩ | ⟨hbad, _⟩
          · cases hbad
          · exact ⟨k + 1, Nat.le_succ k, 2, hnext, rfl⟩
          · cases hbad
        · exact False.elim (hnoQ k (Nat.le_refl k) h2))
      (fun s u _ hnq _ => by
        by_cases hu : u = 2
        · exact Or.inl hu
        · exact Or.inr (Or.inl (by simp [hnq, hu])))
      (fun _ u _ _ ⟨_, hu⟩ => Or.inl hu)
      tr hrun hsf 0
    obtain ⟨m, _, hm⟩ := hprog
    exact ⟨m, hm⟩
  · refine ⟨⟨rfl, fun n => ?_⟩, Fairness.Controls.WF_not_implies_SF.1, ?_⟩
    · unfold sfToggleSys Fairness.Controls.toggleTrace
      by_cases he : n % 2 = 0
      · have h1 : (n + 1) % 2 = 1 := by omega
        exact Or.inl ⟨he, Or.inl h1⟩
      · have h1 : n % 2 = 1 := by omega
        have h2 : (n + 1) % 2 = 0 := by omega
        exact Or.inr (Or.inl ⟨h1, h2⟩)
    · rintro ⟨n, hn⟩
      unfold Fairness.Controls.toggleTrace at hn
      omega

-- Control 6 (Negative): Forged lasso without valid wraparound edge is rejected by `ValidLasso`!
def forgedLasso : Lasso Nat := ⟨[], 0, [1, 2]⟩

theorem forged_lasso_rejected :
    GeneralizedBuchi [fun s => s = 2] forgedLasso.trace ∧
    ¬ ValidLasso sfToggleSys forgedLasso := by
  constructor
  · apply Lasso.lasso_accepts_buchi forgedLasso [fun s => s = 2]
    intro F hF
    cases hF with
    | head => exact ⟨2, by decide, rfl⟩
    | tail _ h => cases h
  · intro hv
    have hWrap := hv.wrapStep
    -- `forgedLasso.loopAt 2 = 2`, `loopHead = 0`, and `sfToggleSys.step 2 0` is False!
    have hBad : sfToggleSys.step 2 0 := hWrap
    rcases hBad with ⟨h, _⟩ | ⟨h, _⟩ | ⟨_, h⟩ <;> cases h

end Controls

#print axioms checkFarkasRat_sound
#print axioms checkFarkasSplitRat_sound
#print axioms mpEq_sound
#print axioms checkSosMultiRat_sound
#print axioms checkDpllT_sound
#print axioms dpllT_farkas_lemma_valid
#print axioms dpllT_euf_lemma_valid
#print axioms dpllT_farkasSplit_lemma_valid
#print axioms dpllT_euf_eq_lemma_valid
#print axioms checkFinKInduction_sound
#print axioms sf_ranking_liveness
#print axioms ValidLasso.toRun
#print axioms lasso_run_accepts_buchi
#print axioms Controls.strict_farkas_refutes_boundary
#print axioms Controls.gcd_linSplit_refutes_unbounded_parity
#print axioms Controls.sos_multivariate_rat_sound
#print axioms Controls.kInd_2_beats_1
#print axioms Controls.sf_solves_intermittent_toggle
#print axioms Controls.forged_lasso_rejected

end Lion.KernelV2.CheckerSoundnessV2
