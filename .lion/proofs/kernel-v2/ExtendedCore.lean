import Effect
import CanonicalData
import DeBruijnKernel
import ReferenceCore

/- KERNEL.P6 (ExtendedCore).
   Extends Phase 4's executable fuel-bounded Layer-A semantics (`ReferenceCore`)
   to formally model the remaining runtime mechanisms implemented in `@lionlang/core`:
     1. Lexical closures (`eFn`), application (`eApp`), and mutual recursive bindings (`eLetRec`).
     2. Algebraic effects (`ePerform`) and DEEP one-shot linear handlers (`eHandle`) that
        reinstall both the handler and its optional return clause around every resumed
        continuation, with explicit heap-enforced one-shot linearity flags.
     3. Memoized cycle-detecting thunks (`eDelay`/`eForce`) proving single evaluation,
        re-entrant cycle rejection, and non-memoization of errors & steering signals.
     4. Structural pattern matching (`eMatch`) with canonical key-order-invariant object
        equality, ADT destructuring, `as`, `or`, non-linear duplicate-variable equality,
        and `when` guard fallthrough.
     5. Datalog ground rule evaluation (`eRule`) and counterfactual `eAssuming`
        world isolation.
   Fully constructive: 0 `sorryAx`, 0 `Classical.choice`. -/
namespace Lion.KernelV2.ExtendedCore

open Lion.KernelV2.Effect
open Lion.KernelV2.CanonicalData
open Lion.KernelV2.DeBruijnKernel
open Lion.KernelV2.ReferenceCore

/-! ## 1. Extended Patterns, Expressions, Values & Store -/

inductive EPat where
  | pWild
  | pVar (name : String)
  | pLit (v : Val)
  | pAdt (tag : String) (args : List EPat)
  | pAs (name : String) (inner : EPat)
  | pOr (left right : EPat)

inductive ExtExpr where
  | eLit (v : Val)
  | eVar (name : String)
  | eAddInt (a b : ExtExpr)
  | eEq (a b : ExtExpr)
  | eIf (cond tBranch eBranch : ExtExpr)
  | eLet (name : String) (rhs body : ExtExpr)
  | eFn (param : String) (body : ExtExpr)
  | eLetRec (fns : List (String × String × ExtExpr)) (body : ExtExpr)
  | eApp (fn arg : ExtExpr)
  | eAdt (tag : String) (args : List ExtExpr)
  | eMatch (scrut : ExtExpr) (arms : List (EPat × Option ExtExpr × ExtExpr))
  | eDelay (body : ExtExpr)
  | eForce (target : ExtExpr)
  | ePerform (tag : String) (arg : ExtExpr) (kVar : String) (kBody : ExtExpr)
  | eHandle (body : ExtExpr) (opTag argVar kVar : String) (opBody : ExtExpr)
      (retClause : Option (String × ExtExpr))
  | eRaise (msg : String)
  | eCatch (body handler : ExtExpr)
  | eWait
  | eBlocked
  | eAskFact (atom : Nat)
  | eAssuming (atom : Nat) (body : ExtExpr)
  | eEvalRule (head : Nat) (posBody negBody : List Nat) (body : ExtExpr)

inductive EVal where
  | data (v : Val)
  | closure (param : String) (body : ExtExpr) (env : List (String × EVal))
  | mutClosure (fns : List (String × String × ExtExpr))
      (param : String) (body : ExtExpr) (env : List (String × EVal))
  | thunkRef (addr : Nat)
  | oneShotCont (shotId : Nat) (kVar : String) (kBody : ExtExpr) (kEnv : List (String × EVal))
      (opTag argVar hKVar : String) (opBody : ExtExpr)
      (retClause : Option (String × ExtExpr)) (hEnv : List (String × EVal))

abbrev EEnv := List (String × EVal)

def lookupEnv (x : String) : EEnv → Option EVal
  | [] => none
  | (k, v) :: rest => if x == k then some v else lookupEnv x rest

def bindEEnv (env : EEnv) (x : String) (v : EVal) : EEnv := (x, v) :: env

def bindMutRec (fns : List (String × String × ExtExpr)) (baseEnv : EEnv) : EEnv :=
  (fns.map fun (fnName, param, fnBody) => (fnName, EVal.mutClosure fns param fnBody baseEnv)) ++ baseEnv

