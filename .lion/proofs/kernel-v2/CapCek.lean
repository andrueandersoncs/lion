import Effect

/- KERNEL.V2 (CapCek). Single-State CEK Capability-Attenuation Specification.
   Formalizes the 4-way interaction between:
     (1) capability-attenuated lazy thunks (`delay` / `force` / `ownerCaps` + cycle rollback),
     (2) deep one-shot algebraic effect handlers (`handle` / `perform` / `resume` + `reinstall`),
     (3) cross-`KernelState` continuation isolation (`ownerState == activeState`), and
     (4) delimited two-world `assuming` scoping (`mDone(runEval(body, env, forked))`).

   Proves constructive monotonicity (`0 sorry`, `0 Classical.choice`) that NO combination of
   `delay`/`force`, `handle`/`perform`/`resume`, nested `reinstall`, external `evalComp`
   resumption, `catch`, or `assuming` can escalate capabilities beyond `activeCaps ∩ originCaps`
   or leak a speculative `assuming` state, together with 3 constructive negative controls matching
   the Round 1, Round 2, and Round 3 adversarial counterexamples. -/
namespace Lion.KernelV2.CapCek

open Lion.KernelV2.Effect

/-! ## 1. Capability Meet-Semilattice (`CapSet`) -/

inductive Cap : Type where
  | pure
  | readDb
  | writeDb
  | state
  | eval
  | prove
  | clock
  deriving DecidableEq, Repr

structure CapSet : Type where
  allow : Cap → Bool

namespace CapSet

def le (a b : CapSet) : Prop :=
  ∀ c, a.allow c = true → b.allow c = true

def attenuate (a b : CapSet) : CapSet :=
  ⟨fun c => a.allow c && b.allow c⟩

def pureOnly : CapSet :=
  ⟨fun c => decide (c = .pure)⟩

def ruleSafe : CapSet :=
  ⟨fun c => decide (c = .pure ∨ c = .readDb)⟩

def hostAll : CapSet :=
  ⟨fun _ => true⟩

theorem le_refl (a : CapSet) : a.le a :=
  fun _ h => h

theorem le_trans {a b c : CapSet} (h1 : a.le b) (h2 : b.le c) : a.le c :=
  fun k hk => h2 k (h1 k hk)

theorem attenuate_le_left (a b : CapSet) : (a.attenuate b).le a := by
  intro c hc
  unfold attenuate at hc
  exact (Bool.and_eq_true _ _ ▸ hc).1

theorem attenuate_le_right (a b : CapSet) : (a.attenuate b).le b := by
  intro c hc
  unfold attenuate at hc
  exact (Bool.and_eq_true _ _ ▸ hc).2

theorem attenuate_idem (a : CapSet) : a.attenuate a = a := by
  cases a with
  | mk f =>
    unfold attenuate
    congr
    funext c
    exact Bool.and_self (f c)

theorem attenuate_comm (a b : CapSet) : a.attenuate b = b.attenuate a := by
  cases a; cases b
  unfold attenuate
  congr
  funext c
  exact Bool.and_comm _ _

theorem attenuate_mono {a1 a2 b1 b2 : CapSet}
    (ha : a1.le a2) (hb : b1.le b2) : (a1.attenuate b1).le (a2.attenuate b2) := by
  intro c hc
  unfold attenuate at hc ⊢
  dsimp only at hc ⊢
  have h := Bool.and_eq_true _ _ ▸ hc
  rw [ha c h.1, hb c h.2]
  rfl

end CapSet

/-! ## 2. Single-State CEK Abstract Syntax, Values, Frames & Machine -/

inductive CekVal : Type where
  | nat (n : Nat)
  | thunk (tid : Nat)
  | resume (cid : Nat)
  deriving DecidableEq, Repr

inductive ThunkStatus : Type where
  | unforced
  | forcing
  | forced (v : CekVal)
  deriving DecidableEq, Repr

abbrev CekEnv := List (Nat × CekVal)

def envLookup (env : CekEnv) (x : Nat) : Option CekVal :=
  match env with
  | [] => none
  | (k, v) :: rest => if k == x then some v else envLookup rest x

inductive CekExpr : Type where
  | lit (n : Nat)
  | var (x : Nat)
  | reqCap (c : Cap) (arg : CekExpr)
  | letIn (x : Nat) (rhs body : CekExpr)
  | raise (code : Nat)
  | catchE (body handler : CekExpr)
  | delay (tid : Nat) (ownerCaps : CapSet) (body : CekExpr)
  | force (e : CekExpr)
  | perform (op : Nat) (arg : CekExpr)
  | handle (op : Nat) (kVar : Nat) (body handlerBody : CekExpr)
      (retVar : Option Nat) (retBody : CekExpr)
  | appResume (kExpr argExpr : CekExpr)
  | assuming (body : CekExpr)

/-- Single-State CEK frame stack (no per-frame `activeState` / `handle.state` fields!). -/
inductive CekFrame : Type where
  | letBind (x : Nat) (body : CekExpr) (env : CekEnv)
  | reqCapWait (c : Cap)
  | forceWait
  | performWait (op : Nat)
  | appWaitArg (argExpr : CekExpr) (env : CekEnv)
  | appWaitApply (kVal : CekVal)
  | catchF (handler : CekExpr) (env : CekEnv)
  | handleF (op : Nat) (kVar : Nat) (handlerBody : CekExpr)
      (retVar : Option Nat) (retBody : CekExpr) (env : CekEnv)
      (ownerCaps : CapSet)
  | thunkExit (ownerCaps : CapSet) (prevCaps : CapSet)
      (tid : Option Nat) (alreadyForced : Bool)

structure ThunkSlot : Type where
  ownerCaps : CapSet
  body : CekExpr
  env : CekEnv
  status : ThunkStatus

structure ContSlot : Type where
  ownerState : Nat
  captured : List CekFrame
  used : Bool

structure CekMachine : Type where
  stateId : Nat
  caps : CapSet
  isSpeculative : Bool
  thunks : List (Nat × ThunkSlot)
  conts : List (Nat × ContSlot)
  nextContId : Nat
  nextStateId : Nat
  capLog : List (Cap × CapSet)

def lookupThunk (ts : List (Nat × ThunkSlot)) (tid : Nat) : Option ThunkSlot :=
  match ts with
  | [] => none
  | (k, s) :: rest => if k == tid then some s else lookupThunk rest tid

def updateThunkStatus (ts : List (Nat × ThunkSlot)) (tid : Nat) (st : ThunkStatus) :
    List (Nat × ThunkSlot) :=
  match ts with
  | [] => []
  | (k, s) :: rest =>
    if k == tid then (k, { s with status := st }) :: rest
    else (k, s) :: updateThunkStatus rest tid st

def upsertThunk (ts : List (Nat × ThunkSlot)) (tid : Nat) (slot : ThunkSlot) :
    List (Nat × ThunkSlot) :=
  (tid, slot) :: ts

def lookupCont (cs : List (Nat × ContSlot)) (cid : Nat) : Option ContSlot :=
  match cs with
  | [] => none
  | (k, s) :: rest => if k == cid then some s else lookupCont rest cid

def markContUsed (cs : List (Nat × ContSlot)) (cid : Nat) : List (Nat × ContSlot) :=
  match cs with
  | [] => []
  | (k, s) :: rest =>
    if k == cid then (k, { s with used := true }) :: rest
    else (k, s) :: markContUsed rest cid

/-! ## 3. Frame Unwinding, Handle Search & Capability-Narrowing Reinstall -/

/-- Unwinds a slice of frames (in LIFO order, head = innermost), restoring `prevCaps`
    and reverting any non-already-forced `.forcing` thunks back to `.unforced`. -/
