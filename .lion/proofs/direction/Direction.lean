import Std

/- GF.DIRECTION. Recovering a set of permissions from readiness observations.
   This concerns the three ordinary binary forms in logic/compile.ts. Input
   summaries assume total, consistent replies to each probe. A positive test
   for scheduling does not establish runtime success or solver eligibility. -/
namespace Lion.Direction

-- A mode can consume or produce any number of arguments. The input type
-- may restrict observations to those reachable under a particular contract.
structure Menu (X M : Type) where
  test : X → Prop
  fire : X → M → Prop

namespace Menu
variable {X M : Type} (d : Menu X M)

def ready (allow : M → Prop) (x : X) :=
  d.test x ∨ ∃ m, allow m ∧ d.fire x m

def isolates (m : M) (x : X) :=
  ¬d.test x ∧ d.fire x m ∧ ∀ t, d.fire x t → t = m

def separable := ∀ m, ∃ x, d.isolates m x

theorem observe {x : X} {m : M} (probe : d.isolates m x) (allow : M → Prop) :
    d.ready allow x ↔ allow m := by
  constructor
  · rintro (yes | ⟨t,on,fires⟩)
    · exact False.elim (probe.1 yes)
    · exact (probe.2.2 t fires) ▸ on
  · exact fun on => .inr ⟨m,on,probe.2.1⟩

-- A direction has an isolated input exactly when even its deletion from
-- the largest menu can be detected. A duplicate cannot be recovered.
theorem deleteTest [DecidableEq M] (m : M) (x : X) :
    d.isolates m x ↔ d.ready (fun _ => True) x ∧ ¬d.ready (fun t => t ≠ m) x := by
  constructor
  · intro probe
    exact ⟨(d.observe probe _).mpr True.intro,
           fun e => (d.observe probe _).mp e rfl⟩
  · rintro ⟨on,off⟩
    have unique (t : M) (fires : d.fire x t) : t = m := by
      by_cases e : t = m
      · exact e
      · exact False.elim (off (.inr ⟨t,e,fires⟩))
    refine ⟨fun h => off (.inl h),?_,unique⟩
    rcases on with yes | ⟨t,_,fires⟩
    · exact False.elim (off (.inl yes))
    · exact (unique t fires) ▸ fires

theorem discrimination [DecidableEq M] :
    d.separable ↔ ∀ p q : M → Prop, (∃ m, p m ∧ ¬q m) →
      ∃ x, d.ready p x ∧ ¬d.ready q x := by
  constructor
  · rintro ok p q ⟨m,yes,no⟩
    obtain ⟨x,w⟩ := ok m
    exact ⟨x,(d.observe w p).mpr yes,fun e => no ((d.observe w q).mp e)⟩
  · intro separate m
    obtain ⟨x,h⟩ := separate (fun _ => True) (fun t => t ≠ m)
      ⟨m,True.intro,fun ne => ne rfl⟩
    exact ⟨x,(d.deleteTest m x).mpr h⟩

theorem reconstruct (ok : d.separable) {p q : M → Prop} :
    (∀ x, d.ready p x ↔ d.ready q x) ↔ ∀ m, p m ↔ q m := by
  constructor
  · intro identical m
    obtain ⟨x,w⟩ := ok m
    exact (d.observe w p).symm.trans ((identical x).trans (d.observe w q))
  · intro same x
    constructor
    · rintro (yes | ⟨m,a,b⟩)
      · exact .inl yes
      · exact .inr ⟨m,(same m).mp a,b⟩
    · rintro (yes | ⟨m,a,b⟩)
      · exact .inl yes
      · exact .inr ⟨m,(same m).mpr a,b⟩

end Menu

inductive Form where
  | equal | member | fits
  deriving DecidableEq

inductive Side where
  | first | second
  deriving DecidableEq

-- Coordinates are form and TARGET. The opposite argument is the source.
abbrev Mode := Form × Side

def allowed : Mode → Bool
  | (.member,.second) => false
  | _ => true

inductive Schema where
  | logic (hasVariables : Bool)
  | concrete (unlisted : Bool)

structure Input where
  form : Form
  left : Bool
  right : Bool
  freeLeft : Bool
  freeRight : Bool
  freeSchema : Bool
  leftIsVariable : Bool
  schema : Schema

