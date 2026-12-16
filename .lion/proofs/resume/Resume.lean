import Std

/- GF.RESUME. Continuation passing traversal vs an explicit saved frame.
   A finite script gives any replies so far. An unanswered request is
   visible, and distinct from failure, blockage and normal termination.
   Every recursive host or consumer interaction issues a visible request.
   Frozen values may include identity or world tokens. Their interpretation
   and the implementation of the host are outside this model. -/
namespace Lion.Resume

structure Interface where
  Node : Type
  Acc : Type
  Value : Type
  Extra : Type
  Pending : Type
  Error : Type
  Result : Type

inductive Request (I : Interface)
  | node (i : Nat) (code : I.Node) (depth : Nat)
  | extra (i : Nat) (task : I.Extra) (depth : Nat)
  | force (effect : I.Pending)

inductive Reply (I : Interface)
  | now (v : I.Value)
  | pending (effect : I.Pending)
  | fault (error : I.Error)
  | blocked

inductive Action (I : Interface)
  | more (updated : I.Acc)
  | finish (result : I.Result)
  | request (task : I.Extra) (entry : Nat)
  | fault (error : I.Error)
  | blocked

-- Extra identifies the saved consumer of a further request. It may
-- contain an enclosing expression to reopen or a resumption environment.
structure Rules (I : Interface) where
  use : Nat → I.Acc → Option I.Extra → I.Value → Nat → Action I
  finish : Nat → I.Acc → Nat → I.Result

inductive Event (I : Interface)
  | ask (req : Request I)
  | receive (answer : Reply I)
  | use (i : Nat) (prior : I.Acc) (owner : Option I.Extra) (v : I.Value) (depth : Nat)
  | fault (error : I.Error)
  | blocked
  | returned (result : I.Result) (depth : Nat)

variable {I : Interface}
abbrev Run (I : Interface) := List (Reply I) → List (Event I)
abbrev Caller (I : Interface) := I.Result → Nat → Run I

variable (rules : Rules I) (caller : Caller I)

-- Direct interpretation. A success is the only way into the consumer.
-- The next-position continuation is an arbitrary function, not a task
-- to evaluate before the current request returns.
def deliver (x : I.Result) (depth : Nat) (rs : List (Reply I)) :=
  Event.returned x depth :: caller x depth rs

def ask (next : I.Acc → Nat → Run I) (i : Nat) (prior : I.Acc)
    (owner : Option I.Extra) (q : Request I) (depth : Nat) : Run I
  | [] => [.ask q]
  | r :: rs =>
    .ask q :: .receive r ::
    match r with
    | .fault e => [.fault e]
    | .blocked => [.blocked]
    | .pending effect => ask next i prior owner (.force effect) 0 rs
    | .now v =>
      .use i prior owner v depth ::
      match rules.use i prior owner v depth with
      | .more s => next s depth rs
      | .finish x => deliver caller x depth rs
      | .request task entry => ask next i prior (some task) (.extra i task entry) entry rs
      | .fault e => [.fault e]
      | .blocked => [.blocked]

def direct : List I.Node → Nat → I.Acc → Nat → Run I
  | [], i, s, d => deliver caller (rules.finish i s d) d
  | n :: ns, i, s, d =>
    ask rules caller (direct ns (i+1)) i s none (.node i n d) d

-- Defunctionalization. A frame stores the pending position, the immutable
-- accumulator from before it, and the exact suffix to start on advancement.
structure Frame (I : Interface) where
  atIndex : Nat
  prior : I.Acc
  suffix : List I.Node
  owner : Option I.Extra
  depth : Nat

inductive Code (I : Interface)
  | waiting (q : Request I) (save : Frame I)
  | returned (result : I.Result) (depth : Nat)
  | failed (error : I.Error)
  | blocked

def load (todo : List I.Node) (i : Nat) (s : I.Acc) (d : Nat) : Code I :=
  match todo with
  | [] => .returned (rules.finish i s d) d
  | n :: ns => .waiting (.node i n d) ⟨i,s,ns,none,d⟩