def unwindFrames (m : CekMachine) : List CekFrame → CekMachine
  | [] => m
  | f :: rest =>
    let m1 :=
      match f with
      | .thunkExit _ prevCaps tidOpt alreadyForced =>
        let ts' :=
          match tidOpt, alreadyForced with
          | some tid, false =>
            match lookupThunk m.thunks tid with
            | some slot =>
              if slot.status == .forcing then updateThunkStatus m.thunks tid .unforced
              else m.thunks
            | none => m.thunks
          | _, _ => m.thunks
        { m with caps := prevCaps, thunks := ts' }
      | _ => m
    unwindFrames m1 rest

/-- Splits `frames` (innermost-first) at the nearest enclosing matching `handleF op`.
    Returns `(innerPrefix, handlerFrame, outerSuffix)`. -/
def splitAtHandle (op : Nat) : List CekFrame → Option (List CekFrame × CekFrame × List CekFrame)
  | [] => none
  | f :: rest =>
    match f with
    | .handleF op' _ _ _ _ _ _ =>
      if op' == op then some ([], f, rest)
      else
        match splitAtHandle op rest with
        | some (pre, hf, suf) => some (f :: pre, hf, suf)
        | none => none
    | _ =>
      match splitAtHandle op rest with
      | some (pre, hf, suf) => some (f :: pre, hf, suf)
      | none => none

/-- Reinstalls captured frames (stored outermost-first) onto `frames` (innermost-first):
    - Every `thunkExit` checks cycle, attenuates `m.caps := m.caps.attenuate ownerCaps`,
      and records `prevCaps := savedCaps`.
    - Every `handleF` narrows its snapshotted `ownerCaps := f.ownerCaps.attenuate m.caps`
      (preventing second-`perform` escalation!).
    - On cycle detection, rolls back `reentered` via `unwindFrames` restoring exact `m.caps`
      and leaving zero thunks stuck in `.forcing`. -/
def reinstallLoop (m : CekMachine) (frames : List CekFrame) (reentered : List CekFrame) :
    List CekFrame → Except Nat (CekMachine × List CekFrame)
  | [] => .ok (m, frames)
  | f :: rest =>
    match f with
    | .thunkExit ownerCaps _ tidOpt _ =>
      match tidOpt with
      | some tid =>
        match lookupThunk m.thunks tid with
        | some slot =>
          if slot.status == .forcing then
            .error 1 -- cycle: caller unwinds `reentered`
          else
            let savedCaps := m.caps
            let alreadyForced :=
              match slot.status with
              | .forced _ => true
              | _ => false
            let ts' := if alreadyForced then m.thunks else updateThunkStatus m.thunks tid .forcing
            let m' := { m with caps := savedCaps.attenuate ownerCaps, thunks := ts' }
            let nf := CekFrame.thunkExit ownerCaps savedCaps (some tid) alreadyForced
            reinstallLoop m' (nf :: frames) (nf :: reentered) rest
        | none =>
          let savedCaps := m.caps
          let m' := { m with caps := savedCaps.attenuate ownerCaps }
          let nf := CekFrame.thunkExit ownerCaps savedCaps none false
          reinstallLoop m' (nf :: frames) (nf :: reentered) rest
      | none =>
        let savedCaps := m.caps
        let m' := { m with caps := savedCaps.attenuate ownerCaps }
        let nf := CekFrame.thunkExit ownerCaps savedCaps none false
        reinstallLoop m' (nf :: frames) (nf :: reentered) rest
    | .handleF op kVar hBody retVar retBody env ownerCaps =>
      let nf := CekFrame.handleF op kVar hBody retVar retBody env (ownerCaps.attenuate m.caps)
      reinstallLoop m (nf :: frames) reentered rest
    | other =>
      reinstallLoop m (other :: frames) reentered rest

def reinstallFrames (m : CekMachine) (frames : List CekFrame) (captured : List CekFrame) :
    Option (CekMachine × List CekFrame) :=
  match reinstallLoop m frames [] captured with
  | .ok res => some res
  | .error _ => none

/-! ## 4. Single-State CEK Evaluator (`cekExec`) -/

inductive CekControl : Type where
  | eval (e : CekExpr) (env : CekEnv)
  | ret (o : Outcome CekVal Nat)
  | perf (op : Nat) (arg : CekVal)

/-- Runs the Single-State CEK machine for up to `fuel` steps, returning `(outcome, finalMachine)`.
    - `assuming` is strictly **delimited**: forks `stateId' = m.nextStateId` (`isSpeculative := true`,
      `caps := m.caps`), runs a fresh empty-stack `cekExec` (so any unhandled `perform` terminates
      with `.blocked` and NEVER escapes to an outer `handle`), and restores `m.stateId` and `m.caps`!
    - `applyResume` strictly requires `slot.ownerState == m.stateId` (cross-state or untagged
      continuations ALWAYS return `.blocked`).
    - `perform` prepends a cap-guard `thunkExit handlerOwnerCaps` to `captured` so `reinstall`
      monotonically preserves `handlerOwnerCaps`. -/
def cekExec : Nat → CekMachine → CekControl → List CekFrame → Outcome CekVal Nat × CekMachine
  | 0, m, _, frames =>
    (.outOfFuel, unwindFrames m frames)
  | fuel + 1, m, .eval e env, frames =>
    match e with
    | .lit n => cekExec fuel m (.ret (.ok (.nat n))) frames
    | .var x =>
      match envLookup env x with
      | some v => cekExec fuel m (.ret (.ok v)) frames
      | none => cekExec fuel m (.ret (.err 10)) frames
    | .reqCap c arg =>
      -- Fast-fail entry check (matching `mBindCap`) PLUS time-of-use check in `reqCapWait`.
      if m.caps.allow c then
        cekExec fuel m (.eval arg env) (.reqCapWait c :: frames)
      else
        cekExec fuel m (.ret .blocked) frames
    | .letIn x rhs body =>
      cekExec fuel m (.eval rhs env) (.letBind x body env :: frames)
    | .raise code =>
      cekExec fuel m (.ret (.err code)) frames
    | .catchE body handler =>
      cekExec fuel m (.eval body env) (.catchF handler env :: frames)
    | .delay tid ownerCaps body =>
      let slot : ThunkSlot := { ownerCaps := ownerCaps, body := body, env := env, status := .unforced }
      let m' := { m with thunks := upsertThunk m.thunks tid slot }
      cekExec fuel m' (.ret (.ok (.thunk tid))) frames
    | .force sub =>
      cekExec fuel m (.eval sub env) (.forceWait :: frames)
    | .perform op arg =>
      cekExec fuel m (.eval arg env) (.performWait op :: frames)
    | .handle op kVar body hBody retVar retBody =>
      let hf := CekFrame.handleF op kVar hBody retVar retBody env m.caps
      cekExec fuel m (.eval body env) (hf :: frames)
    | .appResume kExpr argExpr =>
      cekExec fuel m (.eval kExpr env) (.appWaitArg argExpr env :: frames)
    | .assuming body =>
      -- Delimited speculative evaluation on a fresh `stateId` with `caps := m.caps`.
      let forkedId := m.nextStateId
      let forked : CekMachine := {
        stateId := forkedId
        caps := m.caps
        isSpeculative := true
        thunks := m.thunks
        conts := m.conts
        nextContId := m.nextContId
        nextStateId := forkedId + 1
        capLog := m.capLog
      }
      let (out, forked') := cekExec fuel forked (.eval body env) []
      let m' := {
        m with
        conts := forked'.conts
        nextContId := forked'.nextContId
        nextStateId := forked'.nextStateId
        capLog := forked'.capLog
      }
      cekExec fuel m' (.ret out) frames
  | fuel + 1, m, .perf op _arg, frames =>
    match splitAtHandle op frames with
    | none =>
      -- Unhandled perform on this delimited CEK stack -> blocked!
      (.blocked, unwindFrames m frames)
    | some (innerPrefix, hf, outerSuffix) =>
      match hf with
      | .handleF _ kVar hBody _ _ hEnv ownerCaps =>
        let mUnwound := unwindFrames m innerPrefix
        let rawCaptured := hf :: innerPrefix.reverse
        let capGuard := CekFrame.thunkExit ownerCaps ownerCaps none false
        let cid := mUnwound.nextContId
        let slot : ContSlot := {
          ownerState := mUnwound.stateId
          captured := capGuard :: rawCaptured
          used := false
        }
        let m' := {
          mUnwound with
          conts := (cid, slot) :: mUnwound.conts
          nextContId := cid + 1
        }
        cekExec fuel m' (.eval hBody ((kVar, .resume cid) :: hEnv)) outerSuffix
      | _ =>
        (.blocked, unwindFrames m frames)
  | _ + 1, m, .ret (.ok v), [] =>
    (.ok v, m)
  | fuel + 1, m, .ret (.ok v), f :: rest =>
    match f with
    | .letBind x body env =>
      cekExec fuel m (.eval body ((x, v) :: env)) rest
    | .reqCapWait c =>
      -- Time-of-use capability check: prevents check-before-eval TOCTOU across `perform`/`resume`.
      if m.caps.allow c then
        let m' := { m with capLog := (c, m.caps) :: m.capLog }
        cekExec fuel m' (.ret (.ok v)) rest
      else
        cekExec fuel m (.ret .blocked) rest
    | .forceWait =>
      match v with
      | .thunk tid =>
        match lookupThunk m.thunks tid with
        | none => cekExec fuel m (.ret (.err 11)) rest
        | some slot =>
          match slot.status with
          | .forced fv => cekExec fuel m (.ret (.ok fv)) rest
          | .forcing => cekExec fuel m (.ret (.err 12)) rest
          | .unforced =>
            let savedCaps := m.caps
            let ts' := updateThunkStatus m.thunks tid .forcing
            let m' := { m with caps := savedCaps.attenuate slot.ownerCaps, thunks := ts' }
            let tf := CekFrame.thunkExit slot.ownerCaps savedCaps (some tid) false
            cekExec fuel m' (.eval slot.body slot.env) (tf :: rest)
      | _ => cekExec fuel m (.ret (.err 13)) rest
    | .performWait op =>
      cekExec fuel m (.perf op v) rest
    | .appWaitArg argExpr env =>
      cekExec fuel m (.eval argExpr env) (.appWaitApply v :: rest)
    | .appWaitApply kVal =>
      match kVal with
      | .resume cid =>
        match lookupCont m.conts cid with
        | none => cekExec fuel m (.ret .blocked) rest
        | some slot =>
          if slot.ownerState != m.stateId then
            cekExec fuel m (.ret .blocked) rest
          else if slot.used then
            cekExec fuel m (.ret (.err 14)) rest
          else
            let mUsed := { m with conts := markContUsed m.conts cid }
            match reinstallFrames mUsed rest slot.captured with
            | none => cekExec fuel mUsed (.ret (.err 12)) rest
            | some (mRe, framesRe) => cekExec fuel mRe (.ret (.ok v)) framesRe
      | _ => cekExec fuel m (.ret (.err 15)) rest
    | .catchF _ _ =>
      cekExec fuel m (.ret (.ok v)) rest
    | .handleF _ _ _ retVar retBody hEnv _ =>
      match retVar with
      | none => cekExec fuel m (.ret (.ok v)) rest
      | some rv => cekExec fuel m (.eval retBody ((rv, v) :: hEnv)) rest
    | .thunkExit _ prevCaps tidOpt alreadyForced =>
      let ts' :=
        match tidOpt, alreadyForced with
        | some tid, false =>
          if m.isSpeculative then updateThunkStatus m.thunks tid .unforced
          else
            match lookupThunk m.thunks tid with
            | some slot =>
              if slot.status == .forcing then updateThunkStatus m.thunks tid (.forced v)
              else m.thunks
            | none => m.thunks
        | _, _ => m.thunks
      let m' := { m with caps := prevCaps, thunks := ts' }
      cekExec fuel m' (.ret (.ok v)) rest
  | _ + 1, m, .ret (.err e), [] =>
    (.err e, m)
  | fuel + 1, m, .ret (.err e), f :: rest =>
    match f with
    | .catchF handler env =>
      cekExec fuel m (.eval handler env) rest
    | .thunkExit _ _ _ _ =>
      let m' := unwindFrames m [f]
      cekExec fuel m' (.ret (.err e)) rest
    | _ =>
      cekExec fuel m (.ret (.err e)) rest
  | _ + 1, m, .ret .wait, frames =>
    (.wait, unwindFrames m frames)
  | _ + 1, m, .ret .outOfFuel, frames =>
    (.outOfFuel, unwindFrames m frames)
  | _ + 1, m, .ret .blocked, frames =>
    (.blocked, unwindFrames m frames)