def gate (x : Input) : Bool :=
  match x.schema with
  | .logic hasVars => hasVars || !x.leftIsVariable
  | .concrete unlisted => !unlisted

-- Direct Boolean equations, with the separate schema-pattern free probe.
def compiler (x : Input) : Bool :=
  match x.form with
  | .equal => (x.left || x.freeLeft) && (x.right || x.freeRight) && (x.left || x.right)
  | .member => x.right && (x.freeLeft || x.left)
  | .fits => if x.left then x.freeSchema || x.right
             else x.freeLeft && x.right && gate x

def canProduce (x : Input) : Side → Bool
  | .first => x.right && x.freeLeft && (if x.form = .fits then gate x else true)
  | .second => x.left && (if x.form = .fits then x.freeSchema else x.freeRight)

def generated (permit : Mode → Bool) (x : Input) :=
  (x.left && x.right) ||
    (permit (x.form,.first) && canProduce x .first) ||
    (permit (x.form,.second) && canProduce x .second)

theorem readiness (x : Input) : compiler x = generated allowed x := by
  obtain ⟨op,l,r,a,b,s,v,t⟩ := x
  cases op <;> cases l <;> cases r <;> cases a <;> cases b <;> cases s <;> first | rfl | exact (Bool.or_false _).symm

def directions : Menu Input Mode where
  test x := (x.left && x.right) = true
  fire x m := m.1 = x.form ∧ canProduce x m.2 = true

private theorem disj {a b : Bool} : (a || b) = true ↔ a = true ∨ b = true := by
  cases a
  · exact ⟨fun h => .inr h,fun h => h.elim (fun e => Bool.noConfusion e) id⟩
  · exact ⟨fun _ => .inl rfl,fun _ => rfl⟩

private theorem conj {a b : Bool} : (a && b) = true ↔ a = true ∧ b = true := by
  cases a
  · exact ⟨fun h => Bool.noConfusion h,fun h => h.1⟩
  · exact ⟨fun h => ⟨rfl,h⟩,fun h => h.2⟩

theorem projection (p : Mode → Bool) (x : Input) :
    generated p x = true ↔ directions.ready (fun m => p m = true) x := by
  constructor
  · intro yes
    rcases disj.mp yes with a | b
    · rcases disj.mp a with t | f
      · exact .inl t
      · exact .inr ⟨(x.form,.first),(conj.mp f).1,rfl,(conj.mp f).2⟩
    · exact .inr ⟨(x.form,.second),(conj.mp b).1,rfl,(conj.mp b).2⟩
  · rintro (t | ⟨⟨op,s⟩,ok,e,can⟩)
    · exact disj.mpr (.inl (disj.mpr (.inl t)))
    · change op = x.form at e
      subst op
      cases s
      · exact disj.mpr (.inl (disj.mpr (.inr (conj.mpr ⟨ok,can⟩))))
      · exact disj.mpr (.inr (conj.mpr ⟨ok,can⟩))

-- One free variable and one known ordinary term. For enumeration take
-- a concrete listed schema. These inputs also identify the forbidden
-- converse of membership. Realizability of front-end terms is external.
def sample : Mode → Input
  | (op,.first) => ⟨op,false,true,true,false,false,true,.concrete false⟩
  | (op,.second) => ⟨op,true,false,false,true,true,false,.logic true⟩

theorem separates (m : Mode) : directions.isolates m (sample m) := by
  obtain ⟨op,s⟩ := m
  refine ⟨?_,⟨?_,?_⟩,?_⟩
  · cases s <;> intro h <;> cases h
  · cases s <;> rfl
  · cases op <;> cases s <;> rfl
  · rintro ⟨other,t⟩ ⟨e,h⟩
    change other = (sample (op,s)).form at e
    subst other
    cases s <;> cases t <;> first | rfl | cases h

