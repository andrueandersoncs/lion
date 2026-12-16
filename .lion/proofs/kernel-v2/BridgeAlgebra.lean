import CanonicalData
import ChaseEUF
import CalmZSet
import DeBruijnKernel
import Observe
import Signs
import Domain
import Cell

/- KERNEL.P3 (BridgeAlgebra).
   Unifies Phase 3's canonical algebra and nine-primitive De Bruijn proof kernel
   with FOUR previously disconnected Lean islands in one Lean 4.21.0 build:
     1. delta/Observe.lean  -> CalmZSet (positive incremental delta = additive Z-set!)
     2. signs/Signs.lean    -> DeBruijnKernel Farkas (sign asymmetry -> certified UNSAT!)
     3. domain/Domain.lean  -> CanonicalData Lisp-in-Logic deferral (summary = readiness!)
     4. cell/Cell.lean      -> Phase 1 Effect.Comp (exact monad homomorphism + blocked!)
   Plus live verified checks of all remaining canonical De Bruijn primitives
   (`derivation/wfs`, `invariant`, `induction/ranking`, `refinement`) and
   interface-morphism transport (`Evidence.transportKernel`). -/
namespace Lion.KernelV2.BridgeAlgebra

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.Evidence
open Lion.KernelV2.Temporal
open Lion.KernelV2.Fairness
open Lion.KernelV2.Refinement
open Lion.KernelV2.CanonicalData
open Lion.KernelV2.ChaseEUF
open Lion.KernelV2.CalmZSet
open Lion.KernelV2.DeBruijnKernel

/-! ## Bridge 1: `delta/Observe.lean` -> `CalmZSet` Exact Additive Z-Set Delta -/

def pathsToZSet {R A : Type} [DecidableEq (Observe.Path R A)]
    (ps : List (Observe.Path R A)) : ZSet (Observe.Path R A) :=
  fun p => (ps.count p : Int)

private theorem owner_none_iff_all {R : Type} (before : Observe.World R) (rs : List R) :
    Observe.owner before rs = none ↔ rs.all before = true := by
  unfold Observe.owner
  induction rs with
  | nil => simp [List.findIdx?, List.findIdx?.go]
  | cons r rs ih =>
    cases hb : before r with
    | false =>
      simp [List.findIdx?_cons, hb]
    | true =>
      simp only [List.findIdx?_cons, hb, Bool.not_true, Bool.false_eq_true, ↓reduceIte,
        List.all_cons, Bool.true_and]
      cases hidx : List.findIdx? (fun x => !before x) rs with
      | none =>
        simp [Option.map, ih.mp hidx]
      | some n =>
        have hfalse : rs.all before = false := by
          cases ha : rs.all before with
          | false => rfl
          | true =>
            have hn := ih.mpr ha
            rw [hidx] at hn; cases hn
        simp [Option.map, hfalse]

private theorem count_partition_filter_tag {R A : Type} [DecidableEq (Observe.Path R A)]
    (before : Observe.World R) (ps : List (Observe.Path R A)) (p : Observe.Path R A) :
    (ps.count p : Int) =
    ((ps.filter (Observe.present before)).count p : Int) +
    (((ps.filterMap (Observe.tag before)).map Prod.snd).count p : Int) := by
  induction ps with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.count_cons, List.filter_cons, List.filterMap_cons]
    cases hpres : Observe.present before x with
    | true =>
      have hown : Observe.owner before x.1 = none := (owner_none_iff_all before x.1).mpr hpres
      have htag : Observe.tag before x = none := by simp [Observe.tag, hown]
      simp only [htag, ↓reduceIte, List.count_cons]
      omega
    | false =>
      have hown_ne : Observe.owner before x.1 ≠ none := by
        intro hn
        have ht := (owner_none_iff_all before x.1).mp hn
        unfold Observe.present at hpres
        rw [ht] at hpres; cases hpres
      cases hown : Observe.owner before x.1 with
      | none => exact absurd hown hown_ne
      | some i =>
        have htag : Observe.tag before x = some (i, x) := by simp [Observe.tag, hown]
        simp only [htag, Bool.false_eq_true, ↓reduceIte, List.map_cons, List.count_cons]
        omega

