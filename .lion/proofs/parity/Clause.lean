import Std

/- GF.CLAUSE. Each label requests evaluation of one operand. A reply can
   carry an identity token, not merely a truth value. A host can also stop
   without replying. Classification of a given value is pure and stable.
   This models the selection rule only. Parsing, source generation, the JS
   stack and the implementation of the host are outside this statement. -/
namespace Lion.Clause

inductive Tree (Label Value : Type) where
  | done (value : Value)
  | ask (label : Label) (resume : Value → Tree Label Value)

variable {L V : Type}

inductive Policy where
  | falsy | truthy | present

def wins (truth present : V → Bool) : Policy → V → Bool
  | .falsy => fun v => !(truth v)
  | .truthy => truth
  | .present => present

def operand (label : L) : Tree L V := .ask label .done

-- A binary operator first evaluates its entire left expression. The outer
-- operator can retest a returned value, but cannot rerun the left operand.
def binary (stop : V → Bool) : Tree L V → Tree L V → Tree L V
  | .done v, right => if stop v then .done v else right
  | .ask q k, right => .ask q fun v => binary stop (k v) right

def chain (stop : V → Bool) (first : L) (rest : List L) : Tree L V :=
  rest.foldl (fun left q => binary stop left (operand q)) (operand first)

-- One n-ary question. The last operand supplies its actual reply even if
-- no reply satisfies the stopping predicate.
def ordered (stop : V → Bool) : L → List L → Tree L V
  | q, [] => operand q
  | q, r :: rest => .ask q fun v => if stop v then .done v else ordered stop r rest

theorem snoc (stop : V → Bool) (first : L) (rest : List L) (last : L) :
    binary stop (ordered stop first rest) (operand last) =
      ordered stop first (rest ++ [last]) := by
  induction rest generalizing first with
  | nil => rfl
  | cons q qs ih =>
    apply congrArg (Tree.ask first)
    funext v
    cases h : stop v
    · simpa only [h, Bool.false_eq_true, ↓reduceIte] using ih q
    · simp only [h, ↓reduceIte, binary]

theorem extend (stop : V → Bool) (first : L) (seen more : List L) :
    more.foldl (fun left q => binary stop left (operand q)) (ordered stop first seen) =
      ordered stop first (seen ++ more) := by
  induction more generalizing seen with
  | nil => rw [List.append_nil]; rfl
  | cons q qs ih =>
    rw [List.foldl_cons, snoc, ih, List.append_assoc]
    rfl

theorem orderedChain (stop : V → Bool) (first : L) (rest : List L) :
    chain stop first rest = ordered stop first rest :=
  extend stop first [] rest

theorem specialize (truth present : V → Bool) (p : Policy) (first : L) (rest : List L) :
    chain (wins truth present p) first rest =
      ordered (wins truth present p) first rest :=
  orderedChain _ first rest

def answer (v : V) : Tree L V → Tree L V
  | .ask _ k => k v
  | .done x => .done x

theorem stopHere (stop : V → Bool) (q : L) (rest : List L) (v : V)
    (h : stop v = true) : answer v (ordered stop q rest) = .done v := by
  cases rest <;> simp [answer, ordered, operand, h]

theorem askNext (stop : V → Bool) (q r : L) (rest : List L) (v : V)
    (h : stop v = false) : answer v (ordered stop q (r :: rest)) = ordered stop r rest := by
  simp [answer, ordered, h]

theorem keepLast (stop : V → Bool) (q : L) (v : V) :
    answer v (ordered stop q []) = .done v := rfl

-- Each pair records a nondecisive reply and the next requested label.
-- After any such prefix, a decisive reply or a final reply ends the tree.
theorem firstOrLast (stop : V → Bool) (q : L) (prior : List (V × L))
    (rest : List L) (v : V) (passed : ∀ p ∈ prior, stop p.1 = false)
    (finish : stop v = true ∨ rest = []) :
    let start := ordered stop q (prior.map Prod.snd ++ rest)
    answer v (prior.foldl (fun t p => answer p.1 t) start) = .done v := by
  induction prior generalizing q with
  | nil =>
    rcases finish with h | rfl
    · exact stopHere stop q rest v h
    · rfl
  | cons p ps ih =>
    have miss := passed p (.head _)
    have more : ∀ a ∈ ps, stop a.1 = false := fun a h => passed a (.tail _ h)
    change answer v (ps.foldl _ (answer p.1
      (ordered stop q (p.2 :: (ps.map Prod.snd ++ rest))))) = _
    rw [askNext _ _ _ _ _ miss]
    exact ih p.2 more

namespace Controls

inductive Reply where
  | undef | null | bit (b : Bool) | token (id : Nat)

def truth : Reply → Bool
  | .token _ => true
  | .bit b => b
  | _ => false

def present : Reply → Bool
  | .undef | .null => false
  | _ => true

-- A recording host replies to each request with the label itself.
def run : Tree Reply Reply → List Reply × Reply
  | .done v => ([], v)
  | .ask q k => let (qs, v) := run (k q); (q :: qs, v)

def observe (p : Policy) (q : Reply) (rest : List Reply) :=
  run (ordered (wins truth present p) q rest)

theorem lastMissing :
    (observe .present .null [.undef]).2 = .undef ∧
    (observe .present .undef [.null]).2 = .null ∧
    (observe .present .null [.undef]).2 ≠ (observe .present .undef [.null]).2 :=
  ⟨rfl, rfl, fun h => by cases h⟩

-- Even if it would return the right value, an eager operator exposes
-- another request. The host could fail there or never reply.
def eager (q r : Reply) : Tree Reply Reply :=
  .ask q fun x => .ask r fun y => .done (if truth x then x else y)

theorem extraEffect :
    (observe .truthy (.token 0) [.null]).2 = (run (eager (.token 0) .null)).2 ∧
    (observe .truthy (.token 0) [.null]).1 ≠ (run (eager (.token 0) .null)).1 :=
  ⟨rfl, fun h => by cases h⟩

theorem identityMatters :
    let result := (observe .truthy (.token 0) [.token 1]).2
    result ≠ Reply.bit (truth result) ∧
    result ≠ (observe .truthy (.token 1) [.token 0]).2 :=
  ⟨(fun h => by cases h), (fun h => by cases h)⟩

-- A single input separates all three policies, including false as present.
theorem wrongPolicy :
    let result := fun p => (observe p .undef [.bit false, .token 0]).2
    result .falsy = .undef ∧ result .present = .bit false ∧ result .truthy = .token 0 ∧
    result .falsy ≠ result .present ∧ result .present ≠ result .truthy ∧
    result .truthy ≠ result .falsy :=
  ⟨rfl, rfl, rfl, (fun h => by cases h), (fun h => by cases h), (fun h => by cases h)⟩

end Controls

#print axioms orderedChain
#print axioms specialize
#print axioms stopHere
#print axioms askNext
#print axioms keepLast
#print axioms firstOrLast
#print axioms Controls.lastMissing
#print axioms Controls.extraEffect
#print axioms Controls.identityMatters
#print axioms Controls.wrongPolicy

end Lion.Clause
