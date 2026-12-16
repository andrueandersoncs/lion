import Behavior

/- GF.RETRY. The body runner, the observer and all effects of computing
   a template run in the client. A batch is delivered when its update
   commits. Entering a body and asking for its next batch are distinct.
   An error in the runner or the sink can be delivered at either point. -/
namespace Lion.Retry
open Lion.Parity

abbrev Bodies := List Nat
inductive Error where
  | escape
  | typed (code : Nat)
  | defect (code : Nat)
  | protocol
  deriving Repr, DecidableEq

inductive Ask (A : Type) where
  | choose (original : Bodies)
  | allocate (initial : Bool)
  | enter (initial : Bool) (body : Nat)
  | more (initial : Bool) (body : Nat)
  | reset
  | done (answer : A)
  | failed (error : Error)
  deriving Repr, DecidableEq

inductive Reply (X : Type) where
  | selected (bodies : Bodies)
  | batch (rows : List X)
  | ok
  | fault (e : Error)
  deriving Repr, DecidableEq

structure Fold (X S A : Type) where
  initial : S
  add : S → List X → S
  finish : S → A

variable {X S T A : Type}

-- Direct implementation. The first attempt retains the original bodies
-- throughout a traversal. The fallback is outside the catch.
inductive Direct (S A : Type) where
  | select (base : Bodies)
  | new (base : Bodies) (first : Bool) (todo : Bodies)
  | start (base : Bodies) (first : Bool) (b : Nat) (rest : Bodies) (s : S)
  | wait (base : Bodies) (first : Bool) (b : Nat) (rest : Bodies) (s : S)
  | restore (base : Bodies)
  | result (a : A)
  | stop (e : Error)

def directAsk : Direct S A → Ask A
  | .select bs => .choose bs
  | .new _ f _ => .allocate f
  | .start _ f b _ _ => .enter f b
  | .wait _ f b _ _ => .more f b
  | .restore _ => .reset
  | .result a => .done a
  | .stop e => .failed e

def visit (d : Fold X S A) (bs : Bodies) (f : Bool) (s : S) : Bodies → Direct S A
  | [] => .result (d.finish s)
  | b :: tail => .start bs f b tail s

def directError (bs : Bodies) (first : Bool) (e : Error) : Direct S A :=
  match e with
  | .escape => if first then .restore bs else .stop .escape
  | _ => .stop e

def direct (d : Fold X S A) (st : Direct S A) (r : Reply X) : Direct S A :=
  match st, r with
  | .select bs, .selected ps => .new bs true ps
  | .new bs f ps, .ok => visit d bs f d.initial ps
  | .start bs f b tail s, .batch xs => .wait bs f b tail (d.add s xs)
  | .wait bs f b tail s, .batch xs => .wait bs f b tail (d.add s xs)
  | .start bs f _ tail s, .ok => visit d bs f s tail
  | .wait bs f _ tail s, .ok => visit d bs f s tail
  | .start bs f _ _ _, .fault e => directError bs f e
  | .wait bs f _ _ _, .fault e => directError bs f e
  | .restore bs, .ok => .new bs false bs
  | _, .fault e => .stop e
  | _, _ => .stop .protocol

-- Compiled implementation. Keep a recovery continuation only while
-- relevant. There is one instruction for handling rows at either point.
inductive Code (T A : Type) where
  | init (bs : Bodies)
  | fresh (recover : Option Bodies) (todo : Bodies)
  | read (recover : Option Bodies) (started : Bool) (b : Nat) (tail : Bodies) (s : T)
  | clear (bs : Bodies)
  | exit (a : A)
  | abort (e : Error)

def ask : Code T A → Ask A
  | .init bs => .choose bs
  | .fresh k _ => .allocate k.isSome
  | .read k started b _ _ =>
    if started then .more k.isSome b else .enter k.isSome b
  | .clear _ => .reset
  | .exit a => .done a
  | .abort e => .failed e

def next (d : Fold X T A) (k : Option Bodies) (s : T) : Bodies → Code T A
  | b :: tail => .read k false b tail s
  | [] => .exit (d.finish s)

def rescue (k : Option Bodies) (e : Error) : Code T A :=
  match k, e with
  | some base, .escape => .clear base
  | _, _ => .abort e

