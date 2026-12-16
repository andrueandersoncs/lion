import Share

/- GF.BRANCH. After parsing, each guard is a resolved, binder-free
   template. Each body is an opaque caller-owned statement with its
   lexical bindings and jump targets intact. State may contain an ordered
   trace as well as mutable cells. Neither a function nor an exception
   handler is introduced around an arm. This does not prove parsing,
   token boundaries, source positions or host stack transparency. -/
namespace Lion.Branch

variable {S A B C G H I R V E J : Type}

inductive Mode where
  | may | must

-- State-dependent choices, including empty answer sets. Recording
-- suspension as a reply is distinct from a blocked request.
inductive Flow (S A : Type) : Type 1 where
  | done (a : A)
  | ask {X : Type} (step : S → X → S → Prop) (next : X → Flow S A)

def observe (m : Mode) (q : S → A → Prop) : Flow S A → S → Prop
  | .done a, s => q s a
  | .ask step next, s =>
    (∃ x t, step s x t ∧ observe m q (next x) t) ∧
    (m = Mode.must → ∀ x t, step s x t → observe m q (next x) t)

def bind : Flow S A → (A → Flow S B) → Flow S B
  | .done a, k => k a
  | .ask step next, k => .ask step fun x => bind (next x) k

def Same (p q : Flow S A) := ∀ m test s, observe m test p s ↔ observe m test q s

theorem Same.refl (p : Flow S A) : Same p p := fun _ _ _ => Iff.rfl

theorem guarantee (p : Flow S A) (q : S → A → Prop) (s : S) :
    observe .must q p s → observe .may q p s := by
  induction p generalizing s with
  | done => exact id
  | ask _ _ ih =>
    rintro ⟨⟨x,t,step,pass⟩,_⟩
    exact ⟨⟨x,t,step,ih x t pass⟩, fun mode => by cases mode⟩

theorem monotone {p q : S → A → Prop} (imp : ∀ s a, p s a → q s a)
    (m : Mode) (f : Flow S A) (s : S) : observe m p f s → observe m q f s := by
  induction f generalizing s with
  | done a => exact imp s a
  | ask _ _ ih =>
    rintro ⟨⟨x,t,step,pass⟩,all⟩
    exact ⟨⟨x,t,step,ih x t pass⟩, fun mode y u edge => ih y u (all mode y u edge)⟩

-- Pull a question through a continuation before testing its source.
theorem sequence (p : Flow S A) (k : A → Flow S B) (m : Mode)
    (q : S → B → Prop) (s : S) :
    observe m q (bind p k) s ↔ observe m (fun t a => observe m q (k a) t) p s := by
  induction p generalizing s with
  | done => exact Iff.rfl
  | ask _ _ ih =>
    constructor
    · rintro ⟨⟨x,t,step,pass⟩,all⟩
      exact ⟨⟨x,t,step,(ih x t).mp pass⟩, fun mode y u edge => (ih y u).mp (all mode y u edge)⟩
    · rintro ⟨⟨x,t,step,pass⟩,all⟩
      exact ⟨⟨x,t,step,(ih x t).mpr pass⟩, fun mode y u edge => (ih y u).mpr (all mode y u edge)⟩

theorem Same.bind {a b : Flow S A} {f g : A → Flow S B} (base : Same a b)
    (next : ∀ x, Same (f x) (g x)) : Same (bind a f) (bind b g) := by
  intro m q s
  refine (sequence a f m q s).trans ?_
  refine (base m _ s).trans (Iff.trans ?_ (sequence b g m q s).symm)
  exact ⟨monotone (fun t x => (next x m q t).mp) m _ s,
    monotone (fun t x => (next x m q t).mpr) m _ s⟩

inductive Exit (V E J : Type) where
  | normal
  | returned (value : V)
  | broken (label : J)
  | continued (label : J)
  | thrown (error : E)
  | suspended

abbrev Body (S V E J : Type) := Flow S (Exit V E J)
abbrev Guard (S V E : Type) := Flow S (Share.Reply V E)

