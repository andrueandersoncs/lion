import Unique

namespace Lion.Bounds

/- Truth and falsity are separate bits of evidence. A lower request seeks
   truth. An upper request asks for the absence of falsity. -/
structure Evidence where
  yes : Bool
  no : Bool

inductive Side where
  | lower | upper

def other : Side → Side
  | .lower => .upper
  | .upper => .lower

def select (s : Side) (e : Evidence) : Bool :=
  match s with
  | .lower => e.yes
  | .upper => !e.no

def total (b : Bool) : Evidence := ⟨b, !b⟩
def swap (x : Evidence) : Evidence := ⟨x.no, x.yes⟩
def both (x y : Evidence) : Evidence := ⟨x.yes && y.yes, x.no || y.no⟩
def either (x y : Evidence) : Evidence := ⟨x.yes || y.yes, x.no && y.no⟩

theorem negative (s : Side) (x : Evidence) :
    select s (swap x) = !select (other s) x := by
  cases s
  · exact (Bool.not_not _).symm
  · rfl

theorem conjunction (s : Side) (x y : Evidence) :
    select s (both x y) = (select s x && select s y) := by
  cases s
  · rfl
  · change (!(x.no || y.no)) = (!x.no && !y.no)
    cases x.no <;> rfl

theorem disjunction (s : Side) (x y : Evidence) :
    select s (either x y) = (select s x || select s y) := by
  cases s
  · rfl
  · change (!(x.no && y.no)) = (!x.no || !y.no)
    cases x.no <;> rfl

theorem determinate (s : Side) (b : Bool) : select s (total b) = b := by
  cases s <;> cases b <;> rfl

inductive Query (A : Type) where
  | bit (b : Bool)
  | atom (a : A)
  | deny (p : Query A)
  | conj (p q : Query A)
  | disj (p q : Query A)

variable {A I R : Type}

def evaluate (v : A → Evidence) : Query A → Evidence
  | .bit b => total b
  | .atom a => v a
  | .deny p => swap (evaluate v p)
  | .conj p q => both (evaluate v p) (evaluate v q)
  | .disj p q => either (evaluate v p) (evaluate v q)

/- The continuations are residual programs. Instantiating R by trees and
   ask by a node gives the exact ordered request tree. A handler may stop
   without replying. This is a fold, not eager execution of both children. -/
abbrev Ask (A R : Type) := Side → A → R → R → R

def run (ask : Ask A R) : Query A → Side → R → R → R
  | .bit b, _, y, n => if b then y else n
  | .atom a, s, y, n => ask s a y n
  | .deny p, s, y, n => run ask p (other s) n y
  | .conj p q, s, y, n => run ask p s (run ask q s y n) n
  | .disj p q, s, y, n => run ask p s y (run ask q s y n)

def stable (v : A → Evidence) : Ask A R :=
  fun s a y n => if select s (v a) then y else n

theorem composition (v : A → Evidence) (p : Query A) (s : Side) (y n : R) :
    run (stable v) p s y n = if select s (evaluate v p) then y else n := by
  induction p generalizing s y n with
  | bit b => rw [run, evaluate, determinate]
  | atom a => rfl
  | deny p ih =>
    rw [run, ih, evaluate, negative]
    cases select (other s) (evaluate v p) <;> rfl
  | conj p q hp hq =>
    rw [run, hp, hq, evaluate, conjunction]
    cases select s (evaluate v p) <;> rfl
  | disj p q hp hq =>
    rw [run, hp, hq, evaluate, disjunction]
    cases select s (evaluate v p) <;> rfl

def counter (p q : Query A) : Query A := .conj p (.deny q)

def implies (p q : Query A) : Query A := .deny (counter p q)

variable (ask : Ask A R) (p q : Query A) (s : Side) (y n : R)

-- This also applies if an entire counterexample is one opaque solver read.
theorem denial : run ask (.deny p) s y n = run ask p (other s) n y := rfl

theorem doubleDenial : run ask (.deny (.deny p)) s y n = run ask p s y n := by
  cases s <;> rfl

theorem conditional : run ask (implies p q) s y n =
    run ask p (other s) (run ask q s y n) y := by
  cases s <;> rfl

theorem implication (v : A → Evidence) :
    select s (evaluate v (implies p q)) =
      if select (other s) (evaluate v p) then select s (evaluate v q) else true := by
  unfold implies counter
  rw [evaluate, negative, evaluate, conjunction, evaluate, negative]
  have h : other (other s) = s := by cases s <;> rfl
  rw [h]
  cases select (other s) (evaluate v p) <;> cases select s (evaluate v q) <;> rfl

/- The supplied list is the whole quantifier domain, in traversal order,
   including any repeats. Each body is already instantiated at its index. -/
def existsIn (f : I → Query A) : List I → Query A
  | [] => .bit false
  | i :: is => .disj (f i) (existsIn f is)

def universal (f : I → Query A) (xs : List I) : Query A :=
  .deny (existsIn (fun i => .deny (f i)) xs)

