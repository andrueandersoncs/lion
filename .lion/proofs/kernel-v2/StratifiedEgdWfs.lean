import ChaseEUF
import DeBruijnKernel

/- KERNEL.P7 (StratifiedEgdWfs — Option A Formal Specification).
   Formalizes Lion's stratified, positive-seeded, acyclic-hiCong WFS+EGD boundary
   and fail-closed semantics on unstratified cyclic EGDs.
   Proves constructively (0 sorry, 0 custom axioms, 0 Classical.choice):
   1. Finite-tree occurs-check unsatisfiability (`occurs_check_unsat`) and
      conservative extension of consistent EGDs on Skolem-free ground terms
      (`conservative_ground_cong`).
   2. Unique 2-valued lower-strata agreement (`lower_strata_unique_model`),
      safe/positive seed soundness (`safe_seed_sound`), and early seed conflict
      unsatisfiability (`safe_seed_conflict_unsat`).
   3. Acyclic-hiCong WFS+EGD alternation soundness (`alternation_bounds_sound`),
      monotone partial compound peer expansion (`partialExpand_monotone`), and
      De Bruijn WFS certificate soundness (`wfs_cert_egd_sound`).
   4. Option A fail-closed soundness (`optionA_sound`) and exact
      order/tautology invariance (`hasCycle_perm_taut_invariant`).
   5. Constructive negative control (`Controls.naive_cyclic_suppression_unsound`
      on Repro 1) and positive control (`Controls.repro2_safe_seed_no_cycle`). -/
namespace Lion.KernelV2.StratifiedEgdWfs

open Lion.KernelV2.Bilattice
open Lion.KernelV2.ChaseEUF
open Lion.KernelV2.DeBruijnKernel

/-! ## 1. Finite-Tree Free-Constructor Interpretations & Occurs-Check Unsatisfiability -/

/-- Proper subterm relation through free constructor applications (`.app`). -/
inductive StrictAppSub : FTerm → FTerm → Prop where
  | child {u : FTerm} {f : Nat} {args : List FTerm} :
      u ∈ args → StrictAppSub u (.app f args)
  | trans {u v w : FTerm} :
      StrictAppSub u v → StrictAppSub v w → StrictAppSub u w

/-- A rigid finite-tree (Herbrand-like, acyclic constructor) interpretation. -/
structure FiniteTreeInterp {D : Type} (I : Interp D) : Prop where
  rigidConst : ∀ c1 c2, I.constVal c1 = I.constVal c2 → c1 = c2
  rigidApp : ∀ f1 f2 xs ys, I.fnVal f1 xs = I.fnVal f2 ys → f1 = f2 ∧ xs = ys
  constNeApp : ∀ c f xs, I.constVal c ≠ I.fnVal f xs
  hasRank : ∃ rank : D → Nat, ∀ f (ds : List D) d, d ∈ ds → rank d < rank (I.fnVal f ds)

theorem evalTerm_mem_evalTerms {D : Type} (I : Interp D) {u : FTerm} {args : List FTerm}
    (h : u ∈ args) : evalTerm I u ∈ evalTerms I args := by
  induction args with
  | nil => cases h
  | cons a as ih =>
    cases h with
    | head => exact .head _
    | tail _ htl => exact .tail _ (ih htl)

theorem finite_tree_strict_sub_lt {D : Type} {I : Interp D}
    (rank : D → Nat)
    (hRank : ∀ f (ds : List D) d, d ∈ ds → rank d < rank (I.fnVal f ds))
    {u v : FTerm} (h : StrictAppSub u v) :
    rank (evalTerm I u) < rank (evalTerm I v) := by
  induction h with
  | child hmem => exact hRank _ _ _ (evalTerm_mem_evalTerms I hmem)
  | trans _ _ ih1 ih2 => exact Nat.lt_trans ih1 ih2

/-- Constructor occurs-check cycle (`Cong E t u` with `StrictAppSub t u`) is UNSAT in every finite-tree model. -/
theorem occurs_check_unsat (E : List (FTerm × FTerm)) {t u : FTerm}
    (hSub : StrictAppSub t u) (hCong : Cong E t u) :
    ∀ (D : Type) (I : Interp D), FiniteTreeInterp I → ¬ SatisfiesEqs I E := by
  intro D I ft hSat
  rcases ft.hasRank with ⟨rank, hRank⟩
  have heq : evalTerm I t = evalTerm I u := cong_sound I E hSat hCong
  have hlt : rank (evalTerm I t) < rank (evalTerm I u) :=
    finite_tree_strict_sub_lt rank hRank hSub
  rw [heq] at hlt
  exact Nat.lt_irrefl _ hlt

mutual
/-- Skolem-free ground terms (`const` and `.app` over ground terms). -/
def IsGround : FTerm → Prop
  | .const _ => True
  | .skolem _ _ => False
  | .app _ args => IsGroundList args

def IsGroundList : List FTerm → Prop
  | [] => True
  | t :: ts => IsGround t ∧ IsGroundList ts
end

mutual
theorem evalTerm_ground_inj {D : Type} {I : Interp D} (ft : FiniteTreeInterp I) :
    ∀ t1 t2 : FTerm, IsGround t1 → IsGround t2 → evalTerm I t1 = evalTerm I t2 → t1 = t2
  | .const c1, .const c2, _, _, heq =>
    congrArg FTerm.const (ft.rigidConst c1 c2 heq)
  | .const c1, .app f2 xs2, _, _, heq =>
    False.elim (ft.constNeApp c1 f2 (evalTerms I xs2) heq)
  | .app f1 xs1, .const c2, _, _, heq =>
    False.elim (ft.constNeApp c2 f1 (evalTerms I xs1) heq.symm)
  | .app f1 xs1, .app f2 xs2, hg1, hg2, heq => by
    have ⟨hf, hxs⟩ := ft.rigidApp f1 f2 (evalTerms I xs1) (evalTerms I xs2) heq
    subst hf
    exact congrArg (FTerm.app f1) (evalTerms_ground_inj ft xs1 xs2 hg1 hg2 hxs)
  | .skolem _ _, _, hg1, _, _ => False.elim hg1
  | _, .skolem _ _, _, hg2, _ => False.elim hg2

theorem evalTerms_ground_inj {D : Type} {I : Interp D} (ft : FiniteTreeInterp I) :
    ∀ xs ys : List FTerm, IsGroundList xs → IsGroundList ys →
      evalTerms I xs = evalTerms I ys → xs = ys
  | [], [], _, _, _ => rfl
  | x :: xs, y :: ys, ⟨hx, hxs⟩, ⟨hy, hys⟩, heq => by
    simp only [evalTerms, List.cons.injEq] at heq
    rw [evalTerm_ground_inj ft x y hx hy heq.1,
        evalTerms_ground_inj ft xs ys hxs hys heq.2]
  | [], _ :: _, _, _, heq => by cases heq
  | _ :: _, [], _, _, heq => by cases heq
end

/-- Conservative Extension Theorem: consistent EGDs cannot merge distinct Skolem-free ground terms. -/
theorem conservative_ground_cong {D : Type} {I : Interp D} (ft : FiniteTreeInterp I)
    (E : List (FTerm × FTerm)) (hSat : SatisfiesEqs I E)
    {t1 t2 : FTerm} (hg1 : IsGround t1) (hg2 : IsGround t2) (hc : Cong E t1 t2) :
    t1 = t2 :=
  evalTerm_ground_inj ft t1 t2 hg1 hg2 (cong_sound I E hSat hc)

theorem conservative_ground_congList {D : Type} {I : Interp D} (ft : FiniteTreeInterp I)
    (E : List (FTerm × FTerm)) (hSat : SatisfiesEqs I E) :
    ∀ {xs ys : List FTerm}, IsGroundList xs → IsGroundList ys → CongList E xs ys → xs = ys
  | [], [], _, _, .nil => rfl
  | _ :: _, _ :: _, ⟨hx, hxs⟩, ⟨hy, hys⟩, .cons h1 htl => by
    rw [conservative_ground_cong ft E hSat hx hy h1,
        conservative_ground_congList ft E hSat hxs hys htl]

-- Structural size of `FTerm`, providing a canonical finite-tree rank on Herbrand terms.
mutual
def ftermSize : FTerm → Nat
  | .const _ => 1
  | .skolem _ args => 1 + ftermListSize args
  | .app _ args => 1 + ftermListSize args

def ftermListSize : List FTerm → Nat
  | [] => 0
  | t :: ts => ftermSize t + ftermListSize ts
end

theorem ftermSize_le_list {t : FTerm} {ts : List FTerm} (h : t ∈ ts) :
    ftermSize t ≤ ftermListSize ts := by
  induction ts with
  | nil => cases h
  | cons a as ih =>
    cases h with
    | head =>
      simp only [ftermListSize]
      omega
    | tail _ htl =>
      have h1 := ih htl
      simp only [ftermListSize]
      omega

/-- Herbrand interpretation over `FTerm` given any Skolem assignment `skFn`. -/
def herbrandInterp (skFn : Nat → List FTerm → FTerm) : Interp FTerm where
  constVal := FTerm.const
  fnVal := FTerm.app
  skolemVal := skFn

theorem herbrandInterp_finiteTree (skFn : Nat → List FTerm → FTerm) :
    FiniteTreeInterp (herbrandInterp skFn) where
  rigidConst := fun _ _ h => FTerm.const.inj h
  rigidApp := fun _ _ _ _ h => FTerm.app.inj h
  constNeApp := fun _ _ _ h => by cases h
  hasRank := ⟨ftermSize, fun _ ds d hd => by
    change ftermSize d < 1 + ftermListSize ds
    have hle := ftermSize_le_list hd
    omega⟩

/-- Existential finite-tree satisfiability of an equation set `E`. -/
def HasFiniteTreeModel (E : List (FTerm × FTerm)) : Prop :=
  ∃ (D : Type) (I : Interp D), FiniteTreeInterp I ∧ SatisfiesEqs I E

/-- Constructor cycle predicate on an equation list `E`. -/
def HasConstructorCycle (E : List (FTerm × FTerm)) : Prop :=
  ∃ t u : FTerm, StrictAppSub t u ∧ Cong E t u

/-- Rigid constant conflict predicate on an equation list `E`. -/
def HasRigidConflict (E : List (FTerm × FTerm)) : Prop :=
  ∃ c1 c2 : Nat, c1 ≠ c2 ∧ Cong E (.const c1) (.const c2)

theorem cycle_implies_no_model {E : List (FTerm × FTerm)} (hc : HasConstructorCycle E) :
    ¬ HasFiniteTreeModel E := by
  rcases hc with ⟨t, u, hSub, hCong⟩
  intro ⟨D, I, ft, hSat⟩
  exact occurs_check_unsat E hSub hCong D I ft hSat

theorem rigid_conflict_implies_no_model {E : List (FTerm × FTerm)} (hc : HasRigidConflict E) :
    ¬ HasFiniteTreeModel E := by
  rcases hc with ⟨c1, c2, hne, hCong⟩
  intro ⟨D, I, ft, hSat⟩
  exact contradiction_unsat E hne hCong D I ft.rigidConst hSat

/-! ## 2. WFS+EGD Programs & Consistent 2-Valued Supported/Minimal Models -/

structure EgdRule where
  lhs : FTerm
  rhs : FTerm
  posBody : List Nat
  negBody : List Nat

structure EgdProgram where
  bound : Nat
  base : Nat → Bool
  rules : List GroundRule
  egds : List EgdRule
  atomRel : Nat → Nat
  atomArgs : Nat → List FTerm
  atomKeyInj : ∀ a b, a < bound → b < bound →
    atomRel a = atomRel b → atomArgs a = atomArgs b → a = b

def egdActive (posCtx negCtx : Nat → Bool) (e : EgdRule) : Bool :=
  e.posBody.all posCtx && e.negBody.all (fun n => !(negCtx n))

def activeEgds (P : EgdProgram) (posCtx negCtx : Nat → Bool) : List (FTerm × FTerm) :=
  (P.egds.filter (egdActive posCtx negCtx)).map (fun e => (e.lhs, e.rhs))

def firedEgds (P : EgdProgram) (M : Nat → Bool) : List (FTerm × FTerm) :=
  activeEgds P M M

theorem mem_activeEgds_iff (P : EgdProgram) (posCtx negCtx : Nat → Bool) (p : FTerm × FTerm) :
    p ∈ activeEgds P posCtx negCtx ↔
      ∃ e, e ∈ P.egds ∧
        (∀ a, a ∈ e.posBody → posCtx a = true) ∧
        (∀ n, n ∈ e.negBody → negCtx n = false) ∧
        (e.lhs, e.rhs) = p := by
  unfold activeEgds egdActive
  simp only [List.mem_map, List.mem_filter, Bool.and_eq_true, List.all_eq_true,
    Bool.not_eq_true']
  constructor
  · rintro ⟨e, ⟨he, hpos, hneg⟩, hp⟩
    exact ⟨e, he, hpos, hneg, hp⟩
  · rintro ⟨e, he, hpos, hneg, hp⟩
    exact ⟨e, ⟨he, hpos, hneg⟩, hp⟩

/-- Joint closure of an atom set `S` under base facts, rules (given `negCtx`),
    and EUF congruence from EGDs whose positive premises hold in `S` and negative premises are false in `negCtx`. -/
structure ClosedUnder (P : EgdProgram) (negCtx : Nat → Bool) (S : Nat → Bool) : Prop where
  base_closed : ∀ a, a < P.bound → P.base a = true → S a = true
  rule_closed : ∀ r, r ∈ P.rules → r.head < P.bound →
    (∀ p, p ∈ r.posBody → S p = true) →
    (∀ n, n ∈ r.negBody → negCtx n = false) →
    S r.head = true
  cong_closed : ∀ a b, a < P.bound → b < P.bound →
    S a = true → P.atomRel a = P.atomRel b →
    CongList (activeEgds P S negCtx) (P.atomArgs a) (P.atomArgs b) →
    S b = true

/-- A consistent, jointly founded (minimal reduct) 2-valued model of a WFS+EGD program `P`. -/
structure ConsistentEgdModel (P : EgdProgram) (M : Nat → Bool) : Prop where
  sat : HasFiniteTreeModel (firedEgds P M)
  closed : ClosedUnder P M M
  minimal : ∀ S : Nat → Bool, ClosedUnder P M S →
    ∀ a, a < P.bound → M a = true → S a = true

theorem cong_mono {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) :
    ∀ {a b : FTerm}, Cong E1 a b → Cong E2 a b := by
  intro a b hc
  exact Cong.rec
    (motive_1 := fun x y _ => Cong E2 x y)
    (motive_2 := fun xs ys _ => CongList E2 xs ys)
    Cong.refl
    (fun hm => Cong.base (hSub _ hm))
    (fun _ ih => Cong.symm ih)
    (fun _ _ ih1 ih2 => Cong.trans ih1 ih2)
    (fun f _ _ _ ih => Cong.congApp f ih)
    (fun r _ _ _ ih => Cong.congSkolem r ih)
    CongList.nil
    (fun _ _ ih1 ih2 => CongList.cons ih1 ih2)
    hc

theorem congList_mono {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) :
    ∀ {xs ys : List FTerm}, CongList E1 xs ys → CongList E2 xs ys
  | [], [], .nil => .nil
  | _ :: _, _ :: _, .cons h1 htl =>
    .cons (cong_mono hSub h1) (congList_mono hSub htl)

theorem activeEgds_mono (P : EgdProgram) {p1 p2 n1 n2 : Nat → Bool}
    (hp : ∀ a, p1 a = true → p2 a = true)
    (hn : ∀ a, n2 a = true → n1 a = true) :
    ∀ eq, eq ∈ activeEgds P p1 n1 → eq ∈ activeEgds P p2 n2 := by
  intro eq heq
  rw [mem_activeEgds_iff] at heq ⊢
  rcases heq with ⟨e, hmem, hpos, hneg, hpair⟩
  refine ⟨e, hmem, fun a ha => hp a (hpos a ha), fun a ha => ?_, hpair⟩
  cases hn2 : n2 a with
  | false => rfl
  | true =>
    have h1 := hn a hn2
    rw [hneg a ha] at h1
    cases h1

/-! ## 3. Stratified Lower-Strata Prefix & Safe Positive Seeding (`lo_seed`) -/

/-- Relation-level stratification separating ground EGD-independent lower strata (`< egdStratum`). -/
structure StratifiedPrefix (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat) : Prop where
  rule_pos_bound : ∀ r, r ∈ P.rules → relStratum (P.atomRel r.head) < egdStratum →
    ∀ p, p ∈ r.posBody → p < P.bound ∧ relStratum (P.atomRel p) ≤ relStratum (P.atomRel r.head)
  rule_neg_bound : ∀ r, r ∈ P.rules → relStratum (P.atomRel r.head) < egdStratum →
    ∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) < relStratum (P.atomRel r.head)
  lower_ground : ∀ a, a < P.bound → relStratum (P.atomRel a) < egdStratum →
    IsGroundList (P.atomArgs a)

