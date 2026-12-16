import Std

/- GF.RANK. A head maps to its clauses. Facts have an empty body.
   n is the finite cost cutoff and n+1 the distinguished top value.
   The checker theorem is conditional on acceptance. It does not require
   a solver, any fixed choice of heights, or a bound on the atom type. -/
namespace Lion.Rank.Local

inductive Lit (A : Type) where
  | pos (a : A)
  | neg (a : A)

abbrev Rules (A : Type) := A → List (List (Lit A))
abbrev Region (A : Type) := A → Prop

structure Table (A : Type) where
  P : A → Nat
  N : A → Nat
  height : A → Nat

variable {A : Type}

def cost (t : Table A) : Lit A → Nat
  | .pos a => t.P a
  | .neg a => t.N a

def opposite (t : Table A) : Lit A → Nat
  | .pos a => t.N a
  | .neg a => t.P a

-- Only same-cost denial children need a tie breaker.
def descends (t : Table A) (a : A) : Lit A → Prop
  | .pos c => t.N c = t.N a → t.height c < t.height a
  | .neg _ => True

structure Accept (r : Rules A) (n : Nat) (t : Table A) : Prop where
  capP : ∀ a, t.P a ≤ n + 1
  capN : ∀ a, t.N a ≤ n + 1
  start : ∀ a, 0 < t.P a
  positive : ∀ a d, d < n → (t.P a ≤ d + 1 ↔
    ∃ b ∈ r a, ∀ l ∈ b, cost t l ≤ d)
  negative : ∀ a d, d ≤ n → (t.N a ≤ d ↔
    ∀ b ∈ r a, ∃ l ∈ b, opposite t l ≤ d)
  support : ∀ a, 0 < t.N a →
    ∃ b ∈ r a, ∀ l ∈ b, t.N a ≤ opposite t l ∧ descends t a l

def P (t : Table A) (d : Nat) : Region A := fun a => t.P a ≤ d
def W (t : Table A) (d : Nat) : Region A := fun a => d < t.N a

-- x is the positive input and y the set against which negation is tested.
def holds (x y : Region A) : Lit A → Prop
  | .pos a => x a
  | .neg a => ¬ y a

def Step (r : Rules A) (x y : Region A) : Region A :=
  fun a => ∃ b ∈ r a, ∀ l ∈ b, holds x y l

def Closed (r : Rules A) (y x : Region A) := ∀ a, Step r x y a → x a

def Least (r : Rules A) (y : Region A) : Region A :=
  fun a => ∀ x, Closed r y x → x a

-- Defined solely by the program, independently of any certificate.
def layer (r : Rules A) : Nat → Region A
  | 0 => fun _ => False
  | d+1 => Step r (layer r d) (Least r (layer r d))

variable {r : Rules A} {n d : Nat} {t u : Table A} {x y x' y' : Region A}

theorem stepMap (hx : ∀ a, x a → x' a) (hy : ∀ a, y' a → y a) (a : A) :
    Step r x y a → Step r x' y' a := by
  rintro ⟨b,hb,h⟩
  refine ⟨b,hb,?_⟩
  intro l hl
  cases l with
  | pos c => exact hx c (h _ hl)
  | neg c => exact fun h' => h _ hl (hy c h')

