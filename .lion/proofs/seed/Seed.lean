import Std

/- GF.SEED. Statement-position cond in the specification compiler.
   A guard supplies a Boolean or signals a failure or blockage. Its state
   may contain an entire host and reply tape. The complete trace is kept.
   This is a model of the guard fragment, not of symbolic logic goals. -/
namespace Lion.Seed

inductive Status (E A : Type) where
  | ok (a : A)
  | fail (error : E)
  | blocked

structure Event (Q S E : Type) where
  request : Q
  before : S
  after : S
  answer : Status E Bool

structure Context (Q S E : Type) where
  state : S
  events : List (Event Q S E)

abbrev Reply (Q S E A : Type) := Status E A × Context Q S E
abbrev Host (Q S E : Type) := Q → S → Status E Bool × S

inductive Expr (Q : Type) where
  | value (b : Bool)
  | read (q : Q)
  | neg (x : Expr Q)
  | disj (x y : Expr Q)
  | conj (x y : Expr Q)

variable {Q S E A V : Type} (host : Host Q S E)

def ask (q : Q) (c : Context Q S E) : Reply Q S E Bool :=
  let (a,s) := host q c.state
  (a,⟨s,c.events ++ [⟨q,c.state,s,a⟩]⟩)

abbrev Branch (Q S E A : Type) := Context Q S E → Reply Q S E A

def choose (r : Reply Q S E Bool) (yes no : Branch Q S E A) : Reply Q S E A :=
  match r with
  | (.ok true,c) => yes c
  | (.ok false,c) => no c
  | (.fail e,c) => (.fail e,c)
  | (.blocked,c) => (.blocked,c)

def give (a : A) : Branch Q S E A := fun c => (.ok a,c)

def eval : Expr Q → Branch Q S E Bool
  | .value b => give b
  | .read q => ask host q
  | .neg x => fun c => choose (eval x c) (give false) (give true)
  | .disj x y => fun c => choose (eval x c) (give true) (eval y)
  | .conj x y => fun c => choose (eval x c) (eval y) (give false)

def anyGuard : List (Expr Q) → Expr Q
  | [] => .value false
  | g :: gs => .disj g (anyGuard gs)

def allGuards : List (Expr Q) → Expr Q
  | [] => .value true
  | g :: gs => .conj g (allGuards gs)

-- Selecting a branch carries the current state and the complete history.
-- The continuation can itself throw or block. A common literal selects
-- one and the same continuation at every occurrence.
def casesOf (k : V → Branch Q S E A) (miss : Branch Q S E A) :
    List (Expr Q × V) → Branch Q S E A
  | [] => miss
  | (g,v) :: rest => fun c => choose (eval host g c) (k v) (casesOf k miss rest)

def copies (gs : List (Expr Q)) (v : V) := gs.map (fun g => (g,v))

variable (k : V → Branch Q S E A) (miss : Branch Q S E A)
  (rest : List (Expr Q × V)) (v : V) (c : Context Q S E)

theorem merge (gs : List (Expr Q)) :
    casesOf host k miss (copies gs v ++ rest) c =
      choose (eval host (anyGuard gs) c) (k v) (casesOf host k miss rest) := by
  induction gs generalizing c with
  | nil => rfl
  | cons g gs ih =>
    change choose (eval host g c) (k v) (casesOf host k miss (copies gs v ++ rest)) =
      choose (choose (eval host g c) (give true) (eval host (anyGuard gs)))
        (k v) (casesOf host k miss rest)
    cases eval host g c with
    | mk a next =>
      cases a with
      | ok b =>
        cases b
        · exact ih next
        · rfl
      | fail | blocked => rfl

theorem keepPrefix {left right : List (Expr Q × V)}
    (eq : ∀ s, casesOf host k miss left s = casesOf host k miss right s)
    (prior : List (Expr Q × V)) :
    casesOf host k miss (prior ++ left) c = casesOf host k miss (prior ++ right) c := by
  induction prior generalizing c with
  | nil => exact eq c
  | cons pair prior ih =>
    obtain ⟨g,r⟩ := pair
    rw [List.cons_append,List.cons_append,casesOf,casesOf]
    dsimp only
    cases eval host g c with
    | mk a next =>
      cases a with
      | ok b =>
        cases b
        · exact ih next
        · rfl
      | fail | blocked => rfl

theorem adjacent (prior : List (Expr Q × V)) (gs : List (Expr Q)) :
    casesOf host k miss (prior ++ (copies gs v ++ rest)) c =
      casesOf host k miss (prior ++ (anyGuard gs,v) :: rest) c :=
  keepPrefix host k miss c (fun s => merge host k miss rest v s gs) prior

-- A contiguous run of negated operands may be folded by De Morgan
-- only when each operand remains a subtree under the new conjunction.
theorem deMorgan (gs : List (Expr Q)) :
    eval host (anyGuard (gs.map Expr.neg)) c = eval host (.neg (allGuards gs)) c := by
  induction gs generalizing c with
  | nil => rfl
  | cons g gs ih =>
    rw [List.map_cons,anyGuard,allGuards,eval,eval,eval,eval]
    dsimp only
    cases eval host g c with
    | mk a next =>
      cases a with
      | ok b =>
        cases b
        · rfl
        · exact ih next
      | fail | blocked => rfl

