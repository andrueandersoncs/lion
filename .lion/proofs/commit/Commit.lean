import Std

namespace Lion.Commit

-- Deterministic observations. The caller supplies the state and can
-- record an ordered history in it, including requests that failed.
inductive Result (S E A : Type) where
  | ok (value : A) (state : S)
  | error (problem : E) (state : S)
  | blocked (state : S)
  | suspended (state : S)

abbrev Step (S E A : Type) := S → Result S E A
variable {S E A B C G R Q J : Type}

def bind (p : Step S E A) (k : A → Step S E B) (s : S) : Result S E B :=
  match p s with
  | .ok a t => k a t
  | .error e t => .error e t
  | .blocked t => .blocked t
  | .suspended t => .suspended t

-- Exactly one guard evaluation. A negative reply alone tries the suffix.
def commit (guard : Step S E Bool) (yes no : Step S E A) :=
  bind guard (fun hit => if hit then yes else no)

def choose (test : G → Step S E Bool) (act : R → Step S E A) (rest : Step S E A) :
    List (G × R) → Step S E A
  | [] => rest
  | (g,r) :: later => commit (test g) (act r) (choose test act rest later)

-- Independent two-stage specification. First find a role, then execute
-- only that role. In particular, none here is not a result of the action.
def first (test : G → Step S E Bool) : List (G × R) → Step S E (Option R)
  | [], s => .ok none s
  | (g,r) :: later, s =>
    match test g s with
    | .ok true t => .ok (some r) t
    | .ok false t => first test later t
    | .error e t => .error e t
    | .blocked t => .blocked t
    | .suspended t => .suspended t

def run (act : R → Step S E A) (rest : Step S E A) : Option R → Step S E A
  | some r => act r
  | none => rest

variable (test : G → Step S E Bool) (act : R → Step S E A) (rest : Step S E A)

theorem firstHit (rs : List (G × R)) (s : S) :
    choose test act rest rs s = bind (first test rs) (run act rest) s := by
  induction rs generalizing s with
  | nil => rfl
  | cons head later ih =>
    obtain ⟨g,r⟩ := head
    rw [choose,commit,bind,bind,first]
    cases test g s with
    | ok bit t =>
      cases bit with
      | true => rfl
      | false => exact ih t
    | _ => rfl

theorem append (rs more : List (G × R)) (s : S) :
    choose test act rest (rs ++ more) s =
      choose test act (choose test act rest more) rs s := by
  induction rs generalizing s with
  | nil => rfl
  | cons head later ih =>
    obtain ⟨g,r⟩ := head
    rw [List.cons_append,choose,choose,commit,commit,bind,bind]
    cases test g s with
    | ok bit t =>
      cases bit with
      | true => rfl
      | false => exact ih t
    | _ => rfl

-- A downstream failure has no access to the guard's alternative.
theorem continuation (rs : List (G × R)) (k : A → Step S E B) (s : S) :
    bind (choose test act rest rs) k s =
      choose test (fun r => bind (act r) k) (bind rest k) rs s := by
  rw [firstHit test (fun r => bind (act r) k),bind,firstHit]
  unfold bind
  cases first test rs s with
  | ok role t => cases role <;> rfl
  | _ => rfl

-- V includes any host value, including undefined. A bare return does
-- not request a payload. Jump labels are the caller's original targets.
inductive Role (Q J : Type) where
  | returnValue (arg : Option Q)
  | throwValue (arg : Q)
  | next (label : J)
  | stop (label : J)

inductive Exit (V J : Type) where
  | returned (value : Option V)
  | continued (label : J)
  | broken (label : J)

variable {V : Type} (arg : Q → Step S V V)

def specialize : Role Q J → Step S V (Exit V J)
  | .returnValue none => fun s => .ok (.returned none) s
  | .returnValue (some q) => bind (arg q) (fun v s => .ok (.returned (some v)) s)
  | .throwValue q => bind (arg q) (fun v s => .error v s)
  | .next j => fun s => .ok (.continued j) s
  | .stop j => fun s => .ok (.broken j) s

-- Direct statement semantics, including a failed argument evaluation.
def statement (r : Role Q J) (s : S) : Result S V (Exit V J) :=
  match r with
  | .next j => .ok (.continued j) s
  | .stop j => .ok (.broken j) s
  | .returnValue none => .ok (.returned none) s
  | .returnValue (some q) | .throwValue q =>
    match arg q s with
    | .ok v t =>
      match r with
      | .throwValue _ => .error v t
      | _ => .ok (.returned (some v)) t
    | .error e t => .error e t
    | .blocked t => .blocked t
    | .suspended t => .suspended t

