import Std

/- GF.DEMAND. Executable models of unaryGoal, compileImplies and connective
   in packages/core/src/evaluation/special-forms/logic.ts and of one scan.

   Fix the same compiled operands, environment and andThen handler. Asking
   operand i at depth d exposes only its result and the new depth to the
   continuation. A host may suspend, fail, or never resume. Identity tokens A
   stand for the actual symbolic goals and offending values, D for depths.
   We assume the same isGoal classification and constructors on both sides.
   This is a proof about these decision trees, not an analysis of the JS
   stack, allocation, host implementation, or correspondence of source files. -/
namespace Lion.Demand

inductive Op where
  | neg | was | conj | disj | implies
  deriving DecidableEq

inductive Arity : Op → Nat → Prop where
  | neg : Arity .neg 1
  | was : Arity .was 1
  | conj (n) : Arity .conj n
  | disj (n) : Arity .disj n
  | implies : Arity .implies 2

inductive Value (A : Type) where
  | boolean (b : Bool)
  | symbolic (goal : A)
  | invalid (value : A)

inductive Tree (A D : Type) where
  | truth (b : Bool)
  | form (op : Op) (parts : List (Value A))
  | reject (op : Op) (value : A)
  | ask (index : Nat) (depth : D) (resume : Value A → D → Tree A D)

variable {A D : Type}

-- Original rules. The variadic implementation accumulates in forward order.
def unaryGoal (op : Op) (d : D) : Tree A D :=
  .ask 0 d fun v _ =>
    match v with
    | .invalid x => .reject op x
    | .boolean b => .truth (if op = .neg then !b else b)
    | .symbolic _ => .form op [v]

def compileImplies (d : D) : Tree A D :=
  .ask 0 d fun p now =>
    match p with
    | .invalid x => .reject .implies x
    | .boolean false => .truth true
    | _ => .ask 1 now fun q _ =>
      match p, q with
      | _, .invalid x => .reject .implies x
      | .boolean _, .boolean b => .truth b
      | _, _ => .form .implies [p,q]

def connective (op : Op) : Nat → Nat → D → List (Value A) → Tree A D
  | 0, _, _, goals =>
    if goals.isEmpty then .truth (!(decide (op = .disj))) else .form op goals
  | n+1, i, d, goals => .ask i d fun v now =>
    let stop := decide (op = .disj)
    match v with
    | .invalid x => .reject op x
    | .boolean b =>
      if b == stop && goals.isEmpty then .truth stop
      else connective op n (i+1) now (if b == !stop then goals else goals ++ [v])
    | .symbolic _ => connective op n (i+1) now (goals ++ [v])

def legacy (op : Op) (n : Nat) (d : D) : Tree A D :=
  match op with
  | .neg | .was => unaryGoal op d
  | .implies => compileImplies d
  | .conj | .disj => connective op n 0 d []

-- New rule. Negation and the antecedent affect the stopping test only.
-- A structured form stores the original operands, in their original order.
def decisive (op : Op) := decide (op ≠ .conj)
def variadic (op : Op) := decide (op = .conj ∨ op = .disj)
def contribution (op : Op) (i : Nat) (b : Bool) :=
  if op = .neg ∨ (op = .implies ∧ i = 0) then !b else b

def scan (op : Op) : Nat → Nat → D → List (Value A) → Bool → Tree A D
  | 0, _, _, kept, pending =>
    if pending then .form op kept.reverse else .truth (!(decisive op))
  | n+1, i, d, kept, pending => .ask i d fun v now =>
    match v with
    | .invalid x => .reject op x
    | .symbolic _ => scan op n (i+1) now (v :: kept) true
    | .boolean b =>
      if !pending && contribution op i b == decisive op then .truth (decisive op)
      else
        let rest := if variadic op && b != decisive op then kept else v :: kept
        scan op n (i+1) now rest pending

theorem unary (op : Op) (h : op = .neg ∨ op = .was) (d : D) :
    unaryGoal (A:=A) op d = scan op 1 0 d [] false := by
  apply congrArg (Tree.ask 0 d)
  funext v now
  rcases h with rfl | rfl <;> rcases v with ((_ | _) | _ | _) <;> rfl

