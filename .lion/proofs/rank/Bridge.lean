import Strategy

/- GF.RANK. The outer clock counts positive rule layers. After each
   layer, recompute the entire possible set against the current truths.
   This comparison is about membership. It does not identify certificates,
   proof order or costs of execution. Facts are clauses of empty body. -/
namespace Lion.Bridge
open Signed

variable {A : Type} {x y : Val A} {as : List A}

def empty : Val A := fun _ => false

private theorem bottom (x : Val A) : Sub empty x := fun _ h => by cases h

private theorem forward (h : Same x y) : Sub x y := fun a e => (h a).symm.trans e
private theorem reverse (h : Same x y) : Sub y x := fun a e => (h a).trans e

private theorem equal (h : Sub x y) (g : Sub y x) : Same x y := by
  intro a
  cases e : x a with
  | true => exact (h a e).symm
  | false =>
    cases f : y a with
    | false => rfl
    | true => have bad := g a f; rw [e] at bad; cases bad

-- A duplicate entry can only enlarge the budget. No decidability of
-- function equality or finite-type machinery is required.
private theorem counted (xs : List A) (le : Sub x y) :
    count xs x ≤ count xs y ∧
      (count xs x = count xs y → ∀ a ∈ xs, x a = y a) := by
  induction xs with
  | nil => exact ⟨Nat.le_refl _,fun _ _ h => by cases h⟩
  | cons a xs ih =>
    rw [count,count]
    cases e : x a with
    | true =>
      rw [le a e]
      refine ⟨Nat.succ_le_succ ih.1,?_⟩
      intro eq b mem
      cases mem with
      | head => exact e.trans (le a e).symm
      | tail _ hit => exact ih.2 (Nat.succ.inj eq) _ hit
    | false =>
      cases f : y a with
      | true =>
        exact ⟨Nat.le.step ih.1,fun eq => False.elim
          (Nat.ne_of_lt (Nat.lt_succ_of_le ih.1) eq)⟩
      | false =>
        refine ⟨ih.1,?_⟩
        intro eq b mem
        cases mem with
        | head => exact e.trans f.symm
        | tail _ hit => exact ih.2 eq _ hit

private theorem bound (xs : List A) (p : Val A) : count xs p ≤ xs.length := by
  induction xs with
  | nil => exact Nat.le_refl _
  | cons a xs ih =>
    rw [count]
    split
    · exact Nat.succ_le_succ ih
    · exact Nat.le.step ih

variable [DecidableEq A] (cs : List (Clause A))

def advance (n : Nat) (p : Val A) := step scalar p (inner scalar cs empty p n) cs

def P (n : Nat) : Nat → Val A
  | 0 => empty
  | d+1 => advance cs n (P n d)

def W (n d : Nat) := inner scalar cs empty (P cs n d) n

def denied (n d : Nat) : Val A := fun a => !(W cs n d a)

def layers (n d : Nat) : Pair A := ⟨P cs n d,W cs n d⟩

theorem recurrence (n d : Nat) :
    Same (P cs n (d+1)) (step scalar (P cs n d) (W cs n d) cs) := fun _ => rfl

theorem monotone (n : Nat) (h : Sub x y) : Sub (advance cs n x) (advance cs n y) :=
  stepUp h (anti cs empty h n) cs

theorem progress (n d : Nat) : Below (layers cs n d) (layers cs n (d+1)) :=
  let inc : Sub (P cs n d) (P cs n (d+1)) := grows cs (P cs n d) (W cs n d)
  ⟨inc,anti cs empty inc n⟩

theorem persist (n d : Nat) (h : Same (P cs n d) (P cs n (d+1))) (k : Nat) :
    Same (P cs n d) (P cs n (d+k)) := by
  induction k with
  | zero => exact fun _ => rfl
  | succ k ih =>
    have next := equal (monotone cs n (forward ih)) (monotone cs n (reverse ih))
    exact fun a => (h a).trans (next a)