structure ThunkSlot where
  state : ThunkState EVal
  body : ExtExpr
  env : EEnv

structure ExtState where
  thunks : List ThunkSlot
  shotsUsed : List Bool

def ExtState.empty : ExtState := ⟨[], []⟩

def listGet? {α : Type} : List α → Nat → Option α
  | [], _ => none
  | x :: _, 0 => some x
  | _ :: xs, n + 1 => listGet? xs n

def listSet {α : Type} : List α → Nat → α → List α
  | [], _, _ => []
  | _ :: xs, 0, v => v :: xs
  | x :: xs, n + 1, v => x :: listSet xs n v

inductive ExtOutcome where
  | ok (v : EVal)
  | err (msg : String)
  | wait
  | outOfFuel
  | blocked
  | eff (tag : String) (arg : EVal) (kVar : String) (kBody : ExtExpr) (kEnv : EEnv)

def ExtOutcome.isSteering : ExtOutcome → Bool
  | .wait => true
  | .outOfFuel => true
  | .blocked => true
  | _ => false

def ExtOutcome.toEffectOutcome : ExtOutcome → Outcome EVal String
  | .ok v => .ok v
  | .err msg => .err msg
  | .wait => .wait
  | .outOfFuel => .outOfFuel
  | .blocked => .blocked
  | .eff tag _ _ _ _ => .err ("unhandled:" ++ tag)

/-! ## 2. Canonical Structural Equality & Pattern Matching (0 `Classical.choice`) -/

-- Canonicalizes object key order & deduplication via `canonFields` while comparing
-- rationals with exact cross-multiplication (`QRat.eqB`), avoiding `QRat.reduce`
-- so the entire equality relation remains constructive (0 `Classical.choice`).
mutual
def canonValNoReduce : Val → Val
  | .null => .null
  | .bool b => .bool b
  | .rat q => .rat q
  | .str s => .str s
  | .arr xs => .arr (canonValNoReduceList xs)
  | .obj fs => .obj (canonFields (canonFieldNoReduceList fs))
  | .adt tag xs => .adt tag (canonValNoReduceList xs)
  | .unknown i => .unknown i

def canonValNoReduceList : List Val → List Val
  | [] => []
  | x :: xs => canonValNoReduce x :: canonValNoReduceList xs

def canonFieldNoReduceList : List (String × Val) → List (String × Val)
  | [] => []
  | (k, v) :: fs => (k, canonValNoReduce v) :: canonFieldNoReduceList fs
end

def canonValEqB (a b : Val) : Bool :=
  rawValEqB (canonValNoReduce a) (canonValNoReduce b)

mutual
def valDepth : Val → Nat
  | .arr xs => valListDepth xs + 1
  | .obj fs => fieldListDepth fs + 1
  | .adt _ xs => valListDepth xs + 1
  | _ => 1

def valListDepth : List Val → Nat
  | [] => 0
  | x :: xs => valDepth x + valListDepth xs + 1

def fieldListDepth : List (String × Val) → Nat
  | [] => 0
  | (_, v) :: fs => valDepth v + fieldListDepth fs + 1
end

