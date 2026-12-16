import Std

/- KERNEL.P1 (Effect). Unified five-outcome algebraic effect calculus with
   one-shot linear handlers and fuel metering.
   Separates catchable user errors (err) from uncatchable steering signals
   (wait, outOfFuel, blocked), and derives five Lion mechanisms from one tree:
   (1) catch/raise, (2) local set! state, (3) memoized delay/force with cycle
   detection, (4) assuming two-world scoping, and (5) cooperative fuel limits. -/
namespace Lion.KernelV2.Effect

inductive Outcome (V E : Type) : Type where
  | ok (v : V)
  | err (e : E)
  | wait
  | outOfFuel
  | blocked
  deriving DecidableEq

namespace Outcome

def isSteering {V E : Type} : Outcome V E → Bool
  | .ok _ => false
  | .err _ => false
  | .wait => true
  | .outOfFuel => true
  | .blocked => true

end Outcome

structure Sig : Type 1 where
  Op : Type
  Reply : Op → Type

inductive Comp (S : Sig) (E A : Type) : Type where
  | done (r : Outcome A E)
  | perform (op : S.Op) (k : S.Reply op → Comp S E A)

namespace Comp

variable {S : Sig} {E A B C : Type}

def pure (a : A) : Comp S E A := .done (.ok a)

def raise (e : E) : Comp S E A := .done (.err e)

def bind : Comp S E A → (A → Comp S E B) → Comp S E B
  | .done (.ok a), k => k a
  | .done (.err e), _ => .done (.err e)
  | .done .wait, _ => .done .wait
  | .done .outOfFuel, _ => .done .outOfFuel
  | .done .blocked, _ => .done .blocked
  | .perform op next, k => .perform op (fun r => bind (next r) k)

theorem pure_bind (a : A) (k : A → Comp S E B) :
    bind (pure a) k = k a := rfl

theorem bind_pure (m : Comp S E A) :
    bind m pure = m := by
  induction m with
  | done r => cases r <;> rfl
  | perform op next ih => exact congrArg (perform op) (funext ih)

theorem bind_assoc (m : Comp S E A) (k : A → Comp S E B) (l : B → Comp S E C) :
    bind (bind m k) l = bind m (fun a => bind (k a) l) := by
  induction m with
  | done r => cases r <;> rfl
  | perform op next ih => exact congrArg (perform op) (funext ih)

-- Steering signals short-circuit bind unconditionally.
theorem bind_wait (k : A → Comp S E B) : bind (.done .wait) k = .done .wait := rfl
theorem bind_fuel (k : A → Comp S E B) : bind (.done .outOfFuel) k = .done .outOfFuel := rfl
theorem bind_blocked (k : A → Comp S E B) : bind (.done .blocked) k = .done .blocked := rfl

-- Derived Mechanism 1: Structured catch/raise with strict steering isolation.
-- Handles Outcome.err ONLY; wait, outOfFuel and blocked are strictly uncatchable.
def catchComp : Comp S E A → (E → Comp S E A) → Comp S E A
  | .done (.ok a), _ => .done (.ok a)
  | .done (.err e), h => h e
  | .done .wait, _ => .done .wait
  | .done .outOfFuel, _ => .done .outOfFuel
  | .done .blocked, _ => .done .blocked
  | .perform op next, h => .perform op (fun r => catchComp (next r) h)

theorem catch_ok (a : A) (h : E → Comp S E A) :
    catchComp (pure a) h = pure a := rfl

theorem catch_raise (e : E) (h : E → Comp S E A) :
    catchComp (raise e) h = h e := rfl

theorem catch_never_swallows_wait (h : E → Comp S E A) :
    catchComp (.done .wait) h = .done .wait := rfl

theorem catch_never_swallows_fuel (h : E → Comp S E A) :
    catchComp (.done .outOfFuel) h = .done .outOfFuel := rfl

theorem catch_never_swallows_blocked (h : E → Comp S E A) :
    catchComp (.done .blocked) h = .done .blocked := rfl

end Comp

-- One-shot linear handler step: an operation either aborts (0 resumptions)
-- or resumes its continuation k at most ONCE with a concrete reply.
-- Linear resource safety is enforced structurally: k cannot be invoked twice.
inductive LinearStep (S : Sig) (St E A : Type) (op : S.Op) : Type where
  | abort (r : Outcome A E) (st : St)
  | resume (reply : S.Reply op) (st : St)

