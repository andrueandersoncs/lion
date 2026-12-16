import Std

/- GF.REOPEN. One active scope has finitely many strict guards and a
   fallback leaf. The origin O and destination W may record ordered effects,
   work and world changes. Leaf results A can include errors and refusal.
   The destination interpretation supplies the outcomes of resumed tests.
   No assumption that a guard reads the same facts on the two occasions. -/
namespace Lion.Reopen

variable {G L O W A B R : Type}

-- None advances with the new state. Some ends this list immediately.
abbrev Read (G W L : Type) := G → W → W × Option L

def walk (read : Read G W L) : List G → W → W × Option L
  | [], w => (w,none)
  | g :: gs, w =>
    match read g w with
    | (v,none) => walk read gs v
    | (v,some x) => (v,some x)

theorem append (read : Read G W L) (pre post : List G) (w : W) :
    walk read (pre ++ post) w =
      match walk read pre w with
      | (v,none) => walk read post v
      | (v,some x) => (v,some x) := by
  induction pre generalizing w with
  | nil => rfl
  | cons g gs ih =>
    rw [List.cons_append,walk,walk]
    obtain ⟨v,_|x⟩ := read g w
    · exact ih v
    · rfl

inductive Exit (L : Type)
  | select (leaf : L)
  | wait

-- A leaf can return its captured value, suspend its own computation or
-- have a complete inner scope of its own. It does not include its caller.
abbrev Later (W A : Type) := W → W × A

inductive Phase (W A : Type)
  | ready (a : A)
  | pending (k : Later W A)

def force (w : W) : Phase W A → W × A
  | .ready a => (w,a)
  | .pending k => k w

abbrev Build (O W A : Type) := O → O × Phase W A

structure Rules (G L O W A : Type) where
  early : Read G O (Exit L)
  live : Read G W L
  capture : L → Build O W A
  execute : L → Later W A
  enter : O → W → W

variable (r : Rules G L O W A) (last : L)

def replay (gs : List G) (w : W) : W × A :=
  let (v,hit) := walk r.live gs w
  r.execute (hit.getD last) v

-- Direct meaning. Only a wait in guard position reopens the entire list.
def close (root : List G) : O × Option (Exit L) → O × Phase W A
  | (o,none) => r.capture last o
  | (o,some (.select l)) => r.capture l o
  | (o,some .wait) => (o,.pending (fun w => replay r last root (r.enter o w)))

def direct (gs : List G) : Build O W A :=
  fun o => close r last gs (walk r.early gs o)

-- The machine retains the original entry independently of the cursor.
inductive Saved (G L W A : Type)
  | value (k : Phase W A)
  | restart (guards : List G) (fallback : L)

def saveLeaf (l : L) (o : O) : O × Saved G L W A :=
  let (p,k) := r.capture l o
  (p,.value k)

def save (root : List G) : List G → O → O × Saved G L W A
  | [], o => saveLeaf r last o
  | g :: gs, o =>
    match r.early g o with
    | (p,none) => save root gs p
    | (p,some (.select l)) => saveLeaf r l p
    | (p,some .wait) => (p,.restart root last)

def restore : O × Saved G L W A → O × Phase W A
  | (p,.value k) => (p,k)
  | (p,.restart gs l) => (p,.pending (fun w => replay r l gs (r.enter p w)))

def machine (gs : List G) : Build O W A :=
  fun o => restore r (save r last gs gs o)

private theorem leaf (l : L) (o : O) : restore r (saveLeaf r l o) = r.capture l o := by
  unfold saveLeaf
  cases r.capture l o
  rfl

theorem simulation (root todo : List G) (o : O) :
    restore r (save r last root todo o) = close r last root (walk r.early todo o) := by
  induction todo generalizing o with
  | nil => exact leaf r last o
  | cons g gs ih =>
    rw [save,walk]
    cases h : r.early g o with
    | mk p result =>
      cases result with
      | none => exact ih p
      | some outcome =>
        cases outcome with
        | select l => exact leaf r l p
        | wait => rfl

-- Even a caller forcing the saved result many times can be used here.
theorem context (gs : List G) (o : O) (k : O × Phase W A → R) :
    k (machine r last gs o) = k (direct r last gs o) :=
  congrArg k (simulation r last gs gs o)

def run (p : Build O W A) (o : O) (w : W) : O × W × A :=
  let (origin,k) := p o
  (origin,force w k)

