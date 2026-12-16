import Std

/- GF.NESTING. The regions are disjoint sets of occurrences. For the
   first bound no application may pay for sites across separate regions.
   The second bound prices flat, fully counted dictionary words. Neither
   establishes that a new program or an admissible covering exists. -/
namespace Lion.Nesting

def room (n : Nat) := n - 1

def retained (fixed literals uses extra : Nat) := fixed + (literals + uses + extra)

private theorem cancel (p n m : Nat) : p + n - (p + m) = n - m := by
  induction p with
  | zero => rw [Nat.zero_add,Nat.zero_add]
  | succ p ih => rw [Nat.succ_add,Nat.succ_add,Nat.succ_sub_succ_eq_sub,ih]

-- Natural subtraction clips a loss at zero. Protected sites cost the
-- same on both sides. Each nonempty region retains at least one charge.
theorem regional (fixed n literals uses extra : Nat)
    (paid : 0 < n → 0 < literals + uses) :
    fixed + n - retained fixed literals uses extra ≤ room n := by
  rw [retained,cancel,room]
  cases n with
  | zero => rw [Nat.zero_sub]; exact Nat.zero_le _
  | succ n =>
    have positive := Nat.lt_of_lt_of_le (paid (Nat.succ_pos _)) (Nat.le_add_right _ extra)
    cases eq : literals + uses + extra with
    | zero => rw [eq] at positive; cases positive
    | succ k => rw [Nat.succ_sub_succ_eq_sub]; exact Nat.sub_le _ _

theorem gain (a b : Nat) :
    room ((a+1) + (b+1)) = room (a+1) + room (b+1) + 1 := by
  rw [Nat.succ_add]
  rfl

theorem merge (a b : Nat) : room a + room b ≤ room (a+b) := by
  cases a with
  | zero => rw [Nat.zero_add]; exact Nat.le_of_eq (Nat.zero_add _)
  | succ a =>
    cases b with
    | zero => exact Nat.le_refl _
    | succ b => rw [gain]; exact Nat.le_succ _

def pooled (f : Nat → Nat) : List Nat → Nat
  | [] => 0
  | n :: ns => f n + pooled f ns

theorem coarsen (ns : List Nat) : pooled room ns ≤ room (pooled id ns) := by
  induction ns with
  | nil => exact Nat.le_refl _
  | cons n ns ih =>
    exact Nat.le_trans (Nat.add_le_add_left ih (room n)) (merge n (pooled id ns))

theorem boundary :
    pooled room [2,0,3] = 3 ∧ room (pooled id [2,0,3]) = 4 ∧
    7 + 5 - retained 7 0 1 0 = room 5 ∧
    room 5 < 7 + 5 - retained 7 0 0 0 :=
  ⟨rfl,rfl,rfl,by decide⟩

-- Direct inductions keep the arithmetic independent of propositional
-- extensionality, including the executable quotient in the unit price.
private theorem restore (x y : Nat) (h : y ≤ x) : x - y + y = x := by
  induction y generalizing x with
  | zero => rfl
  | succ y ih =>
    cases x with
    | zero => cases h
    | succ x =>
      rw [Nat.succ_sub_succ_eq_sub,Nat.add_succ,ih x (Nat.le_of_succ_le_succ h)]

private theorem divBound (y : Nat) (hy : 0 < y) (fuel x : Nat) (h : x < fuel) :
    y * Nat.div.go y hy fuel x h ≤ x := by
  induction fuel generalizing x with
  | zero => cases h
  | succ fuel ih =>
    rw [Nat.div.go.eq_2]
    split
    · rename_i fits
      rw [Nat.mul_succ]
      exact Nat.le_trans (Nat.add_le_add_right (ih _ _) y) (Nat.le_of_eq (restore x y fits))
    · exact Nat.zero_le _

theorem floor (x y : Nat) : y * (x / y) ≤ x := by
  change y * Nat.div x y ≤ x
  rw [Nat.div.eq_def]
  split
  · exact divBound _ _ _ _ _
  · exact Nat.zero_le _

-- One invocation plus a fraction of k definition sites and one header,
-- in thousandths. m may include overlapping or otherwise unusable hits.
def price (k m : Nat) := 1000 + (1000 * (k + 1)) / m

def estimate (k m u : Nat) := u * price k m

def actual (k u : Nat) := if u = 0 then 0 else 1000 * (u + k + 1)

