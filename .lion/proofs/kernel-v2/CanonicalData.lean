import Effect

/- KERNEL.P3 (CanonicalData).
   Replaces opaque meta-level host types in Core Spine v2 with Lion's canonical
   data algebra:
   1. Exact rationals QRat (no IEEE-754 float drift: 1/3 + 1/3 + 1/3 = 1, 2^53+1 != 2^53).
   2. Canonical JSON + key-sorted deduplicated records + inductive ADTs + chase Unknowns.
   3. Unified Value-as-Schema (one fits relation shared by plain code, match, relations, and logic).
   4. Lisp-in-Logic deferral over Phase 1 Effect.Outcome (unbound variables strictly wait;
      once bound, evaluation matches plain Lisp identically and is goal-order independent). -/
namespace Lion.KernelV2.CanonicalData

open Lion.KernelV2.Effect

/-! ## 1. Exact Rationals (QRat) -/

structure QRat where
  num : Int
  den : Nat
  denPos : 0 < den
  deriving DecidableEq

namespace QRat

def ofInt (n : Int) : QRat := ⟨n, 1, Nat.zero_lt_one⟩

def equiv (a b : QRat) : Prop :=
  a.num * (b.den : Int) = b.num * (a.den : Int)

def eqB (a b : QRat) : Bool :=
  decide (a.num * (b.den : Int) = b.num * (a.den : Int))

def le (a b : QRat) : Prop :=
  a.num * (b.den : Int) ≤ b.num * (a.den : Int)

def leB (a b : QRat) : Bool :=
  decide (a.num * (b.den : Int) ≤ b.num * (a.den : Int))

def add (a b : QRat) : QRat :=
  ⟨a.num * (b.den : Int) + b.num * (a.den : Int), a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩

def neg (a : QRat) : QRat :=
  ⟨-a.num, a.den, a.denPos⟩

def mul (a b : QRat) : QRat :=
  ⟨a.num * b.num, a.den * b.den, Nat.mul_pos a.denPos b.denPos⟩

def isIntB (a : QRat) : Bool :=
  decide (a.num % (a.den : Int) = 0)

theorem eqB_iff (a b : QRat) : eqB a b = true ↔ equiv a b := by
  simp [eqB, equiv]

theorem leB_iff (a b : QRat) : leB a b = true ↔ le a b := by
  simp [leB, le]

theorem equiv_refl (a : QRat) : equiv a a := rfl

theorem equiv_symm {a b : QRat} (h : equiv a b) : equiv b a := h.symm

private theorem int_mul_cancel_pos {x y : Int} {d : Nat} (hd : 0 < d)
    (h : x * (d : Int) = y * (d : Int)) : x = y := by
  have hne : (d : Int) ≠ 0 := by omega
  exact Int.eq_of_mul_eq_mul_right hne h

theorem equiv_trans {a b c : QRat} (hab : equiv a b) (hbc : equiv b c) : equiv a c := by
  apply int_mul_cancel_pos b.denPos
  have h1 : a.num * (c.den : Int) * (b.den : Int) = (a.num * (b.den : Int)) * (c.den : Int) := by
    rw [Int.mul_right_comm]
  have h2 : c.num * (a.den : Int) * (b.den : Int) = (c.num * (b.den : Int)) * (a.den : Int) := by
    rw [Int.mul_right_comm]
  rw [h1, hab, Int.mul_assoc, Int.mul_comm (a.den : Int) (c.den : Int), ← Int.mul_assoc,
      hbc, Int.mul_assoc, Int.mul_comm (b.den : Int) (a.den : Int), ← Int.mul_assoc]

theorem add_comm (a b : QRat) : equiv (add a b) (add b a) := by
  unfold equiv add
  dsimp only
  rw [Int.add_comm (a.num * (b.den : Int)), Nat.mul_comm a.den b.den]

theorem add_zero (a : QRat) : equiv (add a (ofInt 0)) a := by
  unfold equiv add ofInt
  dsimp only
  simp

theorem add_neg (a : QRat) : equiv (add a (neg a)) (ofInt 0) := by
  unfold equiv add neg ofInt
  dsimp only
  have h : a.num * (a.den : Int) + -a.num * (a.den : Int) = 0 := by
    rw [Int.neg_mul, Int.add_right_neg]
  rw [h]
  simp

theorem mul_comm (a b : QRat) : equiv (mul a b) (mul b a) := by
  unfold equiv mul
  dsimp only
  rw [Int.mul_comm a.num b.num, Nat.mul_comm a.den b.den]

theorem le_refl (a : QRat) : le a a := Int.le_refl _

theorem le_antisymm {a b : QRat} (hab : le a b) (hba : le b a) : equiv a b :=
  Int.le_antisymm hab hba

