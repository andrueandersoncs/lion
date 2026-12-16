import Std

/- GF.SIGNED. Truth for finite ground programs, independent of a proof
   selection policy. Each world has its own facts and the same clauses.
   The product uses masks, with all operations pointwise. -/
namespace Lion.Signed

inductive Lit (A : Type) where
  | pos (a : A)
  | neg (a : A)

structure Clause (A : Type) where
  head : A
  body : List (Lit A)

structure Ops (D : Type) where
  bit : Bool → D
  both : D → D → D
  either : D → D → D
  flip : D → D

def scalar : Ops Bool := ⟨id, (· && ·), (· || ·), (!·)⟩

def masks (W : Type) : Ops (W → Bool) where
  bit b _ := b
  both x y w := x w && y w
  either x y w := x w || y w
  flip x w := !(x w)

variable {A D W : Type}

structure Bounds (A D : Type) where
  lo : A → D
  hi : A → D

def test (o : Ops D) (p q : A → D) : Lit A → D
  | .pos a => p a
  | .neg a => o.flip (q a)

def body (o : Ops D) (p q : A → D) : List (Lit A) → D
  | [] => o.bit true
  | l :: ls => o.both (test o p q l) (body o p q ls)

private theorem combine (op : Bool → Bool → Bool) {a b c d : Bool}
    (ac : a = c) (bd : b = d) : op a b = op c d := by
  rw [ac,bd]

section
variable [DecidableEq A]

-- All rule bodies read p, never the results of earlier clauses this round.
def step (o : Ops D) (p q : A → D) : List (Clause A) → A → D
  | [], a => p a
  | c :: cs, a =>
    if c.head = a then o.either (body o p q c.body) (step o p q cs a)
    else step o p q cs a

def inner (o : Ops D) (cs : List (Clause A)) (facts q : A → D) : Nat → A → D
  | 0 => facts
  | k+1 => step o (inner o cs facts q k) q cs

def turn (o : Ops D) (cs : List (Clause A)) (facts : A → D) (n : Nat)
    (b : Bounds A D) : Bounds A D :=
  ⟨inner o cs facts b.hi n, inner o cs facts b.lo n⟩

def run (o : Ops D) (cs : List (Clause A)) (facts : A → D) (n : Nat) :
    Nat → Bounds A D
  | 0 => ⟨fun _ => o.bit false, fun _ => o.bit true⟩
  | k+1 => turn o cs facts n (run o cs facts n k)

def lower (o : Ops D) (b : Bounds A D) := test o b.lo b.hi
def upper (o : Ops D) (b : Bounds A D) := test o b.hi b.lo

-- Evaluation at a single world commutes with every intermediate step.
variable {p q : A → W → Bool} {s t : A → Bool}

omit [DecidableEq A] in
theorem projectBody (w : W) (hp : ∀ a, p a w = s a) (hq : ∀ a, q a w = t a)
    (ls : List (Lit A)) : body (masks W) p q ls w = body scalar s t ls := by
  induction ls with
  | nil => rfl
  | cons l ls ih =>
    have bit : test (masks W) p q l w = test scalar s t l := by
      cases l with
      | pos a => exact hp a
      | neg a => exact congrArg Bool.not (hq a)
    exact combine Bool.and bit ih

theorem projectStep (w : W) (hp : ∀ a, p a w = s a) (hq : ∀ a, q a w = t a)
    (cs : List (Clause A)) (a : A) :
    step (masks W) p q cs a w = step scalar s t cs a := by
  induction cs with
  | nil => exact hp a
  | cons c cs ih =>
    rw [step,step]
    by_cases e : c.head = a
    · rw [if_pos e,if_pos e]
      exact combine Bool.or (projectBody w hp hq c.body) ih
    · rw [if_neg e,if_neg e]
      exact ih

def atWorld (p : A → W → Bool) (w : W) := fun a => p a w

theorem projectInner (cs : List (Clause A)) (f : A → W → Bool) (w : W)
    (hq : ∀ a, q a w = t a) (k : Nat) (a : A) :
    inner (masks W) cs f q k a w = inner scalar cs (atWorld f w) t k a := by
  induction k generalizing a with
  | zero => rfl
  | succ k ih => exact projectStep w ih hq cs a

def Projects (b : Bounds A (W → Bool)) (w : W) (v : Bounds A Bool) :=
  (∀ a, b.lo a w = v.lo a) ∧ (∀ a, b.hi a w = v.hi a)

