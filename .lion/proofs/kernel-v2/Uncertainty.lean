import Core
import Bilattice
import CalmZSet
import CanonicalData

/- KERNEL.W8 (Uncertainty).
   Formalizes calibrated uncertainty, clock-uncertainty intervals, and exact-Q
   provenance/Bayesian algebras (`P-09`, `S-05`, `T-05`) in 100% constructive
   Lean 4.21.0 (zero `sorry`, zero custom axioms, zero `Classical.choice`):
     1. Exact-Q Split Conformal Prediction (`P-09`): constructive insertion sort
        order statistics, exact integer ceiling rank `ceil((1 - alpha)(n + 1))`,
        leave-one-out threshold equivalence with ties, exact finite-sample
        coverage `(n + 1) * (alphaDen - alphaNum) <= coveredCount * alphaDen`,
        permutation invariance, and alpha-monotonicity `C(alpha2) subset C(alpha1)`.
     2. TrueTime Clock-Uncertainty Interval Algebra (`T-05`): bounded physical
        clock intervals bridged directly to `Bilattice.Bel` (`T`/`F`/`U`),
        soundness for all physical times, tightness witnesses for overlapping
        `U` intervals, Spanner commit-wait guarantee, transitivity, and
        clock-tightening monotonicity in the Bilattice precision order `leK`.
     3. Exact-Q Provenance Semirings (`K`-Relations) & Discrete Bayes (`S-05`):
        commutative setoid semirings (`Bool`, `Nat`, `Tropical`, `QPos`),
        exact bridge from `QPos` to `CanonicalData.QRat` and from `Nat`-relations
        to `CalmZSet`, positive relational algebra (`PosQuery`) with full
        semiring homomorphism preservation (`kHom_preserves_eval`), and exact-Q
        discrete Bayesian update with zero-drift total-probability normalization
        (`sum = 1`), `[0, 1]` bounds, exact Bayes' rule, and fail-closed `Z = 0`.
     4. Six constructive negative controls refuting naive uncalibrated quantiles
        (both floor and ceiling without `n + 1`), midpoint clock comparison,
        zero-evidence division/rescaling, non-distributive join/union operations,
        and inverted clock intervals. -/
namespace Lion.KernelV2.Uncertainty

open Lion.KernelV2.Bilattice
open Lion.KernelV2.CalmZSet
open Lion.KernelV2.CanonicalData

/-! ## 1. Exact-Q Split Conformal Prediction (`P-09`) -/

def ceilDiv (a b : Nat) : Nat := (a + b - 1) / b

def conformalRank (n alphaNum alphaDen : Nat) : Nat :=
  ceilDiv ((n + 1) * (alphaDen - alphaNum)) alphaDen

theorem ceilDiv_mul_ge (a b : Nat) (hb : 0 < b) : a ≤ ceilDiv a b * b := by
  unfold ceilDiv
  have hmod : (a + b - 1) % b < b := Nat.mod_lt (a + b - 1) hb
  have hdiv : b * ((a + b - 1) / b) + (a + b - 1) % b = a + b - 1 :=
    Nat.div_add_mod (a + b - 1) b
  rw [Nat.mul_comm] at hdiv
  omega

theorem ceilDiv_le_of_le_mul (a b q : Nat) (hb : 0 < b) (hle : a ≤ q * b) :
    ceilDiv a b ≤ q := by
  unfold ceilDiv
  have hlt : a + b - 1 < (q + 1) * b := by
    rw [Nat.add_mul, Nat.one_mul]
    omega
  have hdiv : (a + b - 1) / b < q + 1 := (Nat.div_lt_iff_lt_mul hb).mpr hlt
  omega

theorem conformalRank_le_succ (n alphaNum alphaDen : Nat)
    (hden : 0 < alphaDen) :
    conformalRank n alphaNum alphaDen ≤ n + 1 := by
  unfold conformalRank
  apply ceilDiv_le_of_le_mul _ _ _ hden
  have hsub : alphaDen - alphaNum ≤ alphaDen := Nat.sub_le alphaDen alphaNum
  exact Nat.mul_le_mul_left (n + 1) hsub

theorem conformalRank_mono_alpha (n n1 d1 n2 d2 : Nat)
    (hd1 : 0 < d1) (hd2 : 0 < d2) (h1 : n1 ≤ d1) (h2 : n2 ≤ d2)
    (halpha : n1 * d2 ≤ n2 * d1) :
    conformalRank n n2 d2 ≤ conformalRank n n1 d1 := by
  unfold conformalRank
  apply ceilDiv_le_of_le_mul _ _ _ hd2
  have hcomp : (d2 - n2) * d1 ≤ (d1 - n1) * d2 := by
    have hmul1 : (d1 - n1) * d2 + n1 * d2 = d1 * d2 := by
      rw [← Nat.add_mul, Nat.sub_add_cancel h1]
    have hmul2 : (d2 - n2) * d1 + n2 * d1 = d2 * d1 := by
      rw [← Nat.add_mul, Nat.sub_add_cancel h2]
    have hcomm : d1 * d2 = d2 * d1 := Nat.mul_comm d1 d2
    omega
  have hstep1 : ((n + 1) * (d2 - n2)) * d1 ≤ ((n + 1) * (d1 - n1)) * d2 := by
    rw [Nat.mul_assoc, Nat.mul_assoc]
    exact Nat.mul_le_mul_left (n + 1) hcomp
  have hceil : (n + 1) * (d1 - n1) ≤ ceilDiv ((n + 1) * (d1 - n1)) d1 * d1 :=
    ceilDiv_mul_ge _ _ hd1
  have hstep2 : ((n + 1) * (d1 - n1)) * d2 ≤ (ceilDiv ((n + 1) * (d1 - n1)) d1 * d2) * d1 := by
    calc ((n + 1) * (d1 - n1)) * d2
        ≤ (ceilDiv ((n + 1) * (d1 - n1)) d1 * d1) * d2 := Nat.mul_le_mul_right d2 hceil
      _ = (ceilDiv ((n + 1) * (d1 - n1)) d1 * d2) * d1 := Nat.mul_right_comm _ _ _
  exact Nat.le_of_mul_le_mul_right (Nat.le_trans hstep1 hstep2) hd1

-- Rank (count of elements <= x) and strict count (< x).
def rankOf (x : Int) : List Int → Nat
  | [] => 0
  | y :: ys => (if y ≤ x then 1 else 0) + rankOf x ys

def countLt (x : Int) : List Int → Nat
  | [] => 0
  | y :: ys => (if y < x then 1 else 0) + countLt x ys

-- Constructive insertion sort & sortedness invariant.
def insertSorted (x : Int) : List Int → List Int
  | [] => [x]
  | y :: ys => if x ≤ y then x :: y :: ys else y :: insertSorted x ys

def isort : List Int → List Int
  | [] => []
  | x :: xs => insertSorted x (isort xs)

def AllLe (x : Int) : List Int → Prop
  | [] => True
  | y :: ys => x ≤ y ∧ AllLe x ys

def Sorted : List Int → Prop
  | [] => True
  | x :: xs => AllLe x xs ∧ Sorted xs

private theorem allLe_of_le {x y : Int} {xs : List Int} (hxy : x ≤ y) (h : AllLe y xs) :
    AllLe x xs := by
  induction xs with
  | nil => trivial
  | cons z zs ih => exact ⟨Int.le_trans hxy h.1, ih h.2⟩

private theorem allLe_insertSorted {x a : Int} {xs : List Int} (hxa : x ≤ a) (h : AllLe x xs) :
    AllLe x (insertSorted a xs) := by
  induction xs with
  | nil => exact ⟨hxa, trivial⟩
  | cons y ys ih =>
    unfold insertSorted
    match Int.decLe a y with
    | isTrue hay =>
      simp only [hay, ↓reduceIte]
      exact ⟨hxa, h.1, h.2⟩
    | isFalse hay =>
      simp only [hay, ↓reduceIte]
      exact ⟨h.1, ih h.2⟩

private theorem insertSorted_sorted (a : Int) (xs : List Int) (hs : Sorted xs) :
    Sorted (insertSorted a xs) := by
  induction xs with
  | nil => exact ⟨trivial, trivial⟩
  | cons y ys ih =>
    unfold insertSorted
    match Int.decLe a y with
    | isTrue hay =>
      simp only [hay, ↓reduceIte]
      exact ⟨⟨hay, allLe_of_le hay hs.1⟩, hs⟩
    | isFalse hay =>
      simp only [hay, ↓reduceIte]
      have hya : y ≤ a := by omega
      exact ⟨allLe_insertSorted hya hs.1, ih hs.2⟩

theorem isort_sorted (xs : List Int) : Sorted (isort xs) := by
  induction xs with
  | nil => trivial
  | cons x rest ih => exact insertSorted_sorted x (isort rest) ih

private theorem insertSorted_length (x : Int) (xs : List Int) :
    (insertSorted x xs).length = xs.length + 1 := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    unfold insertSorted
    match Int.decLe x y with
    | isTrue hxy => simp [hxy]
    | isFalse hxy => simp [hxy, ih]

theorem isort_length (xs : List Int) : (isort xs).length = xs.length := by
  induction xs with
  | nil => rfl
  | cons x rest ih =>
    unfold isort
    rw [insertSorted_length, ih]
    rfl

private theorem rankOf_insertSorted (t a : Int) (xs : List Int) :
    rankOf t (insertSorted a xs) = (if a ≤ t then 1 else 0) + rankOf t xs := by
  induction xs with
  | nil =>
    unfold insertSorted rankOf
    rfl
  | cons y ys ih =>
    unfold insertSorted
    match Int.decLe a y with
    | isTrue hay =>
      simp only [hay, ↓reduceIte]
      rfl
    | isFalse hay =>
      simp only [hay, ↓reduceIte, rankOf]
      rw [ih]
      omega

theorem isort_count_le (t : Int) (xs : List Int) : rankOf t (isort xs) = rankOf t xs := by
  induction xs with
  | nil => rfl
  | cons x rest ih =>
    unfold isort
    rw [rankOf_insertSorted, ih]
    rfl

private theorem countLt_insertSorted (t a : Int) (xs : List Int) :
    countLt t (insertSorted a xs) = (if a < t then 1 else 0) + countLt t xs := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    unfold insertSorted
    match Int.decLe a y with
    | isTrue hay =>
      simp only [hay, ↓reduceIte]
      rfl
    | isFalse hay =>
      simp only [hay, ↓reduceIte, countLt]
      rw [ih]
      omega

theorem isort_count_lt (t : Int) (xs : List Int) : countLt t (isort xs) = countLt t xs := by
  induction xs with
  | nil => rfl
  | cons x rest ih =>
    unfold isort
    rw [countLt_insertSorted, ih]
    rfl

def listGetD : List Int → Nat → Int
  | [], _ => 0
  | x :: _, 0 => x
  | _ :: xs, i + 1 => listGetD xs i

def kthOrderStat (k : Nat) (xs : List Int) : Int :=
  listGetD (isort xs) (k - 1)