theorem reconstruction (p : Mode → Bool) :
    (∀ x, compiler x = generated p x) ↔ ∀ m, allowed m = p m := by
  have point {b c : Bool} (yes : b = true ↔ c = true) : b = c := by
    cases b <;> cases c
    · rfl
    · exact yes.mpr rfl
    · exact (yes.mp rfl).symm
    · rfl
  have eq := directions.reconstruct (fun m => ⟨sample m,separates m⟩)
    (p := fun m => allowed m = true) (q := fun m => p m = true)
  constructor
  · intro same m
    apply point
    apply eq.mp _ m
    intro x
    apply (projection allowed x).symm.trans
    rw [← readiness,same]
    exact projection p x
  · intro same x
    rw [readiness]
    unfold generated
    rw [same,same]

theorem sampleValue (p : Mode → Bool) (m : Mode) : generated p (sample m) = p m := by
  have test := (projection p (sample m)).trans
    (directions.observe (separates m) (fun a => p a = true))
  cases h : p m
  · rw [h] at test
    cases a : generated p (sample m)
    · rfl
    · exact (test.mp a).symm
  · exact test.mpr h

def remove (m t : Mode) := if t = m then false else allowed t

theorem necessary (m : Mode) (on : allowed m = true) :
    compiler (sample m) = true ∧ generated (remove m) (sample m) = false := by
  rw [readiness,sampleValue,sampleValue]
  exact ⟨on,if_pos rfl⟩

theorem fivePermissions :
    allowed (.equal,.first) = true ∧ allowed (.equal,.second) = true ∧
    allowed (.member,.first) = true ∧ allowed (.member,.second) = false ∧
    allowed (.fits,.second) = true ∧ allowed (.fits,.first) = true :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

theorem enumeration :
    let base := sample (.fits,.first)
    compiler base = true ∧
    compiler { base with schema := .concrete true } = false ∧
    compiler { base with schema := .logic false } = false ∧
    compiler { base with schema := .logic true } = true ∧
    compiler { base with schema := .logic false, leftIsVariable := false } = true ∧
    compiler { base with schema := .concrete true, left := true } = true :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

theorem schemaPattern :
    let input := { sample (.fits,.second) with freeRight := false }
    compiler input = true ∧ compiler { input with freeSchema := false } = false :=
  ⟨rfl,rfl⟩

-- The source short circuits even when no direction is enabled. An atomic
-- gate probe stands for the local schema classification, including any
-- unlisted test. The internals of that test are outside this model.
namespace Order

inductive Probe where
  | left | right | freeLeft | freeRight | freeSchema | enumerate
  deriving DecidableEq

def read (x : Input) : Probe → Bool
  | .left => x.left
  | .right => x.right
  | .freeLeft => x.freeLeft
  | .freeRight => x.freeRight
  | .freeSchema => x.freeSchema
  | .enumerate => gate x

inductive Plan where
  | finish (answer : Bool)
  | probe (test : Probe) (yes no : Plan)

open Plan

def run (x : Input) : Plan → List Probe × Bool
  | .finish b => ([],b)
  | .probe p yes no =>
    let result := if read x p then run x yes else run x no
    (p :: result.1,result.2)

def bit (p : Probe) := probe p (finish true) (finish false)

-- For equality, the two known probes always run before any free probe.
-- When both are unknown the final disjunct still fails after probing.
def script (swap : Bool) : Form → Plan
  | .equal =>
    let noneKnown := probe .freeLeft (probe .freeRight (finish false) (finish false)) (finish false)
    if swap then
      probe .right (probe .left (finish true) (bit .freeLeft))
                   (probe .left (bit .freeRight) noneKnown)
    else
      probe .left (probe .right (finish true) (bit .freeRight))
                  (probe .right (bit .freeLeft) noneKnown)
  | .member => probe .right (probe .freeLeft (finish true) (bit .left)) (finish false)
  | .fits => probe .left (probe .freeSchema (finish true) (bit .right))
                (probe .freeLeft (probe .right (bit .enumerate) (finish false)) (finish false))

def probes (x : Input) : List Probe :=
  match x.form with
  | .equal => [.left,.right] ++ (if x.left then [] else [.freeLeft]) ++
      (if (x.left || x.freeLeft) && !x.right then [.freeRight] else [])
  | .member => .right :: (if x.right then
      .freeLeft :: (if x.freeLeft then [] else [.left]) else [])
  | .fits => .left :: (if x.left then
      .freeSchema :: (if x.freeSchema then [] else [.right])
      else .freeLeft :: (if x.freeLeft then
        .right :: (if x.right then [.enumerate] else []) else []))

