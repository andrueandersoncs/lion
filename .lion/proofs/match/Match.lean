import Std

/- GF.MATCH. L names an operand evaluation, R a relation, V an actual
   reply including its identity. Relations receive evaluated arguments.
   Reading an operand and applying a relation are both observable effects.
   Only the truth and presence views of a returned value are pure and
   stable. The residual language models control, not parsing or JS stacks. -/
namespace Lion.Match

variable {L R V : Type}

structure View (V : Type) where
  truth : V → Bool
  present : V → Bool

inductive Call (L R V : Type) where
  | read (label : L)
  | apply (op : R) (left right : V)

inductive Tree (L R V : Type) where
  | done (v : V)
  | ask (q : Call L R V) (resume : V → Tree L R V)

-- Pointwise tree equality. Equal requests (including both arguments)
-- and matching continuations at every reply, even ones never supplied.
inductive Same : Tree L R V → Tree L R V → Prop where
  | done (v : V) : Same (.done v) (.done v)
  | ask {q : Call L R V} {f g : V → Tree L R V} :
      (∀ v, Same (f v) (g v)) → Same (.ask q f) (.ask q g)

theorem Same.refl (t : Tree L R V) : Same t t := by
  induction t with
  | done v => exact .done v
  | ask _ _ ih => exact .ask ih

theorem Same.trans {a b c : Tree L R V} (p : Same a b) (q : Same b c) : Same a c := by
  induction p generalizing c with
  | done v => exact q
  | ask _ ih =>
    cases q with
    | ask next => exact .ask (fun v => ih v (next v))

inductive Policy where
  | falsy | truthy | present

def stop (w : View V) : Policy → V → Bool
  | .falsy => fun v => !(w.truth v)
  | .truthy => w.truth
  | .present => w.present

-- Groups have at least two operands. A comparison can contain groups
-- or further comparisons on either side.
mutual
inductive Expr (L R : Type) where
  | read (label : L)
  | test (op : R) (left right : Expr L R)
  | group (p : Policy) (first : Expr L R) (rest : Tail L R)
inductive Tail (L R : Type) where
  | last (x : Expr L R)
  | more (x : Expr L R) (xs : Tail L R)
end

abbrev Next (L R V : Type) := V → Tree L R V

-- Direct interpreter. One question per operand reached. The first
-- matching value wins, and the last value is returned without a test.
mutual
def direct (w : View V) : Expr L R → Next L R V → Tree L R V
  | .read i, k => .ask (.read i) k
  | .test op a b, k =>
    direct w a fun x => direct w b fun y => .ask (.apply op x y) k
  | .group p a rest, k =>
    direct w a fun v => if stop w p v then k v else resume w p rest k
def resume (w : View V) (p : Policy) : Tail L R → Next L R V → Tree L R V
  | .last x, k => direct w x k
  | .more x xs, k =>
    direct w x fun v => if stop w p v then k v else resume w p xs k
end

-- Residual code. && evaluates its right operand on truth, || on
-- falsity, and ?? on absence. Testing a value never reevaluates it.
inductive Op where
  | andThen | orElse | coalesce

def emit : Policy → Op
  | .falsy => .andThen
  | .truthy => .orElse
  | .present => .coalesce

def needRight (w : View V) : Op → V → Bool
  | .andThen => w.truth
  | .orElse => fun v => !(w.truth v)
  | .coalesce => fun v => !(w.present v)

theorem complementary (w : View V) (p : Policy) (v : V) :
    needRight w (emit p) v = !(stop w p v) := by
  cases p with
  | falsy => change w.truth v = !(!w.truth v); cases w.truth v <;> rfl
  | truthy => rfl
  | present => rfl

inductive Code (L R : Type) where
  | read (label : L)
  | compare (op : R) (left right : Code L R)
  | binary (op : Op) (left right : Code L R)

def execute (w : View V) : Code L R → Next L R V → Tree L R V
  | .read i, k => .ask (.read i) k
  | .compare op a b, k =>
    execute w a fun x => execute w b fun y => .ask (.apply op x y) k
  | .binary op a b, k =>
    execute w a fun v => if needRight w op v then execute w b k else k v

mutual
def compile : Expr L R → Code L R
  | .read i => .read i
  | .test op a b => .compare op (compile a) (compile b)
  | .group p a rest => chain (emit p) (compile a) rest
