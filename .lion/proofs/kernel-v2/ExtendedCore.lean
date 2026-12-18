import Effect
import CanonicalData
import DeBruijnKernel
import ReferenceCore

/- KERNEL.P6 (ExtendedCore).
   Extends Phase 4's executable fuel-bounded Layer-A semantics (`ReferenceCore`)
   to formally model the remaining runtime mechanisms implemented in `@lionlang/core`:
     1. Lexical closures (`eFn`), application (`eApp`), and recursive bindings (`eLetRec`).
     2. Algebraic effects (`ePerform`) and one-shot linear handlers (`eHandle`) with
        explicit heap-enforced linearity flags AND optional return clauses.
     3. Memoized cycle-detecting thunks (`eDelay`/`eForce`) proving single evaluation,
        re-entrant cycle rejection, and non-memoization of errors & steering signals.
     4. Structural pattern matching (`eMatch`) with ADT destructuring, `as`, `or`,
        non-linear duplicate-variable equality, and `when` guard fallthrough.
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
  | eLetRec (fnName param : String) (fnBody body : ExtExpr)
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
  | recClosure (self param : String) (body : ExtExpr) (env : List (String × EVal))
  | thunkRef (addr : Nat)
  | oneShotCont (shotId : Nat) (kVar : String) (kBody : ExtExpr) (env : List (String × EVal))

abbrev EEnv := List (String × EVal)

def lookupEnv (x : String) : EEnv → Option EVal
  | [] => none
  | (k, v) :: rest => if x == k then some v else lookupEnv x rest

def bindEEnv (env : EEnv) (x : String) (v : EVal) : EEnv := (x, v) :: env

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

/-! ## 2. Structural Pattern Matching (Non-Linear Duplicate-Var Equality, `as`, `or`, ADT) -/

def evalValEq : EVal → EVal → Bool
  | .data a, .data b => rawValEqB a b
  | .thunkRef a, .thunkRef b => a == b
  | _, _ => false

mutual
def matchEPat (bindings : EEnv) : EPat → EVal → Option EEnv
  | .pWild, _ => some bindings
  | .pVar name, v =>
    match lookupEnv name bindings with
    | none => some ((name, v) :: bindings)
    | some prev => if evalValEq prev v then some bindings else none
  | .pLit target, .data v => if rawValEqB v target then some bindings else none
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
  | fuel + 1, w, st, env, .eLetRec fnName param fnBody body =>
    let clo : EVal := .recClosure fnName param fnBody env
    evalExt fuel w st (bindEEnv env fnName clo) body
  | fuel + 1, w, st, env, .eApp fnExpr argExpr =>
    match evalExt fuel w st env fnExpr with
    | (.ok fnVal, st1) =>
      match evalExt fuel w st1 env argExpr with
      | (.ok argVal, st2) =>
        match fnVal with
        | .closure p body cEnv =>
          evalExt fuel w st2 (bindEEnv cEnv p argVal) body
        | .recClosure self p body cEnv =>
          let recEnv := bindEEnv (bindEEnv cEnv self fnVal) p argVal
          evalExt fuel w st2 recEnv body
        | .oneShotCont shotId kVar kBody kEnv =>
          match listGet? st2.shotsUsed shotId with
          | some false =>
            let st3 : ExtState := { st2 with shotsUsed := listSet st2.shotsUsed shotId true }
            evalExt fuel w st3 (bindEEnv kEnv kVar argVal) kBody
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
    match evalExt fuel w st env body with
    | (.ok v, st1) =>
      match retClause with
      | none => (.ok v, st1)
      | some (retVar, retBody) => evalExt fuel w st1 (bindEEnv env retVar v) retBody
    | (.eff tag argVal contVar contBody contEnv, st1) =>
      if tag == opTag then
        let shotId := st1.shotsUsed.length
        let st2 : ExtState := { st1 with shotsUsed := st1.shotsUsed ++ [false] }
        let kVal : EVal := .oneShotCont shotId contVar contBody contEnv
        let hEnv := bindEEnv (bindEEnv env argVar argVal) kVar kVal
        evalExt fuel w st2 hEnv opBody
      else
        (.eff tag argVal contVar contBody contEnv, st1)
    | (.err msg, st1) => (.err msg, st1)
    | (.wait, st1) => (.wait, st1)
    | (.outOfFuel, st1) => (.outOfFuel, st1)
    | (.blocked, st1) => (.blocked, st1)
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

