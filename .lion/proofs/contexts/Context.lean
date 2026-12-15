-- Closed, total Boolean expressions. The interpretation of questions and edits
-- is arbitrary. All statements below quantify over syntax of unbounded depth.
namespace Lion
variable {Q A W : Type}

inductive Term (Q A : Type) where
  | lit (b : Bool)
  | ask (q : Q)
  | branch (g t e : Term Q A)
  | under (a : A) (body : Term Q A)

structure Model (Q A W : Type) where
  read : Q → W → Bool
  step : A → W → W

variable (m : Model Q A W)

def eval : Term Q A → W → Bool
  | .lit b, _ => b
  | .ask q, w => m.read q w
  | .branch g t e, w => if eval g w then eval t w else eval e w
  | .under a x, w => eval x (m.step a w)

-- Every possible position of one expression hole.
inductive Ctx (Q A : Type) where
  | hole
  | guard (k : Ctx Q A) (t e : Term Q A)
  | yes (g : Term Q A) (k : Ctx Q A) (e : Term Q A)
  | no (g t : Term Q A) (k : Ctx Q A)
  | under (a : A) (k : Ctx Q A)

def plug (x : Term Q A) : Ctx Q A → Term Q A
  | .hole => x
  | .guard k t e => .branch (plug x k) t e
  | .yes g k e => .branch g (plug x k) e
  | .no g t k => .branch g t (plug x k)
  | .under a k => .under a (plug x k)

def path : Ctx Q A → List A
  | .hole => []
  | .guard k _ _ | .yes _ k _ | .no _ _ k => path k
  | .under a k => a :: path k

def walk : List A → W → W
  | [], w => w
  | a :: rest, w => walk rest (m.step a w)

def wrap : List A → Ctx Q A
  | [] => .hole
  | a :: rest => .under a (wrap rest)

-- At a given base world all side expressions become constants.
def post : Ctx Q A → W → Bool → Bool
  | .hole, _, b => b
  | .guard k t e, w, b => if post k w b then eval m t w else eval m e w
  | .yes g k e, w, b => if eval m g w then post k w b else eval m e w
  | .no g t k, w, b => if eval m g w then eval m t w else post k w b
  | .under a k, w, b => post k (m.step a w) b

theorem normal (k : Ctx Q A) (x : Term Q A) (w : W) :
    eval m (plug x k) w = post m k w (eval m x (walk m (path k) w)) := by
  induction k generalizing w <;> simp [plug, eval, post, path, walk, *]

theorem wrapping (as : List A) (x : Term Q A) (w : W) :
    eval m (plug x (wrap as)) w = eval m x (walk m as w) := by
  induction as generalizing w <;> simp [wrap, plug, eval, walk, *]

theorem separate (k : Ctx Q A) (x y : Term Q A) (w : W)
    (h : eval m (plug x k) w ≠ eval m (plug y k) w) :
    eval m (plug x (wrap (path k))) w ≠ eval m (plug y (wrap (path k))) w := by
  rw [normal, normal m k y] at h
  rw [wrapping, wrapping m _ y]
  exact fun e => h (congrArg (post m k w) e)

def Contextual (w : W) (x y : Term Q A) : Prop :=
  ∀ k, eval m (plug x k) w = eval m (plug y k) w

def OnOrbit (w : W) (x y : Term Q A) : Prop :=
  ∀ as, eval m x (walk m as w) = eval m y (walk m as w)

theorem fullAbstraction (w : W) (x y : Term Q A) :
    Contextual m w x y ↔ OnOrbit m w x y := by
  constructor
  · intro h as
    simpa only [wrapping] using h (wrap as)
  · intro h k
    rw [normal, normal m k y, h (path k)]

-- Context composition and the action of its semantics.
def compose (outer inner : Ctx Q A) : Ctx Q A :=
  match outer with
  | .hole => inner
  | .guard k t e => .guard (compose k inner) t e
  | .yes g k e => .yes g (compose k inner) e
  | .no g t k => .no g t (compose k inner)
  | .under a k => .under a (compose k inner)

theorem plugging (outer inner : Ctx Q A) (x : Term Q A) :
    plug x (compose outer inner) = plug (plug x inner) outer := by
  induction outer <;> simp [compose, plug, *]

theorem sequential (outer inner : Ctx Q A) (w : W) (b : Bool) :
    path (compose outer inner) = path outer ++ path inner ∧
    post m (compose outer inner) w b =
      post m outer w (post m inner (walk m (path outer) w) b) := by
  induction outer generalizing w with
  | hole => simp [compose, path, post, walk]
  | under a k ih => simp [compose, path, post, walk, (ih (m.step a w)).1, (ih (m.step a w)).2]
  | guard k _ _ ih | yes _ k _ ih | no _ _ k ih =>
    simp [compose, path, post, (ih w).1, (ih w).2]

-- Candidate second observation. A ready expression already supplies a Bool
-- before a database is provided. A pending one needs evaluation later.
def early : Term Q A → Option Bool
  | .lit b => some b
  | .ask _ | .under _ _ => none
  | .branch g t e => (early g).bind fun b => if b then early t else early e