theorem project (cs : List (Clause A)) (f : A → W → Bool) (w : W) (n k : Nat) :
    Projects (run (masks W) cs f n k) w (run scalar cs (atWorld f w) n k) := by
  induction k with
  | zero => exact ⟨fun _ => rfl,fun _ => rfl⟩
  | succ k ih => exact ⟨projectInner cs f w ih.2 n, projectInner cs f w ih.1 n⟩

omit [DecidableEq A] in
theorem signed {b : Bounds A (W → Bool)} {w : W} {v : Bounds A Bool}
    (h : Projects b w v) (l : Lit A) :
    lower (masks W) b l w = lower scalar v l ∧ upper (masks W) b l w = upper scalar v l := by
  cases l with
  | pos a => exact ⟨h.1 a,h.2 a⟩
  | neg a => exact ⟨congrArg Bool.not (h.2 a),congrArg Bool.not (h.1 a)⟩

-- One change must work at every allowed world. The same change variable
-- occurs outside the quantifier in both the product and scalar questions.
theorem uniform {C : Type} (cs : List (Clause A)) (f : C → A → W → Bool)
    (allow : W → Prop) (l : Lit A) (n k : Nat) :
    (∃ c, ∀ w, allow w → lower (masks W) (run (masks W) cs (f c) n k) l w) ↔
    (∃ c, ∀ w, allow w → lower scalar (run scalar cs (atWorld (f c) w) n k) l = true) := by
  constructor
  · rintro ⟨c,ok⟩
    exact ⟨c,fun w h => (signed (project cs (f c) w n k) l).1.symm.trans (ok w h)⟩
  · rintro ⟨c,ok⟩
    exact ⟨c,fun w h => (signed (project cs (f c) w n k) l).1.trans (ok w h)⟩

end

-- The reduct is monotone in positive input and antitone in negative input.
abbrev Val (A : Type) := A → Bool
abbrev Pair (A : Type) := Bounds A Bool
def Sub (x y : Val A) := ∀ a, x a → y a
def Same (x y : Val A) := ∀ a, x a = y a
def Below (x y : Pair A) := Sub x.lo y.lo ∧ Sub y.hi x.hi
def Equal (x y : Pair A) := Same x.lo y.lo ∧ Same x.hi y.hi

variable {x y u v : Val A} {b d : Pair A}

private theorem refl (x : Val A) : Sub x x := fun _ h => h

private theorem same (h : Sub x y) (g : Sub y x) : Same x y := by
  intro a
  cases e : x a with
  | true => exact (h a e).symm
  | false =>
    cases r : y a with
    | false => rfl
    | true => have bad := g a r; rw [e] at bad; cases bad

private theorem flip (h : Sub y x) : Sub (fun a => !x a) (fun a => !y a) := by
  intro a ha
  dsimp only at ha ⊢
  cases e : y a with
  | false => rfl
  | true => rw [h a e] at ha; cases ha

private theorem andUp {a b c d : Bool} (l : a → c) (r : b → d) :
    (a && b) = true → (c && d) = true := by
  cases a <;> cases b <;> intro h <;> first | rw [l rfl,r rfl]; rfl | cases h

private theorem orUp {a b c d : Bool} (l : a → c) (r : b → d) :
    (a || b) = true → (c || d) = true := by
  cases a <;> cases b <;> intro h
  · cases h
  · rw [r rfl]; cases c <;> rfl
  · rw [l rfl]; rfl
  · rw [l rfl]; rfl

theorem testUp (hx : Sub x y) (hu : Sub v u) (l : Lit A) :
    test scalar x u l = true → test scalar y v l = true := by
  cases l with
  | pos a => exact hx a
  | neg a => exact flip hu a

theorem bodyUp (hx : Sub x y) (hu : Sub v u) (ls : List (Lit A)) :
    body scalar x u ls = true → body scalar y v ls = true := by
  induction ls with
  | nil => exact id
  | cons l ls ih => exact andUp (testUp hx hu l) ih

section
variable [DecidableEq A]

theorem stepUp (hx : Sub x y) (hu : Sub v u) (cs : List (Clause A)) :
    Sub (step scalar x u cs) (step scalar y v cs) := by
  intro a
  induction cs with
  | nil => exact hx a
  | cons c cs ih =>
    rw [step,step]
    by_cases e : c.head = a
    · rw [if_pos e,if_pos e]
      exact orUp (bodyUp hx hu c.body) ih
    · rw [if_neg e,if_neg e]
      exact ih