def step (d : Fold X T A) (st : Code T A) (r : Reply X) : Code T A :=
  match st, r with
  | .init bs, .selected ps => .fresh (some bs) ps
  | .fresh k ps, .ok => next d k d.initial ps
  | .read k _ b tail s, .batch xs => .read k true b tail (d.add s xs)
  | .read k _ _ tail s, .ok => next d k s tail
  | .read k _ _ _ _, .fault e => rescue k e
  | .clear bs, .ok => .fresh none bs
  | _, .fault e => .abort e
  | _, _ => .abort .protocol

def undo (bs : Bodies) : Bool → Option Bodies
  | true => some bs
  | false => none

def pack (p : S → T) : Direct S A → Code T A
  | .select bs => .init bs
  | .new bs f ts => .fresh (undo bs f) ts
  | .start bs f b tl s => .read (undo bs f) false b tl (p s)
  | .wait bs f b tl s => .read (undo bs f) true b tl (p s)
  | .restore bs => .clear bs
  | .result a => .exit a
  | .stop e => .abort e

structure Preserves (left : Fold X S A) (right : Fold X T A) (p : S → T) : Prop where
  fresh : p left.initial = right.initial
  update : ∀ s xs, p (left.add s xs) = right.add (p s) xs
  out : ∀ s, left.finish s = right.finish (p s)

variable {l : Fold X S A} {r : Fold X T A} {p : S → T}

theorem visible (p : S → T) (s : Direct S A) :
    directAsk s = ask (pack p s) := by
  cases s <;> first | rfl | cases ‹Bool› <;> rfl

theorem body (ok : Preserves l r p) (bs : Bodies) (f : Bool) (s : S) (tail : Bodies) :
    pack p (visit l bs f s tail) = next r (undo bs f) (p s) tail := by
  cases tail with
  | nil => exact congrArg Code.exit (ok.out s)
  | cons => rfl

theorem handling (p : S → T) (bs : Bodies) (f : Bool) (e : Error) :
    pack (A := A) p (directError bs f e) = rescue (undo bs f) e := by
  cases f <;> cases e <;> rfl

theorem reply (ok : Preserves l r p) (s : Direct S A) (i : Reply X) :
    pack p (direct l s i) = step r (pack p s) i := by
  cases s <;> cases i <;> first
    | rfl
    | apply handling
    | apply body ok
    | exact (body ok _ _ l.initial _).trans
        (congrArg (fun q => next r _ q _) ok.fresh)
    | exact congrArg (fun q => Code.read _ true _ _ q) (ok.update _ _)
-- An arbitrary client chooses the next visible event, host state,
-- and one edit to the stack. It may reenter before delivering a reply.
-- Every tick and host event is matched one for one, even after failure.
inductive Edit (X : Type) where
  | idle
  | push (base : Bodies)
  | pop
  | send (response : Reply X)

structure Program (X S A : Type) where
  start : Bodies → S
  observe : S → Ask A
  feed : S → Reply X → S

def source (d : Fold X S A) : Program X (Direct S A) A :=
  ⟨Direct.select, directAsk, direct d⟩

def target (d : Fold X T A) : Program X (Code T A) A :=
  ⟨Code.init, ask, step d⟩

structure MapTo (d : Program X S A) (e : Program X T A) (f : S → T) : Prop where
  beginAt : ∀ bs, f (d.start bs) = e.start bs
  view : ∀ s, d.observe s = e.observe (f s)
  moves : ∀ s i, f (d.feed s i) = e.feed (f s) i

theorem compile (ok : Preserves l r p) : MapTo (source l) (target r) (pack p) :=
  ⟨fun _ => rfl, visible _, reply ok⟩

variable {d : Program X S A} {e : Program X T A} {f : S → T}

def act (m : Program X S A) (xs : List S) : Edit X → List S
  | .idle => xs
  | .push bs => m.start bs :: xs
  | .pop => xs.tail
  | .send i => match xs with
    | [] => []
    | a :: rest => m.feed a i :: rest

theorem stack (ok : MapTo d e f) (xs : List S) (i : Edit X) :
    (act d xs i).map f = act e (xs.map f) i := by
  cases i <;> cases xs <;> first
    | rfl
    | exact congrArg (fun q => q :: _) (ok.beginAt _)
    | exact congrArg (fun q => q :: _) (ok.moves _ _)

private theorem both {U V Z : Type} (g : U → V → Z) {x y : U} {a b : V}
    (h : x = y) (k : a = b) : g x a = g y b := by
  cases h
  cases k
  rfl

