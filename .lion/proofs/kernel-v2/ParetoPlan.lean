import CanonicalData
import CheckerSoundnessV2

/- Workstream W6 (ParetoPlan): Global Multi-Objective Pareto Planning & Certified OMT
   Selection (`S-07`, `T-09`).
   Constructively formalizes (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Exact-Q Multi-Objective Vector Dominance & Pareto Frontier Algebra (`CostVec`,
        `vecEquiv`, `domLe`, `domStrict`, decidable boolean checkers `domLeB`/`domStrictB`
        with exact iff bridges and coordinate-indexed characterizations `domLe_iff_vecAt` /
        `domStrict_iff_vecAt`, partial & strict partial order laws, `pruneInsert`,
        `paretoFrontier` soundness, completeness, strict antichain & unique cost
        representatives, plus admissible multi-objective Branch-and-Bound `BBTree` /
        `bbSearch` node-pruning soundness and end-to-end tree soundness & completeness).
     2. Hard-Budget Filtering (`withinBudget`, `filterBudget`) & Lexicographic Portfolio
        Selection (`lexLt`, `lexLe`, `lexSelect`): downward-closure of budgets under
        dominance, exact frontier-budget commutation (`withinBudget_pareto_iff`,
        `filterBudget_paretoFrontier_sound_complete`), lexicographic minimizer Pareto
        optimality (`lexMin_is_pareto_optimal`), and executable `budgetLexSelect` optimality.
     3. Certified Exact-Q OMT (Optimization Modulo Theories) Optimality Duality bridged
        directly to `CheckerSoundnessV2.checkFarkasRat_sound`: primal feasibility + strict
        Farkas optimality dual certificate (`OmtCert`, `checkOmtCert`, `omt_cert_sound`,
        `omt_cert_sound_vec`), strictly positive weighted-sum scalarization Pareto
        optimality (`posWeight_scalar_min_is_pareto_optimal`,
        `posWeight_omt_is_pareto_optimal`), general Farkas dominance-cone Pareto optimality
        certification (`checkParetoOmtCert`, `pareto_omt_cert_sound`), and concrete
        kernel-checked LP witnesses (`verified_lp_omt_example`,
        `verified_lp_pareto_cone_example`).
     4. Seven constructive negative controls (`Controls`) demonstrating why vector Pareto
        search, strict dominance, admissible lower bounds, positive scalarization weights,
        and nonnegative Farkas duals are each strictly necessary. -/
namespace Lion.KernelV2.ParetoPlan

open Lion.KernelV2.CanonicalData
open Lion.KernelV2.CheckerSoundnessV2

/-! ## 0. Constructive List & Rational Helpers (Zero `Classical.choice`) -/

def anyB {α : Type} (p : α → Bool) : List α → Bool
  | [] => false
  | x :: xs => p x || anyB p xs

def allB {α : Type} (p : α → Bool) : List α → Bool
  | [] => true
  | x :: xs => p x && allB p xs

def filterB {α : Type} (p : α → Bool) : List α → List α
  | [] => []
  | x :: xs => if p x then x :: filterB p xs else filterB p xs

theorem anyB_eq_true_iff {α : Type} (p : α → Bool) (xs : List α) :
    anyB p xs = true ↔ ∃ x, x ∈ xs ∧ p x = true := by
  induction xs with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨_, hm, _⟩; cases hm
  | cons a as ih =>
    unfold anyB
    cases hpa : p a with
    | true =>
      constructor
      · intro _; exact ⟨a, .head _, hpa⟩
      · intro _; rfl
    | false =>
      simp only [Bool.false_or]
      constructor
      · intro h
        rcases ih.mp h with ⟨x, hx, hpx⟩
        exact ⟨x, .tail _ hx, hpx⟩
      · rintro ⟨x, hx, hpx⟩
        cases hx with
        | head => rw [hpa] at hpx; cases hpx
        | tail _ hmem => exact ih.mpr ⟨x, hmem, hpx⟩

theorem anyB_eq_false_iff {α : Type} (p : α → Bool) (xs : List α) :
    anyB p xs = false ↔ ∀ x, x ∈ xs → p x = false := by
  induction xs with
  | nil =>
    constructor
    · intro _ _ hm; cases hm
    · intro _; rfl
  | cons a as ih =>
    unfold anyB
    cases hpa : p a with
    | true =>
      constructor
      · intro h; cases h
      · intro hall
        have ha := hall a (.head _)
        rw [hpa] at ha; cases ha
    | false =>
      simp only [Bool.false_or]
      constructor
      · intro h x hx
        cases hx with
        | head => exact hpa
        | tail _ hmem => exact (ih.mp h) x hmem
      · intro hall
        exact ih.mpr (fun x hx => hall x (.tail _ hx))

theorem allB_eq_true_iff {α : Type} (p : α → Bool) (xs : List α) :
    allB p xs = true ↔ ∀ x, x ∈ xs → p x = true := by
  induction xs with
  | nil =>
    constructor
    · intro _ _ hm; cases hm
    · intro _; rfl
  | cons a as ih =>
    unfold allB
    cases hpa : p a with
    | true =>
      simp only [Bool.true_and]
      constructor
      · intro h x hx
        cases hx with
        | head => exact hpa
        | tail _ hmem => exact (ih.mp h) x hmem
      · intro hall
        exact ih.mpr (fun x hx => hall x (.tail _ hx))
    | false =>
      constructor
      · intro h; cases h
      · intro hall
        have ha := hall a (.head _)
        rw [hpa] at ha; cases ha

theorem mem_filterB_iff {α : Type} (p : α → Bool) (xs : List α) (x : α) :
    x ∈ filterB p xs ↔ x ∈ xs ∧ p x = true := by
  induction xs with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨hm, _⟩; cases hm
  | cons a as ih =>
    unfold filterB
    cases hpa : p a with
    | true =>
      simp only [↓reduceIte]
      constructor
      · intro h
        cases h with
        | head => exact ⟨.head _, hpa⟩
        | tail _ hmem =>
          rcases ih.mp hmem with ⟨hm, hpx⟩
          exact ⟨.tail _ hm, hpx⟩
      · rintro ⟨hm, hpx⟩
        cases hm with
        | head => exact .head _
        | tail _ htl => exact .tail _ (ih.mpr ⟨htl, hpx⟩)
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      constructor
      · intro h
        rcases ih.mp h with ⟨hm, hpx⟩
        exact ⟨.tail _ hm, hpx⟩
      · rintro ⟨hm, hpx⟩
        cases hm with
        | head => rw [hpa] at hpx; cases hpx
        | tail _ htl => exact ih.mpr ⟨htl, hpx⟩

theorem qRat_lt_or_eq_of_le {a b : QRat} (h : QRat.le a b) :
    QRatExt.lt a b ∨ QRat.equiv a b :=
  Int.lt_or_eq_of_le h

theorem qRat_lt_or_ge (a b : QRat) : QRatExt.lt a b ∨ QRat.le b a := by
  rcases QRat.le_total a b with hab | hba
  · rcases qRat_lt_or_eq_of_le hab with hlt | heq
    · exact Or.inl hlt
    · exact Or.inr (QRatExt.le_of_equiv (QRat.equiv_symm heq))
  · exact Or.inr hba

theorem qRat_lt_trans {a b c : QRat} (hab : QRatExt.lt a b) (hbc : QRatExt.lt b c) :
    QRatExt.lt a c :=
  QRatExt.lt_of_lt_of_le hab (QRatExt.le_of_lt hbc)

theorem qRat_lt_asymm {a b : QRat} (hab : QRatExt.lt a b) : ¬ QRatExt.lt b a := by
  intro hba
  exact QRatExt.lt_irrefl a (qRat_lt_trans hab hba)

theorem qRat_not_lt_of_le {a b : QRat} (h : QRat.le a b) : ¬ QRatExt.lt b a := by
  intro hlt
  exact QRatExt.lt_irrefl a (QRatExt.lt_of_le_of_lt h hlt)

theorem qRat_not_lt_of_equiv {a b : QRat} (h : QRat.equiv a b) : ¬ QRatExt.lt a b := by
  intro hlt
  exact QRatExt.lt_irrefl a ((QRatExt.equiv_lt_iff (QRat.equiv_refl a) h).mpr hlt)

def qMin (a b : QRat) : QRat := if QRat.leB a b then a else b

theorem qMin_le_left (a b : QRat) : QRat.le (qMin a b) a := by
  unfold qMin
  cases h : QRat.leB a b with
  | true => exact QRat.le_refl a
  | false =>
    simp only [Bool.false_eq_true, ↓reduceIte]
    rcases QRat.le_total a b with hab | hba
    · have ht := (QRat.leB_iff a b).mpr hab
      rw [h] at ht; cases ht
    · exact hba

theorem qMin_le_right (a b : QRat) : QRat.le (qMin a b) b := by
  unfold qMin
  cases h : QRat.leB a b with
  | true => exact (QRat.leB_iff a b).mp h
  | false => exact QRat.le_refl b

/-! ## 1. Multi-Objective Vector Dominance & Pareto Frontier Algebra -/

/-- Exact rational multi-objective cost vector, e.g.
    `[latency, dollarCost, coordinationRounds, blastRadius]`. -/
abbrev CostVec := List QRat

def vecAt : CostVec → Nat → QRat
  | [], _ => QRatExt.zero
  | a :: _, 0 => a
  | _ :: as, i + 1 => vecAt as i

/-- Componentwise exact rational equivalence on equal-length cost vectors. -/
def vecEquiv : CostVec → CostVec → Prop
  | [], [] => True
  | a :: as, b :: bs => QRat.equiv a b ∧ vecEquiv as bs
  | _, _ => False

def vecEquivB : CostVec → CostVec → Bool
  | [], [] => true
  | a :: as, b :: bs => QRat.eqB a b && vecEquivB as bs
  | _, _ => false

/-- Weak Pareto dominance: `u` is componentwise `≤ v` on equal-length cost vectors. -/
def domLe : CostVec → CostVec → Prop
  | [], [] => True
  | a :: as, b :: bs => QRat.le a b ∧ domLe as bs
  | _, _ => False

def domLeB : CostVec → CostVec → Bool
  | [], [] => true
  | a :: as, b :: bs => QRat.leB a b && domLeB as bs
  | _, _ => false

/-- Strict improvement in at least one objective coordinate. -/
def existsLt : CostVec → CostVec → Prop
  | [], [] => False
  | a :: as, b :: bs => QRatExt.lt a b ∨ existsLt as bs
  | _, _ => False

def existsLtB : CostVec → CostVec → Bool
  | [], [] => false
  | a :: as, b :: bs => QRatExt.ltB a b || existsLtB as bs
  | _, _ => false

/-- Strict Pareto dominance: componentwise `≤` and strictly `<` in at least one coordinate. -/
def domStrict (u v : CostVec) : Prop :=
  domLe u v ∧ existsLt u v

def domStrictB (u v : CostVec) : Bool :=
  domLeB u v && existsLtB u v

theorem vecEquivB_iff (u v : CostVec) : vecEquivB u v = true ↔ vecEquiv u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact ⟨fun _ => trivial, fun _ => rfl⟩
    | cons _ _ => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
  | cons a as ih =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons b bs =>
      unfold vecEquivB vecEquiv
      simp only [Bool.and_eq_true, QRat.eqB_iff, ih bs]

theorem domLeB_iff (u v : CostVec) : domLeB u v = true ↔ domLe u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact ⟨fun _ => trivial, fun _ => rfl⟩
    | cons _ _ => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
  | cons a as ih =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons b bs =>
      unfold domLeB domLe
      simp only [Bool.and_eq_true, QRat.leB_iff, ih bs]

theorem existsLtB_iff (u v : CostVec) : existsLtB u v = true ↔ existsLt u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons _ _ => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
  | cons a as ih =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons b bs =>
      unfold existsLtB existsLt
      simp only [Bool.or_eq_true, QRatExt.ltB_iff, ih bs]

theorem domStrictB_iff (u v : CostVec) : domStrictB u v = true ↔ domStrict u v := by
  unfold domStrictB domStrict
  simp only [Bool.and_eq_true, domLeB_iff, existsLtB_iff]

theorem vecEquiv_refl (u : CostVec) : vecEquiv u u := by
  induction u with
  | nil => trivial
  | cons a as ih => exact ⟨QRat.equiv_refl a, ih⟩

theorem vecEquiv_symm {u v : CostVec} (h : vecEquiv u v) : vecEquiv v u := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => trivial
    | cons _ _ => exact False.elim h
  | cons a as ih =>
    cases v with
    | nil => exact False.elim h
    | cons b bs => exact ⟨QRat.equiv_symm h.1, ih h.2⟩

theorem vecEquiv_trans {u v w : CostVec} (h1 : vecEquiv u v) (h2 : vecEquiv v w) :
    vecEquiv u w := by
  induction u generalizing v w with
  | nil =>
    cases v with
    | nil =>
      cases w with
      | nil => trivial
      | cons _ _ => exact False.elim h2
    | cons _ _ => exact False.elim h1
  | cons a as ih =>
    cases v with
    | nil => exact False.elim h1
    | cons b bs =>
      cases w with
      | nil => exact False.elim h2
      | cons c cs => exact ⟨QRat.equiv_trans h1.1 h2.1, ih h1.2 h2.2⟩

theorem vecEquiv_length {u v : CostVec} (h : vecEquiv u v) : u.length = v.length := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => rfl
    | cons _ _ => exact False.elim h
  | cons _ as ih =>
    cases v with
    | nil => exact False.elim h
    | cons _ bs => simp only [List.length_cons, ih h.2]

theorem domLe_length {u v : CostVec} (h : domLe u v) : u.length = v.length := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => rfl
    | cons _ _ => exact False.elim h
  | cons _ as ih =>
    cases v with
    | nil => exact False.elim h
    | cons _ bs => simp only [List.length_cons, ih h.2]

theorem domLe_of_vecEquiv {u v : CostVec} (h : vecEquiv u v) : domLe u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => trivial
    | cons _ _ => exact False.elim h
  | cons _ as ih =>
    cases v with
    | nil => exact False.elim h
    | cons _ bs => exact ⟨QRatExt.le_of_equiv h.1, ih h.2⟩

theorem domLe_refl (u : CostVec) : domLe u u := by
  induction u with
  | nil => trivial
  | cons a as ih => exact ⟨QRat.le_refl a, ih⟩

theorem domLe_trans {u v w : CostVec} (huv : domLe u v) (hvw : domLe v w) : domLe u w := by
  induction u generalizing v w with
  | nil =>
    cases v with
    | nil =>
      cases w with
      | nil => trivial
      | cons _ _ => exact False.elim hvw
    | cons _ _ => exact False.elim huv
  | cons a as ih =>
    cases v with
    | nil => exact False.elim huv
    | cons b bs =>
      cases w with
      | nil => exact False.elim hvw
      | cons c cs => exact ⟨QRat.le_trans huv.1 hvw.1, ih huv.2 hvw.2⟩

theorem domLe_antisymm {u v : CostVec} (huv : domLe u v) (hvu : domLe v u) : vecEquiv u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => trivial
    | cons _ _ => exact False.elim huv
  | cons a as ih =>
    cases v with
    | nil => exact False.elim huv
    | cons b bs => exact ⟨QRat.le_antisymm huv.1 hvu.1, ih huv.2 hvu.2⟩

theorem domLe_iff_vecAt (u v : CostVec) :
    domLe u v ↔ u.length = v.length ∧ ∀ i, i < u.length → QRat.le (vecAt u i) (vecAt v i) := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil =>
      constructor
      · intro _; exact ⟨rfl, fun _ hi => False.elim (Nat.not_lt_zero _ hi)⟩
      · intro _; trivial
    | cons _ _ =>
      constructor
      · intro h; exact False.elim h
      · rintro ⟨hlen, _⟩; cases hlen
  | cons a as ih =>
    cases v with
    | nil =>
      constructor
      · intro h; exact False.elim h
      · rintro ⟨hlen, _⟩; cases hlen
    | cons b bs =>
      constructor
      · intro h
        rcases (ih bs).mp h.2 with ⟨hlen, hall⟩
        refine ⟨by simp only [List.length_cons, hlen], fun i hi => ?_⟩
        cases i with
        | zero => exact h.1
        | succ k => exact hall k (Nat.lt_of_succ_lt_succ hi)
      · rintro ⟨hlen, hall⟩
        have hlen' : as.length = bs.length := Nat.succ.inj hlen
        have ha : QRat.le a b := hall 0 (Nat.zero_lt_succ _)
        have hrest : domLe as bs :=
          (ih bs).mpr ⟨hlen', fun k hk => hall (k + 1) (Nat.succ_lt_succ hk)⟩
        exact ⟨ha, hrest⟩

theorem existsLt_iff_vecAt {u v : CostVec} (hlen : u.length = v.length) :
    existsLt u v ↔ ∃ i, i < u.length ∧ QRatExt.lt (vecAt u i) (vecAt v i) := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil =>
      constructor
      · intro h; exact False.elim h
      · rintro ⟨_, hi, _⟩; exact False.elim (Nat.not_lt_zero _ hi)
    | cons _ _ => cases hlen
  | cons a as ih =>
    cases v with
    | nil => cases hlen
    | cons b bs =>
      have hlen' : as.length = bs.length := Nat.succ.inj hlen
      constructor
      · intro h
        rcases h with hlt | hrest
        · exact ⟨0, Nat.zero_lt_succ _, hlt⟩
        · rcases (ih hlen').mp hrest with ⟨k, hk, hkl⟩
          exact ⟨k + 1, Nat.succ_lt_succ hk, hkl⟩
      · rintro ⟨i, hi, hlt⟩
        cases i with
        | zero => exact Or.inl hlt
        | succ k => exact Or.inr ((ih hlen').mpr ⟨k, Nat.lt_of_succ_lt_succ hi, hlt⟩)

theorem domStrict_iff_vecAt (u v : CostVec) :
    domStrict u v ↔ domLe u v ∧ ∃ i, i < u.length ∧ QRatExt.lt (vecAt u i) (vecAt v i) := by
  constructor
  · intro h
    exact ⟨h.1, (existsLt_iff_vecAt (domLe_length h.1)).mp h.2⟩
  · rintro ⟨hle, hex⟩
    exact ⟨hle, (existsLt_iff_vecAt (domLe_length hle)).mpr hex⟩

private theorem existsLt_irrefl (u : CostVec) : ¬ existsLt u u := by
  induction u with
  | nil => intro h; exact h
  | cons a as ih =>
    rintro (hlt | hrest)
    · exact QRatExt.lt_irrefl a hlt
    · exact ih hrest

theorem domStrict_irrefl (u : CostVec) : ¬ domStrict u u :=
  fun h => existsLt_irrefl u h.2

private theorem existsLt_of_domLe_existsLt {u v w : CostVec}
    (huv : domLe u v) (hvw : existsLt v w) : existsLt u w := by
  induction u generalizing v w with
  | nil =>
    cases v with
    | nil =>
      cases w with
      | nil => exact False.elim hvw
      | cons _ _ => exact False.elim hvw
    | cons _ _ => exact False.elim huv
  | cons a as ih =>
    cases v with
    | nil => exact False.elim huv
    | cons b bs =>
      cases w with
      | nil => exact False.elim hvw
      | cons c cs =>
        rcases hvw with hlt | hrest
        · exact Or.inl (QRatExt.lt_of_le_of_lt huv.1 hlt)
        · exact Or.inr (ih huv.2 hrest)

private theorem existsLt_of_existsLt_domLe {u v w : CostVec}
    (huv : existsLt u v) (hvw : domLe v w) : existsLt u w := by
  induction u generalizing v w with
  | nil =>
    cases v with
    | nil => exact False.elim huv
    | cons _ _ => exact False.elim huv
  | cons a as ih =>
    cases v with
    | nil => exact False.elim huv
    | cons b bs =>
      cases w with
      | nil => exact False.elim hvw
      | cons c cs =>
        rcases huv with hlt | hrest
        · exact Or.inl (QRatExt.lt_of_lt_of_le hlt hvw.1)
        · exact Or.inr (ih hrest hvw.2)

theorem domLe_domStrict_trans {u v w : CostVec} (huv : domLe u v) (hvw : domStrict v w) :
    domStrict u w :=
  ⟨domLe_trans huv hvw.1, existsLt_of_domLe_existsLt huv hvw.2⟩

theorem domStrict_domLe_trans {u v w : CostVec} (huv : domStrict u v) (hvw : domLe v w) :
    domStrict u w :=
  ⟨domLe_trans huv.1 hvw, existsLt_of_existsLt_domLe huv.2 hvw⟩

theorem domStrict_trans {u v w : CostVec} (huv : domStrict u v) (hvw : domStrict v w) :
    domStrict u w :=
  domStrict_domLe_trans huv hvw.1

theorem domStrict_asymm {u v : CostVec} (huv : domStrict u v) : ¬ domStrict v u :=
  fun hvu => domStrict_irrefl u (domStrict_trans huv hvu)

theorem vecEquiv_domLe_iff {u u' v v' : CostVec} (hu : vecEquiv u u') (hv : vecEquiv v v') :
    domLe u v ↔ domLe u' v' :=
  ⟨fun h => domLe_trans (domLe_of_vecEquiv (vecEquiv_symm hu))
      (domLe_trans h (domLe_of_vecEquiv hv)),
   fun h => domLe_trans (domLe_of_vecEquiv hu)
      (domLe_trans h (domLe_of_vecEquiv (vecEquiv_symm hv)))⟩

theorem vecEquiv_domStrict_iff {u u' v v' : CostVec} (hu : vecEquiv u u') (hv : vecEquiv v v') :
    domStrict u v ↔ domStrict u' v' :=
  ⟨fun h => domLe_domStrict_trans (domLe_of_vecEquiv (vecEquiv_symm hu))
      (domStrict_domLe_trans h (domLe_of_vecEquiv hv)),
   fun h => domLe_domStrict_trans (domLe_of_vecEquiv hu)
      (domStrict_domLe_trans h (domLe_of_vecEquiv (vecEquiv_symm hv)))⟩

theorem domLe_iff_domStrict_or_vecEquiv (u v : CostVec) :
    domLe u v ↔ domStrict u v ∨ vecEquiv u v := by
  constructor
  · induction u generalizing v with
    | nil =>
      cases v with
      | nil => intro _; exact Or.inr trivial
      | cons _ _ => intro h; exact False.elim h
    | cons a as ih =>
      cases v with
      | nil => intro h; exact False.elim h
      | cons b bs =>
        intro h
        rcases qRat_lt_or_eq_of_le h.1 with hlt | heq
        · exact Or.inl ⟨h, Or.inl hlt⟩
        · rcases ih bs h.2 with hds | hve
          · exact Or.inl ⟨h, Or.inr hds.2⟩
          · exact Or.inr ⟨heq, hve⟩
  · rintro (hds | hve)
    · exact hds.1
    · exact domLe_of_vecEquiv hve

theorem domStrict_not_vecEquiv {u v : CostVec} (h : domStrict u v) : ¬ vecEquiv u v := by
  intro heq
  exact domStrict_irrefl u ((vecEquiv_domStrict_iff (vecEquiv_refl u) heq).mpr h)

/-! ### Pareto Frontier Construction & Invariants -/

/-- Insert candidate `cand` into a Pareto frontier while preserving one representative
    per optimal cost class and evicting any previously stored plans strictly dominated
    by `cand`. -/
def pruneInsert {α : Type} (cand : α × CostVec) (frontier : List (α × CostVec)) :
    List (α × CostVec) :=
  if anyB (fun q => domLeB q.2 cand.2) frontier then
    frontier
  else
    cand :: filterB (fun q => !domStrictB cand.2 q.2) frontier

def paretoFrontierAux {α : Type} : List (α × CostVec) → List (α × CostVec) → List (α × CostVec)
  | [], frontier => frontier
  | c :: cs, frontier => paretoFrontierAux cs (pruneInsert c frontier)

def paretoFrontier {α : Type} (xs : List (α × CostVec)) : List (α × CostVec) :=
  paretoFrontierAux xs []

/-- Full frontier invariant relative to a set of explored candidates `seen`:
    subset, non-domination against all of `seen`, covering of all of `seen`, and
    pairwise cost-incomparability (strict antichain with unique cost classes). -/
structure FrontierInv {α : Type} (frontier seen : List (α × CostVec)) : Prop where
  subset : ∀ q, q ∈ frontier → q ∈ seen
  nondom : ∀ q, q ∈ frontier → ∀ x, x ∈ seen → ¬ domStrict x.2 q.2
  cover : ∀ x, x ∈ seen → ∃ q, q ∈ frontier ∧ domLe q.2 x.2
  uniqueCosts : List.Pairwise (fun a b => ¬ domLe a.2 b.2 ∧ ¬ domLe b.2 a.2) frontier

private theorem pairwise_filterB {α : Type} {R : α → α → Prop} {p : α → Bool}
    {xs : List α} (h : List.Pairwise R xs) : List.Pairwise R (filterB p xs) := by
  induction xs with
  | nil => exact .nil
  | cons a as ih =>
    cases h with
    | cons hhead htail =>
      unfold filterB
      cases p a with
      | true =>
        simp only [↓reduceIte]
        refine List.Pairwise.cons ?_ (ih htail)
        intro b hb
        exact hhead b ((mem_filterB_iff p as b).mp hb).1
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        exact ih htail

theorem pruneInsert_preserves_inv {α : Type} (cand : α × CostVec)
    (frontier seen : List (α × CostVec)) (hinv : FrontierInv frontier seen) :
    FrontierInv (pruneInsert cand frontier) (cand :: seen) := by
  unfold pruneInsert
  cases hany : anyB (fun q => domLeB q.2 cand.2) frontier with
  | true =>
    simp only [↓reduceIte]
    rcases (anyB_eq_true_iff _ _).mp hany with ⟨q0, hq0Mem, hq0LeB⟩
    have hq0Le : domLe q0.2 cand.2 := (domLeB_iff _ _).mp hq0LeB
    refine ⟨?_, ?_, ?_, hinv.uniqueCosts⟩
    · intro q hq; exact .tail _ (hinv.subset q hq)
    · intro q hq x hx
      cases hx with
      | head =>
        intro hdom
        have hq0DomQ : domStrict q0.2 q.2 := domLe_domStrict_trans hq0Le hdom
        exact hinv.nondom q hq q0 (hinv.subset q0 hq0Mem) hq0DomQ
      | tail _ hxs => exact hinv.nondom q hq x hxs
    · intro x hx
      cases hx with
      | head => exact ⟨q0, hq0Mem, hq0Le⟩
      | tail _ hxs => exact hinv.cover x hxs
  | false =>
    simp only [Bool.false_eq_true, ↓reduceIte]
    have hnoLe : ∀ q, q ∈ frontier → ¬ domLe q.2 cand.2 := by
      intro q hq hle
      have hf := (anyB_eq_false_iff _ _).mp hany q hq
      have ht := (domLeB_iff _ _).mpr hle
      rw [hf] at ht; cases ht
    refine ⟨?_, ?_, ?_, ?_⟩
    · intro q hq
      cases hq with
      | head => exact .head _
      | tail _ hflt =>
        exact .tail _ (hinv.subset q ((mem_filterB_iff _ _ _).mp hflt).1)
    · intro q hq x hx
      cases hq with
      | head =>
        cases hx with
        | head => exact domStrict_irrefl cand.2
        | tail _ hxs =>
          intro hdom
          rcases hinv.cover x hxs with ⟨r, hrMem, hrLe⟩
          exact hnoLe r hrMem (domLe_domStrict_trans hrLe hdom).1
      | tail _ hflt =>
        rcases (mem_filterB_iff _ _ _).mp hflt with ⟨hqMem, hnotDomB⟩
        cases hx with
        | head =>
          intro hdom
          have ht := (domStrictB_iff _ _).mpr hdom
          rw [ht] at hnotDomB; cases hnotDomB
        | tail _ hxs => exact hinv.nondom q hqMem x hxs
    · intro x hx
      cases hx with
      | head => exact ⟨cand, .head _, domLe_refl cand.2⟩
      | tail _ hxs =>
        rcases hinv.cover x hxs with ⟨r, hrMem, hrLe⟩
        cases hds : domStrictB cand.2 r.2 with
        | true =>
          have hdom : domStrict cand.2 r.2 := (domStrictB_iff _ _).mp hds
          exact ⟨cand, .head _, domLe_trans hdom.1 hrLe⟩
        | false =>
          have hrKeep : r ∈ filterB (fun q => !domStrictB cand.2 q.2) frontier :=
            (mem_filterB_iff _ _ _).mpr ⟨hrMem, by simp [hds]⟩
          exact ⟨r, .tail _ hrKeep, hrLe⟩
    · refine List.Pairwise.cons ?_ (pairwise_filterB hinv.uniqueCosts)
      intro q hqFlt
      rcases (mem_filterB_iff _ _ _).mp hqFlt with ⟨hqMem, hnotDomB⟩
      have hqNotLeCand : ¬ domLe q.2 cand.2 := hnoLe q hqMem
      have hcandNotLeQ : ¬ domLe cand.2 q.2 := by
        intro hle
        rcases (domLe_iff_domStrict_or_vecEquiv cand.2 q.2).mp hle with hds | hve
        · have ht := (domStrictB_iff _ _).mpr hds
          rw [ht] at hnotDomB; cases hnotDomB
        · exact hqNotLeCand (domLe_of_vecEquiv (vecEquiv_symm hve))
      exact ⟨hcandNotLeQ, hqNotLeCand⟩

private theorem frontierInv_empty {α : Type} : FrontierInv (α := α) [] [] := by
  refine ⟨?_, ?_, ?_, .nil⟩
  · intro _ h; cases h
  · intro _ h; cases h
  · intro _ h; cases h

private theorem frontierInv_seen_ext {α : Type} {f s1 s2 : List (α × CostVec)}
    (hinv : FrontierInv f s1) (heq : ∀ x, x ∈ s1 ↔ x ∈ s2) : FrontierInv f s2 :=
  ⟨fun q hq => (heq q).mp (hinv.subset q hq),
   fun q hq x hx => hinv.nondom q hq x ((heq x).mpr hx),
   fun x hx => hinv.cover x ((heq x).mpr hx),
   hinv.uniqueCosts⟩

private theorem paretoFrontierAux_inv {α : Type} (xs frontier seen : List (α × CostVec))
    (hinv : FrontierInv frontier seen) :
    FrontierInv (paretoFrontierAux xs frontier) (xs ++ seen) := by
  induction xs generalizing frontier seen with
  | nil => exact hinv
  | cons c cs ih =>
    unfold paretoFrontierAux
    have hstep := pruneInsert_preserves_inv c frontier seen hinv
    have hrest := ih (pruneInsert c frontier) (c :: seen) hstep
    refine frontierInv_seen_ext hrest (fun x => ?_)
    constructor
    · intro hx
      rcases List.mem_append.mp hx with hcs | hcseen
      · exact List.mem_cons_of_mem c (List.mem_append_left seen hcs)
      · cases hcseen with
        | head => exact .head _
        | tail _ hs => exact List.mem_cons_of_mem c (List.mem_append_right cs hs)
    · intro hx
      cases hx with
      | head => exact List.mem_append_right cs (.head _)
      | tail _ htail =>
        rcases List.mem_append.mp htail with hcs | hs
        · exact List.mem_append_left (c :: seen) hcs
        · exact List.mem_append_right cs (.tail _ hs)

theorem paretoFrontier_inv {α : Type} (xs : List (α × CostVec)) :
    FrontierInv (paretoFrontier xs) xs := by
  have h := paretoFrontierAux_inv xs [] [] frontierInv_empty
  exact frontierInv_seen_ext h (fun x => by simp)

theorem paretoFrontier_sound {α : Type} (xs : List (α × CostVec)) :
    ∀ p, p ∈ paretoFrontier xs → p ∈ xs ∧ ∀ q, q ∈ xs → ¬ domStrict q.2 p.2 := by
  have hinv := paretoFrontier_inv xs
  intro p hp
  exact ⟨hinv.subset p hp, hinv.nondom p hp⟩

theorem paretoFrontier_complete {α : Type} (xs : List (α × CostVec)) :
    ∀ p, p ∈ xs →
      (∃ q, q ∈ paretoFrontier xs ∧ vecEquiv q.2 p.2) ∨
      (∃ q, q ∈ paretoFrontier xs ∧ domStrict q.2 p.2) := by
  have hinv := paretoFrontier_inv xs
  intro p hp
  rcases hinv.cover p hp with ⟨q, hqMem, hqLe⟩
  rcases (domLe_iff_domStrict_or_vecEquiv q.2 p.2).mp hqLe with hds | hve
  · exact Or.inr ⟨q, hqMem, hds⟩
  · exact Or.inl ⟨q, hqMem, hve⟩

theorem paretoFrontier_antichain {α : Type} (xs : List (α × CostVec)) :
    ∀ a, a ∈ paretoFrontier xs → ∀ b, b ∈ paretoFrontier xs → ¬ domStrict a.2 b.2 := by
  have hinv := paretoFrontier_inv xs
  intro a ha b hb
  exact hinv.nondom b hb a (hinv.subset a ha)

theorem paretoFrontier_unique_costs {α : Type} (xs : List (α × CostVec)) :
    List.Pairwise (fun a b => ¬ domLe a.2 b.2 ∧ ¬ domLe b.2 a.2) (paretoFrontier xs) :=
  (paretoFrontier_inv xs).uniqueCosts

theorem paretoFrontier_nonempty {α : Type} {xs : List (α × CostVec)} (hne : xs ≠ []) :
    paretoFrontier xs ≠ [] := by
  cases xs with
  | nil => exact False.elim (hne rfl)
  | cons x rest =>
    intro hempty
    rcases (paretoFrontier_inv (x :: rest)).cover x (.head _) with ⟨q, hq, _⟩
    rw [hempty] at hq
    cases hq

/-! ### Multi-Objective Branch-and-Bound Pruning & Tree Search -/

/-- Branch-and-bound search tree where internal nodes carry a componentwise lower bound
    `lb` on all completions in their child subtrees. -/
inductive BBTree (α : Type) where
  | leaf (cand : α × CostVec)
  | branch (lb : CostVec) (children : List (BBTree α))

mutual
  def bbLeaves {α : Type} : BBTree α → List (α × CostVec)
    | .leaf c => [c]
    | .branch _ cs => bbLeavesList cs

  def bbLeavesList {α : Type} : List (BBTree α) → List (α × CostVec)
    | [] => []
    | t :: ts => bbLeaves t ++ bbLeavesList ts
end

-- Admissibility: every internal node's `lb` componentwise lower-bounds every completion
-- reachable in its subtree.
mutual
  def Admissible {α : Type} : BBTree α → Prop
    | .leaf _ => True
    | .branch lb cs =>
      (∀ c, c ∈ bbLeavesList cs → domLe lb c.2) ∧ AdmissibleList cs

  def AdmissibleList {α : Type} : List (BBTree α) → Prop
    | [] => True
    | t :: ts => Admissible t ∧ AdmissibleList ts
end

def canPruneNode {α : Type} (frontier : List (α × CostVec)) (lb : CostVec) : Bool :=
  anyB (fun q => domStrictB q.2 lb) frontier

mutual
  def bbSearch {α : Type} : BBTree α → List (α × CostVec) → List (α × CostVec)
    | .leaf c, frontier => pruneInsert c frontier
    | .branch lb cs, frontier =>
      if canPruneNode frontier lb then
        frontier
      else
        bbSearchList cs frontier

  def bbSearchList {α : Type} : List (BBTree α) → List (α × CostVec) → List (α × CostVec)
    | [], frontier => frontier
    | t :: ts, frontier => bbSearchList ts (bbSearch t frontier)
end

/-- Node-level branch-and-bound pruning soundness: if `lb` lower-bounds every completion
    in `subtree` and an incumbent `q` strictly dominates `lb`, then `q` strictly dominates
    EVERY completion in `subtree` (so no completion in `subtree` can be Pareto-optimal). -/
theorem paretoBranchBound_prune_sound {α : Type} (lb : CostVec)
    (subtree : List (α × CostVec)) (q : α × CostVec)
    (hadm : ∀ c, c ∈ subtree → domLe lb c.2)
    (hdom : domStrict q.2 lb) :
    ∀ c, c ∈ subtree → domStrict q.2 c.2 := by
  intro c hc
  exact domStrict_domLe_trans hdom (hadm c hc)

theorem canPruneNode_sound {α : Type} (lb : CostVec)
    (subtree frontier : List (α × CostVec))
    (hadm : ∀ c, c ∈ subtree → domLe lb c.2)
    (hprune : canPruneNode frontier lb = true) :
    ∃ q, q ∈ frontier ∧ ∀ c, c ∈ subtree → domStrict q.2 c.2 := by
  rcases (anyB_eq_true_iff _ _).mp hprune with ⟨q, hqMem, hqDomB⟩
  exact ⟨q, hqMem, paretoBranchBound_prune_sound lb subtree q hadm ((domStrictB_iff _ _).mp hqDomB)⟩

mutual
  theorem bbSearch_inv {α : Type} :
      ∀ (t : BBTree α) (frontier seen : List (α × CostVec)),
        Admissible t → FrontierInv frontier seen →
        FrontierInv (bbSearch t frontier) (bbLeaves t ++ seen)
    | .leaf c, frontier, seen, _, hinv =>
      pruneInsert_preserves_inv c frontier seen hinv
    | .branch lb cs, frontier, seen, hadm, hinv => by
      unfold bbSearch bbLeaves
      cases hpr : canPruneNode frontier lb with
      | true =>
        simp only [↓reduceIte]
        rcases canPruneNode_sound lb (bbLeavesList cs) frontier hadm.1 hpr with
          ⟨q0, hq0Mem, hq0DomAll⟩
        refine ⟨?_, ?_, ?_, hinv.uniqueCosts⟩
        · intro q hq
          exact List.mem_append_right (bbLeavesList cs) (hinv.subset q hq)
        · intro q hq x hx
          rcases List.mem_append.mp hx with hsub | hseen
          · intro hdom
            have hq0DomQ : domStrict q0.2 q.2 := domStrict_trans (hq0DomAll x hsub) hdom
            exact hinv.nondom q hq q0 (hinv.subset q0 hq0Mem) hq0DomQ
          · exact hinv.nondom q hq x hseen
        · intro x hx
          rcases List.mem_append.mp hx with hsub | hseen
          · exact ⟨q0, hq0Mem, (hq0DomAll x hsub).1⟩
          · exact hinv.cover x hseen
      | false =>
        simp only [Bool.false_eq_true, ↓reduceIte]
        exact bbSearchList_inv cs frontier seen hadm.2 hinv

  theorem bbSearchList_inv {α : Type} :
      ∀ (ts : List (BBTree α)) (frontier seen : List (α × CostVec)),
        AdmissibleList ts → FrontierInv frontier seen →
        FrontierInv (bbSearchList ts frontier) (bbLeavesList ts ++ seen)
    | [], frontier, seen, _, hinv => hinv
    | t :: ts, frontier, seen, hadm, hinv => by
      unfold bbSearchList bbLeavesList
      have h1 := bbSearch_inv t frontier seen hadm.1 hinv
      have h2 := bbSearchList_inv ts (bbSearch t frontier) (bbLeaves t ++ seen) hadm.2 h1
      refine frontierInv_seen_ext h2 (fun x => ?_)
      constructor
      · intro hx
        rcases List.mem_append.mp hx with hts | hts2
        · exact List.mem_append_left seen (List.mem_append_right (bbLeaves t) hts)
        · rcases List.mem_append.mp hts2 with ht | hs
          · exact List.mem_append_left seen (List.mem_append_left (bbLeavesList ts) ht)
          · exact List.mem_append_right _ hs
      · intro hx
        rcases List.mem_append.mp hx with hboth | hs
        · rcases List.mem_append.mp hboth with ht | hts
          · exact List.mem_append_right (bbLeavesList ts) (List.mem_append_left seen ht)
          · exact List.mem_append_left (bbLeaves t ++ seen) hts
        · exact List.mem_append_right (bbLeavesList ts) (List.mem_append_right (bbLeaves t) hs)
end

/-- End-to-end Branch-and-Bound Pareto optimality: starting from an empty frontier on an
    admissible tree `t`, `bbSearch t []` computes a sound, complete, strict-antichain
    Pareto frontier over ALL leaves of `t` (including every pruned subtree). -/
theorem bbSearch_sound_complete {α : Type} (t : BBTree α) (hadm : Admissible t) :
    FrontierInv (bbSearch t []) (bbLeaves t) := by
  have h := bbSearch_inv t [] [] hadm frontierInv_empty
  exact frontierInv_seen_ext h (fun x => by simp)

/-! ## 2. Hard-Budget Filtering & Lexicographic Portfolio Selection -/

/-- Hard upper-bound budget constraint: `v` stays within componentwise budget `caps`. -/
def withinBudget (caps v : CostVec) : Prop :=
  domLe v caps

def withinBudgetB (caps v : CostVec) : Bool :=
  domLeB v caps

theorem withinBudgetB_iff (caps v : CostVec) :
    withinBudgetB caps v = true ↔ withinBudget caps v :=
  domLeB_iff v caps

def filterBudget {α : Type} (caps : CostVec) (xs : List (α × CostVec)) : List (α × CostVec) :=
  filterB (fun p => withinBudgetB caps p.2) xs

theorem mem_filterBudget_iff {α : Type} (caps : CostVec) (xs : List (α × CostVec))
    (p : α × CostVec) :
    p ∈ filterBudget caps xs ↔ p ∈ xs ∧ withinBudget caps p.2 := by
  unfold filterBudget
  rw [mem_filterB_iff, withinBudgetB_iff]

/-- Downward closure of budget caps under dominance: any plan dominating a budget-feasible
    plan is also budget-feasible. -/
theorem withinBudget_downward_closed {caps u v : CostVec}
    (hdom : domLe u v) (hbud : withinBudget caps v) : withinBudget caps u :=
  domLe_trans hdom hbud

/-- Global Pareto optimality is preserved when restricting to budget-feasible plans. -/
theorem withinBudget_preserves_pareto_optimal {α : Type} (caps : CostVec)
    (xs : List (α × CostVec)) (p : α × CostVec)
    (hmem : p ∈ xs) (hbud : withinBudget caps p.2)
    (hopt : ∀ q, q ∈ xs → ¬ domStrict q.2 p.2) :
    p ∈ filterBudget caps xs ∧ ∀ q, q ∈ filterBudget caps xs → ¬ domStrict q.2 p.2 := by
  refine ⟨(mem_filterBudget_iff caps xs p).mpr ⟨hmem, hbud⟩, ?_⟩
  intro q hq
  exact hopt q ((mem_filterBudget_iff caps xs q).mp hq).1

/-- Exact budget-Pareto equivalence: for any budget-feasible candidate `p`, Pareto optimality
    within the feasible subset is EQUIVALENT to global Pareto optimality across all of `xs`. -/
theorem withinBudget_pareto_iff {α : Type} (caps : CostVec) (xs : List (α × CostVec))
    (p : α × CostVec) (hp : p ∈ filterBudget caps xs) :
    (∀ q, q ∈ filterBudget caps xs → ¬ domStrict q.2 p.2) ↔
    (∀ q, q ∈ xs → ¬ domStrict q.2 p.2) := by
  rcases (mem_filterBudget_iff caps xs p).mp hp with ⟨_, hpBud⟩
  constructor
  · intro hlocal q hq hdom
    have hqBud : withinBudget caps q.2 := withinBudget_downward_closed hdom.1 hpBud
    exact hlocal q ((mem_filterBudget_iff caps xs q).mpr ⟨hq, hqBud⟩) hdom
  · intro hglobal q hq
    exact hglobal q ((mem_filterBudget_iff caps xs q).mp hq).1

/-- Commutation of hard-budget filtering and Pareto frontier computation: filtering the
    precomputed global Pareto frontier by `caps` yields a sound, complete, strict-antichain
    Pareto frontier for the budget-feasible subset `filterBudget caps xs`. -/
theorem filterBudget_paretoFrontier_sound_complete {α : Type} (caps : CostVec)
    (xs : List (α × CostVec)) :
    FrontierInv (filterBudget caps (paretoFrontier xs)) (filterBudget caps xs) := by
  have hinv := paretoFrontier_inv xs
  refine ⟨?_, ?_, ?_, pairwise_filterB hinv.uniqueCosts⟩
  · intro q hq
    rcases (mem_filterBudget_iff caps (paretoFrontier xs) q).mp hq with ⟨hqF, hqBud⟩
    exact (mem_filterBudget_iff caps xs q).mpr ⟨hinv.subset q hqF, hqBud⟩
  · intro q hq x hx
    have hqF := ((mem_filterBudget_iff caps (paretoFrontier xs) q).mp hq).1
    have hxS := ((mem_filterBudget_iff caps xs x).mp hx).1
    exact hinv.nondom q hqF x hxS
  · intro x hx
    rcases (mem_filterBudget_iff caps xs x).mp hx with ⟨hxS, hxBud⟩
    rcases hinv.cover x hxS with ⟨q, hqF, hqLe⟩
    have hqBud : withinBudget caps q.2 := withinBudget_downward_closed hqLe hxBud
    exact ⟨q, (mem_filterBudget_iff caps (paretoFrontier xs) q).mpr ⟨hqF, hqBud⟩, hqLe⟩

/-! ### Lexicographic Preference Order & Selection -/

def lexLt : CostVec → CostVec → Prop
  | [], [] => False
  | a :: as, b :: bs => QRatExt.lt a b ∨ (QRat.equiv a b ∧ lexLt as bs)
  | _, _ => False

def lexLtB : CostVec → CostVec → Bool
  | [], [] => false
  | a :: as, b :: bs => QRatExt.ltB a b || (QRat.eqB a b && lexLtB as bs)
  | _, _ => false

def lexLe (u v : CostVec) : Prop :=
  lexLt u v ∨ vecEquiv u v

def lexLeB (u v : CostVec) : Bool :=
  lexLtB u v || vecEquivB u v

theorem lexLtB_iff (u v : CostVec) : lexLtB u v = true ↔ lexLt u v := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons _ _ => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
  | cons a as ih =>
    cases v with
    | nil => exact ⟨fun h => Bool.noConfusion h, fun h => False.elim h⟩
    | cons b bs =>
      unfold lexLtB lexLt
      simp only [Bool.or_eq_true, Bool.and_eq_true, QRatExt.ltB_iff, QRat.eqB_iff, ih bs]

theorem lexLeB_iff (u v : CostVec) : lexLeB u v = true ↔ lexLe u v := by
  unfold lexLeB lexLe
  simp only [Bool.or_eq_true, lexLtB_iff, vecEquivB_iff]

theorem lexLt_irrefl (u : CostVec) : ¬ lexLt u u := by
  induction u with
  | nil => intro h; exact h
  | cons a as ih =>
    rintro (hlt | ⟨_, hrest⟩)
    · exact QRatExt.lt_irrefl a hlt
    · exact ih hrest

theorem lexLt_trans {u v w : CostVec} (huv : lexLt u v) (hvw : lexLt v w) : lexLt u w := by
  induction u generalizing v w with
  | nil =>
    cases v with
    | nil => exact False.elim huv
    | cons _ _ => exact False.elim huv
  | cons a as ih =>
    cases v with
    | nil => exact False.elim huv
    | cons b bs =>
      cases w with
      | nil => exact False.elim hvw
      | cons c cs =>
        rcases huv with hlt1 | ⟨heq1, hrest1⟩ <;> rcases hvw with hlt2 | ⟨heq2, hrest2⟩
        · exact Or.inl (qRat_lt_trans hlt1 hlt2)
        · exact Or.inl (QRatExt.lt_of_lt_of_le hlt1 (QRatExt.le_of_equiv heq2))
        · exact Or.inl (QRatExt.lt_of_le_of_lt (QRatExt.le_of_equiv heq1) hlt2)
        · exact Or.inr ⟨QRat.equiv_trans heq1 heq2, ih hrest1 hrest2⟩

theorem lexLt_asymm {u v : CostVec} (huv : lexLt u v) : ¬ lexLt v u :=
  fun hvu => lexLt_irrefl u (lexLt_trans huv hvu)

theorem vecEquiv_lexLt_iff {u u' v v' : CostVec} (hu : vecEquiv u u') (hv : vecEquiv v v') :
    lexLt u v ↔ lexLt u' v' := by
  induction u generalizing u' v v' with
  | nil =>
    cases u' with
    | nil =>
      cases v with
      | nil =>
        cases v' with
        | nil => exact Iff.rfl
        | cons _ _ => exact False.elim hv
      | cons _ _ =>
        cases v' with
        | nil => exact False.elim hv
        | cons _ _ => exact Iff.rfl
    | cons _ _ => exact False.elim hu
  | cons a as ih =>
    cases u' with
    | nil => exact False.elim hu
    | cons a' as' =>
      cases v with
      | nil =>
        cases v' with
        | nil => exact Iff.rfl
        | cons _ _ => exact False.elim hv
      | cons b bs =>
        cases v' with
        | nil => exact False.elim hv
        | cons b' bs' =>
          unfold lexLt
          have hltIff := QRatExt.equiv_lt_iff hu.1 hv.1
          have heqIff : QRat.equiv a b ↔ QRat.equiv a' b' :=
            ⟨fun h => QRat.equiv_trans (QRat.equiv_symm hu.1) (QRat.equiv_trans h hv.1),
             fun h => QRat.equiv_trans hu.1 (QRat.equiv_trans h (QRat.equiv_symm hv.1))⟩
          have hrestIff := ih hu.2 hv.2
          constructor
          · rintro (hlt | ⟨heq, hrest⟩)
            · exact Or.inl (hltIff.mp hlt)
            · exact Or.inr ⟨heqIff.mp heq, hrestIff.mp hrest⟩
          · rintro (hlt | ⟨heq, hrest⟩)
            · exact Or.inl (hltIff.mpr hlt)
            · exact Or.inr ⟨heqIff.mpr heq, hrestIff.mpr hrest⟩

theorem lexLe_refl (u : CostVec) : lexLe u u :=
  Or.inr (vecEquiv_refl u)

theorem lexLe_trans {u v w : CostVec} (huv : lexLe u v) (hvw : lexLe v w) : lexLe u w := by
  rcases huv with hlt1 | heq1 <;> rcases hvw with hlt2 | heq2
  · exact Or.inl (lexLt_trans hlt1 hlt2)
  · exact Or.inl ((vecEquiv_lexLt_iff (vecEquiv_refl u) heq2).mp hlt1)
  · exact Or.inl ((vecEquiv_lexLt_iff (vecEquiv_symm heq1) (vecEquiv_refl w)).mp hlt2)
  · exact Or.inr (vecEquiv_trans heq1 heq2)

theorem lexLe_total {u v : CostVec} (hlen : u.length = v.length) :
    lexLe u v ∨ lexLe v u := by
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact Or.inl (Or.inr trivial)
    | cons _ _ => cases hlen
  | cons a as ih =>
    cases v with
    | nil => cases hlen
    | cons b bs =>
      have hlen' : as.length = bs.length := Nat.succ.inj hlen
      rcases qRat_lt_or_ge a b with hab | hba
      · exact Or.inl (Or.inl (Or.inl hab))
      · rcases qRat_lt_or_eq_of_le hba with hbaLt | hbaEq
        · exact Or.inr (Or.inl (Or.inl hbaLt))
        · rcases ih hlen' with h1 | h2
          · rcases h1 with hlt | heq
            · exact Or.inl (Or.inl (Or.inr ⟨QRat.equiv_symm hbaEq, hlt⟩))
            · exact Or.inl (Or.inr ⟨QRat.equiv_symm hbaEq, heq⟩)
          · rcases h2 with hlt | heq
            · exact Or.inr (Or.inl (Or.inr ⟨hbaEq, hlt⟩))
            · exact Or.inr (Or.inr ⟨hbaEq, heq⟩)

/-- Strict Pareto dominance strictly implies lexicographic preference. -/
theorem lexLt_of_domStrict {u v : CostVec} (h : domStrict u v) : lexLt u v := by
  rcases h with ⟨hle, hex⟩
  induction u generalizing v with
  | nil =>
    cases v with
    | nil => exact False.elim hex
    | cons _ _ => exact False.elim hle
  | cons a as ih =>
    cases v with
    | nil => exact False.elim hle
    | cons b bs =>
      rcases qRat_lt_or_eq_of_le hle.1 with hlt | heq
      · exact Or.inl hlt
      · rcases hex with hltHead | hexTail
        · exact False.elim (qRat_not_lt_of_equiv heq hltHead)
        · exact Or.inr ⟨heq, ih hle.2 hexTail⟩

theorem lexLe_of_domLe {u v : CostVec} (h : domLe u v) : lexLe u v := by
  rcases (domLe_iff_domStrict_or_vecEquiv u v).mp h with hds | hve
  · exact Or.inl (lexLt_of_domStrict hds)
  · exact Or.inr hve

/-- Any lexicographic minimizer of a feasible set is ALWAYS Pareto-optimal. -/
theorem lexMin_is_pareto_optimal {α : Type} (feasible : List (α × CostVec)) (p : α × CostVec)
    (hmin : ∀ q, q ∈ feasible → lexLe p.2 q.2) :
    ∀ q, q ∈ feasible → ¬ domStrict q.2 p.2 := by
  intro q hq hdom
  have hqLtP : lexLt q.2 p.2 := lexLt_of_domStrict hdom
  rcases hmin q hq with hpLtQ | hpEqQ
  · exact lexLt_asymm hqLtP hpLtQ
  · exact lexLt_irrefl p.2 ((vecEquiv_lexLt_iff (vecEquiv_symm hpEqQ) (vecEquiv_refl p.2)).mp hqLtP)

def lexSelectAux {α : Type} (best : α × CostVec) : List (α × CostVec) → α × CostVec
  | [] => best
  | cand :: rest =>
    if lexLtB cand.2 best.2 then lexSelectAux cand rest else lexSelectAux best rest

def lexSelect {α : Type} : List (α × CostVec) → Option (α × CostVec)
  | [] => none
  | x :: rest => some (lexSelectAux x rest)

private theorem lexSelectAux_mem {α : Type} (best : α × CostVec) (rest : List (α × CostVec)) :
    lexSelectAux best rest ∈ best :: rest := by
  induction rest generalizing best with
  | nil => exact .head _
  | cons cand tl ih =>
    unfold lexSelectAux
    cases lexLtB cand.2 best.2 with
    | true =>
      simp only [↓reduceIte]
      exact .tail _ (ih cand)
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      rcases List.mem_cons.mp (ih best) with heq | hm
      · rw [heq]; exact .head _
      · exact .tail _ (.tail _ hm)

private theorem lexSelectAux_min {α : Type} (d : Nat) (best : α × CostVec)
    (rest : List (α × CostVec))
    (hbestLen : best.2.length = d)
    (hrestLen : ∀ q, q ∈ rest → q.2.length = d) :
    (lexSelectAux best rest).2.length = d ∧
    ∀ q, q ∈ best :: rest → lexLe (lexSelectAux best rest).2 q.2 := by
  induction rest generalizing best with
  | nil =>
    refine ⟨hbestLen, fun q hq => ?_⟩
    cases hq with
    | head => exact lexLe_refl best.2
    | tail _ hm => cases hm
  | cons cand tl ih =>
    have hcandLen : cand.2.length = d := hrestLen cand (.head _)
    have htlLen : ∀ q, q ∈ tl → q.2.length = d := fun q hq => hrestLen q (.tail _ hq)
    unfold lexSelectAux
    cases hcmp : lexLtB cand.2 best.2 with
    | true =>
      simp only [↓reduceIte]
      have hcandLtBest : lexLt cand.2 best.2 := (lexLtB_iff _ _).mp hcmp
      rcases ih cand hcandLen htlLen with ⟨hlenRes, hminRes⟩
      refine ⟨hlenRes, fun q hq => ?_⟩
      cases hq with
      | head => exact lexLe_trans (hminRes cand (.head _)) (Or.inl hcandLtBest)
      | tail _ hm => exact hminRes q hm
    | false =>
      simp only [Bool.false_eq_true, ↓reduceIte]
      have hbestLeCand : lexLe best.2 cand.2 := by
        rcases lexLe_total (hcandLen.trans hbestLen.symm) with hcb | hbc
        · rcases hcb with hlt | heq
          · have ht := (lexLtB_iff _ _).mpr hlt
            rw [hcmp] at ht; cases ht
          · exact Or.inr (vecEquiv_symm heq)
        · exact hbc
      rcases ih best hbestLen htlLen with ⟨hlenRes, hminRes⟩
      refine ⟨hlenRes, fun q hq => ?_⟩
      cases hq with
      | head => exact hminRes best (.head _)
      | tail _ hm =>
        cases hm with
        | head => exact lexLe_trans (hminRes best (.head _)) hbestLeCand
        | tail _ htl => exact hminRes q (.tail _ htl)

theorem lexSelect_mem {α : Type} {xs : List (α × CostVec)} {p : α × CostVec}
    (hsel : lexSelect xs = some p) : p ∈ xs := by
  cases xs with
  | nil => cases hsel
  | cons x rest =>
    cases hsel
    exact lexSelectAux_mem x rest

theorem lexSelect_is_pareto_optimal {α : Type} (d : Nat) (xs : List (α × CostVec))
    (p : α × CostVec)
    (hdim : ∀ q, q ∈ xs → q.2.length = d)
    (hsel : lexSelect xs = some p) :
    p ∈ xs ∧ (∀ q, q ∈ xs → lexLe p.2 q.2) ∧ (∀ q, q ∈ xs → ¬ domStrict q.2 p.2) := by
  cases xs with
  | nil => cases hsel
  | cons x rest =>
    cases hsel
    have hxLen := hdim x (.head _)
    have hrestLen : ∀ q, q ∈ rest → q.2.length = d := fun q hq => hdim q (.tail _ hq)
    have hmin := (lexSelectAux_min d x rest hxLen hrestLen).2
    exact ⟨lexSelectAux_mem x rest, hmin, lexMin_is_pareto_optimal (x :: rest) _ hmin⟩

/-- Full portfolio selector: compute Pareto frontier, apply hard budget caps, and pick
    the lexicographic preference minimizer. -/
def budgetLexSelect {α : Type} (caps : CostVec) (xs : List (α × CostVec)) :
    Option (α × CostVec) :=
  lexSelect (filterBudget caps (paretoFrontier xs))

theorem budgetLexSelect_sound_optimal {α : Type} (d : Nat) (caps : CostVec)
    (xs : List (α × CostVec)) (p : α × CostVec)
    (hdim : ∀ q, q ∈ xs → q.2.length = d)
    (hsel : budgetLexSelect caps xs = some p) :
    p ∈ xs ∧
    withinBudget caps p.2 ∧
    (∀ q, q ∈ xs → ¬ domStrict q.2 p.2) ∧
    (∀ q, q ∈ filterBudget caps xs → lexLe p.2 q.2) := by
  have hbfInv := filterBudget_paretoFrontier_sound_complete caps xs
  have hdimBF : ∀ q, q ∈ filterBudget caps (paretoFrontier xs) → q.2.length = d := by
    intro q hq
    exact hdim q ((mem_filterBudget_iff caps xs q).mp (hbfInv.subset q hq)).1
  rcases lexSelect_is_pareto_optimal d (filterBudget caps (paretoFrontier xs)) p hdimBF hsel with
    ⟨hpMemBF, hpLexBF, _⟩
  have hpMemFeas : p ∈ filterBudget caps xs := hbfInv.subset p hpMemBF
  rcases (mem_filterBudget_iff caps xs p).mp hpMemFeas with ⟨hpMemXs, hpBud⟩
  have hpGlobalOpt : ∀ q, q ∈ xs → ¬ domStrict q.2 p.2 :=
    (withinBudget_pareto_iff caps xs p hpMemFeas).mp (hbfInv.nondom p hpMemBF)
  have hpLexAll : ∀ q, q ∈ filterBudget caps xs → lexLe p.2 q.2 := by
    intro q hq
    rcases hbfInv.cover q hq with ⟨r, hrMemBF, hrLeQ⟩
    exact lexLe_trans (hpLexBF r hrMemBF) (lexLe_of_domLe hrLeQ)
  exact ⟨hpMemXs, hpBud, hpGlobalOpt, hpLexAll⟩

/-! ## 3. Certified Exact-Q OMT Optimality Duality & Pareto Scalarization -/

def vecToAssign (xs : List QRat) : Nat → QRat :=
  fun i => vecAt xs i

def ratDot : List QRat → List QRat → QRat
  | [], _ => QRatExt.zero
  | _, [] => QRatExt.zero
  | a :: as, b :: bs => QRat.add (QRat.mul a b) (ratDot as bs)

private theorem evalRatLin_shift (obj : List QRat) (f : Nat → QRat) (k : Nat) :
    evalRatLin obj (fun i => f (i + 1)) k = evalRatLin obj f (k + 1) := by
  induction obj generalizing k with
  | nil => rfl
  | cons c cs ih =>
    simp only [evalRatLin, ih (k + 1)]

private theorem evalRatLin_zero_assign (obj : List QRat) (k : Nat) :
    QRat.equiv (evalRatLin obj (fun _ => QRatExt.zero) k) QRatExt.zero := by
  induction obj generalizing k with
  | nil => exact QRat.equiv_refl _
  | cons c cs ih =>
    simp only [evalRatLin]
    exact QRat.equiv_trans
      (QRatExt.add_equiv_congr (QRatExt.mul_zero c) (ih (k + 1)))
      (QRat.add_zero _)

theorem evalRatLin_vecToAssign (obj xs : List QRat) :
    QRat.equiv (evalRatLin obj (vecToAssign xs) 0) (ratDot obj xs) := by
  induction obj generalizing xs with
  | nil =>
    simp only [evalRatLin, ratDot]
    exact QRat.equiv_refl _
  | cons c cs ih =>
    cases xs with
    | nil =>
      simp only [evalRatLin, ratDot, vecToAssign, vecAt]
      exact QRat.equiv_trans
        (QRatExt.add_equiv_congr (QRatExt.mul_zero c) (evalRatLin_zero_assign cs 1))
        (QRat.add_zero _)
    | cons v vs =>
      simp only [evalRatLin, ratDot]
      have hTailEq : evalRatLin cs (vecToAssign (v :: vs)) 1 =
          evalRatLin cs (vecToAssign vs) 0 := by
        have hs := evalRatLin_shift cs (vecToAssign (v :: vs)) 0
        exact hs.symm
      rw [hTailEq]
      exact QRatExt.add_equiv_congr (QRat.equiv_refl _) (ih vs)

def checkRatIneq (x : List QRat) (q : RatLinIneq) : Bool :=
  let lhs := ratDot q.coeffs x
  if q.strict then QRatExt.ltB lhs q.rhs else QRat.leB lhs q.rhs

def checkRatSys (x : List QRat) (sys : List RatLinIneq) : Bool :=
  allB (checkRatIneq x) sys

theorem checkRatIneq_iff (x : List QRat) (q : RatLinIneq) :
    checkRatIneq x q = true ↔ SatRatIneq (vecToAssign x) q := by
  unfold checkRatIneq SatRatIneq
  have heq := evalRatLin_vecToAssign q.coeffs x
  cases hs : q.strict with
  | true =>
    simp only [↓reduceIte, QRatExt.ltB_iff]
    exact (QRatExt.equiv_lt_iff heq (QRat.equiv_refl q.rhs)).symm
  | false =>
    simp only [Bool.false_eq_true, ↓reduceIte, QRat.leB_iff]
    exact (QRatExt.equiv_le_iff heq (QRat.equiv_refl q.rhs)).symm

theorem checkRatSys_iff (x : List QRat) (sys : List RatLinIneq) :
    checkRatSys x sys = true ↔ SatRatSys (vecToAssign x) sys := by
  unfold checkRatSys SatRatSys
  rw [allB_eq_true_iff]
  constructor
  · intro hall q hq
    exact (checkRatIneq_iff x q).mp (hall q hq)
  · intro hsat q hq
    exact (checkRatIneq_iff x q).mpr (hsat q hq)

/-- Exact-Q Optimization Modulo Theories (OMT) optimality certificate:
    primal feasible witness `primal`, certified optimal objective value `optVal`,
    and Farkas dual weights `dualWeights` refuting `sys ∧ (obj·x < optVal)`. -/
structure OmtCert where
  primal : List QRat
  optVal : QRat
  dualWeights : List QRat

def checkOmtCert (obj : List QRat) (sys : List RatLinIneq) (cert : OmtCert) : Bool :=
  checkRatSys cert.primal sys &&
  QRat.eqB (ratDot obj cert.primal) cert.optVal &&
  checkFarkasRat ({ coeffs := obj, rhs := cert.optVal, strict := true } :: sys) cert.dualWeights

/-- Certified Exact-Q OMT Global Optimality: any certificate accepted by `checkOmtCert`
    proves primal feasibility of `cert.primal`, exact objective attainment `optVal`, AND
    global optimality `optVal ≤ obj·x` over EVERY rational assignment satisfying `sys`. -/
theorem omt_cert_sound (obj : List QRat) (sys : List RatLinIneq) (cert : OmtCert)
    (hcert : checkOmtCert obj sys cert = true) :
    SatRatSys (vecToAssign cert.primal) sys ∧
    QRat.equiv (evalRatLin obj (vecToAssign cert.primal) 0) cert.optVal ∧
    (∀ x : Nat → QRat, SatRatSys x sys → QRat.le cert.optVal (evalRatLin obj x 0)) := by
  unfold checkOmtCert at hcert
  simp only [Bool.and_eq_true] at hcert
  rcases hcert with ⟨⟨hprimalB, hvalB⟩, hfarkasB⟩
  have hprimal : SatRatSys (vecToAssign cert.primal) sys :=
    (checkRatSys_iff cert.primal sys).mp hprimalB
  have hvalDot : QRat.equiv (ratDot obj cert.primal) cert.optVal :=
    (QRat.eqB_iff _ _).mp hvalB
  have hvalEval : QRat.equiv (evalRatLin obj (vecToAssign cert.primal) 0) cert.optVal :=
    QRat.equiv_trans (evalRatLin_vecToAssign obj cert.primal) hvalDot
  have hopt : ∀ x : Nat → QRat, SatRatSys x sys → QRat.le cert.optVal (evalRatLin obj x 0) := by
    intro x hsat
    rcases qRat_lt_or_ge (evalRatLin obj x 0) cert.optVal with hlt | hle
    · exfalso
      apply checkFarkasRat_sound
        ({ coeffs := obj, rhs := cert.optVal, strict := true } :: sys)
        cert.dualWeights hfarkasB x
      intro q hq
      cases hq with
      | head => exact hlt
      | tail _ hmem => exact hsat q hmem
    · exact hle
  exact ⟨hprimal, hvalEval, hopt⟩

theorem omt_cert_sound_vec (obj : List QRat) (sys : List RatLinIneq) (cert : OmtCert)
    (hcert : checkOmtCert obj sys cert = true) :
    SatRatSys (vecToAssign cert.primal) sys ∧
    QRat.equiv (ratDot obj cert.primal) cert.optVal ∧
    (∀ x : List QRat, SatRatSys (vecToAssign x) sys → QRat.le cert.optVal (ratDot obj x)) := by
  rcases omt_cert_sound obj sys cert hcert with ⟨hprimal, hvalEval, hopt⟩
  have hvalDot : QRat.equiv (ratDot obj cert.primal) cert.optVal :=
    QRat.equiv_trans (QRat.equiv_symm (evalRatLin_vecToAssign obj cert.primal)) hvalEval
  refine ⟨hprimal, hvalDot, fun x hsat => ?_⟩
  have hle := hopt (vecToAssign x) hsat
  exact (QRatExt.equiv_le_iff (QRat.equiv_refl cert.optVal) (evalRatLin_vecToAssign obj x)).mp hle

/-! ### Positive-Weight Scalarization & Certified Pareto Optimality -/

def evalMultiObj (objs : List (List QRat)) (x : Nat → QRat) : CostVec :=
  objs.map (fun obj => evalRatLin obj x 0)

def scalarizeObjs : List QRat → List (List QRat) → List QRat
  | [], _ => []
  | _, [] => []
  | w :: ws, o :: os => rVecAdd (rVecScale w o) (scalarizeObjs ws os)

def allPosRatB : List QRat → Bool
  | [] => true
  | w :: ws => QRatExt.ltB QRatExt.zero w && allPosRatB ws

theorem evalRatLin_scalarizeObjs (ws : List QRat) (objs : List (List QRat))
    (x : Nat → QRat) (hlen : ws.length = objs.length) :
    QRat.equiv (evalRatLin (scalarizeObjs ws objs) x 0) (ratDot ws (evalMultiObj objs x)) := by
  induction ws generalizing objs with
  | nil =>
    cases objs with
    | nil => exact QRat.equiv_refl _
    | cons _ _ => cases hlen
  | cons w ws ih =>
    cases objs with
    | nil => cases hlen
    | cons o os =>
      have hlen' : ws.length = os.length := Nat.succ.inj hlen
      simp only [scalarizeObjs, evalMultiObj, List.map_cons, ratDot]
      exact QRat.equiv_trans (evalRatLin_rVecAdd _ _ x 0)
        (QRatExt.add_equiv_congr (evalRatLin_rVecScale w o x 0) (ih os hlen'))

theorem ratDot_le_of_nonneg (ws u v : List QRat)
    (hpos : allPosRatB ws = true) (hdom : domLe u v) :
    QRat.le (ratDot ws u) (ratDot ws v) := by
  induction ws generalizing u v with
  | nil =>
    simp only [ratDot]
    exact QRat.le_refl _
  | cons w ws ih =>
    simp only [allPosRatB, Bool.and_eq_true, QRatExt.ltB_iff] at hpos
    cases u with
    | nil =>
      cases v with
      | nil => exact QRat.le_refl _
      | cons _ _ => exact False.elim hdom
    | cons a as =>
      cases v with
      | nil => exact False.elim hdom
      | cons b bs =>
        simp only [ratDot]
        exact QRatExt.add_le_add
          (QRatExt.mul_le_mul_of_nonneg_left (QRatExt.le_of_lt hpos.1) hdom.1)
          (ih as bs hpos.2 hdom.2)

theorem posWeights_ratDot_lt_of_domStrict (ws u v : List QRat)
    (hpos : allPosRatB ws = true) (hlen : ws.length = u.length) (hdom : domStrict u v) :
    QRatExt.lt (ratDot ws u) (ratDot ws v) := by
  rcases hdom with ⟨hle, hex⟩
  induction ws generalizing u v with
  | nil =>
    cases u with
    | nil =>
      cases v with
      | nil => exact False.elim hex
      | cons _ _ => exact False.elim hle
    | cons _ _ => cases hlen
  | cons w ws ih =>
    simp only [allPosRatB, Bool.and_eq_true, QRatExt.ltB_iff] at hpos
    cases u with
    | nil => cases hlen
    | cons a as =>
      cases v with
      | nil => exact False.elim hle
      | cons b bs =>
        have hlen' : ws.length = as.length := Nat.succ.inj hlen
        simp only [ratDot]
        rcases hex with hltHead | hexTail
        · exact QRatExt.add_lt_add_of_lt_of_le
            (QRatExt.mul_lt_mul_of_pos_left hpos.1 hltHead)
            (ratDot_le_of_nonneg ws as bs hpos.2 hle.2)
        · exact QRatExt.add_lt_add_of_le_of_lt
            (QRatExt.mul_le_mul_of_nonneg_left (QRatExt.le_of_lt hpos.1) hle.1)
            (ih as bs hpos.2 hlen' hle.2 hexTail)

/-- Any minimizer of a strictly positive linear scalarization over a candidate set is
    guaranteed Pareto-optimal. -/
theorem posWeight_scalar_min_is_pareto_optimal {α : Type} (ws : List QRat)
    (xs : List (α × CostVec)) (p : α × CostVec)
    (hpos : allPosRatB ws = true) (hlen : ws.length = p.2.length)
    (hmin : ∀ q, q ∈ xs → QRat.le (ratDot ws p.2) (ratDot ws q.2)) :
    ∀ q, q ∈ xs → ¬ domStrict q.2 p.2 := by
  intro q hq hdom
  have hlenQ : ws.length = q.2.length := hlen.trans (domLe_length hdom.1).symm
  have hlt := posWeights_ratDot_lt_of_domStrict ws q.2 p.2 hpos hlenQ hdom
  exact qRat_not_lt_of_le (hmin q hq) hlt

/-- Certified Pareto-Optimal Scalarization: for strictly positive weights `ws > 0`, any
    Farkas-certified OMT minimizer of `∑ w_i · f_i(x)` is guaranteed globally Pareto-optimal
    over all feasible rational assignments satisfying `sys`. -/
theorem posWeight_omt_is_pareto_optimal
    (ws : List QRat) (objs : List (List QRat)) (sys : List RatLinIneq) (cert : OmtCert)
    (hlen : ws.length = objs.length)
    (hpos : allPosRatB ws = true)
    (hcert : checkOmtCert (scalarizeObjs ws objs) sys cert = true) :
    SatRatSys (vecToAssign cert.primal) sys ∧
    ∀ x : Nat → QRat, SatRatSys x sys →
      ¬ domStrict (evalMultiObj objs x) (evalMultiObj objs (vecToAssign cert.primal)) := by
  rcases omt_cert_sound (scalarizeObjs ws objs) sys cert hcert with ⟨hprimal, hvalEval, hopt⟩
  refine ⟨hprimal, fun x hsat hdom => ?_⟩
  have hlenX : ws.length = (evalMultiObj objs x).length := by
    unfold evalMultiObj
    rw [List.length_map]
    exact hlen
  have hdotLt : QRatExt.lt (ratDot ws (evalMultiObj objs x))
      (ratDot ws (evalMultiObj objs (vecToAssign cert.primal))) :=
    posWeights_ratDot_lt_of_domStrict ws _ _ hpos hlenX hdom
  have hevalLt : QRatExt.lt (evalRatLin (scalarizeObjs ws objs) x 0)
      (evalRatLin (scalarizeObjs ws objs) (vecToAssign cert.primal) 0) :=
    (QRatExt.equiv_lt_iff (evalRatLin_scalarizeObjs ws objs x hlen)
      (evalRatLin_scalarizeObjs ws objs (vecToAssign cert.primal) hlen)).mpr hdotLt
  have hltOpt : QRatExt.lt (evalRatLin (scalarizeObjs ws objs) x 0) cert.optVal :=
    (QRatExt.equiv_lt_iff (QRat.equiv_refl _) hvalEval).mp hevalLt
  exact qRat_not_lt_of_le (hopt x hsat) hltOpt

/-! ### Dominance-Cone Farkas Pareto Certificate (Weight-Free Exact Certification) -/

def allLeIneqs : List (List QRat) → CostVec → List RatLinIneq
  | [], _ => []
  | _, [] => []
  | o :: os, r :: rs => { coeffs := o, rhs := r, strict := false } :: allLeIneqs os rs

def domConeIneqs : List (List QRat) → CostVec → Nat → List RatLinIneq
  | [], _, _ => []
  | _, [], _ => []
  | o :: os, r :: rs, 0 =>
    { coeffs := o, rhs := r, strict := true } :: allLeIneqs os rs
  | o :: os, r :: rs, k + 1 =>
    { coeffs := o, rhs := r, strict := false } :: domConeIneqs os rs k

def checkParetoConeAux (objs : List (List QRat)) (refCost : CostVec) (sys : List RatLinIneq)
    (idx : Nat) : List (List QRat) → Bool
  | [] => true
  | ws :: rest =>
    checkFarkasRat (domConeIneqs objs refCost idx ++ sys) ws &&
    checkParetoConeAux objs refCost sys (idx + 1) rest

/-- General exact-Q Farkas Pareto-optimality certificate: certifies `primal` is feasible
    in `sys` and for every objective `k`, no feasible `x` satisfies `(∀ j, f_j(x) ≤ f_j(x*))`
    with strict improvement `f_k(x) < f_k(x*)`. -/
def checkParetoOmtCert (objs : List (List QRat)) (sys : List RatLinIneq)
    (primal : List QRat) (dualCerts : List (List QRat)) : Bool :=
  let refCost := objs.map (fun obj => ratDot obj primal)
  checkRatSys primal sys &&
  Nat.beq dualCerts.length objs.length &&
  checkParetoConeAux objs refCost sys 0 dualCerts

private theorem evalMultiObj_vecEquiv_dot (objs : List (List QRat)) (primal : List QRat) :
    vecEquiv (evalMultiObj objs (vecToAssign primal))
      (objs.map (fun obj => ratDot obj primal)) := by
  induction objs with
  | nil => trivial
  | cons o os ih =>
    simp only [evalMultiObj, List.map_cons, vecEquiv]
    exact ⟨evalRatLin_vecToAssign o primal, ih⟩

private theorem satRatSys_allLeIneqs (objs : List (List QRat)) (refCost : CostVec)
    (x : Nat → QRat) (hle : domLe (evalMultiObj objs x) refCost) :
    SatRatSys x (allLeIneqs objs refCost) := by
  induction objs generalizing refCost with
  | nil =>
    intro q hq
    simp only [allLeIneqs] at hq
    cases hq
  | cons o os ih =>
    cases refCost with
    | nil => exact False.elim hle
    | cons r rs =>
      intro q hq
      cases hq with
      | head => exact hle.1
      | tail _ hmem => exact ih rs hle.2 q hmem

private theorem satRatSys_domConeIneqs (objs : List (List QRat)) (refCost : CostVec)
    (x : Nat → QRat) (k : Nat)
    (hle : domLe (evalMultiObj objs x) refCost)
    (hlt : QRatExt.lt (vecAt (evalMultiObj objs x) k) (vecAt refCost k)) :
    SatRatSys x (domConeIneqs objs refCost k) := by
  induction objs generalizing refCost k with
  | nil =>
    intro q hq
    simp only [domConeIneqs] at hq
    cases hq
  | cons o os ih =>
    cases refCost with
    | nil => exact False.elim hle
    | cons r rs =>
      cases k with
      | zero =>
        intro q hq
        cases hq with
        | head => exact hlt
        | tail _ hmem => exact satRatSys_allLeIneqs os rs x hle.2 q hmem
      | succ k' =>
        intro q hq
        cases hq with
        | head => exact hle.1
        | tail _ hmem => exact ih rs k' hle.2 hlt q hmem

private theorem checkParetoConeAux_get (objs : List (List QRat)) (refCost : CostVec)
    (sys : List RatLinIneq) (idx j : Nat) (certs : List (List QRat))
    (hchk : checkParetoConeAux objs refCost sys idx certs = true)
    (hj : j < certs.length) :
    ∃ ws, checkFarkasRat (domConeIneqs objs refCost (idx + j) ++ sys) ws = true := by
  induction certs generalizing idx j with
  | nil => exact False.elim (Nat.not_lt_zero _ hj)
  | cons ws rest ih =>
    simp only [checkParetoConeAux, Bool.and_eq_true] at hchk
    cases j with
    | zero =>
      exact ⟨ws, by simpa [Nat.add_zero] using hchk.1⟩
    | succ j' =>
      have hj' : j' < rest.length := Nat.lt_of_succ_lt_succ hj
      rcases ih (idx + 1) j' hchk.2 hj' with ⟨ws', hws'⟩
      have heq : idx + 1 + j' = idx + (j' + 1) := by omega
      rw [heq] at hws'
      exact ⟨ws', hws'⟩

theorem pareto_omt_cert_sound (objs : List (List QRat)) (sys : List RatLinIneq)
    (primal : List QRat) (dualCerts : List (List QRat))
    (hcert : checkParetoOmtCert objs sys primal dualCerts = true) :
    SatRatSys (vecToAssign primal) sys ∧
    ∀ x : Nat → QRat, SatRatSys x sys →
      ¬ domStrict (evalMultiObj objs x) (evalMultiObj objs (vecToAssign primal)) := by
  unfold checkParetoOmtCert at hcert
  dsimp only at hcert
  simp only [Bool.and_eq_true] at hcert
  rcases hcert with ⟨⟨hprimalB, hlenB⟩, hconeB⟩
  have hprimal : SatRatSys (vecToAssign primal) sys :=
    (checkRatSys_iff primal sys).mp hprimalB
  have hlen : dualCerts.length = objs.length := Nat.eq_of_beq_eq_true hlenB
  let refCost := objs.map (fun obj => ratDot obj primal)
  refine ⟨hprimal, fun x hsat hdom => ?_⟩
  have hdomRef : domStrict (evalMultiObj objs x) refCost :=
    (vecEquiv_domStrict_iff (vecEquiv_refl _) (evalMultiObj_vecEquiv_dot objs primal)).mp hdom
  rcases (domStrict_iff_vecAt _ _).mp hdomRef with ⟨hle, k, hkLen, hltK⟩
  have hkCerts : k < dualCerts.length := by
    rw [hlen]
    unfold evalMultiObj at hkLen
    rw [List.length_map] at hkLen
    exact hkLen
  rcases checkParetoConeAux_get objs refCost sys 0 k dualCerts hconeB hkCerts with ⟨ws, hws⟩
  rw [Nat.zero_add] at hws
  have hconeSat : SatRatSys x (domConeIneqs objs refCost k) :=
    satRatSys_domConeIneqs objs refCost x k hle hltK
  apply checkFarkasRat_sound (domConeIneqs objs refCost k ++ sys) ws hws x
  intro q hq
  rcases List.mem_append.mp hq with hqCone | hqSys
  · exact hconeSat q hqCone
  · exact hsat q hqSys

/-! ### Non-Vacuous Kernel-Checked OMT Witness -/

/-- Concrete 2-variable linear feasibility region: `x0 ≥ 0, x1 ≥ 0, x0 + x1 ≥ 4`. -/
def exampleLpSys : List RatLinIneq :=
  [ { coeffs := [QRat.ofInt (-1), QRat.ofInt 0], rhs := QRat.ofInt 0, strict := false }
  , { coeffs := [QRat.ofInt 0, QRat.ofInt (-1)], rhs := QRat.ofInt 0, strict := false }
  , { coeffs := [QRat.ofInt (-1), QRat.ofInt (-1)], rhs := QRat.ofInt (-4), strict := false } ]

def exampleLpObjs : List (List QRat) :=
  [ [QRat.ofInt 1, QRat.ofInt 0]
  , [QRat.ofInt 0, QRat.ofInt 1] ]

def exampleLpWeights : List QRat := [QRat.ofInt 1, QRat.ofInt 1]

def exampleLpCert : OmtCert :=
  { primal := [QRat.ofInt 2, QRat.ofInt 2]
  , optVal := QRat.ofInt 4
  , dualWeights := [QRat.ofInt 1, QRat.ofInt 0, QRat.ofInt 0, QRat.ofInt 1] }

theorem verified_lp_omt_example :
    checkOmtCert (scalarizeObjs exampleLpWeights exampleLpObjs) exampleLpSys exampleLpCert = true ∧
    (SatRatSys (vecToAssign exampleLpCert.primal) exampleLpSys ∧
      ∀ x : Nat → QRat, SatRatSys x exampleLpSys →
        ¬ domStrict (evalMultiObj exampleLpObjs x)
          (evalMultiObj exampleLpObjs (vecToAssign exampleLpCert.primal))) := by
  have hchk : checkOmtCert (scalarizeObjs exampleLpWeights exampleLpObjs)
      exampleLpSys exampleLpCert = true := by decide
  have hpos : allPosRatB exampleLpWeights = true := by decide
  exact ⟨hchk, posWeight_omt_is_pareto_optimal exampleLpWeights exampleLpObjs
    exampleLpSys exampleLpCert rfl hpos hchk⟩

theorem verified_lp_pareto_cone_example :
    let dualCerts : List (List QRat) :=
      [ [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0, QRat.ofInt 0, QRat.ofInt 1]
      , [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0, QRat.ofInt 0, QRat.ofInt 1] ]
    checkParetoOmtCert exampleLpObjs exampleLpSys [QRat.ofInt 2, QRat.ofInt 2] dualCerts = true ∧
    (SatRatSys (vecToAssign [QRat.ofInt 2, QRat.ofInt 2]) exampleLpSys ∧
      ∀ x : Nat → QRat, SatRatSys x exampleLpSys →
        ¬ domStrict (evalMultiObj exampleLpObjs x)
          (evalMultiObj exampleLpObjs (vecToAssign [QRat.ofInt 2, QRat.ofInt 2]))) := by
  let dualCerts : List (List QRat) :=
    [ [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0, QRat.ofInt 0, QRat.ofInt 1]
    , [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0, QRat.ofInt 0, QRat.ofInt 1] ]
  have hchk : checkParetoOmtCert exampleLpObjs exampleLpSys
      [QRat.ofInt 2, QRat.ofInt 2] dualCerts = true := by decide
  exact ⟨hchk, pareto_omt_cert_sound exampleLpObjs exampleLpSys
    [QRat.ofInt 2, QRat.ofInt 2] dualCerts hchk⟩

/-! ## 4. Constructive Negative Controls (`Controls`) -/

namespace Controls

/-- Control 1: Non-convex Pareto point invisible to EVERY positive linear scalarization.
    On `A = (0, 10)`, `B = (6, 6)`, `C = (10, 0)`:
      - `B` IS strictly Pareto-optimal (`¬ domStrict A B ∧ ¬ domStrict C B`) and is
        retained in `paretoFrontier`,
      - YET for EVERY strictly positive weight pair `(w1, w2) > (0, 0)`,
        `min(w·A, w·C) < w·B`, so linear weighted-sum scalarization can NEVER select `B`. -/
def ptA : CostVec := [QRat.ofInt 0, QRat.ofInt 10]
def ptB : CostVec := [QRat.ofInt 6, QRat.ofInt 6]
def ptC : CostVec := [QRat.ofInt 10, QRat.ofInt 0]

private theorem ratDot_pair_equiv (w1 w2 c1 c2 : QRat) :
    QRat.equiv (ratDot [w1, w2] [c1, c2]) (QRat.add (QRat.mul w1 c1) (QRat.mul w2 c2)) := by
  simp only [ratDot]
  exact QRatExt.add_equiv_congr (QRat.equiv_refl _) (QRat.add_zero _)

private theorem ratDot_ptA_equiv (w1 w2 : QRat) :
    QRat.equiv (ratDot [w1, w2] ptA) (QRat.mul w2 (QRat.ofInt 10)) := by
  apply QRat.equiv_trans (ratDot_pair_equiv w1 w2 (QRat.ofInt 0) (QRat.ofInt 10))
  exact QRat.equiv_trans
    (QRatExt.add_equiv_congr (QRatExt.mul_zero w1) (QRat.equiv_refl _))
    (QRatExt.zero_add _)

private theorem ratDot_ptC_equiv (w1 w2 : QRat) :
    QRat.equiv (ratDot [w1, w2] ptC) (QRat.mul w1 (QRat.ofInt 10)) := by
  apply QRat.equiv_trans (ratDot_pair_equiv w1 w2 (QRat.ofInt 10) (QRat.ofInt 0))
  exact QRat.equiv_trans
    (QRatExt.add_equiv_congr (QRat.equiv_refl _) (QRatExt.mul_zero w2))
    (QRat.add_zero _)

private theorem mul_ten_equiv_six_add_four (w : QRat) :
    QRat.equiv (QRat.mul w (QRat.ofInt 10))
      (QRat.add (QRat.mul w (QRat.ofInt 6)) (QRat.mul w (QRat.ofInt 4))) := by
  have h10 : QRat.equiv (QRat.ofInt 10) (QRat.add (QRat.ofInt 6) (QRat.ofInt 4)) :=
    (QRat.eqB_iff _ _).mp (by decide)
  exact QRat.equiv_trans
    (QRatExt.mul_equiv_congr (QRat.equiv_refl w) h10)
    (QRatExt.mul_add w (QRat.ofInt 6) (QRat.ofInt 4))

theorem nonconvex_pareto_invisible_to_linear_scalarization :
    (¬ domStrict ptA ptB ∧ ¬ domStrict ptC ptB) ∧
    ((1, ptB) ∈ paretoFrontier [(0, ptA), (1, ptB), (2, ptC)]) ∧
    (∀ w1 w2 : QRat, QRatExt.lt QRatExt.zero w1 → QRatExt.lt QRatExt.zero w2 →
      QRatExt.lt (qMin (ratDot [w1, w2] ptA) (ratDot [w1, w2] ptC)) (ratDot [w1, w2] ptB) ∧
      (QRatExt.lt (ratDot [w1, w2] ptA) (ratDot [w1, w2] ptB) ∨
       QRatExt.lt (ratDot [w1, w2] ptC) (ratDot [w1, w2] ptB))) := by
  have hNotAB : ¬ domStrict ptA ptB := by
    intro h
    have hB := (domStrictB_iff ptA ptB).mpr h
    have hf : domStrictB ptA ptB = false := by decide
    rw [hf] at hB; cases hB
  have hNotCB : ¬ domStrict ptC ptB := by
    intro h
    have hB := (domStrictB_iff ptC ptB).mpr h
    have hf : domStrictB ptC ptB = false := by decide
    rw [hf] at hB; cases hB
  have hInF : (1, ptB) ∈ paretoFrontier [(0, ptA), (1, ptB), (2, ptC)] := by
    change (1, ptB) ∈ [(2, ptC), (1, ptB), (0, ptA)]
    exact .tail _ (.head _)
  refine ⟨⟨hNotAB, hNotCB⟩, hInF, fun w1 w2 hw1 hw2 => ?_⟩
  have h4lt6 : QRatExt.lt (QRat.ofInt 4) (QRat.ofInt 6) :=
    (QRatExt.ltB_iff _ _).mp (by decide)
  have h6nonneg : QRat.le QRatExt.zero (QRat.ofInt 6) :=
    (QRat.leB_iff _ _).mp (by decide)
  rcases QRat.le_total w1 w2 with hw12 | hw21
  · -- w1 ≤ w2 ⟹ 10*w1 = 6*w1 + 4*w1 < 6*w1 + 6*w1 ≤ 6*w1 + 6*w2
    have h4w1Lt6w1 : QRatExt.lt (QRat.mul w1 (QRat.ofInt 4)) (QRat.mul w1 (QRat.ofInt 6)) :=
      QRatExt.mul_lt_mul_of_pos_left hw1 h4lt6
    have h6w1Le6w2 : QRat.le (QRat.mul w1 (QRat.ofInt 6)) (QRat.mul w2 (QRat.ofInt 6)) := by
      have h1 := QRatExt.mul_le_mul_of_nonneg_left h6nonneg hw12
      exact (QRatExt.equiv_le_iff (QRat.mul_comm _ _) (QRat.mul_comm _ _)).mp h1
    have h4w1Lt6w2 : QRatExt.lt (QRat.mul w1 (QRat.ofInt 4)) (QRat.mul w2 (QRat.ofInt 6)) :=
      QRatExt.lt_of_lt_of_le h4w1Lt6w1 h6w1Le6w2
    have hSumLt : QRatExt.lt
        (QRat.add (QRat.mul w1 (QRat.ofInt 6)) (QRat.mul w1 (QRat.ofInt 4)))
        (QRat.add (QRat.mul w1 (QRat.ofInt 6)) (QRat.mul w2 (QRat.ofInt 6))) :=
      QRatExt.add_lt_add_of_le_of_lt (QRat.le_refl _) h4w1Lt6w2
    have hCLtB : QRatExt.lt (ratDot [w1, w2] ptC) (ratDot [w1, w2] ptB) :=
      (QRatExt.equiv_lt_iff
        (QRat.equiv_trans (ratDot_ptC_equiv w1 w2) (mul_ten_equiv_six_add_four w1))
        (ratDot_pair_equiv w1 w2 (QRat.ofInt 6) (QRat.ofInt 6))).mpr hSumLt
    exact ⟨QRatExt.lt_of_le_of_lt (qMin_le_right _ _) hCLtB, Or.inr hCLtB⟩
  · -- w2 ≤ w1 ⟹ 10*w2 = 6*w2 + 4*w2 < 6*w2 + 6*w2 ≤ 6*w1 + 6*w2
    have h4w2Lt6w2 : QRatExt.lt (QRat.mul w2 (QRat.ofInt 4)) (QRat.mul w2 (QRat.ofInt 6)) :=
      QRatExt.mul_lt_mul_of_pos_left hw2 h4lt6
    have h6w2Le6w1 : QRat.le (QRat.mul w2 (QRat.ofInt 6)) (QRat.mul w1 (QRat.ofInt 6)) := by
      have h1 := QRatExt.mul_le_mul_of_nonneg_left h6nonneg hw21
      exact (QRatExt.equiv_le_iff (QRat.mul_comm _ _) (QRat.mul_comm _ _)).mp h1
    have h4w2Lt6w1 : QRatExt.lt (QRat.mul w2 (QRat.ofInt 4)) (QRat.mul w1 (QRat.ofInt 6)) :=
      QRatExt.lt_of_lt_of_le h4w2Lt6w2 h6w2Le6w1
    have hSumLt : QRatExt.lt
        (QRat.add (QRat.mul w2 (QRat.ofInt 6)) (QRat.mul w2 (QRat.ofInt 4)))
        (QRat.add (QRat.mul w1 (QRat.ofInt 6)) (QRat.mul w2 (QRat.ofInt 6))) := by
      have h1 := QRatExt.add_lt_add_of_lt_of_le h4w2Lt6w1 (QRat.le_refl (QRat.mul w2 (QRat.ofInt 6)))
      exact (QRatExt.equiv_lt_iff (QRat.add_comm _ _) (QRat.equiv_refl _)).mp h1
    have hALtB : QRatExt.lt (ratDot [w1, w2] ptA) (ratDot [w1, w2] ptB) :=
      (QRatExt.equiv_lt_iff
        (QRat.equiv_trans (ratDot_ptA_equiv w1 w2) (mul_ten_equiv_six_add_four w2))
        (ratDot_pair_equiv w1 w2 (QRat.ofInt 6) (QRat.ofInt 6))).mpr hSumLt
    exact ⟨QRatExt.lt_of_le_of_lt (qMin_le_left _ _) hALtB, Or.inl hALtB⟩

/-- Control 2: An inadmissible (overestimated) branch-and-bound lower bound prunes the
    unique true Pareto optimum, returning a strictly dominated incumbent. -/
def badBoundTree : BBTree Nat :=
  .branch [QRat.ofInt 0, QRat.ofInt 0]
    [ .leaf (0, [QRat.ofInt 5, QRat.ofInt 5])
    , .branch [QRat.ofInt 6, QRat.ofInt 6]
        [ .leaf (1, [QRat.ofInt 1, QRat.ofInt 1]) ] ]

theorem inadmissible_bound_prunes_true_optimum :
    ¬ Admissible badBoundTree ∧
    bbSearch badBoundTree [] = [(0, [QRat.ofInt 5, QRat.ofInt 5])] ∧
    (1, [QRat.ofInt 1, QRat.ofInt 1]) ∈ bbLeaves badBoundTree ∧
    domStrict [QRat.ofInt 1, QRat.ofInt 1] [QRat.ofInt 5, QRat.ofInt 5] := by
  have hNotAdm : ¬ Admissible badBoundTree := by
    intro hadm
    have hinner := hadm.2.2.1.1 (1, [QRat.ofInt 1, QRat.ofInt 1]) (.head _)
    have h6le1 : QRat.le (QRat.ofInt 6) (QRat.ofInt 1) := hinner.1
    have hB := (QRat.leB_iff (QRat.ofInt 6) (QRat.ofInt 1)).mpr h6le1
    have hf : QRat.leB (QRat.ofInt 6) (QRat.ofInt 1) = false := by decide
    rw [hf] at hB; cases hB
  have hRes : bbSearch badBoundTree [] = [(0, [QRat.ofInt 5, QRat.ofInt 5])] := by decide
  have hLeaf : (1, [QRat.ofInt 1, QRat.ofInt 1]) ∈ bbLeaves badBoundTree := by
    change (1, [QRat.ofInt 1, QRat.ofInt 1]) ∈
      [(0, [QRat.ofInt 5, QRat.ofInt 5]), (1, [QRat.ofInt 1, QRat.ofInt 1])]
    exact .tail _ (.head _)
  have hDom : domStrict [QRat.ofInt 1, QRat.ofInt 1] [QRat.ofInt 5, QRat.ofInt 5] :=
    (domStrictB_iff _ _).mp (by decide)
  exact ⟨hNotAdm, hRes, hLeaf, hDom⟩

/-- Control 3: Weak-dominance pruning (`domLe` against any other plan ID instead of
    strict dominance or representative preservation) deletes ALL tied optimal plans. -/
def buggyWeakPrune (xs : List (Nat × CostVec)) : List (Nat × CostVec) :=
  filterB (fun p => !(anyB (fun q => !(Nat.beq q.1 p.1) && domLeB q.2 p.2) xs)) xs

theorem weak_dominance_pruning_drops_all_tied_optima :
    let tied : List (Nat × CostVec) :=
      [(1, [QRat.ofInt 4, QRat.ofInt 4]), (2, [QRat.ofInt 4, QRat.ofInt 4])]
    buggyWeakPrune tied = [] ∧
    paretoFrontier tied = [(1, [QRat.ofInt 4, QRat.ofInt 4])] := by
  exact ⟨by decide, by decide⟩

/-- Control 4a: Zero-weight scalarization `(1, 0)` minimizes the weighted sum with a
    strictly dominated plan `(1, 100)` even though `(1, 2)` strictly dominates it. -/
theorem zero_weight_scalarization_returns_dominated_plan :
    let ws : List QRat := [QRat.ofInt 1, QRat.ofInt 0]
    let pDom : Nat × CostVec := (1, [QRat.ofInt 1, QRat.ofInt 100])
    let pBetter : Nat × CostVec := (2, [QRat.ofInt 1, QRat.ofInt 2])
    allPosRatB ws = false ∧
    (∀ q, q ∈ [pDom, pBetter] → QRat.le (ratDot ws pDom.2) (ratDot ws q.2)) ∧
    domStrict pBetter.2 pDom.2 := by
  let ws : List QRat := [QRat.ofInt 1, QRat.ofInt 0]
  let pDom : Nat × CostVec := (1, [QRat.ofInt 1, QRat.ofInt 100])
  let pBetter : Nat × CostVec := (2, [QRat.ofInt 1, QRat.ofInt 2])
  have hNotPos : allPosRatB ws = false := by decide
  have hMin : ∀ q, q ∈ [pDom, pBetter] → QRat.le (ratDot ws pDom.2) (ratDot ws q.2) := by
    intro q hq
    cases hq with
    | head => exact QRat.le_refl _
    | tail _ hm =>
      cases hm with
      | head => exact (QRat.leB_iff _ _).mp (by decide)
      | tail _ hnil => cases hnil
  have hDom : domStrict pBetter.2 pDom.2 := (domStrictB_iff _ _).mp (by decide)
  exact ⟨hNotPos, hMin, hDom⟩

/-- Control 4b: Even WITH a valid Farkas OMT certificate, zero weight `[1, 0]` certifies
    the strictly dominated point `[1, 100]` on `{x0 ≥ 1, x1 ≥ 2}`, proving the `allPosRatB`
    guard in `posWeight_omt_is_pareto_optimal` is strictly necessary. -/
theorem zero_weight_omt_certifies_dominated_solution :
    let sys : List RatLinIneq :=
      [ { coeffs := [QRat.ofInt (-1), QRat.ofInt 0], rhs := QRat.ofInt (-1), strict := false }
      , { coeffs := [QRat.ofInt 0, QRat.ofInt (-1)], rhs := QRat.ofInt (-2), strict := false } ]
    let ws : List QRat := [QRat.ofInt 1, QRat.ofInt 0]
    let cert : OmtCert :=
      { primal := [QRat.ofInt 1, QRat.ofInt 100]
      , optVal := QRat.ofInt 1
      , dualWeights := [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0] }
    let xBetter : List QRat := [QRat.ofInt 1, QRat.ofInt 2]
    allPosRatB ws = false ∧
    checkOmtCert (scalarizeObjs ws exampleLpObjs) sys cert = true ∧
    SatRatSys (vecToAssign xBetter) sys ∧
    domStrict (evalMultiObj exampleLpObjs (vecToAssign xBetter))
      (evalMultiObj exampleLpObjs (vecToAssign cert.primal)) := by
  let sys : List RatLinIneq :=
    [ { coeffs := [QRat.ofInt (-1), QRat.ofInt 0], rhs := QRat.ofInt (-1), strict := false }
    , { coeffs := [QRat.ofInt 0, QRat.ofInt (-1)], rhs := QRat.ofInt (-2), strict := false } ]
  let ws : List QRat := [QRat.ofInt 1, QRat.ofInt 0]
  let cert : OmtCert :=
    { primal := [QRat.ofInt 1, QRat.ofInt 100]
    , optVal := QRat.ofInt 1
    , dualWeights := [QRat.ofInt 1, QRat.ofInt 1, QRat.ofInt 0] }
  let xBetter : List QRat := [QRat.ofInt 1, QRat.ofInt 2]
  have hNotPos : allPosRatB ws = false := by decide
  have hCert : checkOmtCert (scalarizeObjs ws exampleLpObjs) sys cert = true := by decide
  have hBetterSat : SatRatSys (vecToAssign xBetter) sys :=
    (checkRatSys_iff xBetter sys).mp (by decide)
  have hDom : domStrict (evalMultiObj exampleLpObjs (vecToAssign xBetter))
      (evalMultiObj exampleLpObjs (vecToAssign cert.primal)) :=
    (domStrictB_iff _ _).mp (by decide)
  exact ⟨hNotPos, hCert, hBetterSat, hDom⟩

/-- Control 5: Negative Farkas dual weights zero out coefficients and yield negative RHS `-5`
    for a suboptimal feasible value `x0 = 5` (true min `0`), yet `checkFarkasRat` and
    `checkOmtCert` reject them — and NO dual weights can ever certify `optVal = 5`. -/
theorem negative_dual_weight_rejected_cannot_certify_suboptimal :
    let obj : List QRat := [QRat.ofInt 1]
    let sys : List RatLinIneq :=
      [{ coeffs := [QRat.ofInt (-1)], rhs := QRat.ofInt 0, strict := false }]
    let badWeights : List QRat := [QRat.ofInt (-1), QRat.ofInt (-1)]
    let cutSys : List RatLinIneq :=
      { coeffs := obj, rhs := QRat.ofInt 5, strict := true } :: sys
    allZeroRatVec (combineRatLin badWeights cutSys).1 = true ∧
    QRatExt.lt (combineRatLin badWeights cutSys).2.1 QRatExt.zero ∧
    checkFarkasRat cutSys badWeights = false ∧
    checkOmtCert obj sys { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := badWeights } = false ∧
    (∀ ws : List QRat,
      checkOmtCert obj sys { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := ws } = false) := by
  let obj : List QRat := [QRat.ofInt 1]
  let sys : List RatLinIneq :=
    [{ coeffs := [QRat.ofInt (-1)], rhs := QRat.ofInt 0, strict := false }]
  let badWeights : List QRat := [QRat.ofInt (-1), QRat.ofInt (-1)]
  let cutSys : List RatLinIneq :=
    { coeffs := obj, rhs := QRat.ofInt 5, strict := true } :: sys
  have hZero : allZeroRatVec (combineRatLin badWeights cutSys).1 = true := by decide
  have hNegRhs : QRatExt.lt (combineRatLin badWeights cutSys).2.1 QRatExt.zero :=
    (QRatExt.ltB_iff _ _).mp (by decide)
  have hRejF : checkFarkasRat cutSys badWeights = false := by decide
  have hRejO : checkOmtCert obj sys
      { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := badWeights } = false := by
    decide
  have hNoCert : ∀ ws : List QRat,
      checkOmtCert obj sys
        { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := ws } = false := by
    intro ws
    cases h : checkOmtCert obj sys
        { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := ws } with
    | false => rfl
    | true =>
      exfalso
      have hsound := omt_cert_sound_vec obj sys
        { primal := [QRat.ofInt 5], optVal := QRat.ofInt 5, dualWeights := ws } h
      have h0Sat : SatRatSys (vecToAssign [QRat.ofInt 0]) sys :=
        (checkRatSys_iff [QRat.ofInt 0] sys).mp (by decide)
      have h5le0 : QRat.le (QRat.ofInt 5) (ratDot obj [QRat.ofInt 0]) :=
        hsound.2.2 [QRat.ofInt 0] h0Sat
      have h5le0B := (QRat.leB_iff _ _).mpr h5le0
      have hf : QRat.leB (QRat.ofInt 5) (ratDot obj [QRat.ofInt 0]) = false := by decide
      rw [hf] at h5le0B; cases h5le0B
  exact ⟨hZero, hNegRhs, hRejF, hRejO, hNoCert⟩

-- Control 6: Single-coordinate branch-and-bound pruning (`existsLtB` instead of full
-- vector `domStrictB`) drops a genuine Pareto-optimal incomparable trade-off.
mutual
  def buggySingleCoordBB {α : Type} : BBTree α → List (α × CostVec) → List (α × CostVec)
    | .leaf c, frontier => pruneInsert c frontier
    | .branch lb cs, frontier =>
      if anyB (fun q => existsLtB q.2 lb) frontier then
        frontier
      else
        buggySingleCoordBBList cs frontier

  def buggySingleCoordBBList {α : Type} : List (BBTree α) → List (α × CostVec) → List (α × CostVec)
    | [], frontier => frontier
    | t :: ts, frontier => buggySingleCoordBBList ts (buggySingleCoordBB t frontier)
end

def tradeoffTree : BBTree Nat :=
  .branch [QRat.ofInt 1, QRat.ofInt 1]
    [ .leaf (0, [QRat.ofInt 1, QRat.ofInt 10])
    , .branch [QRat.ofInt 5, QRat.ofInt 1]
        [ .leaf (1, [QRat.ofInt 5, QRat.ofInt 1]) ] ]

theorem single_coord_bb_pruning_drops_tradeoff :
    Admissible tradeoffTree ∧
    buggySingleCoordBB tradeoffTree [] = [(0, [QRat.ofInt 1, QRat.ofInt 10])] ∧
    bbSearch tradeoffTree [] =
      [(1, [QRat.ofInt 5, QRat.ofInt 1]), (0, [QRat.ofInt 1, QRat.ofInt 10])] := by
  have hAdm : Admissible tradeoffTree := by
    refine ⟨?_, ?_⟩
    · intro c hc
      cases hc with
      | head => exact (domLeB_iff _ _).mp (by decide)
      | tail _ hm =>
        cases hm with
        | head => exact (domLeB_iff _ _).mp (by decide)
        | tail _ hnil => cases hnil
    · refine ⟨trivial, ⟨?_, trivial⟩⟩
      refine ⟨?_, ⟨trivial, trivial⟩⟩
      intro c hc
      cases hc with
      | head => exact (domLeB_iff _ _).mp (by decide)
      | tail _ hnil => cases hnil
  exact ⟨hAdm, by decide, by decide⟩

end Controls

end Lion.KernelV2.ParetoPlan