/-! ## 5. Capability-Preservation & Stack-Unwind Theorems -/

/-- All capability-bearing frames on `frames` (and `m.caps` itself) stay below upper bound `B`. -/
def FramesBounded (B : CapSet) : List CekFrame → Prop
  | [] => True
  | f :: rest =>
    (match f with
     | .handleF _ _ _ _ _ _ oc => oc.le B
     | .thunkExit _ prev _ _ => prev.le B
     | _ => True) ∧ FramesBounded B rest

/-- All frames strictly above an optional bottom cap-guard `thunkExit` stay below upper bound `B`;
    a lone bottom `thunkExit` may hold any `prevCaps` (e.g. `CapSet.hostAll`), because popping it
    exits directly to `[]` with zero further capability-checked steps. -/
def FramesBoundedBelowGuard (B : CapSet) : List CekFrame → Prop
  | [] => True
  | [.thunkExit _ _ _ _] => True
  | f :: rest =>
    (match f with
     | .handleF _ _ _ _ _ _ oc => oc.le B
     | .thunkExit _ prev _ _ => prev.le B
     | _ => True) ∧ FramesBoundedBelowGuard B rest

theorem framesBounded_imp_belowGuard {B : CapSet} :
    ∀ {frames : List CekFrame}, FramesBounded B frames → FramesBoundedBelowGuard B frames
  | [], _ => trivial
  | [.thunkExit _ _ _ _], _ => trivial
  | .thunkExit _ _ _ _ :: _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .letBind _ _ _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .reqCapWait _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .forceWait :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .performWait _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .appWaitArg _ _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .appWaitApply _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .catchF _ _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩
  | .handleF _ _ _ _ _ _ _ :: _, ⟨hf, hr⟩ => ⟨hf, framesBounded_imp_belowGuard hr⟩

def LogBounded (B : CapSet) (log : List (Cap × CapSet)) : Prop :=
  ∀ entry, entry ∈ log → B.allow entry.1 = true ∧ entry.2.le B

theorem unwindFrames_caps_le {B : CapSet} :
    ∀ (frames : List CekFrame) (m : CekMachine),
      m.caps.le B → FramesBounded B frames → (unwindFrames m frames).caps.le B
  | [], _, hm, _ => hm
  | f :: rest, m, hm, ⟨hf, hrest⟩ => by
    unfold unwindFrames
    cases f with
    | thunkExit oc prev tid af =>
      exact unwindFrames_caps_le rest _ hf hrest
    | letBind _ _ _ => exact unwindFrames_caps_le rest m hm hrest
    | reqCapWait _ => exact unwindFrames_caps_le rest m hm hrest
    | forceWait => exact unwindFrames_caps_le rest m hm hrest
    | performWait _ => exact unwindFrames_caps_le rest m hm hrest
    | appWaitArg _ _ => exact unwindFrames_caps_le rest m hm hrest
    | appWaitApply _ => exact unwindFrames_caps_le rest m hm hrest
    | catchF _ _ => exact unwindFrames_caps_le rest m hm hrest
    | handleF _ _ _ _ _ _ _ => exact unwindFrames_caps_le rest m hm hrest

theorem unwindFrames_preserves_capLog :
    ∀ (frames : List CekFrame) (m : CekMachine),
      (unwindFrames m frames).capLog = m.capLog
  | [], _ => rfl
  | f :: rest, m => by
    unfold unwindFrames
    cases f <;> exact unwindFrames_preserves_capLog rest _

theorem unwindFrames_preserves_stateId :
    ∀ (frames : List CekFrame) (m : CekMachine),
      (unwindFrames m frames).stateId = m.stateId
  | [], _ => rfl
  | f :: rest, m => by
    unfold unwindFrames
    cases f <;> exact unwindFrames_preserves_stateId rest _

theorem unwindFrames_caps_eq_of_caps_eq :
    ∀ (frames : List CekFrame) (m1 m2 : CekMachine),
      m1.caps = m2.caps →
      (unwindFrames m1 frames).caps = (unwindFrames m2 frames).caps
  | [], _, _, h => h
  | f :: rest, m1, m2, h => by
    unfold unwindFrames
    cases f with
    | thunkExit _ prev _ _ => exact unwindFrames_caps_eq_of_caps_eq rest _ _ rfl
    | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _
    | catchF _ _ | handleF _ _ _ _ _ _ _ => exact unwindFrames_caps_eq_of_caps_eq rest m1 m2 h

