import Std

/- GF.JUDGMENT. A handler may depend on every input and incoming state.
   It reports effects even on a failed or unanswered request. Blocked
   denotes a finite observed prefix with no reply, never a rejection.
   Domains here are finite supplied lists, with repetitions and order. -/
namespace Lion.Judgment

inductive Kind (E : Type) where
  | accept
  | reject
  | error (e : E)
  | blocked

structure Reply (S T E : Type) where
  kind : Kind E
  state : S
  cost : Nat
  trace : List T

structure Run (W S T E : Type) extends Reply S T E where
  events : List (W × Reply S T E)

inductive Mode where
  | first
  | every

variable {W S T E C : Type}

def proceed (m : Mode) (k : Kind E) : Bool :=
  match m, k with
  | .first, .reject => true
  | .every, .accept => true
  | _, _ => false

def emptyKind (m : Mode) : Kind E :=
  match m with
  | .first => .reject
  | .every => .accept

def empty (m : Mode) (s : S) : Run W S T E := ⟨⟨emptyKind m,s,0,[]⟩,[]⟩

def record (x : W) (r : Reply S T E) : Run W S T E := ⟨r,[(x,r)]⟩

def append (a b : Run W S T E) : Run W S T E :=
  ⟨⟨b.kind,b.state,a.cost + b.cost,a.trace ++ b.trace⟩,a.events ++ b.events⟩

def resume (m : Mode) (a : Run W S T E) (next : S → Run W S T E) : Run W S T E :=
  match proceed m a.kind with
  | true => append a (next a.state)
  | false => a

variable (m : Mode) (check : W → S → Reply S T E)

def run : List W → S → Run W S T E
  | [], s => empty m s
  | x :: xs, s => resume m (record x (check x s)) (run xs)