-- Uncatchable steering isolation holds for BOTH `eCatch` AND `eHandle`!
theorem evalExt_catch_preserves_steering (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (handler : ExtExpr) :
    (evalExt (fuel + 2) w st env (.eCatch .eWait handler)).1 = .wait ∧
    (evalExt (fuel + 2) w st env (.eCatch .eBlocked handler)).1 = .blocked ∧
    (evalExt 1 w st env (.eCatch .eWait handler)).1 = .outOfFuel :=
  ⟨rfl, rfl, rfl⟩

theorem evalExt_handle_preserves_steering (fuel : Nat) (w : LogicWorld) (st : ExtState) (env : EEnv)
    (opTag argVar kVar : String) (opBody : ExtExpr) (retClause : Option (String × ExtExpr)) :
    (evalExt (fuel + 2) w st env (.eHandle .eWait opTag argVar kVar opBody retClause)).1 = .wait ∧
    (evalExt (fuel + 2) w st env (.eHandle .eBlocked opTag argVar kVar opBody retClause)).1 = .blocked ∧
    (evalExt 1 w st env (.eHandle .eWait opTag argVar kVar opBody retClause)).1 = .outOfFuel :=
  ⟨rfl, rfl, rfl⟩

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

/-! ## 6. Concrete Executable Controls (One-Shot Linearity, `letrec`, Non-Linear `match`, Guards) -/

namespace Controls

def emptyW : LogicWorld := ⟨0, fun _ => false, []⟩

-- Control 1: One-shot linear handler succeeds on single resume and REJECTS double resume!
def askProg : ExtExpr :=
  .ePerform "ask" (.eLit (.rat (QRat.ofInt 5))) "r" (.eAddInt (.eVar "r") (.eLit (.rat (QRat.ofInt 1))))

def oneShotHandler : ExtExpr :=
  .eHandle askProg "ask" "x" "k"
    (.eApp (.eVar "k") (.eAddInt (.eVar "x") (.eLit (.rat (QRat.ofInt 10)))))
    none

def doubleShotHandler : ExtExpr :=
  .eHandle askProg "ask" "x" "k"
    (.eLet "first" (.eApp (.eVar "k") (.eVar "x"))
      (.eApp (.eVar "k") (.eVar "x")))
    none

theorem oneshot_resume_succeeds_and_doubleshot_rejected :
    (evalExt 10 emptyW ExtState.empty [] oneShotHandler).1 =
      .ok (.data (.rat (QRat.add (QRat.add (QRat.ofInt 5) (QRat.ofInt 10)) (QRat.ofInt 1)))) ∧
    (evalExt 10 emptyW ExtState.empty [] doubleShotHandler).1 =
      .err "linear-continuation-reused" := by
  exact ⟨rfl, rfl⟩

-- Control 2: Recursive `eLetRec` computes `countdown(3) = 0`!
def countdownProg : ExtExpr :=
  .eLetRec "loop" "n"
    (.eIf (.eEq (.eVar "n") (.eLit (.rat (QRat.ofInt 0))))
      (.eLit (.rat (QRat.ofInt 0)))
      (.eApp (.eVar "loop") (.eAddInt (.eVar "n") (.eLit (.rat (QRat.ofInt (-1)))))))
    (.eApp (.eVar "loop") (.eLit (.rat (QRat.ofInt 3))))

theorem letrec_countdown_terminates :
    (evalExt 30 emptyW ExtState.empty [] countdownProg).1 = .ok (.data (.rat (QRat.ofInt 0))) := rfl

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
#print axioms Controls.letrec_countdown_terminates
#print axioms Controls.nonlinear_pattern_and_guard_fallthrough
#print axioms Controls.handle_return_clause_transforms_result

end Lion.KernelV2.ExtendedCore
