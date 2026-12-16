import Core

/- GF.CYCLE. States can include the world, control point and history.
   A result ends the program. Otherwise an empty set of moves blocks.
   We require total correctness over all choices, without a fairness
   assumption. This observes acceptance of final answers. The graph
   does not itself enforce which data a program is allowed to inspect. -/
namespace Lion.Cycle

structure Graph (S A : Type) where
  result : S → Option A
  move : S → S → Prop

inductive Mode where
  | may | must

variable {S T A B : Type}

-- A possible execution exhibits one good successor. A total guarantee
-- must supply that witness too, and additionally cover every successor.
def step (m : Mode) (g : Graph S A) (q : A → Prop) (good : S → Prop) (s : S) :=
  match g.result s with
  | some a => q a
  | none =>
    (∃ t, g.move s t ∧ good t) ∧
    (m = Mode.must → ∀ t, g.move s t → good t)

inductive Holds (m : Mode) (g : Graph S A) (q : A → Prop) : S → Prop where
  | finish {s a} (endAt : g.result s = some a) (pass : q a) : Holds m g q s
  | go {s t} (pending : g.result s = none) (move : g.move s t)
      (one : Holds m g q t)
      (all : m = .must → ∀ u, g.move s u → Holds m g q u) : Holds m g q s

variable {m : Mode} {g : Graph S A} {q : A → Prop} {s : S}

theorem fixed : Holds m g q s ↔ step m g q (Holds m g q) s := by
  unfold step
  constructor
  · intro proof
    cases proof with
    | finish done ok => rw [done]; exact ok
    | go pending move next all =>
      rw [pending]
      exact ⟨⟨_, move, next⟩, all⟩
  · intro h
    cases out : g.result s with
    | some a => rw [out] at h; exact .finish out h
    | none =>
      rw [out] at h
      obtain ⟨⟨t, move, next⟩, all⟩ := h
      exact .go out move next all

theorem least (r : S → Prop) (closed : ∀ x, step m g q r x → r x) :
    Holds m g q s → r s := by
  intro proof
  induction proof with
  | finish done ok =>
    apply closed
    unfold step
    rw [done]; exact ok
  | go pending move _ _ next all =>
    apply closed
    unfold step
    rw [pending]
    exact ⟨⟨_, move, next⟩, all⟩

theorem terminal {a : A} (out : g.result s = some a) : Holds m g q s ↔ q a := by
  refine fixed.trans ?_
  unfold step
  rw [out]

theorem possible (pending : g.result s = none) :
    Holds .may g q s ↔ ∃ t, g.move s t ∧ Holds .may g q t := by
  refine fixed.trans ?_
  unfold step
  rw [pending]
  exact ⟨fun h => h.1, fun h => ⟨h, fun e => by cases e⟩⟩

theorem total (pending : g.result s = none) :
    Holds .must g q s ↔
      (∃ t, g.move s t) ∧ ∀ t, g.move s t → Holds .must g q t := by
  refine fixed.trans ?_
  unfold step
  rw [pending]
  constructor
  · rintro ⟨⟨t, move, _⟩, all⟩
    exact ⟨⟨t, move⟩, all rfl⟩
  · rintro ⟨⟨t, move⟩, all⟩
    exact ⟨⟨t, move, all t move⟩, fun _ => all⟩

theorem monotone {p : A → Prop} (imp : ∀ a, q a → p a) :
    Holds m g q s → Holds m g p s := by
  intro proof
  induction proof with
  | finish done ok => exact .finish done (imp _ ok)
  | go pending move _ _ next all => exact .go pending move next all

theorem mustMay : Holds .must g q s → Holds .may g q s := by
  intro proof
  induction proof with
  | finish done ok => exact .finish done ok
  | go pending move _ _ next _ => exact .go pending move next (fun e => by cases e)

-- No total state admits even one infinite execution.
def Infinite (g : Graph S A) (s : S) :=
  ∃ run : Nat → S, run 0 = s ∧
    ∀ n, g.result (run n) = none ∧ g.move (run n) (run (n+1))

theorem terminates : Holds .must g q s → ¬Infinite g s := by
  intro proof
  induction proof with
  | finish done _ =>
    rintro ⟨run, start, steps⟩
    cases (steps 0).1.symm.trans ((congrArg g.result start).trans done)
  | go _ _ _ _ _ all =>
    rintro ⟨run, start, steps⟩
    exact all rfl (run 1) (start ▸ (steps 0).2) ⟨fun n => run (n+1), rfl, fun n => steps (n+1)⟩