theorem readySound (x : Term Q A) (w : W) (b : Bool)
    (h : early x = some b) : eval m x w = b := by
  induction x generalizing b with
  | lit v => simpa [early, eval] using h
  | ask | under => simp [early] at h
  | branch g t e hg ht he =>
    cases h' : early g with
    | none => simp [early, h'] at h
    | some r =>
      cases r <;> simp [eval, hg _ h'] <;> simp [early, h'] at h
      · exact he b h
      · exact ht b h

theorem earlyCongruence (x y : Term Q A) (h : early x = early y) (k : Ctx Q A) :
    early (plug x k) = early (plug y k) := by
  induction k <;> simp [plug, early, *]

def Observed (w : W) (x y : Term Q A) : Prop :=
  Contextual m w x y ∧
  ∀ k, (early (plug x k)).isSome = (early (plug y k)).isSome

theorem oneExtraBit (w : W) (x y : Term Q A) :
    Observed m w x y ↔ OnOrbit m w x y ∧ (early x).isSome = (early y).isSome := by
  constructor
  · exact fun h => ⟨(fullAbstraction m w x y).mp h.1, h.2 .hole⟩
  · rintro ⟨hv, hb⟩
    refine ⟨(fullAbstraction m w x y).mpr hv, fun k => ?_⟩
    have eq : early x = early y := by
      cases hx : early x <;> cases hy : early y <;> simp [hx, hy] at hb ⊢
      exact (readySound m x w _ hx).symm.trans ((hv []).trans (readySound m y w _ hy))
    rw [earlyCongruence x y eq]

-- The extra bit is independent of even the full truth function.
theorem strict (q : Q) (w : W) :
    let p : Term Q A := .lit true
    let t : Term Q A := .branch (.ask q) p p
    Contextual m w p t ∧ ¬Observed m w p t := by
  simp [fullAbstraction, oneExtraBit, OnOrbit, eval, early]

end Lion

#print axioms Lion.normal
#print axioms Lion.wrapping
#print axioms Lion.separate
#print axioms Lion.fullAbstraction
#print axioms Lion.plugging
#print axioms Lion.sequential
#print axioms Lion.oneExtraBit
#print axioms Lion.strict

-- A separate model of one fixed certificate for one flag. The certificate
-- verifies exactly when the flag is set. This is not a general proof calculus.
namespace Lion.Timing
inductive Phase where
  | now (b : Bool)
  | later (run : Bool → Bool)

abbrev Meaning := Bool → Phase

def force : Phase → Bool → Bool
  | .now b, _ => b
  | .later f, t => f t

def readAt (x : Meaning) (o : Bool) := force (x o) o

inductive Leaf where
  | slot
  | flag
  | valid

abbrev Test := Term Leaf Bool

-- A slot represents a closed term. Tests may use it any number of times.
-- Each distinguishing test below uses it exactly once.
def held (wait : Bool) (x : Meaning) : Test → Meaning
  | .lit b, _ => .now b
  | .ask .slot, o => x o
  | .ask .flag, _ => .later id
  | .ask .valid, o => if wait then .later id else .now o
  | .under a k, o => .later (fun _ => force (held wait x k o) a)
  | .branch g t e, o =>
    match held wait x g o with
    | .now b => if b then held wait x t o else held wait x e o
    | .later _ => .later fun d =>
      if readAt (held wait x g) d then readAt (held wait x t) d
      else readAt (held wait x e) d

def same (wait : Bool) (x y : Meaning) :=
  ∀ k : Test, readAt (held wait x k) false = readAt (held wait y k) false

-- Re-enter a test with a chosen origin by making the conditional wait.
def rebase (o : Bool) (k : Test) : Test :=
  .under o (.branch (.branch (.ask .flag) (.lit true) (.lit true)) k (.lit false))

theorem rebased (wait : Bool) (x : Meaning) (o : Bool) (k : Test) :
    readAt (held wait x (rebase o k)) false = readAt (held wait x k) o := by
  cases o <;> rfl

def probe : Test := .branch (.ask .slot) (.ask .valid) (.ask .valid)

def tag (o : Bool) : Phase → Bool
  | .now _ => o
  | .later _ => !o

theorem seesTag (x : Meaning) (o : Bool) :
    readAt (held false x (.under (!o) probe)) o = tag o (x o) := by
  simp [probe, readAt, held, force]
  cases x o <;> simp [force, tag]

theorem separatePhase (o : Bool) (u v : Phase)
    (h : ∀ t, force u t = force v t) (s : tag o u = tag o v) : u = v := by
  cases u <;> cases v <;> simp only [tag] at s
  · exact congrArg Phase.now (h false)
  · cases o <;> simp at s
  · cases o <;> simp at s
  · exact congrArg Phase.later (funext h)

theorem phaseComplete (x y : Meaning) : same false x y ↔ x = y := by
  refine ⟨fun h => ?_, fun e => by rw [e]; intro k; rfl⟩
  funext o
  have atOrigin (k : Test) : readAt (held false x k) o = readAt (held false y k) o := by
    simpa only [rebased] using h (rebase o k)
  apply separatePhase o
  · intro t
    exact atOrigin (.under t (.ask .slot))
  · simpa only [seesTag] using atOrigin (.under (!o) probe)

-- All six phases can be built without using the slot.
def encode : Phase → Test
  | .now b => .lit b
  | .later f => .branch (.ask .flag) (.lit (f true)) (.lit (f false))

theorem encoded (x : Meaning) (o : Bool) (u : Phase) :
    held false x (encode u) o = u := by
  cases u with
  | now => rfl
  | later f =>
    apply congrArg Phase.later
    funext t
    cases t <;> rfl

def witness (f : Meaning) : Test :=
  .branch (.ask .valid) (encode (f true)) (encode (f false))

theorem allMeanings (x f : Meaning) : held false x (witness f) = f := by
  funext o
  cases o <;> exact encoded x _ _

-- Under the waiting policy, even contexts with internal verification
-- cannot observe the origin if their slot has no origin dependence.
def uniform (f : Bool → Bool) (x : Meaning) :=
  ∀ o d, force (x o) d = f d

def pureModel (f : Bool → Bool) : Model Leaf Bool Bool where
  read q d := match q with
    | .slot => f d
    | .flag | .valid => d
  step a _ := a

theorem collapse (x : Meaning) (f : Bool → Bool) (hx : uniform f x) (k : Test) :
    uniform (eval (pureModel f) k) (held true x k) := by
  induction k with
  | lit => intro o d; rfl
  | ask q => cases q with
    | slot => exact hx
    | flag | valid => intro o d; rfl
  | under a k ih => intro o d; exact ih o a
  | branch g t e hg ht he =>
    intro o d
    have guard := hg o d
    simp only [eval, held]
    rw [←guard]
    cases h : held true x g o with
    | now b =>
      cases b
      · exact he o d
      · exact ht o d
    | later l =>
      change (if force (held true x g d) d then force (held true x t d) d
        else force (held true x e d) d) =
          (if l d then eval (pureModel f) t d else eval (pureModel f) e d)
      rw [hg d d, ht d d, he d d, ←guard, h]
      rfl

theorem waitingComplete (x y : Meaning) (f g : Bool → Bool)
    (hx : uniform f x) (hy : uniform g y) : same true x y ↔ f = g := by
  constructor
  · intro h
    funext t
    exact (hx false t).symm.trans ((h (.under t (.ask .slot))).trans (hy false t))
  · rintro rfl k
    exact (collapse x f hx k false false).trans (collapse y f hy k false false).symm

end Lion.Timing

#print axioms Lion.Timing.phaseComplete
#print axioms Lion.Timing.allMeanings
#print axioms Lion.Timing.collapse
#print axioms Lion.Timing.waitingComplete

namespace Lion.Timing
def replace (p : Test) : Test → Test
  | .lit b => .lit b
  | .ask .slot => p
  | .ask q => .ask q
  | .branch g t e => .branch (replace p g) (replace p t) (replace p e)
  | .under a k => .under a (replace p k)

theorem substitution (wait : Bool) (x : Meaning) (k p : Test) :
    held wait x (replace p k) = held wait (held wait x p) k := by
  induction k with
  | lit => rfl
  | ask q => cases q <;> rfl
  | under a k ih => funext o; simp only [replace, held, ih]
  | branch g t e hg ht he => funext o; simp only [replace, held, hg, ht, he]

-- All functions of the current grant can be expressed in either policy.
theorem allWaiting (x : Meaning) (f : Bool → Bool) :
    uniform f (held true x (encode (.later f))) := by
  intro o d
  cases d <;> rfl

-- Any closed expression can use this unused input. The theorem even
-- permits expressions with a slot if the input is itself uniform.
theorem closedWaiting (p : Test) :
    uniform (eval (pureModel id) p) (held true (fun _ => .later id) p) :=
  collapse _ id (by intro o d; rfl) p
end Lion.Timing

#print axioms Lion.Timing.substitution
#print axioms Lion.Timing.allWaiting
#print axioms Lion.Timing.closedWaiting

-- Executable predictions from the same definitions used in the proofs.
-- For each test, collect two origins × two policies × three observations.
namespace Lion.Timing
def table : List Phase :=
  [.now false, .now true, .later (fun _ => false), .later id,
   .later (fun d => !d), .later (fun _ => true)]

def basis : List Test :=
  table.flatMap fun x => table.map fun y => witness (fun o => if o then y else x)

def line (k : Test) : String := Id.run do
  let mut s := ""
  for o in [false, true] do
    for wait in [false, true] do
      let x := held wait (fun _ => .later id) k
      for p in [Term.under false (.ask .slot), .under true (.ask .slot), .under (!o) probe] do
        s := s.push (if readAt (held wait x p) o then '1' else '0')
  return s
end Lion.Timing

open Lion.Timing in
def main : IO Unit := do
  for x in basis do
    IO.println (line x)
    for d in [false, true] do
      IO.println (line (.under d x))
  for g in basis do
    for t in basis do
      for e in basis do
        IO.println (line (.branch g t e))