theorem grows (cs : List (Clause A)) (x u : Val A) : Sub x (step scalar x u cs) := by
  intro a ha
  induction cs with
  | nil => exact ha
  | cons c cs ih =>
    rw [step]
    by_cases e : c.head = a
    · rw [if_pos e]
      change (_ || step scalar x u cs a) = true
      rw [ih]
      cases body scalar x u c.body <;> rfl
    · rw [if_neg e]
      exact ih

theorem anti (cs : List (Clause A)) (f : Val A) (hu : Sub v u) (n : Nat) :
    Sub (inner scalar cs f u n) (inner scalar cs f v n) := by
  induction n with
  | zero => exact refl f
  | succ _ ih => exact stepUp ih hu cs

theorem turnUp (cs : List (Clause A)) (f : Val A) (n : Nat) (h : Below b d) :
    Below (turn scalar cs f n b) (turn scalar cs f n d) :=
  ⟨anti cs f h.2 n,anti cs f h.1 n⟩

theorem precise (cs : List (Clause A)) (f : Val A) (n k : Nat) :
    Below (run scalar cs f n k) (run scalar cs f n (k+1)) := by
  induction k with
  | zero => exact ⟨fun _ h => (by cases h),fun _ _ => rfl⟩
  | succ _ ih => exact turnUp cs f n ih

theorem consistent (cs : List (Clause A)) (f : Val A) (n k : Nat) :
    Sub (run scalar cs f n k).lo (run scalar cs f n k).hi := by
  induction k with
  | zero => exact fun _ h => by cases h
  | succ _ ih => exact anti cs f ih n

theorem sound (cs : List (Clause A)) (f : Val A) (n k : Nat)
    (stable : Same (inner scalar cs f x n) x) (l : Lit A) :
    let b := run scalar cs f n k
    (lower scalar b l = true → test scalar x x l = true) ∧
    (test scalar x x l = true → upper scalar b l = true) := by
  have sand : Below (run scalar cs f n k) ⟨x,x⟩ := by
    induction k with
    | zero => exact ⟨fun _ h => (by cases h),fun _ _ => rfl⟩
    | succ k ih =>
      have h := turnUp cs f n ih
      exact ⟨fun a ha => (stable a).symm.trans (h.1 a ha),
        fun a ha => h.2 a ((stable a).trans ha)⟩
  exact ⟨testUp sand.1 sand.2 l,testUp sand.2 sand.1 l⟩

-- Induction into every closed superset of the facts. Together with
-- innerFixed this gives the least positive closure for the reduct.
theorem minimal (cs : List (Clause A)) (f q : Val A) (n : Nat)
    (contains : Sub f x) (closed : Sub (step scalar x q cs) x) :
    Sub (inner scalar cs f q n) x := by
  induction n with
  | zero => exact contains
  | succ _ ih => exact fun a h => closed a (stepUp ih (refl q) cs a h)

theorem leastBounds (cs : List (Clause A)) (f : Val A) (n k : Nat)
    (closed : Below (turn scalar cs f n b) b) :
    Below (run scalar cs f n k) b := by
  induction k with
  | zero => exact ⟨fun _ h => (by cases h),fun _ _ => rfl⟩
  | succ _ ih =>
    have h := turnUp cs f n ih
    exact ⟨fun a ha => closed.1 a (h.1 a ha),fun a ha => h.2 a (closed.2 a ha)⟩

end

-- A chain cannot keep changing after exhausting its rank. No decision
-- procedure for equality of functions or finiteness of worlds is used.
private theorem settled {T : Type} (s : Nat → T) (eq : T → T → Prop)
    (rank : T → Nat) (n : Nat) (bounded : ∀ x, rank x ≤ n)
    (progress : ∀ k, eq (s k) (s (k+1)) ∨ rank (s k) < rank (s (k+1)))
    (stays : ∀ k, eq (s k) (s (k+1)) → eq (s (k+1)) (s (k+2))) :
    eq (s n) (s (n+1)) := by
  have loop (k : Nat) : eq (s k) (s (k+1)) ∨ k < rank (s (k+1)) := by
    induction k with
    | zero =>
      rcases progress 0 with ok | lt
      · exact .inl ok
      · exact .inr (Nat.lt_of_le_of_lt (Nat.zero_le _) lt)
    | succ k ih =>
      rcases ih with same | lb
      · exact .inl (stays k same)
      rcases progress (k+1) with ok | lt
      · exact .inl ok
      · exact .inr (Nat.lt_of_le_of_lt lb lt)
  rcases loop n with ok | big
  · exact ok
  · exact False.elim (Nat.not_lt_of_le (bounded _) big)

