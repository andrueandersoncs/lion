import Core
import Fiber
import Temporal
import Refinement

/- KERNEL.W10 (Choreography). Cross-Tier Choreographic Endpoint Projection (EPP)
   and Viaduct Trust-Boundary Information-Flow Synthesis (L-01, S-01, P-06, S-06).

   Formalizes:
   1. Global multiparty choreographies (`Chor`), local endpoint processes (`LocalProc`),
      computable endpoint projection (`epp` / `projectNet`) with strict syntactic-equality
      branch merge (`mergeLocal`, Carbone-Honda-Yoshida style), synchronous multiparty
      semantics (`ChorStep` with Montesi independent concurrency delay rules, and `NetStep`),
      exact forward/backward bisimulation (`epp_sound_step`, `epp_complete_step`), reachable
      deadlock-freedom (`epp_deadlock_free`, `epp_reachable_deadlock_free`), termination
      (`epp_progress_to_end`), and full finite-trace equivalence (`epp_trace_equiv`).
   2. Direct TLA+ stuttering-refinement bridge (`eppRefinement`, `chorToNetRefinement`,
      `epp_refinement_sound`, `netSystem_nonVacuous`, `netSystem_serial`,
      `netSystem_exists_run`) to `Refinement.StutterRefinement` and `Temporal.System`.
   3. Viaduct confidentiality/integrity trust-boundary lattice (`ConfLevel`, `IntegLevel`,
      `SecLabel`, `TrustLevel`, `CapMask`, `canFlow`), placement validator (`checkPlacement`),
      end-to-end non-leakage (`checkPlacement_no_secret_leak`, `epp_refinement_no_secret_leak`)
      and integrity non-forgery (`checkPlacement_no_integrity_forgery`), verified compilation
      into `Fiber.restrict` capability-gated interaction trees (`compileToCapTree`,
      exact adequacy `compileToCapTree_usesCmd_iff`, `compileToCapTree_preserves_ops`,
      `checkPlacement_respects_fiber_caps` via `Fiber.restrict_blocks_forbidden`), and
      automatic cross-tier synthesis from located computation graphs (`PlacedExpr`,
      `checkPlaced`, `checkPlaced_no_laundering`, `checkPlaced_no_implicit_endorsement`,
      `placeToChor`, `viaduct_synthesis_e2e`).
   4. Eleven constructive negative controls + positive non-vacuity witnesses proving cyclic
      hand-written endpoints deadlock, unmergeable choices fail EPP, self-sends are rejected,
      secret leaks, same-tier/cross-tier laundering, untrusted secret leaves, implicit
      endorsement, privilege escalations, integrity forgery, and duplicate choice labels
      are all rejected, while allowed ops are positively preserved in compiled `Fiber` trees.

   Zero `sorry`, zero custom axioms, zero `Classical.choice`, zero compiler warnings. -/

namespace Lion.KernelV2.Choreography

open Lion
open Lion.KernelV2
open Lion.KernelV2.Temporal
open Lion.KernelV2.Refinement

/-! ## Section 1: Roles, Labels, Operations & Constructive Equality Helpers -/

inductive Role where
  | browser
  | server
  | worker
  | store
  deriving DecidableEq, Repr

abbrev Label := Nat
abbrev OpId := Nat

def roleEq : Role → Role → Bool
  | .browser, .browser => true
  | .server, .server => true
  | .worker, .worker => true
  | .store, .store => true
  | _, _ => false

theorem roleEq_refl (r : Role) : roleEq r r = true := by
  cases r <;> rfl

theorem roleEq_eq_true_iff (a b : Role) : roleEq a b = true ↔ a = b := by
  cases a <;> cases b <;> constructor <;> intro h
  all_goals first | rfl | cases h

theorem roleEq_eq_false_iff (a b : Role) : roleEq a b = false ↔ a ≠ b := by
  cases a <;> cases b <;> constructor <;> intro h
  all_goals first
    | (intro heq; cases heq; cases h)
    | (exfalso; exact h rfl)
    | (intro heq; cases heq)
    | rfl

def natEq : Nat → Nat → Bool
  | 0, 0 => true
  | n + 1, m + 1 => natEq n m
  | _, _ => false

theorem natEq_refl (n : Nat) : natEq n n = true := by
  induction n with
  | zero => rfl
  | succ _ ih => exact ih

theorem natEq_eq_true_iff (n m : Nat) : natEq n m = true ↔ n = m := by
  induction n generalizing m with
  | zero =>
    cases m with
    | zero => exact ⟨fun _ => rfl, fun _ => rfl⟩
    | succ _ => exact ⟨fun h => (by cases h), fun h => (by cases h)⟩
  | succ n ih =>
    cases m with
    | zero => exact ⟨fun h => (by cases h), fun h => (by cases h)⟩
    | succ m =>
      constructor
      · intro h; exact congrArg Nat.succ ((ih m).mp h)
      · intro h; injection h with h'; exact (ih m).mpr h'

theorem natEq_eq_false_iff (n m : Nat) : natEq n m = false ↔ n ≠ m := by
  cases h : natEq n m with
  | false =>
    constructor
    · intro _ heq
      subst heq
      rw [natEq_refl] at h
      cases h
    · intro _; rfl
  | true =>
    have heq := (natEq_eq_true_iff n m).mp h
    constructor
    · intro hf; cases hf
    · intro hne; exact False.elim (hne heq)

private theorem bool_and_left {a b : Bool} (h : (a && b) = true) : a = true := by
  cases a with
  | true => rfl
  | false => cases h

private theorem bool_and_right {a b : Bool} (h : (a && b) = true) : b = true := by
  cases a with
  | true => exact h
  | false => cases h

private theorem bool_not_eq_true {b : Bool} (h : (!b) = true) : b = false := by
  cases b with
  | false => rfl
  | true => cases h

private theorem bool_or_eq_false_left {a b : Bool} (h : (a || b) = false) : a = false := by
  cases a with
  | false => rfl
  | true => cases h

private theorem bool_or_eq_false_right {a b : Bool} (h : (a || b) = false) : b = false := by
  cases a with
  | false => exact h
  | true => cases h

private theorem bool_or_eq_true_elim {a b : Bool} (h : (a || b) = true) : a = true ∨ b = true := by
  cases a with
  | true => exact Or.inl rfl
  | false => exact Or.inr h

/-! ## Section 2: Global Choreographies, Local Processes & Endpoint Projection -/

inductive Chor where
  | done
  | comm (sender receiver : Role) (label : Label) (cont : Chor)
  | choice (decider receiver : Role) (l1 : Label) (c1 : Chor) (l2 : Label) (c2 : Chor)
  | localComp (r : Role) (op : OpId) (cont : Chor)
  deriving DecidableEq, Repr

inductive LocalProc where
  | pend
  | send (to : Role) (label : Label) (cont : LocalProc)
  | recv (fromRole : Role) (label : Label) (cont : LocalProc)
  | select (to : Role) (l1 : Label) (p1 : LocalProc) (l2 : Label) (p2 : LocalProc)
  | branch (fromRole : Role) (l1 : Label) (p1 : LocalProc) (l2 : Label) (p2 : LocalProc)
  | doLocal (op : OpId) (cont : LocalProc)
  deriving DecidableEq, Repr

def wfChor : Chor → Bool
  | .done => true
  | .comm s r _ cont => !(roleEq s r) && wfChor cont
  | .choice d r l1 c1 l2 c2 => !(roleEq d r) && !(natEq l1 l2) && wfChor c1 && wfChor c2
  | .localComp _ _ cont => wfChor cont

def wfProc : LocalProc → Bool
  | .pend => true
  | .send _ _ cont => wfProc cont
  | .recv _ _ cont => wfProc cont
  | .select _ l1 p1 l2 p2 => !(natEq l1 l2) && wfProc p1 && wfProc p2
  | .branch _ l1 p1 l2 p2 => !(natEq l1 l2) && wfProc p1 && wfProc p2
  | .doLocal _ cont => wfProc cont

def chorSize : Chor → Nat
  | .done => 0
  | .comm _ _ _ cont => chorSize cont + 1
  | .choice _ _ _ c1 _ c2 => chorSize c1 + chorSize c2 + 1
  | .localComp _ _ cont => chorSize cont + 1

def mergeLocal : LocalProc → LocalProc → Option LocalProc
  | .pend, .pend => some .pend
  | .send to1 l1 k1, .send to2 l2 k2 =>
      if roleEq to1 to2 && natEq l1 l2 then
        match mergeLocal k1 k2 with
        | some k => some (.send to1 l1 k)
        | none => none
      else none
  | .recv fr1 l1 k1, .recv fr2 l2 k2 =>
      if roleEq fr1 fr2 && natEq l1 l2 then
        match mergeLocal k1 k2 with
        | some k => some (.recv fr1 l1 k)
        | none => none
      else none
  | .select to1 l1a p1a l1b p1b, .select to2 l2a p2a l2b p2b =>
      if roleEq to1 to2 && natEq l1a l2a && natEq l1b l2b then
        match mergeLocal p1a p2a, mergeLocal p1b p2b with
        | some pa, some pb => some (.select to1 l1a pa l1b pb)
        | _, _ => none
      else none
  | .branch fr1 l1a p1a l1b p1b, .branch fr2 l2a p2a l2b p2b =>
      if roleEq fr1 fr2 && natEq l1a l2a && natEq l1b l2b then
        match mergeLocal p1a p2a, mergeLocal p1b p2b with
        | some pa, some pb => some (.branch fr1 l1a pa l1b pb)
        | _, _ => none
      else none
  | .doLocal op1 k1, .doLocal op2 k2 =>
      if natEq op1 op2 then
        match mergeLocal k1 k2 with
        | some k => some (.doLocal op1 k)
        | none => none
      else none
  | _, _ => none

theorem mergeLocal_idem (p : LocalProc) : mergeLocal p p = some p := by
  induction p with
  | pend => rfl
  | send to l k ih =>
    unfold mergeLocal
    rw [roleEq_refl, natEq_refl, ih]
    rfl
  | recv fr l k ih =>
    unfold mergeLocal
    rw [roleEq_refl, natEq_refl, ih]
    rfl
  | select to l1 p1 l2 p2 ih1 ih2 =>
    unfold mergeLocal
    rw [roleEq_refl, natEq_refl, natEq_refl, ih1, ih2]
    rfl
  | branch fr l1 p1 l2 p2 ih1 ih2 =>
    unfold mergeLocal
    rw [roleEq_refl, natEq_refl, natEq_refl, ih1, ih2]
    rfl
  | doLocal op k ih =>
    unfold mergeLocal
    rw [natEq_refl, ih]
    rfl

theorem mergeLocal_some_iff (p1 p2 p : LocalProc) :
    mergeLocal p1 p2 = some p ↔ p1 = p ∧ p2 = p := by
  constructor
  · intro h
    induction p1 generalizing p2 p with
    | pend =>
      cases p2 with
      | pend =>
        unfold mergeLocal at h
        injection h with hp
        exact ⟨hp, hp⟩
      | _ => unfold mergeLocal at h; cases h
    | send to1 l1 k1 ih =>
      cases p2 with
      | send to2 l2 k2 =>
        unfold mergeLocal at h
        cases hcond : (roleEq to1 to2 && natEq l1 l2) with
        | false => rw [hcond] at h; cases h
        | true =>
          rw [hcond] at h
          have hto := (roleEq_eq_true_iff to1 to2).mp (bool_and_left hcond)
          have hl := (natEq_eq_true_iff l1 l2).mp (bool_and_right hcond)
          cases hm : mergeLocal k1 k2 with
          | none => rw [hm] at h; cases h
          | some k =>
            rw [hm] at h
            injection h with hp
            subst hp; subst hto; subst hl
            obtain ⟨h1, h2⟩ := ih k2 k hm
            subst h1; subst h2
            exact ⟨rfl, rfl⟩
      | _ => unfold mergeLocal at h; cases h
    | recv fr1 l1 k1 ih =>
      cases p2 with
      | recv fr2 l2 k2 =>
        unfold mergeLocal at h
        cases hcond : (roleEq fr1 fr2 && natEq l1 l2) with
        | false => rw [hcond] at h; cases h
        | true =>
          rw [hcond] at h
          have hfr := (roleEq_eq_true_iff fr1 fr2).mp (bool_and_left hcond)
          have hl := (natEq_eq_true_iff l1 l2).mp (bool_and_right hcond)
          cases hm : mergeLocal k1 k2 with
          | none => rw [hm] at h; cases h
          | some k =>
            rw [hm] at h
            injection h with hp
            subst hp; subst hfr; subst hl
            obtain ⟨h1, h2⟩ := ih k2 k hm
            subst h1; subst h2
            exact ⟨rfl, rfl⟩
      | _ => unfold mergeLocal at h; cases h
    | select to1 l1a p1a l1b p1b ih1 ih2 =>
      cases p2 with
      | select to2 l2a p2a l2b p2b =>
        unfold mergeLocal at h
        cases hcond : (roleEq to1 to2 && natEq l1a l2a && natEq l1b l2b) with
        | false => rw [hcond] at h; cases h
        | true =>
          rw [hcond] at h
          have hcond1 := bool_and_left hcond
          have hto := (roleEq_eq_true_iff to1 to2).mp (bool_and_left hcond1)
          have hla := (natEq_eq_true_iff l1a l2a).mp (bool_and_right hcond1)
          have hlb := (natEq_eq_true_iff l1b l2b).mp (bool_and_right hcond)
          cases hma : mergeLocal p1a p2a with
          | none => rw [hma] at h; cases h
          | some pa =>
            cases hmb : mergeLocal p1b p2b with
            | none => rw [hma, hmb] at h; cases h
            | some pb =>
              rw [hma, hmb] at h
              injection h with hp
              subst hp; subst hto; subst hla; subst hlb
              obtain ⟨ha1, ha2⟩ := ih1 p2a pa hma
              obtain ⟨hb1, hb2⟩ := ih2 p2b pb hmb
              subst ha1; subst ha2; subst hb1; subst hb2
              exact ⟨rfl, rfl⟩
      | _ => unfold mergeLocal at h; cases h
    | branch fr1 l1a p1a l1b p1b ih1 ih2 =>
      cases p2 with
      | branch fr2 l2a p2a l2b p2b =>
        unfold mergeLocal at h
        cases hcond : (roleEq fr1 fr2 && natEq l1a l2a && natEq l1b l2b) with
        | false => rw [hcond] at h; cases h
        | true =>
          rw [hcond] at h
          have hcond1 := bool_and_left hcond
          have hfr := (roleEq_eq_true_iff fr1 fr2).mp (bool_and_left hcond1)
          have hla := (natEq_eq_true_iff l1a l2a).mp (bool_and_right hcond1)
          have hlb := (natEq_eq_true_iff l1b l2b).mp (bool_and_right hcond)
          cases hma : mergeLocal p1a p2a with
          | none => rw [hma] at h; cases h
          | some pa =>
            cases hmb : mergeLocal p1b p2b with
            | none => rw [hma, hmb] at h; cases h
            | some pb =>
              rw [hma, hmb] at h
              injection h with hp
              subst hp; subst hfr; subst hla; subst hlb
              obtain ⟨ha1, ha2⟩ := ih1 p2a pa hma
              obtain ⟨hb1, hb2⟩ := ih2 p2b pb hmb
              subst ha1; subst ha2; subst hb1; subst hb2
              exact ⟨rfl, rfl⟩
      | _ => unfold mergeLocal at h; cases h
    | doLocal op1 k1 ih =>
      cases p2 with
      | doLocal op2 k2 =>
        unfold mergeLocal at h
        cases hcond : natEq op1 op2 with
        | false => rw [hcond] at h; cases h
        | true =>
          rw [hcond] at h
          have hop := (natEq_eq_true_iff op1 op2).mp hcond
          cases hm : mergeLocal k1 k2 with
          | none => rw [hm] at h; cases h
          | some k =>
            rw [hm] at h
            injection h with hp
            subst hp; subst hop
            obtain ⟨h1, h2⟩ := ih k2 k hm
            subst h1; subst h2
            exact ⟨rfl, rfl⟩
      | _ => unfold mergeLocal at h; cases h
  · rintro ⟨rfl, rfl⟩
    exact mergeLocal_idem _

theorem mergeLocal_comm (p1 p2 : LocalProc) : mergeLocal p1 p2 = mergeLocal p2 p1 := by
  cases h : mergeLocal p1 p2 with
  | some p =>
    obtain ⟨h1, h2⟩ := (mergeLocal_some_iff p1 p2 p).mp h
    rw [h1, h2]
    exact (mergeLocal_idem p).symm
  | none =>
    cases h' : mergeLocal p2 p1 with
    | none => rfl
    | some p =>
      obtain ⟨h2, h1⟩ := (mergeLocal_some_iff p2 p1 p).mp h'
      rw [h1, h2, mergeLocal_idem] at h
      cases h

-- Endpoint Projection (EPP) of a global choreography onto a single role.
def epp : Chor → Role → Option LocalProc
  | .done, _ => some .pend
  | .comm s r l cont, x =>
      match epp cont x with
      | none => none
      | some k =>
          if roleEq x s then some (.send r l k)
          else if roleEq x r then some (.recv s l k)
          else some k
  | .choice d r l1 c1 l2 c2, x =>
      match epp c1 x, epp c2 x with
      | some p1, some p2 =>
          if roleEq x d then some (.select r l1 p1 l2 p2)
          else if roleEq x r then some (.branch d l1 p1 l2 p2)
          else mergeLocal p1 p2
      | _, _ => none
  | .localComp r op cont, x =>
      match epp cont x with
      | none => none
      | some k =>
          if roleEq x r then some (.doLocal op k)
          else some k

abbrev NetConfig := Role → LocalProc

def endNet : NetConfig := fun _ => .pend

def projectNet (c : Chor) : Option NetConfig :=
  match epp c .browser, epp c .server, epp c .worker, epp c .store with
  | some pb, some ps, some pw, some pst =>
      some (fun r => match r with
        | .browser => pb
        | .server => ps
        | .worker => pw
        | .store => pst)
  | _, _, _, _ => none

theorem projectNet_eq_some_iff (c : Chor) (net : NetConfig) :
    projectNet c = some net ↔ ∀ r, epp c r = some (net r) := by
  constructor
  · intro h
    unfold projectNet at h
    cases hb : epp c .browser with
    | none => rw [hb] at h; cases h
    | some pb =>
      cases hs : epp c .server with
      | none => rw [hb, hs] at h; cases h
      | some ps =>
        cases hw : epp c .worker with
        | none => rw [hb, hs, hw] at h; cases h
        | some pw =>
          cases hst : epp c .store with
          | none => rw [hb, hs, hw, hst] at h; cases h
          | some pst =>
            rw [hb, hs, hw, hst] at h
            injection h with hnet
            subst hnet
            intro r
            cases r with
            | browser => exact hb
            | server => exact hs
            | worker => exact hw
            | store => exact hst
  · intro h
    unfold projectNet
    rw [h .browser, h .server, h .worker, h .store]
    apply congrArg some
    apply funext
    intro r
    cases r <;> rfl