def dispatch (f : Frame I) : Action I → Code I
  | .more s => load rules f.suffix (f.atIndex+1) s f.depth
  | .finish x => .returned x f.depth
  | .request t d => .waiting (.extra f.atIndex t d) {f with owner := some t, depth := d}
  | .fault e => .failed e
  | .blocked => .blocked

def react (f : Frame I) : Reply I → Code I
  | .now v => dispatch rules f (rules.use f.atIndex f.prior f.owner v f.depth)
  | .pending t => .waiting (.force t) {f with depth := 0}
  | .fault e => .failed e
  | .blocked => .blocked

def events (f : Frame I) (r : Reply I) (tail : List (Event I)) :=
  match r with
  | .now v => Event.use f.atIndex f.prior f.owner v f.depth :: tail
  | _ => tail

-- One machine transition per available reply, including nested waits.
def machine (pc : Code I) (input : List (Reply I)) : List (Event I) :=
  match pc with
  | .returned x d => .returned x d :: caller x d input
  | .failed e => [.fault e]
  | .blocked => [.blocked]
  | .waiting q f =>
    match input with
    | [] => [.ask q]
    | r :: rs => .ask q :: .receive r ::
        events f r (machine (react rules f r) rs)
termination_by structural input

-- Replacing a function by a frame is valid uniformly over all future
-- accumulators, depths and replies. In particular there is no bound on
-- the number of requests a consumer or pending task may still make.
theorem frame (next : I.Acc → Nat → Run I) (i : Nat) (s : I.Acc)
    (ns : List I.Node) (owner : Option I.Extra) (q : Request I) (d : Nat)
    (rest : ∀ a depth tape, next a depth tape =
      machine rules caller (load rules ns (i+1) a depth) tape)
    (input : List (Reply I)) :
    ask rules caller next i s owner q d input =
    machine rules caller (.waiting q ⟨i,s,ns,owner,d⟩) input := by
  induction input generalizing owner q d with
  | nil => rfl
  | cons r rs ih =>
    rw [ask.eq_def,machine.eq_def]
    cases r with
    | fault e => cases rs <;> rfl
    | blocked => cases rs <;> rfl
    | pending t =>
      exact congrArg (fun a => .ask q :: .receive (.pending t) :: a)
        (ih owner (.force t) 0)
    | now v =>
      dsimp only [events,react]
      cases h : rules.use i s owner v d with
      | more a =>
        exact congrArg (fun l => .ask q :: .receive (.now v) :: .use i s owner v d :: l)
          (rest a d rs)
      | finish x => cases rs <;> rfl
      | request t entry =>
        exact congrArg (fun a => .ask q :: .receive (.now v) :: .use i s owner v d :: a)
          (ih (some t) (.extra i t entry) entry)
      | fault e => cases rs <;> rfl
      | blocked => cases rs <;> rfl

theorem compile (ns : List I.Node) (i : Nat) (s : I.Acc) (d : Nat) (rs : List (Reply I)) :
    direct rules caller ns i s d rs = machine rules caller (load rules ns i s d) rs := by
  induction ns generalizing i s d rs with
  | nil => cases rs <;> rfl
  | cons n ns ih =>
    exact frame rules caller (direct rules caller ns (i+1)) i s ns none
      (.node i n d) d (ih (i+1)) rs

theorem prefixAt (ns : List I.Node) (s : I.Acc) (i d : Nat)
    (rs : List (Reply I)) (fuel : Nat) :
    (direct rules caller ns i s d rs).take fuel =
    (machine rules caller (load rules ns i s d) rs).take fuel :=
  congrArg (List.take fuel) (compile rules caller ns i s d rs)

-- To regard longer scripts as extensions of shorter ones, only the
-- caller (which receives unused input) needs a causality premise.
def Extends (before after : List (Event I)) := ∃ tail, after = before ++ tail