def count (as : List A) (x : Val A) : Nat :=
  match as with
  | [] => 0
  | a :: rest => if x a then count rest x + 1 else count rest x

private theorem bound (as : List A) (x : Val A) : count as x ≤ as.length := by
  induction as with
  | nil => exact Nat.le_refl 0
  | cons a as ih =>
    rw [count]
    split
    · exact Nat.succ_le_succ ih
    · exact Nat.le.step ih

private theorem strict (as : List A) (h : Sub x y) :
    (∀ a ∈ as, x a = y a) ∧ count as x = count as y ∨ count as x < count as y := by
  induction as with
  | nil => exact .inl ⟨fun _ e => (by cases e),rfl⟩
  | cons a as ih =>
    have sign : x a = y a ∨ x a = false ∧ y a = true := by
      cases e : x a with
      | true => exact .inl (h a e).symm
      | false => cases y a <;> first | exact .inl rfl | exact .inr ⟨rfl,rfl⟩
    rw [count,count]
    rcases sign with eq | ⟨off,on⟩
    · rw [eq]
      rcases ih with ⟨prior,n⟩ | more
      · refine .inl ⟨?_,by rw [n]⟩
        intro b hb
        cases hb with
        | head => exact eq
        | tail _ m => exact prior _ m
      · right
        cases y a
        · exact more
        · exact Nat.succ_lt_succ more
    · rw [off,on]
      right
      rcases ih with ⟨_,n⟩ | more
      · exact Nat.lt_succ_of_le (Nat.le_of_eq n)
      · exact Nat.lt_succ_of_le (Nat.le_of_lt more)

def Complete (as : List A) := ∀ a, a ∈ as

variable {as : List A}

private theorem rise (all : Complete as) (h : Sub x y) :
    Same x y ∧ count as x = count as y ∨ count as x < count as y := by
  rcases strict as h with ⟨eq,c⟩ | more
  · exact .inl ⟨fun a => eq a (all a),c⟩
  · exact .inr more

def certainty (as : List A) (b : Pair A) :=
  count as b.lo + count as (fun a => !b.hi a)

private theorem pairRise (all : Complete as) (h : Below b d) :
    Equal b d ∨ certainty as b < certainty as d := by
  rcases rise all h.1 with ⟨lo,lc⟩ | more
  · rcases rise all (flip h.2) with ⟨hi,_⟩ | fewer
    · left
      refine ⟨lo,?_⟩
      intro a
      have e := hi a
      dsimp only at e
      cases i : b.hi a <;> cases j : d.hi a <;> rw [i,j] at e <;> first | rfl | cases e
    · exact .inr (Nat.add_lt_add_of_le_of_lt (Nat.le_of_eq lc) fewer)
  · right
    apply Nat.add_lt_add_of_lt_of_le more
    rcases rise all (flip h.2) with ⟨_,eq⟩ | fewer
    · exact Nat.le_of_eq eq
    · exact Nat.le_of_lt fewer

private theorem fromEq (h : Same x y) : Sub x y :=
  fun a e => (h a).symm.trans e

private theorem backwards (h : Same x y) : Sub y x :=
  fun a e => (h a).trans e

section
variable [DecidableEq A]

private theorem stepEq (cs : List (Clause A)) (q : Val A) (h : Same x y) :
    Same (step scalar x q cs) (step scalar y q cs) :=
  same (stepUp (fromEq h) (refl q) cs) (stepUp (backwards h) (refl q) cs)

theorem innerFixed (cs : List (Clause A)) (f q : Val A) (all : Complete as) :
    Same (inner scalar cs f q as.length) (inner scalar cs f q (as.length+1)) := by
  apply settled (inner scalar cs f q) Same (count as) as.length (bound as)
  · intro k
    rcases rise all (grows cs (inner scalar cs f q k) q) with ⟨eq,_⟩ | more
    · exact .inl eq
    · exact .inr more
  · exact fun _ h => stepEq cs q h