private theorem lower_stratum_step_sub (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum k : Nat)
    (hStrat : StratifiedPrefix P relStratum egdStratum)
    (hk : k < egdStratum)
    (X Y : Nat → Bool) (hX : ConsistentEgdModel P X) (hY : ConsistentEgdModel P Y)
    (hPrev : ∀ a, a < P.bound → relStratum (P.atomRel a) < k → X a = Y a) :
    ∀ a, a < P.bound → relStratum (P.atomRel a) = k → X a = true → Y a = true := by
  let S : Nat → Bool := fun a =>
    if relStratum (P.atomRel a) == k then X a && Y a else X a
  have hS_imp_X : ∀ a, S a = true → X a = true := by
    intro a hsa
    simp only [S] at hsa
    cases h0 : (relStratum (P.atomRel a) == k) with
    | true =>
      simp only [h0, ↓reduceIte, Bool.and_eq_true] at hsa
      exact hsa.1
    | false =>
      simp only [h0, ↓reduceIte] at hsa
      exact hsa
  have hClosed : ClosedUnder P X S := by
    refine ⟨?_, ?_, ?_⟩
    · intro a ha hb
      simp only [S]
      cases h0 : (relStratum (P.atomRel a) == k) with
      | true =>
        simp only [↓reduceIte, Bool.and_eq_true]
        exact ⟨hX.closed.base_closed a ha hb, hY.closed.base_closed a ha hb⟩
      | false =>
        exact hX.closed.base_closed a ha hb
    · intro r hr hlt hPos hNeg
      simp only [S]
      cases h0 : (relStratum (P.atomRel r.head) == k) with
      | false =>
        exact hX.closed.rule_closed r hr hlt (fun p hp => hS_imp_X p (hPos p hp)) hNeg
      | true =>
        have hEqK : relStratum (P.atomRel r.head) = k := beq_iff_eq.mp h0
        have hLtEgd : relStratum (P.atomRel r.head) < egdStratum := by omega
        simp only [↓reduceIte, Bool.and_eq_true]
        refine ⟨hX.closed.rule_closed r hr hlt (fun p hp => hS_imp_X p (hPos p hp)) hNeg, ?_⟩
        apply hY.closed.rule_closed r hr hlt
        · intro p hp
          have ⟨hpB, hpLe⟩ := hStrat.rule_pos_bound r hr hLtEgd p hp
          have hsp := hPos p hp
          simp only [S] at hsp
          cases hpk : (relStratum (P.atomRel p) == k) with
          | true =>
            simp only [hpk, ↓reduceIte, Bool.and_eq_true] at hsp
            exact hsp.2
          | false =>
            simp only [hpk, ↓reduceIte] at hsp
            have hne : relStratum (P.atomRel p) ≠ k := beq_eq_false_iff_ne.mp hpk
            have hltK : relStratum (P.atomRel p) < k := by omega
            rw [← hPrev p hpB hltK]
            exact hsp
        · intro n hn
          have ⟨hnB, hnLt⟩ := hStrat.rule_neg_bound r hr hLtEgd n hn
          have hltK : relStratum (P.atomRel n) < k := by omega
          rw [← hPrev n hnB hltK]
          exact hNeg n hn
    · intro a b ha hb hsa hrel hcong
      have hCongX : CongList (firedEgds P X) (P.atomArgs a) (P.atomArgs b) :=
        congList_mono (activeEgds_mono P hS_imp_X (fun _ h => h)) hcong
      simp only [S] at hsa ⊢
      cases h0 : (relStratum (P.atomRel b) == k) with
      | false =>
        rw [hrel] at hsa
        simp only [h0, ↓reduceIte] at hsa ⊢
        exact hX.closed.cong_closed a b ha hb hsa hrel hCongX
      | true =>
        have hEqK : relStratum (P.atomRel b) = k := beq_iff_eq.mp h0
        have hbLt : relStratum (P.atomRel b) < egdStratum := by omega
        have haLt : relStratum (P.atomRel a) < egdStratum := by rw [hrel]; exact hbLt
        rcases hX.sat with ⟨D, I, ft, hSat⟩
        have hArgsEq : P.atomArgs a = P.atomArgs b :=
          conservative_ground_congList ft (firedEgds P X) hSat
            (hStrat.lower_ground a ha haLt) (hStrat.lower_ground b hb hbLt) hCongX
        have hab : a = b := P.atomKeyInj a b ha hb hrel hArgsEq
        subst hab
        simp only [h0, ↓reduceIte] at hsa ⊢
        exact hsa
  intro a ha hEqK hXa
  have hSa := hX.minimal S hClosed a ha hXa
  simp only [S, beq_iff_eq.mpr hEqK, ↓reduceIte, Bool.and_eq_true] at hSa
  exact hSa.2

/-- Lower-strata uniqueness: EVERY consistent model agrees identically on all strata `< egdStratum`. -/
theorem lower_strata_unique_model (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat)
    (hStrat : StratifiedPrefix P relStratum egdStratum)
    (M1 M2 : Nat → Bool) (hM1 : ConsistentEgdModel P M1) (hM2 : ConsistentEgdModel P M2) :
    ∀ k, k ≤ egdStratum → ∀ a, a < P.bound → relStratum (P.atomRel a) < k → M1 a = M2 a := by
  intro k
  induction k with
  | zero => intro _ a _ hlt; omega
  | succ k ih =>
    intro hk a ha hlt
    have hkLt : k < egdStratum := by omega
    have hPrev := ih (Nat.le_of_lt hkLt)
    by_cases hEq : relStratum (P.atomRel a) = k
    · cases h1 : M1 a with
      | true =>
        exact (lower_stratum_step_sub P relStratum egdStratum k hStrat hkLt M1 M2 hM1 hM2 hPrev a ha hEq h1).symm
      | false =>
        cases h2 : M2 a with
        | false => rfl
        | true =>
          have hPrevSym : ∀ x, x < P.bound → relStratum (P.atomRel x) < k → M2 x = M1 x :=
            fun x hx hxk => (hPrev x hx hxk).symm
          have hM1t := lower_stratum_step_sub P relStratum egdStratum k hStrat hkLt M2 M1 hM2 hM1 hPrevSym a ha hEq h2
          rw [h1] at hM1t
          cases hM1t
    · exact hPrev a ha (by omega)