theorem grouped (prior : List (Expr Q × V)) (gs : List (Expr Q)) :
    casesOf host k miss (prior ++ (copies (gs.map Expr.neg) v ++ rest)) c =
      casesOf host k miss (prior ++ (.neg (allGuards gs),v) :: rest) c := by
  apply keepPrefix host k miss c _ prior
  intro s
  rw [merge,deMorgan]
  rfl

-- Equality of all continuations requires the exact observed guard reply.
-- Choosing a continuation that returns that Boolean recovers it.
theorem allObservers (x y : Expr Q) :
    eval host x c = eval host y c ↔
    ∀ yes no : Branch Q S E Bool,
      choose (eval host x c) yes no = choose (eval host y c) yes no := by
  have reveal (r : Reply Q S E Bool) :
      choose r (give true) (give false) = r := by
    obtain ⟨a,s⟩ := r
    cases a with
    | ok b => cases b <;> rfl
    | fail | blocked => rfl
  constructor
  · intro eq yes no; rw [eq]
  · intro h
    exact (reveal _).symm.trans ((h (give true) (give false)).trans (reveal _))

namespace Build

variable {P B I O : Type}

-- One deterministic generation with every dependency fixed.
def generation (step : B → B) (seed : B) : Nat → B
  | 0 => seed
  | n+1 => step (generation step seed n)

theorem stable (step : B → B) (seed : B) (atStep : Nat)
    (fixed : generation step seed (atStep+1) = generation step seed atStep)
    (more : Nat) :
    generation step seed (atStep+more) = generation step seed atStep := by
  induction more with
  | zero => rfl
  | succ n ih =>
    rw [Nat.add_succ,generation,ih]
    exact fixed

-- A compiler is itself a program. Its designated input for program p is
-- job p. The projection extracts the emitted artifact from this response.
-- Source and execution observations may include traces and failures.
structure Tool (P B I O : Type) where
  self : P
  job : P → I
  artifact : O → B
  source : P → I → O
  execute : B → I → O

namespace Tool

variable (t : Tool P B I O)

def reference (p : P) := t.artifact (t.source t.self (t.job p))
def emit (a : B) (p : P) := t.artifact (t.execute a (t.job p))
def next (a : B) := t.emit a t.self

-- The root observation only certifies faithful execution of the compiler
-- definition on build inputs. That definition can have a wrong rule.
def rooted (a : B) := ∀ p, t.execute a (t.job p) = t.source t.self (t.job p)

-- Additional independent obligation on the meaning of *each product*.
def correct := ∀ p i, t.execute (t.reference p) i = t.source p i

theorem followsSource {a : B} (root : t.rooted a) (p : P) :
    t.emit a p = t.reference p :=
  congrArg t.artifact (root p)

theorem nextRoot {a : B} (root : t.rooted a) (checked : t.correct) :
    t.rooted (t.next a) := by
  intro p
  rw [next,t.followsSource root]
  exact checked _ _

theorem descendants {a : B} (root : t.rooted a) (checked : t.correct) (n : Nat) :
    t.rooted (generation t.next a n) := by
  induction n with
  | zero => exact root
  | succ _ ih => exact t.nextRoot ih checked

theorem sameBuild {a : B} (root : t.rooted a) (checked : t.correct) (n : Nat) :
    generation t.next a (n+1) = t.reference t.self :=
  t.followsSource (t.descendants root checked n) _

theorem everyProduct {a : B} (root : t.rooted a) (checked : t.correct)
    (n : Nat) (p : P) (i : I) :
    t.execute (t.emit (generation t.next a n) p) i = t.source p i := by
  rw [t.followsSource (t.descendants root checked n)]
  exact checked p i

-- A sufficient check using representatives. A proof that both semantics
-- factor through the same observation classes is essential for extending
-- agreement on any test suite beyond the tested inputs.
def factors {K : Type} (key : I → K) (f : P → I → O) :=
  ∀ p i j, key i = key j → f p i = f p j

theorem fromRepresentatives {K : Type} (key : I → K) (representative : K → I)
    (cover : ∀ i, key (representative (key i)) = key i)
    (sourceLaw : factors key t.source)
    (artifactLaw : factors key (fun p => t.execute (t.reference p)))
    (tests : ∀ p k, t.execute (t.reference p) (representative k) =
      t.source p (representative k)) : t.correct := by
  intro p i
  exact (artifactLaw p _ _ (cover i)).symm.trans
    ((tests p (key i)).trans (sourceLaw p _ _ (cover i)))

end Tool
end Build

namespace Example

inductive Name where
  | a | b | last

open Name

-- A, B and C stand for ordinary Boolean reads. The counter increments
-- once per requested read, e.g. to model observable work.
def input (final : Status Unit Bool) : Host Name Nat Unit
  | a, n => (.ok true,n+1)
  | b, n => (.ok false,n+1)
  | last, n => (final,n+1)