-- Only fallthrough runs the following statement. Nonlocal exits
-- propagate unchanged, including the original destination label.
def follow (rest : Body S V E J) : Exit V E J → Body S V E J
  | .normal => rest
  | exit => .done exit

def after (p rest : Body S V E J) := bind p (follow rest)

def choose (truth : V → Bool) (yes : Body S V E J) (no : Option (Body S V E J)) :
    Share.Reply V E → Body S V E J
  | .value v => if truth v then yes else no.getD (.done .normal)
  | .raised e => .done (.thrown e)
  | .pending => .done .suspended

def branch (truth : V → Bool) (guard : Guard S V E)
    (yes : Body S V E J) (no : Option (Body S V E J)) :=
  bind guard (choose truth yes no)

-- Independent specification of the expanded conditional at each
-- guard reply and its resulting state, with no wrapper continuation.
def required (truth : V → Bool) (yes : Body S V E J) (no : Option (Body S V E J))
    (m : Mode) (q : S → Exit V E J → Prop) (t : S) : Share.Reply V E → Prop
  | .value v => if truth v then observe m q yes t else
    match no with
    | none => q t .normal
    | some other => observe m q other t
  | .raised e => q t (.thrown e)
  | .pending => q t .suspended

theorem conditional (truth : V → Bool) (guard : Guard S V E)
    (yes : Body S V E J) (no : Option (Body S V E J))
    (m : Mode) (q : S → Exit V E J → Prop) (s : S) :
    observe m q (branch truth guard yes no) s ↔
    observe m (required truth yes no m q) guard s := by
  have point (t : S) (r : Share.Reply V E) :
      observe m q (choose truth yes no r) t ↔ required truth yes no m q t r := by
    cases r with
    | value v =>
      dsimp only [choose, required]
      cases truth v <;> cases no <;> exact Iff.rfl
    | raised | pending => exact Iff.rfl
  refine (sequence guard (choose truth yes no) m q s).trans ?_
  exact ⟨monotone (fun t r => (point t r).mp) m _ s,
    monotone (fun t r => (point t r).mpr) m _ s⟩

theorem branchSame {g h : Guard S V E} {a b : Body S V E J}
    {c d : Option (Body S V E J)} (truth : V → Bool)
    (guard : Same g h) (yes : Same a b)
    (no : Same (c.getD (.done .normal)) (d.getD (.done .normal))) :
    Same (branch truth g a c) (branch truth h b d) := by
  apply guard.bind
  intro reply
  cases reply with
  | value v =>
    dsimp only [choose]
    cases truth v
    · exact no
    · exact yes
  | raised | pending => exact Same.refl _

theorem afterSame {p q a b : Body S V E J} (head : Same p q) (tail : Same a b) :
    Same (after p a) (after q b) := by
  apply head.bind
  intro e
  cases e with
  | normal => exact tail
  | returned | broken | continued | thrown | suspended => exact Same.refl _

-- A syntax tree with explicit else attachment. A leaf can be an entire
-- statement in its lexical environment. Branching creates no delimiter.
inductive Stmt (G B : Type) where
  | body (b : B)
  | seq (left right : Stmt G B)
  | one (g : G) (yes : Stmt G B)
  | two (g : G) (yes no : Stmt G B)

def lower (f : G → H) : Stmt G B → Stmt H B
  | .body b => .body b
  | .seq a b => .seq (lower f a) (lower f b)
  | .one g a => .one (f g) (lower f a)
  | .two g a b => .two (f g) (lower f a) (lower f b)

-- Erase only guards. Equality here retains the entire remaining syntax,
-- including both bodies, every destination and any dangling else.
theorem skeleton (f : G → H) (p : Stmt G B) :
    lower (fun _ => ()) (lower f p) = lower (fun _ => ()) p := by
  induction p with
  | body => rfl
  | seq _ _ left right | two _ _ _ left right =>
    rw [lower, lower, lower, left, right]
  | one _ _ ih =>
    rw [lower, lower, lower, ih]