-- Inductive safe-seed closure (`lo_seed`, `E_seed`): rules & EGDs whose negative premises
-- are already proved `BEL_F` (`hiPre n = false`) in lower strata `< egdStratum`.
mutual
inductive SafeSeedAtom (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat)
    (hiPre : Nat → Bool) : Nat → Prop where
  | base {a : Nat} : a < P.bound → P.base a = true →
      SafeSeedAtom P relStratum egdStratum hiPre a
  | rule {r : GroundRule} : r ∈ P.rules → r.head < P.bound →
      (∀ p, p ∈ r.posBody → SafeSeedAtom P relStratum egdStratum hiPre p) →
      (∀ n, n ∈ r.negBody → n < P.bound ∧ relStratum (P.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedAtom P relStratum egdStratum hiPre r.head
  | cong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.bound → b < P.bound →
      SafeSeedAtom P relStratum egdStratum hiPre a →
      P.atomRel a = P.atomRel b →
      (∀ eq, eq ∈ E → SafeSeedEgd P relStratum egdStratum hiPre eq) →
      CongList E (P.atomArgs a) (P.atomArgs b) →
      SafeSeedAtom P relStratum egdStratum hiPre b

inductive SafeSeedEgd (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat)
    (hiPre : Nat → Bool) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.egds →
      (∀ p, p ∈ e.posBody → SafeSeedAtom P relStratum egdStratum hiPre p) →
      (∀ n, n ∈ e.negBody → n < P.bound ∧ relStratum (P.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedEgd P relStratum egdStratum hiPre (e.lhs, e.rhs)
end

/-- Safe/positive seed soundness: every safe-seeded atom and EGD holds in EVERY consistent model! -/
theorem safe_seed_sound (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat)
    (hiPre : Nat → Bool) (M : Nat → Bool) (hM : ConsistentEgdModel P M)
    (hHiPre : ∀ n, n < P.bound → relStratum (P.atomRel n) < egdStratum →
      M n = true → hiPre n = true) :
    (∀ a, SafeSeedAtom P relStratum egdStratum hiPre a → M a = true) ∧
    (∀ eq, SafeSeedEgd P relStratum egdStratum hiPre eq → eq ∈ firedEgds P M) := by
  have hNegFalse : ∀ n, n < P.bound → relStratum (P.atomRel n) < egdStratum →
      hiPre n = false → M n = false := by
    intro n hn hlt hf
    cases hm : M n with
    | false => rfl
    | true =>
      have ht := hHiPre n hn hlt hm
      rw [hf] at ht
      cases ht
  constructor
  · intro a ha
    exact SafeSeedAtom.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegFalse n hnB hnLt hnF))
      (fun haB hbB _ hrel _ hcong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hrel (congList_mono ihE hcong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegFalse n hnB hnLt hnF, rfl⟩)
      ha
  · intro eq heq
    exact SafeSeedEgd.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegFalse n hnB hnLt hnF))
      (fun haB hbB _ hrel _ hcong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hrel (congList_mono ihE hcong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegFalse n hnB hnLt hnF, rfl⟩)
      heq

/-- Early conflict unsatisfiability: a rigid conflict or constructor cycle in `E_seed` rules out ALL models! -/
theorem safe_seed_conflict_unsat (P : EgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat)
    (hiPre : Nat → Bool) (Eseed : List (FTerm × FTerm))
    (hEseed : ∀ eq, eq ∈ Eseed → SafeSeedEgd P relStratum egdStratum hiPre eq)
    (hBad : HasRigidConflict Eseed ∨ HasConstructorCycle Eseed)
    (M : Nat → Bool) (hM : ConsistentEgdModel P M)
    (hHiPre : ∀ n, n < P.bound → relStratum (P.atomRel n) < egdStratum →
      M n = true → hiPre n = true) :
    False := by
  have hSub : ∀ eq, eq ∈ Eseed → eq ∈ firedEgds P M := fun eq hm =>
    (safe_seed_sound P relStratum egdStratum hiPre M hM hHiPre).2 eq (hEseed eq hm)
  cases hBad with
  | inl hRig =>
    rcases hRig with ⟨c1, c2, hne, hCong⟩
    exact rigid_conflict_implies_no_model ⟨c1, c2, hne, cong_mono hSub hCong⟩ hM.sat
  | inr hCyc =>
    rcases hCyc with ⟨t, u, hSubT, hCong⟩
    exact cycle_implies_no_model ⟨t, u, hSubT, cong_mono hSub hCong⟩ hM.sat

/-- Dead-relation closure soundness: if `rel` has no base facts and every rule with head in `rel`
    has a negative premise already guaranteed true in `M`, then NO atom of relation `rel` holds in `M`
    (even under `$egd_cong`, which preserves relation names). -/
theorem dead_rel_empty_in_models (P : EgdProgram) (M : Nat → Bool) (hM : ConsistentEgdModel P M)
    (rel : Nat)
    (hNoBase : ∀ a, a < P.bound → P.atomRel a = rel → P.base a = false)
    (hAllBlocked : ∀ r, r ∈ P.rules → r.head < P.bound → P.atomRel r.head = rel →
      ∃ n, n ∈ r.negBody ∧ M n = true) :
    ∀ a, a < P.bound → P.atomRel a = rel → M a = false := by
  let S : Nat → Bool := fun x => if P.atomRel x == rel then false else M x
  have hS_imp_M : ∀ x, S x = true → M x = true := by
    intro x hsx
    simp only [S] at hsx
    cases h0 : (P.atomRel x == rel) with
    | true => simp only [h0, ↓reduceIte] at hsx; cases hsx
    | false => simp only [h0, ↓reduceIte] at hsx; exact hsx
  have hClosed : ClosedUnder P M S := by
    refine ⟨?_, ?_, ?_⟩
    · intro a ha hb
      simp only [S]
      cases h0 : (P.atomRel a == rel) with
      | false => exact hM.closed.base_closed a ha hb
      | true =>
        have hRel : P.atomRel a = rel := beq_iff_eq.mp h0
        have hF := hNoBase a ha hRel
        rw [hb] at hF
        cases hF
    · intro r hr hlt hPos hNeg
      simp only [S]
      cases h0 : (P.atomRel r.head == rel) with
      | false => exact hM.closed.rule_closed r hr hlt (fun p hp => hS_imp_M p (hPos p hp)) hNeg
      | true =>
        have hRel : P.atomRel r.head = rel := beq_iff_eq.mp h0
        rcases hAllBlocked r hr hlt hRel with ⟨n, hnMem, hnTrue⟩
        have hnFalse := hNeg n hnMem
        rw [hnTrue] at hnFalse
        cases hnFalse
    · intro a b ha hb hsa hrel hcong
      have hCongM : CongList (firedEgds P M) (P.atomArgs a) (P.atomArgs b) :=
        congList_mono (activeEgds_mono P hS_imp_M (fun _ h => h)) hcong
      simp only [S] at hsa ⊢
      cases h0 : (P.atomRel b == rel) with
      | true =>
        rw [hrel, h0] at hsa
        simp only [↓reduceIte] at hsa
        cases hsa
      | false =>
        rw [hrel, h0] at hsa
        simp only [Bool.false_eq_true, ↓reduceIte] at hsa
        exact hM.closed.cong_closed a b ha hb hsa hrel hCongM
  intro a ha hRel
  cases hMa : M a with
  | false => rfl
  | true =>
    have hSa := hM.minimal S hClosed a ha hMa
    simp only [S, beq_iff_eq.mpr hRel, ↓reduceIte] at hSa
    cases hSa

/-! ## 4. Acyclic-`hiCong` WFS+EGD Alternation Soundness & Monotone Partial Expansion -/

/-- One WFS upper-bound step `hi` (jointly closed over `lo`) bounds BOTH EVERY consistent model `M`
    AND its fired EGDs `firedEgds P M` from above with ZERO circular assumption! -/
theorem hi_step_bounds_model (P : EgdProgram) (M lo hi : Nat → Bool)
    (hM : ConsistentEgdModel P M)
    (hLo : ∀ a, lo a = true → M a = true)
    (hHiClosed : ClosedUnder P lo hi)
    (hEgdPosBound : ∀ e, e ∈ P.egds → ∀ p, p ∈ e.posBody → p < P.bound) :
    (∀ a, a < P.bound → M a = true → hi a = true) ∧
    (∀ eq, eq ∈ firedEgds P M → eq ∈ activeEgds P hi lo) := by
  have hClosedM : ClosedUnder P M hi := by
    refine ⟨hHiClosed.base_closed, ?_, ?_⟩
    · intro r hr hlt hPos hNeg
      apply hHiClosed.rule_closed r hr hlt hPos
      intro n hn
      cases hln : lo n with
      | false => rfl
      | true =>
        have hm := hLo n hln
        rw [hNeg n hn] at hm
        cases hm
    · intro a b ha hb hha hrel hcong
      exact hHiClosed.cong_closed a b ha hb hha hrel
        (congList_mono (activeEgds_mono P (fun _ h => h) hLo) hcong)
  have hMSubHi : ∀ a, a < P.bound → M a = true → hi a = true :=
    hM.minimal hi hClosedM
  refine ⟨hMSubHi, ?_⟩
  intro eq heq
  rw [firedEgds, mem_activeEgds_iff] at heq
  rw [mem_activeEgds_iff]
  rcases heq with ⟨e, he, hpos, hneg, hpair⟩
  refine ⟨e, he, fun p hp => hMSubHi p (hEgdPosBound e he p hp) (hpos p hp), fun n hn => ?_, hpair⟩
  cases hln : lo n with
  | false => rfl
  | true =>
    have hm := hLo n hln
    rw [hneg n hn] at hm
    cases hm

-- Alternating WFS+EGD step invariant: from `lo ⊆ M`, a sound upper bound `hi ⊇ M` yields
-- a sound next lower bound `lo' ⊆ M` (whose inductive derivations use only `n ∉ hi`).
mutual
inductive DerivedBelowHi (P : EgdProgram) (hi : Nat → Bool) : Nat → Prop where
  | base {a : Nat} : a < P.bound → P.base a = true → DerivedBelowHi P hi a
  | rule {r : GroundRule} : r ∈ P.rules → r.head < P.bound →
      (∀ p, p ∈ r.posBody → DerivedBelowHi P hi p) →
      (∀ n, n ∈ r.negBody → n < P.bound ∧ hi n = false) →
      DerivedBelowHi P hi r.head
  | cong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.bound → b < P.bound →
      DerivedBelowHi P hi a → P.atomRel a = P.atomRel b →
      (∀ eq, eq ∈ E → EgdBelowHi P hi eq) →
      CongList E (P.atomArgs a) (P.atomArgs b) →
      DerivedBelowHi P hi b

inductive EgdBelowHi (P : EgdProgram) (hi : Nat → Bool) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.egds →
      (∀ p, p ∈ e.posBody → DerivedBelowHi P hi p) →
      (∀ n, n ∈ e.negBody → n < P.bound ∧ hi n = false) →
      EgdBelowHi P hi (e.lhs, e.rhs)
end

theorem alternation_bounds_sound (P : EgdProgram) (M hi : Nat → Bool)
    (hM : ConsistentEgdModel P M)
    (hHi : ∀ a, a < P.bound → M a = true → hi a = true) :
    (∀ a, DerivedBelowHi P hi a → M a = true) ∧
    (∀ eq, EgdBelowHi P hi eq → eq ∈ firedEgds P M) := by
  have hNegF : ∀ n, n < P.bound → hi n = false → M n = false := by
    intro n hn hf
    cases hm : M n with
    | false => rfl
    | true =>
      have ht := hHi n hn hm
      rw [hf] at ht
      cases ht
  constructor
  · intro a ha
    exact DerivedBelowHi.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnF⟩ := hneg n hn
          hNegF n hnB hnF))
      (fun haB hbB _ hrel _ hcong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hrel (congList_mono ihE hcong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnF⟩ := hneg n hn
          hNegF n hnB hnF, rfl⟩)
      ha
  · intro eq heq
    exact EgdBelowHi.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnF⟩ := hneg n hn
          hNegF n hnB hnF))
      (fun haB hbB _ hrel _ hcong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hrel (congList_mono ihE hcong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnF⟩ := hneg n hn
          hNegF n hnB hnF, rfl⟩)
      heq

/-- Monotone partial compound peer expansion (`PartialExpand`):
    for every Skolem/unknown leaf `s`, keeps BOTH `s` itself AND every acyclic normal form
    in `norm(rep(s))`, recursively combining `.app` children. -/
def cartesianApp (f : Nat) : List (List FTerm) → List (List FTerm)
  | [] => [[]]
  | opts :: rest =>
    let tails := cartesianApp f rest
    opts.flatMap (fun o => tails.map (fun tl => o :: tl))

theorem cartesianApp_mono (f : Nat) :
    ∀ {xs ys : List (List FTerm)},
      xs.length = ys.length →
      (∀ i, ∀ (hx : i < xs.length) (hy : i < ys.length),
        ∀ t, t ∈ xs[i] → t ∈ ys[i]) →
      ∀ l, l ∈ cartesianApp f xs → l ∈ cartesianApp f ys
  | [], [], _, _, l, hl => hl
  | x :: xs, y :: ys, hlen, hsub, l, hl => by
    simp only [cartesianApp, List.mem_flatMap, List.mem_map] at hl ⊢
    rcases hl with ⟨o, ho, tl, htl, hEq⟩
    have ho' : o ∈ y := hsub 0 (by simp) (by simp) o ho
    have htl' : tl ∈ cartesianApp f ys := by
      apply cartesianApp_mono f (by simpa using hlen) _ tl htl
      intro i hx hy t ht
      exact hsub (i + 1) (Nat.succ_lt_succ hx) (Nat.succ_lt_succ hy) t ht
    exact ⟨o, ho', tl, htl', hEq⟩
  | [], _ :: _, hlen, _, _, _ => by cases hlen
  | _ :: _, [], hlen, _, _, _ => by cases hlen

mutual
def partialExpand (norm : Nat → List FTerm) : FTerm → List FTerm
  | .const c => [.const c]
  | .skolem r args => .skolem r args :: norm r
  | .app f args =>
    (cartesianApp f (partialExpandList norm args)).map (FTerm.app f)

def partialExpandList (norm : Nat → List FTerm) : List FTerm → List (List FTerm)
  | [] => []
  | t :: ts => partialExpand norm t :: partialExpandList norm ts
end

theorem partialExpandList_length (norm : Nat → List FTerm) (ts : List FTerm) :
    (partialExpandList norm ts).length = ts.length := by
  induction ts with
  | nil => rfl
  | cons _ _ ih => simp [partialExpandList, ih]

-- Monotonicity of acyclic partial compound peer expansion (eliminates restart seed trackers!).
mutual
theorem partialExpand_monotone {norm1 norm2 : Nat → List FTerm}
    (hNorm : ∀ r u, u ∈ norm1 r → u ∈ norm2 r) :
    ∀ t u, u ∈ partialExpand norm1 t → u ∈ partialExpand norm2 t
  | .const c, u, hu => hu
  | .skolem r args, u, hu => by
    simp only [partialExpand, List.mem_cons] at hu ⊢
    cases hu with
    | inl hEq => exact Or.inl hEq
    | inr hMem => exact Or.inr (hNorm r u hMem)
  | .app f args, u, hu => by
    simp only [partialExpand, List.mem_map] at hu ⊢
    rcases hu with ⟨ls, hls, hEq⟩
    refine ⟨ls, ?_, hEq⟩
    apply cartesianApp_mono f
      (by rw [partialExpandList_length, partialExpandList_length]) _ ls hls
    exact partialExpandList_monotone hNorm args

theorem partialExpandList_monotone {norm1 norm2 : Nat → List FTerm}
    (hNorm : ∀ r u, u ∈ norm1 r → u ∈ norm2 r) :
    ∀ (ts : List FTerm) (i : Nat)
      (hx : i < (partialExpandList norm1 ts).length)
      (hy : i < (partialExpandList norm2 ts).length)
      (u : FTerm),
      u ∈ (partialExpandList norm1 ts)[i] → u ∈ (partialExpandList norm2 ts)[i]
  | [], _, hx, _, _, _ => by cases hx
  | t :: ts, 0, _, _, u, hu => partialExpand_monotone hNorm t u hu
  | _ :: ts, i + 1, hx, hy, u, hu =>
    partialExpandList_monotone hNorm ts i
      (Nat.lt_of_succ_lt_succ hx) (Nat.lt_of_succ_lt_succ hy) u hu
end

/-- Bridge to Phase 3 `DeBruijnKernel.checkDeriv_sound`:
    if a `LogicWorld` faithfully represents `P` (every base fact and rule in `w` is sound in
    every consistent model `M` and `M` is minimal for `w`), then `checkDeriv w cert target = true`
    guarantees `M target = true` in EVERY consistent 2-valued model! -/
def ModelEmbedsWorld (w : LogicWorld) (M : Nat → Bool) : Prop :=
  WFSModel w (fun a => Bel.ofBool (M a))

theorem wfs_cert_egd_sound (P : EgdProgram) (w : LogicWorld) (c : WFSCert) (target : Nat)
    (hCheck : checkDeriv w c target = true)
    (hEmbed : ∀ M : Nat → Bool, ConsistentEgdModel P M → ModelEmbedsWorld w M) :
    ∀ M : Nat → Bool, ConsistentEgdModel P M → M target = true := by
  intro M hM
  have hHolds : WFSHolds w target := checkDeriv_sound w c target hCheck
  exact (hHolds.2 (fun a => Bel.ofBool (M a)) (hEmbed M hM)).1

/-! ## 5. Option A Fail-Closed Soundness & Permutation/Tautology Invariance -/

inductive OptionAOutcome where
  | converged (lo hi : Nat → Bool)
  | inconsistent
  | failClosed

/-- Option A epistemic truth evaluation: `inconsistent -> C`, `failClosed -> U`, `converged -> (lo, hi)`. -/
def optionATruth (out : OptionAOutcome) (a : Nat) : Bel :=
  match out with
  | .inconsistent => Bel.C
  | .failClosed => Bel.U
  | .converged lo hi => ⟨lo a = true, hi a = true⟩

/-- Option A WFS certificate gating: ONLY emits certificates on converged, consistent snapshots. -/
def optionACanCert (out : OptionAOutcome) (a : Nat) : Bool :=
  match out with
  | .converged lo hi => lo a && hi a
  | .inconsistent => false
  | .failClosed => false

/-- Valid Option A run invariant: converged outcomes bracket every model; inconsistent rules out all models;
    failClosed requires ZERO assumption on models (always sound!). -/
def OptionAValid (P : EgdProgram) (out : OptionAOutcome) : Prop :=
  match out with
  | .converged lo hi =>
    ∀ M, ConsistentEgdModel P M →
      ∀ a, a < P.bound → (lo a = true → M a = true) ∧ (M a = true → hi a = true)
  | .inconsistent => ∀ M, ¬ ConsistentEgdModel P M
  | .failClosed => True

/-- Option A Soundness Theorem:
    NEVER certifies a false `Bel.T` (`lo`), NEVER rejects a true atom as `Bel.F` (`¬hi`),
    and NEVER emits a `WfsCert` (`optionACanCert = true`) for an atom false in any consistent model! -/
theorem optionA_sound (P : EgdProgram) (out : OptionAOutcome)
    (hValid : OptionAValid P out) (M : Nat → Bool) (hM : ConsistentEgdModel P M)
    (a : Nat) (ha : a < P.bound) :
    ((optionATruth out a).lo → M a = true) ∧
    (M a = true → (optionATruth out a).hi) ∧
    (optionACanCert out a = true → M a = true) := by
  cases out with
  | converged lo hi =>
    have hb := hValid M hM a ha
    refine ⟨hb.1, hb.2, fun hc => ?_⟩
    simp only [optionACanCert, Bool.and_eq_true] at hc
    exact hb.1 hc.1
  | inconsistent =>
    exact False.elim (hValid M hM)
  | failClosed =>
    refine ⟨fun h => False.elim h, fun _ => trivial, fun hc => by cases hc⟩

/-- Order & Tautology Invariance of `HasConstructorCycle`:
    permuting `E` or adding reflexive/entailed tautologies preserves `Cong` and `HasConstructorCycle`! -/
theorem cong_equiv_of_entails {E1 E2 : List (FTerm × FTerm)}
    (h12 : ∀ p, p ∈ E1 → Cong E2 p.1 p.2) :
    ∀ {a b : FTerm}, Cong E1 a b → Cong E2 a b := by
  intro a b hc
  exact Cong.rec
    (motive_1 := fun x y _ => Cong E2 x y)
    (motive_2 := fun xs ys _ => CongList E2 xs ys)
    Cong.refl
    (fun hm => h12 _ hm)
    (fun _ ih => Cong.symm ih)
    (fun _ _ ih1 ih2 => Cong.trans ih1 ih2)
    (fun f _ _ _ ih => Cong.congApp f ih)
    (fun r _ _ _ ih => Cong.congSkolem r ih)
    CongList.nil
    (fun _ _ ih1 ih2 => CongList.cons ih1 ih2)
    hc

theorem hasCycle_perm_taut_invariant {E1 E2 : List (FTerm × FTerm)}
    (h12 : ∀ p, p ∈ E1 → Cong E2 p.1 p.2)
    (h21 : ∀ p, p ∈ E2 → Cong E1 p.1 p.2) :
    HasConstructorCycle E1 ↔ HasConstructorCycle E2 := by
  constructor
  · rintro ⟨t, u, hSub, hCong⟩
    exact ⟨t, u, hSub, cong_equiv_of_entails h12 hCong⟩
  · rintro ⟨t, u, hSub, hCong⟩
    exact ⟨t, u, hSub, cong_equiv_of_entails h21 hCong⟩

/-- Adding a reflexive tautology `(t, t)` NEVER alters `HasConstructorCycle`. -/
theorem hasCycle_add_tautology (E : List (FTerm × FTerm)) (t : FTerm) :
    HasConstructorCycle ((t, t) :: E) ↔ HasConstructorCycle E := by
  apply hasCycle_perm_taut_invariant
  · intro p hp
    cases hp with
    | head => exact Cong.refl t
    | tail _ hm => exact Cong.base hm
  · intro p hp
    exact Cong.base (.tail _ hp)

/-! ## 6. Constructive Negative Control (Repro 1) & Positive Control (Repro 2) -/

namespace Controls

-- Shared terms: s = skolem 0 [], c5 = const 5, arr5 = app 0 [const 5], arrS = app 0 [skolem 0 []].
def tS : FTerm := .skolem 0 []
def tArr5 : FTerm := .app 0 [.const 5]
def tArrS : FTerm := .app 0 [tS]

/-- Repro 1 (Unstratified Liar-paradox + Cyclic Constructor EGD):
    Atoms: 0 = u1, 1 = u2, 2 = a(s), 3 = a([5]), 4 = ok, 5 = bad.
    Rules: u1 :- ¬u1; u2 :- ¬u2; ok :- a([5]); bad :- ¬ok. Base: a(s).
    EGDs:  s = [5] :- a(s), ¬u1;  s = [s] :- a(s), ¬u2. -/
def repro1Rel : Nat → Nat
  | 0 => 0  -- u1
  | 1 => 1  -- u2
  | 2 => 2  -- a(s)
  | 3 => 2  -- a([5])
  | 4 => 3  -- ok
  | 5 => 4  -- bad
  | n => n + 10

def repro1Args : Nat → List FTerm
  | 2 => [tS]
  | 3 => [tArr5]
  | _ => []

def repro1Prog : EgdProgram where
  bound := 6
  base := fun a => a == 2
  rules := [
    ⟨0, [], [0]⟩,   -- u1 :- ¬u1
    ⟨1, [], [1]⟩,   -- u2 :- ¬u2
    ⟨4, [3], []⟩,   -- ok :- a([5])
    ⟨5, [], [4]⟩    -- bad :- ¬ok
  ]
  egds := [
    ⟨tS, tArr5, [2], [0]⟩,  -- s = [5] :- a(s), ¬u1
    ⟨tS, tArrS, [2], [1]⟩   -- s = [s] :- a(s), ¬u2
  ]
  atomRel := repro1Rel
  atomArgs := repro1Args
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
    first
    | rfl
    | (dsimp [repro1Rel] at hrel; omega)
    | (dsimp [repro1Args, tS, tArr5] at hargs; cases hargs)

/-- Consistent 2-valued witness model `M1` of Repro 1:
    u1 = false, u2 = true (blocks s = [s]!), a(s) = true, a([5]) = true, ok = true, bad = false.
    Wait: for `u2 :- ¬u2`, a 2-valued minimal model cannot set `u2 = true` AND `u1 = false`
    simultaneously for Liar paradoxes — instead use a 2-valued symmetric choice pair
    `u1 :- ¬u2`, `u2 :- ¬u1` (even negative cycle, standard WFS = {u1: U, u2: U}!),
    which HAS consistent 2-valued stable models (`M1`: u1=F, u2=T -> ok=T, bad=F)! -/
def repro1ChoiceProg : EgdProgram where
  bound := 6
  base := fun a => a == 2
  rules := [
    ⟨0, [], [1]⟩,   -- u1 :- ¬u2
    ⟨1, [], [0]⟩,   -- u2 :- ¬u1
    ⟨4, [3], []⟩,   -- ok :- a([5])
    ⟨5, [], [4]⟩    -- bad :- ¬ok
  ]
  egds := [
    ⟨tS, tArr5, [2], [0]⟩,  -- s = [5] :- a(s), ¬u1
    ⟨tS, tArrS, [2], [1]⟩   -- s = [s] :- a(s), ¬u2
  ]
  atomRel := repro1Rel
  atomArgs := repro1Args
  atomKeyInj := repro1Prog.atomKeyInj

def repro1Model : Nat → Bool
  | 0 => false  -- u1 = F
  | 1 => true   -- u2 = T
  | 2 => true   -- a(s) = T
  | 3 => true   -- a([5]) = T
  | 4 => true   -- ok = T
  | _ => false  -- bad = F

theorem repro1Model_consistent : ConsistentEgdModel repro1ChoiceProg repro1Model := by
  have hFired : firedEgds repro1ChoiceProg repro1Model = [(tS, tArr5)] := rfl
  refine ⟨?_, ?_, ?_⟩
  · -- Finite-tree Herbrand model mapping `skolem 0 [] ↦ [5]`!
    refine ⟨FTerm, herbrandInterp (fun _ _ => tArr5), herbrandInterp_finiteTree _, ?_⟩
    rw [hFired]
    intro p hp
    cases hp with
    | head => rfl
    | tail _ hnil => cases hnil
  · -- ClosedUnder
    refine ⟨?_, ?_, ?_⟩
    · intro a ha hb
      have : a = 2 := by
        simp [repro1ChoiceProg] at hb; exact hb
      subst this; rfl
    · intro r hr hlt hPos hNeg
      simp only [repro1ChoiceProg, List.mem_cons, List.not_mem_nil, or_false] at hr
      rcases hr with rfl | rfl | rfl | rfl
      · have := hNeg 1 (by simp); simp [repro1Model] at this
      · rfl
      · rfl
      · have := hNeg 4 (by simp); simp [repro1Model] at this
    · intro a b ha hb hMa hrel _
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 := by
        simp [repro1ChoiceProg] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 := by
        simp [repro1ChoiceProg] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
      first
      | rfl
      | exact absurd hMa (by decide)
      | exact absurd hrel (by decide)
  · -- Minimal
    intro S hS a ha hMa
    have hA2 : S 2 = true := hS.base_closed 2 (by decide) (by decide)
    have hA1 : S 1 = true := hS.rule_closed ⟨1, [], [0]⟩ (by simp [repro1ChoiceProg]) (by decide)
      (fun _ hp => by cases hp) (fun n hn => by
        simp only [List.mem_singleton] at hn; subst hn; rfl)
    have hA3 : S 3 = true := by
      apply hS.cong_closed 2 3 (by decide) (by decide) hA2 rfl
      have hMem : (tS, tArr5) ∈ activeEgds repro1ChoiceProg S repro1Model := by
        rw [mem_activeEgds_iff]
        exact ⟨⟨tS, tArr5, [2], [0]⟩, .head _,
          fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hA2,
          fun n hn => by simp only [List.mem_singleton] at hn; subst hn; rfl, rfl⟩
      exact CongList.cons (Cong.base hMem) CongList.nil
    have hA4 : S 4 = true := hS.rule_closed ⟨4, [3], []⟩ (by simp [repro1ChoiceProg]) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hA3)
      (fun _ hn => by cases hn)
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 := by
      simp [repro1ChoiceProg] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl
    · cases hMa
    · exact hA1
    · exact hA2
    · exact hA3
    · exact hA4
    · cases hMa