-- Substitute a recursive continuation graph at every exit. The answer a
-- can carry the successor world to the continuation's entry state. T may
-- include a tag selecting a different subgraph for each public reply.
inductive Link (g : Graph S A) (k : Graph T B) (enter : A → T) :
    S ⊕ T → S ⊕ T → Prop where
  | before {s t} (pending : g.result s = none) (move : g.move s t) :
    Link g k enter (.inl s) (.inl t)
  | handoff {s a} (done : g.result s = some a) :
    Link g k enter (.inl s) (.inr (enter a))
  | after {u v} (move : k.move u v) :
    Link g k enter (.inr u) (.inr v)

def bind (g : Graph S A) (k : Graph T B) (enter : A → T) : Graph (S ⊕ T) B where
  result
    | .inl _ => none
    | .inr t => k.result t
  move := Link g k enter

section Composition
variable (g : Graph S A) (k : Graph T B) (enter : A → T) (test : B → Prop)

private theorem after {t : T} (proof : Holds m k test t) :
    Holds m (bind g k enter) test (.inr t) := by
  induction proof with
  | finish done ok => exact .finish done ok
  | go pending move _ _ next all =>
    refine .go pending (.after move) next ?_
    intro must u hit
    cases hit with
    | after edge => exact all must _ edge

def phase (m : Mode) : S ⊕ T → Prop
  | .inl s => Holds m g (fun a => Holds m k test (enter a)) s
  | .inr t => Holds m k test t

private theorem separate {z : S ⊕ T} (proof : Holds m (bind g k enter) test z) :
    phase g k enter test m z := by
  induction proof with
  | @finish z a done ok =>
    cases z with
    | inl => cases done
    | inr t => exact Holds.finish done ok
  | go pending move _ _ next all =>
    cases move with
    | before running edge =>
      exact Holds.go running edge next (fun must _ hit => all must _ (.before running hit))
    | handoff done => exact Holds.finish done next
    | after edge =>
      exact Holds.go pending edge next (fun must _ hit => all must _ (.after hit))

-- Pull the final question back along the continuation, then along the
-- first graph. The same proof applies to possibility and guarantee.
theorem substitution (m : Mode) (s : S) :
    Holds m (bind g k enter) test (.inl s) ↔
    Holds m g (fun a => Holds m k test (enter a)) s := by
  constructor
  · exact separate g k enter test
  · intro proof
    induction proof with
    | finish done ok =>
      have transferred := after g k enter test ok
      refine .go rfl (.handoff done) transferred ?_
      intro _ _ hit
      cases hit with
      | before pending _ => cases pending.symm.trans done
      | handoff out =>
        cases Option.some.inj (done.symm.trans out)
        exact transferred
    | go pending move _ _ next all =>
      refine .go rfl (.before pending move) next ?_
      intro must _ hit
      cases hit with
      | before _ edge => exact all must _ edge
      | handoff done => cases pending.symm.trans done
end Composition

-- Embed the actual UNIFY tree, keeping the program and world separate.
-- The successor program uses only r, even when the world changes to v.
section Trees
variable {I : Interface}

def graph (I : Interface) (A : Type) : Graph (Tree I A × I.World) (I.World × A) where
  result
    | (.ret a,w) => some (w,a)
    | (.call _ _,_) => none
  move
    | (.ret _,_), _ => False
    | (.call c next,w), (t,v) => ∃ r, I.step c w r v ∧ t = next r

theorem treeMay (t : Tree I A) (test : Test I A) (w : I.World) :
    Holds .may (graph I A) (fun x => test x.1 x.2) (t,w) ↔ t.may test w := by
  induction t generalizing w with
  | ret a => exact terminal (a := (w,a)) rfl
  | call c next ih =>
    refine (possible rfl).trans ?_
    constructor
    · rintro ⟨⟨u,v⟩, ⟨r, hit, rfl⟩, ok⟩
      exact ⟨r, v, hit, (ih r v).mp ok⟩
    · rintro ⟨r, v, hit, ok⟩
      exact ⟨(next r,v), ⟨r, hit, rfl⟩, (ih r v).mpr ok⟩

theorem treeMust (t : Tree I A) (test : Test I A) (w : I.World) :
    Holds .must (graph I A) (fun x => test x.1 x.2) (t,w) ↔ t.must test w := by
  induction t generalizing w with
  | ret a => exact terminal (a := (w,a)) rfl
  | call c next ih =>
    refine (total rfl).trans ?_
    constructor
    · rintro ⟨⟨⟨_,v⟩, r, hit, _⟩, all⟩
      exact ⟨⟨r, v, hit⟩, fun a u edge =>
        (ih a u).mp (all (next a,u) ⟨a, edge, rfl⟩)⟩
    · rintro ⟨⟨r,v,hit⟩, all⟩
      refine ⟨⟨(next r,v), r, hit, rfl⟩, ?_⟩
      rintro ⟨_,u⟩ ⟨a,edge,rfl⟩
      exact (ih a u).mpr (all a u edge)