def run (truth : V → Bool) (test : G → Guard S V E) (act : B → Body S V E J) :
    Stmt G B → Body S V E J
  | .body b => act b
  | .seq a b => after (run truth test act a) (run truth test act b)
  | .one g a => branch truth (test g) (run truth test act a) none
  | .two g a b => branch truth (test g) (run truth test act a) (some (run truth test act b))

theorem compose (f : G → H) (truth : V → Bool) (test : G → Guard S V E)
    (expanded : H → Guard S V E) (act : B → Body S V E J)
    (agrees : ∀ g, Same (test g) (expanded (f g))) (p : Stmt G B) :
    Same (run truth test act p) (run truth expanded act (lower f p)) := by
  induction p with
  | body => exact Same.refl _
  | seq _ _ left right => exact afterSame left right
  | one g _ yes =>
    rw [run, lower, run]
    exact branchSame truth (agrees g) yes (Same.refl _)
  | two g _ _ yes no =>
    rw [run, lower, run]
    exact branchSame truth (agrees g) yes no

-- A deterministic effect is one permitted transition. It may change
-- state even when it raises an exception or suspends.
def perform (action : S → S × A) : Flow S A :=
  .ask (fun s a t => action s = (t,a)) .done

theorem performAt (action : S → S × A) (m : Mode) (q : S → A → Prop) (s : S) :
    observe m q (perform action) s ↔ q (action s).1 (action s).2 := by
  constructor
  · rintro ⟨⟨a,t,eq,ok⟩,_⟩
    rw [eq]
    exact ok
  · intro ok
    refine ⟨⟨_,_,rfl,ok⟩, ?_⟩
    intro _ a t eq
    rw [eq] at ok
    exact ok

-- Actual GF.SHARE guard application versus in-place substitution.
-- Both the operands and the body interpreter close over the caller.
theorem named (machine : Share.Machine R S V E) (read : I → Share.Thunk S V E)
    (act : B → Body S V E J) (p : Stmt (Share.Program I R) B) :
    Same (run machine.truth (fun g => perform (Share.run machine read g)) act p)
      (run machine.truth (fun e => perform (Share.eval machine read e)) act
        (lower Share.recover p)) := by
  apply compose
  intro g m q s
  refine (performAt (Share.run machine read g) m q s).trans ?_
  refine Iff.trans ?_ (performAt (Share.eval machine read (Share.recover g)) m q s).symm
  rw [Share.sharing]

theorem escapes (exit : Exit V E J) (jump : exit ≠ .normal) (rest : Body S V E J) :
    after (.done exit) rest = .done exit := by
  cases exit with
  | normal => exact False.elim (jump rfl)
  | returned | broken | continued | thrown | suspended => rfl

namespace Controls
abbrev End := Exit Bool Unit Nat
abbrev Action := Body Unit Bool Unit Nat

def blocked : Action := .ask (fun (_ : Unit) (_ : Unit) _ => False) (fun _ => .done .normal)
def either : Guard Unit Bool Unit :=
  .ask (fun (_ : Unit) (_ : Bool) _ => True) fun b => .done (.value b)
def split := branch id either (.done .normal) (some blocked)

-- A single successful path survives ordinary relational composition
-- even when another answer blocks. It cannot establish a guarantee.
theorem nonvacuous :
    observe .may (fun _ _ => True) split () ∧
    ¬observe .must (fun _ _ => True) split () ∧
    ¬observe .may (fun _ _ => True) blocked () := by
  refine ⟨⟨⟨true,(),trivial,trivial⟩, fun e => by cases e⟩, ?_, ?_⟩
  · intro all
    have hit : observe .must (fun _ _ => True) blocked () := all.2 rfl false () trivial
    obtain ⟨_,_,impossible,_⟩ := hit.1
    exact impossible
  · rintro ⟨⟨_,_,impossible,_⟩,_⟩
    exact impossible

-- An absent else falls through. An exception or suspension bypasses
-- both arms, and suspension need not count as successful completion.
theorem exits :
    branch id (.done (.value false)) blocked none = .done .normal ∧
    branch id (.done (.raised ())) blocked (some blocked) = .done (.thrown ()) ∧
    branch id (.done .pending) blocked (some blocked) = .done .suspended ∧
    ¬observe .must (fun _ e => e ≠ .suspended)
      (branch id (.done .pending) blocked none) () :=
  ⟨rfl,rfl,rfl,fun h => h rfl⟩