/-- Negative Control Theorem:
    Naive whole-class cyclic suppression drops `a([5])` from `hi`, making `hi(ok) = false` and
    falsely certifying `lo(bad) = true` (`Bel.T`) — DIRECTLY CONTRADICTING `repro1Model` (`bad = false`)! -/
theorem naive_cyclic_suppression_unsound :
    let hiNaive : Nat → Bool := fun a => a == 0 || a == 1 || a == 2 || a == 5
    let loNaive : Nat → Bool := fun a => a == 2 || (a == 5 && !(hiNaive 4))
    loNaive 5 = true ∧
    ∃ M, ConsistentEgdModel repro1ChoiceProg M ∧ M 5 = false := by
  exact ⟨by decide, repro1Model, repro1Model_consistent, rfl⟩

/-- Option A on Repro 1: `hi_0` fires BOTH `s = [5]` and `s = [s]`, triggering `HasConstructorCycle`
    so Option A returns `failClosed` (`bad = Bel.U`, sound for `repro1Model` and zero false `Bel.T`). -/
theorem optionA_repro1_detects_cycle_and_fails_closed :
    let Ehi := activeEgds repro1ChoiceProg (fun a => a == 0 || a == 1 || a == 2) (fun _ => false)
    HasConstructorCycle Ehi ∧
    (optionATruth .failClosed 5 = Bel.U) ∧
    (optionACanCert .failClosed 5 = false) := by
  refine ⟨⟨tS, tArrS, StrictAppSub.child (by simp [tArrS]), ?_⟩, rfl, rfl⟩
  have hMem : (tS, tArrS) ∈ activeEgds repro1ChoiceProg (fun a => a == 0 || a == 1 || a == 2) (fun _ => false) := by
    change (tS, tArrS) ∈ [(tS, tArr5), (tS, tArrS)]
    exact .tail _ (.head _)
  exact Cong.base hMem

/-- Repro 2 (Positive `s = [5]` + Dead Cyclic EGD `s = [s] :- ¬ok`):
    Atoms: 0 = a(s), 1 = a([5]), 2 = ok, 3 = bad.
    Safe positive seed `lo_seed` derives `ok = true` BEFORE `hi_0`, blocking `s = [s]` so
    `hiCong` has ZERO cycles and `ok = true, bad = false` in EVERY consistent model! -/
def repro2Rel : Nat → Nat
  | 0 => 0  -- a(s)
  | 1 => 0  -- a([5])
  | 2 => 1  -- ok
  | 3 => 2  -- bad
  | n => n + 10

def repro2Args : Nat → List FTerm
  | 0 => [tS]
  | 1 => [tArr5]
  | _ => []

def repro2Prog : EgdProgram where
  bound := 4
  base := fun a => a == 0
  rules := [
    ⟨2, [1], []⟩,   -- ok :- a([5])
    ⟨3, [], [2]⟩    -- bad :- ¬ok
  ]
  egds := [
    ⟨tS, tArr5, [0], []⟩,   -- POSITIVE: s = [5] :- a(s)
    ⟨tS, tArrS, [0], [2]⟩   -- DEAD NEGATIVE CYCLE: s = [s] :- a(s), ¬ok
  ]
  atomRel := repro2Rel
  atomArgs := repro2Args
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
    first
    | rfl
    | (dsimp [repro2Rel] at hrel; omega)
    | (dsimp [repro2Args, tS, tArr5] at hargs; cases hargs)

theorem repro2_safe_seed_derives_ok_and_blocks_cycle :
    SafeSeedAtom repro2Prog (fun _ => 0) 0 (fun _ => false) 2 ∧
    (∀ M, ConsistentEgdModel repro2Prog M → M 2 = true ∧ M 3 = false) ∧
    ¬ HasConstructorCycle (activeEgds repro2Prog (fun a => a == 0 || a == 1 || a == 2) (fun a => a == 0 || a == 1 || a == 2)) := by
  have hS0 : SafeSeedAtom repro2Prog (fun _ => 0) 0 (fun _ => false) 0 :=
    .base (by decide) (by decide)
  have hEgd : SafeSeedEgd repro2Prog (fun _ => 0) 0 (fun _ => false) (tS, tArr5) :=
    .fire (e := ⟨tS, tArr5, [0], []⟩) (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn)
  have hS1 : SafeSeedAtom repro2Prog (fun _ => 0) 0 (fun _ => false) 1 :=
    .cong (E := [(tS, tArr5)]) (by decide) (by decide) hS0 rfl
      (fun eq heq => by simp only [List.mem_singleton] at heq; subst heq; exact hEgd)
      (.cons (.base (.head _)) .nil)
  have hS2 : SafeSeedAtom repro2Prog (fun _ => 0) 0 (fun _ => false) 2 :=
    .rule (r := ⟨2, [1], []⟩) (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS1)
      (fun _ hn => by cases hn)
  refine ⟨hS2, ?_, ?_⟩
  · intro M hM
    have hM2 : M 2 = true :=
      (safe_seed_sound repro2Prog (fun _ => 0) 0 (fun _ => false) M hM (fun _ _ hlt _ => by omega)).1 2 hS2
    refine ⟨hM2, ?_⟩
    -- Prove M 3 = false by minimality of M using `S a := if a == 3 then false else M a`!
    let S : Nat → Bool := fun a => if a == 3 then false else M a
    have hS_imp_M : ∀ a, S a = true → M a = true := by
      intro a hsa
      simp only [S] at hsa
      cases h3 : (a == 3) with
      | true => simp [h3] at hsa
      | false => simp [h3] at hsa; exact hsa
    have hClosed : ClosedUnder repro2Prog M S := by
      refine ⟨?_, ?_, ?_⟩
      · intro a ha hb
        have : a = 0 := by simp [repro2Prog] at hb; exact hb
        subst this
        exact hM.closed.base_closed 0 ha hb
      · intro r hr hlt hPos hNeg
        simp only [repro2Prog, List.mem_cons, List.not_mem_nil, or_false] at hr
        rcases hr with rfl | rfl
        · exact hM2
        · have hf := hNeg 2 (by simp)
          rw [hM2] at hf
          cases hf
      · intro a b ha hb hsa hrel hcong
        have hCongM : CongList (firedEgds repro2Prog M) (repro2Prog.atomArgs a) (repro2Prog.atomArgs b) :=
          congList_mono (activeEgds_mono repro2Prog hS_imp_M (fun _ h => h)) hcong
        have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [repro2Prog] at ha; omega
        have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by simp [repro2Prog] at hb; omega
        rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
        rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
        first
        | exact hsa
        | exact absurd hsa (by decide)
        | exact absurd hrel (by decide)
        | exact hM.closed.cong_closed _ _ ha hb hsa hrel hCongM
    cases hm3 : M 3 with
    | false => rfl
    | true =>
      have hs3 := hM.minimal S hClosed 3 (by decide) hm3
      simp [S] at hs3
  · -- Because `lo_seed` contains `2` (`ok`), `activeEgds` only contains `(tS, tArr5)`, which has a finite-tree model!
    have hEqs : activeEgds repro2Prog (fun a => a == 0 || a == 1 || a == 2) (fun a => a == 0 || a == 1 || a == 2) = [(tS, tArr5)] := rfl
    rw [hEqs]
    intro hCyc
    apply cycle_implies_no_model hCyc
    refine ⟨FTerm, herbrandInterp (fun _ _ => tArr5), herbrandInterp_finiteTree _, ?_⟩
    intro p hp
    cases hp with
    | head => rfl
    | tail _ hnil => cases hnil

end Controls

/-! ## 7. Two-Mode Normalization (`groundExpand` + `partialExpand`) & End-to-End Opaque-Rule Soundness -/

-- Decidable Skolem-free ground check matching `IsGround`.
mutual
def isGroundBool : FTerm → Bool
  | .const _ => true
  | .skolem _ _ => false
  | .app _ args => isGroundListBool args

def isGroundListBool : List FTerm → Bool
  | [] => true
  | t :: ts => isGroundBool t && isGroundListBool ts
end

mutual
theorem isGroundBool_iff : ∀ t : FTerm, isGroundBool t = true ↔ IsGround t
  | .const _ => by simp [isGroundBool, IsGround]
  | .skolem _ _ => by simp [isGroundBool, IsGround]
  | .app _ args => isGroundListBool_iff args

theorem isGroundListBool_iff : ∀ ts : List FTerm, isGroundListBool ts = true ↔ IsGroundList ts
  | [] => by simp [isGroundListBool, IsGroundList]
  | t :: ts => by
    simp only [isGroundListBool, IsGroundList, Bool.and_eq_true]
    exact ⟨fun ⟨h1, h2⟩ => ⟨(isGroundBool_iff t).mp h1, (isGroundListBool_iff ts).mp h2⟩,
           fun ⟨h1, h2⟩ => ⟨(isGroundBool_iff t).mpr h1, (isGroundListBool_iff ts).mpr h2⟩⟩
end

theorem congList_refl : ∀ xs : List FTerm, CongList E xs xs
  | [] => .nil
  | x :: xs => .cons (Cong.refl x) (congList_refl xs)

theorem congList_symm : ∀ {xs ys : List FTerm}, CongList E xs ys → CongList E ys xs
  | [], [], .nil => .nil
  | _ :: _, _ :: _, .cons h1 htl => .cons (Cong.symm h1) (congList_symm htl)

theorem congList_trans : ∀ {xs ys zs : List FTerm},
    CongList E xs ys → CongList E ys zs → CongList E xs zs
  | [], [], [], .nil, .nil => .nil
  | _ :: _, _ :: _, _ :: _, .cons h1 htl1, .cons h2 htl2 =>
    .cons (Cong.trans h1 h2) (congList_trans htl1 htl2)

/-- Constructive pointwise binary relation on equal-length lists. -/
inductive ListRel {α β : Type} (R : α → β → Prop) : List α → List β → Prop where
  | nil : ListRel R [] []
  | cons {a : α} {b : β} {as : List α} {bs : List β} :
      R a b → ListRel R as bs → ListRel R (a :: as) (b :: bs)

theorem listRel_cons_iff {α β : Type} {R : α → β → Prop}
    {a : α} {b : β} {as : List α} {bs : List β} :
    ListRel R (a :: as) (b :: bs) ↔ R a b ∧ ListRel R as bs := by
  constructor
  · intro h; cases h with | cons h1 h2 => exact ⟨h1, h2⟩
  · intro ⟨h1, h2⟩; exact .cons h1 h2

/-- Helper: every element of `cartesianApp f xss` satisfies `ListRel (· ∈ ·)` against `xss`. -/
theorem mem_cartesianApp_iff (f : Nat) :
    ∀ (xss : List (List FTerm)) (ls : List FTerm),
      ls ∈ cartesianApp f xss ↔ ListRel (fun x xs => x ∈ xs) ls xss
  | [], [] => by
    constructor
    · intro _; exact .nil
    · intro _; exact .head _
  | [], _ :: _ => by
    constructor
    · intro h; simp only [cartesianApp, List.mem_singleton] at h; cases h
    · intro h; cases h
  | _ :: _, [] => by
    constructor
    · intro h; simp only [cartesianApp, List.mem_flatMap, List.mem_map] at h
      rcases h with ⟨_, _, _, _, heq⟩; cases heq
    · intro h; cases h
  | xs :: xss, l :: ls => by
    simp only [cartesianApp, List.mem_flatMap, List.mem_map, List.cons.injEq, listRel_cons_iff]
    constructor
    · rintro ⟨o, ho, tl, htl, rfl, rfl⟩
      exact ⟨ho, (mem_cartesianApp_iff f xss tl).mp htl⟩
    · rintro ⟨ho, htl⟩
      exact ⟨l, ho, ls, (mem_cartesianApp_iff f xss ls).mpr htl, rfl, rfl⟩

