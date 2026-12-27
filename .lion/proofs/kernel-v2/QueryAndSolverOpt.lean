import CanonicalData
import DeBruijnKernel
import ChaseEUF
import CheckerSoundnessV2

/- Workstream W2 (QueryAndSolverOpt): Core Solver & Query Execution Scaling.
   Constructively formalizes (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Exact-Q Infinitesimal Dual Simplex (`InfRat` order, constructive δ-materialization
        `chooseDelta` from strict/non-strict infinitesimal feasibility to real `SatRatSys`,
        exact tableau row scaling & Gaussian elimination equivalence, signed tableau
        conflict-row Farkas weight extraction `extractFarkasWeights`, and bridge to both
        `CheckerSoundnessV2.checkFarkasRat_sound` and infinitesimal unsatisfiability).
     2. CDCL 2-Watched Literals semantic invariant (requiring distinct watched literals
        `cl[w0] ≠ cl[w1]`: neither conflicting nor semantically unit under consistent `A`,
        backtrack monotonicity, plus exact conflict & unit detection), binary resolution
        soundness (`resolveClause`), and RUP learned-clause chain model preservation across
        restarts over `DeBruijnKernel`.
     3. Selectivity-ordered conjunctive join permutation invariance, cover/permutation-driven
        canonical slot scatter (`scatterSlots`), and Worst-Case Optimal Free-Join / Multi-Way
        Trie Intersection (`intersectAll` membership + Nodup cardinality bound applied
        directly to `dedupNat`-normalized `trieSlice`s + `evalFreeJoin` soundness &
        completeness without unnecessary `Nodup` assumptions).
     4. Stateful undo-trail `ChaseEUF` E-graph (`EGraphState` with union-find `parent` map,
        prepended `eqs` log matching `ChaseEUF.egdStep`, and `EGraphUndo` trail): soundness
        preservation under `pushEq`/`link` and inductive rollback restoring exact `eqs`,
        `parent`, `EGraphSound`, `Cong`, and `checkCong` validity.
     5. Seven discriminative constructive negative controls (`Controls`). -/
namespace Lion.KernelV2.QueryAndSolverOpt

open Lion.KernelV2.CanonicalData
open Lion.KernelV2.DeBruijnKernel
open Lion.KernelV2.ChaseEUF
open Lion.KernelV2.CheckerSoundnessV2

/-! ## 1. Exact-Q Infinitesimal Dual Simplex (`InfRat`, Materialization, Pivots, Conflict Farkas) -/

def qSub (a b : QRat) : QRat := QRat.add a (QRat.neg b)

theorem neg_equiv_congr {a a' : QRat} (ha : QRat.equiv a a') :
    QRat.equiv (QRat.neg a) (QRat.neg a') := by
  unfold QRat.equiv QRat.neg at *
  dsimp only
  simp only [Int.neg_mul]
  rw [ha]

theorem qSub_pos_iff {a b : QRat} : QRatExt.lt QRatExt.zero (qSub a b) ↔ QRatExt.lt b a := by
  unfold QRatExt.lt qSub QRat.add QRat.neg QRatExt.zero QRat.ofInt
  dsimp only
  have ha : (0 : Int) < (a.den : Int) := by have := a.denPos; omega
  have hb : (0 : Int) < (b.den : Int) := by have := b.denPos; omega
  simp only [Int.zero_mul, Int.mul_one, Int.neg_mul]
  constructor <;> intro h <;> omega

/-- Exact rational reciprocal for nonzero `p` (constructive, zero axioms). -/
def qInv (p : QRat) (hp : p.num ≠ 0) : QRat :=
  if 0 < p.num then
    ⟨(p.den : Int), p.num.natAbs, Int.natAbs_pos.mpr hp⟩
  else
    ⟨-(p.den : Int), p.num.natAbs, Int.natAbs_pos.mpr hp⟩

theorem qInv_mul_cancel (p : QRat) (hp : p.num ≠ 0) :
    QRat.equiv (QRat.mul (qInv p hp) p) QRatExt.one := by
  unfold qInv QRat.equiv QRat.mul QRatExt.one QRat.ofInt
  by_cases hpos : 0 < p.num
  · simp only [hpos, ↓reduceIte]
    have hnat : (p.num.natAbs : Int) = p.num := Int.natAbs_of_nonneg (by omega)
    simp only [Int.natCast_mul, hnat, Int.natCast_one, Int.mul_one, Int.one_mul]
    rw [Int.mul_comm]
  · simp only [hpos, ↓reduceIte]
    have hneg : p.num < 0 := by omega
    have hnat : (p.num.natAbs : Int) = -p.num := by
      have := Int.ofNat_natAbs_of_nonpos (show p.num ≤ 0 by omega)
      omega
    simp only [Int.natCast_mul, hnat, Int.natCast_one, Int.mul_one, Int.one_mul,
      Int.neg_mul, Int.mul_neg]
    rw [Int.mul_comm]

theorem mul_qInv_cancel (p : QRat) (hp : p.num ≠ 0) :
    QRat.equiv (QRat.mul p (qInv p hp)) QRatExt.one :=
  QRat.equiv_trans (QRat.mul_comm p (qInv p hp)) (qInv_mul_cancel p hp)

theorem qInv_pos {p : QRat} (hp : QRatExt.lt QRatExt.zero p) :
    QRatExt.lt QRatExt.zero (qInv p (by
      have := (QRatExt.pos_iff p).mp hp; omega)) := by
  have hpos : 0 < p.num := (QRatExt.pos_iff p).mp hp
  rw [QRatExt.pos_iff]
  unfold qInv
  simp only [hpos, ↓reduceIte]
  have := p.denPos
  omega

def qMin (a b : QRat) : QRat := if QRat.leB a b then a else b

theorem qMin_le_left (a b : QRat) : QRat.le (qMin a b) a := by
  unfold qMin
  cases h : QRat.leB a b with
  | true => exact QRat.le_refl a
  | false =>
    simp only [Bool.false_eq_true, ↓reduceIte]
    rcases QRat.le_total a b with hab | hba
    · exfalso
      have ht : QRat.leB a b = true := (QRat.leB_iff a b).mpr hab
      rw [h] at ht; cases ht
    · exact hba

theorem qMin_le_right (a b : QRat) : QRat.le (qMin a b) b := by
  unfold qMin
  cases h : QRat.leB a b with
  | true => exact (QRat.leB_iff a b).mp h
  | false => exact QRat.le_refl b

theorem qMin_pos {a b : QRat} (ha : QRatExt.lt QRatExt.zero a) (hb : QRatExt.lt QRatExt.zero b) :
    QRatExt.lt QRatExt.zero (qMin a b) := by
  unfold qMin
  cases QRat.leB a b <;> simp [ha, hb]

/-- Infinitesimal rational `q + k * δ` (Dutertre & de Moura 2006 Dual Simplex). -/
structure InfRat where
  q : QRat
  k : QRat

def infZero : InfRat := ⟨QRatExt.zero, QRatExt.zero⟩
def infOfRat (r : QRat) : InfRat := ⟨r, QRatExt.zero⟩
def infStrictUpper (r : QRat) : InfRat := ⟨r, QRat.ofInt (-1)⟩

def infAdd (a b : InfRat) : InfRat := ⟨QRat.add a.q b.q, QRat.add a.k b.k⟩
def infScale (c : QRat) (a : InfRat) : InfRat := ⟨QRat.mul c a.q, QRat.mul c a.k⟩
def infEval (δ : QRat) (a : InfRat) : QRat := QRat.add a.q (QRat.mul a.k δ)

def infLe (a b : InfRat) : Prop :=
  QRatExt.lt a.q b.q ∨ (QRat.equiv a.q b.q ∧ QRat.le a.k b.k)

def infLt (a b : InfRat) : Prop :=
  QRatExt.lt a.q b.q ∨ (QRat.equiv a.q b.q ∧ QRatExt.lt a.k b.k)

theorem infLe_refl (a : InfRat) : infLe a a :=
  Or.inr ⟨QRat.equiv_refl a.q, QRat.le_refl a.k⟩

theorem infLt_irrefl (a : InfRat) : ¬ infLt a a := by
  rintro (h | ⟨_, h⟩)
  · exact QRatExt.lt_irrefl a.q h
  · exact QRatExt.lt_irrefl a.k h

theorem infLe_trans {a b c : InfRat} (hab : infLe a b) (hbc : infLe b c) : infLe a c := by
  rcases hab with h1 | ⟨e1, k1⟩ <;> rcases hbc with h2 | ⟨e2, k2⟩
  · exact Or.inl (QRatExt.lt_of_lt_of_le h1 (QRatExt.le_of_lt h2))
  · exact Or.inl (QRatExt.lt_of_lt_of_le h1 (QRatExt.le_of_equiv e2))
  · exact Or.inl (QRatExt.lt_of_le_of_lt (QRatExt.le_of_equiv e1) h2)
  · exact Or.inr ⟨QRat.equiv_trans e1 e2, QRat.le_trans k1 k2⟩

theorem infLt_of_le_of_lt {a b c : InfRat} (hab : infLe a b) (hbc : infLt b c) : infLt a c := by
  rcases hab with h1 | ⟨e1, k1⟩ <;> rcases hbc with h2 | ⟨e2, k2⟩
  · exact Or.inl (QRatExt.lt_of_lt_of_le h1 (QRatExt.le_of_lt h2))
  · exact Or.inl (QRatExt.lt_of_lt_of_le h1 (QRatExt.le_of_equiv e2))
  · exact Or.inl (QRatExt.lt_of_le_of_lt (QRatExt.le_of_equiv e1) h2)
  · exact Or.inr ⟨QRat.equiv_trans e1 e2, QRatExt.lt_of_le_of_lt k1 k2⟩

/-- Strict positive gap bound `δ_pair = (b.q - a.q) / (2 * (a.k - b.k))` whenever
    `a.q < b.q` and `b.k < a.k`, otherwise `1`. Ensures `infEval δ a < infEval δ b`
    for EVERY `0 < δ ≤ gapDelta a b`. -/
def gapDelta (a b : InfRat) : QRat :=
  let dq := qSub b.q a.q
  let dk := qSub a.k b.k
  if h : 0 < dq.num ∧ 0 < dk.num then
    let twoDk := QRat.mul (QRat.ofInt 2) dk
    have hTwoDk : twoDk.num ≠ 0 := by
      unfold twoDk QRat.mul QRat.ofInt
      dsimp only
      omega
    QRat.mul dq (qInv twoDk hTwoDk)
  else
    QRatExt.one

theorem gapDelta_pos (a b : InfRat) : QRatExt.lt QRatExt.zero (gapDelta a b) := by
  unfold gapDelta
  dsimp only
  split
  · rename_i h
    have hdq : QRatExt.lt QRatExt.zero (qSub b.q a.q) := (QRatExt.pos_iff _).mpr h.1
    have hTwoPos : QRatExt.lt QRatExt.zero (QRat.mul (QRat.ofInt 2) (qSub a.k b.k)) := by
      rw [QRatExt.pos_iff]
      unfold QRat.mul QRat.ofInt
      dsimp only
      omega
    have hInvPos := qInv_pos hTwoPos
    have hMul := QRatExt.mul_lt_mul_of_pos_left hdq hInvPos
    exact (QRatExt.equiv_lt_iff (QRatExt.mul_zero _) (QRat.equiv_refl _)).mp hMul
  · rw [QRatExt.pos_iff]; decide

/-- Computable global positive infinitesimal materializer across a finite constraint list. -/
def chooseDelta : List (InfRat × InfRat) → QRat
  | [] => QRatExt.one
  | (a, b) :: rest => qMin (gapDelta a b) (chooseDelta rest)

theorem chooseDelta_pos (cs : List (InfRat × InfRat)) :
    QRatExt.lt QRatExt.zero (chooseDelta cs) := by
  induction cs with
  | nil => rw [QRatExt.pos_iff]; decide
  | cons hd tl ih => exact qMin_pos (gapDelta_pos hd.1 hd.2) ih

theorem chooseDelta_le_mem {cs : List (InfRat × InfRat)} {p : InfRat × InfRat} (hm : p ∈ cs) :
    QRat.le (chooseDelta cs) (gapDelta p.1 p.2) := by
  induction cs with
  | nil => cases hm
  | cons hd tl ih =>
    cases hm with
    | head => exact qMin_le_left _ _
    | tail _ htl => exact QRat.le_trans (qMin_le_right _ _) (ih htl)

private theorem qRat_add_cancel_neg_right (a b : QRat) :
    QRat.equiv (QRat.add (qSub a b) b) a := by
  unfold qSub
  apply QRat.equiv_trans (QRatExt.add_assoc a (QRat.neg b) b)
  have h0 : QRat.equiv (QRat.add (QRat.neg b) b) QRatExt.zero :=
    QRat.equiv_trans (QRat.add_comm _ _) (QRat.add_neg b)
  exact QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl a) h0) (QRat.add_zero a)

private theorem qRat_lt_add_of_sub_gt {a b x y : QRat}
    (h : QRatExt.lt (qSub x y) (qSub b a)) :
    QRatExt.lt (QRat.add a x) (QRat.add b y) := by
  have hAdd := QRatExt.add_lt_add_of_lt_of_le h (QRat.le_refl (QRat.add a y))
  have eL : QRat.equiv (QRat.add (qSub x y) (QRat.add a y)) (QRat.add a x) := by
    apply QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) (QRat.add_comm a y))
    apply QRat.equiv_trans (QRatExt.add_assoc _ y a).symm
    apply QRat.equiv_trans (QRatExt.add_equiv_congr (qRat_add_cancel_neg_right x y) (QRat.equiv_refl a))
    exact QRat.add_comm x a
  have eR : QRat.equiv (QRat.add (qSub b a) (QRat.add a y)) (QRat.add b y) := by
    apply QRat.equiv_trans (QRatExt.add_assoc _ a y).symm
    exact QRatExt.add_equiv_congr (qRat_add_cancel_neg_right b a) (QRat.equiv_refl y)
  exact (QRatExt.equiv_lt_iff eL eR).mp hAdd

private theorem qRat_mul_sub_right (a b c : QRat) :
    QRat.equiv (QRat.mul (qSub a b) c) (qSub (QRat.mul a c) (QRat.mul b c)) := by
  unfold qSub
  have hNeg : QRat.equiv (QRat.mul (QRat.neg b) c) (QRat.neg (QRat.mul b c)) := by
    unfold QRat.equiv QRat.mul QRat.neg
    dsimp only
    rw [Int.neg_mul]
  exact QRat.equiv_trans (QRatExt.add_mul a (QRat.neg b) c)
    (QRatExt.add_equiv_congr (QRat.equiv_refl _) hNeg)