def obligation (g h : I → Query A) (xs : List I) : Query A :=
  .deny (existsIn (fun i => counter (g i) (h i)) xs)

theorem allSchedule (f : I → Query A) (xs : List I) :
    run ask (universal f xs) s y n = xs.foldr (fun i k => run ask (f i) s k n) y := by
  induction xs with
  | nil => rfl
  | cons i is ih =>
    change run ask (.deny (.deny (f i))) s (run ask (universal f is) s y n) n = _
    rw [doubleDenial, ih]
    rfl

theorem sameObligation (g h : I → Query A) (xs : List I) :
    run ask (obligation g h xs) s y n =
      run ask (universal (fun i => implies (g i) (h i)) xs) s y n := by
  rw [allSchedule]
  induction xs with
  | nil => rfl
  | cons i is ih =>
    change run ask (implies (g i) (h i)) s (run ask (obligation g h is) s y n) n = _
    rw [ih]
    rfl

theorem finiteAll (v : A → Evidence) (f : I → Query A) (xs : List I) :
    select s (evaluate v (universal f xs)) = xs.all (fun i => select s (evaluate v (f i))) := by
  induction xs with
  | nil => cases s <;> rfl
  | cons i is ih =>
    change select s (swap (either (swap (evaluate v (f i))) (evaluate v
      (existsIn (fun j => .deny (f j)) is)))) = _
    rw [negative, disjunction, negative, List.all_cons, ← ih]
    unfold universal
    rw [evaluate, negative]
    have h : other (other s) = s := by cases s <;> rfl
    rw [h]
    cases select s (evaluate v (f i)) <;>
      cases select (other s) (evaluate v (existsIn (fun j => .deny (f j)) is)) <;> rfl

/- Total symbolic Boolean operands, at each assignment separately. -/
def classicalAt (v : A → Bool) : Query A → Bool
  | .bit b => b
  | .atom a => v a
  | .deny a => !classicalAt v a
  | .conj a b => classicalAt v a && classicalAt v b
  | .disj a b => classicalAt v a || classicalAt v b

theorem specialize (v : A → Bool) :
    select s (evaluate (fun a => total (v a)) p) = classicalAt v p := by
  induction p generalizing s with
  | bit b => exact determinate s b
  | atom a => exact determinate s (v a)
  | deny a ih => rw [evaluate, negative, ih, classicalAt]
  | conj a b ha hb => rw [evaluate, conjunction, ha, hb, classicalAt]
  | disj a b ha hb => rw [evaluate, disjunction, ha, hb, classicalAt]

theorem symbolic (v : A → Bool) :
    select s (evaluate (fun a => total (v a)) (implies p q)) =
      (!classicalAt v p || classicalAt v q) := by
  rw [implication, specialize, specialize]
  cases classicalAt v p <;> rfl

def unknown : Evidence := ⟨false, false⟩

def Coherent (x : Evidence) := x.yes = true → x.no = false

private theorem closed (a b : Evidence) (ha : Coherent a) (hb : Coherent b) :
    Coherent (swap a) ∧ Coherent (both a b) ∧ Coherent (either a b) := by
  obtain ⟨i,j⟩ := a
  obtain ⟨k,l⟩ := b
  cases i <;> cases j <;> cases k <;> cases l <;>
    first | exact False.elim (Bool.noConfusion (ha rfl))
          | exact False.elim (Bool.noConfusion (hb rfl))
          | exact ⟨by intro h; cases h <;> rfl,
                   by intro h; cases h <;> rfl,
                   by intro h; cases h <;> rfl⟩

theorem coherent (v : A → Evidence) (h : ∀ a, Coherent (v a)) :
    Coherent (evaluate v p) := by
  induction p with
  | bit b => cases b <;> intro hp <;> cases hp <;> rfl
  | atom a => exact h a
  | deny a ha => exact (closed _ _ ha ha).1
  | conj a b ha hb => exact (closed _ _ ha hb).2.1
  | disj a b ha hb => exact (closed _ _ ha hb).2.2

/- The second read must use the same view as the initial denial. A successful
   denial already classifies the child. Failure leaves two possibilities. -/
inductive Reason where
  | missing | held | undecided

def explain (v : A → Evidence) (c : Query A) : Reason :=
  run (stable v) (.deny c) .lower .missing
    (run (stable v) c .lower .held .undecided)

theorem passed (v : A → Evidence) (h : ∀ a, Coherent (v a))
    (ok : select .lower (evaluate v (.deny p)) = true) :
    explain v p = .missing ∧ evaluate v p = total false := by
  unfold explain
  rw [composition, ok]
  refine ⟨rfl, ?_⟩
  have good := coherent p v h
  change (evaluate v p).no = true at ok
  generalize evaluate v p = x at *
  obtain ⟨i,j⟩ := x
  cases j <;> cases ok
  cases i
  · rfl
  · exact False.elim (Bool.noConfusion (good rfl))