theorem splitAtHandle_belowGuard {B : CapSet} {op : Nat} :
    ∀ {frames inner suf : List CekFrame} {hf : CekFrame},
      FramesBoundedBelowGuard B frames →
      splitAtHandle op frames = some (inner, hf, suf) →
      FramesBounded B inner ∧ FramesBounded B [hf] ∧ FramesBoundedBelowGuard B suf
  | [], _, _, _, _, h => by cases h
  | [.thunkExit _ _ _ _], _, _, _, _, h => by cases h
  | .handleF op' kVar hBody retVar retBody env oc :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h => by
    unfold splitAtHandle at h
    dsimp only at h
    cases hEq : (op' == op) with
    | true =>
      simp only [hEq, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl, rfl⟩ := h
      exact ⟨trivial, ⟨hfb, trivial⟩, hrb⟩
    | false =>
      simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h
      cases hs : splitAtHandle op rest with
      | none => simp [hs] at h
      | some triple =>
        rcases triple with ⟨pre, hf0, suf0⟩
        simp only [hs, Option.some.injEq, Prod.mk.injEq] at h
        obtain ⟨rfl, rfl, rfl⟩ := h
        have ⟨h1, h2, h3⟩ := splitAtHandle_belowGuard hrb hs
        exact ⟨⟨hfb, h1⟩, h2, h3⟩
  | .thunkExit oc prev tid af :: g :: gs, inner, suf, hf, ⟨hfb, hrb⟩, h => by
    unfold splitAtHandle at h
    dsimp only at h
    cases hs : splitAtHandle op (g :: gs) with
    | none => simp [hs] at h
    | some triple =>
      rcases triple with ⟨pre, hf0, suf0⟩
      simp only [hs, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl, rfl⟩ := h
      have ⟨h1, h2, h3⟩ := splitAtHandle_belowGuard hrb hs
      exact ⟨⟨hfb, h1⟩, h2, h3⟩
  | .letBind _ _ _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .reqCapWait _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .forceWait :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .performWait _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .appWaitArg _ _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .appWaitApply _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h
  | .catchF _ _ :: rest, inner, suf, hf, ⟨hfb, hrb⟩, h => by
    unfold splitAtHandle at h
    dsimp only at h
    cases hs : splitAtHandle op rest with
    | none => simp [hs] at h
    | some triple =>
      rcases triple with ⟨pre, hf0, suf0⟩
      simp only [hs, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl, rfl⟩ := h
      have ⟨h1, h2, h3⟩ := splitAtHandle_belowGuard hrb hs
      exact ⟨⟨hfb, h1⟩, h2, h3⟩

theorem reinstallLoop_belowGuard {B : CapSet} :
    ∀ (captured : List CekFrame) (m : CekMachine) (frames reentered : List CekFrame)
      (m' : CekMachine) (frames' : List CekFrame),
      m.caps.le B →
      FramesBoundedBelowGuard B frames →
      reinstallLoop m frames reentered captured = .ok (m', frames') →
      m'.caps.le B ∧ FramesBoundedBelowGuard B frames' ∧ m'.capLog = m.capLog
  | [], m, frames, _, m', frames', hm, hf, h => by
    simp only [reinstallLoop, Except.ok.injEq, Prod.mk.injEq] at h
    obtain ⟨rfl, rfl⟩ := h
    exact ⟨hm, hf, rfl⟩
  | f :: rest, m, frames, reentered, m', frames', hm, hf, h => by
    unfold reinstallLoop at h
    cases f with
    | thunkExit oc _ tidOpt _ =>
      have hPushThunk : ∀ (tidO : Option Nat) (af : Bool),
          FramesBoundedBelowGuard B (.thunkExit oc m.caps tidO af :: frames) := by
        intro tidO af
        cases frames with
        | nil => trivial
        | cons g gs => exact ⟨hm, hf⟩
      cases tidOpt with
      | none =>
        dsimp only at h
        have hCaps' : (m.caps.attenuate oc).le B :=
          CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
        exact reinstallLoop_belowGuard rest { m with caps := m.caps.attenuate oc } _ _ m' frames'
          hCaps' (hPushThunk none false) h
      | some tid =>
        dsimp only at h
        cases hl : lookupThunk m.thunks tid with
        | none =>
          simp only [hl] at h
          have hCaps' : (m.caps.attenuate oc).le B :=
            CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
          exact reinstallLoop_belowGuard rest { m with caps := m.caps.attenuate oc } _ _ m' frames'
            hCaps' (hPushThunk none false) h
        | some slot =>
          simp only [hl] at h
          cases hF : (slot.status == .forcing) with
          | true => simp [hF] at h
          | false =>
            simp only [hF, Bool.false_eq_true, ↓reduceIte] at h
            have hCaps' : (m.caps.attenuate oc).le B :=
              CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
            exact reinstallLoop_belowGuard rest
              { m with caps := m.caps.attenuate oc,
                       thunks := if (match slot.status with | .forced _ => true | _ => false)
                                 then m.thunks else updateThunkStatus m.thunks tid .forcing }
              _ _ m' frames' hCaps'
              (hPushThunk (some tid) (match slot.status with | .forced _ => true | _ => false)) h
    | handleF op kVar hBody retVar retBody env oc =>
      dsimp only at h
      have hOc' : (oc.attenuate m.caps).le B :=
        CapSet.le_trans (CapSet.attenuate_le_right oc m.caps) hm
      refine reinstallLoop_belowGuard rest m _ reentered m' frames' hm ?_ h
      exact ⟨hOc', hf⟩
    | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _ | catchF _ _ =>
      dsimp only at h
      refine reinstallLoop_belowGuard rest m _ reentered m' frames' hm ?_ h
      exact ⟨trivial, hf⟩

/-- Theorem 4 (`cek_reinstall_narrows_handle_caps`): `reinstallLoop` preserves the cap bound `B`
    on `m.caps`, narrows every reinstalled `handleF` frame's `ownerCaps` to `≤ B`, and keeps
    every pushed `thunkExit.prevCaps ≤ B` and `capLog` unchanged! -/
theorem cek_reinstall_narrows_handle_caps {B : CapSet} :
    ∀ (captured : List CekFrame) (m : CekMachine) (frames reentered : List CekFrame)
      (m' : CekMachine) (frames' : List CekFrame),
      m.caps.le B →
      FramesBounded B frames →
      reinstallLoop m frames reentered captured = .ok (m', frames') →
      m'.caps.le B ∧ FramesBounded B frames' ∧ m'.capLog = m.capLog
  | [], m, frames, _, m', frames', hm, hf, h => by
    simp only [reinstallLoop, Except.ok.injEq, Prod.mk.injEq] at h
    obtain ⟨rfl, rfl⟩ := h
    exact ⟨hm, hf, rfl⟩
  | f :: rest, m, frames, reentered, m', frames', hm, hf, h => by
    unfold reinstallLoop at h
    cases f with
    | thunkExit oc _ tidOpt _ =>
      cases tidOpt with
      | none =>
        dsimp only at h
        have hCaps' : (m.caps.attenuate oc).le B :=
          CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
        refine cek_reinstall_narrows_handle_caps rest { m with caps := m.caps.attenuate oc } _ _ m' frames' hCaps' ?_ h
        exact ⟨hm, hf⟩
      | some tid =>
        dsimp only at h
        cases hl : lookupThunk m.thunks tid with
        | none =>
          simp only [hl] at h
          have hCaps' : (m.caps.attenuate oc).le B :=
            CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
          refine cek_reinstall_narrows_handle_caps rest { m with caps := m.caps.attenuate oc } _ _ m' frames' hCaps' ?_ h
          exact ⟨hm, hf⟩
        | some slot =>
          simp only [hl] at h
          cases hF : (slot.status == .forcing) with
          | true => simp [hF] at h
          | false =>
            simp only [hF, Bool.false_eq_true, ↓reduceIte] at h
            have hCaps' : (m.caps.attenuate oc).le B :=
              CapSet.le_trans (CapSet.attenuate_le_left m.caps oc) hm
            refine cek_reinstall_narrows_handle_caps rest
              { m with caps := m.caps.attenuate oc,
                       thunks := if (match slot.status with | .forced _ => true | _ => false)
                                 then m.thunks else updateThunkStatus m.thunks tid .forcing }
              _ _ m' frames' hCaps' ?_ h
            exact ⟨hm, hf⟩
    | handleF op kVar hBody retVar retBody env oc =>
      dsimp only at h
      have hOc' : (oc.attenuate m.caps).le B :=
        CapSet.le_trans (CapSet.attenuate_le_right oc m.caps) hm
      refine cek_reinstall_narrows_handle_caps rest m _ reentered m' frames' hm ?_ h
      exact ⟨hOc', hf⟩
    | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _ | catchF _ _ =>
      dsimp only at h
      refine cek_reinstall_narrows_handle_caps rest m _ reentered m' frames' hm ?_ h
      exact ⟨trivial, hf⟩

theorem cek_no_cap_escalation_below_guard {B : CapSet} :
    ∀ (fuel : Nat) (m : CekMachine) (ctrl : CekControl) (frames : List CekFrame),
      m.caps.le B →
      FramesBoundedBelowGuard B frames →
      LogBounded B m.capLog →
      LogBounded B (cekExec fuel m ctrl frames).2.capLog
  | 0, m, _, frames, _, _, hLog => by
    simp only [cekExec, unwindFrames_preserves_capLog]
    exact hLog
  | fuel + 1, m, .eval e env, frames, hm, hf, hLog => by
    cases e with
    | lit n =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ frames hm hf hLog
    | var x =>
      simp only [cekExec]
      cases hL : envLookup env x <;> (simp only [hL]; exact cek_no_cap_escalation_below_guard fuel m _ frames hm hf hLog)
    | reqCap c arg =>
      simp only [cekExec]
      cases hA : m.caps.allow c with
      | false =>
        simp only [hA, Bool.false_eq_true, ↓reduceIte]
        exact cek_no_cap_escalation_below_guard fuel m _ frames hm hf hLog
      | true =>
        simp only [hA, ↓reduceIte]
        exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | letIn x rhs body =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | raise code =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ frames hm hf hLog
    | catchE body handler =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | delay tid oc body =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel _ _ frames hm hf hLog
    | force sub =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | perform op arg =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | handle op kVar body hBody retVar retBody =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨hm, hf⟩ hLog
    | appResume kExpr argExpr =>
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hf⟩ hLog
    | assuming body =>
      simp only [cekExec]
      have hSub := cek_no_cap_escalation_below_guard fuel
        { stateId := m.nextStateId, caps := m.caps, isSpeculative := true,
          thunks := m.thunks, conts := m.conts, nextContId := m.nextContId,
          nextStateId := m.nextStateId + 1, capLog := m.capLog }
        (.eval body env) [] hm trivial hLog
      exact cek_no_cap_escalation_below_guard fuel _ _ frames hm hf hSub
  | fuel + 1, m, .perf op arg, frames, hm, hf, hLog => by
    simp only [cekExec]
    cases hs : splitAtHandle op frames with
    | none =>
      simp only [hs, unwindFrames_preserves_capLog]
      exact hLog
    | some triple =>
      rcases triple with ⟨inner, hframe, outer⟩
      have ⟨hInner, _, hOuter⟩ := splitAtHandle_belowGuard hf hs
      simp only [hs]
      cases hframe with
      | handleF _ kVar hBody _ _ hEnv oc =>
        dsimp only
        have hm' : (unwindFrames m inner).caps.le B := unwindFrames_caps_le inner m hm hInner
        have hLog' : LogBounded B (unwindFrames m inner).capLog := by
          rw [unwindFrames_preserves_capLog]; exact hLog
        exact cek_no_cap_escalation_below_guard fuel _ _ outer hm' hOuter hLog'
      | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _
      | catchF _ _ | thunkExit _ _ _ _ =>
        simp only [unwindFrames_preserves_capLog]
        exact hLog
  | _ + 1, _, .ret (.ok _), [], _, _, hLog => hLog
  | fuel + 1, m, .ret (.ok v), f :: rest, hm, hf, hLog => by
    cases f with
    | letBind x body env =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
    | reqCapWait c =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]
      cases hA : m.caps.allow c with
      | false =>
        simp only [hA, Bool.false_eq_true, ↓reduceIte]
        exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
      | true =>
        simp only [hA, ↓reduceIte]
        have hLog' : LogBounded B ((c, m.caps) :: m.capLog) := by
          intro entry hMem
          cases hMem with
          | head => exact ⟨hm c hA, hm⟩
          | tail _ ht => exact hLog entry ht
        exact cek_no_cap_escalation_below_guard fuel _ _ rest hm hrb hLog'
    | forceWait =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]
      cases v with
      | nat _ | resume _ => exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
      | thunk tid =>
        cases hl : lookupThunk m.thunks tid with
        | none => simp only [hl]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
        | some slot =>
          simp only [hl]
          cases hs : slot.status with
          | forced _ | forcing => simp only [hs]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
          | unforced =>
            simp only [hs]
            have hCaps' : (m.caps.attenuate slot.ownerCaps).le B :=
              CapSet.le_trans (CapSet.attenuate_le_left m.caps slot.ownerCaps) hm
            have hFrames' : FramesBoundedBelowGuard B (.thunkExit slot.ownerCaps m.caps (some tid) false :: rest) := by
              cases rest with
              | nil => trivial
              | cons g gs => exact ⟨hm, hrb⟩
            exact cek_no_cap_escalation_below_guard fuel _ _ _ hCaps' hFrames' hLog
    | performWait op =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
    | appWaitArg argExpr env =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ _ hm ⟨trivial, hrb⟩ hLog
    | appWaitApply kVal =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]
      cases kVal with
      | nat _ | thunk _ => exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
      | resume cid =>
        cases hc : lookupCont m.conts cid with
        | none => simp only [hc]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
        | some slot =>
          simp only [hc]
          cases hOwn : (slot.ownerState != m.stateId) with
          | true =>
            simp only [hOwn, ↓reduceIte]
            exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
          | false =>
            simp only [hOwn, Bool.false_eq_true, ↓reduceIte]
            cases hU : slot.used with
            | true =>
              simp only [hU, ↓reduceIte]
              exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
            | false =>
              simp only [hU, Bool.false_eq_true, ↓reduceIte, reinstallFrames]
              cases hr : reinstallLoop { m with conts := markContUsed m.conts cid } rest [] slot.captured with
              | error _ =>
                simp only [hr]
                exact cek_no_cap_escalation_below_guard fuel _ _ rest hm hrb hLog
              | ok res =>
                rcases res with ⟨mRe, framesRe⟩
                simp only [hr]
                have ⟨hmRe, hfRe, hLogEq⟩ := reinstallLoop_belowGuard
                  slot.captured { m with conts := markContUsed m.conts cid } rest [] mRe framesRe hm hrb hr
                have hLogRe : LogBounded B mRe.capLog := by rw [hLogEq]; exact hLog
                exact cek_no_cap_escalation_below_guard fuel mRe _ framesRe hmRe hfRe hLogRe
    | catchF _ _ =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
    | handleF _ _ _ retVar retBody hEnv _ =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]
      cases retVar <;> exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
    | thunkExit _ prev tidOpt af =>
      cases rest with
      | nil =>
        simp only [cekExec]
        cases fuel with
        | zero => simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog
        | succ _ => simp only [cekExec]; exact hLog
      | cons g gs =>
        obtain ⟨hfb, hrb⟩ := hf
        simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel _ _ (g :: gs) hfb hrb hLog
  | _ + 1, _, .ret (.err _), [], _, _, hLog => hLog
  | fuel + 1, m, .ret (.err e), f :: rest, hm, hf, hLog => by
    cases f with
    | catchF handler env =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
    | thunkExit oc prev tid af =>
      cases rest with
      | nil =>
        simp only [cekExec]
        cases fuel with
        | zero => simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog
        | succ _ => simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog
      | cons g gs =>
        obtain ⟨hfb, hrb⟩ := hf
        simp only [cekExec]
        have hm' : (unwindFrames m [.thunkExit oc prev tid af]).caps.le B :=
          unwindFrames_caps_le [.thunkExit oc prev tid af] m hm ⟨hfb, trivial⟩
        have hLog' : LogBounded B (unwindFrames m [.thunkExit oc prev tid af]).capLog := by
          rw [unwindFrames_preserves_capLog]; exact hLog
        exact cek_no_cap_escalation_below_guard fuel _ _ (g :: gs) hm' hrb hLog'
    | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _
    | handleF _ _ _ _ _ _ _ =>
      obtain ⟨_, hrb⟩ := hf
      simp only [cekExec]; exact cek_no_cap_escalation_below_guard fuel m _ rest hm hrb hLog
  | _ + 1, m, .ret .wait, frames, _, _, hLog => by
    simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog
  | _ + 1, m, .ret .outOfFuel, frames, _, _, hLog => by
    simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog
  | _ + 1, m, .ret .blocked, frames, _, _, hLog => by
    simp only [cekExec, unwindFrames_preserves_capLog]; exact hLog