def Causal (k : Caller I) :=
  ∀ x d rs more, Extends (k x d rs) (k x d (rs ++ more))

private theorem cons {xs ys : List (Event I)} (e : Event I) (h : Extends xs ys) :
    Extends (e :: xs) (e :: ys) := by
  obtain ⟨t,rfl⟩ := h
  exact ⟨t,rfl⟩

theorem extension (ok : Causal caller) (pc : Code I) (rs more : List (Reply I)) :
    Extends (machine rules caller pc rs) (machine rules caller pc (rs ++ more)) := by
  induction rs generalizing pc with
  | nil =>
    cases pc with
    | returned x d =>
      rw [machine.eq_def,machine.eq_def]
      exact cons _ (ok x d [] more)
    | failed e => rw [machine.eq_def,machine.eq_def]; exact ⟨[],rfl⟩
    | blocked => rw [machine.eq_def,machine.eq_def]; exact ⟨[],rfl⟩
    | waiting q f =>
      cases more with
      | nil => exact ⟨[],rfl⟩
      | cons r tail => exact ⟨.receive r :: events f r (machine rules caller (react rules f r) tail),rfl⟩
  | cons r rs ih =>
    cases pc with
    | returned x d => exact cons _ (ok x d (r :: rs) more)
    | failed e => exact ⟨[],rfl⟩
    | blocked => exact ⟨[],rfl⟩
    | waiting q f =>
      apply cons
      apply cons
      have recur := ih (react rules f r)
      cases r with
      | now v => exact cons _ recur
      | pending _ | fault _ | blocked => exact recur

theorem failure (q : Request I) (f : Frame I) (e : I.Error) (rs : List (Reply I)) :
    machine rules caller (.waiting q f) (.fault e :: rs) =
      [.ask q,.receive (.fault e),.fault e] ∧
    machine rules caller (.waiting q f) (.blocked :: rs) =
      [.ask q,.receive .blocked,.blocked] := by
  cases rs <;> exact ⟨rfl,rfl⟩

theorem suspension (q : Request I) (f : Frame I) (t : I.Pending) (rs : List (Reply I)) :
    machine rules caller (.waiting q f) (.pending t :: rs) =
    .ask q :: .receive (.pending t) ::
      machine rules caller (.waiting (.force t) {f with depth := 0}) rs := rfl

-- Each successful re-entry starts from the original owner and accumulator.
-- The next position observes the updated state, not a second read of f.
theorem restart (f : Frame I) (t : I.Pending) (v : I.Value) (s : I.Acc)
    (go : rules.use f.atIndex f.prior f.owner v 0 = .more s)
    (rs : List (Reply I)) :
    machine rules caller (.waiting (.force t) {f with depth := 0}) (.now v :: rs) =
    .ask (.force t) :: .receive (.now v) :: .use f.atIndex f.prior f.owner v 0 ::
      direct rules caller f.suffix (f.atIndex+1) s 0 rs := by
  rw [compile,machine.eq_def]
  dsimp only [events,react]
  rw [go]
  rfl

-- One frame can be forced repeatedly. Effects performed by a host may
-- supply different values on each invocation. No linear-use assumption.
theorem repeatable (f : Frame I) (t : I.Pending) (vs : List I.Value)
    (update : I.Value → I.Acc)
    (go : ∀ v, rules.use f.atIndex f.prior f.owner v 0 = .more (update v))
    (suffix : I.Value → List (Reply I)) :
    vs.map (fun v =>
      machine rules caller (.waiting (.force t) {f with depth := 0}) (.now v :: suffix v)) =
    vs.map (fun v =>
      .ask (.force t) :: .receive (.now v) :: .use f.atIndex f.prior f.owner v 0 ::
        direct rules caller f.suffix (f.atIndex+1) (update v) 0 (suffix v)) := by
  induction vs with
  | nil => rfl
  | cons v vs ih =>
    rw [List.map_cons,List.map_cons,restart rules caller f t v _ (go v),ih]

namespace Controls