private theorem turnEq (cs : List (Clause A)) (f : Val A) (n : Nat) (h : Equal b d) :
    Equal (turn scalar cs f n b) (turn scalar cs f n d) := by
  have first := turnUp cs f n (b:=b) (d:=d) ⟨fromEq h.1,backwards h.2⟩
  have last := turnUp cs f n (b:=d) (d:=b) ⟨backwards h.1,fromEq h.2⟩
  exact ⟨same first.1 last.1,same last.2 first.2⟩

theorem outerFixed (cs : List (Clause A)) (f : Val A) (all : Complete as) :
    Equal (run scalar cs f as.length (2*as.length))
          (run scalar cs f as.length (2*as.length+1)) := by
  apply settled (run scalar cs f as.length) Equal (certainty as)
  · intro x
    rw [Nat.two_mul]
    exact Nat.add_le_add (bound as _) (bound as _)
  · exact fun k => pairRise all (precise cs f as.length k)
  · exact fun _ h => turnEq cs f as.length h

-- Early stopping preserves all later observations. The equality check
-- must compare both components at every atom.
theorem stop (cs : List (Clause A)) (f : Val A) (n k : Nat)
    (stable : Equal (run scalar cs f n k) (run scalar cs f n (k+1))) (more : Nat) :
    Equal (run scalar cs f n k) (run scalar cs f n (k+more)) := by
  induction more with
  | zero => exact ⟨fun _ => rfl,fun _ => rfl⟩
  | succ _ ih =>
    have next := turnEq cs f n ih
    exact ⟨fun a => (stable.1 a).trans (next.1 a),fun a => (stable.2 a).trans (next.2 a)⟩

theorem innerStop (cs : List (Clause A)) (f q : Val A) (k : Nat)
    (stable : Same (inner scalar cs f q k) (inner scalar cs f q (k+1))) (more : Nat) :
    Same (inner scalar cs f q k) (inner scalar cs f q (k+more)) := by
  induction more with
  | zero => exact fun _ => rfl
  | succ _ ih => exact fun a => (stable a).trans (stepEq cs q ih a)

def Agree (b d : Bounds A (W → Bool)) : Prop :=
  ∀ w, (∀ a, b.lo a w = d.lo a w) ∧ (∀ a, b.hi a w = d.hi a w)

theorem allWorlds (cs : List (Clause A)) (f : A → W → Bool) (n i j : Nat) :
    Agree (run (masks W) cs f n i) (run (masks W) cs f n j) ↔
    ∀ w, Equal (run scalar cs (atWorld f w) n i) (run scalar cs (atWorld f w) n j) := by
  constructor <;> intro h w
  · have l := project cs f w n i
    have r := project cs f w n j
    exact ⟨fun a => (l.1 a).symm.trans (((h w).1 a).trans (r.1 a)),
           fun a => (l.2 a).symm.trans (((h w).2 a).trans (r.2 a))⟩
  · have l := project cs f w n i
    have r := project cs f w n j
    exact ⟨fun a => (l.1 a).trans (((h w).1 a).trans (r.1 a).symm),
           fun a => (l.2 a).trans (((h w).2 a).trans (r.2 a).symm)⟩

theorem productFixed (cs : List (Clause A)) (f : A → W → Bool) (all : Complete as) :
    Agree (run (masks W) cs f as.length (2*as.length))
          (run (masks W) cs f as.length (2*as.length+1)) :=
  (allWorlds cs f _ _ _).mpr (fun w => outerFixed cs (atWorld f w) all)

theorem productStop (cs : List (Clause A)) (f : A → W → Bool) (n k : Nat)
    (stable : Agree (run (masks W) cs f n k) (run (masks W) cs f n (k+1))) (more : Nat) :
    Agree (run (masks W) cs f n k) (run (masks W) cs f n (k+more)) :=
  (allWorlds cs f _ _ _).mpr fun w =>
    stop cs _ n k ((allWorlds cs f _ _ _).mp stable w) more

-- The truth of a union of matching clauses ignores their order. This
-- does not extend to which clause a witness or diagnostic records.
private def hit (x u : Val A) (c : Clause A) (a : A) :=
  if c.head = a then body scalar x u c.body else false