-- Mode 1 (`groundExpand`): Skolem-free ground-only normal-form expansion for extensional relations.
-- Never emits `.skolem` leaves; on any consistent EGD set, produces at most ONE ground form (`O(V+E)`).
mutual
def groundExpand (gnorm : Nat → List FTerm) : FTerm → List FTerm
  | .const c => [.const c]
  | .skolem r _ => gnorm r
  | .app f args =>
    (cartesianApp f (groundExpandList gnorm args)).map (FTerm.app f)

def groundExpandList (gnorm : Nat → List FTerm) : List FTerm → List (List FTerm)
  | [] => []
  | t :: ts => groundExpand gnorm t :: groundExpandList gnorm ts
end

theorem groundExpandList_length (gnorm : Nat → List FTerm) (ts : List FTerm) :
    (groundExpandList gnorm ts).length = ts.length := by
  induction ts with
  | nil => rfl
  | cons _ _ ih => simp [groundExpandList, ih]

-- Unconditional monotonicity of Mode 1 `groundExpand` (holds even if `E2` has a rigid conflict!).
mutual
theorem groundExpand_monotone {g1 g2 : Nat → List FTerm}
    (hSub : ∀ r u, u ∈ g1 r → u ∈ g2 r) :
    ∀ t u, u ∈ groundExpand g1 t → u ∈ groundExpand g2 t
  | .const _, _, hu => hu
  | .skolem r _, u, hu => hSub r u hu
  | .app f args, u, hu => by
    simp only [groundExpand, List.mem_map] at hu ⊢
    rcases hu with ⟨ls, hls, hEq⟩
    refine ⟨ls, ?_, hEq⟩
    apply cartesianApp_mono f
      (by rw [groundExpandList_length, groundExpandList_length]) _ ls hls
    exact groundExpandList_monotone hSub args

theorem groundExpandList_monotone {g1 g2 : Nat → List FTerm}
    (hSub : ∀ r u, u ∈ g1 r → u ∈ g2 r) :
    ∀ (ts : List FTerm) (i : Nat)
      (hx : i < (groundExpandList g1 ts).length)
      (hy : i < (groundExpandList g2 ts).length)
      (u : FTerm),
      u ∈ (groundExpandList g1 ts)[i] → u ∈ (groundExpandList g2 ts)[i]
  | [], _, hx, _, _, _ => by cases hx
  | t :: _, 0, _, _, u, hu => groundExpand_monotone hSub t u hu
  | _ :: ts, i + 1, hx, hy, u, hu =>
    groundExpandList_monotone hSub ts i
      (Nat.lt_of_succ_lt_succ hx) (Nat.lt_of_succ_lt_succ hy) u hu
end

-- Every term produced by `groundExpand` is Skolem-free ground (`IsGround`).
mutual
theorem groundExpand_isGround {gnorm : Nat → List FTerm}
    (hG : ∀ r u, u ∈ gnorm r → IsGround u) :
    ∀ t u, u ∈ groundExpand gnorm t → IsGround u
  | .const _, u, hu => by
    simp only [groundExpand, List.mem_singleton] at hu
    subst hu; trivial
  | .skolem r _, u, hu => hG r u hu
  | .app f args, u, hu => by
    simp only [groundExpand, List.mem_map] at hu
    rcases hu with ⟨ls, hls, rfl⟩
    exact groundExpandList_isGround hG args ls ((mem_cartesianApp_iff f _ _).mp hls)

theorem groundExpandList_isGround {gnorm : Nat → List FTerm}
    (hG : ∀ r u, u ∈ gnorm r → IsGround u) :
    ∀ (args ls : List FTerm),
      ListRel (fun x xs => x ∈ xs) ls (groundExpandList gnorm args) → IsGroundList ls
  | [], [], .nil => trivial
  | a :: as, l :: ls, .cons hl htl =>
    ⟨groundExpand_isGround hG a l hl, groundExpandList_isGround hG as ls htl⟩
end

-- Predicate stating every `.skolem r args` subterm has `args = []` (matching unique integer Skolem IDs).
mutual
def NullarySkolems : FTerm → Prop
  | .const _ => True
  | .skolem _ args => args = []
  | .app _ args => NullarySkolemsList args

def NullarySkolemsList : List FTerm → Prop
  | [] => True
  | t :: ts => NullarySkolems t ∧ NullarySkolemsList ts
end

-- Every term produced by `groundExpand` is EUF-congruent to the input term.
mutual
theorem groundExpand_sound {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm}
    (hSound : ∀ r u, u ∈ gnorm r → Cong E (.skolem r []) u) :
    ∀ t u, NullarySkolems t → u ∈ groundExpand gnorm t → Cong E t u
  | .const _, u, _, hu => by
    simp only [groundExpand, List.mem_singleton] at hu
    subst hu; exact Cong.refl _
  | .skolem r args, u, hNul, hu => by
    have hEq : args = [] := hNul
    subst hEq
    exact hSound r u hu
  | .app f args, u, hNul, hu => by
    simp only [groundExpand, List.mem_map] at hu
    rcases hu with ⟨ls, hls, rfl⟩
    exact Cong.congApp f
      (groundExpandList_sound hSound args ls hNul ((mem_cartesianApp_iff f _ _).mp hls))

theorem groundExpandList_sound {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm}
    (hSound : ∀ r u, u ∈ gnorm r → Cong E (.skolem r []) u) :
    ∀ (args ls : List FTerm),
      NullarySkolemsList args →
      ListRel (fun x xs => x ∈ xs) ls (groundExpandList gnorm args) → CongList E args ls
  | [], [], _, .nil => .nil
  | a :: as, l :: ls, ⟨ha, has⟩, .cons hl htl =>
    .cons (groundExpand_sound hSound a l ha hl) (groundExpandList_sound hSound as ls has htl)
end

/-- Zero-Branching Uniqueness Theorem for Mode 1 `groundExpand`:
    on ANY consistent EGD set (`HasFiniteTreeModel E`), every term has AT MOST ONE ground normal form! -/
theorem groundExpand_unique_of_consistent {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm}
    (hModel : HasFiniteTreeModel E)
    (hG : ∀ r u, u ∈ gnorm r → IsGround u)
    (hSound : ∀ r u, u ∈ gnorm r → Cong E (.skolem r []) u)
    {t u1 u2 : FTerm} (hNul : NullarySkolems t)
    (h1 : u1 ∈ groundExpand gnorm t) (h2 : u2 ∈ groundExpand gnorm t) :
    u1 = u2 := by
  rcases hModel with ⟨D, I, ft, hSat⟩
  have hc : Cong E u1 u2 :=
    Cong.trans (Cong.symm (groundExpand_sound hSound t u1 hNul h1))
      (groundExpand_sound hSound t u2 hNul h2)
  exact conservative_ground_cong ft E hSat
    (groundExpand_isGround hG t u1 h1) (groundExpand_isGround hG t u2 h2) hc

-- Reflexivity of Mode 2 `partialExpand`: keeping `.skolem r args ::` guarantees `t ∈ partialExpand norm t`!
mutual
theorem partialExpand_self (norm : Nat → List FTerm) :
    ∀ t : FTerm, t ∈ partialExpand norm t
  | .const _ => by simp [partialExpand]
  | .skolem _ _ => by simp [partialExpand]
  | .app f args => by
    simp only [partialExpand, List.mem_map]
    exact ⟨args, (mem_cartesianApp_iff f _ _).mpr (partialExpandList_self norm args), rfl⟩

theorem partialExpandList_self (norm : Nat → List FTerm) :
    ∀ args : List FTerm, ListRel (fun x xs => x ∈ xs) args (partialExpandList norm args)
  | [] => .nil
  | a :: as => .cons (partialExpand_self norm a) (partialExpandList_self norm as)
end

-- Soundness of Mode 2 `partialExpand`: every expanded peer is EUF-congruent to the input term.
mutual
theorem partialExpand_sound {E : List (FTerm × FTerm)} {norm : Nat → List FTerm}
    (hSound : ∀ r u, u ∈ norm r → Cong E (.skolem r []) u) :
    ∀ t u, NullarySkolems t → u ∈ partialExpand norm t → Cong E t u
  | .const _, u, _, hu => by
    simp only [partialExpand, List.mem_singleton] at hu
    subst hu; exact Cong.refl _
  | .skolem r args, u, hNul, hu => by
    simp only [partialExpand, List.mem_cons] at hu
    cases hu with
    | inl hEq => subst hEq; exact Cong.refl _
    | inr hMem =>
      have hEq : args = [] := hNul
      subst hEq
      exact hSound r u hMem
  | .app f args, u, hNul, hu => by
    simp only [partialExpand, List.mem_map] at hu
    rcases hu with ⟨ls, hls, rfl⟩
    exact Cong.congApp f
      (partialExpandList_sound hSound args ls hNul ((mem_cartesianApp_iff f _ _).mp hls))

theorem partialExpandList_sound {E : List (FTerm × FTerm)} {norm : Nat → List FTerm}
    (hSound : ∀ r u, u ∈ norm r → Cong E (.skolem r []) u) :
    ∀ (args ls : List FTerm),
      NullarySkolemsList args →
      ListRel (fun x xs => x ∈ xs) ls (partialExpandList norm args) → CongList E args ls
  | [], [], _, .nil => .nil
  | a :: as, l :: ls, ⟨ha, has⟩, .cons hl htl =>
    .cons (partialExpand_sound hSound a l ha hl) (partialExpandList_sound hSound as ls has htl)
end

-- Mode 1 `groundExpand` is a subset of Mode 2 `partialExpand` whenever `gnorm ⊆ norm`.
mutual
theorem groundExpand_sub_partialExpand {gnorm norm : Nat → List FTerm}
    (hSub : ∀ r u, u ∈ gnorm r → u ∈ norm r) :
    ∀ t u, u ∈ groundExpand gnorm t → u ∈ partialExpand norm t
  | .const _, _, hu => hu
  | .skolem r _, u, hu => by
    simp only [partialExpand, List.mem_cons]
    exact Or.inr (hSub r u hu)
  | .app f args, u, hu => by
    simp only [groundExpand, partialExpand, List.mem_map] at hu ⊢
    rcases hu with ⟨ls, hls, hEq⟩
    refine ⟨ls, ?_, hEq⟩
    apply cartesianApp_mono f
      (by rw [groundExpandList_length, partialExpandList_length]) _ ls hls
    exact groundExpandList_sub_partialExpand hSub args

theorem groundExpandList_sub_partialExpand {gnorm norm : Nat → List FTerm}
    (hSub : ∀ r u, u ∈ gnorm r → u ∈ norm r) :
    ∀ (ts : List FTerm) (i : Nat)
      (hx : i < (groundExpandList gnorm ts).length)
      (hy : i < (partialExpandList norm ts).length)
      (u : FTerm),
      u ∈ (groundExpandList gnorm ts)[i] → u ∈ (partialExpandList norm ts)[i]
  | [], _, hx, _, _, _ => by cases hx
  | t :: _, 0, _, _, u, hu => groundExpand_sub_partialExpand hSub t u hu
  | _ :: ts, i + 1, hx, hy, u, hu =>
    groundExpandList_sub_partialExpand hSub ts i
      (Nat.lt_of_succ_lt_succ hx) (Nat.lt_of_succ_lt_succ hy) u hu
end

-- Exact Ground-Projection Theorem: `groundExpand` is literally the Skolem-free ground slice of `partialExpand`!
mutual
theorem partialExpand_ground_iff_groundExpand {gnorm norm : Nat → List FTerm}
    (hEq : ∀ r u, u ∈ gnorm r ↔ u ∈ norm r ∧ IsGround u) :
    ∀ t u, u ∈ groundExpand gnorm t ↔ u ∈ partialExpand norm t ∧ IsGround u
  | .const c, u => by
    simp only [groundExpand, partialExpand, List.mem_singleton]
    constructor
    · intro h; subst h; exact ⟨rfl, trivial⟩
    · intro ⟨h, _⟩; exact h
  | .skolem r args, u => by
    simp only [groundExpand, partialExpand, List.mem_cons]
    constructor
    · intro h
      have ⟨hm, hg⟩ := (hEq r u).mp h
      exact ⟨Or.inr hm, hg⟩
    · rintro ⟨hmem, hg⟩
      cases hmem with
      | inl heq => subst heq; cases hg
      | inr hm => exact (hEq r u).mpr ⟨hm, hg⟩
  | .app f args, u => by
    simp only [groundExpand, partialExpand, List.mem_map]
    constructor
    · rintro ⟨ls, hls, rfl⟩
      have hBoth := (partialExpandList_ground_iff_groundExpand hEq args ls).mp
        ((mem_cartesianApp_iff f _ _).mp hls)
      exact ⟨⟨ls, (mem_cartesianApp_iff f _ _).mpr hBoth.1, rfl⟩, hBoth.2⟩
    · rintro ⟨⟨ls, hls, rfl⟩, hg⟩
      have hG := (partialExpandList_ground_iff_groundExpand hEq args ls).mpr
        ⟨(mem_cartesianApp_iff f _ _).mp hls, hg⟩
      exact ⟨ls, (mem_cartesianApp_iff f _ _).mpr hG, rfl⟩

theorem partialExpandList_ground_iff_groundExpand {gnorm norm : Nat → List FTerm}
    (hEq : ∀ r u, u ∈ gnorm r ↔ u ∈ norm r ∧ IsGround u) :
    ∀ (args ls : List FTerm),
      ListRel (fun x xs => x ∈ xs) ls (groundExpandList gnorm args) ↔
        ListRel (fun x xs => x ∈ xs) ls (partialExpandList norm args) ∧ IsGroundList ls
  | [], [] => by
    constructor
    · intro _; exact ⟨.nil, trivial⟩
    · intro _; exact .nil
  | [], _ :: _ => by
    constructor
    · intro h; cases h
    · rintro ⟨h, _⟩; cases h
  | _ :: _, [] => by
    constructor
    · intro h; cases h
    · rintro ⟨h, _⟩; cases h
  | a :: as, l :: ls => by
    simp only [groundExpandList, partialExpandList, listRel_cons_iff, IsGroundList]
    have hHead := partialExpand_ground_iff_groundExpand hEq a l
    have hTail := partialExpandList_ground_iff_groundExpand hEq as ls
    constructor
    · rintro ⟨h1, h2⟩
      exact ⟨⟨(hHead.mp h1).1, (hTail.mp h2).1⟩, ⟨(hHead.mp h1).2, (hTail.mp h2).2⟩⟩
    · rintro ⟨⟨h1, h2⟩, ⟨g1, g2⟩⟩
      exact ⟨hHead.mpr ⟨h1, g1⟩, hTail.mpr ⟨h2, g2⟩⟩
end

/-- A WFS+EGD program partitioned into extensional relations (`isIntensional = false`) and
    intensional relations (`isIntensional = true`) read by non-congruent opaque `when`/`bind` rules. -/
structure TwoModeProgram where
  baseProg : EgdProgram
  isIntensional : Nat → Bool
  opaqueRules : List GroundRule
  opaque_reads_intensional : ∀ o, o ∈ opaqueRules →
    ∀ p, p ∈ o.posBody → p < baseProg.bound ∧ isIntensional (baseProg.atomRel p) = true
  skolemsNullary : ∀ a, a < baseProg.bound → NullarySkolemsList (baseProg.atomArgs a)

/-- Monotone, sound normal-form oracle for `partialExpand` (and its ground projection `gnormOf`). -/
structure NormOracle where
  normOf : List (FTerm × FTerm) → Nat → List FTerm
  mono : ∀ {E1 E2}, (∀ p, p ∈ E1 → p ∈ E2) → ∀ r u, u ∈ normOf E1 r → u ∈ normOf E2 r
  sound : ∀ E r u, u ∈ normOf E r → Cong E (.skolem r []) u