-- If layer d+1 differs from d then each of the first d+1 steps
-- contributed at least one new atom. This is the n-step cutoff.
theorem cutoff (all : Complete as) (n : Nat) :
    Same (P cs n as.length) (P cs n (as.length+1)) := by
  have tick (d : Nat) : Same (P cs n d) (P cs n (d+1)) ∨
      count as (P cs n d) < count as (P cs n (d+1)) := by
    have c := counted as (progress cs n d).1
    rcases Nat.eq_or_lt_of_le c.1 with eq | lt
    · exact .inl (fun a => c.2 eq a (all a))
    · exact .inr lt
  have tally (d : Nat) : Same (P cs n d) (P cs n (d+1)) ∨
      d < count as (P cs n (d+1)) := by
    induction d with
    | zero =>
      rcases tick 0 with done | rise
      · exact .inl done
      · exact .inr (Nat.lt_of_le_of_lt (Nat.zero_le _) rise)
    | succ d ih =>
      rcases ih with done | prior
      · exact .inl (equal (monotone cs n (forward done)) (monotone cs n (reverse done)))
      rcases tick (d+1) with done | rise
      · exact .inl done
      · exact .inr (Nat.lt_of_le_of_lt prior rise)
  rcases tally as.length with done | big
  · exact done
  · exact False.elim (Nat.not_lt_of_le (bound as _) big)

def final (n : Nat) := run scalar cs empty n (2*n)

-- One direction: every stage is between the two well-founded bounds.
theorem sandwich (all : Complete as) (d : Nat) :
    Below (layers cs as.length d) (final cs as.length) := by
  let n := as.length
  let b := final cs n
  have closed : Sub (step scalar b.lo b.hi cs) b.lo :=
    (closedUnderW cs empty all).2.1
  have high : Same b.hi (inner scalar cs empty b.lo n) :=
    (outerFixed cs empty all).2
  have possible (k : Nat) (h : Sub (P cs n k) b.lo) : Sub b.hi (W cs n k) :=
    fun a ha => anti cs empty h n a (forward high a ha)
  have stage : Sub (P cs n d) b.lo := by
    induction d with
    | zero => exact bottom _
    | succ k ih => exact fun a ha => closed a (stepUp ih (possible k ih) cs a ha)
  exact ⟨stage,possible d stage⟩

-- Once P stabilizes, the lower component is closed under one positive
-- step with W fixed. Minimality of the inner closure then suffices for
-- the older alternating operator's least-pair theorem.
theorem closed (n d : Nat) (h : Same (P cs n d) (P cs n (d+1))) :
    Below (turn scalar cs empty n (layers cs n d)) (layers cs n d) :=
  ⟨minimal cs empty (W cs n d) n (bottom _) (reverse h),fun _ hit => hit⟩

theorem bridge (all : Complete as) :
    Equal (layers cs as.length as.length)
      (run scalar cs empty as.length (2*as.length)) := by
  have lo := sandwich cs all as.length
  have hi := leastBounds cs empty as.length (2*as.length)
    (closed cs _ _ (cutoff cs all as.length))
  exact ⟨equal lo.1 hi.1,equal hi.2 lo.2⟩

theorem excludes (all : Complete as) (i j : Nat) (a : A)
    (yes : P cs as.length i a = true) : denied cs as.length j a = false := by
  have inLo := (sandwich cs all i).1 a yes
  have inHi := consistent cs empty as.length (2*as.length) a inLo
  have maybe : W cs as.length j a = true := (sandwich cs all j).2 a inHi
  rw [denied,maybe]
  rfl

theorem denial (all : Complete as) (a : A) :
    denied cs as.length as.length a = lower scalar (final cs as.length) (.neg a) :=
  congrArg Bool.not ((bridge cs all).2 a)

def Positive := ∀ c ∈ cs, ∀ l ∈ c.body, ∃ a, l = Lit.pos a

omit [DecidableEq A] in
private theorem positiveBody (ls : List (Lit A)) (only : ∀ l ∈ ls, ∃ a, l = Lit.pos a)
    (p q r : Val A) : body scalar p q ls = body scalar p r ls := by
  induction ls with
  | nil => rfl
  | cons l ls ih =>
    obtain ⟨a,rfl⟩ := only l (.head _)
    exact congrArg (Bool.and (p a)) (ih (fun t mem => only t (.tail _ mem)))

