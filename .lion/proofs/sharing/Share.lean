import Std

/- GF.SHARE. A hole denotes a caller-owned computation, including its
   lexical environment. The template introduces no names or binders.
   Repeated holes run again in the current state. State may include an
   ordered request/reply log, allocation supply and all host effects.
   Only testing truth and presence and constructing a Boolean are pure. -/
namespace Lion.Share

variable {I J K R V S E : Type}

inductive Op where
  | andThen | orElse | coalesce

inductive Expr (I R : Type) where
  | hole (name : I)
  | neg (x : Expr I R)
  | test (op : R) (a b : Expr I R)
  | select (op : Op) (a b : Expr I R)
  | branch (guard yes no : Expr I R)

def expand (arg : I → Expr J R) : Expr I R → Expr J R
  | .hole i => arg i
  | .neg x => .neg (expand arg x)
  | .test r a b => .test r (expand arg a) (expand arg b)
  | .select op a b => .select op (expand arg a) (expand arg b)
  | .branch g a b => .branch (expand arg g) (expand arg a) (expand arg b)

theorem nested (body : Expr I R) (arg : I → Expr J R) (outer : J → Expr K R) :
    expand outer (expand arg body) = expand (fun i => expand outer (arg i)) body := by
  induction body with
  | hole => rfl
  | neg _ ih => exact congrArg Expr.neg ih
  | test _ _ _ left right | select _ _ _ left right =>
    rw [expand, expand, expand, left, right]
  | branch _ _ _ guard left right =>
    rw [expand, expand, expand, guard, left, right]

-- Syntactic occurrences, including both branches. With cons as the
-- visitor this records ordered names and multiplicity before execution.
def visit {A : Type} (f : I → A → A) : Expr I R → A → A
  | .hole i, z => f i z
  | .neg x, z => visit f x z
  | .test _ a b, z | .select _ a b, z => visit f a (visit f b z)
  | .branch g a b, z => visit f g (visit f a (visit f b z))

theorem occurrences {A : Type} (body : Expr I R) (arg : I → Expr J R)
    (f : J → A → A) (z : A) :
    visit f (expand arg body) z = visit (fun i => visit f (arg i)) body z := by
  induction body generalizing z with
  | hole => rfl
  | neg _ ih => exact ih z
  | test _ _ _ left right | select _ _ _ left right =>
    rw [expand, visit, visit, right, left]
  | branch _ _ _ guard left right =>
    rw [expand, visit, visit, right, left, guard]

inductive Reply (V E : Type) where
  | value (v : V)
  | raised (error : E)
  | pending

abbrev Result (S V E : Type) := S × Reply V E
abbrev Thunk (S V E : Type) := S → Result S V E

structure Machine (R S V E : Type) where
  truth : V → Bool
  present : V → Bool
  bit : Bool → V
  compare : R → V → V → Thunk S V E

def bind : Result S V E → (V → Thunk S V E) → Result S V E
  | (s,.value v), k => k v s
  | (s,.raised e), _ => (s,.raised e)
  | (s,.pending), _ => (s,.pending)

theorem sequence {a b : Result S V E} {k h : V → Thunk S V E}
    (same : a = b) (next : ∀ v s, k v s = h v s) : bind a k = bind b h := by
  cases same
  obtain ⟨s,reply⟩ := a
  cases reply with
  | value v => exact next v s
  | raised | pending => rfl

variable (m : Machine R S V E)

def useRight : Op → V → Bool
  | .andThen => m.truth
  | .orElse => fun v => !(m.truth v)
  | .coalesce => fun v => !(m.present v)

def eval (read : I → Thunk S V E) : Expr I R → Thunk S V E
  | .hole i, s => read i s
  | .neg x, s => bind (eval read x s) fun v t => (t,.value (m.bit (!(m.truth v))))
  | .test r a b, s =>
    bind (eval read a s) fun x t => bind (eval read b t) (m.compare r x)
  | .select p a b, s =>
    bind (eval read a s) fun v t => if useRight m p v then eval read b t else (t,.value v)
  | .branch g a b, s =>
    bind (eval read g s) fun v t => if m.truth v then eval read a t else eval read b t

-- General substitution rule. Each argument need only simulate the thunk
-- at all possible entry states. There is no premise about purity, linear
-- use, totality of a comparison, or equality of different invocations.
theorem substitute (body : Expr I R) (arg : I → Expr J R)
    (read : J → Thunk S V E) (parameter : I → Thunk S V E)
    (agrees : ∀ i s, eval m read (arg i) s = parameter i s) (s : S) :
    eval m read (expand arg body) s = eval m parameter body s := by
  induction body generalizing s with
  | hole i => exact agrees i s
  | neg _ ih =>
    rw [expand, eval, eval, ih]
  | test _ _ _ left right =>
    rw [expand, eval, eval]
    exact sequence (left s) (fun _ t => sequence (right t) (fun _ _ => rfl))
  | select p _ _ left right =>
    rw [expand, eval, eval]
    apply sequence (left s)
    intro v t
    cases useRight m p v
    · rfl
    · exact right t
  | branch _ _ _ guard yes no =>
    rw [expand, eval, eval]
    apply sequence (guard s)
    intro v t
    cases m.truth v
    · exact no t
    · exact yes t