-- Exact Bridge 1 Theorem: Under any monotone world transition (`before <= now`),
-- `Observe.run now q`'s multiplicity Z-set is the exact Z-set sum of `Observe.run before q`
-- and the incremental delta `(Observe.update before now q).map Prod.snd`!
theorem bridge1_observe_zset {R A : Type} [DecidableEq (Observe.Path R A)]
    (before now : Observe.World R)
    (hMono : ∀ r, before r = true → now r = true)
    (q : Observe.Program R A) :
    pathsToZSet (Observe.run now q) =
    zAdd (pathsToZSet (Observe.run before q))
         (pathsToZSet ((Observe.update before now q).map Prod.snd)) := by
  have hAnd : (fun r => before r && now r) = before := by
    funext r
    cases hb : before r with
    | false => rfl
    | true => simp [hMono r hb]
  have hCommon : (Observe.run now q).filter (Observe.present before) = Observe.run before q := by
    rw [Observe.common before now q, hAnd]
  have hOrd : Observe.update before now q = (Observe.run now q).filterMap (Observe.tag before) :=
    Observe.ordered before now q
  funext p
  unfold pathsToZSet zAdd
  rw [← hCommon, hOrd]
  exact count_partition_filter_tag before (Observe.run now q) p

/-! ## Bridge 2: `signs/Signs.lean` -> `DeBruijnKernel` Farkas Unsatisfiability -/

def signAsymSys : List LinIneq :=
  [⟨[1, -1], -1⟩, ⟨[-1, 1], -1⟩]

def signAsymCert : UnifiedCert :=
  .farkasSplit (.farkas [1, 1])

theorem bridge2_signs_farkas_checked :
    checkUnified DeBruijnKernel.Controls.emptyW signAsymCert (.linUnsat signAsymSys) = true := by
  decide

-- Links `Lion.Signs.satisfies (· = -1)` directly to DeBruijnKernel's Farkas checker:
-- no integers `(x, y)` can simultaneously satisfy `Signs.satisfies (· = -1) x y` and
-- `Signs.satisfies (· = -1) y x`, certified by `DeBruijnKernel.checkUnified_sound`!
theorem bridge2_signs_farkas (x y : Int) :
    ¬ (Signs.satisfies (· = -1) x y ∧ Signs.satisfies (· = -1) y x) := by
  rintro ⟨hxy, hyx⟩
  have hlt1 : x < y := (Signs.comparison x y).1.mp hxy
  have hlt2 : y < x := (Signs.comparison y x).1.mp hyx
  have hUnsat := (checkUnified_sound DeBruijnKernel.Controls.emptyW signAsymCert
    (.linUnsat signAsymSys) bridge2_signs_farkas_checked).1
  apply hUnsat (fun i => if i = 0 then x else y)
  intro q hq
  cases hq with
  | head =>
    unfold SatIneq evalLin; simp; omega
  | tail _ hq2 =>
    cases hq2 with
    | head =>
      unfold SatIneq evalLin; simp; omega
    | tail _ hbad => cases hbad

/-! ## Bridge 3: `domain/Domain.lean` -> `CanonicalData` Lisp-in-Logic Deferral -/

def boundPerm (penv : String → Option Val) : Domain.Permission String :=
  fun x => ∃ v, penv x = some v

def exprObligTree : LExpr → Domain.Tree String
  | .lit _ => .done
  | .var x => .step (some [x]) .done
  | .addRat a b => .split (some []) (exprObligTree a) (exprObligTree b)
  | .eqVal a b => .split (some []) (exprObligTree a) (exprObligTree b)
  | .fitsSchema e _ => exprObligTree e
  | .ifThenElse c t e =>
      .split (some []) (exprObligTree c) (.split (some []) (exprObligTree t) (exprObligTree e))

theorem domain_accepted_binds_freeVars (penv : String → Option Val) (e : LExpr)
    (hAcc : Domain.accepted (boundPerm penv) (exprObligTree e)) :
    ∀ x, x ∈ freeVars e → ∃ v, penv x = some v := by
  induction e with
  | lit _ => intro _ hx; cases hx
  | var y =>
    intro x hx
    simp only [freeVars, List.mem_singleton] at hx
    subst hx
    exact hAcc.1 x (.head _)
  | addRat a b iha ihb =>
    intro x hx
    simp only [freeVars, List.mem_append] at hx
    rcases hx with ha | hb
    · exact iha hAcc.2.1 x ha
    · exact ihb hAcc.2.2 x hb
  | eqVal a b iha ihb =>
    intro x hx
    simp only [freeVars, List.mem_append] at hx
    rcases hx with ha | hb
    · exact iha hAcc.2.1 x ha
    · exact ihb hAcc.2.2 x hb
  | fitsSchema e _ ih =>
    intro x hx
    exact ih hAcc x hx
  | ifThenElse c t e ihc iht ihe =>
    intro x hx
    simp only [freeVars, List.mem_append] at hx
    rcases hx with (hc | ht) | he
    · exact ihc hAcc.2.1 x hc
    · exact iht hAcc.2.2.2.1 x ht
    · exact ihe hAcc.2.2.2.2 x he

