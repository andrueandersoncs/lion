import Std

/- GF.SIGNS. Each predicate is read only at -1, 0 and 1. The samples bound
   representatives for a single addition, never the original unknowns. -/
namespace Lion.Signs

abbrev Signs := Int → Prop

def sign (x : Int) : Int := if x < 0 then -1 else if 0 < x then 1 else 0

def reverse (p : Signs) (s : Int) := p (-s)

def deny (p : Signs) (s : Int) := ¬p s

def satisfies (p : Signs) (x y : Int) := p (sign (x - y))

theorem native (x : Int) : sign x = x.sign := by
  unfold sign
  split
  · exact (Int.sign_eq_neg_one_iff_neg.mpr ‹_›).symm
  split
  · exact (Int.sign_eq_one_iff_pos.mpr ‹_›).symm
  · exact (Int.sign_eq_zero_iff_zero.mpr (by omega)).symm

theorem comparison (x y : Int) :
    (satisfies (· = -1) x y ↔ x < y) ∧ (satisfies (· = 0) x y ↔ x = y) ∧
    (satisfies (· = 1) x y ↔ x > y) ∧ (satisfies (· ≠ 1) x y ↔ x ≤ y) ∧
    (satisfies (· ≠ 0) x y ↔ x ≠ y) ∧ (satisfies (· ≠ -1) x y ↔ x ≥ y) := by
  unfold satisfies sign
  omega

theorem swapped (p : Signs) (x y : Int) : satisfies (reverse p) x y ↔ satisfies p y x := by
  have h : -sign (x-y) = sign (y-x) := by unfold sign; omega
  unfold satisfies reverse
  rw [h]

theorem denial (p : Signs) (x y : Int) : satisfies (deny p) x y ↔ ¬ satisfies p x y := Iff.rfl

theorem distinct : satisfies (deny (· = 1)) 0 0 ∧ ¬ satisfies (reverse (· = 1)) 0 0 := by
  unfold satisfies reverse deny sign
  omega

def needsNegation (p : Signs) := p (-1) ∧ ¬ p 1

def orient (p : Signs) [Decidable (needsNegation p)] : Signs :=
  if needsNegation p then reverse p else p

theorem directed (p : Signs) : needsNegation p ↔
    (∀ x y, satisfies p x y → x ≤ y) ∧ ∃ x y, satisfies p x y ∧ x < y := by
  constructor
  · intro h
    refine ⟨?_,0,1,h.1,by decide⟩
    intro x y yes
    apply Int.le_of_not_gt
    intro bad
    have e : sign (x-y) = 1 := by unfold sign; omega
    exact h.2 (e ▸ (show p (sign (x-y)) from yes))
  · rintro ⟨all, x, y, yes, lt⟩
    have e : sign (x-y) = -1 := by unfold sign; omega
    refine ⟨e ▸ (show p (sign (x-y)) from yes),?_⟩
    intro h
    exact (by decide : ¬ (1 : Int) ≤ 0) (all 1 0 h)

theorem normalized (p : Signs) [Decidable (needsNegation p)] (x y : Int) :
    ¬ needsNegation (orient p) ∧
    (satisfies (orient p) x y ↔
      if needsNegation p then satisfies p y x else satisfies p x y) := by
  unfold orient
  split
  · rename_i h
    refine ⟨fun g => h.2 ?_,swapped p x y⟩
    exact g.1
  · exact ⟨‹_›,Iff.rfl⟩

def sample (xs : List Int) (p q : Signs) (s : Int) :=
  ∃ x ∈ xs, ∃ y ∈ xs, p (sign x) ∧ q (sign y) ∧ sign (x+y) = s

def plus := sample [-2,-1,0,1,2]

def small (x y : Int) : Int :=
  if 0 < x ∧ 0 < x+y then 2 else if x < 0 ∧ x+y < 0 then -2 else sign x

theorem compact (x y : Int) :
    small x y ∈ [-2,-1,0,1,2] ∧ sign (small x y) = sign x := by
  simp only [List.mem_cons, List.not_mem_nil]
  unfold small sign
  omega

