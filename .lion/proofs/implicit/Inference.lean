import Std

/- GF.IMPLICIT. Policy-free syntax retains grouping and operand order.
   Leaves request their value from an arbitrary handler. A continuation
   can record effects and identities. The handler can fail without
   invoking it. Truth and presence are pure tests of an obtained value.
   This models ordered selection, not the parser or JavaScript runtime. -/
namespace Lion.Inference

inductive Policy where
  | truthy | falsy | present
  deriving DecidableEq

-- A group has at least two operands and just one policy.
mutual
inductive Expr (L P : Type) where
  | ask (label : L)
  | group (policy : P) (first : Expr L P) (rest : Tail L P)
inductive Tail (L P : Type) where
  | last (item : Expr L P)
  | more (item : Expr L P) (rest : Tail L P)
end

variable {L V X : Type}

structure Handler (L V X : Type) where
  truth : V → Bool
  present : V → Bool
  request : L → (V → X) → X

def accepts (h : Handler L V X) : Policy → V → Bool
  | .truthy => h.truth
  | .falsy => fun v => !(h.truth v)
  | .present => h.present

mutual
def eval (h : Handler L V X) : Expr L Policy → (V → X) → X
  | .ask l, k => h.request l k
  | .group p first rest, k =>
    eval h first fun v => if accepts h p v then k v else resume h p rest k
def resume (h : Handler L V X) (p : Policy) : Tail L Policy → (V → X) → X
  | .last item, k => eval h item k
  | .more item rest, k =>
    eval h item fun v => if accepts h p v then k v else resume h p rest k
end

-- A position is the reversed path of zero-based operand indices.
abbrev Pos := List Nat
abbrev Raw (L : Type) := Expr L Unit
abbrev Assignment := Pos → Policy
abbrev Overrides := Pos → Option Policy
abbrev Predictor (L : Type) := Raw L → Assignment

mutual
def fill (a : Assignment) (atPath : Pos) : Raw L → Expr L Policy
  | .ask l => .ask l
  | .group _ x xs =>
    .group (a atPath) (fill a (0 :: atPath) x) (fillRest a atPath 1 xs)
def fillRest (a : Assignment) (path : Pos) (n : Nat) : Tail L Unit → Tail L Policy
  | .last x => .last (fill a (n :: path) x)
  | .more x xs => .more (fill a (n :: path) x) (fillRest a path (n+1) xs)
end

mutual
def occurs (i path : Pos) : Raw L → Prop
  | .ask _ => False
  | .group _ x xs =>
    i = path ∨ occurs i (0 :: path) x ∨ inRest i path 1 xs
def inRest (i path : Pos) (n : Nat) : Tail L Unit → Prop
  | .last x => occurs i (n :: path) x
  | .more x xs => occurs i (n :: path) x ∨ inRest i path (n+1) xs
end

-- Exact reconstruction is precisely agreement at all actual group sites.
-- The assignment's value at a leaf or nonexistent position is irrelevant.
mutual
theorem exactAt (a b : Assignment) (path : Pos) (e : Raw L) :
    fill a path e = fill b path e ↔ ∀ i, occurs i path e → a i = b i := by
  cases e with
  | ask => exact ⟨fun _ _ h => h.elim, fun _ => rfl⟩
  | group _ x xs =>
    constructor
    · intro eq i site
      obtain ⟨root, head, rest⟩ := Expr.group.inj eq
      rcases site with rfl | left | right
      · exact root
      · exact (exactAt _ _ _ x).mp head i left
      · exact (exactRest _ _ _ _ xs).mp rest i right
    · intro eq
      have head := (exactAt a b (0 :: path) x).mpr (fun i h => eq i (.inr (.inl h)))
      have rest := (exactRest a b path 1 xs).mpr (fun i h => eq i (.inr (.inr h)))
      rw [fill, fill.eq_2 b, eq path (.inl rfl), head, rest]