theorem schedule (x : Input) :
    run x (script false x.form) = (probes x,compiler x) := by
  obtain ⟨op,l,r,a,b,s,v,t⟩ := x
  cases op <;> cases l <;> cases r <;> cases a <;> cases b <;> cases s <;>
    first | rfl | cases t with
      | logic h => cases h <;> cases v <;> rfl
      | concrete u => cases u <;> rfl

theorem truth (x : Input) :
    (run x (script true x.form)).2 = (run x (script false x.form)).2 := by
  obtain ⟨op,l,r,a,b,s,v,t⟩ := x
  cases op <;> cases l <;> cases r <;> rfl

theorem distinguish :
    let x := sample (.equal,.first)
    (run x (script false .equal)).1 = [.left,.right,.freeLeft] ∧
    (run x (script true .equal)).1 = [.right,.left,.freeLeft] ∧
    (run x (script false .equal)).1 ≠ (run x (script true .equal)).1 :=
  ⟨rfl,rfl,by intro e; cases e⟩

end Order

namespace Order

-- The direct all-known test followed by a search through the one membership
-- mode, as in modes.mjs ready, changes the very first callback.
def directMembership :=
  let attempt := Plan.probe .right (bit .freeLeft) (.finish false)
  Plan.probe .left (.probe .right (.finish true) attempt) attempt

theorem membershipTruth (x : Input) (op : x.form = .member) :
    (run x directMembership).2 = compiler x := by
  obtain ⟨f,l,r,a,b,s,v,t⟩ := x
  cases f <;> cases op
  cases l <;> cases r <;> cases a <;> rfl

theorem membershipOrder :
    let x := sample (.member,.first)
    run x directMembership = ([.left,.right,.freeLeft],true) ∧
    run x (script false .member) = ([.right,.freeLeft],true) :=
  ⟨rfl,rfl⟩

end Order

-- Lexical potential is a separate projection. Inputs here are the ordered
-- holes of each argument, using schema pattern holes for the second fits
-- operand. Targets are projected through enclosing binders, not the effect
-- of calling bindVariables directly on a composite before preparation.
namespace Scope

variable {N : Type}

inductive Goal (N : Type) where
  | leaf (names : List N)
  | pair (op : Form) (left right : List N)
  | join (a b : Goal N)
  | was (g : Goal N)
  | hide (own : N → Bool) (g : Goal N)
  | negative (g : Goal N)

inductive Role where
  | potential | targets | sources

def without (own : N → Bool) : List N → List N
  | [] => []
  | n :: ns => if own n then without own ns else n :: without own ns

def view (r : Role) : Goal N → List N
  | .leaf names => match r with
    | .sources => []
    | _ => names
  | .pair .member a b => match r with
    | .potential => a ++ b
    | .targets => a
    | .sources => b
  | .pair .equal a b => match r with
    | .sources => []
    | _ => a ++ b
  | .pair .fits a b => match r with
    | .sources => []
    | _ => b ++ a
  | .join a b => view r a ++ view r b
  | .was g => view r g
  | .hide own g => without own (view r g)
  | .negative _ => []

variable [DecidableEq N] (n : N)

def hit : List N → Bool
  | [] => false
  | x :: xs => if x = n then true else hit xs

theorem append (a b : List N) : hit n (a ++ b) = (hit n a || hit n b) := by
  induction a with
  | nil => rfl
  | cons x xs ih =>
    rw [List.cons_append,hit,hit]
    split
    · rfl
    · exact ih

theorem visibility (own : N → Bool) (names : List N) :
    hit n (without own names) = (!own n && hit n names) := by
  induction names with
  | nil => cases own n <;> rfl
  | cons a xs ih =>
    rw [without,hit]
    by_cases same : a = n
    · subst a
      rw [if_pos rfl]
      cases h : own n
      · rw [if_neg (by decide : ¬false = true),hit,if_pos rfl]; rfl
      · rw [if_pos rfl,ih,h]; rfl
    · rw [if_neg same]
      by_cases omitName : own a = true
      · rw [if_pos omitName,ih]
      · rw [if_neg omitName,hit,if_neg same,ih]

