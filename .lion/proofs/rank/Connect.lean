import Bridge
import Local

/- GF.RANK connects the independent certificate semantics (sets as
   predicates) to Signed and to public games. No algorithm for finding a
   certificate or selecting a winning move is assumed here. -/
namespace Lion.Rank.Connect
open Signed

variable {A : Type} {as : List A}

def translate : Lit A → Local.Lit A
  | .pos a => .pos a
  | .neg a => .neg a

def read (p : Val A) : Local.Region A := fun a => p a = true

private theorem flip (b : Bool) : (!b) = true ↔ ¬b = true := by
  cases b <;> decide

theorem literal (p q : Val A) (l : Lit A) :
    test scalar p q l = true ↔ Local.holds (read p) (read q) (translate l) := by
  cases l with
  | pos => exact Iff.rfl
  | neg a => exact flip (q a)

theorem premises (p q : Val A) (ls : List (Lit A)) :
    body scalar p q ls = true ↔
    ∀ l ∈ ls.map translate, Local.holds (read p) (read q) l := by
  induction ls with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => rfl⟩
  | cons l ls ih =>
    change (test scalar p q l && body scalar p q ls) = true ↔ _
    constructor
    · intro ok x hit
      cases h : test scalar p q l with
      | false => rw [h] at ok; cases ok
      | true =>
        rw [h] at ok
        cases hit with
        | head => exact (literal p q l).mp h
        | tail _ m => exact ih.mp ok _ m
    · intro all
      rw [(literal p q l).mpr (all _ (.head _))]
      exact ih.mpr (fun x h => all x (.tail _ h))

-- The certificate operator does not explicitly keep previously true
-- atoms. Starting from bottom, every previous reason still applies.
theorem grows (r : Local.Rules A) (d : Nat) (a : A) :
    Local.layer r d a → Local.layer r (d+1) a := by
  induction d generalizing a with
  | zero => exact fun h => by cases h
  | succ d ih => exact Local.stepMap ih (Local.leastMap ih) a

variable [DecidableEq A]

def rules : List (Clause A) → Local.Rules A
  | [], _ => []
  | c :: cs, a =>
    if c.head = a then c.body.map translate :: rules cs a else rules cs a

variable (cs : List (Clause A))

private theorem eitherBit (u v : Bool) : (u || v) = true ↔ u = true ∨ v = true := by
  cases u <;> cases v <;> decide

theorem indexed (p q : Val A) (a : A) :
    step scalar p q cs a = true ↔
      read p a ∨ Local.Step (rules cs) (read p) (read q) a := by
  induction cs with
  | nil =>
    constructor
    · exact Or.inl
    · rintro (prior | ⟨_,h,_⟩)
      · exact prior
      · cases h
  | cons c cs ih =>
    unfold Local.Step at ih ⊢
    rw [step,rules]
    by_cases hit : c.head = a
    · rw [if_pos hit,if_pos hit]
      apply (eitherBit _ _).trans
      constructor
      · rintro (yes | tail)
        · exact .inr ⟨_,.head _,(premises p q c.body).mp yes⟩
        rcases ih.mp tail with old | ⟨b,h,ok⟩
        · exact .inl old
        · exact .inr ⟨b,.tail _ h,ok⟩
      · rintro (old | ⟨b,h,ok⟩)
        · exact .inr (ih.mpr (.inl old))
        cases h with
        | head => exact .inl ((premises p q c.body).mpr ok)
        | tail _ old => exact .inr (ih.mpr (.inr ⟨b,old,ok⟩))
    · rw [if_neg hit,if_neg hit]
      exact ih

-- A Boolean iterate is contained in every closed predicate, including
-- predicates whose membership cannot be decided by any program.
theorem inside (q : Val A) (k : Nat) (a : A) :
    read (inner scalar cs Bridge.empty q k) a → Local.Least (rules cs) (read q) a := by
  intro hit x closed
  induction k generalizing a with
  | zero => cases hit
  | succ k ih =>
    rcases (indexed cs _ q a).mp hit with old | added
    · exact ih _ old
    · exact closed a (Local.stepMap ih (fun _ h => h) a added)