theorem application (body : Expr I R) (arg : I → Expr J R)
    (read : J → Thunk S V E) (s : S) :
    eval m read (expand arg body) s =
    eval m (fun i => eval m read (arg i)) body s :=
  substitute m body arg read _ (fun _ _ => rfl) s

theorem contextual (context : Expr I R) (a b : I → Expr J R)
    (read : J → Thunk S V E) (equiv : ∀ i s, eval m read (a i) s = eval m read (b i) s)
    (s : S) (after : V → Thunk S V E) :
    bind (eval m read (expand a context) s) after =
    bind (eval m read (expand b context) s) after := by
  rw [substitute m context a read (fun i => eval m read (b i)) equiv, application]

-- A primitive is a template with one constructor above its parameters.
-- Larger templates can be shared library entries. The body at a call
-- denotes its resolved definition. Actual arguments can themselves call
-- templates. Arity is checked by construction.
inductive Program (I R : Type) where
  | input (i : I)
  | call (n : Nat) (body : Expr (Fin n) R) (arg : Fin n → Program I R)

def recover : Program I R → Expr I R
  | .input i => .hole i
  | .call _ body arg => expand (fun i => recover (arg i)) body

def run (read : I → Thunk S V E) : Program I R → Thunk S V E
  | .input i => read i
  | .call _ body arg => eval m (fun i => run read (arg i)) body

theorem sharing (program : Program I R) (read : I → Thunk S V E) (s : S) :
    eval m read (recover program) s = run m read program s := by
  induction program generalizing s with
  | input => rfl
  | call n body arg ih =>
    exact substitute m body (fun i => recover (arg i)) read
      (fun i => run m read (arg i)) ih s

-- Static charges: one per primitive or library invocation, plus all
-- argument programs once apiece, irrespective of dynamic evaluations.
def charge : Program I R → Nat
  | .input _ => 0
  | .call n _ arg => ((List.finRange n).map fun i => charge (arg i)).sum + 1

def control : Expr I R → Prop
  | .hole _ => False
  | _ => True

theorem root (p : Program I R) (nonempty : control (recover p)) : 1 ≤ charge p := by
  cases p with
  | input => exact False.elim nonempty
  | call => exact Nat.succ_le_succ (Nat.zero_le _)

def cost : List (Program I R) → Nat
  | [] => 0
  | p :: ps => cost ps + charge p

-- Each source root is recovered by its own residual program. This
-- excludes one call returning several roots at once. Definitions have
-- their own additional nonnegative cost, which may be set to zero.
theorem forest (source : List (Expr I R)) (programs : List (Program I R))
    (exactly : programs.map recover = source) (nonempty : ∀ e ∈ source, control e)
    (definitions : Nat) : source.length + definitions ≤ cost programs + definitions := by
  cases exactly
  apply Nat.add_le_add_right
  induction programs with
  | nil => exact Nat.le_refl _
  | cons p ps ih =>
    have head := root p (nonempty _ (.head _))
    have rest := ih (fun e h => nonempty e (.tail _ h))
    exact Nat.add_le_add rest head

-- A strict gap at the free-library bound excludes a quarter reduction
-- for every candidate within this model and the same fixed charges.
theorem quarter (source : List (Expr I R)) (programs : List (Program I R))
    (exactly : programs.map recover = source) (nonempty : ∀ e ∈ source, control e)
    (before fixed definitions : Nat) (gap : 3 * before < 4 * (fixed + source.length)) :
    3 * before < 4 * (fixed + (cost programs + definitions)) := by
  have bound := Nat.le_trans (Nat.le_add_right _ definitions)
    (forest source programs exactly nonempty definitions)
  exact Nat.lt_of_lt_of_le gap (Nat.mul_le_mul_left _ (Nat.add_le_add_left bound fixed))

namespace Controls

inductive Value where
  | bit (b : Bool)
  | object (id : Nat)
  | missing

inductive Name where
  | fresh | raises | waits | outer | inner | empty

inductive Relation where
  | strict | trap

inductive Error where
  | read | compare

-- State counts requests. Each allocation gets the previous counter as
-- its identity. The same spelling can denote an outer or inner binding.
def read : Name → Thunk Nat Value Error
  | .fresh, s => (s+1,.value (.object s))
  | .raises, s => (s+1,.raised .read)
  | .waits, s => (s+1,.pending)
  | .outer, s => (s+1,.value (.bit false))
  | .inner, s => (s+1,.value (.bit true))
  | .empty, s => (s+1,.value .missing)