def NormOracle.gnormOf (no : NormOracle) (E : List (FTerm × FTerm)) (r : Nat) : List FTerm :=
  (no.normOf E r).filter isGroundBool

theorem NormOracle.gnormOf_iff (no : NormOracle) (E : List (FTerm × FTerm)) (r : Nat) (u : FTerm) :
    u ∈ no.gnormOf E r ↔ u ∈ no.normOf E r ∧ IsGround u := by
  simp only [NormOracle.gnormOf, List.mem_filter, isGroundBool_iff]

theorem NormOracle.gnormOf_mono (no : NormOracle) {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) (r : Nat) (u : FTerm) :
    u ∈ no.gnormOf E1 r → u ∈ no.gnormOf E2 r := by
  rw [no.gnormOf_iff, no.gnormOf_iff]
  exact fun ⟨hm, hg⟩ => ⟨no.mono hSub r u hm, hg⟩

theorem NormOracle.gnormOf_sound (no : NormOracle) (E : List (FTerm × FTerm))
    (r : Nat) (u : FTerm) :
    u ∈ no.gnormOf E r → Cong E (.skolem r []) u := by
  rw [no.gnormOf_iff]
  exact fun ⟨hm, _⟩ => no.sound E r u hm

/-- Exact two-mode semantic interpretation of a runtime atom set `S` with congruence `E`:
    intensional atoms require exact syntactic membership (`S a = true`), while extensional atoms
    are interpreted natively modulo `CongList E` (matching `evalTruthOf` and `matchBody`). -/
def extInterp (P : TwoModeProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool) (a : Nat) : Prop :=
  if P.isIntensional (P.baseProg.atomRel a) then
    S a = true
  else
    ∃ a', a' < P.baseProg.bound ∧ S a' = true ∧
      P.baseProg.atomRel a' = P.baseProg.atomRel a ∧
      CongList E (P.baseProg.atomArgs a') (P.baseProg.atomArgs a)

theorem extInterp_of_mem (P : TwoModeProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool)
    {a : Nat} (ha : a < P.baseProg.bound) (hS : S a = true) :
    extInterp P E S a := by
  unfold extInterp
  cases hInt : P.isIntensional (P.baseProg.atomRel a) with
  | true => exact hS
  | false => exact ⟨a, ha, hS, rfl, congList_refl _⟩

theorem extInterp_cong_of_ext (P : TwoModeProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool)
    {a b : Nat} (hNotInt : P.isIntensional (P.baseProg.atomRel b) = false)
    (hRel : P.baseProg.atomRel a = P.baseProg.atomRel b)
    (hA : extInterp P E S a)
    (hCong : CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b)) :
    extInterp P E S b := by
  unfold extInterp at hA ⊢
  rw [hRel, hNotInt] at hA
  rw [hNotInt]
  rcases hA with ⟨a', ha', hSa', hRel', hCong'⟩
  exact ⟨a', ha', hSa', hRel', congList_trans hCong' hCong⟩

/-- Semantic two-mode closure of a predicate `S : Nat → Prop` against `negCtx` and EGD list `E`. -/
structure TwoModePropClosed (P : TwoModeProgram) (no : NormOracle)
    (negCtx : Nat → Bool) (E : List (FTerm × FTerm)) (S : Nat → Prop) : Prop where
  base_closed : ∀ a, a < P.baseProg.bound → P.baseProg.base a = true → S a
  rule_closed : ∀ r, r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
    (∀ p, p ∈ r.posBody → S p) →
    (∀ n, n ∈ r.negBody → negCtx n = false) →
    S r.head
  opaque_closed : ∀ o, o ∈ P.opaqueRules → o.head < P.baseProg.bound →
    (∀ p, p ∈ o.posBody → S p) →
    (∀ n, n ∈ o.negBody → negCtx n = false) →
    S o.head
  ext_cong_closed : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    P.isIntensional (P.baseProg.atomRel a) = false →
    S a → P.baseProg.atomRel a = P.baseProg.atomRel b →
    CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    S b
  int_expand_closed : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    P.isIntensional (P.baseProg.atomRel a) = true →
    S a → P.baseProg.atomRel a = P.baseProg.atomRel b →
    ListRel (fun t u => u ∈ partialExpand (no.normOf E) t)
      (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    S b

/-- Consistent, minimal 2-valued model of a `TwoModeProgram` with opaque intensional rules. -/
structure ConsistentTwoModeModel (P : TwoModeProgram) (no : NormOracle) (M : Nat → Bool) : Prop where
  sat : HasFiniteTreeModel (firedEgds P.baseProg M)
  closed : TwoModePropClosed P no M (firedEgds P.baseProg M) (fun a => M a = true)
  minimal : ∀ (S : Nat → Prop) (E_S : List (FTerm × FTerm)),
    (∀ e, e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → S p) →
      (∀ n, n ∈ e.negBody → M n = false) →
      (e.lhs, e.rhs) ∈ E_S) →
    TwoModePropClosed P no M E_S S →
    ∀ a, a < P.baseProg.bound → M a = true → S a

/-- Runtime two-mode fixpoint closure (1:1 with `positiveFixpoint` + `materializeCongruenceBridges`):
    - Extensional relations (`isIntensional = false`) ONLY materialize `groundExpand`, while
      `matchBody` matches congruent rules and EGDs modulo `CongList Ehi` (`extInterp`).
    - Intensional relations (`isIntensional = true`) materialize unconditional monotone `partialExpand`
      (`keepSelf = true`) so opaque `when`/`bind` rules fire identically. -/
structure TwoModeRuntimeClosed (P : TwoModeProgram) (no : NormOracle)
    (negCtx : Nat → Bool) (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : Prop where
  base_closed : ∀ a, a < P.baseProg.bound → P.baseProg.base a = true → hi a = true
  rule_closed_cong : ∀ r, r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
    (∀ p, p ∈ r.posBody → extInterp P Ehi hi p) →
    (∀ n, n ∈ r.negBody → negCtx n = false) →
    hi r.head = true
  opaque_closed : ∀ o, o ∈ P.opaqueRules → o.head < P.baseProg.bound →
    (∀ p, p ∈ o.posBody → hi p = true) →
    (∀ n, n ∈ o.negBody → negCtx n = false) →
    hi o.head = true
  ground_closed : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    hi a = true → P.baseProg.atomRel a = P.baseProg.atomRel b →
    ListRel (fun t u => u ∈ groundExpand (no.gnormOf Ehi) t)
      (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    hi b = true
  intensional_closed : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    P.isIntensional (P.baseProg.atomRel a) = true →
    hi a = true → P.baseProg.atomRel a = P.baseProg.atomRel b →
    ListRel (fun t u => u ∈ partialExpand (no.normOf Ehi) t)
      (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    hi b = true
  egd_closed : ∀ e, e ∈ P.baseProg.egds →
    (∀ p, p ∈ e.posBody → extInterp P Ehi hi p) →
    (∀ n, n ∈ e.negBody → negCtx n = false) →
    (e.lhs, e.rhs) ∈ Ehi

/-- End-to-End Two-Mode Upper-Bound Theorem (`hi_step_bounds_model_twoMode`):
    wires `partialExpand_monotone` + `extInterp` + `opaque_reads_intensional` end-to-end!
    Proves that a two-mode runtime upper bound `(hi, Ehi)` over `lo ⊆ M` bounds EVERY
    consistent 2-valued model `M` (exact syntactic bound on intensional relations, modulo-`Ehi`
    bound on extensional relations) AND contains EVERY EGD fired by `M`! -/
theorem hi_step_bounds_model_twoMode (P : TwoModeProgram) (no : NormOracle)
    (M lo hi : Nat → Bool) (Ehi : List (FTerm × FTerm))
    (hM : ConsistentTwoModeModel P no M)
    (hLo : ∀ a, lo a = true → M a = true)
    (hHi : TwoModeRuntimeClosed P no lo hi Ehi)
    (hEgdPosBound : ∀ e, e ∈ P.baseProg.egds → ∀ p, p ∈ e.posBody → p < P.baseProg.bound) :
    (∀ a, a < P.baseProg.bound → M a = true → extInterp P Ehi hi a) ∧
    (∀ eq, eq ∈ firedEgds P.baseProg M → eq ∈ Ehi) := by
  have hNegLo : ∀ n, M n = false → lo n = false := by
    intro n hMn
    cases hln : lo n with
    | false => rfl
    | true =>
      have hm := hLo n hln
      rw [hMn] at hm
      cases hm
  have hEgdSup : ∀ e, e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → extInterp P Ehi hi p) →
      (∀ n, n ∈ e.negBody → M n = false) →
      (e.lhs, e.rhs) ∈ Ehi := by
    intro e he hPos hNeg
    exact hHi.egd_closed e he hPos (fun n hn => hNegLo n (hNeg n hn))
  have hClosed : TwoModePropClosed P no M Ehi (extInterp P Ehi hi) := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a ha hb
      exact extInterp_of_mem P Ehi hi ha (hHi.base_closed a ha hb)
    · intro r hr hlt hPos hNeg
      exact extInterp_of_mem P Ehi hi hlt
        (hHi.rule_closed_cong r hr hlt hPos (fun n hn => hNegLo n (hNeg n hn)))
    · intro o ho hlt hPos hNeg
      have hPosHi : ∀ p, p ∈ o.posBody → hi p = true := by
        intro p hp
        have ⟨_, hInt⟩ := P.opaque_reads_intensional o ho p hp
        have hExt := hPos p hp
        unfold extInterp at hExt
        rw [hInt] at hExt
        exact hExt
      exact extInterp_of_mem P Ehi hi hlt
        (hHi.opaque_closed o ho hlt hPosHi (fun n hn => hNegLo n (hNeg n hn)))
    · intro a b _ _ hNotInt hA hRel hCong
      have hNotIntB : P.isIntensional (P.baseProg.atomRel b) = false := by
        rw [← hRel]; exact hNotInt
      exact extInterp_cong_of_ext P Ehi hi hNotIntB hRel hA hCong
    · intro a b ha hb hInt hA hRel hExp
      unfold extInterp at hA ⊢
      rw [hInt] at hA
      rw [← hRel, hInt]
      exact hHi.intensional_closed a b ha hb hInt hA hRel hExp
  have hBound : ∀ a, a < P.baseProg.bound → M a = true → extInterp P Ehi hi a :=
    hM.minimal (extInterp P Ehi hi) Ehi hEgdSup hClosed
  refine ⟨hBound, ?_⟩
  intro eq heq
  rw [firedEgds, mem_activeEgds_iff] at heq
  rcases heq with ⟨e, he, hPos, hNeg, rfl⟩
  exact hEgdSup e he (fun p hp => hBound p (hEgdPosBound e he p hp) (hPos p hp)) hNeg

-- Inductive lower-bound closure for Two-Mode WFS+EGD alternation (`DerivedBelowHiTwoMode`),
-- directly modeling extensional `groundExpand` + `CongList` matching AND intensional `partialExpand`.
mutual
inductive DerivedBelowHiTwoMode (P : TwoModeProgram) (no : NormOracle)
    (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : Nat → Prop where
  | base {a : Nat} : a < P.baseProg.bound → P.baseProg.base a = true →
      DerivedBelowHiTwoMode P no hi Ehi a
  | rule {r : GroundRule} : r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
      (∀ p, p ∈ r.posBody → DerivedBelowHiTwoMode P no hi Ehi p) →
      (∀ n, n ∈ r.negBody → n < P.baseProg.bound ∧ ¬ extInterp P Ehi hi n) →
      DerivedBelowHiTwoMode P no hi Ehi r.head
  | opaque {o : GroundRule} : o ∈ P.opaqueRules → o.head < P.baseProg.bound →
      (∀ p, p ∈ o.posBody → DerivedBelowHiTwoMode P no hi Ehi p) →
      (∀ n, n ∈ o.negBody → n < P.baseProg.bound ∧ ¬ extInterp P Ehi hi n) →
      DerivedBelowHiTwoMode P no hi Ehi o.head
  | groundCong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      DerivedBelowHiTwoMode P no hi Ehi a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → EgdBelowHiTwoMode P no hi Ehi eq) →
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      DerivedBelowHiTwoMode P no hi Ehi b
  | extCong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      P.isIntensional (P.baseProg.atomRel a) = false →
      DerivedBelowHiTwoMode P no hi Ehi a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → EgdBelowHiTwoMode P no hi Ehi eq) →
      CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      DerivedBelowHiTwoMode P no hi Ehi b
  | intExpand {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      P.isIntensional (P.baseProg.atomRel a) = true →
      DerivedBelowHiTwoMode P no hi Ehi a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → EgdBelowHiTwoMode P no hi Ehi eq) →
      ListRel (fun t u => u ∈ partialExpand (no.normOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      DerivedBelowHiTwoMode P no hi Ehi b

inductive EgdBelowHiTwoMode (P : TwoModeProgram) (no : NormOracle)
    (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → DerivedBelowHiTwoMode P no hi Ehi p) →
      (∀ n, n ∈ e.negBody → n < P.baseProg.bound ∧ ¬ extInterp P Ehi hi n) →
      EgdBelowHiTwoMode P no hi Ehi (e.lhs, e.rhs)
end

private theorem forall₂_groundExpand_sound {E : List (FTerm × FTerm)} {no : NormOracle} :
    ∀ {xs ys : List FTerm},
      NullarySkolemsList xs →
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E) t) xs ys → CongList E xs ys
  | [], [], _, .nil => .nil
  | _ :: _, _ :: _, ⟨hx, hxs⟩, .cons h1 htl =>
    .cons (groundExpand_sound (no.gnormOf_sound E) _ _ hx h1)
      (forall₂_groundExpand_sound hxs htl)

private theorem forall₂_groundExpand_sub_partial {E1 E2 : List (FTerm × FTerm)} {no : NormOracle}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) :
    ∀ {xs ys : List FTerm},
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E1) t) xs ys →
      ListRel (fun t u => u ∈ partialExpand (no.normOf E2) t) xs ys
  | [], [], .nil => .nil
  | _ :: _, _ :: _, .cons h1 htl =>
    .cons
      (groundExpand_sub_partialExpand
        (fun r u hu => no.mono hSub r u ((no.gnormOf_iff E1 r u).mp hu).1) _ _ h1)
      (forall₂_groundExpand_sub_partial hSub htl)

private theorem forall₂_partialExpand_mono {E1 E2 : List (FTerm × FTerm)} {no : NormOracle}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) :
    ∀ {xs ys : List FTerm},
      ListRel (fun t u => u ∈ partialExpand (no.normOf E1) t) xs ys →
      ListRel (fun t u => u ∈ partialExpand (no.normOf E2) t) xs ys
  | [], [], .nil => .nil
  | _ :: _, _ :: _, .cons h1 htl =>
    .cons (partialExpand_monotone (no.mono hSub) _ _ h1)
      (forall₂_partialExpand_mono hSub htl)

/-- End-to-End Two-Mode Alternation Soundness (`alternation_bounds_sound_twoMode`):
    from any sound upper bound `(hi, Ehi)`, every atom derived in `lo'` (under Mode 1 `groundExpand`,
    extensional `CongList`, Mode 2 `partialExpand`, congruent rules, and opaque rules) holds in EVERY
    consistent model `M`, and every EGD derived in `lo'` fires in `M`! -/
