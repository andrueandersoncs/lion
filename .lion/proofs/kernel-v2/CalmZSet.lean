import Std

/- KERNEL.P3 (CalmZSet).
   Formalizes Lion's Layer-A incremental state algebra:
   1. Exact Z-set abelian group (ZSet K := K -> Int) with exact cancellation & delta reconstruction.
   2. DBSP linear filter & exact bilinear incremental join:
        zJoin (a + da) (b + db) = zJoin a b + zJoin da b + zJoin a db + zJoin da db.
   3. Exact finite-domain Z-set weight conservation.
   4. CALM Theorem: coordination-free confluence & retraction-free streaming for monotone queries.
   5. Negative Control: concrete non-monotone query (`notPresent`) proving retraction &
      coordination barrier necessity. -/
namespace Lion.KernelV2.CalmZSet

/-! ## 1. Exact Z-Set Abelian Group -/

abbrev ZSet (K : Type) := K → Int

def zZero {K : Type} : ZSet K := fun _ => 0

def zSingle {K : Type} [DecidableEq K] (k : K) (w : Int) : ZSet K :=
  fun x => if x = k then w else 0

def zAdd {K : Type} (a b : ZSet K) : ZSet K :=
  fun k => a k + b k

def zNeg {K : Type} (a : ZSet K) : ZSet K :=
  fun k => -a k

def zSub {K : Type} (a b : ZSet K) : ZSet K :=
  fun k => a k - b k

def zScale {K : Type} (c : Int) (a : ZSet K) : ZSet K :=
  fun k => c * a k

theorem zAdd_comm {K : Type} (a b : ZSet K) : zAdd a b = zAdd b a := by
  funext k; exact Int.add_comm (a k) (b k)

theorem zAdd_assoc {K : Type} (a b c : ZSet K) :
    zAdd (zAdd a b) c = zAdd a (zAdd b c) := by
  funext k; exact Int.add_assoc (a k) (b k) (c k)

theorem zAdd_zero_left {K : Type} (a : ZSet K) : zAdd zZero a = a := by
  funext k; exact Int.zero_add (a k)

theorem zAdd_zero_right {K : Type} (a : ZSet K) : zAdd a zZero = a := by
  funext k; exact Int.add_zero (a k)

theorem zAdd_neg_right {K : Type} (a : ZSet K) : zAdd a (zNeg a) = zZero := by
  funext k; exact Int.add_right_neg (a k)

theorem zSub_add_cancel {K : Type} (base next : ZSet K) :
    zAdd base (zSub next base) = next := by
  funext k; unfold zAdd zSub; omega

theorem zAdd_sub_cancel {K : Type} (base delta : ZSet K) :
    zSub (zAdd base delta) base = delta := by
  funext k; unfold zAdd zSub; dsimp only; omega

/-! ## 2. Positive Z-Sets & Pointwise Order -/

def IsPos {K : Type} (z : ZSet K) : Prop :=
  ∀ k, 0 ≤ z k

def zLe {K : Type} (a b : ZSet K) : Prop :=
  ∀ k, a k ≤ b k

theorem zLe_refl {K : Type} (a : ZSet K) : zLe a a :=
  fun k => Int.le_refl (a k)

theorem zLe_trans {K : Type} {a b c : ZSet K} (hab : zLe a b) (hbc : zLe b c) : zLe a c :=
  fun k => Int.le_trans (hab k) (hbc k)

theorem zLe_antisymm {K : Type} {a b : ZSet K} (hab : zLe a b) (hba : zLe b a) : a = b := by
  funext k; exact Int.le_antisymm (hab k) (hba k)

theorem zAdd_pos_mono {K : Type} (a d : ZSet K) (hd : IsPos d) :
    zLe a (zAdd a d) := by
  intro k
  have hk := hd k
  unfold zAdd
  omega

theorem zAdd_isPos {K : Type} {a b : ZSet K} (ha : IsPos a) (hb : IsPos b) :
    IsPos (zAdd a b) := by
  intro k
  have h1 := ha k; have h2 := hb k
  unfold zAdd; omega

/-! ## 3. DBSP Linear Filters & Exact Bilinear Incremental Join -/

def zFilter {K : Type} (p : K → Bool) (z : ZSet K) : ZSet K :=
  fun k => if p k then z k else 0

theorem zFilter_linear {K : Type} (p : K → Bool) (a b : ZSet K) :
    zFilter p (zAdd a b) = zAdd (zFilter p a) (zFilter p b) := by
  funext k
  unfold zFilter zAdd
  dsimp only
  cases p k <;> simp

theorem zFilter_mono {K : Type} (p : K → Bool) {a b : ZSet K} (h : zLe a b) :
    zLe (zFilter p a) (zFilter p b) := by
  intro k
  unfold zFilter
  cases p k
  · exact Int.le_refl 0
  · exact h k

-- Exact Z-set relational product / join (weight multiplies!).
def zJoin {A B : Type} (a : ZSet A) (b : ZSet B) : ZSet (A × B) :=
  fun xy => a xy.1 * b xy.2

-- DBSP / Semi-Naive Bilinear Incremental Join Law!
theorem zJoin_bilinear {A B : Type} (a da : ZSet A) (b db : ZSet B) :
    zJoin (zAdd a da) (zAdd b db) =
    zAdd (zAdd (zJoin a b) (zJoin da b)) (zAdd (zJoin a db) (zJoin da db)) := by
  funext xy
  rcases xy with ⟨x, y⟩
  unfold zJoin zAdd
  rw [Int.add_mul, Int.mul_add, Int.mul_add, Int.add_assoc, Int.add_assoc]
  have hswap : a x * db y + (da x * b y + da x * db y) =
               da x * b y + (a x * db y + da x * db y) := by
    rw [← Int.add_assoc, Int.add_comm (a x * db y) (da x * b y), Int.add_assoc]
  rw [hswap, ← Int.add_assoc (a x * b y)]