theorem implication (d : D) :
    compileImplies (A:=A) d = scan .implies 2 0 d [] false := by
  apply congrArg (Tree.ask 0 d)
  funext p now
  rcases p with ((_ | _) | a | x)
  · rfl
  · apply congrArg (Tree.ask 1 now)
    funext q later
    rcases q with ((_ | _) | b | y) <;> rfl
  · apply congrArg (Tree.ask 1 now)
    funext q later
    rcases q with ((_ | _) | b | y) <;> rfl
  · rfl

-- For and/or a nonempty prefix of retained parts necessarily contains a
-- symbolic goal. A deciding boolean would otherwise have stopped the scan.
theorem many (op : Op) (h : op = .conj ∨ op = .disj)
    (n i : Nat) (d : D) (goals : List (Value A)) :
    connective op n i d goals = scan op n i d goals.reverse (!goals.isEmpty) := by
  induction n generalizing i d goals with
  | zero =>
    rcases h with rfl | rfl <;> cases goals <;> simp [connective,scan,decisive]
  | succ n ih =>
    apply congrArg (Tree.ask i d)
    funext v now
    cases v with
    | invalid => rfl
    | symbolic x =>
      have keep := ih (i+1) now (goals ++ [.symbolic x])
      cases goals <;> simpa using keep
    | boolean b =>
      have drop := ih (i+1) now goals
      have keep := ih (i+1) now (goals ++ [.boolean b])
      rcases h with rfl | rfl <;> cases b <;> cases goals <;>
        simp [decisive,contribution,variadic] at drop keep ⊢ <;>
        first | exact drop | exact keep

theorem trace (op : Op) (n : Nat) (arity : Arity op n) (d : D) :
    legacy (A:=A) op n d = scan op n 0 d [] false := by
  cases arity with
  | neg => exact unary .neg (.inl rfl) d
  | was => exact unary .was (.inr rfl) d
  | implies => exact implication d
  | conj n => exact many .conj (.inl rfl) n 0 d []
  | disj n => exact many .disj (.inr rfl) n 0 d []

theorem interpreted {Observation : Type} (observe : Tree A D → Observation)
    (op : Op) (n : Nat) (arity : Arity op n) (d : D) :
    observe (legacy op n d) = observe (scan op n 0 d [] false) :=
  congrArg observe (trace op n arity d)

namespace Controls

-- Supply one reply. Leaves ignore surplus replies, so these examples
-- also detect asking one operand too many or one too few.
def feed (t : Tree A D) (v : Value A) (now : D) : Tree A D :=
  match t with
  | .ask _ _ k => k v now
  | _ => t

theorem closedSkipsTail (d now : D) :
    feed (scan (A:=A) .conj 3 0 d [] false) (.boolean false) now = .truth false :=
  rfl

-- A later false after a symbolic goal must leave the third request
-- pending at its NEW depth. Its invalid reply is still observable.
theorem openRequiresTail (d d₁ d₂ d₃ : D) (g bad : A) :
    let t := feed (feed (scan .conj 3 0 d [] false) (.symbolic g) d₁) (.boolean false) d₂
    (∃ k, t = .ask 2 d₂ k) ∧ t ≠ .truth false ∧ feed t (.invalid bad) d₃ = .reject .conj bad := by
  refine ⟨⟨_,rfl⟩,⟨?_,rfl⟩⟩
  intro eq
  cases eq

theorem reversedDetected (d d₁ d₂ : D) (g : A) :
    let t := feed (feed (scan .disj 2 0 d [] false) (.symbolic g) d₁) (.boolean true) d₂
    t = .form .disj [.symbolic g,.boolean true] ∧
      t ≠ .form .disj [.boolean true,.symbolic g] :=
  ⟨rfl,by intro eq; cases eq⟩

theorem originalPremise (d d₁ d₂ : D) (g : A) :
    feed (feed (scan .implies 2 0 d [] false) (.boolean true) d₁) (.symbolic g) d₂ =
      .form .implies [.boolean true,.symbolic g] := rfl

end Controls

#print axioms unary
#print axioms implication
#print axioms many
#print axioms trace
#print axioms interpreted
#print axioms Controls.closedSkipsTail
#print axioms Controls.openRequiresTail
#print axioms Controls.reversedDetected
#print axioms Controls.originalPremise

end Lion.Demand