-- Exact Bridge 3 Theorem: Compiling `exprObligTree e` once via `Domain.summary`
-- statically guarantees that whenever `Domain.allows (boundPerm penv) (Domain.summary ...)`,
-- `CanonicalData.evalLogic penv e` NEVER defers (`≠ Outcome.wait`)!
theorem bridge3_domain_deferral (penv : String → Option Val) (e : LExpr)
    (hSum : Domain.allows (boundPerm penv) (Domain.summary (exprObligTree e))) :
    evalLogic penv e ≠ Outcome.wait := by
  have hAcc : Domain.accepted (boundPerm penv) (exprObligTree e) :=
    (Domain.fixed (boundPerm penv) (exprObligTree e)).mpr hSum
  have hBound : ∀ x, x ∈ freeVars e → ∃ v, penv x = some v :=
    domain_accepted_binds_freeVars penv e hAcc
  clear hAcc hSum
  induction e with
  | lit _ => intro h; cases h
  | var x =>
    rcases hBound x (by simp [freeVars]) with ⟨v, hv⟩
    simp [evalLogic, hv]
  | addRat a b iha ihb =>
    have ha := iha (fun x hx => hBound x (by simp [freeVars, hx]))
    have hb := ihb (fun x hx => hBound x (by simp [freeVars, hx]))
    unfold evalLogic
    cases hla : evalLogic penv a with
    | wait => exact False.elim (ha hla)
    | err _ | outOfFuel | blocked => intro h; cases h
    | ok va =>
      cases va with
      | rat qa =>
        cases hlb : evalLogic penv b with
        | wait => exact False.elim (hb hlb)
        | ok vb => cases vb <;> (intro h; cases h)
        | err _ | outOfFuel | blocked => intro h; cases h
      | null | bool _ | str _ | arr _ | obj _ | adt _ _ | unknown _ => intro h; cases h
  | eqVal a b iha ihb =>
    have ha := iha (fun x hx => hBound x (by simp [freeVars, hx]))
    have hb := ihb (fun x hx => hBound x (by simp [freeVars, hx]))
    unfold evalLogic
    cases hla : evalLogic penv a with
    | wait => exact False.elim (ha hla)
    | err _ | outOfFuel | blocked => intro h; cases h
    | ok _ =>
      cases hlb : evalLogic penv b with
      | wait => exact False.elim (hb hlb)
      | ok _ | err _ | outOfFuel | blocked => intro h; cases h
  | fitsSchema e s ih =>
    have he := ih (fun x hx => hBound x (by simp [freeVars, hx]))
    unfold evalLogic
    cases hl : evalLogic penv e with
    | wait => exact False.elim (he hl)
    | ok _ | err _ | outOfFuel | blocked => intro h; cases h
  | ifThenElse c t e ihc iht ihe =>
    have hc := ihc (fun x hx => hBound x (by simp [freeVars, hx]))
    have ht := iht (fun x hx => hBound x (by simp [freeVars, hx]))
    have he := ihe (fun x hx => hBound x (by simp [freeVars, hx]))
    unfold evalLogic
    cases hlc : evalLogic penv c with
    | wait => exact False.elim (hc hlc)
    | err _ | outOfFuel | blocked => intro h; cases h
    | ok vc =>
      cases vc with
      | bool b =>
        cases b with
        | false => exact he
        | true => exact ht
      | null | rat _ | str _ | arr _ | obj _ | adt _ _ | unknown _ => intro h; cases h

/-! ## Bridge 4: `cell/Cell.lean` -> Phase 1 `Effect.Comp` Exact Monad Homomorphism -/

def cellSig (Q : Type) : Effect.Sig where
  Op := Q
  Reply := fun _ => Bool

def embedCell {Q E A : Type} : Cell.Tree Q E A → Effect.Comp (cellSig Q) E A
  | .ret a => .done (.ok a)
  | .fail e => .done (.err e)
  | .blocked => .done .blocked
  | .ask q yes no => .perform q (fun (b : Bool) => if b then embedCell yes else embedCell no)