def removeAt : Nat → List Int → List Int
  | _, [] => []
  | 0, _ :: xs => xs
  | i + 1, x :: xs => x :: removeAt i xs

private theorem removeAt_length (i : Nat) (xs : List Int) (hi : i < xs.length) :
    (removeAt i xs).length + 1 = xs.length := by
  induction xs generalizing i with
  | nil => cases hi
  | cons x rest ih =>
    cases i with
    | zero => rfl
    | succ i' =>
      simp only [removeAt, List.length_cons] at hi ⊢
      have h := ih i' (by omega)
      omega

private theorem allLe_getD {x : Int} {xs : List Int} {j : Nat}
    (hall : AllLe x xs) (hj : j < xs.length) : x ≤ listGetD xs j := by
  induction xs generalizing j with
  | nil => cases hj
  | cons y ys ih =>
    cases j with
    | zero => exact hall.1
    | succ j' => exact ih hall.2 (by simp at hj; omega)

private theorem sorted_rankOf_getD (s : List Int) (j : Nat) (hs : Sorted s) (hj : j < s.length) :
    j + 1 ≤ rankOf (listGetD s j) s := by
  induction s generalizing j with
  | nil => cases hj
  | cons y ys ih =>
    cases j with
    | zero =>
      unfold listGetD rankOf
      have hle : y ≤ y := Int.le_refl y
      simp only [hle, ↓reduceIte]
      omega
    | succ j' =>
      simp only [listGetD, rankOf]
      have hj' : j' < ys.length := by simp at hj; omega
      have hyle : y ≤ listGetD ys j' := allLe_getD hs.1 hj'
      have hrec := ih j' hs.2 hj'
      simp only [hyle, ↓reduceIte]
      omega

theorem conformal_threshold_covers_rank (s : List Int) (n k : Nat)
    (hs : Sorted s) (hlen : s.length = n + 1) (hk1 : 1 ≤ k) (hkn : k ≤ n + 1) :
    k ≤ rankOf (listGetD s (k - 1)) s := by
  have hj : k - 1 < s.length := by omega
  have h := sorted_rankOf_getD s (k - 1) hs hj
  omega

private theorem countLt_zero_of_allLe {x : Int} {xs : List Int} (hall : AllLe x xs) :
    countLt x xs = 0 := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    unfold countLt
    have hnlt : ¬ (y < x) := by have := hall.1; omega
    simp only [hnlt, ↓reduceIte, Nat.zero_add]
    exact ih hall.2