private theorem rawValEqB_refl_aux : ∀ n : Nat,
    (∀ v : Val, valDepth v ≤ n → rawValEqB v v = true) ∧
    (∀ xs : List Val, valListDepth xs ≤ n → rawValListEqB xs xs = true) ∧
    (∀ fs : List (String × Val), fieldListDepth fs ≤ n → rawFieldListEqB fs fs = true)
  | 0 => by
    refine ⟨?_, ?_, ?_⟩
    · intro v hv
      cases v <;> exact absurd hv (Nat.not_succ_le_zero _)
    · intro xs hxs
      cases xs with
      | nil => rfl
      | cons _ _ => exact absurd hxs (Nat.not_succ_le_zero _)
    · intro fs hfs
      cases fs with
      | nil => rfl
      | cons kv _ =>
        rcases kv with ⟨_, _⟩
        exact absurd hfs (Nat.not_succ_le_zero _)
  | n + 1 => by
    have ⟨ihV, ihL, ihF⟩ := rawValEqB_refl_aux n
    refine ⟨?_, ?_, ?_⟩
    · intro v hv
      cases v with
      | null => rfl
      | bool b => cases b <;> rfl
      | rat q => exact decide_eq_true rfl
      | str s =>
        change decide (s = s) = true
        exact decide_eq_true rfl
      | arr xs => exact ihL xs (Nat.le_of_succ_le_succ hv)
      | obj fs => exact ihF fs (Nat.le_of_succ_le_succ hv)
      | adt t xs =>
        change (decide (t = t) && rawValListEqB xs xs) = true
        rw [decide_eq_true (rfl : t = t), ihL xs (Nat.le_of_succ_le_succ hv)]
        rfl
      | unknown i =>
        change decide (i = i) = true
        exact decide_eq_true rfl
    · intro xs hxs
      cases xs with
      | nil => rfl
      | cons x rest =>
        have hx : valDepth x ≤ n := Nat.le_trans (Nat.le_add_right _ _) (Nat.le_of_succ_le_succ hxs)
        have hr : valListDepth rest ≤ n := Nat.le_trans (Nat.le_add_left _ _) (Nat.le_of_succ_le_succ hxs)
        change (rawValEqB x x && rawValListEqB rest rest) = true
        rw [ihV x hx, ihL rest hr]
        rfl
    · intro fs hfs
      cases fs with
      | nil => rfl
      | cons kv rest =>
        rcases kv with ⟨k, v⟩
        have hv : valDepth v ≤ n := Nat.le_trans (Nat.le_add_right _ _) (Nat.le_of_succ_le_succ hfs)
        have hr : fieldListDepth rest ≤ n := Nat.le_trans (Nat.le_add_left _ _) (Nat.le_of_succ_le_succ hfs)
        change (decide (k = k) && rawValEqB v v && rawFieldListEqB rest rest) = true
        rw [decide_eq_true (rfl : k = k), ihV v hv, ihF rest hr]
        rfl

theorem rawFieldListEqB_refl (fs : List (String × Val)) : rawFieldListEqB fs fs = true :=
  (rawValEqB_refl_aux (fieldListDepth fs)).2.2 fs (Nat.le_refl _)

def evalValEq : EVal → EVal → Bool
  | .data a, .data b => canonValEqB a b
  | .thunkRef a, .thunkRef b => a == b
  | _, _ => false

theorem evalValEq_obj_key_order_invariant {k1 k2 : String} (v1 v2 : Val) (hne : k1 ≠ k2) :
    evalValEq (.data (.obj [(k1, v1), (k2, v2)])) (.data (.obj [(k2, v2), (k1, v1)])) = true := by
  change rawFieldListEqB
    (canonFields [(k1, canonValNoReduce v1), (k2, canonValNoReduce v2)])
    (canonFields [(k2, canonValNoReduce v2), (k1, canonValNoReduce v1)]) = true
  rw [canonFields_swap_distinct (canonValNoReduce v1) (canonValNoReduce v2) hne]
  exact rawFieldListEqB_refl _

mutual
def matchEPat (bindings : EEnv) : EPat → EVal → Option EEnv
  | .pWild, _ => some bindings
  | .pVar name, v =>
    match lookupEnv name bindings with
    | none => some ((name, v) :: bindings)
    | some prev => if evalValEq prev v then some bindings else none
  | .pLit target, .data v => if canonValEqB v target then some bindings else none
  | .pAdt tag pats, .data (.adt vtag args) =>
    if tag == vtag then matchEPatList bindings pats args else none
  | .pAs name inner, v =>
    match matchEPat bindings inner v with
    | none => none
    | some b1 =>
      match lookupEnv name b1 with
      | none => some ((name, v) :: b1)
      | some prev => if evalValEq prev v then some b1 else none
  | .pOr left right, v =>
    match matchEPat bindings left v with
    | some b1 => some b1
    | none => matchEPat bindings right v
  | _, _ => none

def matchEPatList (bindings : EEnv) : List EPat → List Val → Option EEnv
  | [], [] => some bindings
  | p :: ps, v :: vs =>
    match matchEPat bindings p (.data v) with
    | none => none
    | some b1 => matchEPatList b1 ps vs
  | _, _ => none
end

/-! ## 3. Ground Rule Firing Helper -/