end Trees

-- Finite rounds start at the empty predicate. A terminal needs one
-- round, and a pending state needs a further round for its question.
def within (m : Mode) (g : Graph S A) (q : A → Prop) : Nat → S → Prop
  | 0, _ => False
  | n+1, s => step m g q (within m g q n) s

private theorem grow {p r : S → Prop} (imp : ∀ s, p s → r s) :
    step m g q p s → step m g q r s := by
  unfold step
  cases g.result s with
  | some => exact id
  | none =>
    rintro ⟨⟨t, move, ok⟩, all⟩
    exact ⟨⟨t, move, imp t ok⟩, fun must u h => imp u (all must u h)⟩

theorem sound (n : Nat) : within m g q n s → Holds m g q s := by
  induction n generalizing s with
  | zero => exact False.elim
  | succ n ih => exact fun h => fixed.mpr (grow (fun _ => ih) h)

theorem raise {n k : Nat} (le : n ≤ k) : within m g q n s → within m g q k s := by
  have increase (j : Nat) : ∀ t, within m g q j t → within m g q (j+1) t := by
    induction j with
    | zero => exact fun _ => False.elim
    | succ j ih => exact fun _ => grow ih
  induction le with
  | refl => exact id
  | step _ ih => exact fun h => increase _ s (ih h)

-- Finite branching is used only to bound all child derivations together.
def FiniteBranching (g : Graph S A) :=
  ∀ s, g.result s = none → ∃ xs : List S, ∀ t, t ∈ xs ↔ g.move s t

private theorem bound (xs : List S) (each : ∀ s ∈ xs, ∃ n, within m g q n s) :
    ∃ n, ∀ s ∈ xs, within m g q n s := by
  induction xs with
  | nil => exact ⟨0, fun _ h => by cases h⟩
  | cons s xs ih =>
    obtain ⟨a, head⟩ := each s (.head _)
    obtain ⟨b, rest⟩ := ih (fun t h => each t (.tail _ h))
    refine ⟨a+b, ?_⟩
    intro t member
    cases member with
    | head => exact raise (Nat.le_add_right _ _) head
    | tail _ hit => exact raise (Nat.le_add_left _ _) (rest t hit)

theorem iteration (finite : m = .must → FiniteBranching g) :
    Holds m g q s ↔ ∃ n, within m g q n s := by
  constructor
  · intro proof
    induction proof with
    | finish done ok =>
      refine ⟨1, ?_⟩
      rw [within, step, done]; exact ok
    | @go s t pending move _ _ one all =>
      have required : ∃ n, within m g q n t ∧
          (m = .must → ∀ u, g.move s u → within m g q n u) := by
        cases m with
        | may =>
          obtain ⟨n, ok⟩ := one
          exact ⟨n, ok, fun e => by cases e⟩
        | must =>
          obtain ⟨xs, exactly⟩ := finite rfl s pending
          obtain ⟨n, every⟩ := bound xs (fun u h => all rfl u ((exactly u).mp h))
          exact ⟨n, every t ((exactly t).mpr move), fun _ u h => every u ((exactly u).mpr h)⟩
      obtain ⟨n, next, every⟩ := required
      refine ⟨n+1, ?_⟩
      rw [within, step, pending]
      exact ⟨⟨t, move, next⟩, every⟩
  · rintro ⟨n, h⟩
    exact sound n h

-- The same predicates described by paths. A transition is possible only
-- before completion. For totality use accessibility of that relation, so
-- the converse needs no choice principle to generate an infinite path.
inductive Reach (g : Graph S A) : S → S → Prop where
  | here {s} : Reach g s s
  | next {s t u} (pending : g.result s = none) (move : g.move s t)
      (rest : Reach g t u) : Reach g s u

theorem witness : Holds .may g q s ↔
    ∃ t a, Reach g s t ∧ g.result t = some a ∧ q a := by
  constructor
  · intro h
    induction h with
    | finish done pass => exact ⟨_, _, .here, done, pass⟩
    | go pending move _ _ next _ =>
      obtain ⟨t,a,tail,done,pass⟩ := next
      exact ⟨t, a, .next pending move tail, done, pass⟩
  · rintro ⟨t,a,path,done,pass⟩
    induction path with
    | here => exact .finish done pass
    | next pending move _ ih => exact (possible pending).mpr ⟨_, move, ih done⟩

def progress (g : Graph S A) (q : A → Prop) (s : S) :=
  match g.result s with
  | some a => q a
  | none => ∃ t, g.move s t