theorem infEval_lt_of_gap {a' b' : InfRat} {δ : QRat}
    (hδPos : QRatExt.lt QRatExt.zero δ)
    (hδLe : QRat.le δ (gapDelta a' b'))
    (hlt : infLt a' b') :
    QRatExt.lt (infEval δ a') (infEval δ b') := by
  rcases hlt with hqLt | ⟨hqEq, hkLt⟩
  · by_cases hk : a'.k.num * (b'.k.den : Int) ≤ b'.k.num * (a'.k.den : Int)
    · have hkLe : QRat.le a'.k b'.k := hk
      have hMulLe : QRat.le (QRat.mul a'.k δ) (QRat.mul b'.k δ) := by
        have h1 := QRatExt.mul_le_mul_of_nonneg_left (QRatExt.le_of_lt hδPos) hkLe
        exact (QRatExt.equiv_le_iff (QRat.mul_comm δ a'.k) (QRat.mul_comm δ b'.k)).mp h1
      exact QRatExt.add_lt_add_of_lt_of_le hqLt hMulLe
    · have hdkPos : QRatExt.lt QRatExt.zero (qSub a'.k b'.k) :=
        qSub_pos_iff.mpr (by unfold QRatExt.lt; omega)
      have hdqPos : QRatExt.lt QRatExt.zero (qSub b'.q a'.q) := qSub_pos_iff.mpr hqLt
      have hcond : 0 < (qSub b'.q a'.q).num ∧ 0 < (qSub a'.k b'.k).num :=
        ⟨(QRatExt.pos_iff _).mp hdqPos, (QRatExt.pos_iff _).mp hdkPos⟩
      have hGapEq : gapDelta a' b' =
          let twoDk := QRat.mul (QRat.ofInt 2) (qSub a'.k b'.k)
          QRat.mul (qSub b'.q a'.q) (qInv twoDk (by
            unfold twoDk QRat.mul QRat.ofInt; dsimp only; omega)) := by
        unfold gapDelta
        simp only [hcond, and_self, ↓reduceDIte]
      rw [hGapEq] at hδLe
      have hMul1 := QRatExt.mul_le_mul_of_nonneg_left (QRatExt.le_of_lt hdkPos) hδLe
      let dk := qSub a'.k b'.k
      let dq := qSub b'.q a'.q
      let twoDk := QRat.mul (QRat.ofInt 2) dk
      have hTwoDkNe : twoDk.num ≠ 0 := by
        change (2 * (qSub a'.k b'.k).num) ≠ 0
        have := hcond.2
        omega
      have hHalf : QRat.equiv (QRat.mul dk (QRat.mul dq (qInv twoDk hTwoDkNe)))
          (QRat.mul dq ⟨1, 2, by decide⟩) := by
        have hMul2 : QRat.equiv
            (QRat.mul (QRat.ofInt 2) (QRat.mul dk (QRat.mul dq (qInv twoDk hTwoDkNe)))) dq := by
          have e1 : QRat.equiv
              (QRat.mul (QRat.ofInt 2) (QRat.mul dk (QRat.mul dq (qInv twoDk hTwoDkNe))))
              (QRat.mul twoDk (QRat.mul dq (qInv twoDk hTwoDkNe))) :=
            (QRatExt.mul_assoc (QRat.ofInt 2) dk _).symm
          have e2 : QRat.equiv
              (QRat.mul twoDk (QRat.mul dq (qInv twoDk hTwoDkNe)))
              (QRat.mul dq (QRat.mul twoDk (qInv twoDk hTwoDkNe))) := by
            apply QRat.equiv_trans (QRatExt.mul_assoc twoDk dq _).symm
            apply QRat.equiv_trans (QRatExt.mul_equiv_congr (QRat.mul_comm twoDk dq) (QRat.equiv_refl _))
            exact QRatExt.mul_assoc dq twoDk _
          have e3 : QRat.equiv (QRat.mul dq (QRat.mul twoDk (qInv twoDk hTwoDkNe))) dq :=
            QRat.equiv_trans
              (QRatExt.mul_equiv_congr (QRat.equiv_refl dq) (mul_qInv_cancel twoDk hTwoDkNe))
              (QRatExt.mul_one dq)
          exact QRat.equiv_trans e1 (QRat.equiv_trans e2 e3)
        let half : QRat := ⟨1, 2, by decide⟩
        have hHalfTwo : QRat.equiv (QRat.mul half (QRat.ofInt 2)) QRatExt.one := by
          unfold half QRat.equiv QRat.mul QRat.ofInt QRatExt.one; decide
        have hScaled := QRatExt.mul_equiv_congr (QRat.equiv_refl half) hMul2
        have hL : QRat.equiv
            (QRat.mul half (QRat.mul (QRat.ofInt 2) (QRat.mul dk (QRat.mul dq (qInv twoDk hTwoDkNe)))))
            (QRat.mul dk (QRat.mul dq (qInv twoDk hTwoDkNe))) :=
          QRat.equiv_trans (QRatExt.mul_assoc half (QRat.ofInt 2) _).symm
            (QRat.equiv_trans
              (QRatExt.mul_equiv_congr hHalfTwo (QRat.equiv_refl _))
              (QRatExt.one_mul _))
        exact QRat.equiv_trans hL.symm (QRat.equiv_trans hScaled (QRat.mul_comm half dq))
      have hHalfLt : QRatExt.lt (QRat.mul dq ⟨1, 2, by decide⟩) dq := by
        unfold QRatExt.lt QRat.mul
        dsimp only
        have hdqN : 0 < dq.num := hcond.1
        have hdqD : (0 : Int) < (dq.den : Int) := by have := dq.denPos; omega
        have hpos : 0 < dq.num * (dq.den : Int) := Int.mul_pos hdqN hdqD
        simp only [Int.natCast_mul, Int.mul_one]
        have hEq : dq.num * ((dq.den : Int) * (2 : Nat)) = (dq.num * (dq.den : Int)) * 2 := by
          rw [← Int.mul_assoc]; rfl
        rw [hEq]
        omega
      have hDkDeltaLt : QRatExt.lt (QRat.mul dk δ) dq :=
        QRatExt.lt_of_le_of_lt hMul1 ((QRatExt.equiv_lt_iff hHalf (QRat.equiv_refl dq)).mpr hHalfLt)
      have hSubEq := qRat_mul_sub_right a'.k b'.k δ
      have hSubLt : QRatExt.lt (qSub (QRat.mul a'.k δ) (QRat.mul b'.k δ)) dq :=
        (QRatExt.equiv_lt_iff hSubEq (QRat.equiv_refl dq)).mp hDkDeltaLt
      exact qRat_lt_add_of_sub_gt hSubLt
  · have hMulLt : QRatExt.lt (QRat.mul a'.k δ) (QRat.mul b'.k δ) := by
      have h1 := QRatExt.mul_lt_mul_of_pos_left hδPos hkLt
      exact (QRatExt.equiv_lt_iff (QRat.mul_comm δ a'.k) (QRat.mul_comm δ b'.k)).mp h1
    exact QRatExt.add_lt_add_of_le_of_lt (QRatExt.le_of_equiv hqEq) hMulLt

theorem infEval_le_of_gap {a' b' : InfRat} {δ : QRat}
    (hδPos : QRatExt.lt QRatExt.zero δ)
    (hδLe : QRat.le δ (gapDelta a' b'))
    (hle : infLe a' b') :
    QRat.le (infEval δ a') (infEval δ b') := by
  rcases hle with hqLt | ⟨hqEq, hkLe⟩
  · exact QRatExt.le_of_lt (infEval_lt_of_gap hδPos hδLe (Or.inl hqLt))
  · have hMulLe : QRat.le (QRat.mul a'.k δ) (QRat.mul b'.k δ) := by
      have h1 := QRatExt.mul_le_mul_of_nonneg_left (QRatExt.le_of_lt hδPos) hkLe
      exact (QRatExt.equiv_le_iff (QRat.mul_comm δ a'.k) (QRat.mul_comm δ b'.k)).mp h1
    exact QRatExt.add_le_add (QRatExt.le_of_equiv hqEq) hMulLe

/-- Linear evaluation over infinitesimal coordinates `x : Nat → InfRat`. -/
def evalInfLin : List QRat → (Nat → InfRat) → Nat → InfRat
  | [], _, _ => infZero
  | c :: cs, x, idx => infAdd (infScale c (x idx)) (evalInfLin cs x (idx + 1))

theorem infEval_evalInfLin (cs : List QRat) (x : Nat → InfRat) (δ : QRat) (idx : Nat) :
    QRat.equiv (infEval δ (evalInfLin cs x idx))
      (evalRatLin cs (fun j => infEval δ (x j)) idx) := by
  induction cs generalizing idx with
  | nil =>
    simp only [evalInfLin, evalRatLin, infEval, infZero]
    exact QRat.equiv_trans
      (QRatExt.add_equiv_congr (QRat.equiv_refl _) (QRatExt.zero_mul δ))
      (QRat.add_zero _)
  | cons c rest ih =>
    simp only [evalInfLin, evalRatLin, infEval, infAdd, infScale]
    have hTail := ih (idx + 1)
    have h1 := QRatExt.add_mul (QRat.mul c (x idx).k) (evalInfLin rest x (idx + 1)).k δ
    have h2 := QRatExt.mul_assoc c (x idx).k δ
    have hL : QRat.equiv
        (QRat.add (QRat.add (QRat.mul c (x idx).q) (evalInfLin rest x (idx + 1)).q)
          (QRat.mul (QRat.add (QRat.mul c (x idx).k) (evalInfLin rest x (idx + 1)).k) δ))
        (QRat.add (QRat.add (QRat.mul c (x idx).q) (QRat.mul c (QRat.mul (x idx).k δ)))
          (QRat.add (evalInfLin rest x (idx + 1)).q
            (QRat.mul (evalInfLin rest x (idx + 1)).k δ))) := by
      have hStep := QRatExt.add_equiv_congr
        (QRat.equiv_refl (QRat.add (QRat.mul c (x idx).q) (evalInfLin rest x (idx + 1)).q))
        (QRat.equiv_trans h1 (QRatExt.add_equiv_congr h2 (QRat.equiv_refl _)))
      apply QRat.equiv_trans hStep
      apply QRat.equiv_trans (QRatExt.add_assoc _ _ _)
      apply QRat.equiv_trans ?_ (QRatExt.add_assoc _ _ _).symm
      apply QRatExt.add_equiv_congr (QRat.equiv_refl _)
      apply QRat.equiv_trans (QRatExt.add_assoc _ _ _).symm
      apply QRat.equiv_trans
        (QRatExt.add_equiv_congr (QRat.add_comm _ _) (QRat.equiv_refl _))
      exact QRatExt.add_assoc _ _ _
    have hDist := (QRatExt.mul_add c (x idx).q (QRat.mul (x idx).k δ)).symm
    exact QRat.equiv_trans hL (QRatExt.add_equiv_congr hDist hTail)

def SatInfIneq (x : Nat → InfRat) (q : RatLinIneq) : Prop :=
  if q.strict then infLe (evalInfLin q.coeffs x 0) (infStrictUpper q.rhs)
  else infLe (evalInfLin q.coeffs x 0) (infOfRat q.rhs)

def sysGapPairs (x : Nat → InfRat) (sys : List RatLinIneq) : List (InfRat × InfRat) :=
  sys.map (fun q =>
    (evalInfLin q.coeffs x 0, if q.strict then infStrictUpper q.rhs else infOfRat q.rhs))

/-- Constructive Dutertre–de Moura δ-Materialization Theorem:
    Any infinitesimal assignment `x` satisfying every strict (`≤ (b, -1)`) and non-strict
    (`≤ (b, 0)`) inequality in `sys` materializes at the explicit rational `δ₀ = chooseDelta ...`
    to a genuine exact-`QRat` satisfying assignment `SatRatSys`. -/
theorem infRat_sat_implies_real_sat (x : Nat → InfRat) (sys : List RatLinIneq)
    (hsat : ∀ q ∈ sys, SatInfIneq x q) :
    let δ₀ := chooseDelta (sysGapPairs x sys)
    SatRatSys (fun j => infEval δ₀ (x j)) sys := by
  intro δ₀ q hq
  have hδPos := chooseDelta_pos (sysGapPairs x sys)
  have hPairMem : (evalInfLin q.coeffs x 0,
      if q.strict then infStrictUpper q.rhs else infOfRat q.rhs) ∈ sysGapPairs x sys :=
    List.mem_map_of_mem hq
  have hδLe := chooseDelta_le_mem hPairMem
  have hqInf := hsat q hq
  have hEvalEq := infEval_evalInfLin q.coeffs x δ₀ 0
  unfold SatRatIneq
  unfold SatInfIneq at hqInf
  cases hs : q.strict with
  | false =>
    simp only [hs, Bool.false_eq_true, ↓reduceIte] at hqInf hδLe ⊢
    have hLe := infEval_le_of_gap hδPos hδLe hqInf
    have hRhs : QRat.equiv (infEval δ₀ (infOfRat q.rhs)) q.rhs := by
      unfold infEval infOfRat
      exact QRat.equiv_trans
        (QRatExt.add_equiv_congr (QRat.equiv_refl _) (QRatExt.zero_mul δ₀))
        (QRat.add_zero _)
    exact (QRatExt.equiv_le_iff hEvalEq hRhs).mp hLe
  | true =>
    simp only [hs, ↓reduceIte] at hqInf hδLe ⊢
    have hLe := infEval_le_of_gap hδPos hδLe hqInf
    have hRhsLt : QRatExt.lt (infEval δ₀ (infStrictUpper q.rhs)) q.rhs := by
      unfold infEval infStrictUpper
      have hNegPos : QRatExt.lt (QRat.mul (QRat.ofInt (-1)) δ₀) QRatExt.zero := by
        unfold QRatExt.lt QRat.mul QRatExt.zero QRat.ofInt
        dsimp only
        have hδn : 0 < δ₀.num := (QRatExt.pos_iff δ₀).mp hδPos
        omega
      have hSum := QRatExt.add_lt_add_of_le_of_lt (QRat.le_refl q.rhs) hNegPos
      exact (QRatExt.equiv_lt_iff (QRat.equiv_refl _) (QRat.add_zero q.rhs)).mp hSum
    have hLt := QRatExt.lt_of_le_of_lt hLe hRhsLt
    exact (QRatExt.equiv_lt_iff hEvalEq (QRat.equiv_refl q.rhs)).mp hLt

/-! ### Exact Rational Row Scaling, Gaussian Elimination & Dual Simplex Conflict Farkas Extraction -/

def rowElim (factor : QRat) (r1 r2 : List QRat) : List QRat :=
  rVecAdd r2 (rVecScale (QRat.neg factor) r1)

def rhsElim (factor b1 b2 : QRat) : QRat :=
  QRat.add b2 (QRat.mul (QRat.neg factor) b1)