theorem le_total (a b : QRat) : le a b ∨ le b a :=
  Int.le_total _ _

private theorem int_mul_le_cancel_pos {x y : Int} {d : Nat} (hd : 0 < d)
    (h : x * (d : Int) ≤ y * (d : Int)) : x ≤ y := by
  have hpos : (0 : Int) < (d : Int) := by omega
  by_cases hle : x ≤ y
  · exact hle
  · exfalso
    have hgt : y < x := by omega
    have hmul : y * (d : Int) < x * (d : Int) := Int.mul_lt_mul_of_pos_right hgt hpos
    omega

theorem le_trans {a b c : QRat} (hab : le a b) (hbc : le b c) : le a c := by
  apply int_mul_le_cancel_pos b.denPos
  have hb0 : (0 : Int) ≤ (b.den : Int) := by omega
  have ha0 : (0 : Int) ≤ (a.den : Int) := by omega
  have hc0 : (0 : Int) ≤ (c.den : Int) := by omega
  have h1 : a.num * (b.den : Int) * (c.den : Int) ≤ b.num * (a.den : Int) * (c.den : Int) :=
    Int.mul_le_mul_of_nonneg_right hab hc0
  have h2 : b.num * (c.den : Int) * (a.den : Int) ≤ c.num * (b.den : Int) * (a.den : Int) :=
    Int.mul_le_mul_of_nonneg_right hbc ha0
  have e1 : a.num * (c.den : Int) * (b.den : Int) = a.num * (b.den : Int) * (c.den : Int) := by
    rw [Int.mul_right_comm]
  have e2 : b.num * (a.den : Int) * (c.den : Int) = b.num * (c.den : Int) * (a.den : Int) := by
    rw [Int.mul_right_comm]
  have e3 : c.num * (b.den : Int) * (a.den : Int) = c.num * (a.den : Int) * (b.den : Int) := by
    rw [Int.mul_right_comm]
  rw [e1, ← e3]
  exact Int.le_trans h1 (e2 ▸ h2)

-- Canonical reduced rational via Nat.gcd.
def reduce (q : QRat) : QRat :=
  let g := Nat.gcd q.num.natAbs q.den
  have hg : 0 < g := Nat.gcd_pos_of_pos_right _ q.denPos
  have hd : 0 < q.den / g := Nat.div_pos (Nat.le_of_dvd q.denPos (Nat.gcd_dvd_right _ _)) hg
  ⟨q.num / (g : Int), q.den / g, hd⟩

private theorem div_mul_eq_mul_div_gcd (a : Int) (b g : Nat) (hg : 0 < g)
    (ha : g ∣ a.natAbs) (hb : g ∣ b) :
    (a / (g : Int)) * (b : Int) = a * ((b / g : Nat) : Int) := by
  rcases hb with ⟨kd, hkd⟩
  have hga : (g : Int) ∣ a := by
    rcases ha with ⟨k, hk⟩
    cases a with
    | ofNat m =>
      have hm : m = g * k := hk
      exact ⟨(k : Int), by rw [hm]; simp [Int.natCast_mul]⟩
    | negSucc m =>
      have hm : m + 1 = g * k := hk
      exact ⟨-(k : Int), by
        have : Int.negSucc m = -((m + 1 : Nat) : Int) := rfl
        rw [this, hm, Int.natCast_mul, Int.mul_neg]⟩
  rcases hga with ⟨kn, hkn⟩
  have hgnz : (g : Int) ≠ 0 := by omega
  have hdiv_b : b / g = kd := by rw [hkd, Nat.mul_div_cancel_left _ hg]
  have hdiv_a : a / (g : Int) = kn := by rw [hkn, Int.mul_ediv_cancel_left kn hgnz]
  rw [hdiv_b, hdiv_a, hkn, hkd, Int.natCast_mul, Int.mul_left_comm, ← Int.mul_assoc]

theorem reduce_equiv (q : QRat) : equiv (reduce q) q := by
  unfold equiv reduce
  dsimp only
  exact div_mul_eq_mul_div_gcd q.num q.den (Nat.gcd q.num.natAbs q.den)
    (Nat.gcd_pos_of_pos_right _ q.denPos)
    (Nat.gcd_dvd_left _ _)
    (Nat.gcd_dvd_right _ _)

end QRat

/-! ## 2. Canonical Key Order & Sorted-Deduplicated Records -/

def lexLt : List Nat → List Nat → Bool
  | [], [] => false
  | [], _ :: _ => true
  | _ :: _, [] => false
  | a :: as, b :: bs => if a < b then true else if b < a then false else lexLt as bs