theorem failed (v : A → Evidence)
    (miss : select .lower (evaluate v (.deny p)) = false) :
    (explain v p = .held ∧ evaluate v p = total true) ∨
    (explain v p = .undecided ∧ evaluate v p = unknown) := by
  unfold explain
  rw [composition, composition, miss]
  change (evaluate v p).no = false at miss
  generalize evaluate v p = x at *
  obtain ⟨i,j⟩ := x
  cases j <;> cases miss
  cases i
  · exact .inr ⟨rfl,rfl⟩
  · exact .inl ⟨rfl,rfl⟩

theorem onlyLower : select s (total true) ≠ select s unknown ↔ s = .lower := by
  cases s
  · exact ⟨fun _ => rfl, fun _ h => Bool.noConfusion h⟩
  · exact ⟨fun h => False.elim (h rfl), fun h => nomatch h⟩

section Signed

/- Finite ground signed clauses. Facts are empty bodies. Completeness of
   the supplied inventory is required, distinctness is not required. -/
variable [DecidableEq A] (cs : List (Signed.Clause A)) (as : List A)

def cuts (a : A) : Evidence :=
  let t := Balance.decode as.length (Balance.compute as (Rank.Connect.rules cs))
  ⟨decide (t.P a ≤ as.length), decide (t.N a ≤ as.length)⟩

def model := Signed.run Signed.scalar cs Bridge.empty as.length (2 * as.length)

private theorem bitOf {b : Bool} {P : Prop} [Decidable P]
    (h : P ↔ b = true) : decide P = b := by
  cases b
  · exact Bool.eq_false_iff.mpr (fun e => Bool.noConfusion (h.mp (of_decide_eq_true e)))
  · exact decide_eq_true (h.mpr rfl)

theorem signedCuts (all : Signed.Complete as) (a : A) :
    cuts cs as a = ⟨(model cs as).lo a, !(model cs as).hi a⟩ := by
  have h := Balance.signed cs as all a
  exact congr (congrArg Evidence.mk (bitOf h.1)) (bitOf h.2)

theorem signedCoherent (all : Signed.Complete as) :
    Coherent (evaluate (cuts cs as) p) := by
  apply coherent
  intro a
  rw [signedCuts cs as all]
  intro h
  have hi : (model cs as).hi a = true :=
    Signed.consistent cs Bridge.empty as.length (2 * as.length) a h
  change (!(model cs as).hi a) = false
  rw [hi]
  rfl

def literal : Signed.Lit A → Query A
  | .pos a => .atom a
  | .neg a => .deny (.atom a)

theorem signedRead (all : Signed.Complete as) (l : Signed.Lit A) :
    select s (evaluate (cuts cs as) (literal l)) =
      match s with
      | .lower => Signed.lower Signed.scalar (model cs as) l
      | .upper => Signed.upper Signed.scalar (model cs as) l := by
  cases l with
  | pos a =>
    rw [literal, evaluate, signedCuts cs as all]
    cases s
    · rfl
    · exact Bool.not_not _
  | neg a =>
    rw [literal, evaluate, evaluate, signedCuts cs as all]
    cases s <;> rfl

end Signed

section Controls

def odd : List (Signed.Clause Unit) := [⟨(), [.neg ()]⟩]

theorem oddCycle : cuts odd [()] () = unknown := by
  rw [signedCuts odd [()] (fun a => by cases a; exact List.mem_cons_self)]
  rfl

theorem partialAnswers (a : A) (v : A → Evidence) (h : v a = unknown) :
    evaluate v (.deny (.atom a)) = unknown ∧
    evaluate v (.disj (.atom a) (.deny (.atom a))) = unknown ∧
    evaluate v (implies (.atom a) (.atom a)) = unknown := by
  change swap (v a) = unknown ∧ either (v a) (swap (v a)) = unknown ∧
    swap (both (v a) (swap (v a))) = unknown
  rw [h]
  exact ⟨rfl,rfl,rfl⟩

theorem totalAnswers (a : A) (v : A → Bool) :
    classicalAt v (.disj (.atom a) (.deny (.atom a))) = true ∧
    classicalAt v (implies (.atom a) (.atom a)) = true := by
  change (v a || !v a) = true ∧ (!(v a && !v a)) = true
  cases v a <;> exact ⟨rfl,rfl⟩

end Controls

#print axioms negative
#print axioms conjunction
#print axioms disjunction
#print axioms determinate
#print axioms composition
#print axioms denial
#print axioms doubleDenial
#print axioms conditional
#print axioms implication
#print axioms allSchedule
#print axioms sameObligation
#print axioms finiteAll
#print axioms specialize
#print axioms symbolic
#print axioms coherent
#print axioms passed
#print axioms failed
#print axioms onlyLower
#print axioms signedCuts
#print axioms signedCoherent
#print axioms signedRead
#print axioms oddCycle
#print axioms partialAnswers
#print axioms totalAnswers

end Lion.Bounds