theorem compactSum (x y : Int) : sign (small x y + small y x) = sign (x+y) := by
  unfold small sign
  omega

theorem includeSum {p q : Signs} {x y : Int} (h : p (sign x)) (g : q (sign y)) :
    plus p q (sign (x+y)) := by
  obtain ⟨a,b⟩ := compact x y
  obtain ⟨c,d⟩ := compact y x
  exact ⟨_,a,_,c,b.symm ▸ h,d.symm ▸ g,compactSum x y⟩

theorem exactSign (p q : Signs) (s : Int) :
    plus p q s ↔ ∃ x y, p (sign x) ∧ q (sign y) ∧ sign (x+y) = s := by
  constructor
  · rintro ⟨x,_,y,_,a,b,c⟩
    exact ⟨x,y,a,b,c⟩
  · rintro ⟨x,y,a,b,rfl⟩
    exact includeSum a b

theorem least {p q r : Signs}
    (sound : ∀ x y, p (sign x) → q (sign y) → r (sign (x+y))) :
    ∀ s, plus p q s → r s := by
  rintro s ⟨x,_,y,_,a,b,rfl⟩
  exact sound x y a b

theorem unitMiss :
    plus (· = 1) (· = -1) 1 ∧ ¬sample [-1,0,1] (· = 1) (· = -1) 1 := by
  refine ⟨(exactSign _ _ _).mpr ⟨2,-1,rfl,rfl,rfl⟩, ?_⟩
  rintro ⟨x,h,y,g,hx,hy,hz⟩
  simp only [List.mem_cons, List.not_mem_nil, or_false] at h g
  rcases h with rfl | rfl | rfl <;> rcases g with rfl | rfl | rfl <;> contradiction

theorem shared :
    plus (· = 1) (· = -1) 1 ∧ ∀ x : Int, 0 < x → sign (x + -x) ≠ 1 := by
  refine ⟨unitMiss.1, ?_⟩
  intro x _
  unfold sign
  omega

theorem product (x y : Int) : sign (x*y) = sign x * sign y := by
  rw [native, native, native, Int.sign_mul]

def times (p q : Signs) (s : Int) :=
  ∃ x ∈ [-2,-1,0,1,2], ∃ y ∈ [-2,-1,0,1,2], p (sign x) ∧ q (sign y) ∧ sign (x*y) = s

theorem exactProduct (p q : Signs) (s : Int) :
    times p q s ↔ ∃ x y, p (sign x) ∧ q (sign y) ∧ sign (x*y) = s := by
  constructor
  · rintro ⟨x,_,y,_,a,b,c⟩
    exact ⟨x,y,a,b,c⟩
  · rintro ⟨x,y,a,b,rfl⟩
    obtain ⟨mx,hx⟩ := compact x y
    obtain ⟨my,hy⟩ := compact y x
    refine ⟨_,mx,_,my,hx.symm ▸ a,hy.symm ▸ b,?_⟩
    rw [product, product, hx, hy]

theorem grow {k : Int} (hk : 0 < k) (x : Int) : sign (k*x) = sign x := by
  rw [product, native k, Int.sign_eq_one_iff_pos.mpr hk, Int.one_mul]

/- Two attainable sets may be sparse (for example all multiples of 7).
   Closure under positive integer dilation is sufficient to combine their
   signs exactly, even when a sample by itself is not attainable. -/
def shape (p : Int → Prop) (s : Int) := ∃ x, p x ∧ sign x = s

def closed (p : Int → Prop) := ∀ k x, 0 < k → p x → p (k*x)

def sums (p q : Int → Prop) (z : Int) := ∃ x y, p x ∧ q y ∧ x+y = z