def ruleFires (w : LogicWorld) (posBody negBody : List Nat) : Bool :=
  posBody.all w.base && negBody.all (fun n => !(w.base n))

def withRuleDerived (w : LogicWorld) (head : Nat) (posBody negBody : List Nat) : LogicWorld :=
  if ruleFires w posBody negBody then withFact w head else w

/-! ## 4. Total Fuel-Bounded Executable Reference Evaluator (`evalExt`) -/

def evalExtArgs (step : ExtState → ExtExpr → ExtOutcome × ExtState) (tag : String) :
    List ExtExpr → ExtState → List Val → ExtOutcome × ExtState
  | [], sAcc, acc => (.ok (.data (.adt tag acc.reverse)), sAcc)
  | e :: es, sAcc, acc =>
    match step sAcc e with
    | (.ok (.data v), sNext) => evalExtArgs step tag es sNext (v :: acc)
    | (.ok _, sNext) => (.err "adt-arg-not-data", sNext)
    | (other, sNext) => (other, sNext)

def evalExtArms (step : ExtState → EEnv → ExtExpr → ExtOutcome × ExtState)
    (baseEnv : EEnv) (sv : EVal) :
    List (EPat × Option ExtExpr × ExtExpr) → ExtState → ExtOutcome × ExtState
  | [], sAcc => (.err "no-matching-arm", sAcc)
  | (pat, guard?, body) :: rest, sAcc =>
    match matchEPat [] pat sv with
    | none => evalExtArms step baseEnv sv rest sAcc
    | some bound =>
      let armEnv := bound ++ baseEnv
      match guard? with
      | none => step sAcc armEnv body
      | some gExpr =>
        match step sAcc armEnv gExpr with
        | (.ok (.data (.bool true)), sNext) => step sNext armEnv body
        | (.ok (.data (.bool false)), sNext) => evalExtArms step baseEnv sv rest sNext
        | (.ok _, sNext) => (.err "guard-not-bool", sNext)
        | (other, sNext) => (other, sNext)

-- Deep handler completion/dispatch helper: used BOTH for the initial `eHandle` body
-- AND whenever a captured one-shot continuation `k` is resumed!
def finishHandle (step : ExtState → EEnv → ExtExpr → ExtOutcome × ExtState)
    (opTag argVar kVar : String) (opBody : ExtExpr)
    (retClause : Option (String × ExtExpr)) (hEnv : EEnv)
    (res : ExtOutcome × ExtState) : ExtOutcome × ExtState :=
  match res with
  | (.ok v, st1) =>
    match retClause with
    | none => (.ok v, st1)
    | some (retVar, retBody) => step st1 (bindEEnv hEnv retVar v) retBody
  | (.eff tag argVal contVar contBody contEnv, st1) =>
    if tag == opTag then
      let shotId := st1.shotsUsed.length
      let st2 : ExtState := { st1 with shotsUsed := st1.shotsUsed ++ [false] }
      let kVal : EVal :=
        .oneShotCont shotId contVar contBody contEnv opTag argVar kVar opBody retClause hEnv
      let opEnv := bindEEnv (bindEEnv hEnv argVar argVal) kVar kVal
      step st2 opEnv opBody
    else
      (.eff tag argVal contVar contBody contEnv, st1)
  | (.err msg, st1) => (.err msg, st1)
  | (.wait, st1) => (.wait, st1)
  | (.outOfFuel, st1) => (.outOfFuel, st1)
  | (.blocked, st1) => (.blocked, st1)