theorem exactRest (a b : Assignment) (path : Pos) (n : Nat) (xs : Tail L Unit) :
    fillRest a path n xs = fillRest b path n xs ↔ ∀ i, inRest i path n xs → a i = b i := by
  cases xs with
  | last x =>
    have sub := exactAt a b (n :: path) x
    exact ⟨fun h => sub.mp (Tail.last.inj h), fun h => congrArg Tail.last (sub.mpr h)⟩
  | more x xs =>
    have head := exactAt a b (n :: path) x
    have tail := exactRest a b path (n+1) xs
    constructor
    · intro eq i site
      obtain ⟨l, r⟩ := Tail.more.inj eq
      rcases site with left | right
      · exact head.mp l i left
      · exact tail.mp r i right
    · intro eq
      rw [fillRest, fillRest.eq_2 b, head.mpr (fun i h => eq i (.inl h)),
        tail.mpr (fun i h => eq i (.inr h))]
end

-- An explicit program consists of the erased shape and the policies on
-- its sites. Shared client context may be a fixed parameter of predict.
-- Predictions have no access to any overrides, even at ancestors.
variable (predict : Predictor L) (raw : Raw L) (actual : Assignment)

def resolve (over : Overrides) : Assignment :=
  fun i => (over i).getD (predict raw i)

def restore (over : Overrides) := fill (resolve predict raw over) [] raw

def corrections : Overrides :=
  fun i => if predict raw i = actual i then none else some (actual i)

theorem recovered (i : Pos) :
    resolve predict raw (corrections predict raw actual) i = actual i := by
  unfold resolve corrections
  split
  · assumption
  · rfl

theorem exactTree :
    restore predict raw (corrections predict raw actual) = fill actual [] raw :=
  (exactAt _ _ _ raw).mpr (fun i _ => recovered predict raw actual i)

theorem contextual (h : Handler L V X) (k : V → X) :
    eval h (restore predict raw (corrections predict raw actual)) k =
      eval h (fill actual [] raw) k := by
  rw [exactTree]

-- Least support under inclusion, counting only actual sites. Redundant
-- overrides can cost more. A different predictor or shared correction
-- language may cost less.
theorem least (over : Overrides) (ok : restore predict raw over = fill actual [] raw)
    (i : Pos) (site : occurs i [] raw) (p : Policy)
    (needed : corrections predict raw actual i = some p) : over i = some p := by
  have eq := (exactAt (resolve predict raw over) actual [] raw).mp ok i site
  unfold corrections at needed
  split at needed
  · cases needed
  · rename_i wrong
    cases needed
    unfold resolve at eq
    cases bit : over i with
    | none => rw [bit] at eq; exact (wrong eq).elim
    | some _ => rw [bit] at eq; exact congrArg some eq

def omitAt (over : Overrides) (i : Pos) : Overrides :=
  fun j => if j = i then none else over j

def replaceAt (i : Pos) (p : Policy) : Assignment :=
  fun j => if j = i then p else actual j

-- For a single omission the exact test is a change to the one policy.
-- Observe can run the expression with any chosen handler and continuation.
theorem omission (i : Pos) (observe : Expr L Policy → X) :
    observe (restore predict raw (omitAt (corrections predict raw actual) i)) =
      observe (fill (replaceAt actual i (predict raw i)) [] raw) := by
  apply congrArg observe
  apply (exactAt _ _ _ raw).mpr
  intro j _
  by_cases same : j = i
  · subst j
    unfold resolve omitAt replaceAt
    rw [if_pos rfl, if_pos rfl]
    rfl
  · unfold resolve omitAt replaceAt
    rw [if_neg same, if_neg same]
    exact recovered predict raw actual j

-- With other sites free to change, a semantic obligation forces a local
-- override iff *every* completion using the default violates it. The
-- obligation can require equality under any family of observations.
theorem forced (i : Pos) (wanted : Expr L Policy → Prop) :
    (∀ over, wanted (restore predict raw over) → over i ≠ none) ↔
    ∀ b : Assignment, b i = predict raw i → ¬wanted (fill b [] raw) := by
  constructor
  · intro required b agrees success
    let over := omitAt (fun j => some (b j)) i
    have same : restore predict raw over = fill b [] raw := by
      apply (exactAt _ _ _ raw).mpr
      intro j _
      unfold resolve over omitAt
      split
      · rename_i eq; subst j; exact agrees.symm
      · rfl
    apply required over (same.symm ▸ success)
    unfold over omitAt
    rw [if_pos rfl]
  · intro rulesOut over success omitted
    apply rulesOut (resolve predict raw over) _ success
    unfold resolve
    rw [omitted]
    rfl