theorem displayed (ok : MapTo d e f) (xs : List S) :
    xs.map d.observe = (xs.map f).map e.observe := by
  induction xs with
  | nil => rfl
  | cons s tail ih => exact both List.cons (ok.view s) ih

variable {I : Interface} {W : Type}

structure Caller (I : Interface) (W X A : Type) where
  init : W
  view : W → List (Ask A) → I.View
  stop : W → List (Ask A) → Result I → Prop
  issue : W → List (Ask A) → Event I → Edit X → W → Prop
  total : ∀ w vs, (∃ r, stop w vs r) ∨ ∃ a u v, issue w vs a u v

def together (m : Program X S A) (c : Caller I W X A) : Machine I (W × List S) where
  view s := c.view s.1 (s.2.map m.observe)
  stop s := c.stop s.1 (s.2.map m.observe)
  step s k t := ∃ i, c.issue s.1 (s.2.map m.observe) k i t.1 ∧ t.2 = act m s.2 i
  progress s := by
    rcases c.total s.1 (s.2.map m.observe) with h | ⟨a,u,v,g⟩
    · exact .inl h
    · exact .inr ⟨a,(v, act m s.2 u), u,g,rfl⟩

def rel (f : S → T) (s : W × List S) (t : W × List T) :=
  s.1 = t.1 ∧ s.2.map f = t.2

theorem link (ok : MapTo d e f) (c : Caller I W X A) :
    Bisim (together d c) (together e c) (rel f) := by
  have shown {s : W × List S} {t : W × List T} (h : rel f s t) :
      s.2.map d.observe = t.2.map e.observe :=
    (displayed ok s.2).trans (congrArg (List.map e.observe) h.2)
  constructor
  · constructor
    · intro s t h
      exact both c.view h.1 (shown h)
    · intro s t r h hit
      change c.stop s.1 (s.2.map d.observe) r at hit
      rw [h.1, shown h] at hit
      exact hit
    · rintro s t a u h ⟨i,call,update⟩
      rw [h.1, shown h] at call
      refine ⟨(u.1,act e t.2 i), ⟨i,call,rfl⟩, rfl, ?_⟩
      exact (congrArg (List.map f) update).trans
        ((stack ok s.2 i).trans (congrArg (fun x => act e x i) h.2))
  · constructor
    · intro t s h
      exact both c.view h.1.symm (shown h).symm
    · intro t s r h hit
      change c.stop t.1 (t.2.map e.observe) r at hit
      rw [← h.1, ← shown h] at hit
      exact hit
    · rintro t s a v h ⟨i,call,update⟩
      rw [← h.1, ← shown h] at call
      exact ⟨(v.1,act d s.2 i), ⟨i,call,rfl⟩, rfl,
        (stack ok s.2 i).trans
          ((congrArg (fun x => act e x i) h.2).trans update.symm)⟩

theorem everyCaller (ok : MapTo d e f) :
    ∀ c : Caller I W X A,
    Equivalent (together d c) (c.init,[]) (together e c) (c.init,[]) :=
  contextual (together d) (together e)
    (fun c => (c.init,[])) (fun c => (c.init,[]))
    (fun c => ⟨rel f, link ok c, rfl,rfl⟩)

theorem preserved (ok : Preserves l r p) (c : Caller I W X A) :
    Equivalent (together (source l) c) (c.init,[])
      (together (target r) c) (c.init,[]) :=
  everyCaller (compile ok) c

theorem tests (ok : Preserves l r p) (c : Caller I W X A) (q : Test I) :
    (may (together (source l) c) (c.init,[]) q ↔
      may (together (target r) c) (c.init,[]) q) ∧
    (must (together (source l) c) (c.init,[]) q ↔
      must (together (target r) c) (c.init,[]) q) :=
  (preserved ok c).tests q
-- Derive a private summary from the answers required after each suffix.
-- This works for ordered, non-idempotent answers too.
def consume (d : Fold X S A) (s : S) : List (List X) → S
  | [] => s
  | xs :: tail => consume d (d.add s xs) tail

def future (d : Fold X S A) (s : S) (suffix : List (List X)) : A :=
  d.finish (consume d s suffix)

theorem sufficient (ok : Preserves l r p) (s : S) (suffix : List (List X)) :
    future l s suffix = future r (p s) suffix := by
  induction suffix generalizing s with
  | nil => exact ok.out s
  | cons xs tail ih =>
    change future l (l.add s xs) tail = future r (r.add (p s) xs) tail
    rw [← ok.update]
    exact ih _