def chain (op : Op) (acc : Code L R) : Tail L R → Code L R
  | .last x => .binary op acc (compile x)
  | .more x xs => chain op (.binary op acc (compile x)) xs
end

variable (w : View V) {k h : Next L R V}

theorem congruent (code : Code L R) (same : ∀ v, Same (k v) (h v)) :
    Same (execute w code k) (execute w code h) := by
  induction code generalizing k h with
  | read => exact .ask same
  | compare _ _ _ left right => exact left fun _ => right fun _ => .ask same
  | binary op _ _ left right =>
    apply left
    intro v
    cases needRight w op v
    · exact same v
    · exact right same

-- The accumulator is a left-associated expression. It may retest a
-- winning value any number of times, but no host request is repeated.
mutual
theorem specialize (w : View V) {k h : Next L R V}
    (e : Expr L R) (same : ∀ v, Same (k v) (h v)) :
    Same (execute w (compile e) k) (direct w e h) := by
  cases e with
  | read => exact .ask same
  | test _ a b =>
    rw [compile, direct, execute]
    exact specialize w a fun _ => specialize w b fun _ => .ask same
  | group p a rest =>
    rw [compile, direct]
    exact (extend w p (compile a) rest same).trans
      (specialize w a fun _ => .refl _)
theorem extend (w : View V) {k h : Next L R V}
    (p : Policy) (acc : Code L R) (rest : Tail L R)
    (same : ∀ v, Same (k v) (h v)) :
    Same (execute w (chain (emit p) acc rest) k)
      (execute w acc fun v => if stop w p v then h v else resume w p rest h) := by
  cases rest with
  | last b =>
    rw [chain, execute]
    apply congruent w acc
    intro v
    rw [complementary]
    cases stop w p v
    · exact specialize w b same
    · exact same v
  | more b bs =>
    apply (extend w p (.binary (emit p) acc (compile b)) bs same).trans
    rw [execute]
    apply congruent w acc
    intro v
    rw [complementary]
    cases stop w p v
    · exact specialize w b fun _ => .refl _
    · exact .refl _
end

-- For execute.mjs, take L to distinguish all accepted read ordinals
-- (including -0 from 0), R the eight binary operator tags, and V the
-- host values. An apply request runs the *same* relation in both cases,
-- including conversions, traps and throws. This begins after checked.
-- A handler sees the request and its own prior state. It cannot inspect
-- which interpreter invoked it except through information in that pair.
inductive Reply (V E : Type) where
  | value (v : V)
  | raised (error : E)
  | pending

abbrev Host (L R V S E : Type) := S → Call L R V → S × Reply V E
abbrev History (L R V S E : Type) :=
  List (Call L R V × S × Reply V E) × S × Reply V E

variable {S E : Type}

def run (host : Host L R V S E) : Tree L R V → S → History L R V S E
  | .done v, s => ([],s,.value v)
  | .ask q next, s =>
    let (t,reply) := host s q
    let rest : History L R V S E := match reply with
      | .value v => run host (next v) t
      | .raised e => ([],t,.raised e)
      | .pending => ([],t,.pending)
    ((q,t,reply) :: rest.1, rest.2)

theorem Same.history {a b : Tree L R V} (p : Same a b) (host : Host L R V S E) (s : S) :
    run host a s = run host b s := by
  induction p generalizing s with
  | done => rfl
  | @ask q f g _ ih =>
    rw [run, run.eq_2]
    cases host s q with
    | mk t reply =>
      cases reply with
      | value v =>
        dsimp only
        rw [ih v t]
      | raised => rfl
      | pending => rfl

-- Equality includes every call, its reply and resulting state, and
-- the final outcome, for any caller continuation and initial state.
theorem preserves (e : Expr L R) (next : Next L R V) (host : Host L R V S E) (s : S) :
    run host (execute w (compile e) next) s = run host (direct w e next) s :=
  (specialize w e (k := next) (h := next) (fun _ => .refl _)).history host s

namespace Controls

inductive Value where
  | undef | null | bit (b : Bool) | object (id : Nat)
inductive Relation where
  | member | strict
inductive Error where
  | operand | trap | type

def view : View Value where
  truth
    | .bit b => b
    | .object _ => true
    | _ => false
  present
    | .null | .undef => false
    | _ => true