/-! ## 4. Finite-Domain Total Weight Conservation -/

def zTotal {K : Type} (dom : List K) (z : ZSet K) : Int :=
  dom.foldl (fun acc k => acc + z k) 0

private theorem foldl_add_shift {K : Type} (dom : List K) (z : ZSet K) (init : Int) :
    dom.foldl (fun acc k => acc + z k) init = init + dom.foldl (fun acc k => acc + z k) 0 := by
  induction dom generalizing init with
  | nil => simp
  | cons k ks ih =>
    simp only [List.foldl_cons]
    rw [ih (init + z k), ih (0 + z k)]
    omega

theorem zTotal_add {K : Type} (dom : List K) (a b : ZSet K) :
    zTotal dom (zAdd a b) = zTotal dom a + zTotal dom b := by
  induction dom with
  | nil => rfl
  | cons k ks ih =>
    unfold zTotal at ih ⊢
    simp only [List.foldl_cons]
    rw [foldl_add_shift ks (zAdd a b), foldl_add_shift ks a, foldl_add_shift ks b, ih]
    unfold zAdd
    omega

theorem zTotal_cancel {K : Type} (dom : List K) (a : ZSet K) :
    zTotal dom (zAdd a (zNeg a)) = 0 := by
  rw [zAdd_neg_right]
  induction dom with
  | nil => rfl
  | cons k ks ih =>
    unfold zTotal at ih ⊢
    rw [List.foldl_cons]
    exact ih

/-! ## 5. CALM Theorem (Monotone Confluence & Coordination-Free Streaming) -/

def Monotone {K Out : Type} (Q : ZSet K → ZSet Out) : Prop :=
  ∀ a b, zLe a b → zLe (Q a) (Q b)

-- CALM Confluence + Safe Streaming Lower-Bound Theorem:
-- Under ANY arrival order of positive deltas d1, d2, a monotone query converges
-- to the exact same final Z-set AND every intermediate emission is a sound lower
-- bound of the final state (no emitted fact ever needs to be retracted!).
theorem calm_monotone_confluent {K Out : Type} (Q : ZSet K → ZSet Out)
    (hMono : Monotone Q) (base d1 d2 : ZSet K)
    (hd1 : IsPos d1) (hd2 : IsPos d2) :
    Q (zAdd (zAdd base d1) d2) = Q (zAdd (zAdd base d2) d1) ∧
    zLe (Q (zAdd base d1)) (Q (zAdd (zAdd base d1) d2)) ∧
    zLe (Q (zAdd base d2)) (Q (zAdd (zAdd base d1) d2)) := by
  have hcomm : zAdd (zAdd base d1) d2 = zAdd (zAdd base d2) d1 := by
    rw [zAdd_assoc, zAdd_comm d1 d2, ← zAdd_assoc]
  refine ⟨congrArg Q hcomm, ?_, ?_⟩
  · exact hMono _ _ (zAdd_pos_mono (zAdd base d1) d2 hd2)
  · rw [hcomm]
    exact hMono _ _ (zAdd_pos_mono (zAdd base d2) d1 hd1)

-- Positive composition of monotone queries remains CALM-monotone.
theorem calm_comp_monotone {A B C : Type} {Q1 : ZSet A → ZSet B} {Q2 : ZSet B → ZSet C}
    (h1 : Monotone Q1) (h2 : Monotone Q2) : Monotone (fun z => Q2 (Q1 z)) :=
  fun _ _ hle => h2 _ _ (h1 _ _ hle)

/-! ## 6. Negative Control: Non-Monotone Stratified Negation Needs Coordination -/

namespace Controls

-- Stratified negation (`notExists k`): emits weight 1 when key `k` has weight <= 0, else 0.
def notPresent (k : Nat) (z : ZSet Nat) : ZSet Unit :=
  fun _ => if z k ≤ 0 then 1 else 0

-- Concrete positive deltas where emitting locally after d1 produces 1,
-- which MUST be retracted to 0 once d2 arrives -> coordination barrier required!
def d1 : ZSet Nat := zSingle 1 1
def d2 : ZSet Nat := zSingle 0 1

theorem nonmonotone_needs_coordination :
    IsPos d1 ∧ IsPos d2 ∧
    notPresent 0 (zAdd zZero d1) () = 1 ∧
    notPresent 0 (zAdd (zAdd zZero d1) d2) () = 0 ∧
    ¬ Monotone (notPresent 0) := by
  have hd1 : IsPos d1 := by
    intro k; unfold d1 zSingle; split <;> omega
  have hd2 : IsPos d2 := by
    intro k; unfold d2 zSingle; split <;> omega
  have hBefore : notPresent 0 (zAdd zZero d1) () = 1 := by
    decide
  have hAfter : notPresent 0 (zAdd (zAdd zZero d1) d2) () = 0 := by
    decide
  refine ⟨hd1, hd2, hBefore, hAfter, ?_⟩
  intro hMono
  have hle := hMono (zAdd zZero d1) (zAdd (zAdd zZero d1) d2)
    (zAdd_pos_mono (zAdd zZero d1) d2 hd2) ()
  rw [hBefore, hAfter] at hle
  omega

end Controls

#print axioms zAdd_comm
#print axioms zAdd_assoc
#print axioms zAdd_neg_right
#print axioms zSub_add_cancel
#print axioms zFilter_linear
#print axioms zJoin_bilinear
#print axioms zTotal_add
#print axioms zTotal_cancel
#print axioms calm_monotone_confluent
#print axioms Controls.nonmonotone_needs_coordination

end Lion.KernelV2.CalmZSet
