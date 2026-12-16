import Demand
import Lean.Data.Json

/- GF.STAGE. Read the decision table from Demand.scan. The second operand
   is a symbolic marker. It makes earlier retention visible even when the
   first reply was boolean and no symbolic goal had yet been seen. -/
namespace Lion.Stage
open Demand

inductive Reply where
  | boolean (b : Bool)
  | symbolic
  | invalid
  deriving DecidableEq

inductive Action where
  | keep | drop | stop | reject
  deriving DecidableEq

structure Key where
  op : Op
  first : Bool
  pending : Bool
  reply : Reply
  deriving DecidableEq

structure Cell where
  action : Action
  decides : Bool
  deriving DecidableEq

def keys : List Key :=
  [.neg, .was, .conj, .disj, .implies].flatMap fun (op : Op) =>
    [true,false].flatMap fun first =>
      [true,false].flatMap fun pending =>
        [.boolean true, .boolean false, .symbolic, .invalid].map fun (reply : Reply) =>
          ⟨op,first,pending,reply⟩

theorem size : keys.length = 80 := by decide

theorem covers (k : Key) : k ∈ keys := by
  rcases k with ⟨op,first,pending,r⟩
  simp only [keys,List.mem_flatMap,List.mem_map]
  refine ⟨op,?_,first,?_,pending,?_,r,?_,rfl⟩
  · cases op <;> simp
  · cases first <;> simp
  · cases pending <;> simp
  · rcases r with ((_ | _) | _ | _) <;> simp

def sample : Reply → Value Unit
  | .boolean b => .boolean b
  | .symbolic => .symbolic ()
  | .invalid => .invalid ()

def probe (k : Key) : Option Action :=
  let tree := scan k.op 2 (if k.first then 0 else 1) () [] k.pending
  match Controls.feed tree (sample k.reply) () with
  | .truth _ => some .stop
  | .reject _ _ => some .reject
  | .ask _ _ resume =>
    match resume (.symbolic ()) () with
    | .form _ [_] => some .drop
    | .form _ [_,_] => some .keep
    | _ => none
  | _ => none

theorem complete (k : Key) : (probe k).isSome = true := by
  rcases k with ⟨op,first,pending,r⟩
  cases op <;> cases first <;> cases pending <;>
    rcases r with ((_ | _) | _ | _) <;> rfl

def profile (k : Key) : Cell := ⟨(probe k).get (complete k),decisive k.op⟩

variable {A D : Type}

def classify : Value A → Reply
  | .boolean b => .boolean b
  | .symbolic _ => .symbolic
  | .invalid _ => .invalid

def bad (v : Value A) (h : classify v = .invalid) : A :=
  match v with
  | .invalid x => x
  | .boolean _ => nomatch h
  | .symbolic _ => nomatch h

-- A candidate table must not invent an offending value.
def Legal (table : Key → Cell) :=
  ∀ k, (table k).action = .reject → k.reply = .invalid

theorem legal : Legal profile := by
  rintro ⟨op,first,pending,r⟩
  cases op <;> cases first <;> cases pending <;>
    rcases r with ((_ | _) | _ | _) <;> decide

-- Generic iteration. The table determines every operand action and the
-- decisive bit. The original exit, order, payloads and depth protocol stay
-- fixed. In particular no table cell has access to the hidden environment.
def replay (table : Key → Cell) (ok : Legal table) (op : Op) :
    Nat → Nat → D → List (Value A) → Bool → Tree A D
  | 0, i, _, kept, pending =>
    if pending then .form op kept.reverse
    else .truth (!(table ⟨op,i == 0,pending,.invalid⟩).decides)
  | n+1, i, d, kept, pending => .ask i d fun v now =>
    let key : Key := ⟨op,i == 0,pending,classify v⟩
    match h : (table key).action with
    | .reject => .reject op (bad v (ok key h))
    | .stop => .truth (table key).decides
    | .drop => replay table ok op n (i+1) now kept pending
    | .keep => replay table ok op n (i+1) now (v :: kept)
        (pending || decide (classify v = .symbolic))

-- Generalize over every accumulator, depth and index, even unreachable
-- ones. Splitting i as zero/successor must suffice for ALL later indices.
theorem recovers (op : Op) (n i : Nat) (d : D) (kept : List (Value A)) (pending : Bool) :
    replay profile legal op n i d kept pending = scan op n i d kept pending := by
  induction n generalizing i d kept pending with
  | zero => rfl
  | succ n ih =>
    rw [replay,scan]
    apply congrArg (Tree.ask i d)
    funext v now
    simp only [ih]
    cases op <;> cases i <;> cases pending <;>
      rcases v with ((_ | _) | _ | _) <;> rfl

theorem determines (table : Key → Cell) (ok : Legal table)
    (same : ∀ k ∈ keys, table k = profile k)
    (op : Op) (n i : Nat) (d : D) (kept : List (Value A)) (pending : Bool) :
    replay table ok op n i d kept pending = scan op n i d kept pending := by
  have eq : table = profile := funext fun k => same k (covers k)
  subst table
  exact recovers op n i d kept pending

theorem legacyTrace (op : Op) (n : Nat) (arity : Arity op n) (d : D) :
    legacy (A:=A) op n d = replay profile legal op n 0 d [] false :=
  (Demand.trace op n arity d).trans (recovers op n 0 d [] false).symm

def opName : Op → String
  | .neg => "not"
  | .was => "was"
  | .conj => "and"
  | .disj => "or"
  | .implies => "implies"

def replyName : Reply → String
  | .boolean b => toString b
  | .symbolic => "symbolic"
  | .invalid => "invalid"

def actionName : Action → String
  | .keep => "keep"
  | .drop => "drop"
  | .stop => "stop"
  | .reject => "reject"

def row (k : Key) : Lean.Json :=
  let cell := profile k
  Lean.Json.mkObj [
    ("op",.str (opName k.op)), ("first",.bool k.first), ("open",.bool k.pending),
    ("reply",.str (replyName k.reply)), ("action",.str (actionName cell.action)),
    ("decisive",.bool cell.decides)]

#print axioms size
#print axioms covers
#print axioms complete
#print axioms legal
#print axioms recovers
#print axioms determines
#print axioms legacyTrace

end Lion.Stage

def main : IO Unit :=
  IO.println (Lean.Json.arr (Lion.Stage.keys.map Lion.Stage.row).toArray).compress