def start : Context Name Nat Unit := ⟨0,[]⟩

def source (h : Host Name Nat Unit) :=
  casesOf h give (give false)
    [(.neg (.disj (.read a) (.read b)),true),(.neg (.read last),true)] start

def correctTree : Expr Name :=
  .neg (.conj (.disj (.read a) (.read b)) (.read last))

-- Stripping the two outer pairs of !((A || B)) before joining with &&
-- allows the parse !(A || (B && C)) instead of !((A || B) && C).
def stripped : Expr Name :=
  .neg (.disj (.read a) (.conj (.read b) (.read last)))

theorem treeCorrect (h : Host Name Nat Unit) :
    source h = eval h correctTree start := by
  let x : Expr Name := .disj (.read a) (.read b)
  let y : Expr Name := .read last
  have pair :
      source h = choose (eval h correctTree start) (give true) (give false) := by
    change choose (choose (eval h x start) (give false) (give true)) (give true)
        (fun c => choose (eval h (.neg y) c) (give true) (give false)) =
      choose (choose (choose (eval h x start) (eval h y) (give false))
        (give false) (give true)) (give true) (give false)
    cases eval h x start with
    | mk status next =>
      cases status with
      | ok b => cases b <;> rfl
      | fail | blocked => rfl
  rw [pair]
  cases eval h correctTree start with
  | mk status next =>
    cases status with
    | ok b => cases b <;> rfl
    | fail | blocked => rfl

def readOrder (r : Reply Name Nat Unit Bool) := r.2.events.map Event.request

theorem mismatch :
    let h := input (.ok false)
    (source h).1 = .ok true ∧ (eval h stripped start).1 = .ok false ∧
    readOrder (source h) = [a,last] ∧ readOrder (eval h stripped start) = [a] ∧
    (source h).2.state = 2 ∧ (eval h stripped start).2.state = 1 :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

theorem sameAnswerDifferentTrace :
    let h := input (.ok true)
    (source h).1 = (eval h stripped start).1 ∧
    readOrder (source h) ≠ readOrder (eval h stripped start) :=
  ⟨rfl,by intro e; cases e⟩

theorem lostFailure :
    (source (input (.fail ()))).1 = .fail () ∧
    (eval (input (.fail ())) stripped start).1 = .ok false ∧
    (source (input .blocked)).1 = .blocked ∧
    (eval (input .blocked) stripped start).1 = .ok false :=
  ⟨rfl,rfl,rfl,rfl⟩

-- Two source programs and two artifacts. The compiler source really says
-- to emit the stripped guard. The boot binary follows that specification
-- for every build. The guard program has its own independent meaning.
inductive Program where
  | driver | client

inductive Binary where
  | generator | misgrouped

inductive Job where
  | build (p : Program)
  | runGuard (final : Status Unit Bool)

inductive Observation where
  | code (b : Binary)
  | reply (r : Reply Name Nat Unit Bool)
  | unavailable

def compileDefinition : Program → Binary
  | .driver => .generator
  | .client => .misgrouped

def bug : Build.Tool Program Binary Job Observation where
  self := .driver
  job := .build
  artifact
    | .code artifact => artifact
    | _ => .misgrouped
  source
    | .driver, .build p => .code (compileDefinition p)
    | .client, .runGuard v => .reply (source (input v))
    | _, _ => .unavailable
  execute
    | .generator, .build p => .code (compileDefinition p)
    | .misgrouped, .runGuard v => .reply (eval (input v) stripped start)
    | _, _ => .unavailable

theorem badBootstrap :
    bug.rooted .generator ∧
    (∀ n, Build.generation bug.next .generator n = .generator) ∧
    ¬bug.correct := by
  refine ⟨fun _ => rfl,?_,?_⟩
  · intro n
    have stage := Build.stable bug.next .generator 0 rfl n
    rw [Nat.zero_add] at stage
    exact stage
  intro ok
  have h := ok .client (.runGuard (.ok false))
  cases h

theorem everyStageWrong (n : Nat) :
    let call := Job.runGuard (.ok false)
    let compiler := Build.generation bug.next .generator n
    bug.execute (bug.emit compiler .client) call ≠ bug.source .client call := by
  dsimp only
  rw [badBootstrap.2.1 n]
  intro h
  cases h

end Example

#print axioms merge
#print axioms keepPrefix
#print axioms adjacent
#print axioms deMorgan
#print axioms grouped
#print axioms allObservers
#print axioms Build.stable
#print axioms Build.Tool.followsSource
#print axioms Build.Tool.nextRoot
#print axioms Build.Tool.descendants
#print axioms Build.Tool.sameBuild
#print axioms Build.Tool.everyProduct
#print axioms Build.Tool.fromRepresentatives
#print axioms Example.treeCorrect
#print axioms Example.mismatch
#print axioms Example.sameAnswerDifferentTrace
#print axioms Example.lostFailure
#print axioms Example.badBootstrap
#print axioms Example.everyStageWrong

end Lion.Seed