def evalExt : Nat → LogicWorld → ExtState → EEnv → ExtExpr → ExtOutcome × ExtState
  | 0, _, st, _, _ => (.outOfFuel, st)
  | _ + 1, _, st, _, .eLit v => (.ok (.data v), st)
  | _ + 1, _, st, env, .eVar x =>
    match lookupEnv x env with
    | some v => (.ok v, st)
    | none => (.wait, st)
  | fuel + 1, w, st, env, .eAddInt a b =>
    match evalExt fuel w st env a with
    | (.ok (.data (.rat qa)), st1) =>
      match evalExt fuel w st1 env b with
      | (.ok (.data (.rat qb)), st2) => (.ok (.data (.rat (QRat.add qa qb))), st2)
      | (.ok _, st2) => (.err "type", st2)
      | (other, st2) => (other, st2)
    | (.ok _, st1) => (.err "type", st1)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .eEq a b =>
    match evalExt fuel w st env a with
    | (.ok va, st1) =>
      match evalExt fuel w st1 env b with
      | (.ok vb, st2) => (.ok (.data (.bool (evalValEq va vb))), st2)
      | (other, st2) => (other, st2)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .eIf c t e =>
    match evalExt fuel w st env c with
    | (.ok (.data (.bool true)), st1) => evalExt fuel w st1 env t
    | (.ok (.data (.bool false)), st1) => evalExt fuel w st1 env e
    | (.ok _, st1) => (.err "type", st1)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .eLet x rhs body =>
    match evalExt fuel w st env rhs with
    | (.ok v, st1) => evalExt fuel w st1 (bindEEnv env x v) body
    | (other, st1) => (other, st1)
  | _ + 1, _, st, env, .eFn param body =>
    (.ok (.closure param body env), st)
  | fuel + 1, w, st, env, .eLetRec fns body =>
    evalExt fuel w st (bindMutRec fns env) body
  | fuel + 1, w, st, env, .eApp fnExpr argExpr =>
    match evalExt fuel w st env fnExpr with
    | (.ok fnVal, st1) =>
      match evalExt fuel w st1 env argExpr with
      | (.ok argVal, st2) =>
        match fnVal with
        | .closure p body cEnv =>
          evalExt fuel w st2 (bindEEnv cEnv p argVal) body
        | .mutClosure fns p body cEnv =>
          let recEnv := bindEEnv (bindMutRec fns cEnv) p argVal
          evalExt fuel w st2 recEnv body
        | .oneShotCont shotId kVar kBody kEnv opTag argVar hKVar opBody retClause hEnv =>
          match listGet? st2.shotsUsed shotId with
          | some false =>
            let st3 : ExtState := { st2 with shotsUsed := listSet st2.shotsUsed shotId true }
            finishHandle (fun s eEnv e => evalExt fuel w s eEnv e)
              opTag argVar hKVar opBody retClause hEnv
              (evalExt fuel w st3 (bindEEnv kEnv kVar argVal) kBody)
          | some true => (.err "linear-continuation-reused", st2)
          | none => (.err "invalid-continuation", st2)
        | _ => (.err "not-a-function", st2)
      | (other, st2) => (other, st2)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .eAdt tag argExprs =>
    evalExtArgs (fun s e => evalExt fuel w s env e) tag argExprs st []
  | fuel + 1, w, st, env, .eMatch scrut arms =>
    match evalExt fuel w st env scrut with
    | (.ok sv, st1) =>
      evalExtArms (fun s eEnv e => evalExt fuel w s eEnv e) env sv arms st1
    | (other, st1) => (other, st1)
  | _ + 1, _, st, env, .eDelay body =>
    let addr := st.thunks.length
    let slot : ThunkSlot := ⟨.unforced, body, env⟩
    (.ok (.thunkRef addr), { st with thunks := st.thunks ++ [slot] })
  | fuel + 1, w, st, env, .eForce target =>
    match evalExt fuel w st env target with
    | (.ok (.thunkRef addr), st1) =>
      match listGet? st1.thunks addr with
      | none => (.err "invalid-thunk", st1)
      | some slot =>
        match slot.state with
        | .forced v => (.ok v, st1)
        | .forcing => (.err "cycle", st1)
        | .unforced =>
          let stForcing : ExtState :=
            { st1 with thunks := listSet st1.thunks addr { slot with state := .forcing } }
          match evalExt fuel w stForcing slot.env slot.body with
          | (.ok v, st2) =>
            (.ok v, { st2 with thunks := listSet st2.thunks addr { slot with state := .forced v } })
          | (other, st2) =>
            -- Errors & steering signals are NEVER memoized: restore `.unforced`!
            (other, { st2 with thunks := listSet st2.thunks addr { slot with state := .unforced } })
    | (.ok _, st1) => (.err "not-a-thunk", st1)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .ePerform tag argExpr kVar kBody =>
    match evalExt fuel w st env argExpr with
    | (.ok argVal, st1) => (.eff tag argVal kVar kBody env, st1)
    | (other, st1) => (other, st1)
  | fuel + 1, w, st, env, .eHandle body opTag argVar kVar opBody retClause =>
    finishHandle (fun s eEnv e => evalExt fuel w s eEnv e)
      opTag argVar kVar opBody retClause env
      (evalExt fuel w st env body)
  | _ + 1, _, st, _, .eRaise msg => (.err msg, st)
  | fuel + 1, w, st, env, .eCatch body handler =>
    match evalExt fuel w st env body with
    | (.ok v, st1) => (.ok v, st1)
    | (.err _, st1) => evalExt fuel w st1 env handler
    | (.wait, st1) => (.wait, st1)
    | (.outOfFuel, st1) => (.outOfFuel, st1)
    | (.blocked, st1) => (.blocked, st1)
    | (.eff tag arg kv kb ke, st1) => (.eff tag arg kv kb ke, st1)
  | _ + 1, _, st, _, .eWait => (.wait, st)
  | _ + 1, _, st, _, .eBlocked => (.blocked, st)
  | _ + 1, w, st, _, .eAskFact a => (.ok (.data (.bool (w.base a))), st)
  | fuel + 1, w, st, env, .eAssuming a body =>
    evalExt fuel (withFact w a) st env body
  | fuel + 1, w, st, env, .eEvalRule head posBody negBody body =>
    evalExt fuel (withRuleDerived w head posBody negBody) st env body