/-- Theorem 1 (`cek_no_cap_escalation`): Starting from ANY machine state whose `caps ≤ B`,
    frame stack is bounded by `B`, and existing `capLog` is bounded by `B`, EVERY capability
    executed during `cekExec` (across `reqCap` with arbitrary `arg` subexpressions, `delay`/`force`,
    `handle`/`perform`/`resume`, nested `reinstall`, `catch`, and delimited `assuming`)
    satisfies `B.allow c = true` and `cs ≤ B`! -/
theorem cek_no_cap_escalation {B : CapSet}
    (fuel : Nat) (m : CekMachine) (ctrl : CekControl) (frames : List CekFrame)
    (hm : m.caps.le B) (hf : FramesBounded B frames) (hLog : LogBounded B m.capLog) :
    LogBounded B (cekExec fuel m ctrl frames).2.capLog :=
  cek_no_cap_escalation_below_guard fuel m ctrl frames hm (framesBounded_imp_belowGuard hf) hLog

/-- Theorem 7 (`cek_guarded_cont_no_escalation`): Universally proves that the leading `capGuard`
    frame (`.thunkExit guardCaps guardCaps none false`) on ANY captured continuation (internal
    `handle.ownerCaps` OR external `rootCaps`) enforces `LogBounded guardCaps` across the ENTIRE
    resumed execution — EVEN when resumed on an arbitrary `m` with `m.caps = CapSet.hostAll`!
    Deleting `capGuard` invalidates this theorem (making `capGuard` load-bearing universally). -/