def machine : Machine Relation Nat Value Error where
  truth
    | .bit b => b
    | .object _ => true
    | .missing => false
  present
    | .missing => false
    | _ => true
  bit := .bit
  compare
    | .strict, .object i, .object j, s => (s+1,.value (.bit (i == j)))
    | .trap, _, _, s => (s+1,.raised .compare)
    | _, _, _, s => (s+1,.pending)

abbrev Term := Expr Name Relation
def observe (e : Term) := eval machine read e 0

-- Eager arguments can throw on a path that makes no second request.
def fallback : Term := .select .orElse (.hole .fresh) (.hole .raises)
def eager := bind (read .fresh 0) fun v t =>
  bind (read .raises t) fun _ u => (u,.value v)

theorem skipped :
    observe fallback = (1,.value (.object 0)) ∧ eager = (2,.raised .read) ∧
    observe fallback ≠ eager :=
  ⟨rfl,rfl,fun h => by cases congrArg Prod.snd h⟩

theorem native :
    observe (.select .andThen (.hole .outer) (.hole .raises)) = (1,.value (.bit false)) ∧
    observe (.select .andThen (.hole .inner) (.hole .raises)) = (2,.raised .read) ∧
    observe (.select .coalesce (.hole .outer) (.hole .raises)) = (1,.value (.bit false)) ∧
    observe (.select .coalesce (.hole .empty) (.hole .raises)) = (2,.raised .read) :=
  ⟨rfl,rfl,rfl,rfl⟩

-- One formal parameter used twice. Caching it merges distinct objects.
def twice : Expr Unit Relation := .test .strict (.hole ()) (.hole ())
def cached := bind (read .fresh 0) fun v => machine.compare .strict v v

theorem memo :
    let applied := eval machine (fun _ => read .fresh) twice 0
    applied = (3,.value (.bit false)) ∧ cached = (2,.value (.bit true)) ∧
    applied.2 ≠ cached.2 :=
  ⟨rfl,rfl,fun h => by cases h⟩

-- Replacing the selected value by another read changes its identity.
def rerun := bind (read .fresh 0) fun v =>
  if machine.truth v then read .fresh else read .raises

theorem duplicate :
    rerun = (2,.value (.object 1)) ∧ (observe fallback).2 ≠ rerun.2 :=
  ⟨rfl,fun h => by cases h⟩

-- Correct caller binding versus a newly captured identically named
-- variable. False is present, so the fallback must not run.
def choose : Expr Bool Relation :=
  .branch (.neg (.hole true)) (.hole true) (.hole false)

def supplied (name : Name) : Bool → Term
  | true => .select .coalesce (.hole name) (.hole .raises)
  | false => .hole .raises

theorem capture :
    observe (expand (supplied .outer) choose) = (2,.value (.bit false)) ∧
    observe (expand (supplied .inner) choose) = (2,.raised .read) ∧
    observe (expand (supplied .outer) choose) ≠
      observe (expand (supplied .inner) choose) :=
  ⟨rfl,rfl,fun h => by cases h⟩

-- Relations run only after both replies and can prevent either branch.
def guarded (second : Name) : Term :=
  .branch (.test .trap (.hole .outer) (.hole second)) (.hole .inner) (.hole .empty)

theorem interruption :
    observe (guarded .inner) = (3,.raised .compare) ∧
    observe (guarded .raises) = (2,.raised .read) ∧
    observe (guarded .waits) = (2,.pending) :=
  ⟨rfl,rfl,rfl⟩

-- An unused operand can still impose a static charge. The outer call
-- returns immediately, so the inner negation is never executed.
def demo : Program Name Relation :=
  .call 2 (.select .orElse (.hole ⟨0,Nat.zero_lt_succ _⟩) (.hole ⟨1,Nat.lt_succ_self _⟩))
    (fun i => if i.val = 0 then .input .fresh
      else .call 1 (.neg (.hole ⟨0,Nat.zero_lt_succ _⟩)) (fun _ => .input .raises))

theorem prices :
    run machine read demo 0 = (1,.value (.object 0)) ∧
    charge demo = 2 ∧ cost [demo,demo] = 4 :=
  ⟨rfl,rfl,rfl⟩

end Controls

#print axioms nested
#print axioms occurrences
#print axioms sequence
#print axioms substitute
#print axioms application
#print axioms contextual
#print axioms sharing
#print axioms root
#print axioms forest
#print axioms quarter
#print axioms Controls.skipped
#print axioms Controls.native
#print axioms Controls.memo
#print axioms Controls.duplicate
#print axioms Controls.capture
#print axioms Controls.interruption
#print axioms Controls.prices

end Lion.Share