abbrev sample : Interface := ⟨Nat,List Nat,Nat,Bool,Nat,Nat,Option (List Nat)⟩

def stop : Caller sample := fun _ _ _ => []
def collect : Rules sample where
  use _ s _ v _ := .more (s ++ [v])
  finish _ s _ := some s

def run (rs : List (Reply sample)) :=
  machine collect stop (load collect [10,20] 0 [] 7) rs

theorem immediate :
    run [.now 4] =
      [.ask (.node 0 10 7),.receive (.now 4),.use 0 [] none 4 7,.ask (.node 1 20 7)] := rfl

theorem depthReset :
    run [.pending 5,.now 4] =
      [.ask (.node 0 10 7),.receive (.pending 5),.ask (.force 5),.receive (.now 4),
       .use 0 [] none 4 0,.ask (.node 1 20 0)] := rfl

theorem notYet :
    run [.pending 5] =
      [.ask (.node 0 10 7),.receive (.pending 5),.ask (.force 5)] := rfl

-- No finite number of suspensions is itself a timeout or a result.
theorem recursive (f : Frame sample) (n : Nat) :
    (machine collect stop (.waiting (.force 5) {f with depth := 0})
      (List.replicate n (.pending 5))).length = 2*n+1 := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [List.replicate_succ,suspension,List.length_cons,List.length_cons]
    rw [ih,Nat.mul_succ]

theorem noSuffix :
    run [.pending 5,.fault 3,.now 4] =
      [.ask (.node 0 10 7),.receive (.pending 5),.ask (.force 5),
       .receive (.fault 3),.fault 3] := rfl

def saved : Code sample := .waiting (.force 5) ⟨1,[4],[],none,0⟩

theorem reuse :
    machine collect stop saved [.now 2] =
      [.ask (.force 5),.receive (.now 2),.use 1 [4] none 2 0,.returned (some [4,2]) 0] ∧
    machine collect stop saved [.now 3] =
      [.ask (.force 5),.receive (.now 3),.use 1 [4] none 3 0,.returned (some [4,3]) 0] :=
  ⟨rfl,rfl⟩

-- On a logic token 0 first ask a question at depth zero. Token 1 hands
-- control to the outer expression. The consumer chooses the distinction.
def casesOf : Rules sample where
  use _ s owner v _ :=
    match owner with
    | some _ => .more (s ++ [v])
    | none => if v = 0 then .request true 0
      else if v = 1 then .finish none else .more (s ++ [v])
  finish _ s _ := some s

def reopen : Caller sample
  | none, _, rs => direct casesOf stop [10,20] 0 [] 0 rs
  | some _, _, _ => []

def logic (rs : List (Reply sample)) :=
  machine casesOf reopen (load casesOf [10,20] 0 [] 7) rs

theorem extraOwner :
    logic [.now 0,.pending 2,.now 4] =
      [.ask (.node 0 10 7),.receive (.now 0),.use 0 [] none 0 7,
       .ask (.extra 0 true 0),.receive (.pending 2),.ask (.force 2),
       .receive (.now 4),.use 0 [] (some true) 4 0,.ask (.node 1 20 0)] := rfl

theorem enclosing :
    logic [.now 4,.now 1] =
      [.ask (.node 0 10 7),.receive (.now 4),.use 0 [] none 4 7,
       .ask (.node 1 20 7),.receive (.now 1),.use 1 [4] none 1 7,
       .returned none 7,.ask (.node 0 10 0)] := rfl

end Controls

#print axioms frame
#print axioms compile
#print axioms prefixAt
#print axioms extension
#print axioms failure
#print axioms suspension
#print axioms restart
#print axioms repeatable
#print axioms Controls.immediate
#print axioms Controls.depthReset
#print axioms Controls.notYet
#print axioms Controls.recursive
#print axioms Controls.noSuffix
#print axioms Controls.reuse
#print axioms Controls.extraOwner
#print axioms Controls.enclosing

end Lion.Resume