-- A function boundary that consumes a return would allow the following
-- statement to execute. The caller can detect that difference.
def catchReturn : End → Action
  | .returned _ => .done .normal
  | e => .done e

def jumping : Action := branch id (.done (.value true)) (.done (.returned true)) none

theorem delimiter :
    let rest : Action := .done (.broken 7)
    after jumping rest = .done (.returned true) ∧
    after (bind jumping catchReturn) rest = .done (.broken 7) ∧
    ¬Same (after jumping rest) (after (bind jumping catchReturn) rest) := by
  refine ⟨rfl,rfl,?_⟩
  intro eq
  have impossible : Exit.broken 7 = (Exit.returned true : End) :=
    (eq .may (fun _ e => e = .returned true) ()).mp rfl
  cases impossible

def execute := run (S := Unit) (V := Bool) (E := Unit) (J := Nat)
  id (fun b => .done (.value b)) (fun e : End => .done e)

-- A delimiter around the inner branch can move the same else body
-- from the inner test to the outer one. Both trees have the same leaves.
def inner := Stmt.one false (.two true (.body (Exit.continued 5 : End)) (.body (.broken 7)))
def outer := Stmt.two false (.one true (.body (Exit.continued 5 : End))) (.body (.broken 7))

theorem attachment :
    execute inner = .done .normal ∧ execute outer = .done (.broken 7) ∧
    ¬Same (execute inner) (execute outer) := by
  refine ⟨rfl,rfl,?_⟩
  intro eq
  have impossible : Exit.broken 7 = (Exit.normal : End) :=
    (eq .must (fun _ e => e = .normal) ()).mp rfl
  cases impossible

-- Equality is symmetric, but obtaining its operands is observable.
-- State is the reverse read log. With either order the same else is
-- taken and the same continue target is seen.
def machine : Share.Machine Unit (List Bool) Bool Unit where
  truth := id
  present _ := true
  bit := id
  compare _ x y s := (s,.value (x == y))

def logRead (b : Bool) : Share.Thunk (List Bool) Bool Unit :=
  fun s => (b :: s,.value b)

def ordered (a b : Bool) : Body (List Bool) Bool Unit Nat :=
  let guard := Share.eval machine logRead (.test () (.hole a) (.hole b))
  branch id (perform guard) (.done (.returned true)) (some (.done (.continued 5)))

theorem readOrder (a b : Bool) (diff : a ≠ b) (m : Mode)
    (q : List Bool → End → Prop) (s : List Bool) :
    observe m q (ordered a b) s ↔ q (b :: a :: s) (.continued 5) := by
  unfold ordered
  refine (conditional _ _ _ _ _ _ _).trans ?_
  refine (performAt _ _ _ _).trans ?_
  cases a <;> cases b
  · exact False.elim (diff rfl)
  · exact Iff.rfl
  · exact Iff.rfl
  · exact False.elim (diff rfl)

theorem rightToLeft : ¬Same (ordered true false) (ordered false true) := by
  intro eq
  let q : List Bool → End → Prop := fun s _ => s = [false,true]
  have normal := (readOrder true false (fun e => by cases e) .may q []).mpr rfl
  have impossible : [true,false] = [false,true] :=
    (readOrder false true (fun e => by cases e) .may q []).mp ((eq .may q []).mp normal)
  cases impossible

end Controls

#print axioms Same.refl
#print axioms guarantee
#print axioms monotone
#print axioms sequence
#print axioms Same.bind
#print axioms conditional
#print axioms branchSame
#print axioms afterSame
#print axioms skeleton
#print axioms compose
#print axioms performAt
#print axioms named
#print axioms escapes
#print axioms Controls.nonvacuous
#print axioms Controls.exits
#print axioms Controls.delimiter
#print axioms Controls.attachment
#print axioms Controls.readOrder
#print axioms Controls.rightToLeft

end Lion.Branch