theorem payload (r : Role Q J) (s : S) : specialize arg r s = statement arg r s := by
  cases r with
  | returnValue q =>
    cases q with
    | none => rfl
    | some i => rw [specialize,bind,statement]; cases arg i s <;> rfl
  | throwValue i => rw [specialize,bind,statement]; cases arg i s <;> rfl
  | _ => rfl

theorem program (guard : G → Step S V Bool) (after : Step S V (Exit V J))
    (rs : List (G × Role Q J)) (s : S) :
    choose guard (specialize arg) after rs s =
      bind (first guard rs) (run (statement arg) after) s := by
  rw [firstHit,bind,bind]
  cases first guard rs s with
  | ok role t =>
    cases role with
    | some r => exact payload arg r t
    | none => rfl
  | _ => rfl

-- Q can be a choice of a fixed literal and a request. Even an empty
-- array may allocate a fresh identity. Materialize it only on a hit.
def supply (literal : C → S → V × S) (request : Q → Step S V V) :
    (C ⊕ Q) → Step S V V
  | .inl c => fun s => let (v,t) := literal c s; .ok v t
  | .inr q => request q

theorem fixed (literal : C → S → V × S) (request : Q → Step S V V) (c : C)
    (s t : S) (v : V) (result : literal c s = (v,t)) :
    specialize (J := Unit) (supply literal request) (.returnValue (some (.inl c))) s =
      .ok (.returned (some v)) t := by
  change Result.ok (E := V) (Exit.returned (J := Unit) (some (literal c s).1)) (literal c s).2 = _
  rw [result]

namespace Controls

-- State is the ordered history. Reading the same question changes its
-- answer. The payload can return absence normally or fail after a debit.
abbrev Log := List Nat

def readGuard : Step Log Nat Bool := fun s => .ok (!s.isEmpty) (s ++ [1])

def reply (n : Nat) : Step Log Nat Nat := fun s => .ok n (s ++ [n])

def jump (s : Log) : Result Log Nat (Exit Nat Nat) := .ok (.broken 0) s

def repeated : List (Unit × Role Nat Nat) :=
  [((),.throwValue 4),((),.returnValue (some 5)),((),.throwValue 6)]

theorem writes : choose (fun _ => readGuard) (specialize reply) jump repeated [] =
    .ok (.returned (some 5)) [1,1,5] := rfl

def hit : Step Log Nat Bool := fun s => .ok true (s ++ [1])

def noneYet : Step Log Nat (Option Nat) := fun s => .ok none (s ++ [2])

def other : Step Log Nat (Option Nat) := fun s => .ok (some 3) (s ++ [3])

def retry : Option Nat → Step Log Nat (Option Nat)
  | none => other
  | some n => fun s => .ok (some n) s

theorem noRetry : commit hit noneYet other [] = .ok none [1,2] ∧
    bind (commit hit noneYet other) retry [] = .ok (some 3) [1,2,3] :=
  ⟨rfl,rfl⟩

-- Distributing the continuation over a left-biased choice reopens an
-- already committed guard. Both the answer and the history can change.
def fallback (p q : Step Log Nat (Option Nat)) :=
  bind p (fun v => if v.isSome then fun s => .ok v s else q)

def declineTwo (v : Option Nat) : Step Log Nat (Option Nat) :=
  fun s => .ok (if v = some 2 then none else v) (s ++ [4])

def two : Step Log Nat (Option Nat) := fun s => .ok (some 2) (s ++ [2])

theorem scope : bind (fallback two other) declineTwo [] = .ok none [2,4] ∧
    fallback (bind two declineTwo) (bind other declineTwo) [] = .ok (some 3) [2,4,3,4] :=
  ⟨rfl,rfl⟩

def refuse (n : Nat) : Step Log Nat Nat := fun s => .error n (s ++ [n])

theorem failed : commit hit (refuse 2) (reply 3) [] = .error 2 [1,2] ∧
    bind (commit hit (reply 2) (reply 3)) refuse [] = .error 2 [1,2,2] :=
  ⟨rfl,rfl⟩

theorem paused : commit (fun s => .blocked (s ++ [1])) (reply 2) (reply 3) [] = .blocked [1] ∧
    commit hit (fun s => .suspended (s ++ [2])) (reply 3) [] = .suspended [1,2] :=
  ⟨rfl,rfl⟩

end Controls

#print axioms firstHit
#print axioms append
#print axioms continuation
#print axioms payload
#print axioms program
#print axioms fixed
#print axioms Controls.writes
#print axioms Controls.noRetry
#print axioms Controls.scope
#print axioms Controls.failed
#print axioms Controls.paused

end Lion.Commit
