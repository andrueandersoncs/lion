import Std

namespace Lion.Orbits

-- K indexes numeric slots (arguments and both terms' literals), B bits.
-- A numeric result is computed as a slot, then read once at the boundary.
variable {K B I C : Type}

structure Env (K B : Type) where
  num : K → Int
  bit : B → Bool

inductive Ty where
  | num | bit

def Value (K : Type) : Ty → Type
  | .num => K
  | .bit => Bool

inductive Expr (K B : Type) : Ty → Type where
  | slot (i : K) : Expr K B .num
  | flag (i : B) : Expr K B .bit
  | lit (v : Bool) : Expr K B .bit
  | neg (a : Expr K B .bit) : Expr K B .bit
  | combine (op : Bool → Bool → Bool) (a b : Expr K B .bit) : Expr K B .bit
  | cmp (test : Bool × Bool → Bool) (a b : Expr K B .num) : Expr K B .bit
  | extreme (high : Bool) (a b : Expr K B .num) : Expr K B .num
  | branch {t : Ty} (guard : Expr K B .bit) (yes no : Expr K B t) : Expr K B t

-- Strictly less, equal. Any order test can use these two bits.
def order (x y : Int) := (decide (x < y), decide (x = y))

def Same (x y : Env K B) :=
  (∀ i j, order (x.num i) (x.num j) = order (y.num i) (y.num j)) ∧
    ∀ b, x.bit b = y.bit b

def pick (x : Env K B) (high : Bool) (i j : K) :=
  if (order (x.num i) (x.num j)).1 == high then j else i

def eval (x : Env K B) : {t : Ty} → Expr K B t → Value K t
  | _, .slot i => i
  | _, .flag i => x.bit i
  | _, .lit v => v
  | _, .neg a => !(eval x a)
  | _, .combine op a b => op (eval x a) (eval x b)
  | _, .cmp test a b => test (order (x.num (eval x a)) (x.num (eval x b)))
  | _, .extreme high a b => pick x high (eval x a) (eval x b)
  | _, .branch g a b => cond (eval x g) (eval x a) (eval x b)

variable {t : Ty} {x y : Env K B}

theorem selected (h : Same x y) (e : Expr K B t) : eval x e = eval y e := by
  induction e with
  | slot | lit => rfl
  | flag i => exact h.2 i
  | neg _ ih => rw [eval,eval,ih]
  | combine _ _ _ u v => rw [eval,eval,u,v]
  | cmp _ _ _ u v => rw [eval,eval,u,v,h.1]
  | extreme high a b u v => rw [eval,eval,u,v,pick,pick,h.1]
  | branch _ _ _ g u v => rw [eval,eval,g,u,v]

def read (x : Env K B) : {t : Ty} → Expr K B t → Value Int t
  | .num, e => x.num (eval x e)
  | .bit, e => eval x e

-- Equal numeric results need not be the same selected position. Ties
-- between different slots are exactly the second bit of order.
theorem tie (h : Same x y) (i j : K) : x.num i = x.num j ↔ y.num i = y.num j := by
  have bit : decide (x.num i = x.num j) = decide (y.num i = y.num j) :=
    congrArg Prod.snd (h.1 i j)
  exact ⟨fun e => of_decide_eq_true (bit.symm.trans (decide_eq_true e)),
    fun e => of_decide_eq_true (bit.trans (decide_eq_true e))⟩

theorem agreement (h : Same x y) (a b : Expr K B t) :
    read x a = read x b ↔ read y a = read y b := by
  cases t with
  | bit =>
    change eval x a = eval x b ↔ eval y a = eval y b
    rw [selected h a, selected h b]
  | num =>
    change x.num (eval x a) = x.num (eval x b) ↔ y.num (eval y a) = y.num (eval y b)
    rw [selected h a, selected h b]
    exact tie h _ _

def extend (literal : C → Int) (p : Env I B) : Env (I ⊕ C) B :=
  ⟨Sum.elim p.num literal,p.bit⟩

-- An arbitrary domain can enforce a safe range. A test group may contain
-- duplicate representatives, but no out-of-domain samples.
theorem complete (literal : C → Int) (domain tested : Env I B → Prop)
    (valid : ∀ p, tested p → domain p)
    (cover : ∀ p, domain p → ∃ q, tested q ∧ Same (extend literal q) (extend literal p))
    (a b : Expr (I ⊕ C) B t) :
    (∀ p, tested p → read (extend literal p) a = read (extend literal p) b) ↔
    (∀ p, domain p → read (extend literal p) a = read (extend literal p) b) := by
  constructor
  · intro checks p ok
    obtain ⟨q,h,s⟩ := cover p ok
    exact (agreement s a b).mp (checks q h)
  · exact fun checks p h => checks p (valid p h)

-- In one gap assume the m distinct occupied offsets have been listed in
-- increasing order. Replacing the offset of each by its index fits inside
-- both the gap and the first n positions. Multiple variables may share i.
theorem gap {n m width : Nat} (few : m ≤ n) (offset : Fin m → Nat)
    (fits : ∀ i, offset i < width)
    (rises : ∀ i j, i.val < j.val → offset i < offset j) :
    (∀ i : Fin m, i.val < n ∧ i.val < width) ∧
    ∀ i j, (offset i < offset j ↔ i.val < j.val) ∧
      (offset i = offset j ↔ i.val = j.val) := by
  have lower (k : Nat) (h : k < m) : k ≤ offset ⟨k,h⟩ := by
    induction k with
    | zero => exact Nat.zero_le _
    | succ k ih =>
      have hk := Nat.lt_trans (Nat.lt_succ_self k) h
      exact Nat.succ_le_of_lt (Nat.lt_of_le_of_lt (ih hk)
        (rises ⟨k,hk⟩ ⟨k+1,h⟩ (Nat.lt_succ_self k)))
  refine ⟨fun i => ⟨Nat.lt_of_lt_of_le i.isLt few,
    Nat.lt_of_le_of_lt (lower i.val i.isLt) (fits i)⟩,?_⟩
  intro i j
  refine ⟨⟨?_,rises i j⟩,⟨?_,fun eq => congrArg offset (Fin.ext eq)⟩⟩
  · intro h
    rcases Nat.lt_trichotomy i.val j.val with l | e | g
    · exact l
    · exact (Nat.ne_of_lt h (congrArg offset (Fin.ext e))).elim
    · exact (Nat.lt_asymm h (rises j i g)).elim
  · intro h
    rcases Nat.lt_trichotomy i.val j.val with l | e | g
    · exact (Nat.ne_of_lt (rises i j l) h).elim
    · exact e
    · exact (Nat.ne_of_lt (rises j i g) h.symm).elim

namespace Controls

theorem shortGap (offset : Fin 2 → Nat)
    (rises : ∀ i j, i.val < j.val → offset i < offset j) :
    ¬∀ i, offset i < 1 := by
  intro fits
  exact Nat.lt_irrefl 1 (((gap (Nat.le_refl 2) offset fits rises).1 ⟨1,by decide⟩).2)

def triple (a b c : Int) : Env (Fin 3) Empty :=
  ⟨fun i => if i.val = 0 then a else if i.val = 1 then b else c,Empty.elim⟩

def chain : Expr (Fin 3) Empty .bit :=
  let a := Expr.slot ⟨0,by decide⟩
  let b := Expr.slot ⟨1,by decide⟩
  let c := Expr.slot ⟨2,by decide⟩
  .combine (· && ·) (.cmp Prod.fst a b) (.cmp Prod.fst b c)

def binary (a : Bool) : Int := if a then 1 else 0

theorem missed (a b c : Bool) :
    read (triple (binary a) (binary b) (binary c)) chain = false := by
  cases a <;> cases b <;> cases c <;> rfl

theorem third : read (triple 0 1 2) chain = true := rfl

def single (n : Int) : Env Unit Empty := ⟨fun _ => n,Empty.elim⟩

def zero : Expr (Unit ⊕ Unit) Empty .bit :=
  .cmp Prod.snd (.slot (.inl ())) (.slot (.inr ()))

def check (n : Int) := read (extend (fun _ => 0) (single n)) zero

theorem omitted : Same (single 1) (single 0) ∧ check 1 = false ∧ check 0 = true :=
  ⟨⟨fun _ _ => rfl,fun _ => rfl⟩,rfl,rfl⟩

def choose (n : Int) (low : Bool) : Int :=
  let x : Env Unit Unit := ⟨fun _ => n,fun _ => low⟩
  let side (high : Bool) := Expr.extreme high (.slot (.inl ())) (.slot (.inr ()))
  read (extend (fun _ => 2) x) (.branch (.neg (.flag ())) (side true) (side false))

theorem extrema : choose 3 false = 3 ∧ choose 3 true = 2 ∧
    choose 1 false = 2 ∧ choose 1 true = 1 := ⟨rfl,rfl,rfl,rfl⟩

end Controls

#print axioms selected
#print axioms tie
#print axioms agreement
#print axioms complete
#print axioms gap
#print axioms Controls.shortGap
#print axioms Controls.missed
#print axioms Controls.third
#print axioms Controls.omitted
#print axioms Controls.extrema

end Lion.Orbits