theorem atWait (pre post : List G) (g : G) (o p q : O) (w : W)
    (passed : walk r.early pre o = (p,none)) (waiting : r.early g p = (q,some .wait)) :
    run (machine r last (pre ++ g :: post)) o w =
      (q,replay r last (pre ++ g :: post) (r.enter q w)) := by
  unfold run machine
  rw [simulation,append,passed]
  dsimp only [walk]
  rw [waiting]
  rfl

-- A chosen leaf closes now, even when its value waits until later.
theorem atSelection (pre post : List G) (g : G) (l : L) (o p q : O)
    (passed : walk r.early pre o = (p,none)) (chosen : r.early g p = (q,some (.select l))) :
    machine r last (pre ++ g :: post) o = r.capture l q := by
  unfold machine
  rw [simulation,append,passed]
  dsimp only [walk]
  rw [chosen]
  rfl

-- Independent fields build left to right before either saved value is
-- forced. Both the build and the force pass their own world forward.
def together (l : Phase W A) (k : Phase W B) : Phase W (A × B) :=
  match l, k with
  | .ready a,.ready b => .ready (a,b)
  | _,_ => .pending (fun w =>
      let (v,a) := force w l
      let (u,b) := force v k
      (u,a,b))

theorem order (l : Phase W A) (k : Phase W B) (w : W) :
    force w (together l k) =
      let (v,a) := force w l
      let (u,b) := force v k
      (u,a,b) := by
  cases l <;> cases k <;> rfl

def pair (left : Build O W A) (right : Build O W B) : Build O W (A × B) :=
  fun o =>
    let (p,l) := left o
    let (q,k) := right p
    (q,together l k)

theorem fields {f f' : Build O W A} {g g' : Build O W B}
    (left : ∀ o, f o = f' o) (right : ∀ o, g o = g' o) (o : O) :
    pair f g o = pair f' g' o := by
  unfold pair
  rw [left o]
  cases f' o with
  | mk p k => dsimp only; rw [right p]

-- A fixed suffix may hide changes in a prefix. Here is the exact
-- criterion at one destination for every observation of the returned pair.
def handle (read : Read G W L) (pre : List G) (w : W)
    (stop : L → W → R) (next : W → R) :=
  match walk read pre w with
  | (u,some l) => stop l u
  | (u,none) => next u

theorem factor (pre post : List G) (w : W) :
    replay r last (pre ++ post) w =
    handle r.live pre w r.execute (replay r last post) := by
  unfold replay handle
  rw [append]
  cases walk r.live pre w with
  | mk u hit => cases hit <;> rfl

theorem fixed (pre post : List G) (w : W) :
    (∀ (T : Type) (observe : W × A → T),
      observe (replay r last (pre ++ post) w) = observe (replay r last post w)) ↔
    match walk r.live pre w with
    | (u,some l) => r.execute l u = replay r last post w
    | (u,none) => replay r last post u = replay r last post w := by
  rw [factor]
  unfold handle
  cases walk r.live pre w with
  | mk u hit =>
    cases hit <;> exact ⟨fun h => h _ id,fun eq T f => congrArg f eq⟩

-- For arbitrary branch and tail continuations there is no such masking.
-- A single observer exposing the stop tag and the state is sufficient.
def Skippable (read : Read G W L) (pre : List G) (w : W) :=
  ∀ (T : Type) (stop : L → W → T) (next : W → T),
    handle read pre w stop next = next w

theorem criterion (read : Read G W L) (pre : List G) (w : W) :
    Skippable read pre w ↔ walk read pre w = (w,none) := by
  constructor
  · intro h
    have expose := h (W × Option L) (fun l v => (v,some l)) (fun v => (v,none))
    unfold handle at expose
    cases e : walk read pre w with
    | mk u hit =>
      rw [e] at expose
      cases hit <;> exact expose
  · intro h T stop next
    unfold handle
    rw [h]

theorem stable (read : Read G W L) (pre : List G) (w : W)
    (same : ∀ g ∈ pre, read g w = (w,none)) :
    Skippable read pre w := by
  apply (criterion _ _ _).mpr
  induction pre with
  | nil => rfl
  | cons g gs ih =>
    rw [walk,same g (.head _)]
    exact ih (fun i hi => same i (.tail _ hi))