/-- Scaling a real linear equation row by `1 / p` (for nonzero pivot `p`) is an exact equivalence. -/
theorem pivotScale_iff (p : QRat) (hp : p.num ≠ 0) (row : List QRat) (rhs : QRat)
    (x : Nat → QRat) :
    QRat.equiv (evalRatLin (rVecScale (qInv p hp) row) x 0) (QRat.mul (qInv p hp) rhs) ↔
    QRat.equiv (evalRatLin row x 0) rhs := by
  have hScale := evalRatLin_rVecScale (qInv p hp) row x 0
  constructor
  · intro h
    have h1 := QRat.equiv_trans hScale.symm h
    have h2 := QRatExt.mul_equiv_congr (QRat.equiv_refl p) h1
    have hL : QRat.equiv (QRat.mul p (QRat.mul (qInv p hp) (evalRatLin row x 0)))
        (evalRatLin row x 0) :=
      QRat.equiv_trans (QRatExt.mul_assoc p (qInv p hp) _).symm
        (QRat.equiv_trans
          (QRatExt.mul_equiv_congr (mul_qInv_cancel p hp) (QRat.equiv_refl _))
          (QRatExt.one_mul _))
    have hR : QRat.equiv (QRat.mul p (QRat.mul (qInv p hp) rhs)) rhs :=
      QRat.equiv_trans (QRatExt.mul_assoc p (qInv p hp) rhs).symm
        (QRat.equiv_trans
          (QRatExt.mul_equiv_congr (mul_qInv_cancel p hp) (QRat.equiv_refl rhs))
          (QRatExt.one_mul rhs))
    exact QRat.equiv_trans hL.symm (QRat.equiv_trans h2 hR)
  · intro h
    exact QRat.equiv_trans hScale (QRatExt.mul_equiv_congr (QRat.equiv_refl _) h)

/-- Elementary row elimination (`r2' = r2 - factor * r1`) preserves the exact real solution set
    whenever the pivot row `r1 · x = b1` holds. -/
theorem rowElim_iff (factor : QRat) (r1 r2 : List QRat) (b1 b2 : QRat) (x : Nat → QRat)
    (h1 : QRat.equiv (evalRatLin r1 x 0) b1) :
    QRat.equiv (evalRatLin (rowElim factor r1 r2) x 0) (rhsElim factor b1 b2) ↔
    QRat.equiv (evalRatLin r2 x 0) b2 := by
  have hAdd := evalRatLin_rVecAdd r2 (rVecScale (QRat.neg factor) r1) x 0
  have hSc := evalRatLin_rVecScale (QRat.neg factor) r1 x 0
  have hLhs := QRat.equiv_trans hAdd (QRatExt.add_equiv_congr (QRat.equiv_refl _) hSc)
  have hTerm := QRatExt.mul_equiv_congr (QRat.equiv_refl (QRat.neg factor)) h1
  constructor
  · intro h
    have hComb := QRat.equiv_trans
      (QRatExt.add_equiv_congr (QRat.equiv_refl _) hTerm.symm)
      (QRat.equiv_trans hLhs.symm h)
    have hCancel : QRat.equiv
        (QRat.add (QRat.mul (QRat.neg factor) b1) (QRat.mul factor b1)) QRatExt.zero := by
      have hNeg : QRat.equiv (QRat.mul (QRat.neg factor) b1) (QRat.neg (QRat.mul factor b1)) := by
        unfold QRat.equiv QRat.mul QRat.neg; dsimp only; rw [Int.neg_mul]
      exact QRat.equiv_trans
        (QRatExt.add_equiv_congr hNeg (QRat.equiv_refl _))
        (QRat.equiv_trans (QRat.add_comm _ _) (QRat.add_neg _))
    have hPlus := QRatExt.add_equiv_congr hComb (QRat.equiv_refl (QRat.mul factor b1))
    have eL : QRat.equiv
        (QRat.add (QRat.add (evalRatLin r2 x 0) (QRat.mul (QRat.neg factor) b1))
          (QRat.mul factor b1))
        (evalRatLin r2 x 0) :=
      QRat.equiv_trans (QRatExt.add_assoc _ _ _)
        (QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) hCancel) (QRat.add_zero _))
    have eR : QRat.equiv
        (QRat.add (QRat.add b2 (QRat.mul (QRat.neg factor) b1)) (QRat.mul factor b1)) b2 :=
      QRat.equiv_trans (QRatExt.add_assoc _ _ _)
        (QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) hCancel) (QRat.add_zero _))
    exact QRat.equiv_trans eL.symm (QRat.equiv_trans hPlus eR)
  · intro h2
    exact QRat.equiv_trans hLhs (QRatExt.add_equiv_congr h2 hTerm)

def getCoeff : List QRat → Nat → QRat
  | [], _ => QRatExt.zero
  | c :: _, 0 => c
  | _ :: cs, n + 1 => getCoeff cs n

theorem getCoeff_rVecAdd (a b : List QRat) (k : Nat) :
    QRat.equiv (getCoeff (rVecAdd a b) k) (QRat.add (getCoeff a k) (getCoeff b k)) := by
  induction a generalizing b k with
  | nil =>
    simp only [rVecAdd, getCoeff]
    exact (QRatExt.zero_add _).symm
  | cons x xs ih =>
    cases b with
    | nil =>
      simp only [rVecAdd, getCoeff]
      exact (QRat.add_zero _).symm
    | cons y ys =>
      cases k with
      | zero => exact QRat.equiv_refl _
      | succ n => exact ih ys n

theorem getCoeff_rVecScale (w : QRat) (a : List QRat) (k : Nat) :
    QRat.equiv (getCoeff (rVecScale w a) k) (QRat.mul w (getCoeff a k)) := by
  induction a generalizing k with
  | nil =>
    simp only [rVecScale, getCoeff]
    exact (QRatExt.mul_zero w).symm
  | cons x xs ih =>
    cases k with
    | zero => exact QRat.equiv_refl _
    | succ n => exact ih n

/-- Eliminating column `col` with `factor = r2[col] / r1[col]` zeroes entry `col` of `rowElim`. -/
theorem rowElim_zeroes_pivot (r1 r2 : List QRat) (col : Nat)
    (hp : (getCoeff r1 col).num ≠ 0) :
    let factor := QRat.mul (getCoeff r2 col) (qInv (getCoeff r1 col) hp)
    QRat.equiv (getCoeff (rowElim factor r1 r2) col) QRatExt.zero := by
  intro factor
  unfold rowElim
  have h1 := getCoeff_rVecAdd r2 (rVecScale (QRat.neg factor) r1) col
  have h2 := getCoeff_rVecScale (QRat.neg factor) r1 col
  have hStep := QRat.equiv_trans h1 (QRatExt.add_equiv_congr (QRat.equiv_refl _) h2)
  have hProd : QRat.equiv (QRat.mul factor (getCoeff r1 col)) (getCoeff r2 col) := by
    unfold factor
    apply QRat.equiv_trans (QRatExt.mul_assoc _ _ _)
    exact QRat.equiv_trans
      (QRatExt.mul_equiv_congr (QRat.equiv_refl _) (qInv_mul_cancel (getCoeff r1 col) hp))
      (QRatExt.mul_one _)
  have hNeg : QRat.equiv (QRat.mul (QRat.neg factor) (getCoeff r1 col))
      (QRat.neg (getCoeff r2 col)) := by
    have hn : QRat.equiv (QRat.mul (QRat.neg factor) (getCoeff r1 col))
        (QRat.neg (QRat.mul factor (getCoeff r1 col))) := by
      unfold QRat.equiv QRat.mul QRat.neg; dsimp only; rw [Int.neg_mul]
    exact QRat.equiv_trans hn (neg_equiv_congr hProd)
  exact QRat.equiv_trans hStep
    (QRat.equiv_trans (QRatExt.add_equiv_congr (QRat.equiv_refl _) hNeg) (QRat.add_neg _))

/-- Dual Simplex Conflict-Row Sign-Aligned Farkas Extraction:
    In Dual Simplex over slacks `s_i = a_i · x ≤ b_i`, a conflicted tableau row yields a
    signed combination `row : List QRat` of slacks whose variable coefficients cancel
    (`∑ row_i · a_i = 0`) and whose coefficients are uniformly non-negative (`flip = false`,
    upper-bound conflict) or uniformly non-positive (`flip = true`, lower-bound conflict).
    `extractFarkasWeights` flips the row sign when `flip = true` to produce non-negative
    Farkas weights. -/
def allNonposRat : List QRat → Bool
  | [] => true
  | w :: ws => QRat.leB w QRatExt.zero && allNonposRat ws

def extractFarkasWeights (flip : Bool) (row : List QRat) : List QRat :=
  if flip then row.map QRat.neg else row

theorem allNonneg_extractFarkasWeights (flip : Bool) (row : List QRat)
    (hSign : (if flip then allNonposRat row else allNonnegRat row) = true) :
    allNonnegRat (extractFarkasWeights flip row) = true := by
  cases flip with
  | false => exact hSign
  | true =>
    simp only [↓reduceIte] at hSign
    unfold extractFarkasWeights
    simp only [↓reduceIte]
    induction row with
    | nil => rfl
    | cons w ws ih =>
      simp only [allNonposRat, Bool.and_eq_true, QRat.leB_iff] at hSign
      simp only [List.map_cons, allNonnegRat, Bool.and_eq_true, QRat.leB_iff]
      refine ⟨?_, ih hSign.2⟩
      unfold QRat.le QRatExt.zero QRat.ofInt at hSign ⊢
      unfold QRat.neg
      dsimp only at hSign ⊢
      have h1 := hSign.1
      omega

private theorem allZero_iff_getCoeff : ∀ (cs : List QRat),
    allZeroRatVec cs = true ↔ ∀ k, QRat.equiv (getCoeff cs k) QRatExt.zero
  | [] => by
    constructor
    · intro _ k; exact QRat.equiv_refl _
    · intro _; rfl
  | c :: cs => by
    simp only [allZeroRatVec, Bool.and_eq_true, QRat.eqB_iff]
    constructor
    · intro ⟨hc, hcs⟩ k
      cases k with
      | zero => exact hc
      | succ n => exact (allZero_iff_getCoeff cs).mp hcs n
    · intro hall
      exact ⟨hall 0, (allZero_iff_getCoeff cs).mpr (fun n => hall (n + 1))⟩

private theorem combineRatLin_neg_coeffs : ∀ (row : List QRat) (sys : List RatLinIneq) (k : Nat),
    QRat.equiv (getCoeff (combineRatLin (row.map QRat.neg) sys).1 k)
      (QRat.neg (getCoeff (combineRatLin row sys).1 k))
  | [], _, _ => by
    simp only [List.map_nil, combineRatLin, getCoeff]
    unfold QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; decide
  | _ :: _, [], _ => by
    simp only [List.map_cons, combineRatLin, getCoeff]
    unfold QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; decide
  | w :: ws, q :: qs, k => by
    simp only [List.map_cons, combineRatLin]
    have hAdd1 := getCoeff_rVecAdd (rVecScale (QRat.neg w) q.coeffs)
      (combineRatLin (ws.map QRat.neg) qs).1 k
    have hSc1 := getCoeff_rVecScale (QRat.neg w) q.coeffs k
    have hTail := combineRatLin_neg_coeffs ws qs k
    have hNegSc : QRat.equiv (QRat.mul (QRat.neg w) (getCoeff q.coeffs k))
        (QRat.neg (QRat.mul w (getCoeff q.coeffs k))) := by
      unfold QRat.equiv QRat.mul QRat.neg; dsimp only; rw [Int.neg_mul]
    have hL := QRat.equiv_trans hAdd1
      (QRatExt.add_equiv_congr (QRat.equiv_trans hSc1 hNegSc) hTail)
    have hAdd2 := getCoeff_rVecAdd (rVecScale w q.coeffs) (combineRatLin ws qs).1 k
    have hSc2 := getCoeff_rVecScale w q.coeffs k
    have hR0 := neg_equiv_congr
      (QRat.equiv_trans hAdd2 (QRatExt.add_equiv_congr hSc2 (QRat.equiv_refl _)))
    have hDistNeg : QRat.equiv
        (QRat.add (QRat.neg (QRat.mul w (getCoeff q.coeffs k)))
          (QRat.neg (getCoeff (combineRatLin ws qs).1 k)))
        (QRat.neg (QRat.add (QRat.mul w (getCoeff q.coeffs k))
          (getCoeff (combineRatLin ws qs).1 k))) := by
      unfold QRat.equiv QRat.add QRat.neg; dsimp only; simp only [Int.neg_mul, Int.neg_add]
    exact QRat.equiv_trans hL (QRat.equiv_trans hDistNeg hR0.symm)

private theorem combineRatLin_neg_rhs : ∀ (row : List QRat) (sys : List RatLinIneq),
    QRat.equiv (combineRatLin (row.map QRat.neg) sys).2.1
      (QRat.neg (combineRatLin row sys).2.1)
  | [], _ => by
    simp only [List.map_nil, combineRatLin]
    unfold QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; decide
  | _ :: _, [] => by
    simp only [List.map_cons, combineRatLin]
    unfold QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; decide
  | w :: ws, q :: qs => by
    simp only [List.map_cons, combineRatLin]
    have hTail := combineRatLin_neg_rhs ws qs
    have hNegMul : QRat.equiv (QRat.mul (QRat.neg w) q.rhs) (QRat.neg (QRat.mul w q.rhs)) := by
      unfold QRat.equiv QRat.mul QRat.neg; dsimp only; rw [Int.neg_mul]
    have hDist : QRat.equiv
        (QRat.add (QRat.neg (QRat.mul w q.rhs)) (QRat.neg (combineRatLin ws qs).2.1))
        (QRat.neg (QRat.add (QRat.mul w q.rhs) (combineRatLin ws qs).2.1)) := by
      unfold QRat.equiv QRat.add QRat.neg; dsimp only; simp only [Int.neg_mul, Int.neg_add]
    exact QRat.equiv_trans (QRatExt.add_equiv_congr hNegMul hTail) hDist

private theorem combineRatLin_neg_strict : ∀ (row : List QRat) (sys : List RatLinIneq),
    (combineRatLin (row.map QRat.neg) sys).2.2 = (combineRatLin row sys).2.2
  | [], _ => rfl
  | _ :: _, [] => rfl
  | w :: ws, q :: qs => by
    simp only [List.map_cons, combineRatLin]
    have hEqZero : QRat.eqB (QRat.neg w) QRatExt.zero = QRat.eqB w QRatExt.zero := by
      unfold QRat.eqB QRat.neg QRatExt.zero QRat.ofInt
      dsimp only
      cases h0 : decide (w.num = 0) with
      | true =>
        have hw : w.num = 0 := of_decide_eq_true h0
        simp [hw]
      | false =>
        have hw : w.num ≠ 0 := of_decide_eq_false h0
        have h1 : decide (-w.num * (1 : Nat) = 0 * (w.den : Int)) = false :=
          decide_eq_false (by omega)
        have h2 : decide (w.num * (1 : Nat) = 0 * (w.den : Int)) = false :=
          decide_eq_false (by omega)
        rw [h1, h2]
    rw [hEqZero, combineRatLin_neg_strict ws qs]