private theorem unroll (x u : Val A) (a : A) (c : Clause A) (cs : List (Clause A)) :
    step scalar x u (c :: cs) a = (hit x u c a || step scalar x u cs a) := by
  rw [step]
  unfold hit
  by_cases h : c.head = a
  · rw [if_pos h,if_pos h]; rfl
  · rw [if_neg h,if_neg h]; rfl

private theorem exchange (a b c : Bool) : (a || (b || c)) = (b || (a || c)) := by
  cases a <;> cases b <;> cases c <;> rfl

variable {cs ds : List (Clause A)}

theorem stepOrder (swap : cs.Perm ds) (x u : Val A) :
    Same (step scalar x u cs) (step scalar x u ds) := by
  intro a
  induction swap with
  | nil => rfl
  | cons c _ ih => rw [unroll,unroll,ih]
  | swap c d rest =>
    rw [unroll x u a d (c :: rest),unroll x u a c rest,
        unroll x u a c (d :: rest),unroll x u a d rest]
    exact exchange _ _ _
  | trans _ _ h g => exact h.trans g

theorem innerOrder (swap : cs.Perm ds) (f q : Val A) (k : Nat) :
    Same (inner scalar cs f q k) (inner scalar ds f q k) := by
  induction k with
  | zero => exact fun _ => rfl
  | succ k ih => exact fun a => (stepEq cs q ih a).trans (stepOrder swap _ _ a)

theorem order (swap : cs.Perm ds) (f : Val A) (n k : Nat) :
    Equal (run scalar cs f n k) (run scalar ds f n k) := by
  induction k with
  | zero => exact ⟨fun _ => rfl,fun _ => rfl⟩
  | succ k ih =>
    have h := turnEq cs f n ih
    exact ⟨fun a => (h.1 a).trans (innerOrder swap f _ n a),
           fun a => (h.2 a).trans (innerOrder swap f _ n a)⟩
end

-- Independent characterization via unfounded sets. In the complement z
-- of a candidate unfounded set we must keep the facts. For a rule head
-- to be forced into z, every positive premise must be both outside the
-- candidate (in z) and not known false (in b.hi), and every negative
-- premise must avoid known truth (b.lo). Thus b.hi below every such z
-- says that all unfounded atoms are already known false.
def meet (x y : Val A) : Val A := fun a => x a && y a

private theorem into {z : Val A} (h : Sub z x) (g : Sub z y) : Sub z (meet x y) :=
  fun a ha => by unfold meet; rw [h a ha, g a ha]; rfl

private theorem left (x y : Val A) : Sub (meet x y) x := by
  intro a ha
  unfold meet at ha
  cases h : x a with
  | false => rw [h] at ha; cases ha
  | true => rfl

private theorem right (x y : Val A) : Sub (meet x y) y := by
  intro a ha
  unfold meet at ha
  cases h : x a with
  | false => rw [h] at ha; cases ha
  | true => rw [h] at ha; exact ha

section
variable [DecidableEq A]

def Complement (cs : List (Clause A)) (f : Val A) (b : Pair A) (z : Val A) :=
  Sub f z ∧ Sub (step scalar (meet z b.hi) b.lo cs) z

def WClosed (cs : List (Clause A)) (f : Val A) (b : Pair A) :=
  Sub f b.lo ∧ Sub (step scalar b.lo b.hi cs) b.lo ∧
  ∀ z, Complement cs f b z → Sub b.hi z

private theorem closure (cs : List (Clause A)) (f q : Val A) (all : Complete as)
    (eq : Same y (inner scalar cs f q as.length)) :
    Sub f y ∧ Sub (step scalar y q cs) y := by
  have starts (k : Nat) : Sub f (inner scalar cs f q k) := by
    induction k with
    | zero => exact refl f
    | succ k ih => exact fun a ha => grows cs (inner scalar cs f q k) q a (ih a ha)
  exact ⟨fun a ha => backwards eq a (starts as.length a ha),
    fun a ha => backwards eq a (backwards (innerFixed cs f q all) a
      (stepUp (fromEq eq) (refl q) cs a ha))⟩

theorem unfounded (cs : List (Clause A)) (f : Val A) (all : Complete as)
    (fix : Equal b (turn scalar cs f as.length b)) :
    Complement cs f b b.hi ∧ ∀ z, Complement cs f b z → Sub b.hi z := by
  obtain ⟨base,closed⟩ := closure cs f b.lo all (y:=b.hi) fix.2
  have keep (z : Val A) : Sub (step scalar (meet z b.hi) b.lo cs) b.hi :=
    fun a ha => closed a (stepUp (right z b.hi) (refl b.lo) cs a ha)
  refine ⟨⟨base,keep b.hi⟩,?_⟩
  rintro z ⟨init,stepZ⟩
  have le := minimal cs f b.lo as.length (into init base) (into stepZ (keep z))
  exact fun a ha => left z b.hi a (le a (fromEq fix.2 a ha))