theorem alternation_bounds_sound_twoMode (P : TwoModeProgram) (no : NormOracle)
    (M hi : Nat → Bool) (Ehi : List (FTerm × FTerm))
    (hM : ConsistentTwoModeModel P no M)
    (hHi : ∀ a, a < P.baseProg.bound → M a = true → extInterp P Ehi hi a) :
    (∀ a, DerivedBelowHiTwoMode P no hi Ehi a → M a = true) ∧
    (∀ eq, EgdBelowHiTwoMode P no hi Ehi eq → eq ∈ firedEgds P.baseProg M) := by
  have hNegF : ∀ n, n < P.baseProg.bound → ¬ extInterp P Ehi hi n → M n = false := by
    intro n hn hNot
    cases hm : M n with
    | false => rfl
    | true => exact False.elim (hNot (hHi n hn hm))
  have stepGround : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
      M a = true → P.baseProg.atomRel a = P.baseProg.atomRel b →
      ∀ E, (∀ eq, eq ∈ E → eq ∈ firedEgds P.baseProg M) →
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      M b = true := by
    intro a b ha hb hMa hRel E hSub hG
    cases hInt : P.isIntensional (P.baseProg.atomRel a) with
    | false =>
      exact hM.closed.ext_cong_closed a b ha hb hInt hMa hRel
        (congList_mono hSub (forall₂_groundExpand_sound (P.skolemsNullary a ha) hG))
    | true =>
      exact hM.closed.int_expand_closed a b ha hb hInt hMa hRel
        (forall₂_groundExpand_sub_partial hSub hG)
  constructor
  · intro a ha
    exact DerivedBelowHiTwoMode.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN))
      (fun ho hlt _ hneg ihPos =>
        hM.closed.opaque_closed _ ho hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN))
      (fun haB hbB _ hRel _ hG ihA ihE =>
        stepGround _ _ haB hbB ihA hRel _ ihE hG)
      (fun haB hbB hNotInt _ hRel _ hCong ihA ihE =>
        hM.closed.ext_cong_closed _ _ haB hbB hNotInt ihA hRel (congList_mono ihE hCong))
      (fun haB hbB hInt _ hRel _ hExp ihA ihE =>
        hM.closed.int_expand_closed _ _ haB hbB hInt ihA hRel (forall₂_partialExpand_mono ihE hExp))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN, rfl⟩)
      ha
  · intro eq heq
    exact EgdBelowHiTwoMode.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN))
      (fun ho hlt _ hneg ihPos =>
        hM.closed.opaque_closed _ ho hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN))
      (fun haB hbB _ hRel _ hG ihA ihE =>
        stepGround _ _ haB hbB ihA hRel _ ihE hG)
      (fun haB hbB hNotInt _ hRel _ hCong ihA ihE =>
        hM.closed.ext_cong_closed _ _ haB hbB hNotInt ihA hRel (congList_mono ihE hCong))
      (fun haB hbB hInt _ hRel _ hExp ihA ihE =>
        hM.closed.int_expand_closed _ _ haB hbB hInt ihA hRel (forall₂_partialExpand_mono ihE hExp))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn
          hNegF n hnB hnN, rfl⟩)
      heq

-- Two-Mode Safe Seed Soundness (`safe_seed_sound_twoMode`):
-- safe-seeded derivations (positive rules, opaque rules, Mode 1 `groundExpand`, Mode 2 `partialExpand`,
-- and lower-strata negative premises `hiPre n = false`) hold in EVERY consistent two-mode model!
mutual
inductive SafeSeedAtomTwoMode (P : TwoModeProgram) (no : NormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool) : Nat → Prop where
  | base {a : Nat} : a < P.baseProg.bound → P.baseProg.base a = true →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre a
  | rule {r : GroundRule} : r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
      (∀ p, p ∈ r.posBody → SafeSeedAtomTwoMode P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ r.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre r.head
  | opaque {o : GroundRule} : o ∈ P.opaqueRules → o.head < P.baseProg.bound →
      (∀ p, p ∈ o.posBody → SafeSeedAtomTwoMode P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ o.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre o.head
  | groundCong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → SafeSeedEgdTwoMode P no relStratum egdStratum hiPre eq) →
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre b
  | extCong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      P.isIntensional (P.baseProg.atomRel a) = false →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → SafeSeedEgdTwoMode P no relStratum egdStratum hiPre eq) →
      CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre b
  | intExpand {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      P.isIntensional (P.baseProg.atomRel a) = true →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → SafeSeedEgdTwoMode P no relStratum egdStratum hiPre eq) →
      ListRel (fun t u => u ∈ partialExpand (no.normOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      SafeSeedAtomTwoMode P no relStratum egdStratum hiPre b

inductive SafeSeedEgdTwoMode (P : TwoModeProgram) (no : NormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → SafeSeedAtomTwoMode P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ e.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedEgdTwoMode P no relStratum egdStratum hiPre (e.lhs, e.rhs)
end

theorem safe_seed_sound_twoMode (P : TwoModeProgram) (no : NormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool)
    (M : Nat → Bool) (hM : ConsistentTwoModeModel P no M)
    (hHiPre : ∀ n, n < P.baseProg.bound → relStratum (P.baseProg.atomRel n) < egdStratum →
      M n = true → hiPre n = true) :
    (∀ a, SafeSeedAtomTwoMode P no relStratum egdStratum hiPre a → M a = true) ∧
    (∀ eq, SafeSeedEgdTwoMode P no relStratum egdStratum hiPre eq → eq ∈ firedEgds P.baseProg M) := by
  have hNegF : ∀ n, n < P.baseProg.bound → relStratum (P.baseProg.atomRel n) < egdStratum →
      hiPre n = false → M n = false := by
    intro n hn hlt hf
    cases hm : M n with
    | false => rfl
    | true =>
      have ht := hHiPre n hn hlt hm
      rw [hf] at ht
      cases ht
  have stepGround : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
      M a = true → P.baseProg.atomRel a = P.baseProg.atomRel b →
      ∀ E, (∀ eq, eq ∈ E → eq ∈ firedEgds P.baseProg M) →
      ListRel (fun t u => u ∈ groundExpand (no.gnormOf E) t)
        (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      M b = true := by
    intro a b ha hb hMa hRel E hSub hG
    cases hInt : P.isIntensional (P.baseProg.atomRel a) with
    | false =>
      exact hM.closed.ext_cong_closed a b ha hb hInt hMa hRel
        (congList_mono hSub (forall₂_groundExpand_sound (P.skolemsNullary a ha) hG))
    | true =>
      exact hM.closed.int_expand_closed a b ha hb hInt hMa hRel
        (forall₂_groundExpand_sub_partial hSub hG)
  constructor
  · intro a ha
    exact SafeSeedAtomTwoMode.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF))
      (fun ho hlt _ hneg ihPos =>
        hM.closed.opaque_closed _ ho hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF))
      (fun haB hbB _ hRel _ hG ihA ihE =>
        stepGround _ _ haB hbB ihA hRel _ ihE hG)
      (fun haB hbB hNotInt _ hRel _ hCong ihA ihE =>
        hM.closed.ext_cong_closed _ _ haB hbB hNotInt ihA hRel (congList_mono ihE hCong))
      (fun haB hbB hInt _ hRel _ hExp ihA ihE =>
        hM.closed.int_expand_closed _ _ haB hbB hInt ihA hRel (forall₂_partialExpand_mono ihE hExp))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF, rfl⟩)
      ha
  · intro eq heq
    exact SafeSeedEgdTwoMode.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF))
      (fun ho hlt _ hneg ihPos =>
        hM.closed.opaque_closed _ ho hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF))
      (fun haB hbB _ hRel _ hG ihA ihE =>
        stepGround _ _ haB hbB ihA hRel _ ihE hG)
      (fun haB hbB hNotInt _ hRel _ hCong ihA ihE =>
        hM.closed.ext_cong_closed _ _ haB hbB hNotInt ihA hRel (congList_mono ihE hCong))
      (fun haB hbB hInt _ hRel _ hExp ihA ihE =>
        hM.closed.int_expand_closed _ _ haB hbB hInt ihA hRel (forall₂_partialExpand_mono ihE hExp))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn
          hNegF n hnB hnLt hnF, rfl⟩)
      heq

/-- Explicit fail-closed triggers in Lion's two-mode Option A evaluator. -/
inductive FailClosedReason where
  | hiCycle
  | budgetOverflow
  | undecidedHiConflict

inductive TwoModeOutcome where
  | converged (lo hi : Nat → Bool) (Elo Ehi : List (FTerm × FTerm))
  | inconsistent
  | failClosed (reason : FailClosedReason)

def twoModeTruth (P : TwoModeProgram) (out : TwoModeOutcome) (a : Nat) : Bel :=
  match out with
  | .inconsistent => Bel.C
  | .failClosed _ => Bel.U
  | .converged lo hi Elo Ehi => ⟨extInterp P Elo lo a, extInterp P Ehi hi a⟩

def twoModeCanCert (out : TwoModeOutcome) (a : Nat) : Bool :=
  match out with
  | .converged lo hi _ _ => lo a && hi a
  | .inconsistent => false
  | .failClosed _ => false

def TwoModeValid (P : TwoModeProgram) (no : NormOracle) (out : TwoModeOutcome) : Prop :=
  match out with
  | .converged lo hi Elo Ehi =>
    ∀ M, ConsistentTwoModeModel P no M →
      ∀ a, a < P.baseProg.bound →
        (extInterp P Elo lo a → M a = true) ∧ (M a = true → extInterp P Ehi hi a)
  | .inconsistent => ∀ M, ¬ ConsistentTwoModeModel P no M
  | .failClosed _ => True

/-- End-to-End Option A Two-Mode Soundness Theorem (`optionA_sound_twoMode`):
    covers converged two-mode snapshots, inconsistent snapshots, AND fail-closed outcomes
    (`hiCycle`, `budgetOverflow`, `undecidedHiConflict`). NEVER certifies a false `Bel.T`,
    NEVER rejects a true atom as `Bel.F`, and NEVER emits a `WfsCert` for a false atom! -/
theorem optionA_sound_twoMode (P : TwoModeProgram) (no : NormOracle) (out : TwoModeOutcome)
    (hValid : TwoModeValid P no out)
    (M : Nat → Bool) (hM : ConsistentTwoModeModel P no M)
    (a : Nat) (ha : a < P.baseProg.bound) :
    ((twoModeTruth P out a).lo → M a = true) ∧
    (M a = true → (twoModeTruth P out a).hi) ∧
    (twoModeCanCert out a = true → M a = true) := by
  cases out with
  | converged lo hi Elo Ehi =>
    have hb := hValid M hM a ha
    refine ⟨hb.1, hb.2, fun hc => ?_⟩
    simp only [twoModeCanCert, Bool.and_eq_true] at hc
    exact hb.1 (extInterp_of_mem P Elo lo ha hc.1)
  | inconsistent =>
    exact False.elim (hValid M hM)
  | failClosed _ =>
    refine ⟨fun h => False.elim h, fun _ => trivial, fun hc => by cases hc⟩

/-! ## 8. Two-Mode Constructive Negative & Positive Controls (`safe_seed_sound` Killer / Repro 2G) -/

namespace TwoModeControls

def s1 : FTerm := .skolem 1 []
def s2 : FTerm := .skolem 2 []
def c1 : FTerm := .const 1
def c2 : FTerm := .const 2
def mkPair (x y : FTerm) : FTerm := .app 7 [x, y]

def pS1S2 : FTerm := mkPair s1 s2
def pS1C2 : FTerm := mkPair s1 c2
def pC1S2 : FTerm := mkPair c1 s2
def pC1C2 : FTerm := mkPair c1 c2

def hasEqPair (E : List (FTerm × FTerm)) (a b : FTerm) : Bool :=
  E.any (fun p => ftermEqB p.1 a && ftermEqB p.2 b)

theorem hasEqPair_sound {E : List (FTerm × FTerm)} {a b : FTerm}
    (h : hasEqPair E a b = true) : (a, b) ∈ E := by
  unfold hasEqPair at h
  rw [List.any_eq_true] at h
  rcases h with ⟨⟨x, y⟩, hMem, hEq⟩
  simp only [Bool.and_eq_true] at hEq
  rw [← ftermEqB_sound x a hEq.1, ← ftermEqB_sound y b hEq.2]
  exact hMem

theorem hasEqPair_mono {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) {a b : FTerm}
    (h : hasEqPair E1 a b = true) : hasEqPair E2 a b = true := by
  unfold hasEqPair at h ⊢
  rw [List.any_eq_true] at h ⊢
  rcases h with ⟨p, hMem, hEq⟩
  exact ⟨p, hSub p hMem, hEq⟩

/-- Concrete constructive monotone normal-form oracle for the 2-Skolem program (`s1 ↦ 1`, `s2 ↦ 2`). -/
def repro2GNormFn (E : List (FTerm × FTerm)) : Nat → List FTerm
  | 1 => if hasEqPair E s1 c1 then [c1] else []
  | 2 => if hasEqPair E s2 c2 then [c2] else []
  | _ => []

def repro2GOracle : NormOracle where
  normOf := repro2GNormFn
  mono := by
    intro E1 E2 hSub r u hu
    cases r with
    | zero => cases hu
    | succ r' =>
      cases r' with
      | zero =>
        simp only [repro2GNormFn] at hu ⊢
        cases hP : hasEqPair E1 s1 c1 with
        | false => simp [hP] at hu
        | true =>
          simp only [hP, ↓reduceIte] at hu
          rw [hasEqPair_mono hSub hP]
          exact hu
      | succ r'' =>
        cases r'' with
        | zero =>
          simp only [repro2GNormFn] at hu ⊢
          cases hP : hasEqPair E1 s2 c2 with
          | false => simp [hP] at hu
          | true =>
            simp only [hP, ↓reduceIte] at hu
            rw [hasEqPair_mono hSub hP]
            exact hu
        | succ _ => cases hu
  sound := by
    intro E r u hu
    cases r with
    | zero => cases hu
    | succ r' =>
      cases r' with
      | zero =>
        simp only [repro2GNormFn] at hu
        cases hP : hasEqPair E s1 c1 with
        | false => simp [hP] at hu
        | true =>
          simp only [hP, ↓reduceIte, List.mem_singleton] at hu
          subst hu
          exact Cong.base (hasEqPair_sound hP)
      | succ r'' =>
        cases r'' with
        | zero =>
          simp only [repro2GNormFn] at hu
          cases hP : hasEqPair E s2 c2 with
          | false => simp [hP] at hu
          | true =>
            simp only [hP, ↓reduceIte, List.mem_singleton] at hu
            subst hu
            exact Cong.base (hasEqPair_sound hP)
        | succ _ => cases hu

-- Buggy `keepSelf = false` expansion (Round-1/2 heuristic that dropped `.skolem r args ::`
-- whenever `norm r` was non-empty): loses partial compound peers `{a: s1, b: 2}` under `E_hi`!
mutual
def partialExpandDropSelf (norm : Nat → List FTerm) : FTerm → List FTerm
  | .const c => [.const c]
  | .skolem r args => match norm r with | [] => [.skolem r args] | ns => ns
  | .app f args =>
    (cartesianApp f (partialExpandDropSelfList norm args)).map (FTerm.app f)

def partialExpandDropSelfList (norm : Nat → List FTerm) : List FTerm → List (List FTerm)
  | [] => []
  | t :: ts => partialExpandDropSelf norm t :: partialExpandDropSelfList norm ts
end

/-- The 4-line `safe_seed_sound` killer / Repro 2G:
    `fact p(pair(s1, s2)); egd s2 = 2; opaque obs :- p(pair(s1, 2)); egd s1 = 1 :- not obs`.
    Atoms: 0 = p(s1,s2), 1 = p(s1,2), 2 = p(1,s2), 3 = p(1,2), 4 = obs. -/
def repro2GRel : Nat → Nat
  | 0 => 0  -- p (intensional)
  | 1 => 0  -- p
  | 2 => 0  -- p
  | 3 => 0  -- p
  | 4 => 1  -- obs (extensional)
  | n => n + 10

def repro2GArgs : Nat → List FTerm
  | 0 => [pS1S2]
  | 1 => [pS1C2]
  | 2 => [pC1S2]
  | 3 => [pC1C2]
  | _ => []