theorem epp_wfProc (c : Chor) (x : Role) (p : LocalProc)
    (hwf : wfChor c = true) (hepp : epp c x = some p) : wfProc p = true := by
  induction c generalizing p with
  | done =>
    unfold epp at hepp
    injection hepp with hp
    subst hp
    rfl
  | comm s r l cont ih =>
    unfold wfChor at hwf
    have hwfC := bool_and_right hwf
    unfold epp at hepp
    cases hk : epp cont x with
    | none => rw [hk] at hepp; cases hepp
    | some k =>
      rw [hk] at hepp
      have hwfk := ih k hwfC hk
      cases hxs : roleEq x s with
      | true =>
        rw [hxs] at hepp
        injection hepp with hp; subst hp
        exact hwfk
      | false =>
        rw [hxs] at hepp
        cases hxr : roleEq x r with
        | true =>
          rw [hxr] at hepp
          injection hepp with hp; subst hp
          exact hwfk
        | false =>
          rw [hxr] at hepp
          injection hepp with hp; subst hp
          exact hwfk
  | choice d r l1 c1 l2 c2 ih1 ih2 =>
    unfold wfChor at hwf
    have hwf2 := bool_and_right hwf
    have hwf12 := bool_and_left hwf
    have hwf1 := bool_and_right hwf12
    have hneL := bool_and_right (bool_and_left hwf12)
    unfold epp at hepp
    cases h1 : epp c1 x with
    | none => rw [h1] at hepp; cases hepp
    | some p1 =>
      cases h2 : epp c2 x with
      | none => rw [h1, h2] at hepp; cases hepp
      | some p2 =>
        rw [h1, h2] at hepp
        have hwfp1 := ih1 p1 hwf1 h1
        have hwfp2 := ih2 p2 hwf2 h2
        cases hxd : roleEq x d with
        | true =>
          rw [hxd] at hepp
          injection hepp with hp; subst hp
          unfold wfProc
          rw [hneL, hwfp1, hwfp2]; rfl
        | false =>
          rw [hxd] at hepp
          cases hxr : roleEq x r with
          | true =>
            rw [hxr] at hepp
            injection hepp with hp; subst hp
            unfold wfProc
            rw [hneL, hwfp1, hwfp2]; rfl
          | false =>
            rw [hxr] at hepp
            obtain ⟨hp1, _⟩ := (mergeLocal_some_iff p1 p2 p).mp hepp
            subst hp1
            exact hwfp1
  | localComp r op cont ih =>
    unfold wfChor at hwf
    unfold epp at hepp
    cases hk : epp cont x with
    | none => rw [hk] at hepp; cases hepp
    | some k =>
      rw [hk] at hepp
      have hwfk := ih k hwf hk
      cases hxr : roleEq x r with
      | true =>
        rw [hxr] at hepp
        injection hepp with hp; subst hp
        exact hwfk
      | false =>
        rw [hxr] at hepp
        injection hepp with hp; subst hp
        exact hwfk

def wfNet (net : NetConfig) : Prop :=
  ∀ r, wfProc (net r) = true

theorem projectNet_wfNet (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) : wfNet net := by
  intro r
  exact epp_wfProc c r (net r) hwf ((projectNet_eq_some_iff c net).mp hproj r)

/-! ## Section 3: Global Semantics, Projected Network Semantics & Bisimulation -/

inductive TraceEvent where
  | evComm (sender receiver : Role) (label : Label)
  | evChoose (decider receiver : Role) (label : Label)
  | evLocal (r : Role) (op : OpId)
  deriving DecidableEq, Repr

def involvesRole (r : Role) : TraceEvent → Bool
  | .evComm s recv _ => roleEq r s || roleEq r recv
  | .evChoose d recv _ => roleEq r d || roleEq r recv
  | .evLocal a _ => roleEq r a

def updateNet (net : NetConfig) (r : Role) (p : LocalProc) : NetConfig :=
  fun x => if roleEq x r then p else net x

theorem updateNet_eq (net : NetConfig) (r : Role) (p : LocalProc) :
    updateNet net r p r = p := by
  unfold updateNet
  rw [roleEq_refl, if_pos rfl]

theorem updateNet_ne (net : NetConfig) (r x : Role) (p : LocalProc) (h : x ≠ r) :
    updateNet net r p x = net x := by
  unfold updateNet
  rw [(roleEq_eq_false_iff x r).mpr h, if_neg Bool.false_ne_true]