theorem positiveStep (only : Positive cs) (p q r : Val A) :
    Same (step scalar p q cs) (step scalar p r cs) := by
  intro a
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    have tail := ih (fun d mem => only d (.tail _ mem))
    rw [step,step]
    by_cases h : c.head = a
    · rw [if_pos h,if_pos h,positiveBody c.body (only c (.head _)) p q r,tail]
    · rw [if_neg h,if_neg h,tail]

-- In the positive fragment the upper computation has no influence
-- on *any* layer. No finiteness hypothesis is needed for this identity.
theorem positive (only : Positive cs) (n d : Nat) (q : Val A) :
    Same (P cs n d) (inner scalar cs empty q d) := by
  induction d with
  | zero => exact fun _ => rfl
  | succ d ih =>
    have idQ : Sub q q := fun _ h => h
    have previous := equal (stepUp (forward ih) idQ cs) (stepUp (reverse ih) idQ cs)
    exact fun a => (positiveStep cs only (P cs n d) (W cs n d) q a).trans (previous a)

section
variable {I : Interface} {B V : Type} (g : Strategy.Game I V B) (tab : Strategy.Table g)

theorem compiled : Positive (Strategy.compile g tab.rows) := by
  have mapped {R : Type} (xs : List (R × B)) :
      ∀ l ∈ xs.map (fun p => Lit.pos p.2), ∃ b, l = Lit.pos b := by
    induction xs with
    | nil => intro _ h; cases h
    | cons x xs ih =>
      intro l h
      cases h with
      | head => exact ⟨_,rfl⟩
      | tail _ hit => exact ih _ hit
  suffices all : ∀ rows, Positive (Strategy.compile g rows) from all tab.rows
  intro rows
  induction rows with
  | nil => intro _ h; cases h
  | cons row rest ih =>
    intro c h l mem
    cases h with
    | head =>
      obtain ⟨b,m⟩ := row
      cases m with
      | answer => cases mem
      | command cmd => exact mapped (g.groups b cmd) l mem
    | tail _ hit => exact ih c hit l mem

-- k counts rule layers. A legal return first wins at k=1.
theorem strategy [DecidableEq B] (k : Nat) (b : B) :
    P (Strategy.compile g tab.rows) tab.atoms.length k b = true ↔ Strategy.Wins g k b := by
  rw [positive _ (compiled g tab) tab.atoms.length k empty b]
  exact Strategy.derivable g tab empty k b
end

namespace Controls

def chain : List (Clause Bool) := [⟨false,[]⟩,⟨true,[.pos false]⟩]

def mixed : List (Clause Bool) := [⟨false,[]⟩,⟨true,[.neg false]⟩]

-- Insufficient rounds can leave a known truth out, even when positive.
theorem depth :
    P chain 2 0 false = false ∧ P chain 2 1 false = true ∧
    P chain 2 1 true = false ∧ P chain 2 2 true = true ∧
    W chain 2 0 true = true ∧ W chain 1 0 true = false :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

-- Unlike the thresholds of a positive answer, a denial can start at
-- zero. A negative self-cycle instead leaves both polarities unproved.
theorem cycles :
    denied Signed.Controls.positive 2 0 true = true ∧
    P Signed.Controls.positive 2 2 true = false ∧
    P Signed.Controls.odd 2 2 true = false ∧
    denied Signed.Controls.odd 2 2 true = false :=
  ⟨rfl,rfl,rfl,rfl⟩

theorem delayed :
    denied mixed 2 0 true = false ∧ denied mixed 2 1 true = true ∧
    P mixed 2 2 true = false ∧ P Signed.Controls.absence 2 1 true = true ∧
    (run scalar Signed.Controls.absence empty 2 1).lo true = false :=
  ⟨rfl,rfl,rfl,rfl,rfl⟩
end Controls

#print axioms recurrence
#print axioms monotone
#print axioms progress
#print axioms persist
#print axioms cutoff
#print axioms sandwich
#print axioms closed
#print axioms bridge
#print axioms excludes
#print axioms denial
#print axioms positiveStep
#print axioms positive
#print axioms compiled
#print axioms strategy
#print axioms Controls.depth
#print axioms Controls.cycles
#print axioms Controls.delayed

end Lion.Bridge