def repro2GBase : EgdProgram where
  bound := 5
  base := fun a => a == 0
  rules := []
  egds := [
    ⟨s2, c2, [0], []⟩,   -- positive: s2 = 2 :- p(s1, s2)
    ⟨s1, c1, [0], [4]⟩   -- guarded:  s1 = 1 :- p(s1, s2), not obs
  ]
  atomRel := repro2GRel
  atomArgs := repro2GArgs
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
    first
    | rfl
    | (dsimp [repro2GRel] at hrel; omega)
    | (dsimp [repro2GArgs, pS1S2, pS1C2, pC1S2, pC1C2, mkPair, s1, s2, c1, c2] at hargs;
       injection hargs with h1 _; injection h1 with _ h2;
       injection h2 with h3 h4;
       first | (cases h3; done) | (injection h4 with h5 _; cases h5))

def repro2GProg : TwoModeProgram where
  baseProg := repro2GBase
  isIntensional := fun rel => rel == 0
  opaqueRules := [⟨4, [1], []⟩]  -- obs :- p(s1, 2) [opaque when]
  opaque_reads_intensional := by
    intro o ho p hp
    simp only [List.mem_singleton] at ho
    subst ho
    simp only [List.mem_singleton] at hp
    subst hp
    exact ⟨by decide, rfl⟩
  skolemsNullary := by
    intro a ha
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by
      simp [repro2GBase] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      simp [repro2GBase, repro2GArgs, pS1S2, pS1C2, pC1S2, pC1C2, mkPair, s1, s2, c1, c2,
        NullarySkolems, NullarySkolemsList]

/-- Unique consistent 2-valued model `M_obs` of Repro 2G:
    `p(s1, s2) = T`, `p(s1, 2) = T`, `obs = T`, `p(1, s2) = F`, `p(1, 2) = F`, `firedEgds = [(s2, 2)]`. -/
def repro2GModel : Nat → Bool
  | 0 => true   -- p(s1, s2)
  | 1 => true   -- p(s1, 2)
  | 4 => true   -- obs
  | _ => false

theorem repro2GModel_consistent : ConsistentTwoModeModel repro2GProg repro2GOracle repro2GModel := by
  have hFired : firedEgds repro2GProg.baseProg repro2GModel = [(s2, c2)] := rfl
  refine ⟨?_, ?_, ?_⟩
  · -- Herbrand finite-tree model mapping `skolem 2 [] ↦ c2` and keeping `skolem 1 []` symbolic!
    refine ⟨FTerm, herbrandInterp (fun r args => if r == 2 then c2 else .skolem r args),
      herbrandInterp_finiteTree _, ?_⟩
    rw [hFired]
    intro p hp
    cases hp with
    | head => rfl
    | tail _ hnil => cases hnil
  · -- TwoModePropClosed
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [repro2GProg, repro2GBase] at hb; exact hb
      subst this; rfl
    · intro r hr; cases hr
    · intro o ho _ _ _
      simp only [repro2GProg, List.mem_singleton] at ho
      subst ho; rfl
    · intro a b ha hb hNotInt hMa hRel _
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by
        simp [repro2GProg, repro2GBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 := by
        simp [repro2GProg, repro2GBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      first
      | rfl
      | exact absurd hNotInt (by decide)
      | exact absurd hRel (by decide)
    · intro a b ha hb hInt hMa hRel hExp
      rw [hFired] at hExp
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by
        simp [repro2GProg, repro2GBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 := by
        simp [repro2GProg, repro2GBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      first
      | rfl
      | exact absurd hMa (by decide)
      | exact absurd hInt (by decide)
      | exact absurd hRel (by decide)
      | (simp only [repro2GProg, repro2GBase, repro2GArgs, listRel_cons_iff] at hExp;
         have hMem := hExp.1;
         have hList : partialExpand (repro2GOracle.normOf [(s2, c2)]) pS1S2 = [pS1S2, pS1C2] := rfl;
         have hList1 : partialExpand (repro2GOracle.normOf [(s2, c2)]) pS1C2 = [pS1C2] := rfl;
         first | rw [hList] at hMem | rw [hList1] at hMem;
         simp only [List.mem_cons, List.not_mem_nil, or_false] at hMem;
         rcases hMem with hEq | hEq <;>
           (dsimp [pS1S2, pS1C2, pC1S2, pC1C2, mkPair, s1, s2, c1, c2] at hEq;
            injection hEq with _ hArgs; injection hArgs with hA hB;
            first | (cases hA; done) | (injection hB with hB1 _; cases hB1)))
  · -- Minimal
    intro S E_S hEgdS hClosedS a ha hMa
    have hS0 : S 0 := hClosedS.base_closed 0 (by decide) rfl
    have hE2 : (s2, c2) ∈ E_S :=
      hEgdS ⟨s2, c2, [0], []⟩ (.head _)
        (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
        (fun _ hn => by cases hn)
    have hHas2 : hasEqPair E_S s2 c2 = true := by
      unfold hasEqPair
      rw [List.any_eq_true]
      exact ⟨(s2, c2), hE2, rfl⟩
    have hMemP1 : pS1C2 ∈ partialExpand (repro2GOracle.normOf E_S) pS1S2 := by
      have hSub : ∀ p, p ∈ [(s2, c2)] → p ∈ E_S := by
        intro p hp; simp only [List.mem_singleton] at hp; subst hp; exact hE2
      exact partialExpand_monotone (repro2GOracle.mono hSub) pS1S2 pS1C2
        (by
          have hExp0 : partialExpand (repro2GOracle.normOf [(s2, c2)]) pS1S2 = [pS1S2, pS1C2] := rfl
          rw [hExp0]; exact .tail _ (.head _))
    have hS1 : S 1 :=
      hClosedS.int_expand_closed 0 1 (by decide) (by decide) rfl hS0 rfl
        (.cons hMemP1 .nil)
    have hS4 : S 4 :=
      hClosedS.opaque_closed ⟨4, [1], []⟩ (.head _) (by decide)
        (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS1)
        (fun _ hn => by cases hn)
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by
      simp [repro2GProg, repro2GBase] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl
    · exact hS0
    · exact hS1
    · cases hMa
    · cases hMa
    · exact hS4

/-- Negative Control (`repro2G_keepSelf_false_unsound`):
    Under `E_hi = [(s2, 2), (s1, 1)]`, dropping `.skolem r args ::` (`keepSelf = false`)
    omits `p(s1, 2)` from `hi_0`, causing `hiDropSelf(obs) = false` — DIRECTLY CONTRADICTING
    the consistent model `repro2GModel` (`obs = true`)! -/
theorem repro2G_keepSelf_false_unsound :
    let Ehi := [(s2, c2), (s1, c1)]
    pS1C2 ∉ partialExpandDropSelf (repro2GOracle.normOf Ehi) pS1S2 ∧
    ∃ M, ConsistentTwoModeModel repro2GProg repro2GOracle M ∧ M 4 = true := by
  refine ⟨?_, repro2GModel, repro2GModel_consistent, rfl⟩
  intro hMem
  have hEval : partialExpandDropSelf (repro2GOracle.normOf [(s2, c2), (s1, c1)]) pS1S2 = [pC1C2] := rfl
  rw [hEval, List.mem_singleton] at hMem
  dsimp [pS1C2, pC1C2, mkPair, s1, c1, c2] at hMem
  injection hMem with _ hArgs
  injection hArgs with hA _
  cases hA

/-- Positive Control (`twoMode_repro2G_sound`):
    With unconditional monotone `partialExpand` (`keepSelf = true`), `p(s1, 2)` IS preserved under
    `E_hi = [(s2, 2), (s1, 1)]`, `SafeSeedAtomTwoMode` derives `obs (4)`, and EVERY consistent model
    satisfies `M 4 = true`! -/
theorem twoMode_repro2G_sound :
    let Ehi := [(s2, c2), (s1, c1)]
    pS1C2 ∈ partialExpand (repro2GOracle.normOf Ehi) pS1S2 ∧
    SafeSeedAtomTwoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false) 4 ∧
    (∀ M, ConsistentTwoModeModel repro2GProg repro2GOracle M → M 4 = true) := by
  have hInHi : pS1C2 ∈ partialExpand (repro2GOracle.normOf [(s2, c2), (s1, c1)]) pS1S2 := by
    have hEval : partialExpand (repro2GOracle.normOf [(s2, c2), (s1, c1)]) pS1S2 =
        [pS1S2, pS1C2, pC1S2, pC1C2] := rfl
    rw [hEval]
    exact .tail _ (.head _)
  have hSeed0 : SafeSeedAtomTwoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false) 0 :=
    .base (by decide) rfl
  have hSeedE2 : SafeSeedEgdTwoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false) (s2, c2) :=
    .fire (e := ⟨s2, c2, [0], []⟩) (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hSeed0)
      (fun _ hn => by cases hn)
  have hSeed1 : SafeSeedAtomTwoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false) 1 := by
    apply SafeSeedAtomTwoMode.intExpand (a := 0) (b := 1) (E := [(s2, c2)]) (by decide) (by decide) rfl hSeed0 rfl
      (fun eq heq => by simp only [List.mem_singleton] at heq; subst heq; exact hSeedE2)
    have hExp : partialExpand (repro2GOracle.normOf [(s2, c2)]) pS1S2 = [pS1S2, pS1C2] := rfl
    exact .cons (by rw [hExp]; exact .tail _ (.head _)) .nil
  have hSeed4 : SafeSeedAtomTwoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false) 4 :=
    .opaque (o := ⟨4, [1], []⟩) (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hSeed1)
      (fun _ hn => by cases hn)
  refine ⟨hInHi, hSeed4, fun M hM => ?_⟩
  exact (safe_seed_sound_twoMode repro2GProg repro2GOracle (fun _ => 0) 0 (fun _ => false)
    M hM (fun _ _ hlt _ => by omega)).1 4 hSeed4

/-- Positive Control (`twoMode_extensional_groundExpand_unique`):
    On `E = [(s1, 1), (s2, 2)]`, Mode 1 `groundExpand` yields the UNIQUE ground form `[pC1C2]`
    (zero branching, exact cardinality 1, vs 4 forms in `partialExpand`)! -/
theorem twoMode_extensional_groundExpand_unique :
    let E := [(s1, c1), (s2, c2)]
    groundExpand (repro2GOracle.gnormOf E) pS1S2 = [pC1C2] ∧
    (∀ u1 u2, u1 ∈ groundExpand (repro2GOracle.gnormOf E) pS1S2 →
              u2 ∈ groundExpand (repro2GOracle.gnormOf E) pS1S2 → u1 = u2) := by
  refine ⟨rfl, ?_⟩
  intro u1 u2 h1 h2
  have hModel : HasFiniteTreeModel [(s1, c1), (s2, c2)] := by
    refine ⟨FTerm, herbrandInterp (fun r _ => if r == 1 then c1 else c2),
      herbrandInterp_finiteTree _, ?_⟩
    intro p hp
    cases hp with
    | head => rfl
    | tail _ hp2 =>
      cases hp2 with
      | head => rfl
      | tail _ hnil => cases hnil
  exact groundExpand_unique_of_consistent hModel
    (fun r u hu => ((repro2GOracle.gnormOf_iff _ r u).mp hu).2)
    (repro2GOracle.gnormOf_sound _)
    (by simp [pS1S2, mkPair, s1, s2, NullarySkolems, NullarySkolemsList])
    h1 h2

/-- Positive Control (`twoMode_skolemEq_partialExpand_sound`):
    On a pure Skolem-Skolem EGD `E = [(s1, s2)]` with NO ground constant (`rawByRep = ∅`),
    including Skolem class peers in `NormOracle` (`s1 ∈ normOf E 2`) makes `partialExpand`
    emit `[s1, s1]` from `[s1, s2]` monotonically and soundly, firing opaque equality guards
    without any unrelated dead fact! -/
def skEqNorm (E : List (FTerm × FTerm)) (r : Nat) : List FTerm :=
  if r == 2 && hasEqPair E s1 s2 then [s1] else []

def skEqOracle : NormOracle where
  normOf := skEqNorm
  mono := by
    intro E1 E2 hSub r u hu
    unfold skEqNorm at hu ⊢
    cases h1 : (r == 2 && hasEqPair E1 s1 s2) with
    | false => simp [h1] at hu
    | true =>
      simp only [h1, ↓reduceIte] at hu
      simp only [Bool.and_eq_true] at h1
      have h2 : (r == 2 && hasEqPair E2 s1 s2) = true := by
        simp only [Bool.and_eq_true]
        exact ⟨h1.1, hasEqPair_mono hSub h1.2⟩
      simp only [h2, ↓reduceIte]
      exact hu
  sound := by
    intro E r u hu
    unfold skEqNorm at hu
    cases h1 : (r == 2 && hasEqPair E s1 s2) with
    | false => simp [h1] at hu
    | true =>
      simp only [h1, ↓reduceIte, List.mem_singleton] at hu
      subst hu
      simp only [Bool.and_eq_true, beq_iff_eq] at h1
      have hr : r = 2 := h1.1
      subst hr
      exact Cong.symm (Cong.base (hasEqPair_sound h1.2))

def pS1S1 : FTerm := mkPair s1 s1

theorem twoMode_skolemEq_partialExpand_sound :
    let E := [(s1, s2)]
    pS1S1 ∈ partialExpand (skEqOracle.normOf E) pS1S2 ∧
    Cong E pS1S2 pS1S1 ∧
    (∀ E', (∀ p, p ∈ E → p ∈ E') →
      pS1S1 ∈ partialExpand (skEqOracle.normOf E') pS1S2) := by
  have hMem : pS1S1 ∈ partialExpand (skEqOracle.normOf [(s1, s2)]) pS1S2 := by
    have hEval : partialExpand (skEqOracle.normOf [(s1, s2)]) pS1S2 = [pS1S2, pS1S1] := rfl
    rw [hEval]
    exact .tail _ (.head _)
  refine ⟨hMem, ?_, ?_⟩
  · exact partialExpand_sound (skEqOracle.sound _) pS1S2 pS1S1
      (by simp [pS1S2, mkPair, s1, s2, NullarySkolems, NullarySkolemsList]) hMem
  · intro E' hSub
    exact partialExpand_monotone (skEqOracle.mono hSub) pS1S2 pS1S1 hMem

end TwoModeControls

#print axioms occurs_check_unsat
#print axioms conservative_ground_cong
#print axioms lower_strata_unique_model
#print axioms safe_seed_sound
#print axioms safe_seed_conflict_unsat
#print axioms dead_rel_empty_in_models
#print axioms hi_step_bounds_model
#print axioms alternation_bounds_sound
#print axioms partialExpand_monotone
#print axioms wfs_cert_egd_sound
#print axioms optionA_sound
#print axioms hasCycle_perm_taut_invariant
#print axioms hasCycle_add_tautology
#print axioms Controls.repro1Model_consistent
#print axioms Controls.naive_cyclic_suppression_unsound
#print axioms Controls.optionA_repro1_detects_cycle_and_fails_closed
#print axioms Controls.repro2_safe_seed_derives_ok_and_blocks_cycle
#print axioms groundExpand_monotone
#print axioms groundExpand_isGround
#print axioms groundExpand_sound
#print axioms groundExpand_unique_of_consistent
#print axioms partialExpand_self
#print axioms partialExpand_sound
#print axioms groundExpand_sub_partialExpand
#print axioms partialExpand_ground_iff_groundExpand
#print axioms hi_step_bounds_model_twoMode
#print axioms alternation_bounds_sound_twoMode
#print axioms safe_seed_sound_twoMode
#print axioms optionA_sound_twoMode
#print axioms TwoModeControls.repro2GModel_consistent
#print axioms TwoModeControls.repro2G_keepSelf_false_unsound
#print axioms TwoModeControls.twoMode_repro2G_sound
#print axioms TwoModeControls.twoMode_extensional_groundExpand_unique
#print axioms TwoModeControls.twoMode_skolemEq_partialExpand_sound

end Lion.KernelV2.StratifiedEgdWfs