-- Global choreography semantics (head actions + Montesi independent concurrency delay rules).
inductive ChorStep : Chor → TraceEvent → Chor → Prop where
  | comm {s r : Role} {l : Label} {cont : Chor} (hne : s ≠ r) :
      ChorStep (.comm s r l cont) (.evComm s r l) cont
  | choose1 {d r : Role} {l1 l2 : Label} {c1 c2 : Chor} (hne : d ≠ r) (hnl : l1 ≠ l2) :
      ChorStep (.choice d r l1 c1 l2 c2) (.evChoose d r l1) c1
  | choose2 {d r : Role} {l1 l2 : Label} {c1 c2 : Chor} (hne : d ≠ r) (hnl : l1 ≠ l2) :
      ChorStep (.choice d r l1 c1 l2 c2) (.evChoose d r l2) c2
  | localOp {r : Role} {op : OpId} {cont : Chor} :
      ChorStep (.localComp r op cont) (.evLocal r op) cont
  | delayComm {s r : Role} {l : Label} {cont cont' : Chor} {ev : TraceEvent}
      (hs : involvesRole s ev = false)
      (hr : involvesRole r ev = false)
      (hstep : ChorStep cont ev cont') :
      ChorStep (.comm s r l cont) ev (.comm s r l cont')
  | delayChoice {d r : Role} {l1 l2 : Label} {c1 c1' c2 c2' : Chor} {ev : TraceEvent}
      (hd : involvesRole d ev = false)
      (hr : involvesRole r ev = false)
      (h1 : ChorStep c1 ev c1')
      (h2 : ChorStep c2 ev c2') :
      ChorStep (.choice d r l1 c1 l2 c2) ev (.choice d r l1 c1' l2 c2')
  | delayLocal {r : Role} {op : OpId} {cont cont' : Chor} {ev : TraceEvent}
      (hr : involvesRole r ev = false)
      (hstep : ChorStep cont ev cont') :
      ChorStep (.localComp r op cont) ev (.localComp r op cont')

-- Synchronous multiparty network semantics over local endpoint processes.
inductive NetStep : NetConfig → TraceEvent → NetConfig → Prop where
  | comm {net : NetConfig} {s r : Role} {l : Label} {ps pr : LocalProc}
      (hne : s ≠ r)
      (hs : net s = .send r l ps)
      (hr : net r = .recv s l pr) :
      NetStep net (.evComm s r l) (updateNet (updateNet net s ps) r pr)
  | choose1 {net : NetConfig} {d r : Role} {l1 l2 : Label} {pd1 pd2 pr1 pr2 : LocalProc}
      (hne : d ≠ r)
      (hd : net d = .select r l1 pd1 l2 pd2)
      (hr : net r = .branch d l1 pr1 l2 pr2) :
      NetStep net (.evChoose d r l1) (updateNet (updateNet net d pd1) r pr1)
  | choose2 {net : NetConfig} {d r : Role} {l1 l2 : Label} {pd1 pd2 pr1 pr2 : LocalProc}
      (hne : d ≠ r)
      (hd : net d = .select r l1 pd1 l2 pd2)
      (hr : net r = .branch d l1 pr1 l2 pr2) :
      NetStep net (.evChoose d r l2) (updateNet (updateNet net d pd2) r pr2)
  | localOp {net : NetConfig} {r : Role} {op : OpId} {pr : LocalProc}
      (hr : net r = .doLocal op pr) :
      NetStep net (.evLocal r op) (updateNet net r pr)

theorem chorStep_preserves_wf {c c' : Chor} {ev : TraceEvent}
    (hstep : ChorStep c ev c') (hwf : wfChor c = true) : wfChor c' = true := by
  induction hstep with
  | comm =>
    unfold wfChor at hwf
    exact bool_and_right hwf
  | choose1 =>
    unfold wfChor at hwf
    exact bool_and_right (bool_and_left hwf)
  | choose2 =>
    unfold wfChor at hwf
    exact bool_and_right hwf
  | localOp =>
    exact hwf
  | delayComm _ _ _ ih =>
    unfold wfChor at hwf ⊢
    rw [bool_and_left hwf, ih (bool_and_right hwf)]
    rfl
  | delayChoice _ _ _ _ ih1 ih2 =>
    unfold wfChor at hwf ⊢
    have hwf2 := bool_and_right hwf
    have hwf12 := bool_and_left hwf
    have hwf1 := bool_and_right hwf12
    have hhdr := bool_and_left hwf12
    rw [hhdr, ih1 hwf1, ih2 hwf2]
    rfl
  | delayLocal _ _ ih =>
    exact ih hwf

theorem chorStep_size_lt {c c' : Chor} {ev : TraceEvent}
    (hstep : ChorStep c ev c') : chorSize c' < chorSize c := by
  induction hstep with
  | comm => exact Nat.lt_succ_self _
  | @choose1 _ _ _ _ c1 c2 _ _ =>
    change chorSize c1 < chorSize c1 + chorSize c2 + 1
    exact Nat.lt_succ_of_le (Nat.le_add_right (chorSize c1) (chorSize c2))
  | @choose2 _ _ _ _ c1 c2 _ _ =>
    change chorSize c2 < chorSize c1 + chorSize c2 + 1
    exact Nat.lt_succ_of_le (Nat.le_add_left (chorSize c2) (chorSize c1))
  | localOp => exact Nat.lt_succ_self _
  | delayComm _ _ _ ih =>
    exact Nat.succ_lt_succ ih
  | delayChoice _ _ _ _ ih1 ih2 =>
    exact Nat.succ_lt_succ (Nat.add_lt_add ih1 ih2)
  | delayLocal _ _ ih =>
    exact Nat.succ_lt_succ ih

theorem netStep_uninvolved_eq {net net' : NetConfig} {ev : TraceEvent}
    (hstep : NetStep net ev net') (u : Role) (hu : involvesRole u ev = false) :
    net' u = net u := by
  cases hstep with
  | comm _ _ _ =>
    unfold involvesRole at hu
    have hus := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_left hu)
    have hur := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_right hu)
    rw [updateNet_ne _ _ _ _ hur, updateNet_ne _ _ _ _ hus]
  | choose1 _ _ _ =>
    unfold involvesRole at hu
    have hud := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_left hu)
    have hur := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_right hu)
    rw [updateNet_ne _ _ _ _ hur, updateNet_ne _ _ _ _ hud]
  | choose2 _ _ _ =>
    unfold involvesRole at hu
    have hud := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_left hu)
    have hur := (roleEq_eq_false_iff _ _).mp (bool_or_eq_false_right hu)
    rw [updateNet_ne _ _ _ _ hur, updateNet_ne _ _ _ _ hud]
  | localOp _ =>
    unfold involvesRole at hu
    have hur := (roleEq_eq_false_iff _ _).mp hu
    rw [updateNet_ne _ _ _ _ hur]

theorem netStep_frame {net1 net1' : NetConfig} {ev : TraceEvent}
    (hstep : NetStep net1 ev net1') (net2 : NetConfig)
    (hagree : ∀ u, involvesRole u ev = true → net2 u = net1 u) :
    ∃ net2', NetStep net2 ev net2' ∧
      (∀ u, involvesRole u ev = true → net2' u = net1' u) ∧
      (∀ u, involvesRole u ev = false → net2' u = net2 u) := by
  cases hstep with
  | @comm s r l ps pr hne hs hr =>
    have hs2 : net2 s = .send r l ps := by
      rw [hagree s (by dsimp only [involvesRole]; rw [roleEq_refl]; rfl)]
      exact hs
    have hr2 : net2 r = .recv s l pr := by
      rw [hagree r (by dsimp only [involvesRole]; rw [roleEq_refl, Bool.or_true])]
      exact hr
    refine ⟨_, NetStep.comm hne hs2 hr2, ?_, ?_⟩
    · intro u hu
      unfold involvesRole at hu
      cases bool_or_eq_true_elim hu with
      | inl hus =>
        have heq := (roleEq_eq_true_iff u s).mp hus
        subst heq
        rw [updateNet_ne _ _ _ _ hne, updateNet_eq, updateNet_ne _ _ _ _ hne, updateNet_eq]
      | inr hur =>
        have heq := (roleEq_eq_true_iff u r).mp hur
        subst heq
        rw [updateNet_eq, updateNet_eq]
    · intro u hu
      exact netStep_uninvolved_eq (NetStep.comm hne hs2 hr2) u hu
  | @choose1 d r l1 l2 pd1 pd2 pr1 pr2 hne hd hr =>
    have hd2 : net2 d = .select r l1 pd1 l2 pd2 := by
      rw [hagree d (by dsimp only [involvesRole]; rw [roleEq_refl]; rfl)]
      exact hd
    have hr2 : net2 r = .branch d l1 pr1 l2 pr2 := by
      rw [hagree r (by dsimp only [involvesRole]; rw [roleEq_refl, Bool.or_true])]
      exact hr
    refine ⟨_, NetStep.choose1 hne hd2 hr2, ?_, ?_⟩
    · intro u hu
      unfold involvesRole at hu
      cases bool_or_eq_true_elim hu with
      | inl hud =>
        have heq := (roleEq_eq_true_iff u d).mp hud
        subst heq
        rw [updateNet_ne _ _ _ _ hne, updateNet_eq, updateNet_ne _ _ _ _ hne, updateNet_eq]
      | inr hur =>
        have heq := (roleEq_eq_true_iff u r).mp hur
        subst heq
        rw [updateNet_eq, updateNet_eq]
    · intro u hu
      exact netStep_uninvolved_eq (NetStep.choose1 hne hd2 hr2) u hu
  | @choose2 d r l1 l2 pd1 pd2 pr1 pr2 hne hd hr =>
    have hd2 : net2 d = .select r l1 pd1 l2 pd2 := by
      rw [hagree d (by dsimp only [involvesRole]; rw [roleEq_refl]; rfl)]
      exact hd
    have hr2 : net2 r = .branch d l1 pr1 l2 pr2 := by
      rw [hagree r (by dsimp only [involvesRole]; rw [roleEq_refl, Bool.or_true])]
      exact hr
    refine ⟨_, NetStep.choose2 hne hd2 hr2, ?_, ?_⟩
    · intro u hu
      unfold involvesRole at hu
      cases bool_or_eq_true_elim hu with
      | inl hud =>
        have heq := (roleEq_eq_true_iff u d).mp hud
        subst heq
        rw [updateNet_ne _ _ _ _ hne, updateNet_eq, updateNet_ne _ _ _ _ hne, updateNet_eq]
      | inr hur =>
        have heq := (roleEq_eq_true_iff u r).mp hur
        subst heq
        rw [updateNet_eq, updateNet_eq]
    · intro u hu
      exact netStep_uninvolved_eq (NetStep.choose2 hne hd2 hr2) u hu
  | @localOp r op pr hr =>
    have hr2 : net2 r = .doLocal op pr := by
      rw [hagree r (by unfold involvesRole; exact roleEq_refl r)]
      exact hr
    refine ⟨_, NetStep.localOp hr2, ?_, ?_⟩
    · intro u hu
      unfold involvesRole at hu
      have heq := (roleEq_eq_true_iff u r).mp hu
      subst heq
      rw [updateNet_eq, updateNet_eq]
    · intro u hu
      exact netStep_uninvolved_eq (NetStep.localOp hr2) u hu

theorem netStep_det {net net1 net2 : NetConfig} {ev : TraceEvent}
    (hwf : wfNet net) (h1 : NetStep net ev net1) (h2 : NetStep net ev net2) :
    net1 = net2 := by
  cases h1 with
  | @comm s r l ps pr _ hs1 hr1 =>
    cases h2 with
    | comm _ hs2 hr2 =>
      rw [hs1] at hs2; injection hs2 with _ _ hps
      rw [hr1] at hr2; injection hr2 with _ _ hpr
      subst hps; subst hpr; rfl
  | @localOp r op pr hr1 =>
    cases h2 with
    | localOp hr2 =>
      rw [hr1] at hr2; injection hr2 with _ hpr
      subst hpr; rfl
  | @choose1 d r l1 l2 pd1 pd2 pr1 pr2 _ hd1 hr1 =>
    cases h2 with
    | choose1 _ hd2 hr2 =>
      rw [hd1] at hd2; injection hd2 with _ _ hpd1 _ _
      rw [hr1] at hr2; injection hr2 with _ _ hpr1 _ _
      subst hpd1; subst hpr1; rfl
    | choose2 _ hd2 _ =>
      rw [hd1] at hd2
      injection hd2 with _ _ _ hl2 _
      have hwfd := hwf d
      rw [hd1] at hwfd
      unfold wfProc at hwfd
      have hnl := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_left (bool_and_left hwfd)))
      exact False.elim (hnl hl2.symm)
  | @choose2 d r l1 l2 pd1 pd2 pr1 pr2 _ hd1 hr1 =>
    cases h2 with
    | choose1 _ hd2 _ =>
      rw [hd1] at hd2
      injection hd2 with _ hl1 _ _ _
      have hwfd := hwf d
      rw [hd1] at hwfd
      unfold wfProc at hwfd
      have hnl := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_left (bool_and_left hwfd)))
      exact False.elim (hnl hl1)
    | choose2 _ hd2 hr2 =>
      rw [hd1] at hd2; injection hd2 with _ _ _ _ hpd2
      rw [hr1] at hr2; injection hr2 with _ _ _ _ hpr2
      subst hpd2; subst hpr2; rfl

-- Helper lemmas unpacking `projectNet` for each choreography constructor.
private theorem projectNet_comm_unpack {s r : Role} {l : Label} {cont : Chor} {net : NetConfig}
    (hne : s ≠ r) (hproj : projectNet (.comm s r l cont) = some net) :
    ∃ netC, projectNet cont = some netC ∧
      net s = .send r l (netC s) ∧
      net r = .recv s l (netC r) ∧
      (∀ u, u ≠ s → u ≠ r → net u = netC u) := by
  have hall := (projectNet_eq_some_iff _ _).mp hproj
  have heppCont : ∀ x, ∃ k, epp cont x = some k := by
    intro x
    have hx := hall x
    unfold epp at hx
    cases hk : epp cont x with
    | none => rw [hk] at hx; cases hx
    | some k => exact ⟨k, rfl⟩
  obtain ⟨kb, hkb⟩ := heppCont .browser
  obtain ⟨ks, hks⟩ := heppCont .server
  obtain ⟨kw, hkw⟩ := heppCont .worker
  obtain ⟨kst, hkst⟩ := heppCont .store
  let netC : NetConfig := fun x => match x with
    | .browser => kb | .server => ks | .worker => kw | .store => kst
  have hprojC : projectNet cont = some netC := by
    apply (projectNet_eq_some_iff cont netC).mpr
    intro x; cases x <;> assumption
  have hallC := (projectNet_eq_some_iff cont netC).mp hprojC
  refine ⟨netC, hprojC, ?_, ?_, ?_⟩
  · have hs := hall s
    unfold epp at hs
    rw [hallC s, roleEq_refl] at hs
    injection hs with heq; exact heq.symm
  · have hr := hall r
    unfold epp at hr
    have hrs : roleEq r s = false := (roleEq_eq_false_iff r s).mpr (fun h => hne h.symm)
    rw [hallC r, hrs, roleEq_refl] at hr
    injection hr with heq; exact heq.symm
  · intro u hus hur
    have hu := hall u
    unfold epp at hu
    rw [hallC u, (roleEq_eq_false_iff u s).mpr hus, (roleEq_eq_false_iff u r).mpr hur] at hu
    injection hu with heq; exact heq.symm

private theorem projectNet_local_unpack {r : Role} {op : OpId} {cont : Chor} {net : NetConfig}
    (hproj : projectNet (.localComp r op cont) = some net) :
    ∃ netC, projectNet cont = some netC ∧
      net r = .doLocal op (netC r) ∧
      (∀ u, u ≠ r → net u = netC u) := by
  have hall := (projectNet_eq_some_iff _ _).mp hproj
  have heppCont : ∀ x, ∃ k, epp cont x = some k := by
    intro x
    have hx := hall x
    unfold epp at hx
    cases hk : epp cont x with
    | none => rw [hk] at hx; cases hx
    | some k => exact ⟨k, rfl⟩
  obtain ⟨kb, hkb⟩ := heppCont .browser
  obtain ⟨ks, hks⟩ := heppCont .server
  obtain ⟨kw, hkw⟩ := heppCont .worker
  obtain ⟨kst, hkst⟩ := heppCont .store
  let netC : NetConfig := fun x => match x with
    | .browser => kb | .server => ks | .worker => kw | .store => kst
  have hprojC : projectNet cont = some netC := by
    apply (projectNet_eq_some_iff cont netC).mpr
    intro x; cases x <;> assumption
  have hallC := (projectNet_eq_some_iff cont netC).mp hprojC
  refine ⟨netC, hprojC, ?_, ?_⟩
  · have hr := hall r
    unfold epp at hr
    rw [hallC r, roleEq_refl] at hr
    injection hr with heq; exact heq.symm
  · intro u hur
    have hu := hall u
    unfold epp at hu
    rw [hallC u, (roleEq_eq_false_iff u r).mpr hur] at hu
    injection hu with heq; exact heq.symm

private theorem projectNet_choice_unpack {d r : Role} {l1 l2 : Label} {c1 c2 : Chor} {net : NetConfig}
    (hne : d ≠ r) (hproj : projectNet (.choice d r l1 c1 l2 c2) = some net) :
    ∃ net1 net2, projectNet c1 = some net1 ∧ projectNet c2 = some net2 ∧
      net d = .select r l1 (net1 d) l2 (net2 d) ∧
      net r = .branch d l1 (net1 r) l2 (net2 r) ∧
      (∀ u, u ≠ d → u ≠ r → net u = net1 u ∧ net u = net2 u) := by
  have hall := (projectNet_eq_some_iff _ _).mp hproj
  have heppBoth : ∀ x, ∃ p1 p2, epp c1 x = some p1 ∧ epp c2 x = some p2 := by
    intro x
    have hx := hall x
    unfold epp at hx
    cases h1 : epp c1 x with
    | none => rw [h1] at hx; cases hx
    | some p1 =>
      cases h2 : epp c2 x with
      | none => rw [h1, h2] at hx; cases hx
      | some p2 => exact ⟨p1, p2, rfl, rfl⟩
  obtain ⟨b1, b2, hb1, hb2⟩ := heppBoth .browser
  obtain ⟨s1, s2, hs1, hs2⟩ := heppBoth .server
  obtain ⟨w1, w2, hw1, hw2⟩ := heppBoth .worker
  obtain ⟨t1, t2, ht1, ht2⟩ := heppBoth .store
  let net1 : NetConfig := fun x => match x with
    | .browser => b1 | .server => s1 | .worker => w1 | .store => t1
  let net2 : NetConfig := fun x => match x with
    | .browser => b2 | .server => s2 | .worker => w2 | .store => t2
  have hproj1 : projectNet c1 = some net1 := by
    apply (projectNet_eq_some_iff c1 net1).mpr
    intro x; cases x <;> assumption
  have hproj2 : projectNet c2 = some net2 := by
    apply (projectNet_eq_some_iff c2 net2).mpr
    intro x; cases x <;> assumption
  have hall1 := (projectNet_eq_some_iff c1 net1).mp hproj1
  have hall2 := (projectNet_eq_some_iff c2 net2).mp hproj2
  refine ⟨net1, net2, hproj1, hproj2, ?_, ?_, ?_⟩
  · have hd := hall d
    unfold epp at hd
    rw [hall1 d, hall2 d, roleEq_refl] at hd
    injection hd with heq; exact heq.symm
  · have hr := hall r
    unfold epp at hr
    have hrd : roleEq r d = false := (roleEq_eq_false_iff r d).mpr (fun h => hne h.symm)
    rw [hall1 r, hall2 r, hrd, roleEq_refl] at hr
    injection hr with heq; exact heq.symm
  · intro u hud hur
    have hu := hall u
    unfold epp at hu
    rw [hall1 u, hall2 u, (roleEq_eq_false_iff u d).mpr hud, (roleEq_eq_false_iff u r).mpr hur] at hu
    obtain ⟨h1u, h2u⟩ := (mergeLocal_some_iff (net1 u) (net2 u) (net u)).mp hu
    exact ⟨h1u.symm, h2u.symm⟩

-- Soundness of Endpoint Projection: every global choreography step is matched
-- by an exact synchronous network step between projected networks.
theorem epp_sound_step {c c' : Chor} {ev : TraceEvent} {net : NetConfig}
    (hwf : wfChor c = true)
    (hproj : projectNet c = some net)
    (hstep : ChorStep c ev c') :
    ∃ net', projectNet c' = some net' ∧ NetStep net ev net' := by
  induction hstep generalizing net with
  | @comm s r l cont hne =>
    obtain ⟨netC, hprojC, hs, hr, hother⟩ := projectNet_comm_unpack hne hproj
    refine ⟨netC, hprojC, ?_⟩
    have heq : updateNet (updateNet net s (netC s)) r (netC r) = netC := by
      apply funext
      intro u
      cases hur : roleEq u r with
      | true =>
        have h := (roleEq_eq_true_iff u r).mp hur
        subst h; rw [updateNet_eq]
      | false =>
        have hneR := (roleEq_eq_false_iff u r).mp hur
        rw [updateNet_ne _ _ _ _ hneR]
        cases hus : roleEq u s with
        | true =>
          have h := (roleEq_eq_true_iff u s).mp hus
          subst h; rw [updateNet_eq]
        | false =>
          have hneS := (roleEq_eq_false_iff u s).mp hus
          rw [updateNet_ne _ _ _ _ hneS]
          exact hother u hneS hneR
    rw [← heq]
    exact NetStep.comm hne hs hr
  | @choose1 d r l1 l2 c1 c2 hne _ =>
    obtain ⟨net1, net2, hproj1, _, hd, hr, hother⟩ := projectNet_choice_unpack hne hproj
    refine ⟨net1, hproj1, ?_⟩
    have heq : updateNet (updateNet net d (net1 d)) r (net1 r) = net1 := by
      apply funext
      intro u
      cases hur : roleEq u r with
      | true =>
        have h := (roleEq_eq_true_iff u r).mp hur
        subst h; rw [updateNet_eq]
      | false =>
        have hneR := (roleEq_eq_false_iff u r).mp hur
        rw [updateNet_ne _ _ _ _ hneR]
        cases hud : roleEq u d with
        | true =>
          have h := (roleEq_eq_true_iff u d).mp hud
          subst h; rw [updateNet_eq]
        | false =>
          have hneD := (roleEq_eq_false_iff u d).mp hud
          rw [updateNet_ne _ _ _ _ hneD]
          exact (hother u hneD hneR).1
    rw [← heq]
    exact NetStep.choose1 hne hd hr
  | @choose2 d r l1 l2 c1 c2 hne _ =>
    obtain ⟨net1, net2, _, hproj2, hd, hr, hother⟩ := projectNet_choice_unpack hne hproj
    refine ⟨net2, hproj2, ?_⟩
    have heq : updateNet (updateNet net d (net2 d)) r (net2 r) = net2 := by
      apply funext
      intro u
      cases hur : roleEq u r with
      | true =>
        have h := (roleEq_eq_true_iff u r).mp hur
        subst h; rw [updateNet_eq]
      | false =>
        have hneR := (roleEq_eq_false_iff u r).mp hur
        rw [updateNet_ne _ _ _ _ hneR]
        cases hud : roleEq u d with
        | true =>
          have h := (roleEq_eq_true_iff u d).mp hud
          subst h; rw [updateNet_eq]
        | false =>
          have hneD := (roleEq_eq_false_iff u d).mp hud
          rw [updateNet_ne _ _ _ _ hneD]
          exact (hother u hneD hneR).2
    rw [← heq]
    exact NetStep.choose2 hne hd hr
  | @localOp r op cont =>
    obtain ⟨netC, hprojC, hr, hother⟩ := projectNet_local_unpack hproj
    refine ⟨netC, hprojC, ?_⟩
    have heq : updateNet net r (netC r) = netC := by
      apply funext
      intro u
      cases hur : roleEq u r with
      | true =>
        have h := (roleEq_eq_true_iff u r).mp hur
        subst h; rw [updateNet_eq]
      | false =>
        have hneR := (roleEq_eq_false_iff u r).mp hur
        rw [updateNet_ne _ _ _ _ hneR]
        exact hother u hneR
    rw [← heq]
    exact NetStep.localOp hr
  | @delayComm s r l cont cont' ev hsInv hrInv _ ih =>
    unfold wfChor at hwf
    have hne : s ≠ r := (roleEq_eq_false_iff s r).mp (bool_not_eq_true (bool_and_left hwf))
    have hwfC := bool_and_right hwf
    obtain ⟨netC, hprojC, hs, hr, hother⟩ := projectNet_comm_unpack hne hproj
    obtain ⟨netC', hprojC', hstepC⟩ := ih hwfC hprojC
    have hagree : ∀ u, involvesRole u ev = true → net u = netC u := by
      intro u hu
      have hus : u ≠ s := fun h => by subst h; rw [hsInv] at hu; cases hu
      have hur : u ≠ r := fun h => by subst h; rw [hrInv] at hu; cases hu
      exact hother u hus hur
    obtain ⟨net', hstepN, hinvEq, huninvEq⟩ := netStep_frame hstepC net hagree
    have hCs : netC' s = netC s := netStep_uninvolved_eq hstepC s hsInv
    have hCr : netC' r = netC r := netStep_uninvolved_eq hstepC r hrInv
    have hproj' : projectNet (.comm s r l cont') = some net' := by
      apply (projectNet_eq_some_iff _ _).mpr
      intro u
      unfold epp
      rw [(projectNet_eq_some_iff cont' netC').mp hprojC' u]
      dsimp only
      cases hus : roleEq u s with
      | true =>
        rw [if_pos rfl]
        have h := (roleEq_eq_true_iff u s).mp hus; subst h
        rw [hCs, huninvEq u hsInv, hs]
      | false =>
        rw [if_neg Bool.false_ne_true]
        cases hur : roleEq u r with
        | true =>
          rw [if_pos rfl]
          have h := (roleEq_eq_true_iff u r).mp hur; subst h
          rw [hCr, huninvEq u hrInv, hr]
        | false =>
          rw [if_neg Bool.false_ne_true]
          have hneS := (roleEq_eq_false_iff u s).mp hus
          have hneR := (roleEq_eq_false_iff u r).mp hur
          cases hiu : involvesRole u ev with
          | true => rw [hinvEq u hiu]
          | false =>
            rw [huninvEq u hiu, netStep_uninvolved_eq hstepC u hiu, hother u hneS hneR]
    exact ⟨net', hproj', hstepN⟩
  | @delayLocal r op cont cont' ev hrInv _ ih =>
    unfold wfChor at hwf
    obtain ⟨netC, hprojC, hr, hother⟩ := projectNet_local_unpack hproj
    obtain ⟨netC', hprojC', hstepC⟩ := ih hwf hprojC
    have hagree : ∀ u, involvesRole u ev = true → net u = netC u := by
      intro u hu
      have hur : u ≠ r := fun h => by subst h; rw [hrInv] at hu; cases hu
      exact hother u hur
    obtain ⟨net', hstepN, hinvEq, huninvEq⟩ := netStep_frame hstepC net hagree
    have hCr : netC' r = netC r := netStep_uninvolved_eq hstepC r hrInv
    have hproj' : projectNet (.localComp r op cont') = some net' := by
      apply (projectNet_eq_some_iff _ _).mpr
      intro u
      unfold epp
      rw [(projectNet_eq_some_iff cont' netC').mp hprojC' u]
      dsimp only
      cases hur : roleEq u r with
      | true =>
        rw [if_pos rfl]
        have h := (roleEq_eq_true_iff u r).mp hur; subst h
        rw [hCr, huninvEq u hrInv, hr]
      | false =>
        rw [if_neg Bool.false_ne_true]
        have hneR := (roleEq_eq_false_iff u r).mp hur
        cases hiu : involvesRole u ev with
        | true => rw [hinvEq u hiu]
        | false =>
          rw [huninvEq u hiu, netStep_uninvolved_eq hstepC u hiu, hother u hneR]
    exact ⟨net', hproj', hstepN⟩
  | @delayChoice d r l1 l2 c1 c1' c2 c2' ev hdInv hrInv _ _ ih1 ih2 =>
    unfold wfChor at hwf
    have hwf2 := bool_and_right hwf
    have hwf12 := bool_and_left hwf
    have hwf1 := bool_and_right hwf12
    have hne : d ≠ r := (roleEq_eq_false_iff d r).mp (bool_not_eq_true (bool_and_left (bool_and_left hwf12)))
    obtain ⟨net1, net2, hproj1, hproj2, hd, hr, hother⟩ := projectNet_choice_unpack hne hproj
    obtain ⟨net1', hproj1', hstep1⟩ := ih1 hwf1 hproj1
    obtain ⟨net2', hproj2', hstep2⟩ := ih2 hwf2 hproj2
    have hagree12 : ∀ u, involvesRole u ev = true → net2 u = net1 u := by
      intro u hu
      have hud : u ≠ d := fun h => by subst h; rw [hdInv] at hu; cases hu
      have hur : u ≠ r := fun h => by subst h; rw [hrInv] at hu; cases hu
      obtain ⟨h1u, h2u⟩ := hother u hud hur
      rw [← h2u, h1u]
    obtain ⟨net2Alt, hstep2Alt, hinv2Alt, huninv2Alt⟩ := netStep_frame hstep1 net2 hagree12
    have hnet2Eq : net2' = net2Alt :=
      netStep_det (projectNet_wfNet c2 net2 hwf2 hproj2) hstep2 hstep2Alt
    have hagreeN : ∀ u, involvesRole u ev = true → net u = net1 u := by
      intro u hu
      have hud : u ≠ d := fun h => by subst h; rw [hdInv] at hu; cases hu
      have hur : u ≠ r := fun h => by subst h; rw [hrInv] at hu; cases hu
      exact (hother u hud hur).1
    obtain ⟨net', hstepN, hinvEq, huninvEq⟩ := netStep_frame hstep1 net hagreeN
    have h1d : net1' d = net1 d := netStep_uninvolved_eq hstep1 d hdInv
    have h2d : net2' d = net2 d := netStep_uninvolved_eq hstep2 d hdInv
    have h1r : net1' r = net1 r := netStep_uninvolved_eq hstep1 r hrInv
    have h2r : net2' r = net2 r := netStep_uninvolved_eq hstep2 r hrInv
    have hproj' : projectNet (.choice d r l1 c1' l2 c2') = some net' := by
      apply (projectNet_eq_some_iff _ _).mpr
      intro u
      unfold epp
      rw [(projectNet_eq_some_iff c1' net1').mp hproj1' u,
          (projectNet_eq_some_iff c2' net2').mp hproj2' u]
      dsimp only
      cases hud : roleEq u d with
      | true =>
        rw [if_pos rfl]
        have h := (roleEq_eq_true_iff u d).mp hud; subst h
        rw [h1d, h2d, huninvEq u hdInv, hd]
      | false =>
        rw [if_neg Bool.false_ne_true]
        cases hur : roleEq u r with
        | true =>
          rw [if_pos rfl]
          have h := (roleEq_eq_true_iff u r).mp hur; subst h
          rw [h1r, h2r, huninvEq u hrInv, hr]
        | false =>
          rw [if_neg Bool.false_ne_true]
          have hneD := (roleEq_eq_false_iff u d).mp hud
          have hneR := (roleEq_eq_false_iff u r).mp hur
          cases hiu : involvesRole u ev with
          | true =>
            have h2u : net2' u = net1' u := by rw [hnet2Eq, hinv2Alt u hiu]
            rw [h2u, mergeLocal_idem, hinvEq u hiu]
          | false =>
            obtain ⟨h1u, h2u⟩ := hother u hneD hneR
            have h1' : net1' u = net u := by rw [netStep_uninvolved_eq hstep1 u hiu, ← h1u]
            have h2' : net2' u = net u := by rw [hnet2Eq, huninv2Alt u hiu, ← h2u]
            rw [h1', h2', mergeLocal_idem, huninvEq u hiu]
    exact ⟨net', hproj', hstepN⟩

-- Completeness of Endpoint Projection: every enabled network step of a projected
-- choreography corresponds to an exact valid global choreography step.
theorem epp_complete_step {c : Chor} {ev : TraceEvent} {net net' : NetConfig}
    (hwf : wfChor c = true)
    (hproj : projectNet c = some net)
    (hstep : NetStep net ev net') :
    ∃ c', ChorStep c ev c' ∧ wfChor c' = true ∧ projectNet c' = some net' := by
  induction c generalizing net net' with
  | done =>
    have hall := (projectNet_eq_some_iff .done net).mp hproj
    have hend : ∀ r, net r = .pend := by
      intro r; have hr := hall r; unfold epp at hr; injection hr with h; exact h.symm
    cases hstep with
    | comm _ hs _ => rw [hend] at hs; cases hs
    | choose1 _ hd _ => rw [hend] at hd; cases hd
    | choose2 _ hd _ => rw [hend] at hd; cases hd
    | localOp hr => rw [hend] at hr; cases hr
  | localComp r op cont ih =>
    unfold wfChor at hwf
    obtain ⟨netC, hprojC, hr, hother⟩ := projectNet_local_unpack hproj
    cases hinvR : involvesRole r ev with
    | false =>
      have hagree : ∀ u, involvesRole u ev = true → netC u = net u := by
        intro u hu
        have hur : u ≠ r := fun h => by subst h; rw [hinvR] at hu; cases hu
        exact (hother u hur).symm
      obtain ⟨netC', hstepC, hinvEq, huninvEq⟩ := netStep_frame hstep netC hagree
      obtain ⟨cont', hcs, hwf', hprojC'⟩ := ih hwf hprojC hstepC
      refine ⟨.localComp r op cont', ChorStep.delayLocal hinvR hcs, hwf', ?_⟩
      apply (projectNet_eq_some_iff _ _).mpr
      intro u
      unfold epp
      rw [(projectNet_eq_some_iff cont' netC').mp hprojC' u]
      dsimp only
      cases hur : roleEq u r with
      | true =>
        rw [if_pos rfl]
        have h := (roleEq_eq_true_iff u r).mp hur; subst h
        rw [huninvEq u hinvR, netStep_uninvolved_eq hstep u hinvR, hr]
      | false =>
        rw [if_neg Bool.false_ne_true]
        have hneR := (roleEq_eq_false_iff u r).mp hur
        cases hiu : involvesRole u ev with
        | true => rw [hinvEq u hiu]
        | false =>
          rw [huninvEq u hiu, netStep_uninvolved_eq hstep u hiu, hother u hneR]
    | true =>
      cases hstep with
      | @comm s' r' _ _ _ _ hs' hr' =>
        unfold involvesRole at hinvR
        cases bool_or_eq_true_elim hinvR with
        | inl h =>
          have heq := (roleEq_eq_true_iff r s').mp h; subst heq
          rw [hr] at hs'; cases hs'
        | inr h =>
          have heq := (roleEq_eq_true_iff r r').mp h; subst heq
          rw [hr] at hr'; cases hr'
      | @choose1 d' r' _ _ _ _ _ _ _ hd' hr' =>
        unfold involvesRole at hinvR
        cases bool_or_eq_true_elim hinvR with
        | inl h =>
          have heq := (roleEq_eq_true_iff r d').mp h; subst heq
          rw [hr] at hd'; cases hd'
        | inr h =>
          have heq := (roleEq_eq_true_iff r r').mp h; subst heq
          rw [hr] at hr'; cases hr'
      | @choose2 d' r' _ _ _ _ _ _ _ hd' hr' =>
        unfold involvesRole at hinvR
        cases bool_or_eq_true_elim hinvR with
        | inl h =>
          have heq := (roleEq_eq_true_iff r d').mp h; subst heq
          rw [hr] at hd'; cases hd'
        | inr h =>
          have heq := (roleEq_eq_true_iff r r').mp h; subst heq
          rw [hr] at hr'; cases hr'
      | @localOp r' op' pr' hr' =>
        unfold involvesRole at hinvR
        have heq := (roleEq_eq_true_iff r r').mp hinvR; subst heq
        rw [hr] at hr'; injection hr' with hop hpr; subst hop; subst hpr
        have hnetEq : updateNet net r (netC r) = netC := by
          apply funext; intro u
          cases hur : roleEq u r with
          | true =>
            have h := (roleEq_eq_true_iff u r).mp hur; subst h; rw [updateNet_eq]
          | false =>
            have hneR := (roleEq_eq_false_iff u r).mp hur
            rw [updateNet_ne _ _ _ _ hneR, hother u hneR]
        rw [hnetEq]
        exact ⟨cont, ChorStep.localOp, hwf, hprojC⟩
  | comm s r l cont ih =>
    unfold wfChor at hwf
    have hne : s ≠ r := (roleEq_eq_false_iff s r).mp (bool_not_eq_true (bool_and_left hwf))
    have hwfC := bool_and_right hwf
    obtain ⟨netC, hprojC, hs, hr, hother⟩ := projectNet_comm_unpack hne hproj
    cases hinvS : involvesRole s ev with
    | false =>
      cases hinvR : involvesRole r ev with
      | false =>
        have hagree : ∀ u, involvesRole u ev = true → netC u = net u := by
          intro u hu
          have hus : u ≠ s := fun h => by subst h; rw [hinvS] at hu; cases hu
          have hur : u ≠ r := fun h => by subst h; rw [hinvR] at hu; cases hu
          exact (hother u hus hur).symm
        obtain ⟨netC', hstepC, hinvEq, huninvEq⟩ := netStep_frame hstep netC hagree
        obtain ⟨cont', hcs, hwf', hprojC'⟩ := ih hwfC hprojC hstepC
        have hwfNew : wfChor (.comm s r l cont') = true := by
          unfold wfChor; rw [bool_and_left hwf, hwf']; rfl
        refine ⟨.comm s r l cont', ChorStep.delayComm hinvS hinvR hcs, hwfNew, ?_⟩
        apply (projectNet_eq_some_iff _ _).mpr
        intro u
        unfold epp
        rw [(projectNet_eq_some_iff cont' netC').mp hprojC' u]
        dsimp only
        cases hus : roleEq u s with
        | true =>
          rw [if_pos rfl]
          have h := (roleEq_eq_true_iff u s).mp hus; subst h
          rw [huninvEq u hinvS, netStep_uninvolved_eq hstep u hinvS, hs]
        | false =>
          rw [if_neg Bool.false_ne_true]
          cases hur : roleEq u r with
          | true =>
            rw [if_pos rfl]
            have h := (roleEq_eq_true_iff u r).mp hur; subst h
            rw [huninvEq u hinvR, netStep_uninvolved_eq hstep u hinvR, hr]
          | false =>
            rw [if_neg Bool.false_ne_true]
            have hneS := (roleEq_eq_false_iff u s).mp hus
            have hneR := (roleEq_eq_false_iff u r).mp hur
            cases hiu : involvesRole u ev with
            | true => rw [hinvEq u hiu]
            | false =>
              rw [huninvEq u hiu, netStep_uninvolved_eq hstep u hiu, hother u hneS hneR]
      | true =>
        exfalso
        cases hstep with
        | @comm s' r' l' ps' pr' _ hs' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h =>
            have heq := (roleEq_eq_true_iff r s').mp h; subst heq
            rw [hr] at hs'; cases hs'
          | inr h =>
            have heq := (roleEq_eq_true_iff r r').mp h; subst heq
            rw [hr] at hr'; injection hr' with hsEq _ _
            subst hsEq
            dsimp only [involvesRole] at hinvS
            rw [roleEq_refl] at hinvS; cases hinvS
        | @choose1 d' r' _ _ _ _ _ _ _ hd' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h => have heq := (roleEq_eq_true_iff r d').mp h; subst heq; rw [hr] at hd'; cases hd'
          | inr h => have heq := (roleEq_eq_true_iff r r').mp h; subst heq; rw [hr] at hr'; cases hr'
        | @choose2 d' r' _ _ _ _ _ _ _ hd' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h => have heq := (roleEq_eq_true_iff r d').mp h; subst heq; rw [hr] at hd'; cases hd'
          | inr h => have heq := (roleEq_eq_true_iff r r').mp h; subst heq; rw [hr] at hr'; cases hr'
        | @localOp r' _ _ hr' =>
          unfold involvesRole at hinvR
          have heq := (roleEq_eq_true_iff r r').mp hinvR; subst heq
          rw [hr] at hr'; cases hr'
    | true =>
      cases hstep with
      | @comm s' r' l' ps' pr' _ hs' hr' =>
        unfold involvesRole at hinvS
        cases bool_or_eq_true_elim hinvS with
        | inl h =>
          have heq := (roleEq_eq_true_iff s s').mp h; subst heq
          rw [hs] at hs'; injection hs' with hrEq hlEq hpsEq
          subst hrEq; subst hlEq; subst hpsEq
          rw [hr] at hr'; injection hr' with _ _ hprEq
          subst hprEq
          have hnetEq : updateNet (updateNet net s (netC s)) r (netC r) = netC := by
            apply funext; intro u
            cases hur : roleEq u r with
            | true => have h := (roleEq_eq_true_iff u r).mp hur; subst h; rw [updateNet_eq]
            | false =>
              have hneR := (roleEq_eq_false_iff u r).mp hur
              rw [updateNet_ne _ _ _ _ hneR]
              cases hus : roleEq u s with
              | true => have h := (roleEq_eq_true_iff u s).mp hus; subst h; rw [updateNet_eq]
              | false =>
                have hneS := (roleEq_eq_false_iff u s).mp hus
                rw [updateNet_ne _ _ _ _ hneS, hother u hneS hneR]
          rw [hnetEq]
          exact ⟨cont, ChorStep.comm hne, hwfC, hprojC⟩
        | inr h =>
          have heq := (roleEq_eq_true_iff s r').mp h; subst heq
          rw [hs] at hr'; cases hr'
      | @choose1 d' r' _ _ _ _ _ _ _ hd' hr' =>
        unfold involvesRole at hinvS
        cases bool_or_eq_true_elim hinvS with
        | inl h => have heq := (roleEq_eq_true_iff s d').mp h; subst heq; rw [hs] at hd'; cases hd'
        | inr h => have heq := (roleEq_eq_true_iff s r').mp h; subst heq; rw [hs] at hr'; cases hr'
      | @choose2 d' r' _ _ _ _ _ _ _ hd' hr' =>
        unfold involvesRole at hinvS
        cases bool_or_eq_true_elim hinvS with
        | inl h => have heq := (roleEq_eq_true_iff s d').mp h; subst heq; rw [hs] at hd'; cases hd'
        | inr h => have heq := (roleEq_eq_true_iff s r').mp h; subst heq; rw [hs] at hr'; cases hr'
      | @localOp r' _ _ hr' =>
        unfold involvesRole at hinvS
        have heq := (roleEq_eq_true_iff s r').mp hinvS; subst heq
        rw [hs] at hr'; cases hr'
  | choice d r l1 c1 l2 c2 ih1 ih2 =>
    unfold wfChor at hwf
    have hwf2 := bool_and_right hwf
    have hwf12 := bool_and_left hwf
    have hwf1 := bool_and_right hwf12
    have hhdr := bool_and_left hwf12
    have hne : d ≠ r := (roleEq_eq_false_iff d r).mp (bool_not_eq_true (bool_and_left hhdr))
    have hnl : l1 ≠ l2 := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_right hhdr))
    obtain ⟨net1, net2, hproj1, hproj2, hd, hr, hother⟩ := projectNet_choice_unpack hne hproj
    cases hinvD : involvesRole d ev with
    | false =>
      cases hinvR : involvesRole r ev with
      | false =>
        have hagree1 : ∀ u, involvesRole u ev = true → net1 u = net u := by
          intro u hu
          have hud : u ≠ d := fun h => by subst h; rw [hinvD] at hu; cases hu
          have hur : u ≠ r := fun h => by subst h; rw [hinvR] at hu; cases hu
          exact (hother u hud hur).1.symm
        have hagree2 : ∀ u, involvesRole u ev = true → net2 u = net u := by
          intro u hu
          have hud : u ≠ d := fun h => by subst h; rw [hinvD] at hu; cases hu
          have hur : u ≠ r := fun h => by subst h; rw [hinvR] at hu; cases hu
          exact (hother u hud hur).2.symm
        obtain ⟨net1', hstep1, hinvEq1, huninvEq1⟩ := netStep_frame hstep net1 hagree1
        obtain ⟨net2', hstep2, hinvEq2, huninvEq2⟩ := netStep_frame hstep net2 hagree2
        obtain ⟨c1', hcs1, hwf1', hproj1'⟩ := ih1 hwf1 hproj1 hstep1
        obtain ⟨c2', hcs2, hwf2', hproj2'⟩ := ih2 hwf2 hproj2 hstep2
        have hwfNew : wfChor (.choice d r l1 c1' l2 c2') = true := by
          unfold wfChor; rw [hhdr, hwf1', hwf2']; rfl
        refine ⟨.choice d r l1 c1' l2 c2', ChorStep.delayChoice hinvD hinvR hcs1 hcs2, hwfNew, ?_⟩
        apply (projectNet_eq_some_iff _ _).mpr
        intro u
        unfold epp
        rw [(projectNet_eq_some_iff c1' net1').mp hproj1' u,
            (projectNet_eq_some_iff c2' net2').mp hproj2' u]
        dsimp only
        cases hud : roleEq u d with
        | true =>
          rw [if_pos rfl]
          have h := (roleEq_eq_true_iff u d).mp hud; subst h
          rw [huninvEq1 u hinvD, huninvEq2 u hinvD, netStep_uninvolved_eq hstep u hinvD, hd]
        | false =>
          rw [if_neg Bool.false_ne_true]
          cases hur : roleEq u r with
          | true =>
            rw [if_pos rfl]
            have h := (roleEq_eq_true_iff u r).mp hur; subst h
            rw [huninvEq1 u hinvR, huninvEq2 u hinvR, netStep_uninvolved_eq hstep u hinvR, hr]
          | false =>
            rw [if_neg Bool.false_ne_true]
            have hneD := (roleEq_eq_false_iff u d).mp hud
            have hneR := (roleEq_eq_false_iff u r).mp hur
            cases hiu : involvesRole u ev with
            | true =>
              rw [hinvEq1 u hiu, hinvEq2 u hiu, mergeLocal_idem]
            | false =>
              obtain ⟨h1u, h2u⟩ := hother u hneD hneR
              rw [huninvEq1 u hiu, huninvEq2 u hiu, ← h1u, ← h2u,
                  mergeLocal_idem, netStep_uninvolved_eq hstep u hiu]
      | true =>
        exfalso
        cases hstep with
        | @comm s' r' _ _ _ _ hs' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h => have heq := (roleEq_eq_true_iff r s').mp h; subst heq; rw [hr] at hs'; cases hs'
          | inr h => have heq := (roleEq_eq_true_iff r r').mp h; subst heq; rw [hr] at hr'; cases hr'
        | @choose1 d' r' _ _ _ _ _ _ _ hd' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h => have heq := (roleEq_eq_true_iff r d').mp h; subst heq; rw [hr] at hd'; cases hd'
          | inr h =>
            have heq := (roleEq_eq_true_iff r r').mp h; subst heq
            rw [hr] at hr'; injection hr' with hdEq _ _ _ _
            subst hdEq
            dsimp only [involvesRole] at hinvD
            rw [roleEq_refl] at hinvD; cases hinvD
        | @choose2 d' r' _ _ _ _ _ _ _ hd' hr' =>
          unfold involvesRole at hinvR
          cases bool_or_eq_true_elim hinvR with
          | inl h => have heq := (roleEq_eq_true_iff r d').mp h; subst heq; rw [hr] at hd'; cases hd'
          | inr h =>
            have heq := (roleEq_eq_true_iff r r').mp h; subst heq
            rw [hr] at hr'; injection hr' with hdEq _ _ _ _
            subst hdEq
            dsimp only [involvesRole] at hinvD
            rw [roleEq_refl] at hinvD; cases hinvD
        | @localOp r' _ _ hr' =>
          unfold involvesRole at hinvR
          have heq := (roleEq_eq_true_iff r r').mp hinvR; subst heq
          rw [hr] at hr'; cases hr'
    | true =>
      cases hstep with
      | @comm s' r' _ _ _ _ hs' hr' =>
        unfold involvesRole at hinvD
        cases bool_or_eq_true_elim hinvD with
        | inl h => have heq := (roleEq_eq_true_iff d s').mp h; subst heq; rw [hd] at hs'; cases hs'
        | inr h => have heq := (roleEq_eq_true_iff d r').mp h; subst heq; rw [hd] at hr'; cases hr'
      | @localOp r' _ _ hr' =>
        unfold involvesRole at hinvD
        have heq := (roleEq_eq_true_iff d r').mp hinvD; subst heq
        rw [hd] at hr'; cases hr'
      | @choose1 d' r' l1' l2' pd1' pd2' pr1' pr2' _ hd' hr' =>
        unfold involvesRole at hinvD
        cases bool_or_eq_true_elim hinvD with
        | inl h =>
          have heq := (roleEq_eq_true_iff d d').mp h; subst heq
          rw [hd] at hd'; injection hd' with hrEq hl1Eq hpd1Eq hl2Eq hpd2Eq
          subst hrEq; subst hl1Eq; subst hpd1Eq; subst hl2Eq; subst hpd2Eq
          rw [hr] at hr'; injection hr' with _ _ hpr1Eq _ hpr2Eq
          subst hpr1Eq; subst hpr2Eq
          have hnetEq : updateNet (updateNet net d (net1 d)) r (net1 r) = net1 := by
            apply funext; intro u
            cases hur : roleEq u r with
            | true => have h := (roleEq_eq_true_iff u r).mp hur; subst h; rw [updateNet_eq]
            | false =>
              have hneR := (roleEq_eq_false_iff u r).mp hur
              rw [updateNet_ne _ _ _ _ hneR]
              cases hud : roleEq u d with
              | true => have h := (roleEq_eq_true_iff u d).mp hud; subst h; rw [updateNet_eq]
              | false =>
                have hneD := (roleEq_eq_false_iff u d).mp hud
                rw [updateNet_ne _ _ _ _ hneD, (hother u hneD hneR).1]
          rw [hnetEq]
          exact ⟨c1, ChorStep.choose1 hne hnl, hwf1, hproj1⟩
        | inr h =>
          have heq := (roleEq_eq_true_iff d r').mp h; subst heq
          rw [hd] at hr'; cases hr'
      | @choose2 d' r' l1' l2' pd1' pd2' pr1' pr2' _ hd' hr' =>
        unfold involvesRole at hinvD
        cases bool_or_eq_true_elim hinvD with
        | inl h =>
          have heq := (roleEq_eq_true_iff d d').mp h; subst heq
          rw [hd] at hd'; injection hd' with hrEq hl1Eq hpd1Eq hl2Eq hpd2Eq
          subst hrEq; subst hl1Eq; subst hpd1Eq; subst hl2Eq; subst hpd2Eq
          rw [hr] at hr'; injection hr' with _ _ hpr1Eq _ hpr2Eq
          subst hpr1Eq; subst hpr2Eq
          have hnetEq : updateNet (updateNet net d (net2 d)) r (net2 r) = net2 := by
            apply funext; intro u
            cases hur : roleEq u r with
            | true => have h := (roleEq_eq_true_iff u r).mp hur; subst h; rw [updateNet_eq]
            | false =>
              have hneR := (roleEq_eq_false_iff u r).mp hur
              rw [updateNet_ne _ _ _ _ hneR]
              cases hud : roleEq u d with
              | true => have h := (roleEq_eq_true_iff u d).mp hud; subst h; rw [updateNet_eq]
              | false =>
                have hneD := (roleEq_eq_false_iff u d).mp hud
                rw [updateNet_ne _ _ _ _ hneD, (hother u hneD hneR).2]
          rw [hnetEq]
          exact ⟨c2, ChorStep.choose2 hne hnl, hwf2, hproj2⟩
        | inr h =>
          have heq := (roleEq_eq_true_iff d r').mp h; subst heq
          rw [hd] at hr'; cases hr'

-- Deadlock-freedom and multi-step execution traces.
def allEnded (net : NetConfig) : Prop :=
  ∀ r, net r = .pend

def netEnabled (net : NetConfig) : Prop :=
  ∃ ev net', NetStep net ev net'

def Deadlocked (net : NetConfig) : Prop :=
  ¬allEnded net ∧ ¬netEnabled net

theorem epp_deadlock_free (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) :
    allEnded net ∨ netEnabled net := by
  cases c with
  | done =>
    left
    intro r
    have hr := (projectNet_eq_some_iff .done net).mp hproj r
    unfold epp at hr
    injection hr with h
    exact h.symm
  | comm s r l cont =>
    right
    have hwfUnf : (!(roleEq s r) && wfChor cont) = true := hwf
    have hne : s ≠ r := (roleEq_eq_false_iff s r).mp (bool_not_eq_true (bool_and_left hwfUnf))
    obtain ⟨net', _, hstep⟩ := epp_sound_step hwf hproj (ChorStep.comm hne)
    exact ⟨.evComm s r l, net', hstep⟩
  | choice d r l1 c1 l2 c2 =>
    right
    have hwfUnf : (!(roleEq d r) && !(natEq l1 l2) && wfChor c1 && wfChor c2) = true := hwf
    have hhdr := bool_and_left (bool_and_left hwfUnf)
    have hne : d ≠ r := (roleEq_eq_false_iff d r).mp (bool_not_eq_true (bool_and_left hhdr))
    have hnl : l1 ≠ l2 := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_right hhdr))
    obtain ⟨net', _, hstep⟩ := epp_sound_step hwf hproj (ChorStep.choose1 hne hnl)
    exact ⟨.evChoose d r l1, net', hstep⟩
  | localComp r op cont =>
    right
    obtain ⟨net', _, hstep⟩ := epp_sound_step hwf hproj ChorStep.localOp
    exact ⟨.evLocal r op, net', hstep⟩

theorem epp_never_deadlocks (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) :
    ¬Deadlocked net := by
  rintro ⟨hnotEnd, hnotEn⟩
  cases epp_deadlock_free c net hwf hproj with
  | inl hend => exact hnotEnd hend
  | inr hen => exact hnotEn hen

inductive ChorSteps : Chor → List TraceEvent → Chor → Prop where
  | refl (c : Chor) : ChorSteps c [] c
  | step {c1 c2 c3 : Chor} {ev : TraceEvent} {tr : List TraceEvent} :
      ChorStep c1 ev c2 → ChorSteps c2 tr c3 → ChorSteps c1 (ev :: tr) c3

inductive NetSteps : NetConfig → List TraceEvent → NetConfig → Prop where
  | refl (net : NetConfig) : NetSteps net [] net
  | step {n1 n2 n3 : NetConfig} {ev : TraceEvent} {tr : List TraceEvent} :
      NetStep n1 ev n2 → NetSteps n2 tr n3 → NetSteps n1 (ev :: tr) n3

theorem ChorSteps.snoc {c1 c2 c3 : Chor} {tr : List TraceEvent} {ev : TraceEvent}
    (hs : ChorSteps c1 tr c2) (h1 : ChorStep c2 ev c3) :
    ChorSteps c1 (tr ++ [ev]) c3 := by
  induction hs with
  | refl _ => exact ChorSteps.step h1 (ChorSteps.refl _)
  | step hhead _ ih => exact ChorSteps.step hhead (ih h1)

theorem NetSteps.snoc {n1 n2 n3 : NetConfig} {tr : List TraceEvent} {ev : TraceEvent}
    (hs : NetSteps n1 tr n2) (h1 : NetStep n2 ev n3) :
    NetSteps n1 (tr ++ [ev]) n3 := by
  induction hs with
  | refl _ => exact NetSteps.step h1 (NetSteps.refl _)
  | step hhead _ ih => exact NetSteps.step hhead (ih h1)

theorem epp_trace_sound {c c' : Chor} {tr : List TraceEvent} {net : NetConfig}
    (hwf : wfChor c = true) (hproj : projectNet c = some net)
    (hsteps : ChorSteps c tr c') :
    ∃ net', projectNet c' = some net' ∧ NetSteps net tr net' := by
  induction hsteps generalizing net with
  | refl _ => exact ⟨net, hproj, NetSteps.refl net⟩
  | step h1 _ ih =>
    obtain ⟨netMid, hprojMid, hn1⟩ := epp_sound_step hwf hproj h1
    have hwfMid := chorStep_preserves_wf h1 hwf
    obtain ⟨net', hproj', hrest⟩ := ih hwfMid hprojMid
    exact ⟨net', hproj', NetSteps.step hn1 hrest⟩

theorem epp_trace_complete {c : Chor} {tr : List TraceEvent} {net net' : NetConfig}
    (hwf : wfChor c = true) (hproj : projectNet c = some net)
    (hsteps : NetSteps net tr net') :
    ∃ c', wfChor c' = true ∧ projectNet c' = some net' ∧ ChorSteps c tr c' := by
  induction hsteps generalizing c with
  | refl _ => exact ⟨c, hwf, hproj, ChorSteps.refl c⟩
  | step hn1 _ ih =>
    obtain ⟨cMid, hc1, hwfMid, hprojMid⟩ := epp_complete_step hwf hproj hn1
    obtain ⟨c', hwf', hproj', hrest⟩ := ih hwfMid hprojMid
    exact ⟨c', hwf', hproj', ChorSteps.step hc1 hrest⟩

def chorTrace (c : Chor) (tr : List TraceEvent) : Prop :=
  ∃ c', ChorSteps c tr c'

def netTrace (net : NetConfig) (tr : List TraceEvent) : Prop :=
  ∃ net', NetSteps net tr net'

theorem epp_trace_equiv (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) :
    ∀ tr, netTrace net tr ↔ chorTrace c tr := by
  intro tr
  constructor
  · rintro ⟨net', hns⟩
    obtain ⟨c', _, _, hcs⟩ := epp_trace_complete hwf hproj hns
    exact ⟨c', hcs⟩
  · rintro ⟨c', hcs⟩
    obtain ⟨net', _, hns⟩ := epp_trace_sound hwf hproj hcs
    exact ⟨net', hns⟩

theorem epp_trace_eq (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) :
    netTrace net = chorTrace c :=
  funext (fun tr => propext (epp_trace_equiv c net hwf hproj tr))

theorem epp_reachable_deadlock_free (c0 : Chor) (net0 net : NetConfig) (tr : List TraceEvent)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0)
    (hreach : NetSteps net0 tr net) :
    ¬Deadlocked net := by
  obtain ⟨c, hwfC, hprojC, _⟩ := epp_trace_complete hwf hproj hreach
  exact epp_never_deadlocks c net hwfC hprojC

-- Every well-formed projectable choreography reaches a fully ended network state.
theorem epp_progress_to_end (c : Chor) (net : NetConfig)
    (hwf : wfChor c = true) (hproj : projectNet c = some net) :
    ∃ tr net', NetSteps net tr net' ∧ allEnded net' := by
  induction c generalizing net with
  | done =>
    refine ⟨[], net, NetSteps.refl net, ?_⟩
    intro r
    have hr := (projectNet_eq_some_iff .done net).mp hproj r
    unfold epp at hr; injection hr with h; exact h.symm
  | comm s r l cont ih =>
    have hwfUnf : (!(roleEq s r) && wfChor cont) = true := hwf
    have hne : s ≠ r := (roleEq_eq_false_iff s r).mp (bool_not_eq_true (bool_and_left hwfUnf))
    have hwfC := bool_and_right hwfUnf
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj (ChorStep.comm hne)
    obtain ⟨tr, net', hrest, hend⟩ := ih net1 hwfC hproj1
    exact ⟨.evComm s r l :: tr, net', NetSteps.step hstep1 hrest, hend⟩
  | choice d r l1 c1 l2 c2 ih1 _ =>
    have hwfUnf : (!(roleEq d r) && !(natEq l1 l2) && wfChor c1 && wfChor c2) = true := hwf
    have hwf12 := bool_and_left hwfUnf
    have hwf1 := bool_and_right hwf12
    have hhdr := bool_and_left hwf12
    have hne : d ≠ r := (roleEq_eq_false_iff d r).mp (bool_not_eq_true (bool_and_left hhdr))
    have hnl : l1 ≠ l2 := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_right hhdr))
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj (ChorStep.choose1 hne hnl)
    obtain ⟨tr, net', hrest, hend⟩ := ih1 net1 hwf1 hproj1
    exact ⟨.evChoose d r l1 :: tr, net', NetSteps.step hstep1 hrest, hend⟩
  | localComp r op cont ih =>
    have hwfC : wfChor cont = true := hwf
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj ChorStep.localOp
    obtain ⟨tr, net', hrest, hend⟩ := ih net1 hwfC hproj1
    exact ⟨.evLocal r op :: tr, net', NetSteps.step hstep1 hrest, hend⟩

/-! ## Section 4: Direct Bridge to `Temporal.lean` & `Refinement.lean` -/

-- Concrete projected network transition system (purely over `NetConfig` and `NetSteps`).
abbrev ReachNetState (net0 : NetConfig) :=
  { s : NetConfig × List TraceEvent // NetSteps net0 s.2 s.1 }

def netSystem (net0 : NetConfig) : System (ReachNetState net0) where
  init := fun s => s.1 = (net0, [])
  step := fun s s' =>
    (∃ ev, NetStep s.1.1 ev s'.1.1 ∧ s'.1.2 = s.1.2 ++ [ev]) ∨
    (allEnded s.1.1 ∧ s'.1 = s.1)

-- Abstract global choreography trace system (purely over `Chor` and `ChorSteps`).
def chorTraceSystem (c0 : Chor) : System (List TraceEvent) where
  init := fun tr => tr = []
  step := fun tr tr' =>
    (∃ ev c c', ChorSteps c0 tr c ∧ ChorStep c ev c' ∧ tr' = tr ++ [ev]) ∨
    (∃ c, ChorSteps c0 tr c ∧ tr' = tr)

-- TLA+ Stuttering Refinement from projected multiparty network to global choreography!
def eppRefinement (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0) :
    StutterRefinement (netSystem net0) (chorTraceSystem c0) where
  map := fun s => s.1.2
  init_map := fun s hinit => congrArg Prod.snd hinit
  step_map := fun s s' hstep => by
    cases hstep with
    | inl hmove =>
      obtain ⟨ev, hnstep, htr⟩ := hmove
      obtain ⟨c, hwfC, hprojC, hcs⟩ := epp_trace_complete hwf hproj s.2
      obtain ⟨c', hcstep, _, _⟩ := epp_complete_step hwfC hprojC hnstep
      exact Or.inl (Or.inl ⟨ev, c, c', hcs, hcstep, htr⟩)
    | inr hstut =>
      exact Or.inr (congrArg Prod.snd hstut.2).symm

-- Direct safety preservation through `Refinement.StutterRefinement.preserves_safety`!
theorem epp_refinement_sound (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0)
    (P : List TraceEvent → Prop)
    (hAbs : ∀ atr, Run (stutterClose (chorTraceSystem c0)) atr → Always P atr) :
    ∀ ctr, Run (netSystem net0) ctr → Always (fun s => P s.1.2) ctr :=
  (eppRefinement c0 net0 hwf hproj).preserves_safety P hAbs

-- Non-vacuity and seriality of `netSystem net0`: every well-formed projectable
-- choreography admits initial states, total transitions, and constructive infinite runs!
theorem netSystem_nonVacuous (net0 : NetConfig) : NonVacuous (netSystem net0) :=
  ⟨⟨(net0, []), NetSteps.refl net0⟩, rfl⟩

theorem netSystem_serial (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0) :
    ∀ s : ReachNetState net0, ∃ s', (netSystem net0).step s s' := by
  intro s
  obtain ⟨c, hwfC, hprojC, _⟩ := epp_trace_complete hwf hproj s.2
  cases epp_deadlock_free c s.1.1 hwfC hprojC with
  | inl hend =>
    exact ⟨s, Or.inr ⟨hend, rfl⟩⟩
  | inr hen =>
    obtain ⟨ev, net', hstep⟩ := hen
    exact ⟨⟨(net', s.1.2 ++ [ev]), s.2.snoc hstep⟩, Or.inl ⟨ev, hstep, rfl⟩⟩

private theorem netSystem_exists_run_aux (net0 : NetConfig) (c : Chor)
    (net : NetConfig) (pre : List TraceEvent)
    (hwf : wfChor c = true) (hproj : projectNet c = some net)
    (hpre : NetSteps net0 pre net) :
    ∃ tr : Trace (ReachNetState net0),
      tr 0 = ⟨(net, pre), hpre⟩ ∧
      ∀ n, (netSystem net0).step (tr n) (tr (n + 1)) := by
  induction c generalizing net pre with
  | done =>
    have hend : allEnded net := by
      intro r
      have hr := (projectNet_eq_some_iff .done net).mp hproj r
      unfold epp at hr; injection hr with h; exact h.symm
    exact ⟨fun _ => ⟨(net, pre), hpre⟩, rfl, fun _ => Or.inr ⟨hend, rfl⟩⟩
  | comm s r l cont ih =>
    have hwfUnf : (!(roleEq s r) && wfChor cont) = true := hwf
    have hne : s ≠ r := (roleEq_eq_false_iff s r).mp (bool_not_eq_true (bool_and_left hwfUnf))
    have hwfC := bool_and_right hwfUnf
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj (ChorStep.comm hne)
    obtain ⟨tr1, htr0, htrSteps⟩ :=
      ih net1 (pre ++ [.evComm s r l]) hwfC hproj1 (hpre.snoc hstep1)
    refine ⟨fun n => match n with | 0 => ⟨(net, pre), hpre⟩ | k + 1 => tr1 k, rfl, ?_⟩
    intro n
    cases n with
    | zero =>
      dsimp only
      rw [htr0]
      exact Or.inl ⟨.evComm s r l, hstep1, rfl⟩
    | succ k => exact htrSteps k
  | choice d r l1 c1 l2 c2 ih1 _ =>
    have hwfUnf : (!(roleEq d r) && !(natEq l1 l2) && wfChor c1 && wfChor c2) = true := hwf
    have hwf12 := bool_and_left hwfUnf
    have hwf1 := bool_and_right hwf12
    have hhdr := bool_and_left hwf12
    have hne : d ≠ r := (roleEq_eq_false_iff d r).mp (bool_not_eq_true (bool_and_left hhdr))
    have hnl : l1 ≠ l2 := (natEq_eq_false_iff l1 l2).mp (bool_not_eq_true (bool_and_right hhdr))
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj (ChorStep.choose1 hne hnl)
    obtain ⟨tr1, htr0, htrSteps⟩ :=
      ih1 net1 (pre ++ [.evChoose d r l1]) hwf1 hproj1 (hpre.snoc hstep1)
    refine ⟨fun n => match n with | 0 => ⟨(net, pre), hpre⟩ | k + 1 => tr1 k, rfl, ?_⟩
    intro n
    cases n with
    | zero =>
      dsimp only
      rw [htr0]
      exact Or.inl ⟨.evChoose d r l1, hstep1, rfl⟩
    | succ k => exact htrSteps k
  | localComp r op cont ih =>
    have hwfC : wfChor cont = true := hwf
    obtain ⟨net1, hproj1, hstep1⟩ := epp_sound_step hwf hproj ChorStep.localOp
    obtain ⟨tr1, htr0, htrSteps⟩ :=
      ih net1 (pre ++ [.evLocal r op]) hwfC hproj1 (hpre.snoc hstep1)
    refine ⟨fun n => match n with | 0 => ⟨(net, pre), hpre⟩ | k + 1 => tr1 k, rfl, ?_⟩
    intro n
    cases n with
    | zero =>
      dsimp only
      rw [htr0]
      exact Or.inl ⟨.evLocal r op, hstep1, rfl⟩
    | succ k => exact htrSteps k

theorem netSystem_exists_run (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0) :
    ∃ tr, Run (netSystem net0) tr := by
  obtain ⟨tr, h0, hsteps⟩ := netSystem_exists_run_aux net0 c0 net0 [] hwf hproj (NetSteps.refl net0)
  exact ⟨tr, by dsimp only [netSystem]; rw [h0], hsteps⟩

-- Dual direction: forward Stuttering Refinement from global choreography to network traces!
abbrev ReachChorState (c0 : Chor) :=
  { s : Chor × List TraceEvent // ChorSteps c0 s.2 s.1 }

def chorReachSystem (c0 : Chor) : System (ReachChorState c0) where
  init := fun s => s.1 = (c0, [])
  step := fun s s' =>
    (∃ ev, ChorStep s.1.1 ev s'.1.1 ∧ s'.1.2 = s.1.2 ++ [ev]) ∨
    (s.1.1 = .done ∧ s'.1 = s.1)

def netTraceSystem (net0 : NetConfig) : System (List TraceEvent) where
  init := fun tr => tr = []
  step := fun tr tr' =>
    (∃ ev n n', NetSteps net0 tr n ∧ NetStep n ev n' ∧ tr' = tr ++ [ev]) ∨
    (∃ n, NetSteps net0 tr n ∧ tr' = tr)

def chorToNetRefinement (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true) (hproj : projectNet c0 = some net0) :
    StutterRefinement (chorReachSystem c0) (netTraceSystem net0) where
  map := fun s => s.1.2
  init_map := fun s hinit => congrArg Prod.snd hinit
  step_map := fun s s' hstep => by
    cases hstep with
    | inl hmove =>
      obtain ⟨ev, hcstep, htr⟩ := hmove
      have hwfS : wfChor s.1.1 = true := by
        have go : ∀ {a b : Chor} {tr : List TraceEvent},
            ChorSteps a tr b → wfChor a = true → wfChor b = true := by
          intro a b tr hs ha
          induction hs with
          | refl _ => exact ha
          | step h1 _ ih => exact ih (chorStep_preserves_wf h1 ha)
        exact go s.2 hwf
      obtain ⟨n, hprojN, hns⟩ := epp_trace_sound hwf hproj s.2
      obtain ⟨n', _, hnstep⟩ := epp_sound_step hwfS hprojN hcstep
      exact Or.inl (Or.inl ⟨ev, n, n', hns, hnstep, htr⟩)
    | inr hstut =>
      exact Or.inr (congrArg Prod.snd hstut.2).symm

/-! ## Section 5: Viaduct Trust-Boundary Information-Flow Partitioning & `Fiber.lean` Bridge -/

-- Confidentiality lattice: pub ≤ workerScoped ≤ secret.
inductive ConfLevel where
  | pub
  | workerScoped
  | secret
  deriving DecidableEq, Repr

-- Integrity lattice: untrusted ≤ verified ≤ authoritative.
inductive IntegLevel where
  | untrusted
  | verified
  | authoritative
  deriving DecidableEq, Repr

structure SecLabel where
  conf : ConfLevel
  integ : IntegLevel
  deriving DecidableEq, Repr

-- Tier trust classification (Viaduct host trust boundary).
inductive TrustLevel where
  | untrustedClient
  | isolatedWorker
  | authoritativeServer
  deriving DecidableEq, Repr

def confLe : ConfLevel → ConfLevel → Bool
  | .pub, _ => true
  | .workerScoped, .workerScoped => true
  | .workerScoped, .secret => true
  | .secret, .secret => true
  | _, _ => false

theorem confLe_refl (c : ConfLevel) : confLe c c = true := by
  cases c <;> rfl

theorem confLe_trans (a b c : ConfLevel)
    (h1 : confLe a b = true) (h2 : confLe b c = true) : confLe a c = true := by
  cases a <;> cases b <;> cases c
  all_goals first
    | rfl
    | exact False.elim (Bool.false_ne_true h1)
    | exact False.elim (Bool.false_ne_true h2)

theorem confLe_antisymm (a b : ConfLevel)
    (h1 : confLe a b = true) (h2 : confLe b a = true) : a = b := by
  cases a <;> cases b
  all_goals first
    | rfl
    | exact False.elim (Bool.false_ne_true h1)
    | exact False.elim (Bool.false_ne_true h2)

def integLe : IntegLevel → IntegLevel → Bool
  | .untrusted, _ => true
  | .verified, .verified => true
  | .verified, .authoritative => true
  | .authoritative, .authoritative => true
  | _, _ => false

theorem integLe_refl (i : IntegLevel) : integLe i i = true := by
  cases i <;> rfl

theorem integLe_trans (a b c : IntegLevel)
    (h1 : integLe a b = true) (h2 : integLe b c = true) : integLe a c = true := by
  cases a <;> cases b <;> cases c
  all_goals first
    | rfl
    | exact False.elim (Bool.false_ne_true h1)
    | exact False.elim (Bool.false_ne_true h2)

theorem integLe_antisymm (a b : IntegLevel)
    (h1 : integLe a b = true) (h2 : integLe b a = true) : a = b := by
  cases a <;> cases b
  all_goals first
    | rfl
    | exact False.elim (Bool.false_ne_true h1)
    | exact False.elim (Bool.false_ne_true h2)

def trustOf : Role → TrustLevel
  | .browser => .untrustedClient
  | .worker => .isolatedWorker
  | .server => .authoritativeServer
  | .store => .authoritativeServer

def maxConf : TrustLevel → ConfLevel
  | .untrustedClient => .pub
  | .isolatedWorker => .workerScoped
  | .authoritativeServer => .secret

def hostInteg : TrustLevel → IntegLevel
  | .untrustedClient => .untrusted
  | .isolatedWorker => .verified
  | .authoritativeServer => .authoritative

abbrev LabelPolicy := Label → SecLabel

-- Capability mask per tier: allowed local op IDs + explicit declassification & endorsement authority.
structure CapMask where
  allowedOps : List OpId
  canDeclassify : Bool
  canEndorse : Bool
  deriving DecidableEq, Repr

def opInMask (op : OpId) (mask : CapMask) : Bool :=
  mask.allowedOps.any (fun a => natEq a op)

-- Information-flow check for transmitting `label` from `sender` to `recv`:
-- (1) Confidentiality: `recv` has clearance for `lbl.conf`, OR `sender` holds explicit declassification.
-- (2) Integrity: `sender` has at least the integrity level claimed by `lbl.integ`.
def canFlow (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (sender recv : Role) (label : Label) : Bool :=
  let lbl := policy label
  (confLe lbl.conf (maxConf (trustOf recv)) || (hostCaps sender).canDeclassify) &&
  integLe lbl.integ (hostInteg (trustOf sender))

-- Viaduct Trust-Boundary Placement Validator over global choreographies.
def checkPlacement (policy : LabelPolicy) (hostCaps : Role → CapMask) : Chor → Bool
  | .done => true
  | .comm s r l cont =>
      canFlow policy hostCaps s r l && checkPlacement policy hostCaps cont
  | .choice d r l1 c1 l2 c2 =>
      canFlow policy hostCaps d r l1 &&
      canFlow policy hostCaps d r l2 &&
      checkPlacement policy hostCaps c1 &&
      checkPlacement policy hostCaps c2
  | .localComp r op cont =>
      opInMask op (hostCaps r) && checkPlacement policy hostCaps cont

def eventSafe (policy : LabelPolicy) (hostCaps : Role → CapMask) : TraceEvent → Prop
  | .evComm s r l => canFlow policy hostCaps s r l = true
  | .evChoose d r l => canFlow policy hostCaps d r l = true
  | .evLocal r op => opInMask op (hostCaps r) = true

theorem checkPlacement_preserved_step {policy : LabelPolicy} {hostCaps : Role → CapMask}
    {c c' : Chor} {ev : TraceEvent}
    (hstep : ChorStep c ev c') (hchk : checkPlacement policy hostCaps c = true) :
    checkPlacement policy hostCaps c' = true := by
  induction hstep with
  | comm =>
    unfold checkPlacement at hchk
    exact bool_and_right hchk
  | choose1 =>
    unfold checkPlacement at hchk
    exact bool_and_right (bool_and_left hchk)
  | choose2 =>
    unfold checkPlacement at hchk
    exact bool_and_right hchk
  | localOp =>
    unfold checkPlacement at hchk
    exact bool_and_right hchk
  | delayComm _ _ _ ih =>
    unfold checkPlacement at hchk ⊢
    rw [bool_and_left hchk, ih (bool_and_right hchk)]; rfl
  | delayChoice _ _ _ _ ih1 ih2 =>
    unfold checkPlacement at hchk ⊢
    have hc2 := bool_and_right hchk
    have h123 := bool_and_left hchk
    have hc1 := bool_and_right h123
    have hfl := bool_and_left h123
    rw [hfl, ih1 hc1, ih2 hc2]; rfl
  | delayLocal _ _ ih =>
    unfold checkPlacement at hchk ⊢
    rw [bool_and_left hchk, ih (bool_and_right hchk)]; rfl

theorem checkPlacement_event_safe {policy : LabelPolicy} {hostCaps : Role → CapMask}
    {c c' : Chor} {ev : TraceEvent}
    (hstep : ChorStep c ev c') (hchk : checkPlacement policy hostCaps c = true) :
    eventSafe policy hostCaps ev := by
  induction hstep with
  | comm =>
    unfold checkPlacement at hchk
    exact bool_and_left hchk
  | choose1 =>
    unfold checkPlacement at hchk
    exact bool_and_left (bool_and_left (bool_and_left hchk))
  | choose2 =>
    unfold checkPlacement at hchk
    exact bool_and_right (bool_and_left (bool_and_left hchk))
  | localOp =>
    unfold checkPlacement at hchk
    exact bool_and_left hchk
  | delayComm _ _ _ ih =>
    unfold checkPlacement at hchk
    exact ih (bool_and_right hchk)
  | delayChoice _ _ _ _ ih1 _ =>
    unfold checkPlacement at hchk
    exact ih1 (bool_and_right (bool_and_left hchk))
  | delayLocal _ _ ih =>
    unfold checkPlacement at hchk
    exact ih (bool_and_right hchk)

theorem checkPlacement_trace_all_safe {policy : LabelPolicy} {hostCaps : Role → CapMask}
    {c c' : Chor} {tr : List TraceEvent}
    (hsteps : ChorSteps c tr c') (hchk : checkPlacement policy hostCaps c = true) :
    ∀ ev, ev ∈ tr → eventSafe policy hostCaps ev := by
  induction hsteps with
  | refl _ =>
    intro _ hmem; cases hmem
  | step h1 _ ih =>
    intro ev hmem
    cases hmem with
    | head => exact checkPlacement_event_safe h1 hchk
    | tail _ htail => exact ih (checkPlacement_preserved_step h1 hchk) ev htail

-- Non-leakage predicate: no communication or branch event delivers a non-public label to untrustedClient.
def noSecretEvent (policy : LabelPolicy) : TraceEvent → Prop
  | .evComm _ r l => trustOf r = .untrustedClient → (policy l).conf = .pub
  | .evChoose _ r l => trustOf r = .untrustedClient → (policy l).conf = .pub
  | .evLocal _ _ => True

def noSecretTrace (policy : LabelPolicy) (tr : List TraceEvent) : Prop :=
  ∀ ev, ev ∈ tr → noSecretEvent policy ev

theorem canFlow_no_secret_to_untrusted {policy : LabelPolicy} {hostCaps : Role → CapMask}
    {s r : Role} {l : Label}
    (hflow : canFlow policy hostCaps s r l = true)
    (hnodecl : (hostCaps s).canDeclassify = false)
    (huntrust : trustOf r = .untrustedClient) :
    (policy l).conf = .pub := by
  unfold canFlow at hflow
  have hconf := bool_and_left hflow
  rw [huntrust, hnodecl] at hconf
  cases hc : (policy l).conf with
  | pub => rfl
  | workerScoped => rw [hc] at hconf; cases hconf
  | secret => rw [hc] at hconf; cases hconf

-- Theorem: if `checkPlacement` succeeds (without declassification), NO reachable
-- trace of `projectNet c0` EVER delivers a high-confidentiality label to an untrusted role!
theorem checkPlacement_no_secret_leak (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c0 : Chor) (net0 net : NetConfig) (tr : List TraceEvent)
    (hwf : wfChor c0 = true)
    (hproj : projectNet c0 = some net0)
    (hchk : checkPlacement policy hostCaps c0 = true)
    (hnodecl : ∀ s, (hostCaps s).canDeclassify = false)
    (hreach : NetSteps net0 tr net) :
    noSecretTrace policy tr := by
  obtain ⟨_, _, _, hcs⟩ := epp_trace_complete hwf hproj hreach
  intro ev hmem
  have hsafe := checkPlacement_trace_all_safe hcs hchk ev hmem
  cases ev with
  | evComm s r l =>
    intro huntrust
    exact canFlow_no_secret_to_untrusted hsafe (hnodecl s) huntrust
  | evChoose d r l =>
    intro huntrust
    exact canFlow_no_secret_to_untrusted hsafe (hnodecl d) huntrust
  | evLocal _ _ => trivial

-- Theorem: Integrity Non-Forgery — no reachable trace of `projectNet c0` ever emits
-- an authoritative or verified label from an untrustedClient!
theorem checkPlacement_no_integrity_forgery (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c0 : Chor) (net0 net : NetConfig) (tr : List TraceEvent)
    (hwf : wfChor c0 = true)
    (hproj : projectNet c0 = some net0)
    (hchk : checkPlacement policy hostCaps c0 = true)
    (hreach : NetSteps net0 tr net) :
    ∀ ev, ev ∈ tr →
      (∀ s r l, ev = .evComm s r l → trustOf s = .untrustedClient → (policy l).integ = .untrusted) ∧
      (∀ d r l, ev = .evChoose d r l → trustOf d = .untrustedClient → (policy l).integ = .untrusted) := by
  obtain ⟨_, _, _, hcs⟩ := epp_trace_complete hwf hproj hreach
  intro ev hmem
  have hsafe := checkPlacement_trace_all_safe hcs hchk ev hmem
  constructor
  · intro s r l heq hsUntrust
    subst heq
    unfold eventSafe canFlow at hsafe
    have hint := bool_and_right hsafe
    rw [hsUntrust] at hint
    cases hi : (policy l).integ with
    | untrusted => rfl
    | verified => rw [hi] at hint; cases hint
    | authoritative => rw [hi] at hint; cases hint
  · intro d r l heq hdUntrust
    subst heq
    unfold eventSafe canFlow at hsafe
    have hint := bool_and_right hsafe
    rw [hdUntrust] at hint
    cases hi : (policy l).integ with
    | untrusted => rfl
    | verified => rw [hi] at hint; cases hint
    | authoritative => rw [hi] at hint; cases hint

-- Infinite-run non-leakage transported DIRECTLY via `Refinement.StutterRefinement.preserves_safety`!
theorem epp_refinement_no_secret_leak (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c0 : Chor) (net0 : NetConfig)
    (hwf : wfChor c0 = true)
    (hproj : projectNet c0 = some net0)
    (hchk : checkPlacement policy hostCaps c0 = true)
    (hnodecl : ∀ s, (hostCaps s).canDeclassify = false) :
    ∀ ctr, Run (netSystem net0) ctr → Always (fun s => noSecretTrace policy s.1.2) ctr := by
  apply epp_refinement_sound c0 net0 hwf hproj (noSecretTrace policy)
  intro atr hrun
  exact inductive_invariant_sound (stutterClose (chorTraceSystem c0))
    (fun tr => ∃ c, ChorSteps c0 tr c) (noSecretTrace policy)
    (fun tr hinit => by rw [hinit]; exact ⟨c0, ChorSteps.refl c0⟩)
    (fun tr tr' ⟨c, hcs⟩ hstep => by
      cases hstep with
      | inl hsys =>
        cases hsys with
        | inl hmv =>
          obtain ⟨ev, c1, c2, hcs1, hcstep, htr'⟩ := hmv
          rw [htr']
          exact ⟨c2, hcs1.snoc hcstep⟩
        | inr hst =>
          obtain ⟨c1, hcs1, htr'⟩ := hst
          rw [htr']
          exact ⟨c1, hcs1⟩
      | inr heq =>
        rw [← heq]
        exact ⟨c, hcs⟩)
    (fun tr ⟨c, hcs⟩ ev hmem => by
      have hsafe := checkPlacement_trace_all_safe hcs hchk ev hmem
      cases ev with
      | evComm s r l =>
        intro huntrust
        exact canFlow_no_secret_to_untrusted hsafe (hnodecl s) huntrust
      | evChoose d r l =>
        intro huntrust
        exact canFlow_no_secret_to_untrusted hsafe (hnodecl d) huntrust
      | evLocal _ _ => trivial)
    atr hrun

/-! ### Direct Bridge to `Fiber.lean` Capability Attenuation (`restrict` & `restrict_blocks_forbidden`) -/

inductive TierCmd where
  | sendMsg (to : Role) (label : Label)
  | recvMsg (fromRole : Role) (label : Label)
  | selectBranch (to : Role) (l1 l2 : Label)
  | recvBranch (fromRole : Role) (l1 l2 : Label)
  | execLocal (op : OpId)
  deriving DecidableEq, Repr

def tierReply : TierCmd → Type
  | .sendMsg _ _ => Unit
  | .recvMsg _ _ => Unit
  | .selectBranch _ _ _ => Bool
  | .recvBranch _ _ _ => Bool
  | .execLocal _ => Unit

def tierHostInterface : Interface where
  World := Unit
  Cmd := TierCmd
  Reply := tierReply
  step := fun _ w _ v => v = w

def tierCapGuard (mask : CapMask) : TierCmd → Prop
  | .execLocal op => opInMask op mask = true
  | _ => True

def tierCapInterface (hostCaps : Role → CapMask) (r : Role) : Interface :=
  restrict tierHostInterface (tierCapGuard (hostCaps r))

def localProcOpsAllowed (mask : CapMask) : LocalProc → Bool
  | .pend => true
  | .send _ _ k => localProcOpsAllowed mask k
  | .recv _ _ k => localProcOpsAllowed mask k
  | .select _ _ p1 _ p2 => localProcOpsAllowed mask p1 && localProcOpsAllowed mask p2
  | .branch _ _ p1 _ p2 => localProcOpsAllowed mask p1 && localProcOpsAllowed mask p2
  | .doLocal op k => opInMask op mask && localProcOpsAllowed mask k

theorem checkPlacement_implies_epp_opsAllowed (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c : Chor) (r : Role) (p : LocalProc)
    (hchk : checkPlacement policy hostCaps c = true)
    (hepp : epp c r = some p) :
    localProcOpsAllowed (hostCaps r) p = true := by
  induction c generalizing p with
  | done =>
    unfold epp at hepp; injection hepp with hp; subst hp; rfl
  | comm s recv l cont ih =>
    unfold checkPlacement at hchk
    have hchkC := bool_and_right hchk
    unfold epp at hepp
    cases hk : epp cont r with
    | none => rw [hk] at hepp; cases hepp
    | some k =>
      rw [hk] at hepp
      have hok := ih k hchkC hk
      cases hrs : roleEq r s with
      | true => rw [hrs] at hepp; injection hepp with hp; subst hp; exact hok
      | false =>
        rw [hrs] at hepp
        cases hrr : roleEq r recv with
        | true => rw [hrr] at hepp; injection hepp with hp; subst hp; exact hok
        | false => rw [hrr] at hepp; injection hepp with hp; subst hp; exact hok
  | choice d recv l1 c1 l2 c2 ih1 ih2 =>
    unfold checkPlacement at hchk
    have hchk2 := bool_and_right hchk
    have hchk1 := bool_and_right (bool_and_left hchk)
    unfold epp at hepp
    cases h1 : epp c1 r with
    | none => rw [h1] at hepp; cases hepp
    | some p1 =>
      cases h2 : epp c2 r with
      | none => rw [h1, h2] at hepp; cases hepp
      | some p2 =>
        rw [h1, h2] at hepp
        have hok1 := ih1 p1 hchk1 h1
        have hok2 := ih2 p2 hchk2 h2
        cases hrd : roleEq r d with
        | true =>
          rw [hrd] at hepp; injection hepp with hp; subst hp
          unfold localProcOpsAllowed; rw [hok1, hok2]; rfl
        | false =>
          rw [hrd] at hepp
          cases hrr : roleEq r recv with
          | true =>
            rw [hrr] at hepp; injection hepp with hp; subst hp
            unfold localProcOpsAllowed; rw [hok1, hok2]; rfl
          | false =>
            rw [hrr] at hepp
            obtain ⟨hp1, _⟩ := (mergeLocal_some_iff p1 p2 p).mp hepp
            subst hp1
            exact hok1
  | localComp r' op cont ih =>
    unfold checkPlacement at hchk
    have hop := bool_and_left hchk
    have hchkC := bool_and_right hchk
    unfold epp at hepp
    cases hk : epp cont r with
    | none => rw [hk] at hepp; cases hepp
    | some k =>
      rw [hk] at hepp
      have hok := ih k hchkC hk
      cases hrr : roleEq r r' with
      | true =>
        rw [hrr] at hepp; injection hepp with hp; subst hp
        have heq := (roleEq_eq_true_iff r r').mp hrr; subst heq
        unfold localProcOpsAllowed; rw [hop, hok]; rfl
      | false =>
        rw [hrr] at hepp; injection hepp with hp; subst hp
        exact hok

-- Verified compiler from a capability-checked LocalProc to a `Fiber.restrict` interaction Tree!
def compileToCapTree (mask : CapMask) :
    (p : LocalProc) → localProcOpsAllowed mask p = true →
    Tree (restrict tierHostInterface (tierCapGuard mask)) Unit
  | .pend, _ => .ret ()
  | .send to l k, h =>
      .call ⟨.sendMsg to l, trivial⟩ (fun _ => compileToCapTree mask k h)
  | .recv fr l k, h =>
      .call ⟨.recvMsg fr l, trivial⟩ (fun _ => compileToCapTree mask k h)
  | .select to l1 p1 l2 p2, h =>
      .call ⟨.selectBranch to l1 l2, trivial⟩ (fun (b : Bool) =>
        match b with
        | true =>
          compileToCapTree mask p1 (bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h)
        | false =>
          compileToCapTree mask p2 (bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h))
  | .branch fr l1 p1 l2 p2, h =>
      .call ⟨.recvBranch fr l1 l2, trivial⟩ (fun (b : Bool) =>
        match b with
        | true =>
          compileToCapTree mask p1 (bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h)
        | false =>
          compileToCapTree mask p2 (bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h))
  | .doLocal op k, h =>
      .call ⟨.execLocal op, bool_and_left (a := opInMask op mask) (b := localProcOpsAllowed mask k) h⟩
        (fun _ => compileToCapTree mask k (bool_and_right (a := opInMask op mask) (b := localProcOpsAllowed mask k) h))

-- Positive op-occurrence predicate on `LocalProc` for compilation adequacy.
def localProcHasOp (op : OpId) : LocalProc → Bool
  | .pend => false
  | .send _ _ k => localProcHasOp op k
  | .recv _ _ k => localProcHasOp op k
  | .select _ _ p1 _ p2 => localProcHasOp op p1 || localProcHasOp op p2
  | .branch _ _ p1 _ p2 => localProcHasOp op p1 || localProcHasOp op p2
  | .doLocal op' k => natEq op' op || localProcHasOp op k

-- Exact adequacy of `compileToCapTree`: a local op `execLocal op` appears in the
-- compiled `Fiber` tree if and only if `localProcHasOp op p = true`!
-- Prevents vacuous `.ret ()` compiler stubs while preserving `Fiber.restrict` gating.
theorem compileToCapTree_usesCmd_iff (mask : CapMask) (p : LocalProc)
    (h : localProcOpsAllowed mask p = true) (op : OpId) :
    usesCmd (TierCmd.execLocal op)
      (Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard mask))
        (compileToCapTree mask p h)) ↔
    localProcHasOp op p = true := by
  induction p with
  | pend =>
    constructor
    · intro hu; exact False.elim hu
    · intro hh; cases hh
  | send to l k ih =>
    constructor
    · rintro (heq | ⟨_, hk⟩)
      · cases heq
      · exact (ih h).mp hk
    · intro hh
      exact Or.inr ⟨(), (ih h).mpr hh⟩
  | recv fr l k ih =>
    constructor
    · rintro (heq | ⟨_, hk⟩)
      · cases heq
      · exact (ih h).mp hk
    · intro hh
      exact Or.inr ⟨(), (ih h).mpr hh⟩
  | select to l1 p1 l2 p2 ih1 ih2 =>
    have h1 : localProcOpsAllowed mask p1 = true :=
      bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h
    have h2 : localProcOpsAllowed mask p2 = true :=
      bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h
    constructor
    · rintro (heq | ⟨b, hb⟩)
      · cases heq
      · cases b with
        | true =>
          have hp1 := (ih1 h1).mp hb
          dsimp only [localProcHasOp]; rw [hp1]; rfl
        | false =>
          have hp2 := (ih2 h2).mp hb
          dsimp only [localProcHasOp]; rw [hp2, Bool.or_true]
    · intro hh
      dsimp only [localProcHasOp] at hh
      cases bool_or_eq_true_elim hh with
      | inl hp1 => exact Or.inr ⟨true, (ih1 h1).mpr hp1⟩
      | inr hp2 => exact Or.inr ⟨false, (ih2 h2).mpr hp2⟩
  | branch fr l1 p1 l2 p2 ih1 ih2 =>
    have h1 : localProcOpsAllowed mask p1 = true :=
      bool_and_left (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h
    have h2 : localProcOpsAllowed mask p2 = true :=
      bool_and_right (a := localProcOpsAllowed mask p1) (b := localProcOpsAllowed mask p2) h
    constructor
    · rintro (heq | ⟨b, hb⟩)
      · cases heq
      · cases b with
        | true =>
          have hp1 := (ih1 h1).mp hb
          dsimp only [localProcHasOp]; rw [hp1]; rfl
        | false =>
          have hp2 := (ih2 h2).mp hb
          dsimp only [localProcHasOp]; rw [hp2, Bool.or_true]
    · intro hh
      dsimp only [localProcHasOp] at hh
      cases bool_or_eq_true_elim hh with
      | inl hp1 => exact Or.inr ⟨true, (ih1 h1).mpr hp1⟩
      | inr hp2 => exact Or.inr ⟨false, (ih2 h2).mpr hp2⟩
  | doLocal op' k ih =>
    have hk : localProcOpsAllowed mask k = true :=
      bool_and_right (a := opInMask op' mask) (b := localProcOpsAllowed mask k) h
    constructor
    · rintro (heq | ⟨_, hrec⟩)
      · injection heq with hopEq
        subst hopEq
        dsimp only [localProcHasOp]; rw [natEq_refl]; rfl
      · have hhas := (ih hk).mp hrec
        dsimp only [localProcHasOp]; rw [hhas, Bool.or_true]
    · intro hh
      dsimp only [localProcHasOp] at hh
      cases bool_or_eq_true_elim hh with
      | inl heq =>
        have hopEq := (natEq_eq_true_iff op' op).mp heq
        subst hopEq
        exact Or.inl rfl
      | inr hhas =>
        exact Or.inr ⟨(), (ih hk).mpr hhas⟩

theorem compileToCapTree_preserves_ops (mask : CapMask) (p : LocalProc)
    (h : localProcOpsAllowed mask p = true) (op : OpId)
    (hhas : localProcHasOp op p = true) :
    usesCmd (TierCmd.execLocal op)
      (Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard mask))
        (compileToCapTree mask p h)) :=
  (compileToCapTree_usesCmd_iff mask p h op).mpr hhas

-- Direct application of `Fiber.restrict_blocks_forbidden`: no forbidden op can ever
-- appear in the compiled interaction tree of a placement-checked endpoint!
theorem epp_compiled_blocks_forbidden_op (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c : Chor) (r : Role) (p : LocalProc)
    (hchk : checkPlacement policy hostCaps c = true)
    (hepp : epp c r = some p)
    (op : OpId) (hforbid : opInMask op (hostCaps r) = false) :
    ¬usesCmd (TierCmd.execLocal op)
      (Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard (hostCaps r)))
        (compileToCapTree (hostCaps r) p
          (checkPlacement_implies_epp_opsAllowed policy hostCaps c r p hchk hepp))) := by
  apply restrict_blocks_forbidden tierHostInterface (tierCapGuard (hostCaps r))
  intro hguard
  change opInMask op (hostCaps r) = true at hguard
  rw [hforbid] at hguard
  cases hguard

-- Capability narrowing across tiers induces a `Fiber.Morphism` via `Fiber.narrow`.
def tierNarrowMorphism (hostCaps : Role → CapMask) (r1 r2 : Role)
    (hsub : ∀ op, opInMask op (hostCaps r1) = true → opInMask op (hostCaps r2) = true) :
    Morphism (tierCapInterface hostCaps r1) (tierCapInterface hostCaps r2) :=
  narrow tierHostInterface (fun cmd hcmd => by
    cases cmd with
    | execLocal op => exact hsub op hcmd
    | sendMsg _ _ => trivial
    | recvMsg _ _ => trivial
    | selectBranch _ _ _ => trivial
    | recvBranch _ _ _ => trivial)

theorem tierNarrowMorphism_commutes (hostCaps : Role → CapMask) (r1 r2 : Role)
    (hsub : ∀ op, opInMask op (hostCaps r1) = true → opInMask op (hostCaps r2) = true) :
    Morphism.comp (tierNarrowMorphism hostCaps r1 r2 hsub)
      (subMorphism tierHostInterface (tierCapGuard (hostCaps r2))) =
    subMorphism tierHostInterface (tierCapGuard (hostCaps r1)) :=
  narrow_commutes tierHostInterface _

-- Combined trace-level + Fiber-tree capability enforcement theorem!
theorem checkPlacement_respects_fiber_caps (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (c0 : Chor) (net0 net : NetConfig) (tr : List TraceEvent)
    (hwf : wfChor c0 = true)
    (hproj : projectNet c0 = some net0)
    (hchk : checkPlacement policy hostCaps c0 = true)
    (hreach : NetSteps net0 tr net) :
    (∀ r op, TraceEvent.evLocal r op ∈ tr → opInMask op (hostCaps r) = true) ∧
    (∀ r forbiddenOp, opInMask forbiddenOp (hostCaps r) = false →
      ¬usesCmd (TierCmd.execLocal forbiddenOp)
        (Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard (hostCaps r)))
          (compileToCapTree (hostCaps r) (net0 r)
            (checkPlacement_implies_epp_opsAllowed policy hostCaps c0 r (net0 r) hchk
              ((projectNet_eq_some_iff c0 net0).mp hproj r))))) := by
  constructor
  · intro r op hmem
    obtain ⟨_, _, _, hcs⟩ := epp_trace_complete hwf hproj hreach
    exact checkPlacement_trace_all_safe hcs hchk (.evLocal r op) hmem
  · intro r forbiddenOp hforbid
    exact epp_compiled_blocks_forbidden_op policy hostCaps c0 r (net0 r) hchk
      ((projectNet_eq_some_iff c0 net0).mp hproj r) forbiddenOp hforbid

/-! ### Viaduct Located Computation Graph (`PlacedExpr`) & Cross-Tier Synthesis -/

inductive PlacedExpr where
  | leaf (loc : Role) (op : OpId) (outLabel : Label)
  | pipe (src : PlacedExpr) (dstLoc : Role) (dstOp : OpId) (outLabel : Label)
  deriving DecidableEq, Repr

def PlacedExpr.outRole : PlacedExpr → Role
  | .leaf loc _ _ => loc
  | .pipe _ dstLoc _ _ => dstLoc

def PlacedExpr.outLbl : PlacedExpr → Label
  | .leaf _ _ l => l
  | .pipe _ _ _ l => l

def PlacedExpr.hasAncestorLabel (lbl : Label) : PlacedExpr → Prop
  | .leaf _ _ outLbl => lbl = outLbl
  | .pipe src _ _ outLbl => lbl = outLbl ∨ src.hasAncestorLabel lbl

-- Automatic Viaduct cross-tier synthesis: inserts `comm` ONLY when crossing a tier boundary!
def placeToChor : PlacedExpr → Chor → Chor
  | .leaf loc op _, cont => .localComp loc op cont
  | .pipe src dstLoc dstOp _, cont =>
      let srcLoc := src.outRole
      let msgLbl := src.outLbl
      if roleEq srcLoc dstLoc then
        placeToChor src (.localComp dstLoc dstOp cont)
      else
        placeToChor src (.comm srcLoc dstLoc msgLbl (.localComp dstLoc dstOp cont))

-- Strict Viaduct placement check on located computation graphs (before choreography synthesis):
-- (1) Every leaf/pipe op is authorized in `hostCaps` of its host tier.
-- (2) Every node's output label respects host confidentiality clearance and host integrity bound.
-- (3) Every pipe (same-tier OR cross-tier) enforces confidentiality monotonicity (no secret
--     laundering without explicit `canDeclassify`) and integrity monotonicity (no implicit
--     endorsement without explicit `canEndorse`).
-- (4) Every cross-tier pipe satisfies `canFlow`.
def checkPlaced (policy : LabelPolicy) (hostCaps : Role → CapMask) : PlacedExpr → Bool
  | .leaf loc op outLabel =>
      let outSec := policy outLabel
      opInMask op (hostCaps loc) &&
      confLe outSec.conf (maxConf (trustOf loc)) &&
      integLe outSec.integ (hostInteg (trustOf loc))
  | .pipe src dstLoc dstOp outLabel =>
      let srcLoc := src.outRole
      let msgLbl := src.outLbl
      let srcSec := policy msgLbl
      let outSec := policy outLabel
      checkPlaced policy hostCaps src &&
      opInMask dstOp (hostCaps dstLoc) &&
      confLe outSec.conf (maxConf (trustOf dstLoc)) &&
      integLe outSec.integ (hostInteg (trustOf dstLoc)) &&
      (confLe srcSec.conf outSec.conf || (hostCaps dstLoc).canDeclassify) &&
      (integLe outSec.integ srcSec.integ || (hostCaps dstLoc).canEndorse) &&
      (if roleEq srcLoc dstLoc then true else canFlow policy hostCaps srcLoc dstLoc msgLbl)

theorem checkPlaced_outLabel_clearance (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr) (he : checkPlaced policy hostCaps e = true) :
    confLe (policy e.outLbl).conf (maxConf (trustOf e.outRole)) = true := by
  cases e with
  | leaf loc op outLabel =>
    dsimp only [checkPlaced] at he
    exact bool_and_right (bool_and_left he)
  | pipe src dstLoc dstOp outLabel =>
    dsimp only [checkPlaced] at he
    exact bool_and_right (bool_and_left (bool_and_left (bool_and_left (bool_and_left he))))

theorem checkPlaced_outLabel_integrity (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr) (he : checkPlaced policy hostCaps e = true) :
    integLe (policy e.outLbl).integ (hostInteg (trustOf e.outRole)) = true := by
  cases e with
  | leaf loc op outLabel =>
    dsimp only [checkPlaced] at he
    exact bool_and_right he
  | pipe src dstLoc dstOp outLabel =>
    dsimp only [checkPlaced] at he
    exact bool_and_right (bool_and_left (bool_and_left (bool_and_left he)))

-- Graph-level confidentiality monotonicity: without `canDeclassify`, every ancestor's
-- confidentiality is ≤ the final output's confidentiality and ≤ the output tier's clearance.
theorem checkPlaced_conf_monotone (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr)
    (he : checkPlaced policy hostCaps e = true)
    (hnodecl : ∀ r, (hostCaps r).canDeclassify = false) :
    ∀ ancLbl, e.hasAncestorLabel ancLbl →
      confLe (policy ancLbl).conf (policy e.outLbl).conf = true ∧
      confLe (policy ancLbl).conf (maxConf (trustOf e.outRole)) = true := by
  induction e with
  | leaf loc op outLabel =>
    intro ancLbl hanc
    dsimp only [PlacedExpr.hasAncestorLabel] at hanc
    subst hanc
    exact ⟨confLe_refl _, checkPlaced_outLabel_clearance policy hostCaps _ he⟩
  | pipe src dstLoc dstOp outLabel ih =>
    have hclr := checkPlaced_outLabel_clearance policy hostCaps (.pipe src dstLoc dstOp outLabel) he
    dsimp only [checkPlaced] at he
    have h6 := bool_and_left he
    have h5 := bool_and_left h6
    have hconfMonoOr := bool_and_right h5
    rw [hnodecl dstLoc, Bool.or_false] at hconfMonoOr
    have hsrc : checkPlaced policy hostCaps src = true :=
      bool_and_left (bool_and_left (bool_and_left (bool_and_left h5)))
    intro ancLbl hanc
    cases hanc with
    | inl heq =>
      subst heq
      exact ⟨confLe_refl _, hclr⟩
    | inr hancSrc =>
      have hsrcMono := (ih hsrc ancLbl hancSrc).1
      have hleOut := confLe_trans _ _ _ hsrcMono hconfMonoOr
      exact ⟨hleOut, confLe_trans _ _ _ hleOut hclr⟩

-- Graph-level non-laundering theorem: without `canDeclassify`, NO `.secret` or `.workerScoped`
-- ancestor anywhere in a checked `PlacedExpr` can EVER flow into an `untrustedClient` node
-- (blocking both same-tier and cross-tier laundering!).
theorem checkPlaced_no_laundering (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr)
    (he : checkPlaced policy hostCaps e = true)
    (hnodecl : ∀ r, (hostCaps r).canDeclassify = false)
    (huntrust : trustOf e.outRole = .untrustedClient) :
    ∀ ancLbl, e.hasAncestorLabel ancLbl → (policy ancLbl).conf = .pub := by
  intro ancLbl hanc
  have hclr := (checkPlaced_conf_monotone policy hostCaps e he hnodecl ancLbl hanc).2
  rw [huntrust] at hclr
  cases hc : (policy ancLbl).conf with
  | pub => rfl
  | workerScoped => rw [hc] at hclr; cases hclr
  | secret => rw [hc] at hclr; cases hclr

-- Graph-level non-endorsement theorem: without `canEndorse`, output integrity can never
-- exceed any ancestor's integrity (untrusted inputs remain untrusted).
theorem checkPlaced_no_implicit_endorsement (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr)
    (he : checkPlaced policy hostCaps e = true)
    (hnoend : ∀ r, (hostCaps r).canEndorse = false) :
    ∀ ancLbl, e.hasAncestorLabel ancLbl →
      integLe (policy e.outLbl).integ (policy ancLbl).integ = true := by
  induction e with
  | leaf loc op outLabel =>
    intro ancLbl hanc
    dsimp only [PlacedExpr.hasAncestorLabel] at hanc
    subst hanc
    exact integLe_refl _
  | pipe src dstLoc dstOp outLabel ih =>
    dsimp only [checkPlaced] at he
    have h6 := bool_and_left he
    have hintMonoOr := bool_and_right h6
    rw [hnoend dstLoc, Bool.or_false] at hintMonoOr
    have h5 := bool_and_left h6
    have hsrc : checkPlaced policy hostCaps src = true :=
      bool_and_left (bool_and_left (bool_and_left (bool_and_left h5)))
    intro ancLbl hanc
    cases hanc with
    | inl heq =>
      subst heq
      exact integLe_refl _
    | inr hancSrc =>
      exact integLe_trans _ _ _ hintMonoOr (ih hsrc ancLbl hancSrc)

theorem placeToChor_wf (e : PlacedExpr) (cont : Chor) (hwf : wfChor cont = true) :
    wfChor (placeToChor e cont) = true := by
  induction e generalizing cont with
  | leaf loc op _ =>
    exact hwf
  | pipe src dstLoc dstOp _ ih =>
    dsimp only [placeToChor]
    cases hsame : roleEq src.outRole dstLoc with
    | true =>
      rw [if_pos rfl]
      exact ih (.localComp dstLoc dstOp cont) hwf
    | false =>
      rw [if_neg Bool.false_ne_true]
      have hwfStep : wfChor (.comm src.outRole dstLoc src.outLbl (.localComp dstLoc dstOp cont)) = true := by
        dsimp only [wfChor]
        rw [hsame, hwf]; rfl
      exact ih _ hwfStep

theorem placeToChor_projectable (e : PlacedExpr) (cont : Chor)
    (hproj : ∃ net, projectNet cont = some net) :
    ∃ net, projectNet (placeToChor e cont) = some net := by
  induction e generalizing cont with
  | leaf loc op _ =>
    obtain ⟨netC, hprojC⟩ := hproj
    have hallC := (projectNet_eq_some_iff cont netC).mp hprojC
    refine ⟨fun x => if roleEq x loc then .doLocal op (netC x) else netC x, ?_⟩
    apply (projectNet_eq_some_iff _ _).mpr
    intro x
    unfold placeToChor epp
    rw [hallC x]
    cases roleEq x loc <;> rfl
  | pipe src dstLoc dstOp _ ih =>
    obtain ⟨netC, hprojC⟩ := hproj
    have hallC := (projectNet_eq_some_iff cont netC).mp hprojC
    dsimp only [placeToChor]
    cases hsame : roleEq src.outRole dstLoc with
    | true =>
      rw [if_pos rfl]
      apply ih (.localComp dstLoc dstOp cont)
      refine ⟨fun x => if roleEq x dstLoc then .doLocal dstOp (netC x) else netC x, ?_⟩
      apply (projectNet_eq_some_iff _ _).mpr
      intro x; unfold epp; rw [hallC x]; cases roleEq x dstLoc <;> rfl
    | false =>
      rw [if_neg Bool.false_ne_true]
      apply ih (.comm src.outRole dstLoc src.outLbl (.localComp dstLoc dstOp cont))
      refine ⟨fun x =>
        let k := if roleEq x dstLoc then .doLocal dstOp (netC x) else netC x
        if roleEq x src.outRole then .send dstLoc src.outLbl k
        else if roleEq x dstLoc then .recv src.outRole src.outLbl k
        else k, ?_⟩
      apply (projectNet_eq_some_iff _ _).mpr
      intro x
      dsimp only [epp]
      rw [hallC x]
      cases roleEq x dstLoc <;> cases roleEq x src.outRole <;> rfl

theorem placeToChor_placement_sound (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr) (cont : Chor)
    (he : checkPlaced policy hostCaps e = true)
    (hcont : checkPlacement policy hostCaps cont = true) :
    checkPlacement policy hostCaps (placeToChor e cont) = true := by
  induction e generalizing cont with
  | leaf loc op outLabel =>
    dsimp only [placeToChor, checkPlacement]
    dsimp only [checkPlaced] at he
    have hop := bool_and_left (bool_and_left he)
    rw [hop, hcont]; rfl
  | pipe src dstLoc dstOp outLabel ih =>
    dsimp only [checkPlaced] at he
    have hflow := bool_and_right he
    have h6 := bool_and_left he
    have h5 := bool_and_left h6
    have h4 := bool_and_left h5
    have h3 := bool_and_left h4
    have h2 := bool_and_left h3
    have hsrc := bool_and_left h2
    have hdop := bool_and_right h2
    dsimp only [placeToChor]
    cases hsame : roleEq src.outRole dstLoc with
    | true =>
      rw [if_pos rfl]
      have hloc : checkPlacement policy hostCaps (.localComp dstLoc dstOp cont) = true := by
        dsimp only [checkPlacement]; rw [hdop, hcont]; rfl
      exact ih (.localComp dstLoc dstOp cont) hsrc hloc
    | false =>
      rw [if_neg Bool.false_ne_true]
      rw [hsame, if_neg Bool.false_ne_true] at hflow
      have hcomm : checkPlacement policy hostCaps
          (.comm src.outRole dstLoc src.outLbl (.localComp dstLoc dstOp cont)) = true := by
        dsimp only [checkPlacement]; rw [hflow, hdop, hcont]; rfl
      exact ih _ hsrc hcomm

-- End-to-End Viaduct Trust-Boundary Synthesis Theorem:
-- Any checked `PlacedExpr` synthesizes a well-formed, projectable choreography whose
-- computation graph and projected multiparty network guarantee:
-- (1) graph-level non-laundering (no secret/workerScoped ancestor reaches untrustedClient),
-- (2) reachable deadlock-freedom,
-- (3) trace-level non-leakage & integrity non-forgery, and
-- (4) trace-level op authorization + `Fiber.restrict_blocks_forbidden` on compiled endpoint trees!
theorem viaduct_synthesis_e2e (policy : LabelPolicy) (hostCaps : Role → CapMask)
    (e : PlacedExpr)
    (he : checkPlaced policy hostCaps e = true)
    (hnodecl : ∀ s, (hostCaps s).canDeclassify = false) :
    let c := placeToChor e .done
    wfChor c = true ∧
    (trustOf e.outRole = .untrustedClient →
      ∀ ancLbl, e.hasAncestorLabel ancLbl → (policy ancLbl).conf = .pub) ∧
    ∃ (net0 : NetConfig) (hproj0 : projectNet c = some net0),
      (∀ tr net, NetSteps net0 tr net →
        ¬Deadlocked net ∧
        noSecretTrace policy tr ∧
        (∀ ev, ev ∈ tr →
          (∀ s r l, ev = .evComm s r l → trustOf s = .untrustedClient → (policy l).integ = .untrusted) ∧
          (∀ d r l, ev = .evChoose d r l → trustOf d = .untrustedClient → (policy l).integ = .untrusted)) ∧
        (∀ r op, TraceEvent.evLocal r op ∈ tr → opInMask op (hostCaps r) = true)) ∧
      (∀ r forbiddenOp, opInMask forbiddenOp (hostCaps r) = false →
        ¬usesCmd (TierCmd.execLocal forbiddenOp)
          (Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard (hostCaps r)))
            (compileToCapTree (hostCaps r) (net0 r)
              (checkPlacement_implies_epp_opsAllowed policy hostCaps c r (net0 r)
                (placeToChor_placement_sound policy hostCaps e .done he rfl)
                ((projectNet_eq_some_iff c net0).mp hproj0 r))))) := by
  have hwf : wfChor (placeToChor e .done) = true := placeToChor_wf e .done rfl
  have hchk : checkPlacement policy hostCaps (placeToChor e .done) = true :=
    placeToChor_placement_sound policy hostCaps e .done he rfl
  have hprojDone : ∃ net, projectNet .done = some net :=
    ⟨endNet, (projectNet_eq_some_iff .done endNet).mpr (fun _ => rfl)⟩
  obtain ⟨net0, hproj0⟩ := placeToChor_projectable e .done hprojDone
  refine ⟨hwf, fun huntrust => checkPlaced_no_laundering policy hostCaps e he hnodecl huntrust,
    net0, hproj0, ?_, ?_⟩
  · intro tr net hreach
    refine ⟨epp_reachable_deadlock_free _ net0 net tr hwf hproj0 hreach,
            checkPlacement_no_secret_leak policy hostCaps _ net0 net tr hwf hproj0 hchk hnodecl hreach,
            checkPlacement_no_integrity_forgery policy hostCaps _ net0 net tr hwf hproj0 hchk hreach,
            (checkPlacement_respects_fiber_caps policy hostCaps _ net0 net tr hwf hproj0 hchk hreach).1⟩
  · intro r forbiddenOp hforbid
    exact epp_compiled_blocks_forbidden_op policy hostCaps (placeToChor e .done) r (net0 r) hchk
      ((projectNet_eq_some_iff (placeToChor e .done) net0).mp hproj0 r) forbiddenOp hforbid

/-! ## Section 6: Constructive Negative Controls (11 Concrete Counterexamples) & Positive Witnesses -/

namespace Controls

-- Control 1 (Unprojected Hand-Written Endpoints Deadlock):
-- `browser = recv server 1; send server 2` and `server = recv browser 2; send browser 1`
-- form a cyclic wait deadlock (neither allEnded nor netEnabled), and NO well-formed
-- choreography can EVER project to `deadlockNet`!
def deadlockNet : NetConfig
  | .browser => .recv .server 1 (.send .server 2 .pend)
  | .server => .recv .browser 2 (.send .browser 1 .pend)
  | .worker => .pend
  | .store => .pend

theorem unprojected_endpoints_deadlock :
    Deadlocked deadlockNet ∧ (∀ c, wfChor c = true → projectNet c ≠ some deadlockNet) := by
  have hdead : Deadlocked deadlockNet := by
    constructor
    · intro hall
      have hb := hall .browser
      cases hb
    · rintro ⟨ev, net', hstep⟩
      cases hstep with
      | @comm s _ _ _ _ _ hs _ =>
        cases s <;> cases hs
      | @choose1 d _ _ _ _ _ _ _ _ hd _ =>
        cases d <;> cases hd
      | @choose2 d _ _ _ _ _ _ _ _ hd _ =>
        cases d <;> cases hd
      | @localOp r _ _ hr =>
        cases r <;> cases hr
  refine ⟨hdead, ?_⟩
  intro c hwf hproj
  exact epp_never_deadlocks c deadlockNet hwf hproj hdead

-- Control 2 (Unmergeable Choice Rejected by EPP):
-- Uninvolved role `worker` performs `send` in branch 1 and `recv` in branch 2
-- without notification; EPP rejects it with `none`, preventing non-deterministic drift!
def unmergeableChoiceChor : Chor :=
  .choice .browser .server 1
    (.comm .worker .store 10 .done)
    2
    (.comm .store .worker 20 .done)

theorem unmergeable_choice_rejected :
    epp unmergeableChoiceChor .worker = none ∧ projectNet unmergeableChoiceChor = none :=
  ⟨rfl, rfl⟩

-- Control 3 (Self-Send Choreography Rejected):
-- `comm server server 1 done` is rejected by `wfChor = false`, AND a hand-written
-- self-sending endpoint `server ↦ send server 1 end` is Deadlocked!
def selfSendChor : Chor :=
  .comm .server .server 1 .done

def selfSendNet : NetConfig
  | .server => .send .server 1 .pend
  | _ => .pend

theorem self_send_rejected :
    wfChor selfSendChor = false ∧ Deadlocked selfSendNet := by
  refine ⟨rfl, ?_, ?_⟩
  · intro hall; have hs := hall .server; cases hs
  · rintro ⟨ev, net', hstep⟩
    cases hstep with
    | @comm s r _ _ _ hne hs _ =>
      cases s with
      | server =>
        unfold selfSendNet at hs
        injection hs with hrEq _ _
        exact hne hrEq
      | browser => cases hs
      | worker => cases hs
      | store => cases hs
    | @choose1 d _ _ _ _ _ _ _ _ hd _ => cases d <;> cases hd
    | @choose2 d _ _ _ _ _ _ _ _ hd _ => cases d <;> cases hd
    | @localOp r _ _ hr => cases r <;> cases hr

-- Concrete security policy and tier capability masks for Controls 4, 5, 6.
-- Label 100 = serverSecret (secret, authoritative)
-- Label 1   = publicServerNotice (pub, authoritative)
-- Label 2   = clientInput (pub, untrusted)
-- Op 1 = uiRender, Op 2 = workerEval, Op 3 = dbWrite
def demoPolicy : LabelPolicy
  | 100 => ⟨.secret, .authoritative⟩
  | 1 => ⟨.pub, .authoritative⟩
  | 2 => ⟨.pub, .untrusted⟩
  | _ => ⟨.workerScoped, .verified⟩

def demoHostCaps : Role → CapMask
  | .browser => ⟨[1], false, false⟩
  | .worker => ⟨[1, 2], false, false⟩
  | .server => ⟨[1, 2, 3], false, false⟩
  | .store => ⟨[3], false, false⟩

-- Control 4 (Confidentiality Violation Caught by Placement Checker):
-- Sending `serverSecret` (label 100) from `server` to `browser` (`untrustedClient`)
-- is rejected (`false`), whereas sending `serverSecret` to `store` (`authoritativeServer`)
-- and sending public label 1 to `browser` are both accepted (`true`).
def secretLeakChor : Chor :=
  .comm .server .browser 100 .done

def safeServerToStoreChor : Chor :=
  .comm .server .store 100 .done

def safePublicToBrowserChor : Chor :=
  .comm .server .browser 1 .done

theorem secret_leak_rejected :
    checkPlacement demoPolicy demoHostCaps secretLeakChor = false ∧
    checkPlacement demoPolicy demoHostCaps safeServerToStoreChor = true ∧
    checkPlacement demoPolicy demoHostCaps safePublicToBrowserChor = true :=
  ⟨rfl, rfl, rfl⟩

-- Control 5 (Privilege Escalation on Untrusted Tier Rejected):
-- Placing `dbWrite` (op 3) on `browser` (which only holds `[1]`) is rejected by `checkPlacement`.
def privEscChor : Chor :=
  .localComp .browser 3 .done

def safeDbWriteChor : Chor :=
  .localComp .server 3 .done

theorem privilege_escalation_rejected :
    checkPlacement demoPolicy demoHostCaps privEscChor = false ∧
    checkPlacement demoPolicy demoHostCaps safeDbWriteChor = true :=
  ⟨rfl, rfl⟩

-- Control 6 (Integrity Forgery on Untrusted Tier Rejected):
-- `browser` (`untrusted`) attempting to send an `authoritative`-integrity label (label 1)
-- to `server` is rejected (`false`), while sending an `untrusted` input label (label 2) succeeds (`true`).
def integrityForgeryChor : Chor :=
  .comm .browser .server 1 .done

def safeClientInputChor : Chor :=
  .comm .browser .server 2 .done

theorem integrity_forgery_rejected :
    checkPlacement demoPolicy demoHostCaps integrityForgeryChor = false ∧
    checkPlacement demoPolicy demoHostCaps safeClientInputChor = true :=
  ⟨rfl, rfl⟩

-- Control 7 (Duplicate Choice Labels Rejected by Well-Formedness):
-- `choice browser server 7 done 7 done` cannot disambiguate branches and is rejected (`wfChor = false`).
def dupChoiceLabelChor : Chor :=
  .choice .browser .server 7 .done 7 .done

theorem duplicate_choice_label_rejected :
    wfChor dupChoiceLabelChor = false :=
  rfl

-- Control 8 (Same-Tier Secret Laundering Rejected by `checkPlaced`):
-- `server` holds `serverSecret` (label 100), tries to re-tag it as public (label 1) via a
-- same-tier pipe without `canDeclassify`, and then ship it to `browser` -> REJECTED!
def secretLaunderSameTier : PlacedExpr :=
  .pipe (.pipe (.leaf .server 3 100) .server 1 1) .browser 1 2

theorem secret_launder_same_tier_rejected :
    checkPlaced demoPolicy demoHostCaps secretLaunderSameTier = false :=
  rfl

-- Control 9 (Cross-Tier Secret Laundering Rejected by `checkPlaced`):
-- `server` sends `workerScoped` (label 50) to `worker`, which tries to re-tag it as public
-- (label 2) without `canDeclassify`, and ship it to `browser` -> REJECTED!
def secretLaunderCrossTier : PlacedExpr :=
  .pipe (.pipe (.leaf .server 3 50) .worker 2 2) .browser 1 2

theorem secret_launder_cross_tier_rejected :
    checkPlaced demoPolicy demoHostCaps secretLaunderCrossTier = false :=
  rfl

-- Control 10 (Untrusted Leaf Holding Secret/Authoritative Label Rejected):
-- `browser` (`untrustedClient`) cannot create a leaf tagged with `serverSecret` (label 100)!
def browserHoldsSecretLeaf : PlacedExpr :=
  .leaf .browser 1 100

theorem browser_secret_leaf_rejected :
    checkPlaced demoPolicy demoHostCaps browserHoldsSecretLeaf = false :=
  rfl

-- Control 11 (Implicit Integrity Endorsement Without `canEndorse` Rejected):
-- `browser` emits `untrusted` input (label 2); `server` (with `canEndorse = false`)
-- cannot silently upgrade it to `authoritative` (label 1)!
def implicitEndorsePipe : PlacedExpr :=
  .pipe (.leaf .browser 1 2) .server 3 1

theorem implicit_endorsement_rejected :
    checkPlaced demoPolicy demoHostCaps implicitEndorsePipe = false :=
  rfl

-- Positive End-to-End Witness (Non-Vacuity):
-- Realistic 3-tier Viaduct pipelines:
-- (a) untrusted browser input (label 2) -> server process (op 3, stays label 2) -> browser render (op 1, label 2)
-- (b) authoritative server secret (label 100) -> durable store write (op 3, stays label 100)
def demoPipeline : PlacedExpr :=
  .pipe (.pipe (.leaf .browser 1 2) .server 3 2) .browser 1 2

def demoSecretStorePipeline : PlacedExpr :=
  .pipe (.leaf .server 3 100) .store 3 100

theorem demo_pipeline_synthesizes_cleanly :
    checkPlaced demoPolicy demoHostCaps demoPipeline = true ∧
    wfChor (placeToChor demoPipeline .done) = true ∧
    checkPlacement demoPolicy demoHostCaps (placeToChor demoPipeline .done) = true ∧
    checkPlaced demoPolicy demoHostCaps demoSecretStorePipeline = true :=
  ⟨rfl, rfl, rfl, rfl⟩

-- Positive Adequacy Witness for `compileToCapTree`:
-- Compiled `Fiber.restrict` tree for `safeDbWriteChor` on `server` POSITIVELY contains
-- `TierCmd.execLocal 3` (refuting any vacuous `.ret ()` stub!) while blocking forbidden op `99`!
theorem compiled_tree_contains_allowed_op :
    let p : LocalProc := .doLocal 3 .pend
    let hchk : checkPlacement demoPolicy demoHostCaps safeDbWriteChor = true := rfl
    let hepp : epp safeDbWriteChor .server = some p := rfl
    let tree := Morphism.mapTree (subMorphism tierHostInterface (tierCapGuard (demoHostCaps .server)))
      (compileToCapTree (demoHostCaps .server) p
        (checkPlacement_implies_epp_opsAllowed demoPolicy demoHostCaps safeDbWriteChor .server p hchk hepp))
    usesCmd (TierCmd.execLocal 3) tree ∧ ¬usesCmd (TierCmd.execLocal 99) tree := by
  refine ⟨?_, ?_⟩
  · exact compileToCapTree_preserves_ops (demoHostCaps .server) (.doLocal 3 .pend)
      (checkPlacement_implies_epp_opsAllowed demoPolicy demoHostCaps safeDbWriteChor .server
        (.doLocal 3 .pend) rfl rfl)
      3 rfl
  · exact epp_compiled_blocks_forbidden_op demoPolicy demoHostCaps safeDbWriteChor .server
      (.doLocal 3 .pend) rfl rfl 99 rfl

end Controls

end Lion.KernelV2.Choreography