theorem fractional (k m u : Nat) (bounded : u ≤ m) :
    estimate k m u ≤ 1000 * (u + k + 1) := by
  rw [estimate,price,Nat.mul_add,Nat.mul_comm u 1000,Nat.add_assoc,Nat.mul_add 1000 u]
  exact Nat.add_le_add_left
    (Nat.le_trans (Nat.mul_le_mul_right _ bounded) (floor (1000 * (k + 1)) m)) (1000 * u)

theorem dead (k m : Nat) : estimate k m 0 = 0 ∧ actual k 0 = 0 :=
  ⟨Nat.zero_mul _,rfl⟩

theorem optimistic (k m u : Nat) (bounded : u ≤ m) : estimate k m u ≤ actual k u := by
  unfold actual
  split
  · rename_i h
    subst u
    exact Nat.le_of_eq (dead k m).1
  · exact fractional k m u bounded

structure Word where
  width : Nat
  possible : Nat
  uses : Nat
  bound : uses ≤ possible

def bill (f : Word → Nat) : List Word → Nat
  | [] => 0
  | w :: ws => f w + bill f ws

theorem dictionary (ws : List Word) :
    bill (fun w => estimate w.width w.possible w.uses) ws ≤
    bill (fun w => actual w.width w.uses) ws := by
  induction ws with
  | nil => exact Nat.le_refl _
  | cons w _ ih => exact Nat.add_le_add (optimistic _ _ _ w.bound) ih

-- Rounding up or undercounting matches can invalidate the lower bound.
theorem rounding :
    estimate 3 3 3 = 6999 ∧ actual 3 3 = 7000 ∧
    actual 3 3 < 3 * (price 3 3 + 1) ∧ actual 3 3 < estimate 3 2 3 :=
  ⟨rfl,rfl,by decide,by decide⟩

-- Each occurrence requests its own reply. The continuation may depend
-- on that reply and ignore any number of later operands. No permutation,
-- speculative execution or caching is licensed by the expansion law.
variable {I J K R Q P A B D S T E : Type}

inductive Tree (I R A : Type) where
  | done (a : A)
  | ask (i : I) (next : R → Tree I R A)

def bind (p : Tree I R A) (k : A → Tree I R B) : Tree I R B :=
  match p with
  | .done a => k a
  | .ask i next => .ask i (fun r => bind (next r) k)

def expand (arg : I → Tree J Q R) : Tree I R A → Tree J Q A
  | .done a => .done a
  | .ask i next => bind (arg i) (fun r => expand arg (next r))

inductive Reply (E A : Type) where
  | value (a : A)
  | raised (error : E)
  | refused

structure Outcome (S T E A : Type) where
  reply : Reply E A
  state : S
  trace : List T

def prepend (xs : List T) (out : Outcome S T E A) : Outcome S T E A :=
  ⟨out.reply,out.state,xs ++ out.trace⟩

def resume (out : Outcome S T E A) (k : A → S → Outcome S T E B) : Outcome S T E B :=
  match out.reply with
  | .value v => prepend out.trace (k v out.state)
  | .raised e => ⟨.raised e,out.state,out.trace⟩
  | .refused => ⟨.refused,out.state,out.trace⟩

abbrev Handler (I R S T E : Type) := I → S → Outcome S T E R

def run (read : Handler I R S T E) : Tree I R A → S → Outcome S T E A
  | .done a, s => ⟨.value a,s,[]⟩
  | .ask i next, s => resume (read i s) (fun r => run read (next r))