theorem lexLt_irrefl (xs : List Nat) : lexLt xs xs = false := by
  induction xs with
  | nil => rfl
  | cons a as ih =>
    unfold lexLt
    have h1 : ¬ (a < a) := Nat.lt_irrefl a
    simp [h1, ih]

theorem lexLt_asym {xs ys : List Nat} (h : lexLt xs ys = true) : lexLt ys xs = false := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => cases h
    | cons _ _ => rfl
  | cons a as ih =>
    cases ys with
    | nil => cases h
    | cons b bs =>
      unfold lexLt at h ⊢
      by_cases hab : a < b
      · have hba : ¬ (b < a) := by omega
        simp [hba, hab]
      · by_cases hba : b < a
        · simp [hab, hba] at h
        · simp [hab, hba] at h ⊢
          exact ih h

theorem lexLt_trans {xs ys zs : List Nat}
    (hxy : lexLt xs ys = true) (hyz : lexLt ys zs = true) : lexLt xs zs = true := by
  induction xs generalizing ys zs with
  | nil =>
    cases ys with
    | nil => cases hxy
    | cons _ _ =>
      cases zs with
      | nil => cases hyz
      | cons _ _ => rfl
  | cons a as ih =>
    cases ys with
    | nil => cases hxy
    | cons b bs =>
      cases zs with
      | nil => cases hyz
      | cons c cs =>
        unfold lexLt at hxy hyz ⊢
        by_cases hab : a < b
        · by_cases hbc : b < c
          · have hac : a < c := by omega
            simp [hac]
          · by_cases hcb : c < b
            · simp [hbc, hcb] at hyz
            · have hac : a < c := by omega
              simp [hac]
        · by_cases hba : b < a
          · simp [hab, hba] at hxy
          · have heqab : a = b := by omega
            subst heqab
            simp [hab, hba] at hxy
            by_cases hac : a < c
            · simp [hac]
            · by_cases hca : c < a
              · simp [hac, hca] at hyz
              · simp [hac, hca] at hyz ⊢
                exact ih hxy hyz

theorem lexLt_trichotomy (xs ys : List Nat) :
    lexLt xs ys = true ∨ xs = ys ∨ lexLt ys xs = true := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => exact Or.inr (Or.inl rfl)
    | cons _ _ => exact Or.inl rfl
  | cons a as ih =>
    cases ys with
    | nil => exact Or.inr (Or.inr rfl)
    | cons b bs =>
      unfold lexLt
      by_cases hab : a < b
      · exact Or.inl (by simp [hab])
      · by_cases hba : b < a
        · exact Or.inr (Or.inr (by simp [hba]))
        · have heq : a = b := by omega
          subst heq
          rcases ih bs with h1 | h2 | h3
          · exact Or.inl (by simp [hab, h1])
          · subst h2; exact Or.inr (Or.inl rfl)
          · exact Or.inr (Or.inr (by simp [hab, h3]))

def keyCode (k : String) : List Nat :=
  k.data.map Char.toNat

def keyLt (a b : String) : Bool :=
  lexLt (keyCode a) (keyCode b)

private theorem char_toNat_inj {c1 c2 : Char} (h : c1.toNat = c2.toNat) : c1 = c2 := by
  have h1 := Char.ofNat_toNat c1
  have h2 := Char.ofNat_toNat c2
  rw [← h1, ← h2, h]

private theorem list_char_toNat_inj {xs ys : List Char}
    (h : xs.map Char.toNat = ys.map Char.toNat) : xs = ys := by
  induction xs generalizing ys with
  | nil => cases ys with | nil => rfl | cons _ _ => cases h
  | cons a as ih =>
    cases ys with
    | nil => cases h
    | cons b bs =>
      simp only [List.map_cons, List.cons.injEq] at h
      rw [char_toNat_inj h.1, ih h.2]

theorem keyCode_inj {a b : String} (h : keyCode a = keyCode b) : a = b := by
  cases a with
  | mk da =>
    cases b with
    | mk db =>
      congr
      exact list_char_toNat_inj h

theorem keyLt_irrefl (a : String) : keyLt a a = false := lexLt_irrefl _
theorem keyLt_asym {a b : String} (h : keyLt a b = true) : keyLt b a = false := lexLt_asym h
theorem keyLt_trans {a b c : String} (hab : keyLt a b = true) (hbc : keyLt b c = true) :
    keyLt a c = true := lexLt_trans hab hbc

theorem keyLt_trichotomy (a b : String) : keyLt a b = true ∨ a = b ∨ keyLt b a = true := by
  rcases lexLt_trichotomy (keyCode a) (keyCode b) with h1 | h2 | h3
  · exact Or.inl h1
  · exact Or.inr (Or.inl (keyCode_inj h2))
  · exact Or.inr (Or.inr h3)