-- Read 1 returns a proxy whose 'in' trap throws. Read 3 allocates a
-- fresh object. The clock counts observable calls, including relations.
def host : Host Nat Relation Value Nat Error
  | s, .read 0 => (s+1,.value (.bit false))
  | s, .read 1 => (s+1,.value (.object 7))
  | s, .read 2 => (s+1,.raised .operand)
  | s, .read 3 => (s+1,.value (.object s))
  | s, .read 4 => (s+1,.value .null)
  | s, .read 5 => (s+1,.value .undef)
  | s, .read _ => (s+1,.pending)
  | s, .apply .member _ (.object 7) => (s+1,.raised .trap)
  | s, .apply .member _ _ => (s+1,.raised .type)
  | s, .apply .strict (.object i) (.object j) => (s+1,.value (.bit (i == j)))
  | s, .apply .strict _ _ => (s+1,.pending)

abbrev Term := Expr Nat Relation
def observe (e : Term) := run host (direct view e .done) 0

-- The falsy left operand of 'in' cannot short-circuit. Both reads
-- precede the trap, and the surrounding || gets no chance to recover.
def probe : Term := .test .member (.read 0) (.read 1)

theorem relationThrows :
    observe (.group .truthy probe (.last (.read 2))) =
      ([(.read 0,1,.value (.bit false)), (.read 1,2,.value (.object 7)),
        (.apply .member (.bit false) (.object 7),3,.raised .trap)],3,.raised .trap) ∧
    (observe probe).2 ≠ (observe (.test .member (.read 1) (.read 0))).2 :=
  ⟨rfl, fun h => by cases h⟩

-- Neither an operand error nor a suspended read authorizes a relation.
theorem abrupt :
    (observe (.test .member (.read 2) (.read 1))).2 = (1,.raised .operand) ∧
    (observe (.test .member (.read 0) (.read 2))).2 = (2,.raised .operand) ∧
    (observe (.test .member (.read 0) (.read 6))).2 = (2,.pending) :=
  ⟨rfl,rfl,rfl⟩

def cached : Tree Nat Relation Value :=
  .ask (.read 3) fun x => .ask (.apply .strict x x) .done

theorem identity :
    let twice := observe (.test .strict (.read 3) (.read 3))
    twice.2 = (3,.value (.bit false)) ∧
    (run host cached 0).2 = (2,.value (.bit true)) ∧
    twice.2.2 ≠ (run host cached 0).2.2 :=
  ⟨rfl,rfl,fun h => by cases h⟩

-- Same operands, three stopping policies. The final object is returned
-- unchanged. On exhaustion even a missing final reply is retained.
theorem policies :
    let pick := fun p => (observe (.group p (.read 4) (.more (.read 0) (.last (.read 1))))).2
    pick .falsy = (1,.value .null) ∧
    pick .present = (2,.value (.bit false)) ∧
    pick .truthy = (3,.value (.object 7)) ∧
    (observe (.group .present (.read 4) (.last (.read 5)))).2 = (2,.value .undef) :=
  ⟨rfl,rfl,rfl,rfl⟩

-- (object || throws) && false must still evaluate the final operand.
theorem nesting :
    let inner : Term := .group .truthy (.read 1) (.last (.read 2))
    let nested := observe (.group .falsy inner (.last (.read 0)))
    let flat := observe (.group .truthy (.read 1) (.more (.read 2) (.last (.read 0))))
    nested.2 = (2,.value (.bit false)) ∧ flat.2 = (1,.value (.object 7)) ∧
    nested.1 ≠ flat.1 :=
  ⟨rfl,rfl,fun h => by cases h⟩

theorem leftAssociated (p : Policy) (a b c : Term) :
    compile (.group p a (.more b (.last c))) =
      Code.binary (emit p) (.binary (emit p) (compile a) (compile b)) (compile c) := rfl

end Controls

#print axioms Same.refl
#print axioms Same.trans
#print axioms complementary
#print axioms congruent
#print axioms specialize
#print axioms extend
#print axioms Same.history
#print axioms preserves
#print axioms Controls.relationThrows
#print axioms Controls.abrupt
#print axioms Controls.identity
#print axioms Controls.policies
#print axioms Controls.nesting
#print axioms Controls.leftAssociated

end Lion.Match