private theorem reassociate (xs ys zs : List T) : (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

theorem sequence (a : Outcome S T E A)
    (f : A → S → Outcome S T E B) (g : B → S → Outcome S T E D) :
    resume (resume a f) g = resume a (fun v s => resume (f v s) g) := by
  obtain ⟨q,s,xs⟩ := a
  cases q with
  | refused | raised => rfl
  | value v =>
    change resume (prepend xs (f v s)) g = prepend xs (resume (f v s) g)
    obtain ⟨b,t,ys⟩ := f v s
    cases b with
    | refused | raised => rfl
    | value w =>
      change prepend (xs ++ ys) (g w t) = prepend xs (prepend ys (g w t))
      unfold prepend
      dsimp
      rw [reassociate]

theorem congruent {a b : Outcome S T E A} {f g : A → S → Outcome S T E B}
    (same : a = b) (next : ∀ v s, f v s = g v s) :
    resume a f = resume b g := by
  subst b
  obtain ⟨q,s,xs⟩ := a
  cases q with
  | refused | raised => rfl
  | value v => exact congrArg (prepend xs) (next v s)

theorem runBind (p : Tree I R A) (read : Handler I R S T E)
    (k : A → Tree I R B) (s : S) :
    run read (bind p k) s = resume (run read p s) (fun a => run read (k a)) := by
  induction p generalizing s with
  | done a => rfl
  | ask i next ih =>
    rw [bind,run,run,sequence]
    exact congruent rfl ih

-- All effects, including the prefix before refusal or error, must agree
-- for each argument at every entry state. No handler purity is assumed.
theorem substitution (p : Tree I R A) (arg : I → Tree J Q R)
    (read : Handler J Q S T E) (parameter : Handler I R S T E)
    (agrees : ∀ i s, run read (arg i) s = parameter i s) (s : S) :
    run read (expand arg p) s = run parameter p s := by
  induction p generalizing s with
  | done => rfl
  | ask i next ih =>
    rw [expand,runBind,run]
    exact congruent (agrees i s) ih

theorem application (p : Tree I R A) (arg : I → Tree J Q R)
    (read : Handler J Q S T E) (s : S) :
    run read (expand arg p) s = run (fun i => run read (arg i)) p s :=
  substitution p arg read _ (fun _ _ => rfl) s

theorem composition (p : Tree I R A) (arg : I → Tree J Q R)
    (outer : J → Tree K P Q) (read : Handler K P S T E) (s : S) :
    run read (expand outer (expand arg p)) s =
      run read (expand (fun i => expand outer (arg i)) p) s := by
  rw [application,application]
  exact (substitution p (fun i => expand outer (arg i)) read
    (fun i => run (fun j => run read (outer j)) (arg i)) (fun i t =>
      application (arg i) outer read t) s).symm

theorem refused (read : Handler I R S T E) (i : I) (next : R → Tree I R A)
    (s t : S) (xs : List T) (h : read i s = ⟨.refused,t,xs⟩) :
    run read (.ask i next) s = ⟨.refused,t,xs⟩ := by
  rw [run,h]
  rfl

theorem raised (read : Handler I R S T E) (i : I) (next : R → Tree I R A)
    (s t : S) (e : E) (xs : List T) (h : read i s = ⟨.raised e,t,xs⟩) :
    run read (.ask i next) s = ⟨.raised e,t,xs⟩ := by
  rw [run,h]
  rfl

namespace Controls

inductive Op where
  | set | clear | demand

def effect : Handler Op Bool Bool Op Unit
  | .set, _ => ⟨.value true,true,[.set]⟩
  | .clear, _ => ⟨.value false,false,[.clear]⟩
  | .demand, s =>
    if s then ⟨.value true,s,[.demand]⟩ else ⟨.refused,s,[.demand]⟩

def pair (a b : Op) : Tree Op Bool Unit :=
  .ask a fun _ => .ask b fun _ => .done ()

theorem order :
    run effect (pair .set .clear) false = ⟨.value (),false,[.set,.clear]⟩ ∧
    run effect (pair .clear .set) false = ⟨.value (),true,[.clear,.set]⟩ ∧
    run effect (pair .set .demand) false = ⟨.value (),true,[.set,.demand]⟩ ∧
    run effect (pair .demand .set) false = ⟨.refused,false,[.demand]⟩ :=
  ⟨rfl,rfl,rfl,rfl⟩

-- One argument can be requested twice. Memoizing its first successful
-- answer would suppress the third event and miss the refusal.
def repeatTest : Tree Bool Bool Unit :=
  .ask true fun _ => .ask false fun _ => .ask true fun _ => .done ()

def operand (i : Bool) : Tree Op Bool Bool :=
  .ask (if i then .demand else .clear) Tree.done

theorem repeated :
    run effect (expand operand repeatTest) true = ⟨.refused,false,[.demand,.clear,.demand]⟩ :=
  rfl
end Controls

#print axioms regional
#print axioms gain
#print axioms merge
#print axioms coarsen
#print axioms boundary
#print axioms floor
#print axioms fractional
#print axioms dead
#print axioms optimistic
#print axioms dictionary
#print axioms rounding
#print axioms sequence
#print axioms congruent
#print axioms runBind
#print axioms substitution
#print axioms application
#print axioms composition
#print axioms refused
#print axioms raised
#print axioms Controls.order
#print axioms Controls.repeated

end Lion.Nesting