-- Sorted unique-key association list operations (first-write-wins canonicalization).
def insertField {V : Type} (k : String) (v : V) : List (String × V) → List (String × V)
  | [] => [(k, v)]
  | (k', v') :: rest =>
    if keyLt k k' then (k, v) :: (k', v') :: rest
    else if k == k' then (k, v) :: rest
    else (k', v') :: insertField k v rest

def canonFields {V : Type} : List (String × V) → List (String × V)
  | [] => []
  | (k, v) :: rest => insertField k v (canonFields rest)

def StrictlySorted {V : Type} : List (String × V) → Prop
  | [] => True
  | [_] => True
  | (k1, _) :: (k2, v2) :: rest => keyLt k1 k2 = true ∧ StrictlySorted ((k2, v2) :: rest)

theorem insertField_sorted {V : Type} (k : String) (v : V) :
    ∀ fs : List (String × V), StrictlySorted fs → StrictlySorted (insertField k v fs)
  | [], _ => trivial
  | [(k', v')], _ => by
    unfold insertField
    by_cases hlt : keyLt k k' = true
    · simp [hlt, StrictlySorted]
    · by_cases heq : k = k'
      · subst heq; simp [keyLt_irrefl, StrictlySorted]
      · have hgt : keyLt k' k = true := by
          rcases keyLt_trichotomy k k' with h1 | h2 | h3
          · exact absurd h1 hlt
          · exact absurd h2 heq
          · exact h3
        have hbeq : (k == k') = false := beq_false_of_ne heq
        simp [hlt, hbeq, insertField, StrictlySorted, hgt]
  | (k1, v1) :: (k2, v2) :: rest, ⟨h12, hrest⟩ => by
    unfold insertField
    by_cases hlt : keyLt k k1 = true
    · simp [hlt, StrictlySorted, h12, hrest]
    · by_cases heq : k = k1
      · subst heq
        simp [keyLt_irrefl, StrictlySorted, h12, hrest]
      · have hgt : keyLt k1 k = true := by
          rcases keyLt_trichotomy k k1 with h1 | h2 | h3
          · exact absurd h1 hlt
          · exact absurd h2 heq
          · exact h3
        have hbeq : (k == k1) = false := beq_false_of_ne heq
        simp only [hlt, hbeq, Bool.false_eq_true, ↓reduceIte]
        have ih := insertField_sorted k v ((k2, v2) :: rest) hrest
        unfold insertField at ih ⊢
        by_cases hlt2 : keyLt k k2 = true
        · simp only [hlt2, ↓reduceIte] at ih ⊢
          exact ⟨hgt, ih⟩
        · by_cases heq2 : k = k2
          · subst heq2
            simp only [keyLt_irrefl, Bool.false_eq_true, ↓reduceIte, beq_self_eq_true] at ih ⊢
            exact ⟨hgt, ih⟩
          · have hbeq2 : (k == k2) = false := beq_false_of_ne heq2
            simp only [hlt2, hbeq2, Bool.false_eq_true, ↓reduceIte] at ih ⊢
            exact ⟨h12, ih⟩

theorem canonFields_sorted {V : Type} (fs : List (String × V)) :
    StrictlySorted (canonFields fs) := by
  induction fs with
  | nil => trivial
  | cons kv rest ih => exact insertField_sorted kv.1 kv.2 (canonFields rest) ih

-- On already strictly-sorted fields, inserting a strictly smaller head key prepends directly.
theorem insertField_lt_head {V : Type} {k k' : String} {v v' : V} {rest : List (String × V)}
    (h : keyLt k k' = true) :
    insertField k v ((k', v') :: rest) = (k, v) :: (k', v') :: rest := by
  simp [insertField, h]

theorem canonFields_of_sorted {V : Type} :
    ∀ fs : List (String × V), StrictlySorted fs → canonFields fs = fs
  | [], _ => rfl
  | [(_, _)], _ => rfl
  | (k1, v1) :: (k2, v2) :: rest, ⟨h12, hrest⟩ => by
    have ih := canonFields_of_sorted ((k2, v2) :: rest) hrest
    unfold canonFields
    rw [ih, insertField_lt_head h12]

theorem canonFields_idempotent {V : Type} (fs : List (String × V)) :
    canonFields (canonFields fs) = canonFields fs :=
  canonFields_of_sorted (canonFields fs) (canonFields_sorted fs)

-- Key-order invariance for distinct keys!
theorem canonFields_swap_distinct {V : Type} {k1 k2 : String} (v1 v2 : V) (hne : k1 ≠ k2) :
    canonFields [(k1, v1), (k2, v2)] = canonFields [(k2, v2), (k1, v1)] := by
  simp only [canonFields, insertField]
  rcases keyLt_trichotomy k1 k2 with h12 | heq | h21
  · have h21f : keyLt k2 k1 = false := keyLt_asym h12
    have hneq21 : (k2 == k1) = false := beq_false_of_ne hne.symm
    simp [h12, h21f, hneq21, insertField]
  · exact absurd heq hne
  · have h12f : keyLt k1 k2 = false := keyLt_asym h21
    have hneq12 : (k1 == k2) = false := beq_false_of_ne hne
    simp [h21, h12f, hneq12, insertField]

def lookupField {V : Type} (k : String) : List (String × V) → Option V
  | [] => none
  | (k', v) :: rest => if k == k' then some v else lookupField k rest

theorem lookupField_insertField_same {V : Type} (k : String) (v : V) (fs : List (String × V)) :
    lookupField k (insertField k v fs) = some v := by
  induction fs with
  | nil => simp [insertField, lookupField]
  | cons kv rest ih =>
    rcases kv with ⟨k', v'⟩
    unfold insertField
    by_cases hlt : keyLt k k' = true
    · simp [hlt, lookupField]
    · by_cases heq : k = k'
      · subst heq; simp [hlt, lookupField]
      · have hbeq : (k == k') = false := beq_false_of_ne heq
        simp [hlt, hbeq, lookupField, ih]

theorem lookupField_insertField_other {V : Type} {k q : String} (hne : q ≠ k) (v : V)
    (fs : List (String × V)) :
    lookupField q (insertField k v fs) = lookupField q fs := by
  induction fs with
  | nil =>
    have hbeq : (q == k) = false := beq_false_of_ne hne
    simp [insertField, lookupField, hbeq]
  | cons kv rest ih =>
    rcases kv with ⟨k', v'⟩
    unfold insertField
    have hbeq_qk : (q == k) = false := beq_false_of_ne hne
    by_cases hlt : keyLt k k' = true
    · simp [hlt, lookupField, hbeq_qk]
    · by_cases heq : k = k'
      · subst heq
        simp [hlt, lookupField, hbeq_qk]
      · have hbeq_kk' : (k == k') = false := beq_false_of_ne heq
        simp only [hlt, hbeq_kk', Bool.false_eq_true, ↓reduceIte, lookupField]
        split
        · rfl
        · exact ih

theorem lookupField_canonFields {V : Type} (q : String) (fs : List (String × V)) :
    lookupField q (canonFields fs) = lookupField q fs := by
  induction fs with
  | nil => rfl
  | cons kv rest ih =>
    rcases kv with ⟨k, v⟩
    simp only [canonFields]
    by_cases heq : q = k
    · subst heq
      rw [lookupField_insertField_same]
      simp [lookupField]
    · have hbeq : (q == k) = false := beq_false_of_ne heq
      rw [lookupField_insertField_other heq, ih]
      simp [lookupField, hbeq]

/-! ## 3. Canonical Lion Value Algebra (JSON + Exact Q + Sorted Records + ADTs + Unknowns) -/

inductive Val where
  | null
  | bool (b : Bool)
  | rat (q : QRat)
  | str (s : String)
  | arr (xs : List Val)
  | obj (fields : List (String × Val))
  | adt (tag : String) (args : List Val)
  | unknown (id : Nat)

mutual
def canonVal : Val → Val
  | .null => .null
  | .bool b => .bool b
  | .rat q => .rat (QRat.reduce q)
  | .str s => .str s
  | .arr xs => .arr (canonValList xs)
  | .obj fs => .obj (canonFields (canonFieldList fs))
  | .adt tag xs => .adt tag (canonValList xs)
  | .unknown i => .unknown i

def canonValList : List Val → List Val
  | [] => []
  | x :: xs => canonVal x :: canonValList xs

def canonFieldList : List (String × Val) → List (String × Val)
  | [] => []
  | (k, v) :: fs => (k, canonVal v) :: canonFieldList fs
end

mutual
def rawValEqB : Val → Val → Bool
  | .null, .null => true
  | .bool a, .bool b => a == b
  | .rat a, .rat b => QRat.eqB a b
  | .str a, .str b => a == b
  | .arr xs, .arr ys => rawValListEqB xs ys
  | .obj fs, .obj gs => rawFieldListEqB fs gs
  | .adt t1 xs, .adt t2 ys => t1 == t2 && rawValListEqB xs ys
  | .unknown i, .unknown j => i == j
  | _, _ => false

def rawValListEqB : List Val → List Val → Bool
  | [], [] => true
  | x :: xs, y :: ys => rawValEqB x y && rawValListEqB xs ys
  | _, _ => false

def rawFieldListEqB : List (String × Val) → List (String × Val) → Bool
  | [], [] => true
  | (k1, v1) :: fs, (k2, v2) :: gs => k1 == k2 && rawValEqB v1 v2 && rawFieldListEqB fs gs
  | _, _ => false
end

def valEqB (a b : Val) : Bool :=
  rawValEqB (canonVal a) (canonVal b)

/-! ## 4. Unified Value-as-Schema -/

inductive Schema where
  | sAny
  | sNull
  | sBool
  | sInt
  | sRat
  | sStr
  | sRange (lo hi : QRat)
  | sLit (v : Val)
  | sArr (elem : Schema)
  | sObj (req : List (String × Schema))
  | sAdt (tag : String) (args : List Schema)
  | sAnd (a b : Schema)
  | sOr (a b : Schema)
  | sNot (a : Schema)
  | sEnum (vs : List Val)

mutual
def fits : Val → Schema → Bool
  | _, .sAny => true
  | .null, .sNull => true
  | .bool _, .sBool => true
  | .rat q, .sInt => QRat.isIntB q
  | .rat _, .sRat => true
  | .str _, .sStr => true
  | .rat q, .sRange lo hi => QRat.leB lo q && QRat.leB q hi
  | v, .sLit target => valEqB v target
  | .arr xs, .sArr elem => fitsAll xs elem
  | .obj fs, .sObj req => fitsFields (canonFields fs) req
  | .adt t xs, .sAdt tag argSchemas => t == tag && fitsZip xs argSchemas
  | v, .sAnd a b => fits v a && fits v b
  | v, .sOr a b => fits v a || fits v b
  | v, .sNot a => !(fits v a)
  | v, .sEnum vs => fitsEnum v vs
  | _, _ => false

def fitsAll : List Val → Schema → Bool
  | [], _ => true
  | x :: xs, s => fits x s && fitsAll xs s

def fitsZip : List Val → List Schema → Bool
  | [], [] => true
  | x :: xs, s :: ss => fits x s && fitsZip xs ss
  | _, _ => false

def fitsFields : List (String × Val) → List (String × Schema) → Bool
  | _, [] => true
  | fs, (k, s) :: rest =>
    match lookupField k fs with
    | some v => fits v s && fitsFields fs rest
    | none => false

def fitsEnum : Val → List Val → Bool
  | _, [] => false
  | v, x :: xs => valEqB v x || fitsEnum v xs
end

-- The four Lion contexts that evaluate schemas: plain code, pattern match,
-- relation row validation, and finite-domain logic goal binding.
def plainCheck (v : Val) (s : Schema) : Bool := fits v s
def matchBranchCheck (v : Val) (s : Schema) : Bool := fits v s
def relationRowCheck (row : List Val) (cols : List Schema) : Bool := fitsZip row cols
def logicGoalBind (dom : List Val) (s : Schema) : List Val := dom.filter (fun v => fits v s)

theorem schema_consistent_everywhere (v : Val) (s : Schema) (dom : List Val) :
    plainCheck v s = matchBranchCheck v s ∧
    relationRowCheck [v] [s] = plainCheck v s ∧
    (v ∈ logicGoalBind dom s ↔ v ∈ dom ∧ plainCheck v s = true) := by
  refine ⟨rfl, ?_, ?_⟩
  · simp [relationRowCheck, fitsZip, plainCheck]
  · simp [logicGoalBind, plainCheck]

theorem fits_range_sound (q lo hi : QRat) :
    fits (.rat q) (.sRange lo hi) = true ↔ QRat.le lo q ∧ QRat.le q hi := by
  simp [fits, QRat.leB_iff]

theorem fits_obj_key_order_invariant {k1 k2 : String} (v1 v2 : Val) (hne : k1 ≠ k2)
    (req : List (String × Schema)) :
    fits (.obj [(k1, v1), (k2, v2)]) (.sObj req) =
    fits (.obj [(k2, v2), (k1, v1)]) (.sObj req) := by
  simp [fits, canonFields_swap_distinct v1 v2 hne]

/-! ## 5. Lisp-in-Logic Deferral (Exact Equivalence + Goal-Order Independence) -/

inductive LExpr where
  | lit (v : Val)
  | var (name : String)
  | addRat (a b : LExpr)
  | eqVal (a b : LExpr)
  | fitsSchema (e : LExpr) (s : Schema)
  | ifThenElse (c t e : LExpr)

def freeVars : LExpr → List String
  | .lit _ => []
  | .var x => [x]
  | .addRat a b => freeVars a ++ freeVars b
  | .eqVal a b => freeVars a ++ freeVars b
  | .fitsSchema e _ => freeVars e
  | .ifThenElse c t e => freeVars c ++ freeVars t ++ freeVars e

-- Plain total Lisp evaluation.
def evalPlain (env : String → Val) : LExpr → Option Val
  | .lit v => some v
  | .var x => some (env x)
  | .addRat a b =>
    match evalPlain env a, evalPlain env b with
    | some (.rat qa), some (.rat qb) => some (.rat (QRat.add qa qb))
    | _, _ => none
  | .eqVal a b =>
    match evalPlain env a, evalPlain env b with
    | some va, some vb => some (.bool (valEqB va vb))
    | _, _ => none
  | .fitsSchema e s =>
    match evalPlain env e with
    | some v => some (.bool (fits v s))
    | none => none
  | .ifThenElse c t e =>
    match evalPlain env c with
    | some (.bool true) => evalPlain env t
    | some (.bool false) => evalPlain env e
    | _ => none

-- Logic-rule evaluation with Phase 1 Effect.Outcome deferral:
-- any unbound variable returns Outcome.wait (never silently coerces to null/false).
def evalLogic (env : String → Option Val) : LExpr → Outcome Val String
  | .lit v => .ok v
  | .var x =>
    match env x with
    | some v => .ok v
    | none => .wait
  | .addRat a b =>
    match evalLogic env a with
    | .ok (.rat qa) =>
      match evalLogic env b with
      | .ok (.rat qb) => .ok (.rat (QRat.add qa qb))
      | .ok _ => .err "type"
      | .err e => .err e
      | .wait => .wait
      | .outOfFuel => .outOfFuel
      | .blocked => .blocked
    | .ok _ => .err "type"
    | .err e => .err e
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | .eqVal a b =>
    match evalLogic env a with
    | .ok va =>
      match evalLogic env b with
      | .ok vb => .ok (.bool (valEqB va vb))
      | .err e => .err e
      | .wait => .wait
      | .outOfFuel => .outOfFuel
      | .blocked => .blocked
    | .err e => .err e
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | .fitsSchema e s =>
    match evalLogic env e with
    | .ok v => .ok (.bool (fits v s))
    | .err err => .err err
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked
  | .ifThenElse c t e =>
    match evalLogic env c with
    | .ok (.bool true) => evalLogic env t
    | .ok (.bool false) => evalLogic env e
    | .ok _ => .err "type"
    | .err err => .err err
    | .wait => .wait
    | .outOfFuel => .outOfFuel
    | .blocked => .blocked

-- Goal-order independence: if two partial bindings agree on freeVars e,
-- evalLogic produces the identical outcome regardless of binding order.
theorem evalLogic_order_independent (e : LExpr) (env1 env2 : String → Option Val)
    (hagree : ∀ x, x ∈ freeVars e → env1 x = env2 x) :
    evalLogic env1 e = evalLogic env2 e := by
  induction e with
  | lit v => rfl
  | var x =>
    simp only [evalLogic]
    rw [hagree x (by simp [freeVars])]
  | addRat a b iha ihb =>
    simp only [evalLogic]
    rw [iha (fun x hx => hagree x (by simp [freeVars, hx])),
        ihb (fun x hx => hagree x (by simp [freeVars, hx]))]
  | eqVal a b iha ihb =>
    simp only [evalLogic]
    rw [iha (fun x hx => hagree x (by simp [freeVars, hx])),
        ihb (fun x hx => hagree x (by simp [freeVars, hx]))]
  | fitsSchema e s ih =>
    simp only [evalLogic]
    rw [ih (fun x hx => hagree x (by simp [freeVars, hx]))]
  | ifThenElse c t e ihc iht ihe =>
    simp only [evalLogic]
    rw [ihc (fun x hx => hagree x (by simp [freeVars, hx])),
        iht (fun x hx => hagree x (by simp [freeVars, hx])),
        ihe (fun x hx => hagree x (by simp [freeVars, hx]))]

-- Once all freeVars are bound to match a total env, Lisp-in-Logic never waits
-- and agrees identically with plain Lisp evaluation!
def MatchesPlain : Option Val → Outcome Val String → Prop
  | some v, .ok v' => v = v'
  | none, .err _ => True
  | _, _ => False

theorem evalLogic_complete_eq_plain (e : LExpr)
    (penv : String → Option Val) (tenv : String → Val)
    (hbound : ∀ x, x ∈ freeVars e → penv x = some (tenv x)) :
    MatchesPlain (evalPlain tenv e) (evalLogic penv e) := by
  induction e with
  | lit v => rfl
  | var x =>
    have hx := hbound x (by simp [freeVars])
    simp [evalPlain, evalLogic, hx, MatchesPlain]
  | addRat a b iha ihb =>
    have ha := iha (fun x hx => hbound x (by simp [freeVars, hx]))
    have hb := ihb (fun x hx => hbound x (by simp [freeVars, hx]))
    unfold evalPlain evalLogic
    cases hpa : evalPlain tenv a <;> cases hla : evalLogic penv a <;>
      simp [hpa, hla, MatchesPlain] at ha
    · trivial
    · subst ha
      rename_i va
      cases va with
      | rat qa =>
        cases hpb : evalPlain tenv b <;> cases hlb : evalLogic penv b <;>
          simp [hpb, hlb, MatchesPlain] at hb
        · trivial
        · subst hb
          rename_i vb
          cases vb with
          | rat qb => rfl
          | null | bool _ | str _ | arr _ | obj _ | adt _ _ | unknown _ => trivial
      | null | bool _ | str _ | arr _ | obj _ | adt _ _ | unknown _ => trivial
  | eqVal a b iha ihb =>
    have ha := iha (fun x hx => hbound x (by simp [freeVars, hx]))
    have hb := ihb (fun x hx => hbound x (by simp [freeVars, hx]))
    unfold evalPlain evalLogic
    cases hpa : evalPlain tenv a <;> cases hla : evalLogic penv a <;>
      simp [hpa, hla, MatchesPlain] at ha
    · trivial
    · subst ha
      cases hpb : evalPlain tenv b <;> cases hlb : evalLogic penv b <;>
        simp [hpb, hlb, MatchesPlain] at hb
      · trivial
      · subst hb; rfl
  | fitsSchema e s ih =>
    have he := ih (fun x hx => hbound x (by simp [freeVars, hx]))
    unfold evalPlain evalLogic
    cases hp : evalPlain tenv e <;> cases hl : evalLogic penv e <;>
      simp [hp, hl, MatchesPlain] at he
    · trivial
    · subst he; rfl
  | ifThenElse c t e ihc iht ihe =>
    have hc := ihc (fun x hx => hbound x (by simp [freeVars, hx]))
    have ht := iht (fun x hx => hbound x (by simp [freeVars, hx]))
    have he := ihe (fun x hx => hbound x (by simp [freeVars, hx]))
    unfold evalPlain evalLogic
    cases hpc : evalPlain tenv c <;> cases hlc : evalLogic penv c <;>
      simp [hpc, hlc, MatchesPlain] at hc
    · trivial
    · subst hc
      rename_i vc
      cases vc with
      | bool b =>
        cases b
        · exact he
        · exact ht
      | null | rat _ | str _ | arr _ | obj _ | adt _ _ | unknown _ => trivial

/-! ## 6. Concrete Positive & Negative Controls -/

namespace Controls

def oneThird : QRat := ⟨1, 3, by decide⟩

theorem third_plus_third_plus_third :
    QRat.equiv (QRat.add (QRat.add oneThird oneThird) oneThird) (QRat.ofInt 1) := by
  unfold QRat.equiv QRat.add QRat.ofInt oneThird
  decide

theorem above_float53_distinct :
    ¬ QRat.equiv (QRat.ofInt (9007199254740993)) (QRat.ofInt (9007199254740992)) := by
  unfold QRat.equiv QRat.ofInt
  decide

theorem obj_order_invariant_example :
    canonFields [("b", Val.bool true), ("a", Val.null)] =
    canonFields [("a", Val.null), ("b", Val.bool true)] := by
  exact canonFields_swap_distinct (Val.bool true) Val.null (by decide)

theorem adt_schema_rejects_wrong_tag :
    fits (.adt "Err" [.str "boom"]) (.sAdt "Ok" [.sInt]) = false ∧
    fits (.adt "Ok" [.rat (QRat.ofInt 7)]) (.sAdt "Ok" [.sInt]) = true := by
  simp [fits, fitsZip, QRat.isIntB, QRat.ofInt]

theorem unbound_var_must_wait :
    evalLogic (fun _ => none) (.addRat (.var "x") (.lit (.rat (QRat.ofInt 1)))) = Outcome.wait :=
  rfl

theorem unknown_distinct_from_null :
    valEqB (.unknown 0) .null = false ∧ valEqB (.unknown 0) (.unknown 0) = true := by
  decide

end Controls

#print axioms QRat.equiv_trans
#print axioms QRat.le_trans
#print axioms QRat.reduce_equiv
#print axioms canonFields_sorted
#print axioms canonFields_idempotent
#print axioms canonFields_swap_distinct
#print axioms schema_consistent_everywhere
#print axioms evalLogic_order_independent
#print axioms evalLogic_complete_eq_plain
#print axioms Controls.third_plus_third_plus_third
#print axioms Controls.above_float53_distinct
#print axioms Controls.unbound_var_must_wait

end Lion.KernelV2.CanonicalData