theorem leastMap (hy : ∀ a, y' a → y a) (a : A) :
    Least r y a → Least r y' a :=
  fun h z closed => h z (fun c s => closed c (stepMap (fun _ h => h) hy c s))

theorem closedW (ok : Accept r n t) (hd : d ≤ n) : Closed r (P t d) (W t d) := by
  rintro a ⟨b,hb,h⟩
  apply Nat.lt_of_not_ge
  intro low
  obtain ⟨l,hl,cheap⟩ := (ok.negative a d hd).mp low b hb
  cases l with
  | pos c => exact Nat.not_le.mpr (h _ hl) cheap
  | neg c => exact h _ hl cheap

-- The outer fuel covers the distance up to top. A strict increase in
-- denial cost consumes one unit. Equal denial costs consume height.
theorem leastW (ok : Accept r n t) (closed : Closed r (P t d) x) (a : A) :
    W t d a → x a := by
  have descend : ∀ k m c, n+1 < k + t.N c → t.height c < m → W t d c → x c := by
    intro k
    induction k with
    | zero =>
      intro m c fuel _ _
      rw [Nat.zero_add] at fuel
      exact False.elim (Nat.not_lt.mpr (ok.capN c) fuel)
    | succ k outer =>
      intro m
      induction m with
      | zero =>
        intro c _ h _
        exact False.elim (Nat.not_lt_zero _ h)
      | succ m inner =>
        intro c fuel height live
        obtain ⟨b,hb,h⟩ := ok.support c (Nat.lt_of_le_of_lt (Nat.zero_le d) live)
        apply closed c
        refine ⟨b,hb,?_⟩
        intro l hl
        obtain ⟨atLeast,tie⟩ := h l hl
        cases l with
        | neg z => exact Nat.not_le.mpr (Nat.lt_of_lt_of_le live atLeast)
        | pos z =>
          have child : W t d z := Nat.lt_of_lt_of_le live atLeast
          cases Nat.lt_or_eq_of_le atLeast with
          | inl up =>
            rw [Nat.succ_add] at fuel
            exact outer (t.height z + 1) z
              (Nat.lt_of_lt_of_le fuel (Nat.add_le_add_left up k)) (Nat.lt_succ_self _) child
          | inr flat =>
            have smaller := Nat.lt_of_lt_of_le (tie flat.symm) (Nat.le_of_lt_succ height)
            change t.N c = t.N z at flat
            rw [flat] at fuel
            exact inner z fuel smaller child
  exact descend (n+1+1) (t.height a + 1) a
    (Nat.lt_add_right _ (Nat.lt_succ_self _)) (Nat.lt_succ_self _)

theorem wExact (ok : Accept r n t) (hd : d ≤ n) (a : A) :
    W t d a ↔ Least r (P t d) a :=
  ⟨fun h _ closed => leastW ok closed a h, fun h => h _ (closedW ok hd)⟩

theorem positiveStep (ok : Accept r n t) (hd : d < n) (a : A) :
    P t (d+1) a ↔ Step r (P t d) (W t d) a := by
  have bit : ∀ l, cost t l ≤ d ↔ holds (P t d) (W t d) l := by
    intro l
    cases l with
    | pos => exact Iff.rfl
    | neg => exact Nat.not_lt.symm
  apply (ok.positive a d hd).trans
  constructor
  · rintro ⟨b,hb,h⟩
    exact ⟨b,hb,fun l hl => (bit l).mp (h l hl)⟩
  · rintro ⟨b,hb,h⟩
    exact ⟨b,hb,fun l hl => (bit l).mpr (h l hl)⟩

theorem exactP (ok : Accept r n t) (hd : d ≤ n) (a : A) :
    P t d a ↔ layer r d a := by
  induction d generalizing a with
  | zero => exact ⟨Nat.not_le.mpr (ok.start a),False.elim⟩
  | succ d ih =>
    have prev := ih (Nat.le_of_lt hd)
    have w (c : A) : W t d c ↔ Least r (layer r d) c :=
      (wExact ok (Nat.le_of_lt hd) c).trans
        ⟨leastMap (fun z => (prev z).mpr) c,leastMap (fun z => (prev z).mp) c⟩
    exact (positiveStep ok hd a).trans
      ⟨stepMap (fun c => (prev c).mp) (fun c => (w c).mpr) a,
       stepMap (fun c => (prev c).mpr) (fun c => (w c).mp) a⟩

theorem exactN (ok : Accept r n t) (hd : d ≤ n) (a : A) :
    t.N a ≤ d ↔ ¬ Least r (layer r d) a := by
  have prev := exactP ok hd
  have w : W t d a ↔ Least r (layer r d) a :=
    (wExact ok hd a).trans
      ⟨leastMap (fun z => (prev z).mpr) a,leastMap (fun z => (prev z).mp) a⟩
  exact ⟨fun h nc => Nat.not_lt.mpr h (w.mpr nc),
    fun h => Nat.le_of_not_gt (fun live => h (w.mp live))⟩

-- Testing through n distinguishes every value including top n+1.
theorem cuts {p q : Nat} (hp : p ≤ n+1) (hq : q ≤ n+1)
    (same : ∀ j, j ≤ n → (p ≤ j ↔ q ≤ j)) : p = q := by
  apply Nat.le_antisymm
  · apply Nat.le_of_not_gt
    intro lt
    have h := Nat.le_of_lt_succ (Nat.lt_of_lt_of_le lt hp)
    exact Nat.not_le.mpr lt ((same q h).mpr (Nat.le_refl q))
  · apply Nat.le_of_not_gt
    intro lt
    have h := Nat.le_of_lt_succ (Nat.lt_of_lt_of_le lt hq)
    exact Nat.not_le.mpr lt ((same p h).mp (Nat.le_refl p))

-- Only the costs must be unique. The auxiliary heights may differ.
theorem unique (ok : Accept r n t) (ok' : Accept r n u) (a : A) :
    t.P a = u.P a ∧ t.N a = u.N a :=
  ⟨cuts (ok.capP a) (ok'.capP a)
    (fun _ h => (exactP ok h a).trans (exactP ok' h a).symm),
   cuts (ok.capN a) (ok'.capN a)
    (fun _ h => (exactN ok h a).trans (exactN ok' h a).symm)⟩

#print axioms stepMap
#print axioms leastMap
#print axioms closedW
#print axioms leastW
#print axioms wExact
#print axioms positiveStep
#print axioms exactP
#print axioms exactN
#print axioms cuts
#print axioms unique

end Lion.Rank.Local