theorem reduct (all : Complete as) (q : Val A) (a : A) :
    read (inner scalar cs Bridge.empty q as.length) a ↔ Local.Least (rules cs) (read q) a := by
  refine ⟨inside cs q _ a,?_⟩
  intro least
  apply least
  intro z needed
  have hit := (indexed cs _ q z).mpr (.inr needed)
  exact (innerFixed cs Bridge.empty q all z).trans hit

private theorem upperCut (all : Complete as) (d : Nat)
    (prev : ∀ a, read (Bridge.P cs as.length d) a ↔ Local.layer (rules cs) d a) (a : A) :
    read (Bridge.W cs as.length d) a ↔ Local.Least (rules cs) (Local.layer (rules cs) d) a :=
  (reduct cs all _ a).trans
    ⟨Local.leastMap (fun z => (prev z).mpr) a, Local.leastMap (fun z => (prev z).mp) a⟩

theorem layers (all : Complete as) (d : Nat) (a : A) :
    read (Bridge.P cs as.length d) a ↔ Local.layer (rules cs) d a := by
  induction d generalizing a with
  | zero => exact ⟨fun h => (by cases h), fun h => by cases h⟩
  | succ d ih =>
    have upper := upperCut cs all d ih
    apply (indexed cs (Bridge.P cs as.length d) (Bridge.W cs as.length d) a).trans
    constructor
    · rintro (prior | hit)
      · exact grows _ d a ((ih a).mp prior)
      · exact Local.stepMap (fun z => (ih z).mp) (fun z => (upper z).mpr) a hit
    · exact fun hit => .inr (Local.stepMap (fun z => (ih z).mpr) (fun z => (upper z).mp) a hit)

variable {t : Local.Table A} {d : Nat}

theorem positive (all : Complete as) (ok : Local.Accept (rules cs) as.length t)
    (hd : d ≤ as.length) (a : A) :
    t.P a ≤ d ↔ Bridge.P cs as.length d a = true :=
  (Local.exactP ok hd a).trans (layers cs all d a).symm

theorem negative (all : Complete as) (ok : Local.Accept (rules cs) as.length t)
    (hd : d ≤ as.length) (a : A) :
    t.N a ≤ d ↔ Bridge.denied cs as.length d a = true := by
  have w := upperCut cs all d (layers cs all d) a
  apply (Local.exactN ok hd a).trans
  exact Iff.trans ⟨fun no yes => no (w.mp yes),fun no yes => no (w.mpr yes)⟩
    (flip (Bridge.W cs as.length d a)).symm

theorem verdicts (all : Complete as) (ok : Local.Accept (rules cs) as.length t) (a : A) :
    let b := run scalar cs Bridge.empty as.length (2 * as.length)
    (t.P a ≤ as.length ↔ lower scalar b (.pos a) = true) ∧
    (t.N a ≤ as.length ↔ lower scalar b (.neg a) = true) := by
  have yes := positive cs all ok (Nat.le_refl _) a
  have no := negative cs all ok (Nat.le_refl _) a
  have lo : Bridge.P cs as.length as.length a =
      lower scalar (Bridge.final cs as.length) (.pos a) := (Bridge.bridge cs all).1 a
  rw [lo] at yes
  rw [Bridge.denial cs all] at no
  exact ⟨yes,no⟩

-- An answer needs one rule, so drop one layer to obtain the number
-- of commands. Keep top separate from every finite command budget.
def rankOf (scores : Local.Table A) (n : Nat) (b : A) : Option Nat :=
  if scores.P b ≤ n then some (scores.P b - 1) else none

section
variable {I : Interface} {V B : Type} [DecidableEq B]
  (g : Strategy.Game I V B) (tab : Strategy.Table g) {scores : Local.Table B}

theorem wins (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores)
    (hd : d ≤ tab.atoms.length) (b : B) :
    scores.P b ≤ d ↔ Strategy.Wins g d b :=
  (positive _ tab.all ok hd b).trans (Bridge.strategy g tab d b)