theorem stretch {p : Int → Prop} (hp : closed p) {x : Int} (h : shape p (sign x)) :
    ∃ k, 0 < k ∧ p (k*x) := by
  obtain ⟨y,hy,eq⟩ := h
  by_cases hx : x = 0
  · subst x
    rw [native] at eq
    have hz := Int.sign_eq_zero_iff_zero.mp eq
    exact ⟨1,by decide,by rw [Int.mul_zero, ← hz]; exact hy⟩
  have nx : 0 < (x.natAbs : Int) := Int.natCast_pos.mpr (Int.natAbs_pos.mpr hx)
  rw [native, native] at eq
  have ny : y ≠ 0 := fun h => hx (Int.sign_eq_zero_iff_zero.mp
    (eq.symm.trans (Int.sign_eq_zero_iff_zero.mpr h)))
  refine ⟨y.natAbs,Int.natCast_pos.mpr (Int.natAbs_pos.mpr ny),?_⟩
  have same : (y.natAbs : Int) * x = (x.natAbs : Int) * y := by
    rw [← Int.sign_mul_self y, ← Int.sign_mul_self x, eq,
      Int.mul_assoc, Int.mul_assoc, Int.mul_comm y x]
  rw [same]
  exact hp _ _ nx hy

theorem combine {p q : Int → Prop} (hp : closed p) (hq : closed q) (s : Int) :
    plus (shape p) (shape q) s ↔ shape (sums p q) s := by
  constructor
  · rintro ⟨x,_,y,_,hx,hy,rfl⟩
    obtain ⟨m,hm,a⟩ := stretch hp hx
    obtain ⟨n,hn,b⟩ := stretch hq hy
    refine ⟨(n*m)*(x+y), ⟨_,_,hp n _ hn a,hq m _ hm b,?_⟩,grow (Int.mul_pos hn hm) _⟩
    rw [Int.mul_add, Int.mul_assoc, Int.mul_assoc, Int.mul_left_comm m n y]
  · rintro ⟨_,⟨x,y,hx,hy,rfl⟩,rfl⟩
    exact includeSum ⟨x,hx,rfl⟩ ⟨y,hy,rfl⟩

-- Each leaf has an independent witness, even if two leaves use the same predicate.
inductive Term where
  | atom (p : Signs)
  | times (k : Int) (a : Term)
  | add (a b : Term)

def scale (k : Int) (p : Signs) (s : Int) := ∃ t, p t ∧ sign k * t = s

def report : Term → Signs
  | .atom p => fun s => s ∈ [-1,0,1] ∧ p s
  | .times k a => scale k (report a)
  | .add a b => plus (report a) (report b)

def values : Term → Int → Prop
  | .atom p => fun x => p (sign x)
  | .times k a => fun z => ∃ x, values a x ∧ k*x = z
  | .add a b => sums (values a) (values b)

theorem dilation (t : Term) : closed (values t) := by
  induction t with
  | atom p =>
    intro k x hk h
    simp only [values, grow hk] at *
    exact h
  | times w a ih =>
    rintro k _ hk ⟨x,h,rfl⟩
    exact ⟨_,ih k x hk h,Int.mul_left_comm w k x⟩
  | add a b ia ib =>
    rintro k _ hk ⟨x,y,h,g,rfl⟩
    exact ⟨_,_,ia k x hk h,ib k y hk g,(Int.mul_add k x y).symm⟩

theorem independent (t : Term) (s : Int) : report t s ↔ shape (values t) s := by
  induction t generalizing s with
  | atom p =>
    constructor
    · rintro ⟨h,g⟩
      have fixed : sign s = s := by
        simp only [List.mem_cons, List.not_mem_nil, or_false] at h
        rcases h with rfl | rfl | rfl <;> rfl
      exact ⟨s,show p (sign s) from fixed.symm ▸ g,fixed⟩
    · rintro ⟨x,h,rfl⟩
      refine ⟨?_,h⟩
      simp only [List.mem_cons, List.not_mem_nil, or_false]
      unfold sign
      omega
  | times k a ih =>
    constructor
    · rintro ⟨u,h,rfl⟩
      obtain ⟨x,g,rfl⟩ := (ih u).mp h
      exact ⟨k*x,⟨x,g,rfl⟩,product k x⟩
    · rintro ⟨_,⟨x,g,rfl⟩,rfl⟩
      exact ⟨_,(ih _).mpr ⟨x,g,rfl⟩,(product k x).symm⟩
  | add a b ia ib =>
    rw [report, values, ← combine (dilation a) (dilation b)]
    constructor
    · rintro ⟨x,h,y,g,hx,hy,e⟩
      exact ⟨x,h,y,g,(ia _).mp hx,(ib _).mp hy,e⟩
    · rintro ⟨x,h,y,g,hx,hy,e⟩
      exact ⟨x,h,y,g,(ia _).mpr hx,(ib _).mpr hy,e⟩