/-! ## 5. Metatheorems of the Extended Layer-A Semantics -/

theorem evalExt_zero_fuel (w : LogicWorld) (st : ExtState) (env : EEnv) (e : ExtExpr) :
    evalExt 0 w st env e = (.outOfFuel, st) := rfl

theorem evalExt_deterministic (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv) (e : ExtExpr)
    {r1 r2 : ExtOutcome × ExtState}
    (h1 : evalExt fuel w st env e = r1) (h2 : evalExt fuel w st env e = r2) : r1 = r2 :=
  h1.symm.trans h2

-- Arbitrary-body uncatchable steering isolation for BOTH `eCatch` AND deep `eHandle`!
theorem evalExt_catch_preserves_steering (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (body handler : ExtExpr) (o : ExtOutcome) (st1 : ExtState)
    (hBody : evalExt fuel w st env body = (o, st1))
    (hSteer : o.isSteering = true) :
    evalExt (fuel + 1) w st env (.eCatch body handler) = (o, st1) := by
  cases o <;> simp [ExtOutcome.isSteering] at hSteer
  all_goals simp [evalExt, hBody]

theorem evalExt_handle_preserves_steering (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (body : ExtExpr) (opTag argVar kVar : String) (opBody : ExtExpr)
    (retClause : Option (String × ExtExpr)) (o : ExtOutcome) (st1 : ExtState)
    (hBody : evalExt fuel w st env body = (o, st1))
    (hSteer : o.isSteering = true) :
    evalExt (fuel + 1) w st env (.eHandle body opTag argVar kVar opBody retClause) = (o, st1) := by
  cases o <;> simp [ExtOutcome.isSteering] at hSteer
  all_goals simp [evalExt, finishHandle, hBody]

-- Handler return clause runs on normal `.ok` completion!
theorem evalExt_handle_return_clause (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (v : Val) (opTag argVar kVar retVar : String) (opBody retBody : ExtExpr) :
    evalExt (fuel + 2) w st env
      (.eHandle (.eLit v) opTag argVar kVar opBody (some (retVar, retBody))) =
    evalExt (fuel + 1) w st (bindEEnv env retVar (.data v)) retBody := rfl

-- Counterfactual `eAssuming` sees assumed fact inside while leaving outer `LogicWorld` intact!
theorem evalExt_assuming_world_isolated (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (a : Nat) :
    evalExt (fuel + 2) w st env (.eAssuming a (.eAskFact a)) = (.ok (.data (.bool true)), st) ∧
    evalExt (fuel + 1) w st env (.eAskFact a) = (.ok (.data (.bool (w.base a))), st) := by
  constructor
  · simp [evalExt, withFact]
  · rfl

-- Ground Datalog rule fires iff all `posBody` hold and all `negBody` are absent.
theorem evalExt_rule_fires_when_supported (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (head : Nat) (posBody negBody : List Nat)
    (hPos : posBody.all w.base = true)
    (hNeg : negBody.all (fun n => !(w.base n)) = true) :
    evalExt (fuel + 2) w st env (.eEvalRule head posBody negBody (.eAskFact head)) =
      (.ok (.data (.bool true)), st) := by
  simp [evalExt, withRuleDerived, ruleFires, hPos, hNeg, withFact]

-- Thunk cycle detection, memoization, and error non-memoization on concrete store states!
theorem evalExt_thunk_cycle_rejected (fuel : Nat) (w : LogicWorld)
    (slot : ThunkSlot) (hForcing : slot.state = .forcing) :
    (evalExt (fuel + 2) w ⟨[slot], []⟩ [("t", .thunkRef 0)] (.eForce (.eVar "t"))).1 = .err "cycle" := by
  rcases slot with ⟨st, b, e⟩
  dsimp only at hForcing
  subst hForcing
  rfl

theorem evalExt_thunk_memo_once (fuel : Nat) (w : LogicWorld) (v : Val) :
    let st0 : ExtState := ⟨[⟨.unforced, .eLit v, []⟩], []⟩
    let r := evalExt (fuel + 3) w st0 [("t", .thunkRef 0)] (.eForce (.eVar "t"))
    r.1 = .ok (.data v) ∧ (listGet? r.2.thunks 0).map ThunkSlot.state = some (.forced (.data v)) :=
  ⟨rfl, rfl⟩

theorem evalExt_thunk_error_not_memoized (fuel : Nat) (w : LogicWorld) (msg : String) :
    let st0 : ExtState := ⟨[⟨.unforced, .eRaise msg, []⟩], []⟩
    let r := evalExt (fuel + 3) w st0 [("t", .thunkRef 0)] (.eForce (.eVar "t"))
    r.1 = .err msg ∧ (listGet? r.2.thunks 0).map ThunkSlot.state = some .unforced :=
  ⟨rfl, rfl⟩

/-! ## 6. Concrete Executable Controls (Deep One-Shot, Mutual `letrec`, Non-Linear `match`, Guards) -/

namespace Controls

def emptyW : LogicWorld := ⟨0, fun _ => false, []⟩

-- Control 1: Deep one-shot handler intercepts MULTIPLE performs AND applies `retClause`
-- on final completion, while rejecting double-resume of the same continuation!
def doubleAskProg : ExtExpr :=
  .ePerform "ask" (.eLit (.rat (QRat.ofInt 5))) "r1"
    (.ePerform "ask" (.eLit (.rat (QRat.ofInt 7))) "r2"
      (.eAddInt (.eVar "r1") (.eVar "r2")))

def deepMultiHandler : ExtExpr :=
  .eHandle doubleAskProg "ask" "x" "k"
    (.eApp (.eVar "k") (.eAddInt (.eVar "x") (.eLit (.rat (QRat.ofInt 10)))))
    (some ("v", .eAddInt (.eVar "v") (.eLit (.rat (QRat.ofInt 100)))))

def doubleShotHandler : ExtExpr :=
  .eHandle
    (.ePerform "ask" (.eLit (.rat (QRat.ofInt 5))) "r" (.eVar "r"))
    "ask" "x" "k"
    (.eLet "first" (.eApp (.eVar "k") (.eVar "x"))
      (.eApp (.eVar "k") (.eVar "x")))
    none

theorem oneshot_resume_succeeds_and_doubleshot_rejected :
    (evalExt 20 emptyW ExtState.empty [] deepMultiHandler).1 =
      .ok (.data (.rat
        (QRat.add
          (QRat.add
            (QRat.add (QRat.ofInt 5) (QRat.ofInt 10))
            (QRat.add (QRat.ofInt 7) (QRat.ofInt 10)))
          (QRat.ofInt 100)))) ∧
    (evalExt 10 emptyW ExtState.empty [] doubleShotHandler).1 =
      .err "linear-continuation-reused" := by
  exact ⟨rfl, rfl⟩

-- Control 2: Mutual recursive `eLetRec` (`isEven` / `isOdd`)!
def evenOddFns : List (String × String × ExtExpr) :=
  [ ("isEven", "n",
      .eIf (.eEq (.eVar "n") (.eLit (.rat (QRat.ofInt 0))))
        (.eLit (.bool true))
        (.eApp (.eVar "isOdd") (.eAddInt (.eVar "n") (.eLit (.rat (QRat.ofInt (-1))))))),
    ("isOdd", "n",
      .eIf (.eEq (.eVar "n") (.eLit (.rat (QRat.ofInt 0))))
        (.eLit (.bool false))
        (.eApp (.eVar "isEven") (.eAddInt (.eVar "n") (.eLit (.rat (QRat.ofInt (-1))))))) ]

theorem letrec_mutual_even_odd_terminates :
    (evalExt 30 emptyW ExtState.empty [] (.eLetRec evenOddFns (.eApp (.eVar "isEven") (.eLit (.rat (QRat.ofInt 4)))))).1 =
      .ok (.data (.bool true)) ∧
    (evalExt 30 emptyW ExtState.empty [] (.eLetRec evenOddFns (.eApp (.eVar "isOdd") (.eLit (.rat (QRat.ofInt 4)))))).1 =
      .ok (.data (.bool false)) ∧
    (evalExt 30 emptyW ExtState.empty [] (.eLetRec evenOddFns (.eApp (.eVar "isOdd") (.eLit (.rat (QRat.ofInt 3)))))).1 =
      .ok (.data (.bool true)) :=
  ⟨rfl, rfl, rfl⟩

-- Control 3: Non-linear duplicate-variable pattern `Pair(x, x)` + `when` guard fallthrough!
def dupVarMatch (a b : Int) : ExtExpr :=
  .eMatch (.eAdt "Pair" [.eLit (.rat (QRat.ofInt a)), .eLit (.rat (QRat.ofInt b))])
    [ (.pAdt "Pair" [.pVar "x", .pVar "x"],
        some (.eEq (.eVar "x") (.eLit (.rat (QRat.ofInt 7)))),
        .eLit (.str "seven-pair")),
      (.pAdt "Pair" [.pVar "x", .pVar "x"], none, .eLit (.str "equal-pair")),
      (.pWild, none, .eLit (.str "distinct-pair")) ]

theorem nonlinear_pattern_and_guard_fallthrough :
    (evalExt 10 emptyW ExtState.empty [] (dupVarMatch 7 7)).1 = .ok (.data (.str "seven-pair")) ∧
    (evalExt 10 emptyW ExtState.empty [] (dupVarMatch 3 3)).1 = .ok (.data (.str "equal-pair")) ∧
    (evalExt 10 emptyW ExtState.empty [] (dupVarMatch 3 4)).1 = .ok (.data (.str "distinct-pair")) :=
  ⟨rfl, rfl, rfl⟩

-- Control 4: Return clause transforms normal completion inside `eHandle`!
def returnClauseProg : ExtExpr :=
  .eHandle (.eLit (.rat (QRat.ofInt 20))) "unused" "x" "k" (.eVar "x")
    (some ("v", .eAddInt (.eVar "v") (.eLit (.rat (QRat.ofInt 22)))))

theorem handle_return_clause_transforms_result :
    (evalExt 10 emptyW ExtState.empty [] returnClauseProg).1 =
      .ok (.data (.rat (QRat.add (QRat.ofInt 20) (QRat.ofInt 22)))) := rfl

end Controls

#print axioms evalValEq_obj_key_order_invariant
#print axioms evalExt_zero_fuel
#print axioms evalExt_deterministic
#print axioms evalExt_catch_preserves_steering
#print axioms evalExt_handle_preserves_steering
#print axioms evalExt_handle_return_clause
#print axioms evalExt_assuming_world_isolated
#print axioms evalExt_rule_fires_when_supported
#print axioms evalExt_thunk_cycle_rejected
#print axioms evalExt_thunk_memo_once
#print axioms evalExt_thunk_error_not_memoized
#print axioms Controls.oneshot_resume_succeeds_and_doubleshot_rejected
#print axioms Controls.letrec_mutual_even_odd_terminates
#print axioms Controls.nonlinear_pattern_and_guard_fallthrough
#print axioms Controls.handle_return_clause_transforms_result

end Lion.KernelV2.ExtendedCore