-- Agreement need only cover the reads actually reached. Whether a view
-- of the inputs suffices to establish it is a separate obligation.
def Consistent (before after : Read G W L) : List G → W → Prop
  | [], _ => True
  | g :: gs, w =>
    before g w = after g w ∧
    match before g w with
    | (v,none) => Consistent before after gs v
    | (_,some _) => True

theorem reuse (before after : Read G W L) (gs : List G) (w : W)
    (ok : Consistent before after gs w) : walk before gs w = walk after gs w := by
  induction gs generalizing w with
  | nil => rfl
  | cons g gs ih =>
    rw [Consistent] at ok
    rw [walk,walk,← ok.1]
    have h := ok.2
    cases e : before g w with
    | mk v hit =>
      rw [e] at h
      cases hit with
      | none => exact ih v h
      | some _ => rfl

namespace Controls

-- The grant is initially true and then withdrawn. A guard on its absence
-- is rejected initially. Selecting it at the destination reports failure.
inductive Guard where
  | revoked | waiting | discard | choose

inductive Leaf where
  | fail | yes | verify | inner

abbrev Policy := Rules Guard Leaf Bool Bool (Option Bool)

def outcome (l : Leaf) (grant : Bool) : Option Bool :=
  match l with
  | .fail => none
  | .verify => some grant
  | .yes | .inner => some true

def base : Policy where
  early g o := (o, match g with
    | .revoked => if o then none else some (.select .fail)
    | .choose => some (.select .inner)
    | .waiting | .discard => some .wait)
  live g w := (w, match g with
    | .revoked => if w then none else some .fail
    | .choose => some .inner
    | .waiting => some .yes
    | .discard => none)
  capture l o := (o,.ready (outcome l o))
  execute l w := (w,outcome l w)
  enter _ w := w

def nested : Policy := {base with
  capture := fun l => match l with
    | .inner => machine base .verify [.waiting]
    | other => base.capture other
  execute := fun l => match l with
    | .inner => replay base .verify [.waiting]
    | other => base.execute other}

theorem boundary :
    run (machine base .verify [.revoked,.waiting]) true false = (true,false,none) ∧
    replay base .verify [.waiting] false = (false,some true) ∧
    run (machine nested .verify [.revoked,.choose]) true false = (true,false,some true) :=
  ⟨rfl,rfl,rfl⟩

theorem separate :
    run (pair (machine base .verify []) (machine base .yes [.waiting])) true false =
      (true,false,some true,some true) ∧
    run (machine base .verify [.discard]) true false = (true,false,some false) :=
  ⟨rfl,rfl⟩

-- Equal forced results need not be interchangeable in a later guard.
def waiting : Phase Bool Bool → Bool
  | .pending _ => true
  | .ready _ => false

theorem tag :
    let old : Phase Bool Bool := .ready true
    let delayed : Phase Bool Bool := .pending (fun w => (w,true))
    (∀ w, force w old = force w delayed) ∧ waiting old ≠ waiting delayed ∧
      together old old = .ready (true,true) :=
  ⟨fun _ => rfl, Bool.noConfusion, rfl⟩

def field (n : Nat) : Build (List Nat) (List Nat) Nat :=
  fun o => (o ++ [n],.pending (fun w => (w ++ [n],n)))

theorem history :
    run (pair (field 1) (field 2)) [] [] = ([1,2],[1,2],1,2) := rfl

-- Unchanged rejection can still be observable if it bills a read.
def charged : Read Unit Nat Unit := fun _ w => (w+1,none)

theorem bill : ¬Skippable charged [()] 0 := by
  intro h
  have e := (criterion _ _ _).mp h
  exact Nat.noConfusion (congrArg Prod.fst e)

-- A cached proof value alone omits an influential check on the database.
theorem hidden :
    ¬∃ reuseProof : Unit → Option Bool, ∀ grant,
      reuseProof () = outcome .verify grant := by
  rintro ⟨f,h⟩
  exact Bool.noConfusion (Option.some.inj ((h true).symm.trans (h false)))

end Controls

#print axioms append
#print axioms simulation
#print axioms context
#print axioms atWait
#print axioms atSelection
#print axioms order
#print axioms fields
#print axioms factor
#print axioms fixed
#print axioms criterion
#print axioms stable
#print axioms reuse
#print axioms Controls.boundary
#print axioms Controls.separate
#print axioms Controls.tag
#print axioms Controls.history
#print axioms Controls.bill
#print axioms Controls.hidden

end Lion.Reopen