/-- Dual Simplex Conflict-Row Extraction Soundness:
    Given a non-empty tableau row `row` of length `sys.length` whose combined variable
    coefficients cancel (`allZeroRatVec (combineRatLin row sys).1 = true`), whose entries are
    uniformly signed (`flip = false` -> all `≥ 0` with combined bound `< 0` or strict `≤ 0`;
    `flip = true` -> all `≤ 0` with combined bound `> 0` or strict `≥ 0`),
    `extractFarkasWeights flip row` passes `checkFarkasRat sys`, certifying unsatisfiability
    over BOTH real assignments (`SatRatSys`) AND infinitesimal assignments (`SatInfIneq`). -/
theorem dualSimplex_conflict_extract_sound (sys : List RatLinIneq) (flip : Bool) (row : List QRat)
    (hNonEmpty : row.isEmpty = false)
    (hLen : row.length = sys.length)
    (hSign : (if flip then allNonposRat row else allNonnegRat row) = true)
    (hCancel : allZeroRatVec (combineRatLin row sys).1 = true)
    (hContra :
      let comb := combineRatLin row sys
      if flip then
        QRatExt.lt QRatExt.zero comb.2.1 ∨ (comb.2.2 = true ∧ QRat.le QRatExt.zero comb.2.1)
      else
        QRatExt.lt comb.2.1 QRatExt.zero ∨ (comb.2.2 = true ∧ QRat.le comb.2.1 QRatExt.zero)) :
    let ws := extractFarkasWeights flip row
    checkFarkasRat sys ws = true ∧
    (∀ x : Nat → QRat, ¬ SatRatSys x sys) ∧
    (∀ x : Nat → InfRat, ¬ (∀ q ∈ sys, SatInfIneq x q)) := by
  intro ws
  have hCheck : checkFarkasRat sys ws = true := by
    unfold checkFarkasRat
    have hWsNe : ws.isEmpty = false := by
      unfold ws extractFarkasWeights
      cases flip <;> cases row <;> simp at hNonEmpty ⊢
    have hWsLen : ws.length = sys.length := by
      unfold ws extractFarkasWeights
      cases flip <;> simp [hLen]
    have hWsPos := allNonneg_extractFarkasWeights flip row hSign
    have hWsZero : allZeroRatVec (combineRatLin ws sys).1 = true := by
      unfold ws extractFarkasWeights
      cases flip with
      | false => exact hCancel
      | true =>
        simp only [↓reduceIte]
        apply (allZero_iff_getCoeff _).mpr
        intro k
        have h0 := (allZero_iff_getCoeff _).mp hCancel k
        have hNeg0 : QRat.equiv (QRat.neg (getCoeff (combineRatLin row sys).1 k)) QRatExt.zero := by
          have h1 := neg_equiv_congr h0
          have hNegZero : QRat.equiv (QRat.neg QRatExt.zero) QRatExt.zero := by
            unfold QRat.equiv QRat.neg QRatExt.zero QRat.ofInt; decide
          exact QRat.equiv_trans h1 hNegZero
        exact QRat.equiv_trans (combineRatLin_neg_coeffs row sys k) hNeg0
    have hWsContra :
        (QRatExt.ltB (combineRatLin ws sys).2.1 QRatExt.zero ||
          ((combineRatLin ws sys).2.2 && QRat.leB (combineRatLin ws sys).2.1 QRatExt.zero)) = true := by
      simp only [Bool.or_eq_true, Bool.and_eq_true, QRatExt.ltB_iff, QRat.leB_iff]
      unfold ws extractFarkasWeights
      cases flip with
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte] at hContra ⊢
        exact hContra
      | true =>
        simp only [↓reduceIte] at hContra ⊢
        have hRhsEq := combineRatLin_neg_rhs row sys
        have hStrEq := combineRatLin_neg_strict row sys
        rw [hStrEq]
        rcases hContra with hGt0 | ⟨hStr, hGe0⟩
        · left
          have hNegLt : QRatExt.lt (QRat.neg (combineRatLin row sys).2.1) QRatExt.zero := by
            unfold QRatExt.lt QRatExt.zero QRat.ofInt at hGt0 ⊢
            unfold QRat.neg
            dsimp only at hGt0 ⊢
            simp only [Int.zero_mul, Int.natCast_one, Int.mul_one] at hGt0 ⊢
            have h := Int.neg_lt_neg hGt0
            simpa using h
          exact (QRatExt.equiv_lt_iff hRhsEq (QRat.equiv_refl _)).mpr hNegLt
        · right
          refine ⟨hStr, ?_⟩
          have hNegLe : QRat.le (QRat.neg (combineRatLin row sys).2.1) QRatExt.zero := by
            unfold QRat.le QRatExt.zero QRat.ofInt at hGe0 ⊢
            unfold QRat.neg
            dsimp only at hGe0 ⊢
            simp only [Int.zero_mul, Int.natCast_one, Int.mul_one] at hGe0 ⊢
            exact Int.neg_nonpos_of_nonneg hGe0
          exact (QRatExt.equiv_le_iff hRhsEq (QRat.equiv_refl _)).mpr hNegLe
    have hWsPos' : allNonnegRat ws = true := hWsPos
    have hWsLenB : (ws.length == sys.length) = true := beq_iff_eq.mpr hWsLen
    dsimp only
    rw [hWsNe, hWsLenB, hWsPos', hWsZero, hWsContra]
    rfl
  have hRealUnsat : ∀ x : Nat → QRat, ¬ SatRatSys x sys := checkFarkasRat_sound sys ws hCheck
  refine ⟨hCheck, hRealUnsat, ?_⟩
  intro x hInfSat
  exact hRealUnsat (fun j => infEval (chooseDelta (sysGapPairs x sys)) (x j))
    (infRat_sat_implies_real_sat x sys hInfSat)


/-! ## 2. CDCL 2-Watched Literals Semantic Invariant, Binary Resolution & RUP Chain Soundness -/

def litFalse (A : List Lit) (l : Lit) : Bool := litIn (negLit l) A

def AssignExtends (σ : Nat → Bool) (A : List Lit) : Prop :=
  ∀ l, l ∈ A → evalLit σ l = true

def ConsistentAssign (A : List Lit) : Prop :=
  ∀ l, l ∈ A → negLit l ∉ A

theorem litFalse_sound {σ : Nat → Bool} {A : List Lit} {l : Lit}
    (hExt : AssignExtends σ A) (hF : litFalse A l = true) :
    evalLit σ l = false := by
  have hNeg := hExt (negLit l) (litIn_mem hF)
  rw [evalLit_neg] at hNeg
  cases hv : evalLit σ l <;> simp [hv] at hNeg ⊢

theorem litIn_of_mem {l : Lit} {ls : List Lit} (h : l ∈ ls) : litIn l ls = true := by
  unfold litIn
  exact List.any_eq_true.mpr ⟨l, h, beq_iff_eq.mpr rfl⟩

/-- Explicit total Boolean assignment extending a consistent partial assignment `A`,
    setting an optional list of fallback literals `extra` when unassigned in `A`. -/
def completeAssign (A extra : List Lit) (v : Nat) : Bool :=
  if litIn (v, true) A then true
  else if litIn (v, false) A then false
  else if litIn (v, true) extra then true
  else false

private theorem completeAssign_extends (A extra : List Lit) (hCons : ConsistentAssign A) :
    AssignExtends (completeAssign A extra) A := by
  intro l hl
  rcases l with ⟨v, b⟩
  unfold evalLit completeAssign
  cases b with
  | true =>
    have hIn : litIn (v, true) A = true := litIn_of_mem hl
    simp [hIn]
  | false =>
    have hNotTrue : litIn (v, true) A = false := by
      cases ht : litIn (v, true) A with
      | false => rfl
      | true =>
        exfalso
        have hMemT : (v, true) ∈ A := litIn_mem ht
        exact hCons (v, false) hl hMemT
    have hInF : litIn (v, false) A = true := litIn_of_mem hl
    simp [hNotTrue, hInF]

private theorem completeAssign_eval_extra_false (A : List Lit) (u : Lit)
    (hU : u ∉ A) (hNegU : negLit u ∉ A) :
    evalLit (completeAssign A [negLit u]) u = false := by
  rcases u with ⟨v, b⟩
  have hNoT : litIn (v, true) A = false := by
    cases ht : litIn (v, true) A with
    | false => rfl
    | true =>
      exfalso
      cases b with
      | true => exact hU (litIn_mem ht)
      | false => exact hNegU (litIn_mem ht)
  have hNoF : litIn (v, false) A = false := by
    cases hf : litIn (v, false) A with
    | false => rfl
    | true =>
      exfalso
      cases b with
      | true => exact hNegU (litIn_mem hf)
      | false => exact hU (litIn_mem hf)
  unfold evalLit completeAssign negLit
  rw [hNoT, hNoF]
  cases b with
  | true =>
    have hEx : litIn (v, true) [(v, false)] = false := by
      unfold litIn
      simp only [List.any_cons, List.any_nil, Bool.or_false]
      cases he : ((v, false) == (v, true)) with
      | false => rfl
      | true => exact False.elim (Bool.false_ne_true (congrArg Prod.snd (beq_iff_eq.mp he)))
    simp only [Bool.not_true]
    rw [hEx]; rfl
  | false =>
    have hEx : litIn (v, true) [(v, true)] = true := litIn_of_mem (.head _)
    simp only [Bool.not_false]
    rw [hEx]; rfl

private theorem completeAssign_eval_lit_true_avoiding (A : List Lit) (w u : Lit)
    (hCons : ConsistentAssign A)
    (hwNotFalse : litFalse A w = false)
    (hU : u ∉ A) (hNegU : negLit u ∉ A) (hne : w ≠ u) :
    let extra := if w == negLit u then [negLit u] else [negLit u, w]
    AssignExtends (completeAssign A extra) A ∧
    evalLit (completeAssign A extra) w = true ∧
    evalLit (completeAssign A extra) u = false := by
  intro extra
  refine ⟨completeAssign_extends A extra hCons, ?_, ?_⟩
  · -- Prove `evalLit (completeAssign A extra) w = true`.
    rcases w with ⟨vw, bw⟩
    rcases u with ⟨vu, bu⟩
    have hNoNegW : litIn (vw, !bw) A = false := hwNotFalse
    cases hSameVar : (vw == vu) with
    | true =>
      have hEqV : vw = vu := beq_iff_eq.mp hSameVar
      subst hEqV
      have hDiffPol : bw ≠ bu := fun hp => hne (by subst hp; rfl)
      have hWIsNegU : ((vw, bw) == negLit (vw, bu)) = true := by
        cases bw <;> cases bu
        · exact False.elim (hDiffPol rfl)
        · exact beq_iff_eq.mpr rfl
        · exact beq_iff_eq.mpr rfl
        · exact False.elim (hDiffPol rfl)
      have hExtraEq : extra = [negLit (vw, bu)] := by
        unfold extra; rw [hWIsNegU]; rfl
      rw [hExtraEq]
      have hEvalU := completeAssign_eval_extra_false A (vw, bu) hU hNegU
      have hNegEq : (vw, bw) = negLit (vw, bu) := beq_iff_eq.mp hWIsNegU
      rw [hNegEq, evalLit_neg, hEvalU]; rfl
    | false =>
      have hNeV : vw ≠ vu := fun h => by
        have : (vw == vu) = true := beq_iff_eq.mpr h
        rw [this] at hSameVar; cases hSameVar
      have hWNotNegU : ((vw, bw) == negLit (vu, bu)) = false := by
        cases hEq : ((vw, bw) == negLit (vu, bu)) with
        | false => rfl
        | true =>
          exfalso
          have := beq_iff_eq.mp hEq
          unfold negLit at this
          exact hNeV (congrArg Prod.fst this)
      have hExtraEq : extra = [negLit (vu, bu), (vw, bw)] := by
        unfold extra; rw [hWNotNegU]; rfl
      rw [hExtraEq]
      unfold evalLit completeAssign
      cases bw with
      | true =>
        simp only [Bool.not_true] at hNoNegW
        cases hInT : litIn (vw, true) A with
        | true => rfl
        | false =>
          have hInEx : litIn (vw, true) [negLit (vu, bu), (vw, true)] = true :=
            litIn_of_mem (.tail _ (.head _))
          rw [hNoNegW, hInEx]; rfl
      | false =>
        simp only [Bool.not_false] at hNoNegW
        cases hInF : litIn (vw, false) A with
        | true => rw [hNoNegW]; rfl
        | false =>
          have hNotEx : litIn (vw, true) [negLit (vu, bu), (vw, false)] = false := by
            unfold litIn negLit
            simp only [List.any_cons, List.any_nil, Bool.or_false]
            cases h1 : ((vu, !bu) == (vw, true)) with
            | true =>
              exfalso
              exact hNeV (congrArg Prod.fst (beq_iff_eq.mp h1)).symm
            | false =>
              have h2 : ((vw, false) == (vw, true)) = false := by
                cases he : ((vw, false) == (vw, true)) with
                | false => rfl
                | true => exact False.elim (Bool.false_ne_true (congrArg Prod.snd (beq_iff_eq.mp he)))
              rw [h2]; rfl
          rw [hNoNegW, hNotEx]; rfl
  · -- Prove `evalLit (completeAssign A extra) u = false`.
    rcases w with ⟨vw, bw⟩
    rcases u with ⟨vu, bu⟩
    have hNoUT : litIn (vu, true) A = false := by
      cases ht : litIn (vu, true) A with
      | false => rfl
      | true =>
        exfalso
        cases bu with
        | true => exact hU (litIn_mem ht)
        | false => exact hNegU (litIn_mem ht)
    have hNoUF : litIn (vu, false) A = false := by
      cases hf : litIn (vu, false) A with
      | false => rfl
      | true =>
        exfalso
        cases bu with
        | true => exact hNegU (litIn_mem hf)
        | false => exact hU (litIn_mem hf)
    cases hSameVar : (vw == vu) with
    | true =>
      have hEqV : vw = vu := beq_iff_eq.mp hSameVar
      subst hEqV
      have hDiffPol : bw ≠ bu := fun hp => hne (by subst hp; rfl)
      have hWIsNegU : ((vw, bw) == negLit (vw, bu)) = true := by
        cases bw <;> cases bu
        · exact False.elim (hDiffPol rfl)
        · exact beq_iff_eq.mpr rfl
        · exact beq_iff_eq.mpr rfl
        · exact False.elim (hDiffPol rfl)
      have hExtraEq : extra = [negLit (vw, bu)] := by
        unfold extra; rw [hWIsNegU]; rfl
      rw [hExtraEq]
      exact completeAssign_eval_extra_false A (vw, bu) hU hNegU
    | false =>
      have hNeV : vw ≠ vu := fun h => by
        have : (vw == vu) = true := beq_iff_eq.mpr h
        rw [this] at hSameVar; cases hSameVar
      have hWNotNegU : ((vw, bw) == negLit (vu, bu)) = false := by
        cases hEq : ((vw, bw) == negLit (vu, bu)) with
        | false => rfl
        | true =>
          exfalso
          have := beq_iff_eq.mp hEq
          unfold negLit at this
          exact hNeV (congrArg Prod.fst this)
      have hExtraEq : extra = [negLit (vu, bu), (vw, bw)] := by
        unfold extra; rw [hWNotNegU]; rfl
      rw [hExtraEq]
      unfold evalLit completeAssign
      have hWNotUT : ((vw, bw) == (vu, true)) = false := by
        cases hEq : ((vw, bw) == (vu, true)) with
        | false => rfl
        | true => exact False.elim (hNeV (congrArg Prod.fst (beq_iff_eq.mp hEq)))
      cases bu with
      | true =>
        have hNotEx : litIn (vu, true) [negLit (vu, true), (vw, bw)] = false := by
          unfold litIn negLit
          simp only [List.any_cons, List.any_nil, Bool.or_false, Bool.not_true]
          have h1 : ((vu, false) == (vu, true)) = false := by
            cases he : ((vu, false) == (vu, true)) with
            | false => rfl
            | true => exact False.elim (Bool.false_ne_true (congrArg Prod.snd (beq_iff_eq.mp he)))
          rw [h1, hWNotUT]; rfl
        rw [hNoUT, hNoUF, hNotEx]; rfl
      | false =>
        have hInEx : litIn (vu, true) [negLit (vu, false), (vw, bw)] = true := by
          unfold litIn negLit
          simp only [List.any_cons, Bool.not_false]
          have h1 : ((vu, true) == (vu, true)) = true := beq_iff_eq.mpr rfl
          rw [h1]; rfl
        rw [hNoUT, hNoUF, hInEx]; rfl

/-- 2-Watched Literals Semantic Non-Conflict Invariant:
    If at least one watched literal `cl[w0]` is non-false under consistent `A`, then `cl` is
    semantically satisfiable under an extension of `A` (cannot be conflicting!). -/
theorem twoWatched_not_conflicting (A : List Lit) (hCons : ConsistentAssign A)
    (cl : Clause) {w0 : Nat} (hw0 : w0 < cl.length)
    (h0 : litFalse A cl[w0] = false) :
    ∃ σ : Nat → Bool, AssignExtends σ A ∧ evalClause σ cl = true := by
  refine ⟨completeAssign A [cl[w0]], completeAssign_extends A [cl[w0]] hCons, ?_⟩
  unfold evalClause
  apply List.any_eq_true.mpr
  refine ⟨cl[w0], List.getElem_mem hw0, ?_⟩
  cases hw : cl[w0] with
  | mk vw bw =>
    have hNoNeg : litIn (vw, !bw) A = false := by rw [hw] at h0; exact h0
    unfold evalLit completeAssign
    cases bw with
    | true =>
      simp only [Bool.not_true] at hNoNeg
      cases hInT : litIn (vw, true) A with
      | true => simp
      | false =>
        have hEx : litIn (vw, true) [(vw, true)] = true := litIn_of_mem (.head _)
        simp [hNoNeg, hEx]
    | false =>
      simp only [Bool.not_false] at hNoNeg
      cases hInF : litIn (vw, false) A with
      | true => simp [hNoNeg]
      | false =>
        have hNoEx : litIn (vw, true) [(vw, false)] = false := by simp [litIn]
        simp [hNoNeg, hNoEx]

/-- 2-Watched Literals Semantic Non-Unit Skip Invariant:
    When two watched positions `w0, w1` hold DISTINCT non-false literals (`cl[w0] ≠ cl[w1]`)
    under a consistent partial assignment `A`, `cl` CANNOT semantically force ANY unassigned
    literal `u`: for every unassigned `u`, there exists an explicit total extension `σ` of `A`
    that satisfies `cl` while setting `u` to `false`. -/
theorem twoWatched_skip_semantic_sound (A : List Lit) (hCons : ConsistentAssign A)
    (cl : Clause) {w0 w1 : Nat} (hw0 : w0 < cl.length) (hw1 : w1 < cl.length)
    (hLitNe : cl[w0] ≠ cl[w1])
    (h0 : litFalse A cl[w0] = false) (h1 : litFalse A cl[w1] = false) :
    ∀ u : Lit, u ∉ A → negLit u ∉ A →
      ∃ σ : Nat → Bool, AssignExtends σ A ∧ evalClause σ cl = true ∧ evalLit σ u = false := by
  intro u hU hNegU
  cases hEq0 : (cl[w0] == u) with
  | true =>
    have hEq0' : cl[w0] = u := beq_iff_eq.mp hEq0
    have hNe1 : cl[w1] ≠ u := fun h => hLitNe (hEq0'.trans h.symm)
    rcases completeAssign_eval_lit_true_avoiding A cl[w1] u hCons h1 hU hNegU hNe1 with
      ⟨hExt, hSatW, hFalseU⟩
    exact ⟨_, hExt, List.any_eq_true.mpr ⟨cl[w1], List.getElem_mem hw1, hSatW⟩, hFalseU⟩
  | false =>
    have hNe0 : cl[w0] ≠ u := fun h => by
      have : (cl[w0] == u) = true := beq_iff_eq.mpr h
      rw [this] at hEq0; cases hEq0
    rcases completeAssign_eval_lit_true_avoiding A cl[w0] u hCons h0 hU hNegU hNe0 with
      ⟨hExt, hSatW, hFalseU⟩
    exact ⟨_, hExt, List.any_eq_true.mpr ⟨cl[w0], List.getElem_mem hw0, hSatW⟩, hFalseU⟩

/-- 2-Watched Literals Backtrack / Restart Monotonicity:
    Shrinking the partial assignment (`A' ⊆ A`, e.g., on non-chronological backjump or restart)
    never falsifies a previously non-false watched literal, so NO unwatch work is needed! -/
theorem twoWatched_backtrack_monotone (A A' : List Lit)
    (hSub : ∀ l, l ∈ A' → l ∈ A) (l : Lit) (hNotFalse : litFalse A l = false) :
    litFalse A' l = false := by
  cases h : litFalse A' l with
  | false => rfl
  | true =>
    exfalso
    have hMemA : negLit l ∈ A := hSub (negLit l) (litIn_mem h)
    have hTrueA : litFalse A l = true := litIn_of_mem hMemA
    rw [hTrueA] at hNotFalse
    cases hNotFalse

private theorem mem_implies_getElem {α : Type} :
    ∀ (xs : List α) {x : α}, x ∈ xs → ∃ (k : Nat) (hk : k < xs.length), xs[k]'hk = x
  | [], _, h => by cases h
  | a :: rest, x, h => by
    cases h with
    | head => exact ⟨0, Nat.zero_lt_succ _, rfl⟩
    | tail _ htl =>
      rcases mem_implies_getElem rest htl with ⟨k, hk, heq⟩
      exact ⟨k + 1, Nat.succ_lt_succ hk, heq⟩

/-- 2-Watched Literals Conflict Detection:
    When `w0` and `w1` are both falsified and no replacement non-false literal exists in `cl`,
    every total assignment `σ` extending `A` falsifies `cl`. -/
theorem twoWatched_conflict_sound (A : List Lit) (cl : Clause) {w0 w1 : Nat}
    (hw0 : w0 < cl.length) (hw1 : w1 < cl.length)
    (h0 : litFalse A cl[w0] = true) (h1 : litFalse A cl[w1] = true)
    (hNoRep : ∀ (k : Nat) (hk : k < cl.length), k ≠ w0 → k ≠ w1 → litFalse A cl[k] = true)
    (σ : Nat → Bool) (hExt : AssignExtends σ A) :
    evalClause σ cl = false := by
  unfold evalClause
  cases hAny : cl.any (evalLit σ) with
  | false => rfl
  | true =>
    exfalso
    rcases List.any_eq_true.mp hAny with ⟨l, hmem, hlTrue⟩
    rcases mem_implies_getElem cl hmem with ⟨k, hk, rfl⟩
    have hF : litFalse A cl[k] = true := by
      by_cases hk0 : k = w0
      · subst hk0; exact h0
      · by_cases hk1 : k = w1
        · subst hk1; exact h1
        · exact hNoRep k hk hk0 hk1
    have hlFalse := litFalse_sound hExt hF
    rw [hlFalse] at hlTrue
    cases hlTrue

/-- 2-Watched Literals Unit Propagation Detection:
    When `w0` is falsified and no replacement non-false literal exists outside `{w0, w1}`,
    any total assignment `σ` extending `A` and satisfying `cl` MUST satisfy `cl[w1]`. -/
theorem twoWatched_unit_sound (A : List Lit) (cl : Clause) {w0 w1 : Nat}
    (hw0 : w0 < cl.length) (hw1 : w1 < cl.length)
    (h0 : litFalse A cl[w0] = true)
    (hNoRep : ∀ (k : Nat) (hk : k < cl.length), k ≠ w0 → k ≠ w1 → litFalse A cl[k] = true)
    (σ : Nat → Bool) (hExt : AssignExtends σ A) (hcl : evalClause σ cl = true) :
    evalLit σ cl[w1] = true := by
  unfold evalClause at hcl
  rcases List.any_eq_true.mp hcl with ⟨l, hmem, hlTrue⟩
  rcases mem_implies_getElem cl hmem with ⟨k, hk, rfl⟩
  by_cases hk1 : k = w1
  · subst hk1; exact hlTrue
  · exfalso
    have hF : litFalse A cl[k] = true := by
      by_cases hk0 : k = w0
      · subst hk0; exact h0
      · exact hNoRep k hk hk0 hk1
    have hlFalse := litFalse_sound hExt hF
    rw [hlFalse] at hlTrue
    cases hlTrue

/-- Single-step binary resolution eliminating pivot literal `p` from `c1` and `negLit p` from `c2`. -/
def resolveClause (c1 c2 : Clause) (p : Lit) : Clause :=
  c1.filter (fun l => l != p) ++ c2.filter (fun l => l != negLit p)

theorem resolution_sound (σ : Nat → Bool) (c1 c2 : Clause) (p : Lit)
    (h1 : evalClause σ c1 = true) (h2 : evalClause σ c2 = true) :
    evalClause σ (resolveClause c1 c2 p) = true := by
  unfold evalClause resolveClause at *
  cases hp : evalLit σ p with
  | false =>
    rcases List.any_eq_true.mp h1 with ⟨l, hlMem, hlTrue⟩
    have hne : l ≠ p := by intro heq; subst heq; rw [hp] at hlTrue; cases hlTrue
    have hIn : l ∈ c1.filter (fun x => x != p) ++ c2.filter (fun x => x != negLit p) :=
      List.mem_append_left _ (List.mem_filter.mpr ⟨hlMem, bne_iff_ne.mpr hne⟩)
    exact List.any_eq_true.mpr ⟨l, hIn, hlTrue⟩
  | true =>
    rcases List.any_eq_true.mp h2 with ⟨l, hlMem, hlTrue⟩
    have hNegF : evalLit σ (negLit p) = false := by rw [evalLit_neg, hp]; rfl
    have hne : l ≠ negLit p := by intro heq; subst heq; rw [hNegF] at hlTrue; cases hlTrue
    have hIn : l ∈ c1.filter (fun x => x != p) ++ c2.filter (fun x => x != negLit p) :=
      List.mem_append_right _ (List.mem_filter.mpr ⟨hlMem, bne_iff_ne.mpr hne⟩)
    exact List.any_eq_true.mpr ⟨l, hIn, hlTrue⟩

/-- Exact pivot-elimination specification of binary resolution:
    `resolveClause c1 c2 p` contains `l` iff `l ∈ c1 \ {p}` or `l ∈ c2 \ {negLit p}`. -/
theorem resolveClause_mem_iff (c1 c2 : Clause) (p l : Lit) :
    l ∈ resolveClause c1 c2 p ↔ (l ∈ c1 ∧ l ≠ p) ∨ (l ∈ c2 ∧ l ≠ negLit p) := by
  unfold resolveClause
  simp only [List.mem_append, List.mem_filter]
  have hBne : ∀ x y : Lit, (x != y) = true ↔ x ≠ y := by
    intro x y
    unfold bne
    cases h : (x == y) with
    | true =>
      have heq : x = y := beq_iff_eq.mp h
      subst heq
      constructor
      · intro hf; cases hf
      · intro hne; exact False.elim (hne rfl)
    | false =>
      constructor
      · intro _ heq
        have ht : (x == y) = true := beq_iff_eq.mpr heq
        rw [ht] at h; cases h
      · intro _; rfl
  rw [hBne l p, hBne l (negLit p)]

/-- A RUP/LRAT-verified learned clause is semantically entailed by `F`,
    so learning it preserves the EXACT set of satisfying Boolean assignments. -/
theorem rup_learned_preserves_models (F : CNF) (learned : Clause) (hints : List Nat)
    (hRup : replayHints F (learned.map negLit) hints = true) (σ : Nat → Bool) :
    evalCNF σ (learned :: F) = evalCNF σ F := by
  unfold evalCNF
  simp only [List.all_cons]
  cases hF : F.all (evalClause σ) with
  | false => simp
  | true =>
    simp only [Bool.and_true]
    cases hL : evalClause σ learned with
    | true => rfl
    | false =>
      exfalso
      have hNegAll : ∀ l, l ∈ learned.map negLit → evalLit σ l = true := by
        intro l hl
        rcases List.mem_map.mp hl with ⟨x, hx, rfl⟩
        rw [evalLit_neg]
        cases hxEv : evalLit σ x with
        | false => rfl
        | true =>
          exfalso
          have : evalClause σ learned = true := List.any_eq_true.mpr ⟨x, hx, hxEv⟩
          rw [this] at hL; cases hL
      exact replayHints_sound F σ hF hints (learned.map negLit) hNegAll hRup

/-- RUP Learned-Clause Chain Model Preservation:
    Appending any sequence of RUP-verified learned clauses (retained when restarting search)
    preserves exact model equivalence for every Boolean assignment `σ`. -/
def checkLearnedChain (F : CNF) : List (Clause × List Nat) → Bool
  | [] => true
  | (c, hs) :: rest => replayHints F (c.map negLit) hs && checkLearnedChain (F ++ [c]) rest

theorem cdcl_learned_chain_preserves_models (F : CNF) (chain : List (Clause × List Nat))
    (hChain : checkLearnedChain F chain = true) (σ : Nat → Bool) :
    evalCNF σ (F ++ chain.map Prod.fst) = evalCNF σ F := by
  induction chain generalizing F with
  | nil => simp
  | cons hd tl ih =>
    rcases hd with ⟨c, hs⟩
    simp only [checkLearnedChain, Bool.and_eq_true] at hChain
    have hOne := rup_learned_preserves_models F c hs hChain.1 σ
    have hApp : evalCNF σ (F ++ [c]) = evalCNF σ F := by
      have hPerm : evalCNF σ (F ++ [c]) = evalCNF σ (c :: F) := by
        unfold evalCNF
        simp [List.all_append, Bool.and_comm]
      rw [hPerm, hOne]
    have hTail := ih (F ++ [c]) hChain.2
    have hAssoc : (F ++ [c]) ++ tl.map Prod.fst = F ++ (c :: tl.map Prod.fst) := by simp
    simp only [List.map_cons]
    rw [← hAssoc, hTail, hApp]


/-! ## 3. Selectivity-Ordered Join Planning, Canonical Scatter & Free-Join (Multi-Way Trie) -/

inductive QArg where
  | var (v : Nat)
  | const (c : Nat)
  deriving DecidableEq

structure QAtom where
  rel : Nat
  args : List QArg
  deriving DecidableEq

abbrev RelDb := Nat → List (List Nat)
abbrev QEnv := Nat → Option Nat

def extendEnv (env : QEnv) (v : Nat) (val : Nat) : QEnv :=
  fun u => if u == v then some val else env u

def matchArgs (env : QEnv) : List QArg → List Nat → Bool
  | [], [] => true
  | .const c :: as, t :: ts => (c == t) && matchArgs env as ts
  | .var v :: as, t :: ts =>
    match env v with
    | some val => (val == t) && matchArgs env as ts
    | none => false
  | _, _ => false

def satAtom (db : RelDb) (env : QEnv) (a : QAtom) : Prop :=
  ∃ t, t ∈ db a.rel ∧ matchArgs env a.args t = true

def satConj (db : RelDb) (env : QEnv) (atoms : List QAtom) : Prop :=
  ∀ a, a ∈ atoms → satAtom db env a

/-- Selectivity-Ordered Join Permutation Invariance:
    Any reordering of positive conjunctive body atoms defines the EXACT same set of
    satisfying variable environments. -/
theorem join_order_invariant (db : RelDb) (env : QEnv) {atoms1 atoms2 : List QAtom}
    (hPerm : List.Perm atoms1 atoms2) :
    satConj db env atoms1 ↔ satConj db env atoms2 := by
  constructor
  · intro h a ha
    exact h a (hPerm.mem_iff.mpr ha)
  · intro h a ha
    exact h a (hPerm.mem_iff.mp ha)

/-- Permutation-Driven Canonical `posKeys` Scatter:
    When positive goals execute in selectivity order `order : List Nat` (where step `k`
    matched canonical body slot `order[k]` yielding `vals[k]`), `scatterSlots` reconstructs
    the canonical slot list `[slot 0, ..., slot (n-1)]`. -/
def lookupSlot {α : Type} : List Nat → List α → Nat → Option α
  | [], _, _ => none
  | _, [], _ => none
  | idx :: idxs, v :: vs, target =>
    if idx == target then some v else lookupSlot idxs vs target

def scatterSlots {α : Type} (order : List Nat) (vals : List α) (n : Nat) : List (Option α) :=
  (List.range n).map (lookupSlot order vals)

private theorem lookupSlot_spec {α : Type} (f : Nat → α) :
    ∀ (order : List Nat) (vals : List α) (s : Nat),
      vals = order.map f → s ∈ order → lookupSlot order vals s = some (f s)
  | [], _, _, _, hMem => by cases hMem
  | idx :: idxs, vals, s, hVals, hMem => by
    subst hVals
    simp only [List.map_cons, lookupSlot]
    cases hEq : (idx == s) with
    | true =>
      simp only [↓reduceIte]
      have he : idx = s := beq_iff_eq.mp hEq
      rw [he]
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      cases hMem with
      | head =>
        exfalso
        have : (idx == idx) = true := beq_iff_eq.mpr rfl
        rw [this] at hEq; cases hEq
      | tail _ htl =>
        exact lookupSlot_spec f idxs (idxs.map f) s rfl htl

/-- When selectivity order `order` covers every canonical slot `s < n` and step `k` yields
    `f order[k]`, `scatterSlots order (order.map f) n` reconstructs the exact canonical
    slot list `(List.range n).map (fun s => some (f s))`. -/
theorem scatterSlots_canonical {α : Type} (order : List Nat) (f : Nat → α) (n : Nat)
    (hCover : ∀ s, s < n → s ∈ order) :
    scatterSlots order (order.map f) n = (List.range n).map (fun s => some (f s)) := by
  unfold scatterSlots
  apply List.map_congr_left
  intro s hs
  have hlt : s < n := List.mem_range.mp hs
  exact lookupSlot_spec f order (order.map f) s rfl (hCover s hlt)

/-- Multi-way list intersection used by Leapfrog Triejoin / Free-Join at each variable level. -/
def intersectTwo (xs ys : List Nat) : List Nat :=
  xs.filter (fun x => ys.contains x)

def intersectAll : List (List Nat) → List Nat
  | [] => []
  | [xs] => xs
  | xs :: rest => intersectTwo xs (intersectAll rest)

theorem intersectTwo_mem_iff (xs ys : List Nat) (x : Nat) :
    x ∈ intersectTwo xs ys ↔ x ∈ xs ∧ x ∈ ys := by
  unfold intersectTwo
  simp [List.mem_filter]

/-- Exact Multi-Way Intersection Characterization:
    `x ∈ intersectAll L ↔ ∀ xs ∈ L, x ∈ xs` for any non-empty collection of domain slices. -/
theorem intersectAll_mem_iff :
    ∀ (L : List (List Nat)), L ≠ [] → ∀ x : Nat, x ∈ intersectAll L ↔ ∀ xs ∈ L, x ∈ xs
  | [], hne, _ => False.elim (hne rfl)
  | [xs], _, x => by
    simp [intersectAll]
  | xs :: ys :: rest, _, x => by
    have hNe : ys :: rest ≠ [] := List.cons_ne_nil _ _
    have ih := intersectAll_mem_iff (ys :: rest) hNe x
    simp only [intersectAll, intersectTwo_mem_iff, ih]
    constructor
    · intro ⟨hx, hrest⟩ zs hzs
      cases hzs with
      | head => exact hx
      | tail _ htl => exact hrest zs htl
    · intro hall
      exact ⟨hall xs (.head _), fun zs hzs => hall zs (.tail _ hzs)⟩

private def eraseOne (a : Nat) : List Nat → List Nat
  | [] => []
  | y :: ys => if y == a then ys else y :: eraseOne a ys

private theorem mem_eraseOne_of_ne {a x : Nat} {ys : List Nat} (hne : x ≠ a) (hm : x ∈ ys) :
    x ∈ eraseOne a ys := by
  induction ys with
  | nil => cases hm
  | cons y rest ih =>
    unfold eraseOne
    cases hya : (y == a) with
    | true =>
      simp only [↓reduceIte]
      have hyEq : y = a := beq_iff_eq.mp hya
      cases hm with
      | head => exact False.elim (hne hyEq)
      | tail _ htl => exact htl
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      cases hm with
      | head => exact .head _
      | tail _ htl => exact .tail _ (ih htl)

private theorem length_eraseOne_of_mem {a : Nat} {ys : List Nat} (hm : a ∈ ys) :
    (eraseOne a ys).length + 1 = ys.length := by
  induction ys with
  | nil => cases hm
  | cons y rest ih =>
    unfold eraseOne
    cases hya : (y == a) with
    | true => simp
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte, List.length_cons]
      cases hm with
      | head =>
        exfalso
        have : (a == a) = true := beq_iff_eq.mpr rfl
        rw [this] at hya; cases hya
      | tail _ htl =>
        have hrec := ih htl
        omega

private theorem filter_nodup {α : Type} (p : α → Bool) :
    ∀ {xs : List α}, xs.Nodup → (xs.filter p).Nodup
  | [], _ => List.Pairwise.nil
  | x :: xs, h => by
    rcases h with _ | ⟨hAll, hRest⟩
    simp only [List.filter_cons]
    cases p x with
    | false => exact filter_nodup p hRest
    | true =>
      refine List.Pairwise.cons (fun y hy => hAll y (List.mem_filter.mp hy).1) (filter_nodup p hRest)

private theorem nodup_length_le_of_subset {xs ys : List Nat}
    (hNd : xs.Nodup) (hSub : ∀ x ∈ xs, x ∈ ys) : xs.length ≤ ys.length := by
  induction xs generalizing ys with
  | nil => simp
  | cons a rest ih =>
    rcases hNd with _ | ⟨haAll, hRestNd⟩
    have haMem : a ∈ ys := hSub a (.head _)
    have hRestSub : ∀ x ∈ rest, x ∈ eraseOne a ys := by
      intro x hx
      have hxNe : x ≠ a := fun heq => haAll x hx heq.symm
      exact mem_eraseOne_of_ne hxNe (hSub x (.tail _ hx))
    have hLen := ih hRestNd hRestSub
    have hErase := length_eraseOne_of_mem haMem
    simp only [List.length_cons]
    omega

/-- Worst-Case Optimal Cardinality Bound for Multi-Way Intersection:
    Over duplicate-free relation trie slices, the intersected candidate domain has size bounded
    by the MINIMUM slice length across all participating atoms (never Cartesian product!). -/
theorem intersectAll_length_le_min (L : List (List Nat)) (hNe : L ≠ [])
    (hNodup : ∀ xs ∈ L, xs.Nodup) :
    ∀ xs ∈ L, (intersectAll L).length ≤ xs.length := by
  have hResNodup : (intersectAll L).Nodup := by
    induction L with
    | nil => exact False.elim (hNe rfl)
    | cons a rest _ =>
      cases rest with
      | nil => exact hNodup a (.head _)
      | cons _ _ =>
        exact filter_nodup _ (hNodup a (.head _))
  intro xs hxs
  apply nodup_length_le_of_subset hResNodup
  intro x hx
  exact (intersectAll_mem_iff L hNe x).mp hx xs hxs

/-- Partial match of atom `a` against tuple `t` under partial environment `env`:
    checks already-bound variables and constants, ignoring not-yet-bound variables. -/
def partialMatchArgs (env : QEnv) : List QArg → List Nat → Bool
  | [], [] => true
  | .const c :: as, t :: ts => (c == t) && partialMatchArgs env as ts
  | .var v :: as, t :: ts =>
    match env v with
    | some val => (val == t) && partialMatchArgs env as ts
    | none => partialMatchArgs env as ts
  | _, _ => false

/-- Extracts the candidate values of variable `v` from tuple `t` matching atom `a`. -/
def argValuesForVar (v : Nat) : List QArg → List Nat → List Nat
  | [], _ => []
  | _, [] => []
  | .var u :: as, t :: ts =>
    if u == v then t :: argValuesForVar v as ts else argValuesForVar v as ts
  | .const _ :: as, _ :: ts => argValuesForVar v as ts

def atomMentionsVar (v : Nat) (a : QAtom) : Bool :=
  a.args.any (fun arg => match arg with | .var u => u == v | .const _ => false)

/-- Constructive deduplication producing a guaranteed `Nodup` slice with exact membership. -/
def dedupNat : List Nat → List Nat
  | [] => []
  | x :: xs => if xs.contains x then dedupNat xs else x :: dedupNat xs

private theorem mem_dedupNat_iff {x : Nat} : ∀ {xs : List Nat}, x ∈ dedupNat xs ↔ x ∈ xs
  | [] => by simp [dedupNat]
  | y :: ys => by
    unfold dedupNat
    cases hc : ys.contains y with
    | true =>
      simp only [↓reduceIte, mem_dedupNat_iff]
      constructor
      · intro h; exact .tail _ h
      · intro h
        cases h with
        | head => exact List.contains_iff_mem.mp hc
        | tail _ htl => exact htl
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte, List.mem_cons, mem_dedupNat_iff]

theorem dedupNat_nodup : ∀ (xs : List Nat), (dedupNat xs).Nodup
  | [] => List.Pairwise.nil
  | y :: ys => by
    unfold dedupNat
    cases hc : ys.contains y with
    | true =>
      simp only [↓reduceIte]
      exact dedupNat_nodup ys
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      refine List.Pairwise.cons (fun z hz hEq => ?_) (dedupNat_nodup ys)
      subst hEq
      have hMemYs : y ∈ ys := mem_dedupNat_iff.mp hz
      have hCont : ys.contains y = true := List.contains_iff_mem.mpr hMemYs
      rw [hCont] at hc; cases hc

/-- Deduplicated trie prefix slice for variable `v` in atom `a` under partial assignment `env`. -/
def trieSlice (db : RelDb) (env : QEnv) (v : Nat) (a : QAtom) : List Nat :=
  dedupNat ((db a.rel).flatMap (fun t =>
    if partialMatchArgs env a.args t then argValuesForVar v a.args t else []))

/-- Exact bidirectional characterization of `trieSlice` tying candidate values to `partialMatchArgs`. -/
theorem trieSlice_mem_iff (db : RelDb) (env : QEnv) (v : Nat) (a : QAtom) (d : Nat) :
    d ∈ trieSlice db env v a ↔
      ∃ t ∈ db a.rel, partialMatchArgs env a.args t = true ∧ d ∈ argValuesForVar v a.args t := by
  unfold trieSlice
  rw [mem_dedupNat_iff, List.mem_flatMap]
  constructor
  · rintro ⟨t, htMem, hd⟩
    cases hp : partialMatchArgs env a.args t with
    | false => simp [hp] at hd
    | true =>
      simp only [hp, ↓reduceIte] at hd
      exact ⟨t, htMem, hp, hd⟩
  · rintro ⟨t, htMem, hp, hd⟩
    refine ⟨t, htMem, ?_⟩
    simp only [hp, ↓reduceIte]
    exact hd

/-- Candidate domain computed by Free-Join at variable level `v`: guaranteed bounded by the
    minimum deduplicated slice cardinality across all atoms mentioning `v`! -/
def freeJoinCandidates (db : RelDb) (atoms : List QAtom) (env : QEnv) (v : Nat) : List Nat :=
  intersectAll ((atoms.filter (atomMentionsVar v)).map (trieSlice db env v))

theorem freeJoinCandidates_length_le_min (db : RelDb) (atoms : List QAtom) (env : QEnv) (v : Nat)
    {a : QAtom} (haMem : a ∈ atoms) (haMent : atomMentionsVar v a = true) :
    (freeJoinCandidates db atoms env v).length ≤ (trieSlice db env v a).length := by
  let slices := (atoms.filter (atomMentionsVar v)).map (trieSlice db env v)
  have haFilt : a ∈ atoms.filter (atomMentionsVar v) := List.mem_filter.mpr ⟨haMem, haMent⟩
  have hSlMem : trieSlice db env v a ∈ slices := List.mem_map_of_mem haFilt
  have hNe : slices ≠ [] := by intro hNil; rw [hNil] at hSlMem; cases hSlMem
  have hNd : ∀ xs ∈ slices, xs.Nodup := by
    intro xs hxs
    rcases List.mem_map.mp hxs with ⟨b, _, rfl⟩
    exact dedupNat_nodup _
  exact intersectAll_length_le_min slices hNe hNd (trieSlice db env v a) hSlMem

/-- Free-Join / Generic Join executable variable-at-a-time evaluator. -/
def evalFreeJoin (db : RelDb) (atoms : List QAtom) : List Nat → QEnv → List QEnv
  | [], env =>
    if atoms.all (fun a => (db a.rel).any (matchArgs env a.args)) then [env] else []
  | v :: vs, env =>
    (freeJoinCandidates db atoms env v).flatMap (fun d =>
      evalFreeJoin db atoms vs (extendEnv env v d))

private theorem partialMatchArgs_of_matchArgs (env1 env2 : QEnv)
    (hExt : ∀ u val, env1 u = some val → env2 u = some val) :
    ∀ (args : List QArg) (t : List Nat),
      matchArgs env2 args t = true → partialMatchArgs env1 args t = true
  | [], [], _ => rfl
  | .const c :: as, t :: ts, h => by
    simp only [matchArgs, Bool.and_eq_true] at h
    simp only [partialMatchArgs, Bool.and_eq_true]
    exact ⟨h.1, partialMatchArgs_of_matchArgs env1 env2 hExt as ts h.2⟩
  | .var u :: as, t :: ts, h => by
    simp only [matchArgs] at h
    cases h2 : env2 u with
    | none => simp [h2] at h
    | some val2 =>
      simp only [h2, Bool.and_eq_true] at h
      simp only [partialMatchArgs]
      cases h1 : env1 u with
      | none => exact partialMatchArgs_of_matchArgs env1 env2 hExt as ts h.2
      | some val1 =>
        have hEq : val1 = val2 := by
          have := hExt u val1 h1; rw [h2] at this; exact Option.some.inj this.symm
        subst hEq
        simp only [Bool.and_eq_true]
        exact ⟨h.1, partialMatchArgs_of_matchArgs env1 env2 hExt as ts h.2⟩
  | [], _ :: _, h => by cases h
  | .const _ :: _, [], h => by cases h
  | .var _ :: _, [], h => by cases h

private theorem mem_argValuesForVar_of_matchArgs (env : QEnv) (v val : Nat)
    (hv : env v = some val) :
    ∀ (args : List QArg) (t : List Nat),
      matchArgs env args t = true →
      args.any (fun arg => match arg with | .var u => u == v | .const _ => false) = true →
      val ∈ argValuesForVar v args t
  | [], _, _, hAny => by cases hAny
  | .const _ :: _, [], hM, _ => by cases hM
  | .var _ :: _, [], hM, _ => by cases hM
  | .const c :: as, t :: ts, hM, hAny => by
    simp only [matchArgs, Bool.and_eq_true] at hM
    simp only [List.any_cons, Bool.false_or] at hAny
    exact mem_argValuesForVar_of_matchArgs env v val hv as ts hM.2 hAny
  | .var u :: as, t :: ts, hM, hAny => by
    simp only [matchArgs] at hM
    cases hu : env u with
    | none => simp [hu] at hM
    | some vu =>
      simp only [hu, Bool.and_eq_true, beq_iff_eq] at hM
      simp only [argValuesForVar]
      by_cases heq : u == v
      · have huv : u = v := beq_iff_eq.mp heq
        subst huv
        rw [hv] at hu
        have hvv : vu = val := Option.some.inj hu.symm
        subst hvv
        rw [← hM.1]
        simp only [heq, ↓reduceIte]
        exact .head _
      · simp only [heq, Bool.false_eq_true, ↓reduceIte]
        simp only [List.any_cons, heq, Bool.false_or] at hAny
        exact mem_argValuesForVar_of_matchArgs env v val hv as ts hM.2 hAny

/-- Free-Join Soundness: Every environment returned by `evalFreeJoin` satisfies `satConj`. -/
theorem freeJoin_sound (db : RelDb) (atoms : List QAtom) :
    ∀ (vars : List Nat) (env out : QEnv),
      out ∈ evalFreeJoin db atoms vars env → satConj db out atoms
  | [], env, out, hMem => by
    unfold evalFreeJoin at hMem
    cases hAll : atoms.all (fun a => (db a.rel).any (matchArgs env a.args)) with
    | false => simp [hAll] at hMem
    | true =>
      simp only [hAll, ↓reduceIte, List.mem_singleton] at hMem
      subst hMem
      intro a ha
      have hAny := List.all_eq_true.mp hAll a ha
      rcases List.any_eq_true.mp hAny with ⟨t, ht, hM⟩
      exact ⟨t, ht, hM⟩
  | v :: vs, env, out, hMem => by
    unfold evalFreeJoin at hMem
    rcases List.mem_flatMap.mp hMem with ⟨d, _, hRec⟩
    exact freeJoin_sound db atoms vs (extendEnv env v d) out hRec

/-- Free-Join Completeness (no `vars.Nodup` hypothesis needed):
    For any target environment `target` satisfying `satConj db target atoms` whose variables in
    `vars` are each covered by at least one atom in `atoms`, starting from any partial `env`
    agreeing with `target` outside `vars`, `evalFreeJoin` produces an environment agreeing
    pointwise with `target`. -/
theorem freeJoin_complete (db : RelDb) (atoms : List QAtom) (target : QEnv)
    (hSat : satConj db target atoms) :
    ∀ (vars : List Nat) (env : QEnv),
      (∀ v ∈ vars, ∃ a ∈ atoms, atomMentionsVar v a = true) →
      (∀ v ∈ vars, ∃ val, target v = some val) →
      (∀ u val, env u = some val → target u = some val) →
      (∀ u, u ∉ vars → env u = target u) →
      ∃ out ∈ evalFreeJoin db atoms vars env, ∀ u, out u = target u
  | [], env, _, _, _, hAgree => by
    refine ⟨env, ?_, fun u => hAgree u (by simp)⟩
    unfold evalFreeJoin
    have hAll : atoms.all (fun a => (db a.rel).any (matchArgs env a.args)) = true := by
      apply List.all_eq_true.mpr
      intro a ha
      rcases hSat a ha with ⟨t, ht, hM⟩
      have hEqFun : env = target := funext (fun u => hAgree u (by simp))
      rw [hEqFun]
      exact List.any_eq_true.mpr ⟨t, ht, hM⟩
    simp [hAll]
  | v :: vs, env, hCov, hDef, hExt, hAgree => by
    rcases hDef v (.head _) with ⟨d, hTargetV⟩
    have hRelNe : atoms.filter (atomMentionsVar v) ≠ [] := by
      rcases hCov v (.head _) with ⟨a, haMem, haMent⟩
      have : a ∈ atoms.filter (atomMentionsVar v) := List.mem_filter.mpr ⟨haMem, haMent⟩
      intro hNil; rw [hNil] at this; cases this
    have hSlicesNe : (atoms.filter (atomMentionsVar v)).map (trieSlice db env v) ≠ [] := by
      intro hNil
      exact hRelNe (List.map_eq_nil_iff.mp hNil)
    have hdInCands : d ∈ freeJoinCandidates db atoms env v := by
      unfold freeJoinCandidates
      apply (intersectAll_mem_iff _ hSlicesNe d).mpr
      intro sl hsl
      rcases List.mem_map.mp hsl with ⟨a, haFilt, rfl⟩
      rcases List.mem_filter.mp haFilt with ⟨haMem, haMent⟩
      rcases hSat a haMem with ⟨t, htMem, htMatch⟩
      unfold trieSlice
      apply mem_dedupNat_iff.mpr
      apply List.mem_flatMap.mpr
      refine ⟨t, htMem, ?_⟩
      have hPart := partialMatchArgs_of_matchArgs env target hExt a.args t htMatch
      simp only [hPart, ↓reduceIte]
      exact mem_argValuesForVar_of_matchArgs target v d hTargetV a.args t htMatch haMent
    have hNextExt : ∀ u val, extendEnv env v d u = some val → target u = some val := by
      intro u val hu
      unfold extendEnv at hu
      by_cases huv : u == v
      · simp only [huv, ↓reduceIte] at hu
        have heq : u = v := beq_iff_eq.mp huv
        subst heq
        rw [hTargetV]
        exact congrArg some (Option.some.inj hu)
      · simp only [huv, Bool.false_eq_true, ↓reduceIte] at hu
        exact hExt u val hu
    have hNextAgree : ∀ u, u ∉ vs → extendEnv env v d u = target u := by
      intro u hu
      unfold extendEnv
      by_cases huv : u == v
      · simp only [huv, ↓reduceIte]
        have heq : u = v := beq_iff_eq.mp huv
        subst heq
        exact hTargetV.symm
      · simp only [huv, Bool.false_eq_true, ↓reduceIte]
        have hne : u ≠ v := fun h => huv (beq_iff_eq.mpr h)
        exact hAgree u (by intro hm; cases hm with | head => exact hne rfl | tail _ htl => exact hu htl)
    rcases freeJoin_complete db atoms target hSat vs (extendEnv env v d)
        (fun w hw => hCov w (.tail _ hw))
        (fun w hw => hDef w (.tail _ hw))
        hNextExt hNextAgree with ⟨out, hOutMem, hOutEq⟩
    refine ⟨out, ?_, hOutEq⟩
    unfold evalFreeJoin
    exact List.mem_flatMap.mpr ⟨d, hdInCands, hOutMem⟩


/-! ## 4. Stateful Undo-Trail `ChaseEUF` E-Graph Snapshot & Rollback Equivalence -/

/-- Monotonicity of `ChaseEUF.Cong` when prepending a new equality (matches `ChaseEUF.egdStep`). -/
theorem cong_cons_mono (p : FTerm × FTerm) (E : List (FTerm × FTerm))
    {a b : FTerm} (h : Cong E a b) : Cong (p :: E) a b := by
  exact Cong.rec
    (motive_1 := fun x y _ => Cong (p :: E) x y)
    (motive_2 := fun xs ys _ => CongList (p :: E) xs ys)
    (fun t => .refl t)
    (fun hm => .base (.tail p hm))
    (fun _ ih => .symm ih)
    (fun _ _ ih1 ih2 => .trans ih1 ih2)
    (fun f _ _ _ ih => .congApp f ih)
    (fun r _ _ _ ih => .congSkolem r ih)
    .nil
    (fun _ _ ih1 ih2 => .cons ih1 ih2)
    h

def updateParent (parent : FTerm → FTerm) (k v : FTerm) : FTerm → FTerm :=
  fun x => if ftermEqB x k then v else parent x

inductive EGraphUndo where
  | pushEq
  | setParent (k oldParent : FTerm)

/-- Stateful versioned E-graph with prepended `eqs` (matching `ChaseEUF.egdStep`),
    union-find `parent` map, and explicit reverse-replay undo `trail`. -/
structure EGraphState where
  eqs : List (FTerm × FTerm)
  parent : FTerm → FTerm
  trail : List EGraphUndo

def egraphEmpty : EGraphState := ⟨[], fun x => x, []⟩

/-- Semantic E-graph soundness invariant: every union-find parent edge is justified by `Cong st.eqs`. -/
def EGraphSound (st : EGraphState) : Prop :=
  ∀ x : FTerm, Cong st.eqs x (st.parent x)

theorem egraphEmpty_sound : EGraphSound egraphEmpty :=
  fun x => .refl x

def egraphPushEq (st : EGraphState) (a b : FTerm) : EGraphState :=
  ⟨(a, b) :: st.eqs, st.parent, .pushEq :: st.trail⟩

def egraphLink (st : EGraphState) (k newParent : FTerm) : EGraphState :=
  ⟨st.eqs, updateParent st.parent k newParent, .setParent k (st.parent k) :: st.trail⟩

inductive EGraphOp where
  | assertEq (a b : FTerm)
  | link (k newParent : FTerm)

def egraphApplyOp (st : EGraphState) : EGraphOp → EGraphState
  | .assertEq a b => egraphPushEq st a b
  | .link k newParent => egraphLink st k newParent

def egraphApplyAll (st : EGraphState) : List EGraphOp → EGraphState
  | [] => st
  | op :: ops => egraphApplyAll (egraphApplyOp st op) ops

def egraphUndoOne (st : EGraphState) : EGraphState :=
  match st.trail with
  | [] => st
  | .pushEq :: rest => ⟨st.eqs.tail, st.parent, rest⟩
  | .setParent k old :: rest => ⟨st.eqs, updateParent st.parent k old, rest⟩

def egraphUndoSteps : Nat → EGraphState → EGraphState
  | 0, st => st
  | n + 1, st => egraphUndoSteps n (egraphUndoOne st)

def egraphCheckpoint (st : EGraphState) : Nat := st.trail.length

def egraphRollbackTo (mark : Nat) (st : EGraphState) : EGraphState :=
  egraphUndoSteps (st.trail.length - mark) st

theorem egraphPushEq_sound {st : EGraphState} (hS : EGraphSound st) (a b : FTerm) :
    EGraphSound (egraphPushEq st a b) ∧ Cong (egraphPushEq st a b).eqs a b :=
  ⟨fun x => cong_cons_mono (a, b) st.eqs (hS x), .base (.head _)⟩

theorem egraphLink_sound {st : EGraphState} (hS : EGraphSound st) {k newParent : FTerm}
    (hCong : Cong st.eqs k newParent) :
    EGraphSound (egraphLink st k newParent) := by
  intro x
  unfold egraphLink updateParent
  dsimp only
  cases heq : ftermEqB x k with
  | true =>
    have hx : x = k := ftermEqB_sound x k heq
    subst hx
    exact hCong
  | false =>
    exact hS x

private theorem updateParent_restore (parent : FTerm → FTerm) (k v : FTerm) :
    ∀ x, updateParent (updateParent parent k v) k (parent k) x = parent x := by
  intro x
  unfold updateParent
  cases heq : ftermEqB x k with
  | true =>
    have hx : x = k := ftermEqB_sound x k heq
    subst hx
    simp
  | false => simp

theorem egraphUndoOne_applyOp (st : EGraphState) (op : EGraphOp) :
    let st' := egraphUndoOne (egraphApplyOp st op)
    st'.eqs = st.eqs ∧ (∀ x, st'.parent x = st.parent x) ∧ st'.trail = st.trail := by
  cases op with
  | assertEq a b =>
    refine ⟨rfl, fun _ => rfl, rfl⟩
  | link k newParent =>
    refine ⟨rfl, updateParent_restore st.parent k newParent, rfl⟩

private theorem egraphApplyAll_trail_len (st : EGraphState) :
    ∀ ops : List EGraphOp, (egraphApplyAll st ops).trail.length = st.trail.length + ops.length
  | [] => by simp [egraphApplyAll]
  | op :: ops => by
    have hOne : (egraphApplyOp st op).trail.length = st.trail.length + 1 := by
      cases op <;> rfl
    have hRec := egraphApplyAll_trail_len (egraphApplyOp st op) ops
    simp only [egraphApplyAll, List.length_cons] at hRec ⊢
    omega

private theorem egraphUndoSteps_add (m n : Nat) (st : EGraphState) :
    egraphUndoSteps (m + n) st = egraphUndoSteps n (egraphUndoSteps m st) := by
  induction m generalizing st with
  | zero => simp [egraphUndoSteps]
  | succ m ih =>
    have hEq : (m + 1) + n = (m + n) + 1 := by omega
    rw [hEq]
    change egraphUndoSteps (m + n) (egraphUndoOne st) =
      egraphUndoSteps n (egraphUndoSteps m (egraphUndoOne st))
    exact ih (egraphUndoOne st)

private theorem egraphUndoOne_congr {s1 s2 : EGraphState}
    (hEqs : s1.eqs = s2.eqs) (hPar : ∀ x, s1.parent x = s2.parent x) (hTr : s1.trail = s2.trail) :
    let u1 := egraphUndoOne s1
    let u2 := egraphUndoOne s2
    u1.eqs = u2.eqs ∧ (∀ x, u1.parent x = u2.parent x) ∧ u1.trail = u2.trail := by
  cases s1 with | mk e1 p1 t1 =>
  cases s2 with | mk e2 p2 t2 =>
  dsimp only at hEqs hPar hTr
  subst hEqs; subst hTr
  cases t1 with
  | nil => exact ⟨rfl, hPar, rfl⟩
  | cons hd tl =>
    cases hd with
    | pushEq => exact ⟨rfl, hPar, rfl⟩
    | setParent k old =>
      refine ⟨rfl, fun x => ?_, rfl⟩
      unfold egraphUndoOne updateParent
      dsimp only
      cases ftermEqB x k <;> simp [hPar x]

private theorem egraphUndoSteps_applyAll (st : EGraphState) (ops : List EGraphOp) :
    let rb := egraphUndoSteps ops.length (egraphApplyAll st ops)
    rb.eqs = st.eqs ∧ (∀ x, rb.parent x = st.parent x) ∧ rb.trail = st.trail := by
  induction ops generalizing st with
  | nil => exact ⟨rfl, fun _ => rfl, rfl⟩
  | cons op rest ih =>
    simp only [egraphApplyAll, List.length_cons]
    rw [egraphUndoSteps_add rest.length 1]
    have hMid := ih (egraphApplyOp st op)
    have hStep := egraphUndoOne_congr hMid.1 hMid.2.1 hMid.2.2
    have hBase := egraphUndoOne_applyOp st op
    exact ⟨hStep.1.trans hBase.1,
      fun x => (hStep.2.1 x).trans (hBase.2.1 x),
      hStep.2.2.trans hBase.2.2⟩

/-- Stateful E-Graph Rollback Exactness & Soundness Restoration:
    Starting from ANY state `st` at checkpoint `mark = egraphCheckpoint st`, applying ANY
    sequence of equality pushes and union-find links `ops` and replaying the undo trail back
    to `mark` restores the EXACT `eqs` list, pointwise `parent` map, `trail`, `EGraphSound`,
    `Cong` relation, and `checkCong` certificate validity! -/
theorem egraphRollbackTo_restores_all (st : EGraphState) (ops : List EGraphOp) :
    let rb := egraphRollbackTo (egraphCheckpoint st) (egraphApplyAll st ops)
    rb.eqs = st.eqs ∧
    (∀ x, rb.parent x = st.parent x) ∧
    rb.trail = st.trail ∧
    (EGraphSound st → EGraphSound rb) ∧
    (∀ a b, Cong rb.eqs a b ↔ Cong st.eqs a b) ∧
    (∀ cert a b, checkCong st.eqs cert a b = true → checkCong rb.eqs cert a b = true) := by
  intro rb
  have hDiff : (egraphApplyAll st ops).trail.length - egraphCheckpoint st = ops.length := by
    unfold egraphCheckpoint
    rw [egraphApplyAll_trail_len]
    omega
  have hCore : rb.eqs = st.eqs ∧ (∀ x, rb.parent x = st.parent x) ∧ rb.trail = st.trail := by
    unfold rb egraphRollbackTo
    rw [hDiff]
    exact egraphUndoSteps_applyAll st ops
  refine ⟨hCore.1, hCore.2.1, hCore.2.2, ?_, ?_, ?_⟩
  · intro hS x
    rw [hCore.1, hCore.2.1 x]
    exact hS x
  · intro a b
    rw [hCore.1]
  · intro cert a b hCert
    rw [hCore.1]
    exact hCert


/-! ## 5. Seven Discriminative Constructive Negative Controls (`Controls`) -/

namespace Controls

/-- Control 1 (Negative Farkas Weight Truly Isolates Sign Check):
    On satisfiable `x_0 ≤ 1 ∧ x_0 ≤ 0`, negative weights `[-1, 1]` DO cancel all variable
    coefficients to `0` (`allZeroRatVec = true`) AND yield a strictly negative RHS `-1 < 0`,
    so ONLY `allNonnegRat` rejects it! Meanwhile `x_0 = 0` witnesses `SatRatSys`. -/
theorem wrong_sign_farkas_rejected :
    let sys : List RatLinIneq :=
      [⟨[QRatExt.one], QRatExt.one, false⟩, ⟨[QRatExt.one], QRatExt.zero, false⟩]
    let badWeights : List QRat := [QRat.ofInt (-1), QRatExt.one]
    allZeroRatVec (combineRatLin badWeights sys).1 = true ∧
    QRatExt.ltB (combineRatLin badWeights sys).2.1 QRatExt.zero = true ∧
    allNonnegRat badWeights = false ∧
    checkFarkasRat sys badWeights = false ∧
    SatRatSys (fun _ => QRatExt.zero) sys := by
  refine ⟨by decide, by decide, by decide, by decide, ?_⟩
  intro q hq
  cases hq with
  | head =>
    simp only [SatRatIneq, evalRatLin, QRat.le, QRat.add, QRat.mul, QRatExt.one, QRatExt.zero,
      QRat.ofInt, Bool.false_eq_true, ↓reduceIte]
    decide
  | tail _ htl =>
    cases htl with
    | head =>
      simp only [SatRatIneq, evalRatLin, QRat.le, QRat.add, QRat.mul, QRatExt.one, QRatExt.zero,
        QRat.ofInt, Bool.false_eq_true, ↓reduceIte]
      decide
    | tail _ hnil => cases hnil

/-- Control 2 (Ignoring Strict Infinitesimal Breaks Both Real & Infinitesimal Soundness):
    On `x_0 < 1 ∧ -x_0 ≤ -1`, `infOfRat 1` satisfies the non-strict relaxation `SatInfIneq`,
    whereas NO `x : Nat → InfRat` satisfies strict `SatInfIneq` (certified via Dual Simplex
    signed-row extraction `dualSimplex_conflict_extract_sound` with `flip = true` on `[-1, -1]`). -/
theorem strict_infinitesimal_ignored_unsound :
    let qStrict : RatLinIneq := ⟨[QRatExt.one], QRatExt.one, true⟩
    let qRelax : RatLinIneq := ⟨[QRatExt.one], QRatExt.one, false⟩
    let qLower : RatLinIneq := ⟨[QRat.ofInt (-1)], QRat.ofInt (-1), false⟩
    (∀ q ∈ [qRelax, qLower], SatInfIneq (fun _ => infOfRat QRatExt.one) q) ∧
    (∀ x : Nat → InfRat, ¬ (∀ q ∈ [qStrict, qLower], SatInfIneq x q)) := by
  refine ⟨?_, ?_⟩
  · intro q hq
    cases hq with
    | head =>
      unfold SatInfIneq infLe
      simp only [Bool.false_eq_true, ↓reduceIte]
      right
      refine ⟨?_, ?_⟩
      · simp only [evalInfLin, infAdd, infScale, infOfRat, infZero, QRat.equiv, QRat.add,
          QRat.mul, QRatExt.one, QRatExt.zero, QRat.ofInt]; decide
      · simp only [evalInfLin, infAdd, infScale, infOfRat, infZero, QRat.le, QRat.add,
          QRat.mul, QRatExt.one, QRatExt.zero, QRat.ofInt]; decide
    | tail _ htl =>
      cases htl with
      | head =>
        unfold SatInfIneq infLe
        simp only [Bool.false_eq_true, ↓reduceIte]
        right
        refine ⟨?_, ?_⟩
        · simp only [evalInfLin, infAdd, infScale, infOfRat, infZero, QRat.equiv, QRat.add,
            QRat.mul, QRatExt.one, QRatExt.zero, QRat.ofInt]; decide
        · simp only [evalInfLin, infAdd, infScale, infOfRat, infZero, QRat.le, QRat.add,
            QRat.mul, QRatExt.one, QRatExt.zero, QRat.ofInt]; decide
      | tail _ hnil => cases hnil
  · exact (dualSimplex_conflict_extract_sound
      [⟨[QRatExt.one], QRatExt.one, true⟩, ⟨[QRat.ofInt (-1)], QRat.ofInt (-1), false⟩]
      true [QRat.ofInt (-1), QRat.ofInt (-1)]
      (by decide) (by decide) (by decide) (by decide)
      (Or.inr ⟨by decide, by
        unfold combineRatLin QRat.le QRat.add QRat.mul QRatExt.one QRatExt.zero QRat.ofInt
        decide⟩)).2.2

/-- Control 3 (Single Watched Literal Misses Unit Propagation):
    In 2-literal clause `[x_0, x_1]` under partial assignment `[¬x_1]`, watch `0` (`x_0`)
    is still non-false (`litFalse = false`), yet `classifyClause` is ALREADY unit forcing `x_0`. -/
theorem single_watch_misses_unit :
    let cl : Clause := [(0, true), (1, true)]
    let A : List Lit := [(1, false)]
    litFalse A (0, true) = false ∧ classifyClause A cl = some (some (0, true)) := by
  constructor <;> decide

/-- Control 4 (Duplicate Watched Literals Miss Semantically Unit Clause):
    In duplicate-literal clause `[x_0, x_0]` under `A = []`, indices `0 ≠ 1` are both
    non-false (`litFalse = false`), YET every satisfying assignment forces `x_0 = true`,
    proving why `twoWatched_skip_semantic_sound` requires distinct literals `cl[w0] ≠ cl[w1]`! -/
theorem duplicate_watch_misses_unit :
    let cl : Clause := [(0, true), (0, true)]
    let A : List Lit := []
    litFalse A (0, true) = false ∧
    (∀ σ : Nat → Bool, evalClause σ cl = true → evalLit σ (0, true) = true) := by
  refine ⟨by decide, ?_⟩
  intro σ h
  unfold evalClause at h
  simp only [List.any_cons, List.any_nil, Bool.or_false, Bool.or_self] at h
  exact h

/-- Control 5 (Wrong Sign in Learned Clause Breaks Model Preservation & RUP Verification):
    CNF `[(x_0 ∨ x_1), (¬x_0 ∨ x_1)]` is satisfied by `σ(0)=false, σ(1)=true`;
    `resolveClause` yields the pivot-free resolvent `[(1, true), (1, true)]` (eliminating
    both `(0, true)` and `(0, false)`) and `[x_1]` passes `checkLearnedChain`, whereas
    flipping sign to `[¬x_1]` falsifies `σ` and is rejected by `replayHints`. -/
theorem wrong_uip_sign_unsound :
    let F : CNF := [[(0, true), (1, true)], [(0, false), (1, true)]]
    let σ : Nat → Bool := fun v => v == 1
    let goodLearned := resolveClause [(0, true), (1, true)] [(0, false), (1, true)] (0, true)
    let badLearned : Clause := [(1, false)]
    evalCNF σ F = true ∧
    evalClause σ goodLearned = true ∧
    (0, true) ∉ goodLearned ∧
    (0, false) ∉ goodLearned ∧
    checkLearnedChain F [([(1, true)], [0, 1])] = true ∧
    evalClause σ badLearned = false ∧
    replayHints F (badLearned.map negLit) [0, 1] = false := by
  decide

/-- Control 6 (Dropping One Atom in Non-Empty Triangle Free-Join Admits Spurious Tuples):
    Triangle query `R(x,y), S(y,z), T(z,x)` over non-empty relations `R = [(0,1),(0,2)]`,
    `S = [(1,2)]`, `T = [(2,1)]` (no `(2,0)` closing edge!):
    `evalFreeJoin` without `T` returns non-empty spurious matches, while full `evalFreeJoin`
    with `T` returns `[]`! -/
theorem freeJoin_drop_atom_unsound :
    let db : RelDb := fun r =>
      if r == 0 then [[0, 1], [0, 2]]
      else if r == 1 then [[1, 2]]
      else [[2, 1]]
    let aR : QAtom := ⟨0, [.var 0, .var 1]⟩
    let aS : QAtom := ⟨1, [.var 1, .var 2]⟩
    let aT : QAtom := ⟨2, [.var 2, .var 0]⟩
    let init : QEnv := fun _ => none
    (evalFreeJoin db [aR, aS] [0, 1, 2] init).isEmpty = false ∧
    (evalFreeJoin db [aR, aS, aT] [0, 1, 2] init).isEmpty = true := by
  decide

/-- Control 7 (Missing Stateful Rollback Leaks Both Union-Find Parent AND Congruence):
    Starting from `egraphEmpty`, applying `assertEq (const 0) (const 1)` + `link (const 0) (const 1)`
    sets `st'.parent (const 0) = const 1` and derives `Cong st'.eqs (const 0) (const 1)`.
    Rolling back to checkpoint `0` restores `rb.parent (const 0) = const 0` AND eliminates
    `Cong rb.eqs (const 0) (const 1)`. -/
theorem stale_rollback_leaks_eq :
    let ops : List EGraphOp := [.assertEq (.const 0) (.const 1), .link (.const 0) (.const 1)]
    let st' := egraphApplyAll egraphEmpty ops
    let rb := egraphRollbackTo (egraphCheckpoint egraphEmpty) st'
    st'.parent (.const 0) = .const 1 ∧
    Cong st'.eqs (.const 0) (.const 1) ∧
    rb.parent (.const 0) = .const 0 ∧
    ¬ Cong rb.eqs (.const 0) (.const 1) := by
  refine ⟨rfl, .base (.head _), ?_, ?_⟩
  · exact (egraphRollbackTo_restores_all egraphEmpty _).2.1 (.const 0)
  · intro hCong
    have hEqs := (egraphRollbackTo_restores_all egraphEmpty
      [.assertEq (.const 0) (.const 1), .link (.const 0) (.const 1)]).1
    rw [hEqs] at hCong
    have hUnsat := contradiction_unsat [] (c1 := 0) (c2 := 1) (by decide) hCong
      Nat ⟨fun c => c, fun _ _ => 0, fun _ _ => 0⟩ (fun _ _ h => h)
    exact hUnsat (fun _ hm => by cases hm)

end Controls

end Lion.KernelV2.QueryAndSolverOpt