def child (g : Graph S A) (t s : S) := g.result s = none ∧ g.move s t

theorem allPaths : Holds .must g q s ↔
    Acc (child g) s ∧ ∀ t, Reach g s t → progress g q t := by
  constructor
  · intro h
    induction h with
    | finish done pass =>
      constructor
      · exact .intro _ (fun _ move => by cases move.1.symm.trans done)
      · intro t path
        cases path with
        | here => unfold progress; rw [done]; exact pass
        | next pending _ _ => cases pending.symm.trans done
    | go pending move _ _ _ all =>
      refine ⟨.intro _ (fun t hit => (all rfl t hit.2).1), ?_⟩
      intro t path
      cases path with
      | here => unfold progress; rw [pending]; exact ⟨_,move⟩
      | next _ edge tail => exact (all rfl _ edge).2 t tail
  · rintro ⟨well, every⟩
    induction well with
    | intro s _ ih =>
      have atStart := every s .here
      unfold progress at atStart
      cases h : g.result s <;> rw [h] at atStart
      · refine (total h).mpr ⟨atStart, ?_⟩
        intro t hit
        exact ih t ⟨h, hit⟩ (fun u path => every u (.next h hit path))
      · exact .finish h atStart

namespace Controls

def accept (_ : Unit) := True

def stuck : Graph Unit Unit where
  result _ := none
  move _ _ := False

-- No infinite path does not entail progress at a dead end.
theorem blocked :
    ¬Infinite stuck () ∧ ¬Holds .may stuck accept () ∧ ¬Holds .must stuck accept () := by
  have no : ¬Holds .may stuck accept () := by
    intro h
    obtain ⟨_,impossible,_⟩ := (possible (g := stuck) (s := ()) rfl).mp h
    exact impossible
  exact ⟨fun ⟨_,_,steps⟩ => (steps 0).2, no, fun h => no (mustMay h)⟩

def loop : Graph Bool Unit where
  result b := if b then some () else none
  move s _ := s = false

-- The self-loop and the successful exit are both available at false.
-- Even the predicate accepting both states is a fixed point. It is
-- strictly larger than the least one at false.
theorem cycle :
    Holds .may loop accept false ∧ Infinite loop false ∧ ¬Holds .must loop accept false ∧
    ∀ s, step .must loop accept (fun _ => True) s := by
  have diverges : Infinite loop false := ⟨fun _ => false, rfl, fun _ => ⟨rfl,rfl⟩⟩
  refine ⟨?_, diverges, fun h => terminates h diverges, ?_⟩
  · exact (possible rfl).mpr ⟨true, rfl, .finish (a := ()) rfl trivial⟩
  · intro s
    cases s with
    | false => exact ⟨⟨true,rfl,trivial⟩, fun _ _ _ => trivial⟩
    | true => exact trivial

inductive State where
  | pick
  | count (n : Nat)

def countdown : Graph State Unit where
  result
    | .count 0 => some ()
    | _ => none
  move
    | .pick, .count _ => True
    | .count (n+1), .count k => k = n
    | _, _ => False

theorem counts (n : Nat) : Holds .must countdown accept (.count n) := by
  induction n with
  | zero => exact .finish (a := ()) rfl trivial
  | succ n ih =>
    refine (total rfl).mpr ⟨⟨.count n,rfl⟩, ?_⟩
    intro t hit
    cases t with
    | pick => exact False.elim hit
    | count k =>
      change k = n at hit
      subst k
      exact ih

theorem escapes (n : Nat) : ¬within .must countdown accept n (.count n) := by
  induction n with
  | zero => exact fun h => h
  | succ n ih => exact fun h => ih (h.2 rfl (.count n) rfl)

theorem unbounded :
    Holds .must countdown accept .pick ∧
    ¬∃ n, within .must countdown accept n .pick := by
  constructor
  · refine (total rfl).mpr ⟨⟨.count 0,trivial⟩, ?_⟩
    intro t hit
    cases t with
    | pick => exact False.elim hit
    | count n => exact counts n
  · rintro ⟨n, bound⟩
    cases n with
    | zero => exact bound
    | succ n => exact escapes n (bound.2 rfl (.count n) trivial)

end Controls

#print axioms fixed
#print axioms least
#print axioms terminal
#print axioms possible
#print axioms total
#print axioms monotone
#print axioms mustMay
#print axioms terminates
#print axioms substitution
#print axioms treeMay
#print axioms treeMust
#print axioms sound
#print axioms raise
#print axioms iteration
#print axioms witness
#print axioms allPaths
#print axioms Controls.blocked
#print axioms Controls.cycle
#print axioms Controls.counts
#print axioms Controls.escapes
#print axioms Controls.unbounded

end Lion.Cycle