theorem bridge4_cell_bind {Q E A B : Type} (p : Cell.Tree Q E A) (k : A → Cell.Tree Q E B) :
    embedCell (Cell.bind p k) = Effect.Comp.bind (embedCell p) (fun a => embedCell (k a)) := by
  induction p with
  | ret a => rfl
  | fail e => rfl
  | blocked => rfl
  | ask q yes no ihy ihn =>
    change Effect.Comp.perform q (fun (b : Bool) => if b then embedCell (Cell.bind yes k) else embedCell (Cell.bind no k)) =
           Effect.Comp.perform q (fun (b : Bool) => Effect.Comp.bind (if b then embedCell yes else embedCell no) (fun a => embedCell (k a)))
    apply congrArg (@Effect.Comp.perform (cellSig Q) E B q)
    funext (b : Bool)
    cases b with
    | false => exact ihn
    | true => exact ihy

theorem bridge4_cell_blocked_uncatchable {Q E A : Type} (h : E → Effect.Comp (cellSig Q) E A) :
    Effect.Comp.catchComp (embedCell (Cell.Tree.blocked : Cell.Tree Q E A)) h =
    Effect.Comp.done .blocked := rfl

/-! ## Live Verification of All Remaining Canonical De Bruijn Primitives & Kernel Transport -/

namespace AllNineControls

-- Primitive 1 (`derivation/wfs`): base fact 0 = true, atom 1 = false, rule 0: head 2 <- +[0], -[1].
def wDeriv : LogicWorld where
  bound := 3
  base := fun a => a == 0
  rules := [⟨2, [0], [1]⟩]

def wDerivCert : WFSCert :=
  ⟨[], fun a => a == 0 || a == 2, .ruleApp 0 [.baseFact 0]⟩

theorem valid_deriv_accepted :
    checkUnified wDeriv (.deriv wDerivCert) (.deriv 2) = true := by
  decide

theorem stale_deriv_rejected :
    checkUnified ⟨3, fun _ => false, wDeriv.rules⟩ (.deriv wDerivCert) (.deriv 2) = false := by
  decide

-- Primitive 6 (`invariant`): 3-state countdown 2 -> 1 -> 0 -> 0 with safety `s < 3`.
def countdownSys : FinSys where
  bound := 3
  initB := fun s => s == 2
  stepB := fun s t => (s == 2 && t == 1) || (s == 1 && t == 0) || (s == 0 && t == 0)

def emptyInitSys : FinSys where
  bound := 3
  initB := fun _ => false
  stepB := countdownSys.stepB

theorem valid_invariant_accepted :
    checkUnified wDeriv (.inv (fun s => decide (s < 3)))
      (.invSafe countdownSys (fun s => decide (s < 3))) = true := by
  decide

theorem vacuous_invariant_rejected :
    checkUnified wDeriv (.inv (fun _ => true))
      (.invSafe emptyInitSys (fun _ => true)) = false := by
  decide

-- Primitive 7 (`induction/ranking`): countdown reaches goal `s == 0` under WF of step with rank `id`.
theorem valid_ranking_accepted :
    checkUnified wDeriv (.ranking (fun s => decide (s < 3)) (fun s => s))
      (.rankLive countdownSys (fun s => s == 0) countdownSys.stepB) = true := by
  decide

-- Primitive 8 (`refinement`): 3-state concrete countdown stutters onto 2-state abstract `{1 -> 0 -> 0}` via `map 2 = 1, map 1 = 1, map 0 = 0`!
def absTwoState : FinSys where
  bound := 2
  initB := fun s => s == 1
  stepB := fun s t => (s == 1 && t == 0) || (s == 0 && t == 0)

def stutterMap (s : Nat) : Nat := if s == 0 then 0 else 1

theorem valid_refinement_accepted :
    checkUnified wDeriv (.refine stutterMap) (.refines countdownSys absTwoState) = true := by
  decide

-- Phase 1 `Evidence.transportKernel` works directly on `DeBruijnKernel.canonicalProofKernel`!
theorem canonical_kernel_transports_along_id :
    (transportKernel (Morphism.id logicWorldInterface) canonicalProofKernel).check
      wDeriv (.refine stutterMap) (.refines countdownSys absTwoState) = true :=
  valid_refinement_accepted

end AllNineControls

#print axioms bridge1_observe_zset
#print axioms bridge2_signs_farkas
#print axioms bridge3_domain_deferral
#print axioms bridge4_cell_bind
#print axioms bridge4_cell_blocked_uncatchable
#print axioms AllNineControls.valid_deriv_accepted
#print axioms AllNineControls.stale_deriv_rejected
#print axioms AllNineControls.valid_invariant_accepted
#print axioms AllNineControls.vacuous_invariant_rejected
#print axioms AllNineControls.valid_ranking_accepted
#print axioms AllNineControls.valid_refinement_accepted
#print axioms AllNineControls.canonical_kernel_transports_along_id

end Lion.KernelV2.BridgeAlgebra
