import Absence

/- GF.PREMISE. A change at one scoped occurrence and a change in the
   interpretation of all negative premises have different clients. -/
namespace Lion.Scope
open Absence

inductive Request
  | matched
  | exhausted

-- The argument is the match bit, not the absence bit.
def want : Request → Bool → Bool
  | .matched, b => b
  | .exhausted, b => !b

variable {Term Output : Type}

-- Term fixes the surrounding binding scope. The question already binds
-- its private names. Neither operation opens or renames any binder.
def premise (neg : Term → Term) (req : Request) (q : Term) :=
  if positive (want req) then q else neg q

-- Starting with "not q", the native edit removes just the outer "not".
def native (neg : Term → Term) (q : Term) : Request → Term
  | .matched => q
  | .exhausted => neg q

theorem edit (neg : Term → Term) (req : Request) (q : Term) :
    premise neg req q = native neg q req := by
  cases req <;> rfl

-- The same client on both sides can inspect syntax, run the resulting
-- program, or observe evidence, interventions and work. This does not
-- identify different clients or prove any concrete parser correct.
theorem contextual (neg : Term → Term) (req : Request) (q : Term)
    (observe : Term → Output) :
    observe (premise neg req q) = observe (native neg q req) :=
  congrArg observe (edit neg req q)

-- An interpretation on signed search results. This is pointwise at a
-- fixed child bound. An interruption supplies neither Boolean answer.
def invert (b : Option Bool) := b.map Bool.not

theorem signed (req : Request) (absent : Option Bool) :
    premise invert req (invert absent) =
    absent.map (fun b => want req (!b)) := by
  cases req <;> cases absent with
  | none => rfl
  | some b => cases b <;> rfl

theorem onSearch {D W A E : Type} (r : Family.Algebra D W) (w : W)
    (xs : List (Row D A E)) (ok : total r w xs) (req : Request) :
    premise invert req (invert (verdict (search r w 0 xs))) =
    some (want req (r.see w (union r xs))) := by
  rw [signed, complete r w 0 xs ok, r.flip]
  cases r.see w (union r xs) <;> rfl

-- The two ground clauses in plan-coverage.json. Interpret absence
-- *inside the coverage program* independently of the domain premise.
-- Sets are total Boolean membership tests; no finite universe is needed.
variable {A : Type} (required visited : A → Bool)

def missing (op : Bool → Bool) (x : A) : Bool :=
  (required x && op (visited x)) || (visited x && op (required x))

def normal := missing required visited (want .exhausted)
def reversed := missing required visited (want .matched)

theorem difference (x : A) :
    normal required visited x = (required x != visited x) := by
  unfold normal missing
  cases required x <;> cases visited x <;> rfl

theorem intersection (x : A) :
    reversed required visited x = (required x && visited x) := by
  unfold reversed missing
  cases required x <;> cases visited x <;> rfl

def clear (report : A → Bool) := ∀ x, report x = false

theorem completeIff :
    clear (normal required visited) ↔ ∀ x, required x = visited x := by
  constructor
  · intro h x
    have z := h x
    rw [difference] at z
    cases e : required x <;> cases f : visited x <;> rw [e,f] at z <;>
      first | rfl | exact Bool.noConfusion z
  · intro h x
    rw [difference, h x]
    cases visited x <;> rfl

theorem disjointIff :
    clear (reversed required visited) ↔ ∀ x, required x = true → visited x = false := by
  constructor
  · intro h x hx
    have z := h x
    rw [intersection, hx] at z
    exact z
  · intro h x
    rw [intersection]
    cases e : required x with
    | false => rfl
    | true => exact h x e

-- At any member of either set, and only there, a global change to the
-- negative operator changes the membership of the missing report.
theorem detects (x : A) :
    (normal required visited x != reversed required visited x) =
      (required x || visited x) := by
  rw [difference, intersection]
  cases required x <;> cases visited x <;> rfl

variable [DecidableEq A]

def withdraw (a x : A) := if x = a then false else visited x

theorem withdrawal (a x : A) :
    normal required (withdraw visited a) x =
      (if x = a then required x else normal required visited x) ∧
    reversed required (withdraw visited a) x =
      (if x = a then false else reversed required visited x) := by
  rw [difference, intersection, withdraw]
  by_cases h : x = a
  · rw [if_pos h, if_pos h, if_pos h]
    cases required x <;> exact ⟨rfl,rfl⟩
  · rw [if_neg h, if_neg h, if_neg h, difference, intersection]
    exact ⟨rfl,rfl⟩

theorem equalWithdrawal (a x : A) (present : required a = true) :
    normal required (withdraw required a) x = decide (x = a) ∧
    reversed required (withdraw required a) x = withdraw required a x := by
  have h := withdrawal required required a x
  rw [h.1,h.2,withdraw,difference,intersection]
  by_cases hx : x = a
  · rw [if_pos hx, if_pos hx, if_pos hx, decide_eq_true hx,hx,present]
    exact ⟨rfl,rfl⟩
  · rw [if_neg hx, if_neg hx, if_neg hx, decide_eq_false hx]
    cases required x <;> exact ⟨rfl,rfl⟩

namespace Controls

-- Empty sets hide the fault. One required and visited name already
-- suffices. Removing its visit reverses the two verdicts.
def singleton (_ : Unit) := true
def empty (_ : Unit) := false

theorem minimal :
    (∀ x, normal empty empty x = reversed empty empty x) ∧
    normal singleton singleton () = false ∧ reversed singleton singleton () = true ∧
    normal singleton (withdraw singleton ()) () = true ∧
    reversed singleton (withdraw singleton ()) () = false :=
  ⟨fun _ => rfl,rfl,rfl,rfl,rfl⟩

-- false is root, true is second. After withdrawal a count of one on
-- each side misses the disagreement about identity.
def both (_ : Bool) := true
def names (report : Bool → Bool) := [false,true].filter report

theorem two :
    names (normal both both) = [] ∧
    names (reversed both both) = [false,true] ∧
    names (normal both (withdraw both false)) = [false] ∧
    names (reversed both (withdraw both false)) = [true] :=
  ⟨rfl,rfl,rfl,rfl⟩

-- Remove the required-but-unvisited clause. Equal-input tests cannot
-- catch this independent fault. The withdrawal catches it.
def incomplete (r v : Bool → Bool) (x : Bool) := v x && !r x

theorem hidden :
    names (incomplete both both) = names (normal both both) ∧
    names (incomplete both (withdraw both false)) = [] ∧
    names (normal both (withdraw both false)) = [false] :=
  ⟨rfl,rfl,rfl⟩

end Controls

#print axioms edit
#print axioms contextual
#print axioms signed
#print axioms onSearch
#print axioms difference
#print axioms intersection
#print axioms completeIff
#print axioms disjointIff
#print axioms detects
#print axioms withdrawal
#print axioms equalWithdrawal
#print axioms Controls.minimal
#print axioms Controls.two
#print axioms Controls.hidden

end Lion.Scope