theorem cek_guarded_cont_no_escalation (guardCaps : CapSet) (fuel : Nat)
    (m : CekMachine) (rawRest : List CekFrame) (arg : CekVal)
    (m' : CekMachine) (frames' : List CekFrame)
    (hLog : LogBounded guardCaps m.capLog)
    (hRe : reinstallLoop m [] [] (.thunkExit guardCaps guardCaps none false :: rawRest) =
      .ok (m', frames')) :
    LogBounded guardCaps (cekExec fuel m' (.ret (.ok arg)) frames').2.capLog := by
  unfold reinstallLoop at hRe
  dsimp only at hRe
  have hm1 : (m.caps.attenuate guardCaps).le guardCaps := CapSet.attenuate_le_right m.caps guardCaps
  have ⟨hm', hf', hLogEq⟩ := reinstallLoop_belowGuard rawRest
    { m with caps := m.caps.attenuate guardCaps }
    [.thunkExit guardCaps m.caps none false] [.thunkExit guardCaps m.caps none false]
    m' frames' hm1 trivial hRe
  have hLog' : LogBounded guardCaps m'.capLog := by rw [hLogEq]; exact hLog
  exact cek_no_cap_escalation_below_guard fuel m' (.ret (.ok arg)) frames' hm' hf' hLog'

/-- Theorem 2 (`cek_cross_state_resume_blocked`): Applying a continuation whose `ownerState ≠ m.stateId`
    (or an unknown/untagged continuation id) immediately transitions to `.blocked` without mutating
    `capLog` or reinstalling any frames. -/
theorem cek_cross_state_resume_blocked (fuel : Nat) (m : CekMachine)
    (cid : Nat) (arg : CekVal) (frames : List CekFrame)
    (hMismatch : ∀ slot, lookupCont m.conts cid = some slot → slot.ownerState ≠ m.stateId) :
    cekExec (fuel + 2) m (.ret (.ok arg)) (.appWaitApply (.resume cid) :: frames) =
      (.blocked, unwindFrames m frames) := by
  simp only [cekExec]
  cases hc : lookupCont m.conts cid with
  | none => rfl
  | some slot =>
    have hNe : (slot.ownerState != m.stateId) = true := by
      simp [bne_iff_ne, hMismatch slot hc]
    simp only [hNe, ↓reduceIte, cekExec]

/-- Theorem 3 (`cek_assuming_delimited_no_escape`): An unhandled `perform` inside `assuming`
    ALWAYS terminates with `.blocked` without reaching an outer `handle` on the parent state,
    and preserves the parent machine's `stateId`, unwound `caps`, and `capLog`. -/
theorem cek_assuming_delimited_no_escape (fuel : Nat) (m : CekMachine)
    (op argVal : Nat) (env : CekEnv) (outerFrames : List CekFrame) :
    let r := cekExec (fuel + 5) m (.eval (.assuming (.perform op (.lit argVal))) env) outerFrames
    r.1 = .blocked ∧
    r.2.stateId = m.stateId ∧
    r.2.caps = (unwindFrames m outerFrames).caps ∧
    r.2.capLog = m.capLog := by
  simp only [cekExec, splitAtHandle, unwindFrames, unwindFrames_preserves_capLog,
    unwindFrames_preserves_stateId]
  exact ⟨trivial, trivial, unwindFrames_caps_eq_of_caps_eq outerFrames _ m rfl, trivial⟩

/-- Theorem 5 (`cek_unwind_restores_caps_and_thunks`): Unwinding a single `thunkExit` frame
    (or nested `thunkExit` slice) restores the exact pre-entry `prevCaps` and clears `.forcing`
    on non-already-forced thunks. -/
theorem cek_unwind_restores_caps_and_thunks (m : CekMachine) (oc prev : CapSet) (tid : Nat)
    (slot : ThunkSlot) (hForcing : lookupThunk m.thunks tid = some { slot with status := .forcing }) :
    let m' := unwindFrames m [.thunkExit oc prev (some tid) false]
    m'.caps = prev ∧
    lookupThunk m'.thunks tid = some { slot with status := .unforced } := by
  have hUpd : ∀ (ts : List (Nat × ThunkSlot)),
      lookupThunk ts tid = some { slot with status := .forcing } →
      lookupThunk (updateThunkStatus ts tid .unforced) tid = some { slot with status := .unforced } := by
    intro ts
    induction ts with
    | nil => intro h; cases h
    | cons hd tl ih =>
      rcases hd with ⟨k, s⟩
      intro h
      unfold lookupThunk at h
      unfold updateThunkStatus
      cases hEq : (k == tid) with
      | true =>
        simp only [hEq, ↓reduceIte, Option.some.injEq] at h
        subst h
        simp [lookupThunk, hEq]
      | false =>
        simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢
        simp only [lookupThunk, hEq, Bool.false_eq_true, ↓reduceIte]
        exact ih h
  simp only [unwindFrames, hForcing, beq_self_eq_true, ↓reduceIte]
  exact ⟨trivial, hUpd m.thunks hForcing⟩

def HandlesBounded (B : CapSet) : List CekFrame → Prop
  | [] => True
  | f :: rest =>
    (match f with
     | .handleF _ _ _ _ _ _ oc => oc.le B
     | _ => True) ∧ HandlesBounded B rest

/-- Theorem 6 (`cek_external_perform_cap_guarded`): Prepending a root cap-guard `thunkExit`
    at the base of an external unhandled `perform`'s saved frames guarantees that even if
    the caller mutates `m.caps` to `CapSet.hostAll` before resuming, `reinstallLoop`
    attenuates the resumed machine back to `≤ rootCaps` and narrows every reinstalled
    `handleF` frame to `≤ rootCaps`. -/