-- Direct list induction keeps these laws independent of propext.
private theorem reassociate (xs ys zs : List T) : (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

private theorem noSuffix (xs : List T) : xs ++ [] = xs := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

theorem assoc (a b c : Run W S T E) : append (append a b) c = append a (append b c) := by
  unfold append
  dsimp
  rw [Nat.add_assoc,reassociate,reassociate]

theorem compose (a : Run W S T E) (f g : S → Run W S T E) :
    resume m (resume m a f) g = resume m a (fun s => resume m (f s) g) := by
  unfold resume
  cases h : proceed m a.kind with
  | false => rw [h]
  | true =>
    change (match proceed m (f a.state).kind with
      | true => append (append a (f a.state)) (g (f a.state).state)
      | false => append a (f a.state)) = _
    dsimp
    cases proceed m (f a.state).kind
    · rfl
    · exact assoc _ _ _

theorem start (s : S) (f : S → Run W S T E) : resume m (empty m s) f = f s := by
  have yes : proceed m (emptyKind (E := E) m) = true := by cases m <;> rfl
  unfold resume empty
  dsimp
  rw [yes]
  change append (empty m s) (f s) = f s
  unfold append empty
  dsimp
  rw [Nat.zero_add]

theorem finish (a : Run W S T E) : resume m a (empty m) = a := by
  unfold resume
  cases h : proceed m a.kind with
  | false => rfl
  | true =>
    have same : emptyKind m = a.kind := by
      cases m <;> cases e : a.kind <;> rw [e] at h <;> first | rfl | cases h
    change append a (empty m a.state) = a
    unfold append empty
    dsimp
    rw [same,noSuffix,noSuffix]

-- Equality includes state, cost, trace and the complete raw event history.
theorem singleton (x : W) (s : S) :
    run m check [x] s = record x (check x s) :=
  finish m _

theorem split (xs ys : List W) (s : S) :
    run m check (xs ++ ys) s = resume m (run m check xs s) (run m check ys) := by
  induction xs generalizing s with
  | nil => exact (start m s _).symm
  | cons x xs ih =>
    rw [List.cons_append,run,run,compose]
    unfold resume
    cases proceed m (record x (check x s)).kind
    · rfl
    · exact congrArg (append _) (ih _)

theorem stop (xs ys : List W) (s : S) (done : proceed m (run m check xs s).kind = false) :
    run m check (xs ++ ys) s = run m check xs s := by
  rw [split,resume,done]

theorem blocked (xs ys : List W) (s : S) (h : (run m check xs s).kind = .blocked) :
    run m check (xs ++ ys) s = run m check xs s := by
  apply stop
  rw [h]
  cases m <;> rfl

theorem failure (xs ys : List W) (s : S) (e : E) (h : (run m check xs s).kind = .error e) :
    run m check (xs ++ ys) s = run m check xs s := by
  apply stop
  rw [h]
  cases m <;> rfl

theorem head (x : W) (xs : List W) (s : S) :
    run m check (x :: xs) s =
      match proceed m (check x s).kind with
      | true => append (record x (check x s)) (run m check xs (check x s).state)
      | false => record x (check x s) := rfl

-- The last event identifies the winner. Its zero-based index is the
-- length of previous, even in the presence of repeated candidates.
theorem winner (xs : List W) (s : S) (ok : (run .first check xs s).kind = .accept) :
    ∃ (previous : List (W × Reply S T E)) (x : W) (answer : Reply S T E) (tail : List W),
      xs = previous.map Prod.fst ++ x :: tail ∧
      (run .first check xs s).events = previous ++ [(x,answer)] ∧
      answer.kind = .accept ∧ ∀ event ∈ previous, event.2.kind = .reject := by
  induction xs generalizing s with
  | nil => cases ok
  | cons x xs ih =>
    rw [head] at ok ⊢
    cases h : (check x s).kind <;> rw [h] at ok
    case accept => exact ⟨[],x,check x s,xs,rfl,rfl,h,by intro _ a; cases a⟩
    case reject =>
      obtain ⟨pre,y,r,ys,eq,events,kind,failed⟩ := ih (check x s).state ok
      refine ⟨(x, check x s) :: pre,y,r,ys,congrArg (List.cons x) eq,?_,kind,?_⟩
      · exact congrArg (List.cons (x,check x s)) events
      · intro e mem
        cases mem with
        | head => exact h
        | tail _ hit => exact failed _ hit
    case error => exact False.elim (by have impossible := h.symm.trans ok; cases impossible)
    case blocked => exact False.elim (by have impossible := h.symm.trans ok; cases impossible)

-- Equality for one interpretation only requires matching observed replies.
-- This quantifies over all starting states, including those reached after
-- effectful siblings. Singleton lists supply the converse implication.
theorem congruence (other : W → S → Reply S T E) :
    (∀ xs s, run m check xs s = run m other xs s) ↔
    ∀ x s, check x s = other x s := by
  constructor
  · intro eq x s
    have h := eq [x] s
    rw [singleton,singleton] at h
    exact congrArg Run.toReply h
  · intro each xs s
    induction xs generalizing s with
    | nil => rfl
    | cons x xs ih =>
      rw [head,head,each x s,ih]

-- Acceptance of a group must discharge every child's obligation. Safety
-- permits false negatives. The equivalence below does not require the
-- obligations themselves to be decidable.
def Covers (check : W → S → Reply S T E) (need : W → Prop) :=
  ∀ xs s, (run .every check xs s).kind = .accept → ∀ x ∈ xs, need x

theorem obligations (need : W → Prop) :
    Covers check need ↔ ∀ x s, (check x s).kind = .accept → need x := by
  constructor
  · intro safe x s ok
    apply safe [x] s _ x (.head _)
    rw [singleton]
    exact ok
  · intro each xs s
    induction xs generalizing s with
    | nil => intro _ x h; cases h
    | cons x xs ih =>
      intro ok y hit
      rw [head] at ok
      cases h : (check x s).kind <;> rw [h] at ok
      case accept =>
        cases hit with
        | head => exact each x s h
        | tail _ mem => exact ih (check x s).state ok _ mem
      all_goals have impossible := h.symm.trans ok; cases impossible

-- A child context can carry its own world, claim or mode. Equality of
-- routing is necessary when every child handler is allowed to observe
-- that context. For a fixed handler, congruence is the sharper criterion.
def children (route : C → W → C) (read : C → W → S → Reply S T E) (c : C) :=
  run .every (fun x => read (route c x) x)

theorem routing (left right : C → W → C) :
    (∀ (S T E : Type) (read : C → W → S → Reply S T E) c xs s,
      children left read c xs s = children right read c xs s) ↔
    ∀ c x, left c x = right c x := by
  constructor
  · intro eq c x
    let log : C → W → Unit → Reply Unit C Unit := fun atChild _ s =>
      ⟨.accept,s,0,[atChild]⟩
    have out := (congruence .every (fun y => log (left c y) y)
      (fun y => log (right c y) y)).mp (eq Unit C Unit log c) x ()
    exact (List.cons.inj (congrArg Reply.trace out)).1
  · intro same S T E read c
    apply (congruence .every _ _).mpr
    intro x s
    rw [same c x]

theorem safeRoute (route : C → W → C) (read : C → W → S → Reply S T E)
    (need : C → W → Prop) (c : C) :
    (∀ xs s, (children route read c xs s).kind = .accept → ∀ x ∈ xs, need c x) ↔
    ∀ x s, (read (route c x) x s).kind = .accept → need c x :=
  obligations (fun x => read (route c x) x) (need c)

namespace Controls

-- Each callback spends the next positive amount, records the old state
-- and passes the new one onward, even on error or nonresponse.
def pay (k : Kind Unit) (n : Nat) : Reply Nat Nat Unit :=
  ⟨k,n+1,n+1,[n]⟩

theorem paid :
    let a := run .first pay [.reject,.error (),.accept] 2
    a.kind = .error () ∧ a.state = 4 ∧ a.cost = 7 ∧ a.trace = [2,3] ∧
    a.events = [(.reject,pay .reject 2),(.error (),pay (.error ()) 3)] :=
  ⟨rfl,rfl,rfl,rfl,rfl⟩

theorem unanswered :
    let a := run .first pay [.blocked,.accept] 0
    a.kind = .blocked ∧ a.cost = 1 ∧ a.events = [(.blocked,pay .blocked 0)] :=
  ⟨rfl,rfl,rfl⟩

theorem pastSuccess :
    let a := run .first pay [.accept,.error ()] 0
    let b : Run (Kind Unit) Nat Nat Unit :=
      append (record .accept (pay .accept 0)) (record (.error ()) (pay (.error ()) 1))
    a.kind = .accept ∧ b.kind = .error () ∧ a.cost < b.cost :=
  ⟨rfl,rfl,by decide⟩

theorem swap :
    (run .first pay [.error (),.accept] 0).kind = .error () ∧
    (run .first pay [.accept,.error ()] 0).kind = .accept ∧
    (run .every pay [.error (),.reject] 0).kind = .error () ∧
    (run .every pay [.reject,.error ()] 0).kind = .reject :=
  ⟨rfl,rfl,rfl,rfl⟩

def always (w : Bool) (s : Unit) : Reply Unit Bool Unit := ⟨.accept,s,1,[w]⟩

theorem order :
    (run .first always [false,true] ()).trace = [false] ∧
    (run .first always [true,false] ()).trace = [true] ∧
    (run .every always [false,true] ()).trace = [false,true] ∧
    (run .every always [true,false] ()).trace = [true,false] :=
  ⟨rfl,rfl,rfl,rfl⟩

-- Only locally valid saved leaves are considered in this example.
-- The Boolean on a leaf records whether its premise is still available.
inductive Evidence where
  | leaf (available : Bool)
  | group (members : List Bool)

def inspect (live available : Bool) (s : Unit) : Reply Unit Bool Unit :=
  ⟨if live && !available then .reject else .accept,s,1,[available]⟩

def replay (root below : Bool) : Evidence → Kind Unit
  | .leaf b => (inspect root b ()).kind
  | .group xs => (run .every (inspect below) xs ()).kind

theorem withdrawal :
    let stale := Evidence.leaf false
    let mixed := Evidence.group [true,false]
    replay false false stale = .accept ∧ replay false false mixed = .accept ∧
    replay true false stale = .reject ∧ replay true false mixed = .accept ∧
    replay true true stale = .reject ∧ replay true true mixed = .reject ∧
    replay true true (.group [true,true]) = .accept :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl,rfl⟩
end Controls

#print axioms assoc
#print axioms compose
#print axioms start
#print axioms finish
#print axioms singleton
#print axioms split
#print axioms stop
#print axioms blocked
#print axioms failure
#print axioms head
#print axioms winner
#print axioms congruence
#print axioms obligations
#print axioms routing
#print axioms safeRoute
#print axioms Controls.paid
#print axioms Controls.unanswered
#print axioms Controls.pastSuccess
#print axioms Controls.swap
#print axioms Controls.order
#print axioms Controls.withdrawal

end Lion.Judgment