theorem necessary (ok : Preserves l r p) (s t : S) (same : p s = p t) :
    ∀ suffix, future l s suffix = future l t suffix := by
  intro xs
  rw [sufficient ok s, sufficient ok t, same]

def count : Fold X Nat Bool :=
  ⟨0, fun n xs => n + xs.length, fun n => decide (n > 0)⟩

def bit : Fold X Bool Bool :=
  ⟨false, fun old xs => decide (xs.length > 0) || old, id⟩

def positive (n : Nat) : Bool := decide (n > 0)

theorem hit : Preserves (count (X := X)) bit positive := by
  refine ⟨rfl, ?_, fun _ => rfl⟩
  intro n xs
  cases xs with
  | nil => cases n <;> rfl
  | cons x rest =>
    change decide (0 < (n + rest.length).succ) =
      (decide (0 < rest.length.succ) || positive n)
    rw [decide_eq_true (Nat.zero_lt_succ (n + rest.length)),
        decide_eq_true (Nat.zero_lt_succ rest.length)]
    rfl

theorem truth (c : Caller I W X Bool) :
    Equivalent (together (source count) c) (c.init,[])
      (together (target bit) c) (c.init,[]) :=
  preserved hit c

theorem anySummary {d : Fold X T Bool} {project : Nat → T}
    (ok : Preserves count d project) (s t : Nat) (h : project s = project t) :
    positive s = positive t := necessary ok s t h []

theorem exactBit (s t : Nat) :
    positive s = positive t ↔
      ∀ suffix : List (List X), future count s suffix = future count t suffix :=
  ⟨necessary hit s t, fun h => h []⟩

theorem minimal {d : Fold X T Bool} {project : Nat → T}
    (ok : Preserves count d project) : project 0 ≠ project 1 := by
  intro h
  have bad := anySummary ok _ _ h
  contradiction

-- A different question can require every occurrence. Another can
-- identify answers with the same projected key.
theorem unchanged (d : Fold X S A) : Preserves d d id :=
  ⟨rfl, fun _ _ => rfl, fun _ => rfl⟩

theorem arbitraryRows (d : Fold X S A) (c : Caller I W X A) :
    Equivalent (together (source d) c) (c.init,[])
      (together (target d) c) (c.init,[]) :=
  preserved (unchanged d) c

def listing : Fold Nat (List Nat) (List Nat) :=
  ⟨[], fun s xs => s ++ xs, id⟩

theorem keepAll {d : Fold Nat T (List Nat)} {project : List Nat → T}
    (ok : Preserves listing d project) : ∀ s t, project s = project t → s = t :=
  fun s t h => necessary ok s t h []

-- Concrete controls for the executable representation.
abbrev Trial := Code Bool Bool
abbrev Input := Reply Nat
def run (xs : List Input) : Trial :=
  xs.foldl (step bit) (.init [3])

def firstEvents : List Input := [.selected [2], .ok, .batch [12]]

def escaped : List Input := firstEvents ++ [.fault .escape]

theorem stillReading : ask (run firstEvents) = .more true 2 := rfl

theorem resetBeforeRepeat : ask (run escaped) = .reset := rfl

theorem fallback : ask (run (escaped ++ [.ok, .ok])) = .enter false 3 := rfl

theorem freshAnswer : ask (run (escaped ++ [.ok, .ok, .ok])) = .done false := rfl

theorem rejectedAgain :
    ask (run (escaped ++ [.ok, .ok, .fault .escape])) = .failed .escape := rfl

theorem faultAfterHit :
    ask (run (firstEvents ++ [.fault (.typed 0)])) = .failed (.typed 0) := rfl

theorem resetFault :
    ask (run (escaped ++ [.fault (.defect 1)])) = .failed (.defect 1) := rfl

#print axioms visible
#print axioms body
#print axioms handling
#print axioms reply
#print axioms compile
#print axioms stack
#print axioms displayed
#print axioms link
#print axioms everyCaller
#print axioms preserved
#print axioms tests
#print axioms sufficient
#print axioms necessary
#print axioms hit
#print axioms truth
#print axioms anySummary
#print axioms exactBit
#print axioms minimal
#print axioms unchanged
#print axioms arbitraryRows
#print axioms keepAll
#print axioms stillReading
#print axioms resetBeforeRepeat
#print axioms fallback
#print axioms freshAnswer
#print axioms rejectedAgain
#print axioms faultAfterHit
#print axioms resetFault
end Lion.Retry