structure LinearHandler (S : Sig) (St E A : Type) : Type where
  handle : (op : S.Op) → St → LinearStep S St E A op

def runLinear {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) : Comp S E A → St → Outcome A E × St
  | .done r, s => (r, s)
  | .perform op next, s =>
    match H.handle op s with
    | .abort r s' => (r, s')
    | .resume reply s' => runLinear H (next reply) s'

-- Count how many times each operation node invokes its continuation under runLinear.
def stepUses {S : Sig} {St E A : Type} {op : S.Op} : LinearStep S St E A op → Nat
  | .abort _ _ => 0
  | .resume _ _ => 1

theorem linear_at_most_once {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (op : S.Op) (s : St) :
    stepUses (H.handle op s) ≤ 1 := by
  cases H.handle op s with
  | abort _ _ => exact Nat.zero_le 1
  | resume _ _ => exact Nat.le_refl 1

-- Linear handlers preserve steering signals when reached at leaf outcomes.
theorem linear_preserves_steering {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (r : Outcome A E) (s : St)
    (steer : r.isSteering = true) :
    (runLinear H (.done r) s).1 = r ∧ (runLinear H (.done r) s).1.isSteering = true :=
  ⟨rfl, steer⟩

-- Derived Mechanism 2: Local mutable state (set!) as a LinearHandler.
inductive CellOp (V : Type) : Type where
  | get
  | put (v : V)

def cellSig (V : Type) : Sig where
  Op := CellOp V
  Reply
    | .get => V
    | .put _ => Unit

def stateHandler (V E A : Type) : LinearHandler (cellSig V) V E A where
  handle
    | .get, v => .resume v v
    | .put v', _ => .resume () v'

def getCell {V E : Type} : Comp (cellSig V) E V :=
  .perform .get Comp.pure

def putCell {V E : Type} (v : V) : Comp (cellSig V) E Unit :=
  .perform (.put v) Comp.pure

theorem get_after_put {V E : Type} (v0 v1 : V) :
    runLinear (stateHandler V E V) (Comp.bind (putCell v1) (fun _ => getCell)) v0 =
      (.ok v1, v1) := rfl

theorem put_put {V E : Type} (v0 v1 v2 : V) :
    runLinear (stateHandler V E Unit) (Comp.bind (putCell v1) (fun _ => putCell v2)) v0 =
      (.ok (), v2) := rfl

-- Derived Mechanism 3: Memoized delay/force thunk with re-entrant cycle detection
-- and non-memoization of errors.
inductive ThunkState (V : Type) : Type where
  | unforced
  | forcing
  | forced (v : V)
  deriving DecidableEq

inductive ThunkOp : Type where
  | force
  deriving DecidableEq

def thunkSig (V : Type) : Sig where
  Op := ThunkOp
  Reply := fun _ => V

inductive ThunkErr (E : Type) : Type where
  | user (e : E)
  | cycle
  deriving DecidableEq

-- Evaluate a thunk computation against a single-slot memo cell, tracking body invocations.
def forceThunk {V E : Type} (body : Outcome V E) :
    ThunkState V × Nat → Outcome V (ThunkErr E) × (ThunkState V × Nat)
  | (.forced v, calls) => (.ok v, (.forced v, calls))
  | (.forcing, calls) => (.err .cycle, (.forcing, calls))
  | (.unforced, calls) =>
    match body with
    | .ok v => (.ok v, (.forced v, calls + 1))
    | .err e => (.err (.user e), (.unforced, calls + 1))
    | .wait => (.wait, (.unforced, calls + 1))
    | .outOfFuel => (.outOfFuel, (.unforced, calls + 1))
    | .blocked => (.blocked, (.unforced, calls + 1))

def thunkHandler {V E A : Type} (body : Outcome V E) :
    LinearHandler (thunkSig V) (ThunkState V × Nat) (ThunkErr E) A where
  handle
    | .force, st =>
      match forceThunk body st with
      | (.ok v, st') => .resume v st'
      | (.err e, st') => .abort (.err e) st'
      | (.wait, st') => .abort .wait st'
      | (.outOfFuel, st') => .abort .outOfFuel st'
      | (.blocked, st') => .abort .blocked st'

def forceTwice {V E : Type} : Comp (thunkSig V) (ThunkErr E) (V × V) :=
  Comp.bind (.perform .force Comp.pure) fun a =>
    Comp.bind (.perform .force Comp.pure) fun b => Comp.pure (a, b)

theorem thunk_memo_once {V E : Type} (v : V) :
    runLinear (thunkHandler (E := E) (.ok v)) forceTwice (.unforced, 0) =
      (.ok (v, v), (.forced v, 1)) := rfl

theorem thunk_error_not_memoized {V E : Type} (e : E) :
    runLinear (thunkHandler (V := V) (A := V) (.err e)) (.perform .force Comp.pure) (.unforced, 0) =
      (.err (.user e), (.unforced, 1)) := rfl

theorem thunk_cycle_detected {V E : Type} (body : Outcome V E) (n : Nat) :
    runLinear (thunkHandler (V := V) (A := V) body) (.perform .force Comp.pure) (.forcing, n) =
      (.err .cycle, (.forcing, n)) := rfl

-- Derived Mechanism 4: Ephemeral two-world scoping (assuming edit).
-- Runs a sub-computation under (edit w) and restores the enclosing world w on return.
inductive ScopeOp (W : Type) : Type where
  | readWorld
  deriving DecidableEq

def scopeSig (W : Type) : Sig where
  Op := ScopeOp W
  Reply := fun _ => W

def scopeHandler (W E A : Type) : LinearHandler (scopeSig W) W E A where
  handle
    | .readWorld, w => .resume w w

def runAssuming {W E A : Type} (edit : W → W) (body : Comp (scopeSig W) E A) (w : W) :
    Outcome A E × W :=
  let (r, _) := runLinear (scopeHandler W E A) body (edit w)
  (r, w)

theorem assuming_restores_world {W E A : Type} (edit : W → W)
    (body : Comp (scopeSig W) E A) (w : W) :
    (runAssuming edit body w).2 = w := rfl

theorem assuming_sees_edited_world {W E : Type} (edit : W → W) (w : W) :
    runAssuming (E := E) edit (.perform .readWorld Comp.pure) w = (.ok (edit w), w) := rfl

theorem assuming_nested {W E A : Type} (e1 e2 : W → W)
    (body : Comp (scopeSig W) E A) (w : W) :
    (runAssuming e1 (.done (runAssuming e2 body (e1 w)).1) w).1 =
      (runAssuming (fun x => e2 (e1 x)) body w).1 := rfl

-- Derived Mechanism 5: Cooperative fuel metering (ExecutionLimits).
-- Consumes 1 unit of fuel per perform step; exhausts into uncatchable Outcome.outOfFuel.
def runFuel {S : Sig} {St E A : Type} (H : LinearHandler S St E A) :
    Nat → Comp S E A → St → Outcome A E × St
  | _, .done r, s => (r, s)
  | 0, .perform _ _, s => (.outOfFuel, s)
  | n + 1, .perform op next, s =>
    match H.handle op s with
    | .abort r s' => (r, s')
    | .resume reply s' => runFuel H n (next reply) s'

-- Counting exact perform steps along the executed path.
def stepsUsed {S : Sig} {St E A : Type} (H : LinearHandler S St E A) :
    Comp S E A → St → Nat
  | .done _, _ => 0
  | .perform op next, s =>
    match H.handle op s with
    | .abort _ _ => 1
    | .resume reply s' => 1 + stepsUsed H (next reply) s'

theorem fuel_sufficient {S : Sig} {St E A : Type} (H : LinearHandler S St E A)
    (m : Comp S E A) (s : St) (fuel : Nat) (ok : stepsUsed H m s ≤ fuel) :
    runFuel H fuel m s = runLinear H m s := by
  induction m generalizing s fuel with
  | done r =>
    cases fuel <;> rfl
  | perform op next ih =>
    cases fuel with
    | zero =>
      unfold stepsUsed at ok
      cases h : H.handle op s with
      | abort _ _ =>
        rw [h] at ok
        dsimp only at ok
        exact absurd ok (Nat.not_succ_le_zero 0)
      | resume _ _ =>
        rw [h] at ok
        dsimp only at ok
        rw [Nat.add_comm] at ok
        exact absurd ok (Nat.not_succ_le_zero _)
    | succ n =>
      unfold stepsUsed at ok
      unfold runFuel runLinear
      cases h : H.handle op s with
      | abort r s' => rfl
      | resume reply s' =>
        rw [h] at ok
        dsimp only at ok
        have ok' : stepsUsed H (next reply) s' ≤ n := by
          rw [Nat.add_comm] at ok
          exact Nat.le_of_succ_le_succ ok
        exact ih reply s' n ok'

theorem fuel_zero_exhausts {S : Sig} {St E A : Type} (H : LinearHandler S St E A)
    (op : S.Op) (next : S.Reply op → Comp S E A) (s : St) :
    runFuel H 0 (.perform op next) s = (.outOfFuel, s) := rfl

-- Catching errors inside a fuel-metered run NEVER swallows outOfFuel.
theorem fuel_exhaustion_uncatchable {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (op : S.Op) (next : S.Reply op → Comp S E A)
    (handler : E → Comp S E A) (s : St) :
    runFuel H 0 (Comp.catchComp (.perform op next) handler) s = (.outOfFuel, s) := rfl

namespace Controls

-- Negative Control 1: Collapsing outOfFuel into catchable err allows user code to swallow limits.
def badCatch {S : Sig} {E A : Type} (fallback : A) : Comp S E A → Comp S E A
  | .done (.ok a) => .done (.ok a)
  | .done (.err _) => .done (.ok fallback)
  | .done .outOfFuel => .done (.ok fallback) -- BUG: swallows steering signal!
  | .done .wait => .done .wait
  | .done .blocked => .done .blocked
  | .perform op next => .perform op (fun r => badCatch fallback (next r))

theorem swallowedSteering :
    badCatch (S := cellSig Nat) (E := Unit) 0 (.done .outOfFuel) = .done (.ok 0) ∧
    Comp.catchComp (S := cellSig Nat) (E := Unit) (.done .outOfFuel) (fun _ => .done (.ok 0)) = .done .outOfFuel :=
  ⟨rfl, rfl⟩

-- Negative Control 2: Multi-shot continuation resumption duplicates a single-use resource debit.
-- A one-shot spend operation debits 1 from a balance of 1.
inductive SpendOp : Type where | spend
def spendSig : Sig := ⟨SpendOp, fun _ => Unit⟩
def spendOnce : Comp spendSig Unit Nat :=
  .perform .spend fun () => .done (.ok 1)

-- Under any LinearHandler, a single spend operation debits at most once (spent <= 1).
def linearSpend : LinearHandler spendSig Nat Unit Nat where
  handle
    | .spend, spent => .resume () (spent + 1)

-- A broken 2-shot handler invokes the continuation twice, double-spending from 1 token.
def multiShotRun : Comp spendSig Unit Nat → Nat → Nat
  | .done _, spent => spent
  | .perform .spend next, spent =>
    let s1 := multiShotRun (next ()) (spent + 1)
    multiShotRun (next ()) (s1 + 1)

theorem multiShotLeak :
    (runLinear linearSpend spendOnce 0).2 = 1 ∧
    multiShotRun spendOnce 0 = 2 :=
  ⟨rfl, rfl⟩

end Controls

#print axioms Comp.pure_bind
#print axioms Comp.bind_pure
#print axioms Comp.bind_assoc
#print axioms Comp.catch_never_swallows_wait
#print axioms Comp.catch_never_swallows_fuel
#print axioms Comp.catch_never_swallows_blocked
#print axioms linear_at_most_once
#print axioms linear_preserves_steering
#print axioms get_after_put
#print axioms put_put
#print axioms thunk_memo_once
#print axioms thunk_error_not_memoized
#print axioms thunk_cycle_detected
#print axioms assuming_restores_world
#print axioms assuming_sees_edited_world
#print axioms assuming_nested
#print axioms fuel_sufficient
#print axioms fuel_exhaustion_uncatchable
#print axioms Controls.swallowedSteering
#print axioms Controls.multiShotLeak

end Lion.KernelV2.Effect