-- A separating observation at one site rules out omission when every
-- other site is correct. This weaker premise cannot justify forced above.
theorem visible (i : Pos) (observe : Expr L Policy → X)
    (witness : observe (fill (replaceAt actual i (predict raw i)) [] raw) ≠
      observe (fill actual [] raw))
    (over : Overrides)
    (others : ∀ j, occurs j [] raw → j ≠ i → resolve predict raw over j = actual j)
    (ok : observe (restore predict raw over) = observe (fill actual [] raw)) :
    over i ≠ none := by
  intro missing
  have same : restore predict raw over = fill (replaceAt actual i (predict raw i)) [] raw := by
    apply (exactAt _ _ _ raw).mpr
    intro j site
    unfold replaceAt
    split
    · rename_i eq; subst j; unfold resolve; rw [missing]; rfl
    · rename_i ne; exact others j site ne
  rw [same] at ok
  exact witness ok

namespace Controls

inductive Value where
  | absent | zero | token (identity : Nat)

abbrev Label := Option Value
abbrev Log := List Label × Option Value

def host : Handler Label Value Log where
  truth v := match v with | .token _ => true | _ => false
  present v := match v with | .absent => false | _ => true
  request
    | none, _ => ([none], none)
    | some v, k => let out := k v; (some v :: out.1, out.2)

def record (e : Expr Label Policy) := eval host e (fun v => ([], some v))
def leaf (v : Value) : Raw Label := .ask (some v)
def pair (a b : Raw Label) : Raw Label := .group () a (.last b)
def sample := Expr.group () (leaf .absent) (.more (leaf .zero) (.last (leaf (.token 7))))
def result (p : Policy) := record (fill (fun _ => p) [] sample)

-- One erased tree in one context admits three observable intentions.
theorem ambiguous :
    result .falsy = ([some .absent], some .absent) ∧
    result .present = ([some .absent, some .zero], some .zero) ∧
    result .truthy = ([some .absent, some .zero, some (.token 7)], some (.token 7)) ∧
    ¬∃ guess : Predictor Label, ∀ p, record (fill (guess sample) [] sample) = result p := by
  refine ⟨rfl, rfl, rfl, ?_⟩
  rintro ⟨_, all⟩
  cases (all .present).symm.trans (all .truthy)

theorem failure :
    let e := pair (leaf .zero) (.ask none)
    record (fill (fun _ => .present) [] e) = ([some .zero], some .zero) ∧
    record (fill (fun _ => .truthy) [] e) = ([some .zero, none], none) :=
  ⟨rfl, rfl⟩

-- The observer keeps only the final presence bit. Either single omission
-- loses presence. Both together return a token instead of zero, agreeing
-- on presence while still disagreeing on the ordered log and the reply.
def nested := pair (pair (leaf .zero) (leaf (.token 4))) (leaf .absent)
def intended : Assignment
  | [] => .falsy
  | _ => .present
def expectTruthy : Predictor Label := fun _ _ => .truthy
def patch := corrections expectTruthy nested intended
def read (over : Overrides) := record (restore expectTruthy nested over)
def present (over : Overrides) := match (read over).2 with
  | none => false
  | some v => host.present v

theorem masked :
    present patch = true ∧ present (omitAt patch []) = false ∧
    present (omitAt patch [0]) = false ∧ present (fun _ => none) = true ∧
    (read patch).2 = some .zero ∧ (read (fun _ => none)).2 = some (.token 4) ∧
    (read patch).1 ≠ (read (fun _ => none)).1 :=
  ⟨rfl, rfl, rfl, rfl, rfl, rfl, fun h => by cases h⟩

end Controls

#print axioms exactAt
#print axioms exactRest
#print axioms recovered
#print axioms exactTree
#print axioms contextual
#print axioms least
#print axioms omission
#print axioms forced
#print axioms visible
#print axioms Controls.ambiguous
#print axioms Controls.failure
#print axioms Controls.masked

end Lion.Inference