theorem sorted_le_getD_iff_countLt (s : List Int) (j : Nat) (x : Int)
    (hs : Sorted s) (hj : j < s.length) :
    x ≤ listGetD s j ↔ countLt x s ≤ j := by
  induction s generalizing j with
  | nil => cases hj
  | cons y ys ih =>
    cases j with
    | zero =>
      simp only [listGetD, countLt]
      constructor
      · intro hxy
        have hnlt : ¬ (y < x) := by omega
        have hall : AllLe x ys := allLe_of_le hxy hs.1
        have hz : countLt x ys = 0 := countLt_zero_of_allLe hall
        simp [hnlt, hz]
      · intro hcnt
        match Int.decLt y x with
        | isTrue hlt =>
          simp only [hlt, ↓reduceIte] at hcnt
          omega
        | isFalse hnlt => omega
    | succ j' =>
      have hj' : j' < ys.length := by simp at hj; omega
      simp only [listGetD, countLt]
      constructor
      · intro hle
        have hrec := (ih j' hs.2 hj').mp hle
        match Int.decLt y x with
        | isTrue hlt => simp only [hlt, ↓reduceIte]; omega
        | isFalse hnlt => simp only [hnlt, ↓reduceIte]; omega
      · intro hcnt
        match Int.decLt y x with
        | isTrue hlt =>
          simp only [hlt, ↓reduceIte] at hcnt
          exact (ih j' hs.2 hj').mpr (by omega)
        | isFalse hnlt =>
          have hxy : x ≤ y := by omega
          exact Int.le_trans hxy (allLe_getD hs.1 hj')

private theorem sorted_getD_mono (s : List Int) (i j : Nat)
    (hs : Sorted s) (hij : i ≤ j) (hj : j < s.length) :
    listGetD s i ≤ listGetD s j := by
  induction s generalizing i j with
  | nil => cases hj
  | cons y ys ih =>
    cases i with
    | zero =>
      cases j with
      | zero => exact Int.le_refl y
      | succ j' =>
        simp only [listGetD]
        exact allLe_getD hs.1 (by simp at hj; omega)
    | succ i' =>
      cases j with
      | zero => omega
      | succ j' =>
        simp only [listGetD]
        exact ih i' j' hs.2 (by omega) (by simp at hj; omega)

theorem kthOrderStat_mono (xs : List Int) (k1 k2 : Nat)
    (h1 : 1 ≤ k1) (h12 : k1 ≤ k2) (h2 : k2 ≤ xs.length) :
    kthOrderStat k1 xs ≤ kthOrderStat k2 xs := by
  unfold kthOrderStat
  apply sorted_getD_mono (isort xs) (k1 - 1) (k2 - 1) (isort_sorted xs) (by omega)
  rw [isort_length]
  omega

private theorem countLt_removeAt_self (all : List Int) (i : Nat) (hi : i < all.length) :
    countLt (listGetD all i) (removeAt i all) = countLt (listGetD all i) all := by
  induction all generalizing i with
  | nil => cases hi
  | cons y ys ih =>
    cases i with
    | zero =>
      simp only [listGetD, removeAt, countLt]
      have hnlt : ¬ (y < y) := by omega
      simp [hnlt]
    | succ i' =>
      simp only [listGetD, removeAt, countLt]
      have hrec := ih i' (by simp at hi; omega)
      rw [hrec]

theorem loo_threshold_iff_pooled (all : List Int) (n i k : Nat)
    (hlen : all.length = n + 1) (hi : i < all.length) (hk1 : 1 ≤ k) (hkn : k ≤ n) :
    listGetD all i ≤ kthOrderStat k (removeAt i all) ↔
    listGetD all i ≤ kthOrderStat k all := by
  have hcalLen : (removeAt i all).length = n := by
    have h := removeAt_length i all hi
    omega
  have hcalIdx : k - 1 < (isort (removeAt i all)).length := by
    rw [isort_length, hcalLen]; omega
  have hallIdx : k - 1 < (isort all).length := by
    rw [isort_length, hlen]; omega
  unfold kthOrderStat
  rw [sorted_le_getD_iff_countLt (isort (removeAt i all)) (k - 1) _ (isort_sorted _) hcalIdx]
  rw [sorted_le_getD_iff_countLt (isort all) (k - 1) _ (isort_sorted _) hallIdx]
  rw [isort_count_lt, isort_count_lt, countLt_removeAt_self all i hi]

def conformalCovered (cal : List Int) (alphaNum alphaDen : Nat) (x : Int) : Bool :=
  match conformalRank cal.length alphaNum alphaDen with
  | 0 => false
  | k =>
    if cal.length < k then true
    else decide (x ≤ kthOrderStat k cal)

def countPredIndices (p : Nat → Bool) : Nat → Nat
  | 0 => 0
  | m + 1 => (if p m then 1 else 0) + countPredIndices p m

def looCoveredCount (all : List Int) (alphaNum alphaDen : Nat) : Nat :=
  countPredIndices
    (fun i => conformalCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
    all.length

private theorem countPredIndices_shift (p : Nat → Bool) (m : Nat) :
    countPredIndices p (m + 1) =
    (if p 0 then 1 else 0) + countPredIndices (fun i => p (i + 1)) m := by
  induction m with
  | zero => rfl
  | succ m' ih =>
    change (if p (m' + 1) then 1 else 0) + countPredIndices p (m' + 1) =
      (if p 0 then 1 else 0) + ((if p (m' + 1) then 1 else 0) + countPredIndices (fun i => p (i + 1)) m')
    rw [ih]
    omega

private theorem countPredIndices_congr (p q : Nat → Bool) (m : Nat)
    (heq : ∀ i, i < m → p i = q i) :
    countPredIndices p m = countPredIndices q m := by
  induction m with
  | zero => rfl
  | succ m' ih =>
    unfold countPredIndices
    rw [heq m' (Nat.lt_succ_self m'), ih (fun i hi => heq i (Nat.lt_succ_of_lt hi))]

private theorem countPredIndices_true (m : Nat) :
    countPredIndices (fun _ => true) m = m := by
  induction m with
  | zero => rfl
  | succ m' ih =>
    unfold countPredIndices
    simp [ih]
    omega

private theorem rankOf_eq_countPredIndices (t : Int) (xs : List Int) :
    rankOf t xs = countPredIndices (fun i => decide (listGetD xs i ≤ t)) xs.length := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    simp only [rankOf, List.length_cons]
    rw [countPredIndices_shift]
    simp only [listGetD, ih]
    match Int.decLe y t with
    | isTrue hle => simp [hle]
    | isFalse hle => simp [hle]

private theorem decide_eq_of_iff {P Q : Prop} [Decidable P] [Decidable Q] (h : P ↔ Q) :
    decide P = decide Q := by
  cases hd1 : decide P with
  | true =>
    have hp : P := of_decide_eq_true hd1
    exact (decide_eq_true (h.mp hp)).symm
  | false =>
    have hnp : ¬P := of_decide_eq_false hd1
    exact (decide_eq_false (fun hq => hnp (h.mpr hq))).symm

-- Main Finite-Sample Split Conformal Coverage Guarantee (`P-09`):
-- Over all `n + 1` leave-one-out positions of the test point among `n + 1`
-- exchangeable scores, the exact rational coverage fraction is at least `1 - alpha`:
--   `coveredCount / (n + 1) >= (alphaDen - alphaNum) / alphaDen`.
theorem splitConformal_finite_sample_coverage (all : List Int) (n alphaNum alphaDen : Nat)
    (hlen : all.length = n + 1) (hden : 0 < alphaDen) (_halpha : alphaNum ≤ alphaDen) :
    (n + 1) * (alphaDen - alphaNum) ≤ looCoveredCount all alphaNum alphaDen * alphaDen := by
  have hkBound : conformalRank n alphaNum alphaDen ≤ n + 1 :=
    conformalRank_le_succ n alphaNum alphaDen hden
  have hceil : (n + 1) * (alphaDen - alphaNum) ≤
      conformalRank n alphaNum alphaDen * alphaDen :=
    ceilDiv_mul_ge _ _ hden
  cases hk : conformalRank n alphaNum alphaDen with
  | zero =>
    rw [hk, Nat.zero_mul] at hceil
    have hzero : (n + 1) * (alphaDen - alphaNum) = 0 := by omega
    rw [hzero]
    exact Nat.zero_le _
  | succ k' =>
    have hgeK : k' + 1 ≤ looCoveredCount all alphaNum alphaDen := by
      unfold looCoveredCount
      match Nat.decLt n (k' + 1) with
      | isTrue hgt =>
        have hEqAll : countPredIndices
            (fun i => conformalCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
            all.length = all.length := by
          calc countPredIndices
                (fun i => conformalCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
                all.length
              = countPredIndices (fun _ => true) all.length := by
                apply countPredIndices_congr
                intro i hi
                have hcalLen : (removeAt i all).length = n := by
                  have h := removeAt_length i all hi; omega
                unfold conformalCovered
                rw [hcalLen, hk]
                exact if_pos hgt
            _ = all.length := countPredIndices_true all.length
        rw [hEqAll, hlen]
        omega
      | isFalse hngt =>
        have hkn : k' + 1 ≤ n := by omega
        have hEqPool : countPredIndices
            (fun i => conformalCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
            all.length =
            countPredIndices
              (fun i => decide (listGetD all i ≤ kthOrderStat (k' + 1) all))
              all.length := by
          apply countPredIndices_congr
          intro i hi
          have hcalLen : (removeAt i all).length = n := by
            have h := removeAt_length i all hi; omega
          unfold conformalCovered
          rw [hcalLen, hk]
          change (if n < k' + 1 then true
                  else decide (listGetD all i ≤ kthOrderStat (k' + 1) (removeAt i all))) = _
          rw [if_neg hngt]
          have hiff := loo_threshold_iff_pooled all n i (k' + 1) hlen hi (by omega) hkn
          exact decide_eq_of_iff hiff
        rw [hEqPool, ← rankOf_eq_countPredIndices, ← isort_count_le]
        unfold kthOrderStat
        exact conformal_threshold_covers_rank (isort all) n (k' + 1) (isort_sorted all)
          (by rw [isort_length, hlen]) (by omega) (by omega)
    have hmul : (k' + 1) * alphaDen ≤ looCoveredCount all alphaNum alphaDen * alphaDen :=
      Nat.mul_le_mul_right alphaDen hgeK
    rw [hk] at hceil
    exact Nat.le_trans hceil hmul

-- Smaller miscoverage `alpha1 <= alpha2` produces a larger prediction set `C(alpha2) subset C(alpha1)`.
theorem conformal_monotone_in_alpha (cal : List Int) (n1 d1 n2 d2 : Nat) (x : Int)
    (hd1 : 0 < d1) (hd2 : 0 < d2) (h1 : n1 ≤ d1) (h2 : n2 ≤ d2)
    (halpha : n1 * d2 ≤ n2 * d1)
    (hcov : conformalCovered cal n2 d2 x = true) :
    conformalCovered cal n1 d1 x = true := by
  have hrank : conformalRank cal.length n2 d2 ≤ conformalRank cal.length n1 d1 :=
    conformalRank_mono_alpha cal.length n1 d1 n2 d2 hd1 hd2 h1 h2 halpha
  unfold conformalCovered at hcov ⊢
  cases hk2 : conformalRank cal.length n2 d2 with
  | zero =>
    rw [hk2] at hcov
    cases hcov
  | succ k2' =>
    cases hk1 : conformalRank cal.length n1 d1 with
    | zero =>
      rw [hk1, hk2] at hrank
      omega
    | succ k1' =>
      rw [hk2] at hcov
      rw [hk1, hk2] at hrank
      match Nat.decLt cal.length (k1' + 1) with
      | isTrue hlt1 =>
        simp [hlt1]
      | isFalse hnlt1 =>
        have hle1 : k1' + 1 ≤ cal.length := by omega
        have hnlt2 : ¬ (cal.length < k2' + 1) := by omega
        simp only [hnlt2, ↓reduceIte, decide_eq_true_eq] at hcov
        simp only [hnlt1, ↓reduceIte, decide_eq_true_eq]
        have hmono := kthOrderStat_mono cal (k2' + 1) (k1' + 1) (by omega) hrank hle1
        exact Int.le_trans hcov hmono

-- Exchangeability invariance: leave-one-out coverage depends ONLY on the sorted multiset of scores.
theorem conformal_perm_invariant (all1 all2 : List Int) (alphaNum alphaDen : Nat)
    (hsame : isort all1 = isort all2) :
    looCoveredCount all1 alphaNum alphaDen = looCoveredCount all2 alphaNum alphaDen := by
  have hlenEq : all1.length = all2.length := by
    rw [← isort_length all1, ← isort_length all2, hsame]
  cases hlen : all1.length with
  | zero =>
    have hlen2 : all2.length = 0 := by omega
    unfold looCoveredCount
    rw [hlen, hlen2]
    rfl
  | succ n =>
    have hlen2 : all2.length = n + 1 := by omega
    cases hk : conformalRank n alphaNum alphaDen with
    | zero =>
      have hz1 : looCoveredCount all1 alphaNum alphaDen = 0 := by
        unfold looCoveredCount
        have h0 : countPredIndices (fun _ => false) all1.length = 0 := by
          clear hlen hlen2 hlenEq hsame hk
          induction all1.length with
          | zero => rfl
          | succ m ih => unfold countPredIndices; simp [ih]
        rw [← h0]
        apply countPredIndices_congr
        intro i hi
        have hcl : (removeAt i all1).length = n := by
          have h := removeAt_length i all1 hi; omega
        unfold conformalCovered; rw [hcl, hk]
      have hz2 : looCoveredCount all2 alphaNum alphaDen = 0 := by
        unfold looCoveredCount
        have h0 : countPredIndices (fun _ => false) all2.length = 0 := by
          clear hlen hlen2 hlenEq hsame hk
          induction all2.length with
          | zero => rfl
          | succ m ih => unfold countPredIndices; simp [ih]
        rw [← h0]
        apply countPredIndices_congr
        intro i hi
        have hcl : (removeAt i all2).length = n := by
          have h := removeAt_length i all2 hi; omega
        unfold conformalCovered; rw [hcl, hk]
      rw [hz1, hz2]
    | succ k' =>
      match Nat.decLt n (k' + 1) with
      | isTrue hgt =>
        have h1 : looCoveredCount all1 alphaNum alphaDen = n + 1 := by
          unfold looCoveredCount
          calc countPredIndices
                (fun i => conformalCovered (removeAt i all1) alphaNum alphaDen (listGetD all1 i))
                all1.length
              = countPredIndices (fun _ => true) all1.length := by
                apply countPredIndices_congr
                intro i hi
                have hcl : (removeAt i all1).length = n := by
                  have h := removeAt_length i all1 hi; omega
                unfold conformalCovered; rw [hcl, hk]; exact if_pos hgt
            _ = all1.length := countPredIndices_true all1.length
            _ = n + 1 := hlen
        have h2 : looCoveredCount all2 alphaNum alphaDen = n + 1 := by
          unfold looCoveredCount
          calc countPredIndices
                (fun i => conformalCovered (removeAt i all2) alphaNum alphaDen (listGetD all2 i))
                all2.length
              = countPredIndices (fun _ => true) all2.length := by
                apply countPredIndices_congr
                intro i hi
                have hcl : (removeAt i all2).length = n := by
                  have h := removeAt_length i all2 hi; omega
                unfold conformalCovered; rw [hcl, hk]; exact if_pos hgt
            _ = all2.length := countPredIndices_true all2.length
            _ = n + 1 := hlen2
        rw [h1, h2]
      | isFalse hngt =>
        have hkn : k' + 1 ≤ n := by omega
        have h1 : looCoveredCount all1 alphaNum alphaDen =
            rankOf (listGetD (isort all1) (k' + 1 - 1)) (isort all1) := by
          unfold looCoveredCount
          have heq : countPredIndices
              (fun i => conformalCovered (removeAt i all1) alphaNum alphaDen (listGetD all1 i))
              all1.length =
              countPredIndices (fun i => decide (listGetD all1 i ≤ kthOrderStat (k' + 1) all1)) all1.length := by
            apply countPredIndices_congr
            intro i hi
            have hcl : (removeAt i all1).length = n := by
              have h := removeAt_length i all1 hi; omega
            unfold conformalCovered; rw [hcl, hk]
            change (if n < k' + 1 then true
                    else decide (listGetD all1 i ≤ kthOrderStat (k' + 1) (removeAt i all1))) = _
            rw [if_neg hngt]
            have hiff := loo_threshold_iff_pooled all1 n i (k' + 1) hlen hi (by omega) hkn
            exact decide_eq_of_iff hiff
          rw [heq, ← rankOf_eq_countPredIndices, ← isort_count_le]
          rfl
        have h2 : looCoveredCount all2 alphaNum alphaDen =
            rankOf (listGetD (isort all2) (k' + 1 - 1)) (isort all2) := by
          unfold looCoveredCount
          have heq : countPredIndices
              (fun i => conformalCovered (removeAt i all2) alphaNum alphaDen (listGetD all2 i))
              all2.length =
              countPredIndices (fun i => decide (listGetD all2 i ≤ kthOrderStat (k' + 1) all2)) all2.length := by
            apply countPredIndices_congr
            intro i hi
            have hcl : (removeAt i all2).length = n := by
              have h := removeAt_length i all2 hi; omega
            unfold conformalCovered; rw [hcl, hk]
            change (if n < k' + 1 then true
                    else decide (listGetD all2 i ≤ kthOrderStat (k' + 1) (removeAt i all2))) = _
            rw [if_neg hngt]
            have hiff := loo_threshold_iff_pooled all2 n i (k' + 1) hlen2 hi (by omega) hkn
            exact decide_eq_of_iff hiff
          rw [heq, ← rankOf_eq_countPredIndices, ← isort_count_le]
          rfl
        rw [h1, h2, hsame]

/-! ## 2. TrueTime Clock-Uncertainty Interval Algebra Bridged to `Bilattice.Bel` (`T-05`) -/

structure TTInterval where
  earliest : Int
  latest : Int
  valid : earliest ≤ latest

def ttContains (iv : TTInterval) (t : Int) : Prop :=
  iv.earliest ≤ t ∧ t ≤ iv.latest

def ttRefines (wide narrow : TTInterval) : Prop :=
  wide.earliest ≤ narrow.earliest ∧ narrow.latest ≤ wide.latest

def ttBefore (a b : TTInterval) : Bel :=
  if a.latest < b.earliest then Bel.T
  else if b.latest < a.earliest then Bel.F
  else Bel.U

private theorem bel_T_ne_F : Bel.T ≠ Bel.F := fun h =>
  Eq.mp (congrArg Bel.lo h) trivial

private theorem bel_T_ne_U : Bel.T ≠ Bel.U := fun h =>
  Eq.mp (congrArg Bel.lo h) trivial

private theorem bel_F_ne_U : Bel.F ≠ Bel.U := fun h =>
  Eq.mp (congrArg Bel.hi h.symm) trivial

theorem ttBefore_consistent (a b : TTInterval) : (ttBefore a b).Consistent := by
  unfold ttBefore
  match Int.decLt a.latest b.earliest with
  | isTrue h1 => rw [if_pos h1]; exact Bel.consistent_T
  | isFalse h1 =>
    rw [if_neg h1]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 => rw [if_pos h2]; exact Bel.consistent_F
    | isFalse h2 => rw [if_neg h2]; exact Bel.consistent_U

theorem ttBefore_T_iff (a b : TTInterval) : ttBefore a b = Bel.T ↔ a.latest < b.earliest := by
  unfold ttBefore
  match Int.decLt a.latest b.earliest with
  | isTrue h1 =>
    rw [if_pos h1]
    exact ⟨fun _ => h1, fun _ => rfl⟩
  | isFalse h1 =>
    rw [if_neg h1]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 =>
      rw [if_pos h2]
      exact ⟨fun h => False.elim (bel_T_ne_F h.symm), fun h => False.elim (h1 h)⟩
    | isFalse h2 =>
      rw [if_neg h2]
      exact ⟨fun h => False.elim (bel_T_ne_U h.symm), fun h => False.elim (h1 h)⟩

theorem ttBefore_F_iff (a b : TTInterval) : ttBefore a b = Bel.F ↔ b.latest < a.earliest := by
  unfold ttBefore
  match Int.decLt a.latest b.earliest with
  | isTrue h1 =>
    rw [if_pos h1]
    have ha := a.valid
    have hb := b.valid
    exact ⟨fun h => False.elim (bel_T_ne_F h), fun h => False.elim (by omega)⟩
  | isFalse h1 =>
    rw [if_neg h1]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 =>
      rw [if_pos h2]
      exact ⟨fun _ => h2, fun _ => rfl⟩
    | isFalse h2 =>
      rw [if_neg h2]
      exact ⟨fun h => False.elim (bel_F_ne_U h.symm), fun h => False.elim (h2 h)⟩

theorem ttBefore_U_iff (a b : TTInterval) :
    ttBefore a b = Bel.U ↔ b.earliest ≤ a.latest ∧ a.earliest ≤ b.latest := by
  unfold ttBefore
  match Int.decLt a.latest b.earliest with
  | isTrue h1 =>
    rw [if_pos h1]
    exact ⟨fun h => False.elim (bel_T_ne_U h), fun h => False.elim (by omega)⟩
  | isFalse h1 =>
    rw [if_neg h1]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 =>
      rw [if_pos h2]
      exact ⟨fun h => False.elim (bel_F_ne_U h), fun h => False.elim (by omega)⟩
    | isFalse h2 =>
      rw [if_neg h2]
      exact ⟨fun _ => ⟨by omega, by omega⟩, fun _ => rfl⟩

theorem ttBefore_T_implies_real_lt (a b : TTInterval) (h : ttBefore a b = Bel.T) :
    ∀ tA tB, ttContains a tA → ttContains b tB → tA < tB := by
  have hlt := (ttBefore_T_iff a b).mp h
  intro tA tB hA hB
  have hA2 := hA.2
  have hB1 := hB.1
  omega

theorem ttBefore_F_implies_real_gt (a b : TTInterval) (h : ttBefore a b = Bel.F) :
    ∀ tA tB, ttContains a tA → ttContains b tB → tB < tA := by
  have hlt := (ttBefore_F_iff a b).mp h
  intro tA tB hA hB
  have hA1 := hA.1
  have hB2 := hB.2
  omega

-- Tightness of returning `Bel.U`: for ANY overlapping intervals, there exist
-- valid physical times witnessing `tA <= tB` AND valid physical times witnessing `tB' <= tA'`.
theorem ttBefore_U_witnesses_both_orders (a b : TTInterval) (h : ttBefore a b = Bel.U) :
    (∃ tA tB, ttContains a tA ∧ ttContains b tB ∧ tA ≤ tB) ∧
    (∃ tA' tB', ttContains a tA' ∧ ttContains b tB' ∧ tB' ≤ tA') := by
  have hover := (ttBefore_U_iff a b).mp h
  refine ⟨⟨a.earliest, b.latest, ⟨Int.le_refl _, a.valid⟩, ⟨b.valid, Int.le_refl _⟩, hover.2⟩,
          ⟨a.latest, b.earliest, ⟨a.valid, Int.le_refl _⟩, ⟨Int.le_refl _, b.valid⟩, hover.1⟩⟩

-- Strict interior overlap witnesses strictly opposite physical causal orders.
theorem ttBefore_U_strict_overlap_witnesses (a b : TTInterval)
    (h1 : a.earliest < b.latest) (h2 : b.earliest < a.latest) :
    ttBefore a b = Bel.U ∧
    (∃ tA tB, ttContains a tA ∧ ttContains b tB ∧ tA < tB) ∧
    (∃ tA' tB', ttContains a tA' ∧ ttContains b tB' ∧ tB' < tA') := by
  refine ⟨(ttBefore_U_iff a b).mpr ⟨by omega, by omega⟩,
          ⟨a.earliest, b.latest, ⟨Int.le_refl _, a.valid⟩, ⟨b.valid, Int.le_refl _⟩, h1⟩,
          ⟨a.latest, b.earliest, ⟨a.valid, Int.le_refl _⟩, ⟨Int.le_refl _, b.valid⟩, h2⟩⟩

-- Spanner Commit-Wait: waiting until `now.earliest > commit.latest` guarantees
-- `ttBefore commit next = Bel.T` for any subsequent event starting at/after `now`.
theorem ttCommitWait_guarantees_T (commit now next : TTInterval)
    (hwait : commit.latest < now.earliest) (hnext : now.earliest ≤ next.earliest) :
    ttBefore commit next = Bel.T := by
  apply (ttBefore_T_iff commit next).mpr
  omega

theorem ttBefore_transitive_T (a b c : TTInterval)
    (hab : ttBefore a b = Bel.T) (hbc : ttBefore b c = Bel.T) :
    ttBefore a c = Bel.T := by
  have h1 := (ttBefore_T_iff a b).mp hab
  have h2 := (ttBefore_T_iff b c).mp hbc
  have hb := b.valid
  apply (ttBefore_T_iff a c).mpr
  omega

theorem ttBefore_irrefl_T (a : TTInterval) : ttBefore a a ≠ Bel.T := by
  intro h
  have hlt := (ttBefore_T_iff a a).mp h
  have hv := a.valid
  omega

-- Clock-synchronization tightening is monotone in Lion's Bilattice precision order `leK`!
theorem ttBefore_monoK (a a' b b' : TTInterval)
    (ha : ttRefines a a') (hb : ttRefines b b') :
    Bel.leK (ttBefore a b) (ttBefore a' b') := by
  unfold ttBefore
  match Int.decLt a.latest b.earliest with
  | isTrue h1 =>
    simp only [h1, ↓reduceIte]
    have h1' : a'.latest < b'.earliest := by
      have ha2 := ha.2; have hb1 := hb.1; omega
    simp only [h1', ↓reduceIte]
    exact ⟨id, id⟩
  | isFalse h1 =>
    simp only [h1, ↓reduceIte]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 =>
      simp only [h2, ↓reduceIte]
      have hnot1' : ¬ (a'.latest < b'.earliest) := by
        have ha1 := ha.1; have hb2 := hb.2; have hva' := a'.valid; have hvb' := b'.valid; omega
      have h2' : b'.latest < a'.earliest := by
        have ha1 := ha.1; have hb2 := hb.2; omega
      simp only [hnot1', h2', ↓reduceIte]
      exact ⟨id, id⟩
    | isFalse h2 =>
      simp only [h2, ↓reduceIte]
      exact Bel.U_leastK _

theorem ttBefore_certifies_iff (a b : TTInterval) :
    Bel.certifies (ttBefore a b) ↔ ttBefore a b = Bel.T := by
  unfold ttBefore Bel.certifies
  match Int.decLt a.latest b.earliest with
  | isTrue h1 =>
    rw [if_pos h1]
    exact ⟨fun _ => rfl, fun _ => trivial⟩
  | isFalse h1 =>
    rw [if_neg h1]
    match Int.decLt b.latest a.earliest with
    | isTrue h2 =>
      rw [if_pos h2]
      exact ⟨fun hf => False.elim hf, fun heq => False.elim (bel_T_ne_F heq.symm)⟩
    | isFalse h2 =>
      rw [if_neg h2]
      exact ⟨fun hf => False.elim hf, fun heq => False.elim (bel_T_ne_U heq.symm)⟩

/-! ## 3. Exact-Q (`QPos`), Provenance Semirings (`K`-Relations) & Discrete Bayes (`S-05`) -/

-- Exact non-negative rationals `(num / den)` with `den > 0`.
structure QPos where
  num : Nat
  den : Nat
  denPos : 0 < den
  deriving DecidableEq

namespace QPos

def zero : QPos := ⟨0, 1, Nat.zero_lt_one⟩
def one : QPos := ⟨1, 1, Nat.zero_lt_one⟩
def ofNat (n : Nat) : QPos := ⟨n, 1, Nat.zero_lt_one⟩

def equiv (a b : QPos) : Prop :=
  a.num * b.den = b.num * a.den

def eqB (a b : QPos) : Bool :=
  decide (a.num * b.den = b.num * a.den)

def le (a b : QPos) : Prop :=
  a.num * b.den ≤ b.num * a.den

def add (a b : QPos) : QPos :=
  ⟨a.num * b.den + b.num * a.den, a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩

def mul (a b : QPos) : QPos :=
  ⟨a.num * b.num, a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩

def divPos (a b : QPos) (hb : 0 < b.num) : QPos :=
  ⟨a.num * b.den, a.den * b.num, Nat.mul_pos a.denPos hb⟩

def toQRat (q : QPos) : QRat :=
  ⟨(q.num : Int), q.den, q.denPos⟩

theorem equiv_refl (a : QPos) : equiv a a := rfl

theorem equiv_symm {a b : QPos} (h : equiv a b) : equiv b a := h.symm

theorem equiv_trans {a b c : QPos} (hab : equiv a b) (hbc : equiv b c) : equiv a c := by
  apply Nat.eq_of_mul_eq_mul_right b.denPos
  have h1 : a.num * c.den * b.den = a.num * b.den * c.den := Nat.mul_right_comm _ _ _
  have h2 : c.num * a.den * b.den = c.num * b.den * a.den := Nat.mul_right_comm _ _ _
  rw [h1, hab, Nat.mul_right_comm, hbc, ← h2]

theorem le_refl (a : QPos) : le a a := Nat.le_refl _

theorem le_trans {a b c : QPos} (hab : le a b) (hbc : le b c) : le a c := by
  apply Nat.le_of_mul_le_mul_right _ b.denPos
  have h1 : a.num * b.den * c.den ≤ b.num * a.den * c.den := Nat.mul_le_mul_right c.den hab
  have h2 : b.num * c.den * a.den ≤ c.num * b.den * a.den := Nat.mul_le_mul_right a.den hbc
  have e1 : a.num * c.den * b.den = a.num * b.den * c.den := Nat.mul_right_comm _ _ _
  have e2 : b.num * a.den * c.den = b.num * c.den * a.den := Nat.mul_right_comm _ _ _
  have e3 : c.num * a.den * b.den = c.num * b.den * a.den := Nat.mul_right_comm _ _ _
  rw [e1, e3]
  exact Nat.le_trans h1 (e2 ▸ h2)

theorem zero_le (a : QPos) : le zero a := by
  unfold le zero
  dsimp only
  rw [Nat.zero_mul]
  exact Nat.zero_le _

theorem le_add_left (a b : QPos) : le a (add a b) := by
  unfold le add
  dsimp only
  rw [Nat.add_mul]
  have heq : a.num * (a.den * b.den) = a.num * b.den * a.den := by ac_rfl
  rw [heq]
  exact Nat.le_add_right _ _

theorem le_add_right (a b : QPos) : le b (add a b) := by
  unfold le add
  dsimp only
  rw [Nat.add_mul]
  have heq : b.num * (a.den * b.den) = b.num * a.den * b.den := by ac_rfl
  rw [heq]
  exact Nat.le_add_left _ _

theorem add_congr {a a' b b' : QPos} (ha : equiv a a') (hb : equiv b b') :
    equiv (add a b) (add a' b') := by
  unfold equiv add at *
  dsimp only at *
  rw [Nat.add_mul, Nat.add_mul]
  have h1 : a.num * b.den * (a'.den * b'.den) = (a.num * a'.den) * (b.den * b'.den) := by ac_rfl
  have h2 : b.num * a.den * (a'.den * b'.den) = (b.num * b'.den) * (a.den * a'.den) := by ac_rfl
  have h3 : a'.num * b'.den * (a.den * b.den) = (a'.num * a.den) * (b.den * b'.den) := by ac_rfl
  have h4 : b'.num * a'.den * (a.den * b.den) = (b'.num * b.den) * (a.den * a'.den) := by ac_rfl
  rw [h1, h2, h3, h4, ha, hb]

theorem mul_congr {a a' b b' : QPos} (ha : equiv a a') (hb : equiv b b') :
    equiv (mul a b) (mul a' b') := by
  unfold equiv mul at *
  dsimp only at *
  have h1 : a.num * b.num * (a'.den * b'.den) = (a.num * a'.den) * (b.num * b'.den) := by ac_rfl
  have h2 : a'.num * b'.num * (a.den * b.den) = (a'.num * a.den) * (b'.num * b.den) := by ac_rfl
  rw [h1, h2, ha, hb]

theorem add_comm (a b : QPos) : equiv (add a b) (add b a) := by
  unfold equiv add
  dsimp only
  rw [Nat.add_comm (a.num * b.den), Nat.mul_comm a.den b.den]

theorem add_assoc (a b c : QPos) : equiv (add (add a b) c) (add a (add b c)) := by
  unfold equiv add
  dsimp only
  rw [Nat.add_mul, Nat.add_mul, Nat.add_mul, Nat.add_mul, Nat.add_mul, Nat.add_mul]
  have e1 : a.num * b.den * c.den * (a.den * (b.den * c.den)) =
            a.num * (b.den * c.den) * (a.den * b.den * c.den) := by ac_rfl
  have e2 : b.num * a.den * c.den * (a.den * (b.den * c.den)) =
            b.num * c.den * a.den * (a.den * b.den * c.den) := by ac_rfl
  have e3 : c.num * (a.den * b.den) * (a.den * (b.den * c.den)) =
            c.num * b.den * a.den * (a.den * b.den * c.den) := by ac_rfl
  rw [e1, e2, e3, Nat.add_assoc]

theorem zero_add (a : QPos) : equiv (add zero a) a := by
  unfold equiv add zero
  dsimp only
  rw [Nat.zero_mul, Nat.zero_add, Nat.mul_one, Nat.one_mul]

theorem mul_comm (a b : QPos) : equiv (mul a b) (mul b a) := by
  unfold equiv mul
  dsimp only
  rw [Nat.mul_comm a.num b.num, Nat.mul_comm a.den b.den]

theorem mul_assoc (a b c : QPos) : equiv (mul (mul a b) c) (mul a (mul b c)) := by
  unfold equiv mul
  dsimp only
  ac_rfl

theorem one_mul (a : QPos) : equiv (mul one a) a := by
  unfold equiv mul one
  dsimp only
  rw [Nat.one_mul, Nat.one_mul]

theorem zero_mul (a : QPos) : equiv (mul zero a) zero := by
  unfold equiv mul zero
  dsimp only
  rw [Nat.zero_mul, Nat.zero_mul, Nat.zero_mul]

theorem left_distrib (a b c : QPos) : equiv (mul a (add b c)) (add (mul a b) (mul a c)) := by
  unfold equiv mul add
  dsimp only
  rw [Nat.mul_add, Nat.add_mul, Nat.add_mul]
  have h1 : a.num * (b.num * c.den) * (a.den * b.den * (a.den * c.den)) =
            a.num * b.num * (a.den * c.den) * (a.den * (b.den * c.den)) := by ac_rfl
  have h2 : a.num * (c.num * b.den) * (a.den * b.den * (a.den * c.den)) =
            a.num * c.num * (a.den * b.den) * (a.den * (b.den * c.den)) := by ac_rfl
  rw [h1, h2]

theorem divPos_add (a b c : QPos) (hc : 0 < c.num) :
    equiv (add (divPos a c hc) (divPos b c hc)) (divPos (add a b) c hc) := by
  unfold equiv add divPos
  dsimp only
  rw [Nat.add_mul, Nat.add_mul, Nat.add_mul]
  have h1 : a.num * c.den * (b.den * c.num) * (a.den * b.den * c.num) =
            a.num * b.den * c.den * (a.den * c.num * (b.den * c.num)) := by ac_rfl
  have h2 : b.num * c.den * (a.den * c.num) * (a.den * b.den * c.num) =
            b.num * a.den * c.den * (a.den * c.num * (b.den * c.num)) := by ac_rfl
  rw [h1, h2]

theorem divPos_self (z : QPos) (hz : 0 < z.num) : equiv (divPos z z hz) one := by
  unfold equiv divPos one
  dsimp only
  rw [Nat.mul_one, Nat.one_mul, Nat.mul_comm]

theorem divPos_le_one (a z : QPos) (hz : 0 < z.num) (hle : le a z) :
    le (divPos a z hz) one := by
  unfold le divPos one at *
  dsimp only
  rw [Nat.mul_one, Nat.one_mul, Nat.mul_comm a.den z.num]
  exact hle

theorem divPos_mul_cancel (a z : QPos) (hz : 0 < z.num) :
    equiv (mul (divPos a z hz) z) a := by
  unfold equiv mul divPos
  dsimp only
  ac_rfl

-- Exact bridge from `QPos` to `CanonicalData.QRat`.
theorem toQRat_preserves_ops (a b : QPos) :
    (equiv a b ↔ QRat.equiv a.toQRat b.toQRat) ∧
    (le a b ↔ QRat.le a.toQRat b.toQRat) ∧
    QRat.equiv (add a b).toQRat (QRat.add a.toQRat b.toQRat) ∧
    QRat.equiv (mul a b).toQRat (QRat.mul a.toQRat b.toQRat) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · unfold equiv QRat.equiv toQRat
    dsimp only
    rw [← Int.natCast_mul, ← Int.natCast_mul]
    exact Int.ofNat_inj.symm
  · unfold le QRat.le toQRat
    dsimp only
    rw [← Int.natCast_mul, ← Int.natCast_mul]
    exact Int.ofNat_le.symm
  · unfold QRat.equiv QRat.add add toQRat
    dsimp only
    rw [Int.natCast_add, Int.natCast_mul, Int.natCast_mul]
  · unfold QRat.equiv QRat.mul mul toQRat
    dsimp only
    rw [Int.natCast_mul]

end QPos

-- Tropical (min-plus) semiring for shortest-path / minimum-cost provenance.
inductive Tropical where
  | inf
  | fin (n : Nat)
  deriving DecidableEq

namespace Tropical

def min : Tropical → Tropical → Tropical
  | .inf, b => b
  | a, .inf => a
  | .fin a, .fin b => .fin (Nat.min a b)

def add : Tropical → Tropical → Tropical
  | .inf, _ => .inf
  | _, .inf => .inf
  | .fin a, .fin b => .fin (a + b)

private theorem nat_min_comm (a b : Nat) : Nat.min a b = Nat.min b a := by
  simp only [Nat.min_def]
  match Nat.decLe a b, Nat.decLe b a with
  | isTrue h1, isTrue h2 => rw [if_pos h1, if_pos h2]; omega
  | isTrue h1, isFalse h2 => rw [if_pos h1, if_neg h2]
  | isFalse h1, isTrue h2 => rw [if_neg h1, if_pos h2]
  | isFalse h1, isFalse h2 => omega

private theorem nat_min_assoc (a b c : Nat) :
    Nat.min (Nat.min a b) c = Nat.min a (Nat.min b c) := by
  simp only [Nat.min_def]
  match Nat.decLe a b, Nat.decLe b c, Nat.decLe a c with
  | isTrue hab, isTrue hbc, isTrue hac => simp only [hab, hbc, hac, ↓reduceIte]
  | isTrue hab, isTrue hbc, isFalse hac => omega
  | isTrue hab, isFalse hbc, isTrue hac => simp only [hab, hbc, hac, ↓reduceIte]
  | isTrue hab, isFalse hbc, isFalse hac => simp only [hab, hbc, hac, ↓reduceIte]
  | isFalse hab, isTrue hbc, isTrue hac => simp only [hab, hbc, hac, ↓reduceIte]
  | isFalse hab, isTrue hbc, isFalse hac => simp only [hab, hbc, hac, ↓reduceIte]
  | isFalse hab, isFalse hbc, isTrue hac => omega
  | isFalse hab, isFalse hbc, isFalse hac => simp only [hab, hbc, hac, ↓reduceIte]

private theorem nat_add_min_distrib (a b c : Nat) :
    a + Nat.min b c = Nat.min (a + b) (a + c) := by
  simp only [Nat.min_def]
  match Nat.decLe b c with
  | isTrue hbc =>
    have h : a + b ≤ a + c := by omega
    rw [if_pos hbc, if_pos h]
  | isFalse hbc =>
    have h : ¬ (a + b ≤ a + c) := by omega
    rw [if_neg hbc, if_neg h]

theorem min_comm (a b : Tropical) : min a b = min b a := by
  cases a <;> cases b <;> dsimp only [min]
  all_goals try rfl
  exact congrArg Tropical.fin (nat_min_comm _ _)

theorem min_assoc (a b c : Tropical) : min (min a b) c = min a (min b c) := by
  cases a <;> cases b <;> cases c <;> dsimp only [min]
  all_goals try rfl
  exact congrArg Tropical.fin (nat_min_assoc _ _ _)

theorem add_comm (a b : Tropical) : add a b = add b a := by
  cases a <;> cases b <;> dsimp only [add]
  all_goals try rfl
  exact congrArg Tropical.fin (Nat.add_comm _ _)

theorem add_assoc (a b c : Tropical) : add (add a b) c = add a (add b c) := by
  cases a <;> cases b <;> cases c <;> dsimp only [add]
  all_goals try rfl
  exact congrArg Tropical.fin (Nat.add_assoc _ _ _)

theorem left_distrib (a b c : Tropical) :
    add a (min b c) = min (add a b) (add a c) := by
  cases a <;> cases b <;> cases c <;> dsimp only [add, min]
  all_goals try rfl
  exact congrArg Tropical.fin (nat_add_min_distrib _ _ _)

end Tropical

-- Commutative Provenance Semiring (`KSemiring`) with explicit setoid equivalence.
structure KSemiring (K : Type) where
  eqv : K → K → Prop
  zero : K
  one : K
  add : K → K → K
  mul : K → K → K
  eqv_refl : ∀ a, eqv a a
  eqv_symm : ∀ {a b}, eqv a b → eqv b a
  eqv_trans : ∀ {a b c}, eqv a b → eqv b c → eqv a c
  add_congr : ∀ {a a' b b'}, eqv a a' → eqv b b' → eqv (add a b) (add a' b')
  mul_congr : ∀ {a a' b b'}, eqv a a' → eqv b b' → eqv (mul a b) (mul a' b')
  add_comm : ∀ a b, eqv (add a b) (add b a)
  add_assoc : ∀ a b c, eqv (add (add a b) c) (add a (add b c))
  zero_add : ∀ a, eqv (add zero a) a
  mul_comm : ∀ a b, eqv (mul a b) (mul b a)
  mul_assoc : ∀ a b c, eqv (mul (mul a b) c) (mul a (mul b c))
  one_mul : ∀ a, eqv (mul one a) a
  zero_mul : ∀ a, eqv (mul zero a) zero
  left_distrib : ∀ a b c, eqv (mul a (add b c)) (add (mul a b) (mul a c))

namespace KSemiring

theorem right_distrib {K : Type} (S : KSemiring K) (a b c : K) :
    S.eqv (S.mul (S.add a b) c) (S.add (S.mul a c) (S.mul b c)) :=
  S.eqv_trans (S.mul_comm (S.add a b) c)
    (S.eqv_trans (S.left_distrib c a b)
      (S.add_congr (S.mul_comm c a) (S.mul_comm c b)))

theorem mul_zero {K : Type} (S : KSemiring K) (a : K) :
    S.eqv (S.mul a S.zero) S.zero :=
  S.eqv_trans (S.mul_comm a S.zero) (S.zero_mul a)

theorem add_zero {K : Type} (S : KSemiring K) (a : K) :
    S.eqv (S.add a S.zero) a :=
  S.eqv_trans (S.add_comm a S.zero) (S.zero_add a)

theorem mul_one {K : Type} (S : KSemiring K) (a : K) :
    S.eqv (S.mul a S.one) a :=
  S.eqv_trans (S.mul_comm a S.one) (S.one_mul a)

end KSemiring

-- Four canonical commutative provenance semirings:
def boolSemiring : KSemiring Bool where
  eqv := Eq
  zero := false
  one := true
  add := or
  mul := and
  eqv_refl := fun _ => rfl
  eqv_symm := fun h => h.symm
  eqv_trans := fun h1 h2 => h1.trans h2
  add_congr := fun h1 h2 => by rw [h1, h2]
  mul_congr := fun h1 h2 => by rw [h1, h2]
  add_comm := fun a b => by cases a <;> cases b <;> rfl
  add_assoc := fun a b c => by cases a <;> cases b <;> cases c <;> rfl
  zero_add := fun a => by cases a <;> rfl
  mul_comm := fun a b => by cases a <;> cases b <;> rfl
  mul_assoc := fun a b c => by cases a <;> cases b <;> cases c <;> rfl
  one_mul := fun a => by cases a <;> rfl
  zero_mul := fun a => by cases a <;> rfl
  left_distrib := fun a b c => by cases a <;> cases b <;> cases c <;> rfl

def natSemiring : KSemiring Nat where
  eqv := Eq
  zero := 0
  one := 1
  add := Nat.add
  mul := Nat.mul
  eqv_refl := fun _ => rfl
  eqv_symm := fun h => h.symm
  eqv_trans := fun h1 h2 => h1.trans h2
  add_congr := fun h1 h2 => by rw [h1, h2]
  mul_congr := fun h1 h2 => by rw [h1, h2]
  add_comm := Nat.add_comm
  add_assoc := Nat.add_assoc
  zero_add := Nat.zero_add
  mul_comm := Nat.mul_comm
  mul_assoc := Nat.mul_assoc
  one_mul := Nat.one_mul
  zero_mul := Nat.zero_mul
  left_distrib := Nat.mul_add

def tropicalSemiring : KSemiring Tropical where
  eqv := Eq
  zero := Tropical.inf
  one := Tropical.fin 0
  add := Tropical.min
  mul := Tropical.add
  eqv_refl := fun _ => rfl
  eqv_symm := fun h => h.symm
  eqv_trans := fun h1 h2 => h1.trans h2
  add_congr := fun h1 h2 => by rw [h1, h2]
  mul_congr := fun h1 h2 => by rw [h1, h2]
  add_comm := Tropical.min_comm
  add_assoc := Tropical.min_assoc
  zero_add := fun a => by cases a <;> rfl
  mul_comm := Tropical.add_comm
  mul_assoc := Tropical.add_assoc
  one_mul := fun a => by cases a <;> dsimp only [Tropical.add] <;> simp
  zero_mul := fun a => by cases a <;> rfl
  left_distrib := Tropical.left_distrib

def qPosSemiring : KSemiring QPos where
  eqv := QPos.equiv
  zero := QPos.zero
  one := QPos.one
  add := QPos.add
  mul := QPos.mul
  eqv_refl := QPos.equiv_refl
  eqv_symm := QPos.equiv_symm
  eqv_trans := QPos.equiv_trans
  add_congr := QPos.add_congr
  mul_congr := QPos.mul_congr
  add_comm := QPos.add_comm
  add_assoc := QPos.add_assoc
  zero_add := QPos.zero_add
  mul_comm := QPos.mul_comm
  mul_assoc := QPos.mul_assoc
  one_mul := QPos.one_mul
  zero_mul := QPos.zero_mul
  left_distrib := QPos.left_distrib

-- K-Relations & Positive Relational Algebra (`RA+`).
abbrev KRel (A K : Type) := A → K

def kRelEqv {A K : Type} (S : KSemiring K) (r1 r2 : KRel A K) : Prop :=
  ∀ x, S.eqv (r1 x) (r2 x)

def kEmpty {A K : Type} (S : KSemiring K) : KRel A K :=
  fun _ => S.zero

def kUnion {A K : Type} (S : KSemiring K) (r1 r2 : KRel A K) : KRel A K :=
  fun x => S.add (r1 x) (r2 x)

def kSelect {A K : Type} (S : KSemiring K) (p : A → Bool) (r : KRel A K) : KRel A K :=
  fun x => if p x then r x else S.zero

def kJoin {A B K : Type} (S : KSemiring K) (r1 : KRel A K) (r2 : KRel B K) : KRel (A × B) K :=
  fun xy => S.mul (r1 xy.1) (r2 xy.2)

def kProject {A B K : Type} (S : KSemiring K) (eqB : B → B → Bool)
    (dom : List A) (f : A → B) (r : KRel A K) : KRel B K :=
  fun b => dom.foldr (fun a acc => if eqB (f a) b then S.add (r a) acc else acc) S.zero

theorem kJoin_distrib_kUnion {A B K : Type} (S : KSemiring K)
    (r1 : KRel A K) (r2 r3 : KRel B K) :
    kRelEqv S (kJoin S r1 (kUnion S r2 r3)) (kUnion S (kJoin S r1 r2) (kJoin S r1 r3)) :=
  fun xy => S.left_distrib (r1 xy.1) (r2 xy.2) (r3 xy.2)

theorem kJoin_distrib_kUnion_right {A B K : Type} (S : KSemiring K)
    (r1 r2 : KRel A K) (r3 : KRel B K) :
    kRelEqv S (kJoin S (kUnion S r1 r2) r3) (kUnion S (kJoin S r1 r3) (kJoin S r2 r3)) :=
  fun xy => S.right_distrib (r1 xy.1) (r2 xy.1) (r3 xy.2)

-- Bridge from `Nat`-provenance K-relations to positive `CalmZSet.ZSet`.
def kRelNatToZSet {A : Type} (r : KRel A Nat) : ZSet A :=
  fun a => (r a : Int)

theorem kRelNat_bridge_calmZSet {A B : Type} (r1 r2 : KRel A Nat) (r3 : KRel B Nat) :
    IsPos (kRelNatToZSet r1) ∧
    kRelNatToZSet (kUnion natSemiring r1 r2) = zAdd (kRelNatToZSet r1) (kRelNatToZSet r2) ∧
    kRelNatToZSet (kJoin natSemiring r1 r3) = zJoin (kRelNatToZSet r1) (kRelNatToZSet r3) := by
  refine ⟨fun a => Int.natCast_nonneg (r1 a), ?_, ?_⟩
  · funext a
    unfold kRelNatToZSet kUnion natSemiring zAdd
    exact Int.natCast_add (r1 a) (r2 a)
  · funext ab
    unfold kRelNatToZSet kJoin natSemiring zJoin
    exact Int.natCast_mul (r1 ab.1) (r3 ab.2)

-- Semiring homomorphisms & positive relational algebra evaluation.
structure KHom {K1 K2 : Type} (S1 : KSemiring K1) (S2 : KSemiring K2) where
  fn : K1 → K2
  map_eqv : ∀ {a b}, S1.eqv a b → S2.eqv (fn a) (fn b)
  map_zero : S2.eqv (fn S1.zero) S2.zero
  map_one : S2.eqv (fn S1.one) S2.one
  map_add : ∀ a b, S2.eqv (fn (S1.add a b)) (S2.add (fn a) (fn b))
  map_mul : ∀ a b, S2.eqv (fn (S1.mul a b)) (S2.mul (fn a) (fn b))

inductive Schema : Type where
  | atom : Schema
  | pair : Schema → Schema → Schema

def Schema.interp : Schema → Type
  | .atom => Nat
  | .pair s1 s2 => s1.interp × s2.interp

def Schema.eqB : (s : Schema) → s.interp → s.interp → Bool
  | .atom => fun (a b : Nat) => decide (a = b)
  | .pair s1 s2 => fun (a1, a2) (b1, b2) => Schema.eqB s1 a1 b1 && Schema.eqB s2 a2 b2

inductive PosQuery : Schema → Type where
  | empty (s : Schema) : PosQuery s
  | base (relId : Nat) : PosQuery .atom
  | union {s : Schema} (q1 q2 : PosQuery s) : PosQuery s
  | select {s : Schema} (p : s.interp → Bool) (q : PosQuery s) : PosQuery s
  | join {s1 s2 : Schema} (q1 : PosQuery s1) (q2 : PosQuery s2) : PosQuery (.pair s1 s2)
  | project {s1 s2 : Schema} (dom : List s1.interp) (f : s1.interp → s2.interp)
      (q : PosQuery s1) : PosQuery s2

def evalPosQuery {K : Type} (S : KSemiring K) (db : Nat → KRel Nat K) :
    {s : Schema} → PosQuery s → KRel s.interp K
  | _, .empty _ => kEmpty S
  | _, .base r => db r
  | _, .union q1 q2 => kUnion S (evalPosQuery S db q1) (evalPosQuery S db q2)
  | _, .select p q => kSelect S p (evalPosQuery S db q)
  | _, .join q1 q2 => kJoin S (evalPosQuery S db q1) (evalPosQuery S db q2)
  | _, .project dom f q => kProject S (Schema.eqB _) dom f (evalPosQuery S db q)

def mapDB {K1 K2 : Type} {S1 : KSemiring K1} {S2 : KSemiring K2}
    (h : KHom S1 S2) (db : Nat → KRel Nat K1) : Nat → KRel Nat K2 :=
  fun r x => h.fn (db r x)

-- Fundamental Theorem of Provenance Semirings (Green-Karvounarakis-Tannen):
-- Any semiring homomorphism commutes with evaluation of EVERY positive RA+ query!
theorem kHom_preserves_eval {K1 K2 : Type} {S1 : KSemiring K1} {S2 : KSemiring K2}
    (h : KHom S1 S2) (db : Nat → KRel Nat K1) :
    ∀ {s : Schema} (q : PosQuery s) (t : s.interp),
      S2.eqv (h.fn (evalPosQuery S1 db q t)) (evalPosQuery S2 (mapDB h db) q t)
  | _, .empty _, _ => h.map_zero
  | _, .base _, _ => S2.eqv_refl _
  | _, .union q1 q2, t =>
    S2.eqv_trans (h.map_add _ _)
      (S2.add_congr (kHom_preserves_eval h db q1 t) (kHom_preserves_eval h db q2 t))
  | _, .select p q, t => by
    unfold evalPosQuery kSelect
    cases p t
    · exact h.map_zero
    · exact kHom_preserves_eval h db q t
  | _, .join q1 q2, (t1, t2) =>
    S2.eqv_trans (h.map_mul _ _)
      (S2.mul_congr (kHom_preserves_eval h db q1 t1) (kHom_preserves_eval h db q2 t2))
  | _, .project dom f q, b => by
    unfold evalPosQuery kProject
    induction dom with
    | nil => exact h.map_zero
    | cons a rest ih =>
      simp only [List.foldr_cons]
      cases Schema.eqB _ (f a) b
      · exact ih
      · exact S2.eqv_trans (h.map_add _ _)
          (S2.add_congr (kHom_preserves_eval h db q a) ih)

-- Concrete canonical semiring homomorphisms.
def natToBoolHom : KHom natSemiring boolSemiring where
  fn := fun n => decide (0 < n)
  map_eqv := fun h => by
    change decide (0 < _) = decide (0 < _)
    rw [h]
  map_zero := rfl
  map_one := rfl
  map_add := fun a b => by
    change decide (0 < a + b) = (decide (0 < a) || decide (0 < b))
    cases a with
    | zero => cases b <;> simp
    | succ a' =>
      cases b with
      | zero => simp
      | succ b' =>
        have h : 0 < a' + 1 + (b' + 1) := by omega
        simp [h]
  map_mul := fun a b => by
    change decide (0 < a * b) = (decide (0 < a) && decide (0 < b))
    cases a with
    | zero => simp
    | succ a' =>
      cases b with
      | zero => simp
      | succ b' =>
        have h : 0 < (a' + 1) * (b' + 1) := Nat.mul_pos (Nat.succ_pos a') (Nat.succ_pos b')
        simp [h]

def qPosToBoolHom : KHom qPosSemiring boolSemiring where
  fn := fun q => decide (0 < q.num)
  map_eqv := fun {a b} heq => by
    change decide (0 < a.num) = decide (0 < b.num)
    change a.num * b.den = b.num * a.den at heq
    cases ha : a.num with
    | zero =>
      rw [ha, Nat.zero_mul] at heq
      cases hb : b.num with
      | zero => rfl
      | succ k =>
        rw [hb] at heq
        have hpos : 0 < (k + 1) * a.den := Nat.mul_pos (Nat.succ_pos k) a.denPos
        omega
    | succ k =>
      cases hb : b.num with
      | zero =>
        rw [ha, hb, Nat.zero_mul] at heq
        have hpos : 0 < (k + 1) * b.den := Nat.mul_pos (Nat.succ_pos k) b.denPos
        omega
      | succ j => simp
  map_zero := rfl
  map_one := rfl
  map_add := fun a b => by
    change decide (0 < (QPos.add a b).num) = (decide (0 < a.num) || decide (0 < b.num))
    unfold QPos.add
    dsimp only
    cases ha : a.num with
    | zero =>
      cases hb : b.num with
      | zero => simp
      | succ j =>
        have hpos : 0 < (j + 1) * a.den := Nat.mul_pos (Nat.succ_pos j) a.denPos
        simp [Nat.zero_mul, hpos]
    | succ k =>
      have hpos : 0 < (k + 1) * b.den := Nat.mul_pos (Nat.succ_pos k) b.denPos
      have hsum : 0 < (k + 1) * b.den + b.num * a.den := by omega
      simp [hsum]
  map_mul := fun a b => by
    change decide (0 < (QPos.mul a b).num) = (decide (0 < a.num) && decide (0 < b.num))
    unfold QPos.mul
    dsimp only
    cases ha : a.num with
    | zero => simp
    | succ k =>
      cases hb : b.num with
      | zero => simp
      | succ j =>
        have hpos : 0 < (k + 1) * (j + 1) := Nat.mul_pos (Nat.succ_pos k) (Nat.succ_pos j)
        simp [hpos]

def natToQPosHom : KHom natSemiring qPosSemiring where
  fn := QPos.ofNat
  map_eqv := fun h => by rw [h]; exact QPos.equiv_refl _
  map_zero := QPos.equiv_refl _
  map_one := QPos.equiv_refl _
  map_add := fun a b => by
    unfold natSemiring qPosSemiring QPos.equiv QPos.add QPos.ofNat
    dsimp only
    simp
  map_mul := fun a b => by
    unfold natSemiring qPosSemiring QPos.equiv QPos.mul QPos.ofNat
    dsimp only
    simp

-- Exact-Q Discrete Bayesian Update & Zero-Drift Normalization.
def bayesJoint : List QPos → List QPos → List QPos
  | [], _ => []
  | _, [] => []
  | p :: ps, l :: ls => QPos.mul p l :: bayesJoint ps ls

def qPosSum : List QPos → QPos
  | [] => QPos.zero
  | q :: qs => QPos.add q (qPosSum qs)

def bayesEvidence (prior likelihood : List QPos) : QPos :=
  qPosSum (bayesJoint prior likelihood)

def bayesPosterior (prior likelihood : List QPos) : Option (List QPos) :=
  let joint := bayesJoint prior likelihood
  let z := qPosSum joint
  if h : 0 < z.num then
    some (joint.map (fun w => QPos.divPos w z h))
  else
    none

private def listGetQPos : List QPos → Nat → Option QPos
  | [], _ => none
  | q :: _, 0 => some q
  | _ :: qs, i + 1 => listGetQPos qs i

-- Bridge Bayesian posterior to `Bilattice.Bel`: zero evidence (`none`) fails closed to `Bel.U`.
def bayesCertainty (prior likelihood : List QPos) (idx : Nat) : Bel :=
  match bayesPosterior prior likelihood with
  | none => Bel.U
  | some post =>
    match listGetQPos post idx with
    | none => Bel.U
    | some p =>
      if QPos.eqB p QPos.one then Bel.T
      else if QPos.eqB p QPos.zero then Bel.F
      else Bel.U

theorem qPosSum_map_divPos (xs : List QPos) (z : QPos) (hz : 0 < z.num) :
    QPos.equiv (qPosSum (xs.map (fun w => QPos.divPos w z hz)))
      (QPos.divPos (qPosSum xs) z hz) := by
  induction xs with
  | nil =>
    simp only [List.map_nil, qPosSum, QPos.equiv, QPos.divPos, QPos.zero, Nat.zero_mul]
  | cons w rest ih =>
    simp only [List.map_cons, qPosSum]
    exact QPos.equiv_trans
      (QPos.add_congr (QPos.equiv_refl _) ih)
      (QPos.divPos_add w (qPosSum rest) z hz)

private theorem qPos_le_sum_of_mem {x : QPos} {xs : List QPos} (hmem : x ∈ xs) :
    QPos.le x (qPosSum xs) := by
  induction xs with
  | nil => cases hmem
  | cons y ys ih =>
    unfold qPosSum
    cases hmem with
    | head => exact QPos.le_add_left x (qPosSum ys)
    | tail _ htail => exact QPos.le_trans (ih htail) (QPos.le_add_right y (qPosSum ys))

private theorem mem_map_divPos (xs : List QPos) (z : QPos) (hz : 0 < z.num)
    (p : QPos) (hp : p ∈ xs.map (fun w => QPos.divPos w z hz)) :
    ∃ w, w ∈ xs ∧ QPos.divPos w z hz = p := by
  induction xs with
  | nil => cases hp
  | cons hd tl ih =>
    simp only [List.map_cons] at hp
    cases hp with
    | head => exact ⟨hd, .head _, rfl⟩
    | tail _ htl =>
      rcases ih htl with ⟨w, hw1, hw2⟩
      exact ⟨w, .tail _ hw1, hw2⟩

inductive ListRel {A B : Type} (R : A → B → Prop) : List A → List B → Prop where
  | nil : ListRel R [] []
  | cons {a b as bs} : R a b → ListRel R as bs → ListRel R (a :: as) (b :: bs)

theorem bayesPosterior_some_of_pos (prior likelihood : List QPos)
    (hpos : 0 < (bayesEvidence prior likelihood).num) :
    ∃ post, bayesPosterior prior likelihood = some post := by
  unfold bayesEvidence at hpos
  unfold bayesPosterior
  simp only [hpos, ↓reduceDIte]
  exact ⟨_, rfl⟩

-- Total Probability Normalization: whenever total evidence `Z > 0`,
-- posterior probabilities sum to EXACTLY `1` in `Q` (zero floating-point drift!).
theorem bayesPosterior_sum_one (prior likelihood post : List QPos)
    (hpost : bayesPosterior prior likelihood = some post) :
    QPos.equiv (qPosSum post) QPos.one := by
  unfold bayesPosterior at hpost
  match Nat.decLt 0 (qPosSum (bayesJoint prior likelihood)).num with
  | isTrue hz =>
    simp only [hz, ↓reduceDIte, Option.some.injEq] at hpost
    rw [← hpost]
    exact QPos.equiv_trans
      (qPosSum_map_divPos (bayesJoint prior likelihood) _ hz)
      (QPos.divPos_self _ hz)
  | isFalse hnz =>
    simp only [hnz, ↓reduceDIte] at hpost
    cases hpost

-- Every posterior probability lies strictly in `[0, 1]` in exact `Q`.
theorem bayesPosterior_in_unit_interval (prior likelihood post : List QPos)
    (hpost : bayesPosterior prior likelihood = some post) :
    ∀ p, p ∈ post → QPos.le QPos.zero p ∧ QPos.le p QPos.one := by
  unfold bayesPosterior at hpost
  match Nat.decLt 0 (qPosSum (bayesJoint prior likelihood)).num with
  | isTrue hz =>
    simp only [hz, ↓reduceDIte, Option.some.injEq] at hpost
    rw [← hpost]
    intro p hp
    rcases mem_map_divPos (bayesJoint prior likelihood) _ hz p hp with ⟨w, hwMem, hwEq⟩
    rw [← hwEq]
    exact ⟨QPos.zero_le _, QPos.divPos_le_one w _ hz (qPos_le_sum_of_mem hwMem)⟩
  | isFalse hnz =>
    simp only [hnz, ↓reduceDIte] at hpost
    cases hpost

-- Exact Bayes' Rule proportionality: `P(H_i | E) * P(E) == P(H_i) * P(E | H_i)`.
theorem bayesPosterior_bayes_law (prior likelihood post : List QPos)
    (hpost : bayesPosterior prior likelihood = some post) :
    ListRel
      (fun p w => QPos.equiv (QPos.mul p (bayesEvidence prior likelihood)) w)
      post (bayesJoint prior likelihood) := by
  unfold bayesPosterior at hpost
  match Nat.decLt 0 (qPosSum (bayesJoint prior likelihood)).num with
  | isTrue hz =>
    simp only [hz, ↓reduceDIte, Option.some.injEq] at hpost
    rw [← hpost]
    unfold bayesEvidence
    have hmap :
        ∀ (ys : List QPos) (z : QPos) (hz0 : 0 < z.num),
          ListRel (fun p w => QPos.equiv (QPos.mul p z) w)
            (ys.map (fun w => QPos.divPos w z hz0)) ys := by
      intro ys z hz0
      induction ys with
      | nil => exact .nil
      | cons y yt ih =>
        exact .cons (QPos.divPos_mul_cancel y z hz0) ih
    exact hmap (bayesJoint prior likelihood) (qPosSum (bayesJoint prior likelihood)) hz
  | isFalse hnz =>
    simp only [hnz, ↓reduceDIte] at hpost
    cases hpost

theorem bayesPosterior_zero_evidence_none (prior likelihood : List QPos)
    (hz : (bayesEvidence prior likelihood).num = 0) :
    bayesPosterior prior likelihood = none := by
  unfold bayesPosterior
  unfold bayesEvidence at hz
  have hnot : ¬ (0 < (qPosSum (bayesJoint prior likelihood)).num) := by omega
  simp [hnot]

theorem bayesCertainty_zero_evidence_U (prior likelihood : List QPos) (idx : Nat)
    (hz : (bayesEvidence prior likelihood).num = 0) :
    bayesCertainty prior likelihood idx = Bel.U ∧
    ¬Bel.certifies (bayesCertainty prior likelihood idx) := by
  unfold bayesCertainty
  rw [bayesPosterior_zero_evidence_none prior likelihood hz]
  exact ⟨rfl, fun h => h⟩

/-! ## 4. Constructive Negative Controls -/

namespace Controls

-- Control 1a: Uncalibrated raw `n`-quantile (floor `(1 - alpha) * n`, omitting `n + 1`)
-- FAILS `>= 1 - alpha` coverage on `n = 3, alpha = 1/4`, whereas split conformal SUCCEEDS!
def naiveFloorRank (n alphaNum alphaDen : Nat) : Nat :=
  (n * (alphaDen - alphaNum)) / alphaDen

def naiveFloorCovered (cal : List Int) (alphaNum alphaDen : Nat) (x : Int) : Bool :=
  match naiveFloorRank cal.length alphaNum alphaDen with
  | 0 => false
  | k =>
    if cal.length < k then true
    else decide (x ≤ kthOrderStat k cal)

def naiveFloorLooCount (all : List Int) (alphaNum alphaDen : Nat) : Nat :=
  countPredIndices
    (fun i => naiveFloorCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
    all.length

theorem uncalibrated_raw_quantile_misses_coverage :
    let all : List Int := [10, 20, 30, 40]
    all.length = 3 + 1 ∧
    naiveFloorLooCount all 1 4 = 2 ∧
    naiveFloorLooCount all 1 4 * 4 < (3 + 1) * (4 - 1) ∧
    looCoveredCount all 1 4 = 3 ∧
    (3 + 1) * (4 - 1) ≤ looCoveredCount all 1 4 * 4 := by
  decide

-- Control 1b: Even ceiling `ceil((1 - alpha) * n)` WITHOUT the `n + 1` finite-sample
-- correction FAILS `>= 1 - alpha` coverage on `n = 3, alpha = 1/3`, while conformal SUCCEEDS!
def naiveCeilRank (n alphaNum alphaDen : Nat) : Nat :=
  ceilDiv (n * (alphaDen - alphaNum)) alphaDen

def naiveCeilCovered (cal : List Int) (alphaNum alphaDen : Nat) (x : Int) : Bool :=
  match naiveCeilRank cal.length alphaNum alphaDen with
  | 0 => false
  | k =>
    if cal.length < k then true
    else decide (x ≤ kthOrderStat k cal)

def naiveCeilLooCount (all : List Int) (alphaNum alphaDen : Nat) : Nat :=
  countPredIndices
    (fun i => naiveCeilCovered (removeAt i all) alphaNum alphaDen (listGetD all i))
    all.length

theorem raw_ceil_without_plus_one_misses_coverage :
    let all : List Int := [10, 20, 30, 40]
    all.length = 3 + 1 ∧
    naiveCeilLooCount all 1 3 = 2 ∧
    naiveCeilLooCount all 1 3 * 3 < (3 + 1) * (3 - 1) ∧
    looCoveredCount all 1 3 = 3 ∧
    (3 + 1) * (3 - 1) ≤ looCoveredCount all 1 3 * 3 := by
  decide

-- Control 2: Midpoint clock comparison violates physical causality on overlapping intervals!
def midpointLt (a b : TTInterval) : Bool :=
  decide ((a.earliest + a.latest) / 2 < (b.earliest + b.latest) / 2)

def ivA : TTInterval := ⟨0, 10, by omega⟩
def ivB : TTInterval := ⟨4, 12, by omega⟩

theorem midpoint_clock_violates_causality :
    midpointLt ivA ivB = true ∧
    (∃ tA tB, ttContains ivA tA ∧ ttContains ivB tB ∧ tB < tA) ∧
    ttBefore ivA ivB = Bel.U ∧
    ¬Bel.certifies (ttBefore ivA ivB) := by
  have hmid : midpointLt ivA ivB = true := by decide
  have hwit : ∃ tA tB, ttContains ivA tA ∧ ttContains ivB tB ∧ tB < tA :=
    ⟨9, 5, ⟨by decide, by decide⟩, ⟨by decide, by decide⟩, by decide⟩
  have hU : ttBefore ivA ivB = Bel.U :=
    (ttBefore_U_iff ivA ivB).mpr ⟨by decide, by decide⟩
  refine ⟨hmid, hwit, hU, ?_⟩
  rw [hU]
  exact fun h => h

-- Control 3: Zero-evidence Bayes division trap — fails closed to `none` / `Bel.U`,
-- and NO positive rescaling of the joint weights can ever sum to `1`!
def uniformPrior2 : List QPos :=
  [⟨1, 2, by omega⟩, ⟨1, 2, by omega⟩]

def zeroLik2 : List QPos :=
  [QPos.zero, QPos.zero]

private theorem qPos_zero_not_equiv_one (q : QPos) (hz : q.num = 0) :
    ¬QPos.equiv q QPos.one := by
  intro heq
  unfold QPos.equiv QPos.one at heq
  dsimp only at heq
  rw [hz, Nat.zero_mul, Nat.one_mul] at heq
  have hpos := q.denPos
  omega

theorem zero_evidence_bayes_cannot_normalize :
    (bayesEvidence uniformPrior2 zeroLik2).num = 0 ∧
    bayesPosterior uniformPrior2 zeroLik2 = none ∧
    bayesCertainty uniformPrior2 zeroLik2 0 = Bel.U ∧
    (∀ s : QPos,
      ¬QPos.equiv (qPosSum ((bayesJoint uniformPrior2 zeroLik2).map (fun w => QPos.mul w s)))
        QPos.one) := by
  have hZ : (bayesEvidence uniformPrior2 zeroLik2).num = 0 := rfl
  have hNone : bayesPosterior uniformPrior2 zeroLik2 = none :=
    bayesPosterior_zero_evidence_none uniformPrior2 zeroLik2 hZ
  have hCert : bayesCertainty uniformPrior2 zeroLik2 0 = Bel.U :=
    (bayesCertainty_zero_evidence_U uniformPrior2 zeroLik2 0 hZ).1
  refine ⟨hZ, hNone, hCert, ?_⟩
  intro s
  apply qPos_zero_not_equiv_one
  simp [uniformPrior2, zeroLik2, bayesJoint, qPosSum, QPos.add, QPos.mul, QPos.zero]

-- Control 4: Non-distributive semiring operation (`add := (+)`, `mul := max`)
-- breaks `join(r1, union(r2, r3)) == union(join(r1, r2), join(r1, r3))` on a concrete 2-tuple!
def brokenUnion {A : Type} (r1 r2 : KRel A Nat) : KRel A Nat :=
  fun x => r1 x + r2 x

def brokenJoin (r1 r2 : KRel Nat Nat) : KRel (Nat × Nat) Nat :=
  fun xy => Nat.max (r1 xy.1) (r2 xy.2)

def relConst2 : KRel Nat Nat := fun _ => 2
def relConst1 : KRel Nat Nat := fun _ => 1

theorem non_distributive_semiring_breaks_join_union :
    brokenJoin relConst2 (brokenUnion relConst1 relConst1) (0, 0) = 2 ∧
    brokenUnion (brokenJoin relConst2 relConst1) (brokenJoin relConst2 relConst1) (0, 0) = 4 ∧
    brokenJoin relConst2 (brokenUnion relConst1 relConst1) (0, 0) ≠
      brokenUnion (brokenJoin relConst2 relConst1) (brokenJoin relConst2 relConst1) (0, 0) := by
  decide

-- Control 5: Inverted interval (`earliest > latest`) has NO valid real physical time
-- and breaks irreflexivity if passed to unchecked ordering!
structure RawInterval where
  earliest : Int
  latest : Int

def rawBefore (a b : RawInterval) : Bel :=
  if a.latest < b.earliest then Bel.T
  else if b.latest < a.earliest then Bel.F
  else Bel.U

def invertedIv : RawInterval := ⟨10, 5⟩

theorem inverted_interval_empty_and_vacuous :
    invertedIv.latest < invertedIv.earliest ∧
    (∀ t : Int, ¬ (invertedIv.earliest ≤ t ∧ t ≤ invertedIv.latest)) ∧
    rawBefore invertedIv invertedIv = Bel.T := by
  refine ⟨by decide, ?_, ?_⟩
  · intro t ⟨h1, h2⟩
    unfold invertedIv at h1 h2
    dsimp only at h1 h2
    omega
  · unfold rawBefore invertedIv
    dsimp only
    have hlt : (5 : Int) < 10 := by omega
    simp [hlt]

end Controls

end Lion.KernelV2.Uncertainty