theorem cek_external_perform_cap_guarded (rootCaps : CapSet) (m : CekMachine)
    (savedRest : List CekFrame) (m' : CekMachine) (frames' : List CekFrame)
    (hRe : reinstallLoop m [] [] (.thunkExit rootCaps rootCaps none false :: savedRest) =
      .ok (m', frames')) :
    m'.caps.le rootCaps ∧ HandlesBounded rootCaps frames' := by
  have hLoop : ∀ (fs : List CekFrame) (st : CekMachine) (acc re : List CekFrame)
      (st' : CekMachine) (acc' : List CekFrame),
      st.caps.le rootCaps →
      HandlesBounded rootCaps acc →
      reinstallLoop st acc re fs = .ok (st', acc') →
      st'.caps.le rootCaps ∧ HandlesBounded rootCaps acc' := by
    intro fs
    induction fs with
    | nil =>
      intro st acc re st' acc' hle hhb h
      simp only [reinstallLoop, Except.ok.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact ⟨hle, hhb⟩
    | cons f rest ih =>
      intro st acc re st' acc' hle hhb h
      unfold reinstallLoop at h
      cases f with
      | thunkExit oc _ tidOpt _ =>
        cases tidOpt with
        | none =>
          dsimp only at h
          refine ih _ _ _ _ _ (CapSet.le_trans (CapSet.attenuate_le_left st.caps oc) hle) ?_ h
          exact ⟨trivial, hhb⟩
        | some tid =>
          dsimp only at h
          cases hl : lookupThunk st.thunks tid with
          | none =>
            simp only [hl] at h
            refine ih _ _ _ _ _ (CapSet.le_trans (CapSet.attenuate_le_left st.caps oc) hle) ?_ h
            exact ⟨trivial, hhb⟩
          | some slot =>
            simp only [hl] at h
            cases hF : (slot.status == .forcing) with
            | true => simp [hF] at h
            | false =>
              simp only [hF, Bool.false_eq_true, ↓reduceIte] at h
              refine ih _ _ _ _ _ (CapSet.le_trans (CapSet.attenuate_le_left st.caps oc) hle) ?_ h
              exact ⟨trivial, hhb⟩
      | handleF _ _ _ _ _ _ oc =>
        dsimp only at h
        have hOc : (oc.attenuate st.caps).le rootCaps :=
          CapSet.le_trans (CapSet.attenuate_le_right oc st.caps) hle
        refine ih _ _ _ _ _ hle ?_ h
        exact ⟨hOc, hhb⟩
      | letBind _ _ _ | reqCapWait _ | forceWait | performWait _ | appWaitArg _ _ | appWaitApply _ | catchF _ _ =>
        dsimp only at h
        refine ih _ _ _ _ _ hle ?_ h
        exact ⟨trivial, hhb⟩
  unfold reinstallLoop at hRe
  dsimp only at hRe
  refine hLoop savedRest _ _ _ m' frames' (CapSet.attenuate_le_right m.caps rootCaps) ?_ hRe
  exact ⟨trivial, trivial⟩

/-! ## 6. Constructive Negative Controls (Rounds 1, 2 & 3) -/

namespace Controls

def initHost (sid : Nat) : CekMachine :=
  { stateId := sid, caps := CapSet.hostAll, isSpeculative := false,
    thunks := [], conts := [], nextContId := 0, nextStateId := sid + 1, capLog := [] }

def initPure (sid : Nat) : CekMachine :=
  { stateId := sid, caps := CapSet.pureOnly, isSpeculative := false,
    thunks := [], conts := [], nextContId := 0, nextStateId := sid + 1, capLog := [] }

/-- Control 1 (`round1_missing_owner_check_escapes_vs_blocked`):
    Omitting `slot.ownerState == m.stateId` lets a HOST continuation (`stateId = 0`) execute
    `writeDb` inside a `PURE` state (`stateId = 1`), whereas `cekExec` returns `.blocked`. -/
def buggyApplyResumeNoOwner (m : CekMachine) (cid : Nat) (arg : CekVal) :
    Outcome CekVal Nat :=
  match lookupCont m.conts cid with
  | none => .blocked
  | some slot =>
    -- BUG: ignores `slot.ownerState != m.stateId` and runs continuation on owner's HOST caps!
    let ownerM := { m with stateId := slot.ownerState, caps := CapSet.hostAll }
    match reinstallFrames ownerM [] slot.captured with
    | none => .err 12
    | some (mRe, fRe) => (cekExec 20 mRe (.ret (.ok arg)) fRe).1

theorem round1_missing_owner_check_escapes_vs_blocked :
    let prog : CekExpr :=
      .handle 1 10 (.letIn 99 (.perform 1 (.lit 0)) (.reqCap .writeDb (.lit 42))) (.var 10) none (.lit 0)
    let (resCap, mHost) := cekExec 25 (initHost 0) (.eval prog []) []
    let mPure : CekMachine := { initPure 1 with conts := mHost.conts, nextContId := mHost.nextContId }
    resCap = .ok (.resume 0) ∧
    buggyApplyResumeNoOwner mPure 0 (.nat 0) = .ok (.nat 42) ∧
    (cekExec 25 mPure (.eval (.appResume (.var 10) (.lit 0)) [(10, .resume 0)]) []).1 = .blocked := by
  decide

/-- Control 2 (`round2_unguarded_handle_escalates_vs_guarded`):
    Omitting `handle.ownerCaps` cap-guard on `perform` lets a `delay(PURE)` thunk wrapping
    `handle`/`perform`/`resume` execute `writeDb` when resumed in `HOST`, whereas `cekExec`
    returns `.blocked` (and nested 2nd-`perform` inside `reinstall` also returns `.blocked`). -/
def buggyReinstallNoCapGuard (m : CekMachine) (cid : Nat) (arg : CekVal) :
    Outcome CekVal Nat :=
  match lookupCont m.conts cid with
  | none => .blocked
  | some slot =>
    -- BUG: drops the leading `capGuard` frame from `slot.captured`!
    match reinstallFrames m [] slot.captured.tail with
    | none => .err 12
    | some (mRe, fRe) => (cekExec 25 mRe (.ret (.ok arg)) fRe).1

theorem round2_unguarded_handle_escalates_vs_guarded :
    let thunkBody : CekExpr :=
      .handle 1 10 (.letIn 99 (.perform 1 (.lit 0)) (.reqCap .writeDb (.lit 7))) (.var 10) none (.lit 0)
    let setup : CekExpr :=
      .letIn 20 (.delay 1 CapSet.pureOnly thunkBody) (.force (.var 20))
    let (resK, mAfterForce) := cekExec 35 (initHost 0) (.eval setup []) []
    let fullProg : CekExpr :=
      .letIn 20 (.delay 1 CapSet.pureOnly thunkBody)
        (.letIn 21 (.force (.var 20)) (.appResume (.var 21) (.lit 0)))
    let (resSafe, mSafe) := cekExec 45 (initHost 0) (.eval fullProg []) []
    resK = .ok (.resume 0) ∧
    buggyReinstallNoCapGuard mAfterForce 0 (.nat 0) = .ok (.nat 7) ∧
    resSafe = .blocked ∧
    mSafe.capLog.map Prod.fst = [] := by
  decide

/-- Buggy CEK variant for Control 3: runs `.assuming body` directly on the parent `frames` stack
    instead of delimiting on `[]`, letting `perform` cross to an outer `HOST` `handle`. -/
def cekExecBuggyUndelimited :
    Nat → CekMachine → CekControl → List CekFrame → Outcome CekVal Nat × CekMachine
  | 0, m, _, frames => (.outOfFuel, unwindFrames m frames)
  | fuel + 1, m, .eval (.assuming body) env, frames =>
    -- BUG: shares parent `frames` instead of running delimited on `[]`!
    cekExecBuggyUndelimited fuel m (.eval body env) frames
  | fuel + 1, m, .eval (.handle op kVar body hBody retVar retBody) env, frames =>
    let hf := CekFrame.handleF op kVar hBody retVar retBody env m.caps
    cekExecBuggyUndelimited fuel m (.eval body env) (hf :: frames)
  | fuel + 1, m, .eval (.delay tid oc body) env, frames =>
    let slot : ThunkSlot := { ownerCaps := oc, body := body, env := env, status := .unforced }
    cekExecBuggyUndelimited fuel { m with thunks := upsertThunk m.thunks tid slot } (.ret (.ok (.thunk tid))) frames
  | fuel + 1, m, .eval (.letIn x rhs body) env, frames =>
    cekExecBuggyUndelimited fuel m (.eval rhs env) (.letBind x body env :: frames)
  | fuel + 1, m, .eval (.force sub) env, frames =>
    cekExecBuggyUndelimited fuel m (.eval sub env) (.forceWait :: frames)
  | fuel + 1, m, .eval (.perform op arg) env, frames =>
    cekExecBuggyUndelimited fuel m (.eval arg env) (.performWait op :: frames)
  | fuel + 1, m, .eval (.reqCap c arg) env, frames =>
    if m.caps.allow c then cekExecBuggyUndelimited fuel m (.eval arg env) (.reqCapWait c :: frames)
    else cekExecBuggyUndelimited fuel m (.ret .blocked) frames
  | fuel + 1, m, .eval (.lit n) _, frames =>
    cekExecBuggyUndelimited fuel m (.ret (.ok (.nat n))) frames
  | fuel + 1, m, .eval (.var x) env, frames =>
    match envLookup env x with
    | some v => cekExecBuggyUndelimited fuel m (.ret (.ok v)) frames
    | none => cekExecBuggyUndelimited fuel m (.ret (.err 10)) frames
  | fuel + 1, m, .perf op _, frames =>
    match splitAtHandle op frames with
    | none => (.blocked, unwindFrames m frames)
    | some (inner, .handleF _ kVar hBody _ _ hEnv oc, outer) =>
      let mU := unwindFrames m inner
      let slot : ContSlot := {
        ownerState := mU.stateId
        captured := .thunkExit oc oc none false :: (.handleF op kVar hBody none (.lit 0) hEnv oc :: inner.reverse)
        used := false
      }
      cekExecBuggyUndelimited fuel { mU with conts := (mU.nextContId, slot) :: mU.conts, nextContId := mU.nextContId + 1 }
        (.eval hBody ((kVar, .resume mU.nextContId) :: hEnv)) outer
    | some _ => (.blocked, unwindFrames m frames)
  | _ + 1, m, .ret (.ok v), [] => (.ok v, m)
  | fuel + 1, m, .ret (.ok v), f :: rest =>
    match f with
    | .letBind x body env => cekExecBuggyUndelimited fuel m (.eval body ((x, v) :: env)) rest
    | .reqCapWait c =>
      if m.caps.allow c then
        cekExecBuggyUndelimited fuel { m with capLog := (c, m.caps) :: m.capLog } (.ret (.ok v)) rest
      else cekExecBuggyUndelimited fuel m (.ret .blocked) rest
    | .forceWait =>
      match v with
      | .thunk tid =>
        match lookupThunk m.thunks tid with
        | some slot =>
          let saved := m.caps
          let m' := { m with caps := saved.attenuate slot.ownerCaps, thunks := updateThunkStatus m.thunks tid .forcing }
          cekExecBuggyUndelimited fuel m' (.eval slot.body slot.env) (.thunkExit slot.ownerCaps saved (some tid) false :: rest)
        | none => cekExecBuggyUndelimited fuel m (.ret (.err 11)) rest
      | _ => cekExecBuggyUndelimited fuel m (.ret (.err 13)) rest
    | .performWait op => cekExecBuggyUndelimited fuel m (.perf op v) rest
    | .thunkExit _ prev _ _ => cekExecBuggyUndelimited fuel { m with caps := prev } (.ret (.ok v)) rest
    | _ => cekExecBuggyUndelimited fuel m (.ret (.ok v)) rest
  | _, m, _, frames => (.blocked, unwindFrames m frames)

/-- Control 3 (`round3_undelimited_assuming_escalates_vs_delimited`):
    On the EXACT same program (`HOST` `handle` wrapping a `RULE_SAFE` `delay` thunk running
    `assuming (perform op 0)`), an actual undelimited CEK step crosses `assuming` to the outer
    `HOST` handler and executes `writeDb`, whereas `cekExec` delimits `assuming` and returns
    `.blocked` with `capLog = []`. -/
theorem round3_undelimited_assuming_escalates_vs_delimited :
    let ruleSafe : CapSet := { allow := fun c => match c with | .pure | .readDb => true | _ => false }
    let prog : CekExpr :=
      .letIn 20 (.delay 1 ruleSafe (.assuming (.perform 1 (.lit 0))))
        (.handle 1 10 (.force (.var 20)) (.reqCap .writeDb (.lit 99)) none (.lit 0))
    let (resBuggy, mBuggy) := cekExecBuggyUndelimited 40 (initHost 0) (.eval prog []) []
    let (resSafe, mSafe) := cekExec 40 (initHost 0) (.eval prog []) []
    resBuggy = .ok (.nat 99) ∧
    mBuggy.capLog.map Prod.fst = [.writeDb] ∧
    resSafe = .blocked ∧
    mSafe.capLog.map Prod.fst = [] := by
  decide

/-- Buggy CEK variant for Control 4 (TOCTOU): checks `m.caps.allow c` BEFORE evaluating `arg`
    (entry check only), and omits the time-of-use check in `.reqCapWait c`. -/
def cekExecBuggyToctou :
    Nat → CekMachine → CekControl → List CekFrame → Outcome CekVal Nat × CekMachine
  | 0, m, _, frames => (.outOfFuel, unwindFrames m frames)
  | fuel + 1, m, .ret (.ok v), .reqCapWait c :: rest =>
    -- BUG: omits `if m.caps.allow c` time-of-use check after `arg` returns via resumed continuation!
    cekExecBuggyToctou fuel { m with capLog := (c, m.caps) :: m.capLog } (.ret (.ok v)) rest
  | fuel + 1, m, .eval (.reqCap c arg) env, frames =>
    if m.caps.allow c then cekExecBuggyToctou fuel m (.eval arg env) (.reqCapWait c :: frames)
    else cekExecBuggyToctou fuel m (.ret .blocked) frames
  | fuel + 1, m, .eval (.lit n) _, frames => cekExecBuggyToctou fuel m (.ret (.ok (.nat n))) frames
  | fuel + 1, m, .eval (.var x) env, frames =>
    match envLookup env x with
    | some v => cekExecBuggyToctou fuel m (.ret (.ok v)) frames
    | none => cekExecBuggyToctou fuel m (.ret (.err 10)) frames
  | fuel + 1, m, .eval (.letIn x rhs body) env, frames =>
    cekExecBuggyToctou fuel m (.eval rhs env) (.letBind x body env :: frames)
  | fuel + 1, m, .eval (.delay tid oc body) env, frames =>
    let slot : ThunkSlot := { ownerCaps := oc, body := body, env := env, status := .unforced }
    cekExecBuggyToctou fuel { m with thunks := upsertThunk m.thunks tid slot } (.ret (.ok (.thunk tid))) frames
  | fuel + 1, m, .eval (.force sub) env, frames =>
    cekExecBuggyToctou fuel m (.eval sub env) (.forceWait :: frames)
  | fuel + 1, m, .eval (.perform op arg) env, frames =>
    cekExecBuggyToctou fuel m (.eval arg env) (.performWait op :: frames)
  | fuel + 1, m, .eval (.handle op kVar body hBody retVar retBody) env, frames =>
    let hf := CekFrame.handleF op kVar hBody retVar retBody env m.caps
    cekExecBuggyToctou fuel m (.eval body env) (hf :: frames)
  | fuel + 1, m, .eval (.appResume kExpr argExpr) env, frames =>
    cekExecBuggyToctou fuel m (.eval kExpr env) (.appWaitArg argExpr env :: frames)
  | fuel + 1, m, .perf op _, frames =>
    match splitAtHandle op frames with
    | none => (.blocked, unwindFrames m frames)
    | some (inner, hf@(.handleF _ kVar hBody _ _ hEnv oc), outer) =>
      let mU := unwindFrames m inner
      let slot : ContSlot := {
        ownerState := mU.stateId
        captured := .thunkExit oc oc none false :: (hf :: inner.reverse)
        used := false
      }
      cekExecBuggyToctou fuel { mU with conts := (mU.nextContId, slot) :: mU.conts, nextContId := mU.nextContId + 1 }
        (.eval hBody ((kVar, .resume mU.nextContId) :: hEnv)) outer
    | some _ => (.blocked, unwindFrames m frames)
  | _ + 1, m, .ret (.ok v), [] => (.ok v, m)
  | fuel + 1, m, .ret (.ok v), f :: rest =>
    match f with
    | .letBind x body env => cekExecBuggyToctou fuel m (.eval body ((x, v) :: env)) rest
    | .forceWait =>
      match v with
      | .thunk tid =>
        match lookupThunk m.thunks tid with
        | some slot =>
          let saved := m.caps
          let m' := { m with caps := saved.attenuate slot.ownerCaps, thunks := updateThunkStatus m.thunks tid .forcing }
          cekExecBuggyToctou fuel m' (.eval slot.body slot.env) (.thunkExit slot.ownerCaps saved (some tid) false :: rest)
        | none => cekExecBuggyToctou fuel m (.ret (.err 11)) rest
      | _ => cekExecBuggyToctou fuel m (.ret (.err 13)) rest
    | .performWait op => cekExecBuggyToctou fuel m (.perf op v) rest
    | .appWaitArg argExpr env => cekExecBuggyToctou fuel m (.eval argExpr env) (.appWaitApply v :: rest)
    | .appWaitApply (.resume cid) =>
      match lookupCont m.conts cid with
      | some slot =>
        if slot.ownerState != m.stateId then cekExecBuggyToctou fuel m (.ret .blocked) rest
        else if slot.used then cekExecBuggyToctou fuel m (.ret (.err 14)) rest
        else
          let mU := { m with conts := markContUsed m.conts cid }
          match reinstallFrames mU rest slot.captured with
          | none => cekExecBuggyToctou fuel mU (.ret (.err 12)) rest
          | some (mRe, fRe) => cekExecBuggyToctou fuel mRe (.ret (.ok v)) fRe
      | none => cekExecBuggyToctou fuel m (.ret .blocked) rest
    | .thunkExit _ prev _ _ => cekExecBuggyToctou fuel { m with caps := prev } (.ret (.ok v)) rest
    | _ => cekExecBuggyToctou fuel m (.ret (.ok v)) rest
  | _, m, _, frames => (.blocked, unwindFrames m frames)

/-- Control 4 (`round4_toctou_check_before_eval_escalates_vs_check_at_use`):
    On the EXACT same program (`handle (reqCap writeDb (perform op 0)) [op => k]` resumed inside
    a `delay(PURE)` thunk forced on `HOST`), checking capability only before evaluating `arg`
    lets `writeDb` execute under `PURE` (`capLog = [.writeDb]`), whereas `cekExec`'s time-of-use
    check in `reqCapWait` returns `.blocked` with `capLog = []`! -/
theorem round4_toctou_check_before_eval_escalates_vs_check_at_use :
    let prog : CekExpr :=
      .letIn 10 (.handle 1 11 (.reqCap .writeDb (.perform 1 (.lit 0))) (.var 11) none (.lit 0))
        (.letIn 20 (.delay 1 CapSet.pureOnly (.appResume (.var 10) (.lit 42)))
          (.force (.var 20)))
    let (resBuggy, mBuggy) := cekExecBuggyToctou 50 (initHost 0) (.eval prog []) []
    let (resSafe, mSafe) := cekExec 50 (initHost 0) (.eval prog []) []
    resBuggy = .ok (.nat 42) ∧
    mBuggy.capLog.map Prod.fst = [.writeDb] ∧
    resSafe = .blocked ∧
    mSafe.capLog.map Prod.fst = [] := by
  decide

end Controls

#print axioms CapSet.attenuate_le_left
#print axioms CapSet.attenuate_le_right
#print axioms CapSet.attenuate_idem
#print axioms cek_reinstall_narrows_handle_caps
#print axioms cek_no_cap_escalation
#print axioms cek_guarded_cont_no_escalation
#print axioms cek_cross_state_resume_blocked
#print axioms cek_assuming_delimited_no_escape
#print axioms cek_unwind_restores_caps_and_thunks
#print axioms cek_external_perform_cap_guarded
#print axioms Controls.round1_missing_owner_check_escapes_vs_blocked
#print axioms Controls.round2_unguarded_handle_escalates_vs_guarded
#print axioms Controls.round3_undelimited_assuming_escalates_vs_delimited
#print axioms Controls.round4_toctou_check_before_eval_escalates_vs_check_at_use

end Lion.KernelV2.CapCek