theorem strongest {t : Term} {s : Int} {r : Signs}
    (sound : ∀ x, values t x → r (sign x)) (yes : report t s) : r s := by
  obtain ⟨x,h,rfl⟩ := (independent t s).mp yes
  exact sound x h

theorem unboundedInputs :
    (∃ x y : Int, 0 < x ∧ 0 < y ∧ 2*x - 3*y = 0) ∧
    ¬∃ x y : Int, 0 < x ∧ x ≤ 2 ∧ 0 < y ∧ y ≤ 2 ∧ 2*x - 3*y = 0 := by
  exact ⟨⟨3,2,by decide⟩,by omega⟩

def allowed (p : Signs) (k : Int) := ∀ x, p (sign x) → 0 ≤ k*x

theorem permitted (p : Signs) (k : Int) :
    allowed p k ↔ ¬times p (· = sign k) (-1) := by
  rw [exactProduct]
  constructor
  · rintro ok ⟨x,y,h,e,g⟩
    rw [product, e, ← product, Int.mul_comm x k, native] at g
    exact Int.not_lt_of_ge (ok x h) (Int.sign_eq_neg_one_iff_neg.mp g)
  · intro h x g
    apply Int.le_of_not_gt
    intro bad
    apply h
    refine ⟨x,k,g,rfl,?_⟩
    rw [Int.mul_comm, native]
    exact Int.sign_eq_neg_one_iff_neg.mpr (by omega)

theorem admissible (p : Signs) (k : Int) :
    allowed p k ↔ ∀ s ∈ [-1,0,1], p s → 0 ≤ sign k * s := by
  have law (x : Int) : 0 ≤ k*x ↔ 0 ≤ sign k * sign x := by
    rw [← product]
    unfold sign
    omega
  constructor
  · intro h s mem hs
    have fixed : sign s = s := by
      simp only [List.mem_cons, List.not_mem_nil, or_false] at mem
      rcases mem with rfl | rfl | rfl <;> rfl
    have pos := (law s).mp (h s (fixed.symm ▸ hs))
    rw [fixed] at pos
    exact pos
  · intro h x hx
    apply (law x).mpr
    apply h _ _ hx
    simp only [List.mem_cons, List.not_mem_nil, or_false]
    unfold sign
    omega

theorem equationWeight (k : Int) : allowed (· = 0) k ∧ ∀ x : Int, x = 0 → k*x = 0 := by
  constructor
  · intro x h
    rw [native] at h
    rw [Int.sign_eq_zero_iff_zero.mp h, Int.mul_zero]
    exact Int.le_refl _
  · rintro x rfl
    exact Int.mul_zero _

theorem strictWeight (k : Int) : allowed (· = 1) k ↔ 0 ≤ k := by
  constructor
  · intro h
    have g := h 1 rfl
    rw [Int.mul_one] at g
    exact g
  · intro h x g
    rw [native] at g
    exact Int.mul_nonneg h (Int.le_of_lt (Int.sign_eq_one_iff_pos.mp g))

theorem zeroWeight (x : Int) : 0*x = 0 ∧ ¬ 0 < 0*x := by
  rw [Int.zero_mul]
  omega

theorem strictProduct {k x : Int} (hk : 0 ≤ k) (hx : 0 ≤ x) :
    0 < k*x ↔ 0 < k ∧ 0 < x := by
  constructor
  · intro h
    have g : k ≠ 0 ∧ x ≠ 0 := by
      constructor
      · rintro rfl
        rw [Int.zero_mul] at h
        omega
      · rintro rfl
        rw [Int.mul_zero] at h
        omega
    omega
  · exact fun h => Int.mul_pos h.1 h.2