theorem closedUnderW (cs : List (Clause A)) (f : Val A) (all : Complete as) :
    WClosed cs f (run scalar cs f as.length (2*as.length)) := by
  let b := run scalar cs f as.length (2*as.length)
  have fix : Equal b (turn scalar cs f as.length b) := outerFixed cs f all
  obtain ⟨base,closed⟩ := closure cs f b.hi all (y:=b.lo) fix.1
  exact ⟨base,closed,(unfounded cs f all fix).2⟩

-- Every pair closed under the independent rule is above our result.
-- No assumption that lower and upper represent a total stable model.
theorem leastW (cs : List (Clause A)) (f : Val A) (all : Complete as)
    (closed : WClosed cs f d) (k : Nat) :
    Below (run scalar cs f as.length k) d := by
  let z := inner scalar cs f d.lo as.length
  obtain ⟨init,stepZ⟩ := closure cs f d.lo all (y:=z) (fun _ => rfl)
  have admissible : Complement cs f d z :=
    ⟨init, fun a ha => stepZ a (stepUp (left z d.hi) (refl d.lo) cs a ha)⟩
  exact leastBounds cs f as.length k
    ⟨minimal cs f d.hi as.length closed.1 closed.2.1, closed.2.2 z admissible⟩
end

namespace Controls

def empty : Val Bool := fun _ => false
def positive : List (Clause Bool) := [⟨true,[.pos true]⟩]
def odd : List (Clause Bool) := [⟨true,[.neg true]⟩]
def absence : List (Clause Bool) := [⟨true,[.neg false]⟩]

theorem unsupported :
    let b := run scalar positive empty 2 5
    b.lo true = false ∧ b.hi true = false ∧ lower scalar b (.neg true) = true :=
  ⟨rfl,rfl,rfl⟩

theorem unknown :
    let b := run scalar odd empty 2 5
    b.lo true = false ∧ b.hi true = true ∧
    lower scalar b (.neg true) = false ∧ upper scalar b (.neg true) = true :=
  ⟨rfl,rfl,rfl,rfl⟩

-- Soundness against all stable completions alone can be vacuous.
theorem noStable (x : Val Bool) : ¬Same (inner scalar odd empty x 2) x := by
  intro h
  have eq := h true
  change ((!x true && true) || ((!x true && true) || false)) = x true at eq
  cases e : x true <;> rw [e] at eq <;> cases eq

theorem premature :
    Same (run scalar absence empty 2 0).lo (run scalar absence empty 2 1).lo ∧
    (run scalar absence empty 2 1).lo true = false ∧
    (run scalar absence empty 2 2).lo true = true := by
  exact ⟨fun a => by cases a <;> rfl,rfl,rfl⟩

theorem incompatible :
    (∀ w : Bool, ∃ c : Bool, c = w) ∧ ¬(∃ c : Bool, ∀ w : Bool, c = w) := by
  constructor
  · exact fun w => ⟨w,rfl⟩
  · rintro ⟨_,h⟩
    have clash := (h false).symm.trans (h true)
    cases clash
end Controls

#print axioms projectBody
#print axioms projectStep
#print axioms projectInner
#print axioms project
#print axioms signed
#print axioms uniform
#print axioms testUp
#print axioms bodyUp
#print axioms stepUp
#print axioms grows
#print axioms anti
#print axioms turnUp
#print axioms precise
#print axioms consistent
#print axioms sound
#print axioms minimal
#print axioms leastBounds
#print axioms innerFixed
#print axioms outerFixed
#print axioms innerStop
#print axioms stop
#print axioms allWorlds
#print axioms productFixed
#print axioms productStop
#print axioms stepOrder
#print axioms innerOrder
#print axioms order
#print axioms unfounded
#print axioms closedUnderW
#print axioms leastW
#print axioms Controls.unsupported
#print axioms Controls.unknown
#print axioms Controls.noStable
#print axioms Controls.premature
#print axioms Controls.incompatible

end Lion.Signed