-- A score of d+1 means a guaranteed public policy using at most d
-- commands exists, and no policy fits one fewer rule layer.
theorem cheapest (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores)
    (hd : d+1 ≤ tab.atoms.length) (b : B) :
    scores.P b = d+1 ↔ Strategy.Wins g (d+1) b ∧ ¬Strategy.Wins g d b := by
  have now := wins g tab ok hd b
  have earlier := wins g tab ok (Nat.le_of_lt hd) b
  constructor
  · exact fun eq => ⟨now.mp (Nat.le_of_eq eq),fun win =>
      Nat.not_le_of_lt (Nat.lt_of_lt_of_eq (Nat.lt_succ_self _) eq.symm) (earlier.mpr win)⟩
  · rintro ⟨win,lost⟩
    exact Nat.le_antisymm (now.mpr win) (Nat.lt_of_not_ge fun h => lost (earlier.mp h))

theorem rank (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores)
    (b : B) :
    rankOf scores tab.atoms.length b = Strategy.ranks g tab tab.atoms.length b := by
  have found := Strategy.discovery g tab tab.atoms.length b
  unfold rankOf
  cases h : Strategy.ranks g tab tab.atoms.length b with
  | none =>
    rw [h] at found
    exact if_neg (fun under => found ((wins g tab ok (Nat.le_refl _) b).mp under))
  | some k =>
    rw [h] at found
    have eq := (cheapest g tab ok found.1 b).mpr found.2
    have le : k+1 ≤ tab.atoms.length := found.1
    rw [eq,if_pos le]
    rfl

theorem policy (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores)
    (k : Nat) (b : B) :
    Strategy.Under k (rankOf scores tab.atoms.length b) ↔ Strategy.Wins g k b := by
  rw [rank g tab ok]
  exact Strategy.computed g tab k b

theorem localGame (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores) :
    Strategy.Local g (rankOf scores tab.atoms.length) :=
  Strategy.localOfExact (policy g tab ok)

-- A finite denial of a positive game is already visible at zero.
theorem impossible (ok : Local.Accept (rules (Strategy.compile g tab.rows)) tab.atoms.length scores)
    (b : B) : scores.N b = 0 ↔ ¬∃ d, Strategy.Wins g (d+1) b := by
  have no := negative _ tab.all ok (Nat.zero_le _) b
  have possible := Strategy.saturated g tab Strategy.empty b
  constructor
  · intro eq win
    exact (flip _).mp (no.mp (Nat.le_of_eq eq)) (possible.mpr win)
  · intro fail
    exact Nat.eq_zero_of_le_zero
      (no.mpr ((flip _).mpr (fun h => fail (possible.mp h))))
end

namespace Controls

def rows : List (Clause Bool) :=
  [⟨false,[]⟩,⟨true,[.pos false]⟩,⟨false,[.neg true,.pos true,.pos true]⟩,⟨true,[.pos false]⟩]

theorem order :
    rules rows false = [[],[.neg true,.pos true,.pos true]] ∧
    rules rows true = [[.pos false],[.pos false]] := ⟨rfl,rfl⟩

-- Test the conversion alone, including a zero-command answer and top.
theorem boundary :
    let scores : Local.Table Nat := ⟨id,id,id⟩
    rankOf scores 3 1 = some 0 ∧ rankOf scores 3 3 = some 2 ∧ rankOf scores 3 4 = none :=
  ⟨rfl,rfl,rfl⟩
end Controls

#print axioms literal
#print axioms premises
#print axioms grows
#print axioms indexed
#print axioms inside
#print axioms reduct
#print axioms layers
#print axioms positive
#print axioms negative
#print axioms verdicts
#print axioms wins
#print axioms cheapest
#print axioms rank
#print axioms policy
#print axioms localGame
#print axioms impossible
#print axioms Controls.order
#print axioms Controls.boundary

end Lion.Rank.Connect