theorem lexical (goal : Goal N) :
    hit n (view .potential goal) =
      (hit n (view .targets goal) || hit n (view .sources goal)) := by
  induction goal with
  | leaf => exact (Bool.or_false _).symm
  | pair op a b =>
    cases op
    · exact (Bool.or_false _).symm
    · exact append n a b
    · exact (Bool.or_false _).symm
  | join a b ih jh =>
    rw [view,view,view,append,append,append,ih,jh]
    cases hit n (view .targets a) <;> cases hit n (view .sources a) <;>
      cases hit n (view .targets b) <;> rfl
  | was _ ih => exact ih
  | hide own g ih =>
    rw [view,view,view,visibility,visibility,visibility,ih]
    cases own n <;> rfl
  | negative => rfl

-- A negated relation question has no outward binding effect. It waits
-- only on mentioned names in ambient scope. A negated *test* instead uses
-- its ordinary tested needs. Arguments here are summaries from wants.
def waitFor (question : Bool) (scope mentioned tested : N → Bool) (name : N) :=
  if question then mentioned name && scope name else tested name

theorem noLeak (own : N → Bool) (g : Goal N) (hidden : own n = true) :
    hit n (view .potential (.hide own g)) = false ∧
    hit n (view .targets (.hide own g)) = false ∧
    hit n (view .potential (.negative g)) = false := by
  rw [view,view,visibility,visibility,hidden]
  exact ⟨rfl,rfl,rfl⟩

omit [DecidableEq N] in
theorem waits (scope mentioned tested : N → Bool) :
    (waitFor true scope mentioned tested n = true ↔
      mentioned n = true ∧ scope n = true) ∧
    waitFor false scope mentioned tested n = tested n :=
  ⟨conj,rfl⟩

def member : Goal Nat := .pair .member [0] [1]
def own (n : Nat) := n == 0

theorem sourceOnly :
    view .potential member = [0,1] ∧ view .targets member = [0] ∧
    view .potential (.hide own (.was member)) = [1] ∧
    view .potential (.join (.hide own member) (.pair .equal [0] [])) = [1,0] ∧
    view .potential (.negative member) = [] ∧
    view .potential (.pair .member [0] [0]) = [0,0] :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

theorem needScope :
    let present := fun _ : Nat => true
    let lexicalScope := fun name => hit name (view .potential member)
    let targets := fun name => hit name (view .targets member)
    waitFor true lexicalScope present present 1 = true ∧
    waitFor true targets present present 1 = false ∧
    waitFor false targets present present 1 = true :=
  ⟨rfl,rfl,rfl⟩

end Scope

-- The order of bindingPairs is schema-first for fits. Record it explicitly.
def pairOrder : Form → List Side
  | .fits => [.second,.first]
  | _ => [.first,.second]

def targets (op : Form) (a b : List N) : List N :=
  (pairOrder op).flatMap fun s =>
    if allowed (op,s) then match s with
      | .first => a
      | .second => b
    else []

theorem targetProjection (op : Form) (a b : List N) :
    targets op a b = Scope.view .targets (.pair op a b) := by
  have empty (xs : List N) : xs ++ [] = xs := by
    induction xs with
    | nil => rfl
    | cons _ _ ih => rw [List.cons_append,ih]
  cases op
  · exact congrArg (fun ys => a ++ ys) (empty b)
  · exact empty a
  · exact congrArg (fun ys => b ++ ys) (empty a)

#print axioms Menu.observe
#print axioms Menu.deleteTest
#print axioms Menu.discrimination
#print axioms Menu.reconstruct
#print axioms readiness
#print axioms projection
#print axioms separates
#print axioms reconstruction
#print axioms sampleValue
#print axioms necessary
#print axioms fivePermissions
#print axioms enumeration
#print axioms schemaPattern
#print axioms Order.schedule
#print axioms Order.truth
#print axioms Order.distinguish
#print axioms Order.membershipTruth
#print axioms Order.membershipOrder
#print axioms Scope.append
#print axioms Scope.visibility
#print axioms Scope.lexical
#print axioms Scope.noLeak
#print axioms Scope.waits
#print axioms Scope.sourceOnly
#print axioms Scope.needScope
#print axioms targetProjection

end Lion.Direction