-- A zero term never contributes strictness, including a zero-weighted strict premise.
def total : List (Int × Int) → Int
  | [] => 0
  | (k,x) :: tail => k*x + total tail

def strict (pair : Int × Int) := 0 < pair.1 ∧ 0 < pair.2

theorem positive (xs : List (Int × Int))
    (valid : ∀ a ∈ xs, (0 ≤ a.1 ∨ a.2 = 0) ∧ 0 ≤ a.2) :
    0 ≤ total xs ∧ (0 < total xs ↔ ∃ a ∈ xs, strict a) := by
  induction xs with
  | nil => simp [total]
  | cons a tail ih =>
    obtain ⟨k,x⟩ := a
    obtain ⟨hk,hx⟩ := valid (k,x) (.head _)
    change 0 ≤ k ∨ x = 0 at hk
    change 0 ≤ x at hx
    obtain ⟨h,g⟩ := ih fun a m => valid a (.tail _ m)
    have weight : 0 ≤ k*x ∧ (0 < k*x ↔ 0 < k ∧ 0 < x) := by
      rcases hk with h | rfl
      · exact ⟨Int.mul_nonneg h hx, strictProduct h hx⟩
      · rw [Int.mul_zero]
        omega
    simp only [total, List.mem_cons, or_and_right, exists_or, exists_eq_left, ← g]
    change _ ∧ (_ ↔ (0 < k ∧ 0 < x) ∨ 0 < total tail)
    omega

def relax (z : Int) := 0 ≤ z - 1

theorem integerShift (z : Int) : 0 < z ↔ relax z := by
  unfold relax
  omega

-- A rational with positive denominator d satisfies 0 < n/d iff 0 < n.
-- Shifting n/d by one requires 0 ≤ n-d, unlike the integer unit shift.
def rationalShift (n d : Int) := 0 ≤ n - d

theorem half : (0 : Int) < 2 ∧ (0 : Int) < 1 ∧ ¬rationalShift 1 2 := by unfold rationalShift; omega

def divided (k c x : Int) := c % k = 0 ∧ x = c / k

theorem exactDivision {k : Int} (hk : k ≠ 0) (c x : Int) :
    k*x = c ↔ divided k c x := by
  constructor
  · rintro rfl
    refine ⟨Int.dvd_iff_emod_eq_zero.mp ⟨x,rfl⟩,?_⟩
    rw [Int.mul_comm k x, Int.mul_ediv_cancel x hk]
  · rintro ⟨h,rfl⟩
    exact Int.mul_ediv_cancel' (Int.dvd_iff_emod_eq_zero.mpr h)

theorem impossible (k c : Int) (h : c % k ≠ 0) : ¬∃ x, k*x = c := by
  rintro ⟨x,g⟩
  exact h (Int.dvd_iff_emod_eq_zero.mp ⟨x,g.symm⟩)

theorem floor {k : Int} (hk : 0 < k) (c x : Int) :
    k*x ≤ c ↔ x ≤ c / k := by
  rw [Int.le_ediv_iff_mul_le hk, Int.mul_comm]

#print axioms native
#print axioms comparison
#print axioms swapped
#print axioms denial
#print axioms distinct
#print axioms directed
#print axioms normalized
#print axioms compact
#print axioms compactSum
#print axioms includeSum
#print axioms exactSign
#print axioms least
#print axioms unitMiss
#print axioms shared
#print axioms product
#print axioms exactProduct
#print axioms grow
#print axioms stretch
#print axioms combine
#print axioms dilation
#print axioms independent
#print axioms strongest
#print axioms unboundedInputs
#print axioms permitted
#print axioms admissible
#print axioms equationWeight
#print axioms strictWeight
#print axioms zeroWeight
#print axioms strictProduct
#print axioms positive
#print axioms integerShift
#print axioms half
#print axioms exactDivision
#print axioms impossible
#print axioms floor
end Lion.Signs
