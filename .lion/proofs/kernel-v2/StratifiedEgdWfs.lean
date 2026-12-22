import ChaseEUF
import DeBruijnKernel

/- KERNEL.P7 (StratifiedEgdWfs — Option A + Mode-1 / 3-Valued Opaque Specification).
   Formalizes Lion's stratified, positive-seeded, acyclic-hiCong WFS+EGD boundary,
   Mode-1 unique ground normalization (`groundNormalizeEnv`), 3-valued over-approximated
   opaque `when`/`bind` semantics (`opaqueWhenLo`/`opaqueWhenHi`/`.unresolvedOpaqueBind`),
   and fail-closed semantics on unstratified cyclic EGDs.
   Proves constructively (0 sorry, 0 custom axioms, 0 Classical.choice):
   1. Finite-tree occurs-check unsatisfiability (`occurs_check_unsat`) and
      conservative extension of consistent EGDs on Skolem-free ground terms
      (`conservative_ground_cong`).
   2. Unique 2-valued lower-strata agreement (`lower_strata_unique_model`),
      safe/positive seed soundness (`safe_seed_sound`), and early seed conflict
      unsatisfiability (`safe_seed_conflict_unsat`).
   3. Acyclic-hiCong WFS+EGD alternation soundness (`alternation_bounds_sound`),
      Mode-1 unique ground normalization (`groundNormalizeEnv_*`, functional consistency),
      and De Bruijn WFS certificate soundness (`wfs_cert_egd_sound`).
   4. Honest FOL+Equality+Opaque 3-valued soundness (`opaqueWhenLo_monotone`,
      `opaqueWhenHi_antitone`, `hi_step_bounds_model_opaque`, `alternation_bounds_sound_opaque`,
      `safe_seed_sound_opaque`, `optionA_opaque_sound`) and exact order/tautology invariance
      (`hasCycle_perm_taut_invariant`).
   5. Constructive negative and positive controls covering Repro 1, Repro 2, Blocker 4
      functional consistency, Blocker 1 `capEnv` stratification, T8 anti-monotone `when`,
      Blocker 1 ground `capEnv`, and the unresolved-`bind` bomb + Repro 2G. -/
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

/-- Cartesian argument product used by Mode-1 `groundExpand` for `.app` nodes. -/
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

/-! ## 7. Mode-1 Unique Ground Normalization (`groundExpand` & `groundNormalizeEnv`) -/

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
def groundExpand (gnorm : Nat → List FTerm → List FTerm) : FTerm → List FTerm
  | .const c => [.const c]
  | .skolem r args => gnorm r args
  | .app f args =>
    (cartesianApp f (groundExpandList gnorm args)).map (FTerm.app f)

def groundExpandList (gnorm : Nat → List FTerm → List FTerm) : List FTerm → List (List FTerm)
  | [] => []
  | t :: ts => groundExpand gnorm t :: groundExpandList gnorm ts
end

theorem groundExpandList_length (gnorm : Nat → List FTerm → List FTerm) (ts : List FTerm) :
    (groundExpandList gnorm ts).length = ts.length := by
  induction ts with
  | nil => rfl
  | cons _ _ ih => simp [groundExpandList, ih]

-- Unconditional monotonicity of Mode 1 `groundExpand` (holds even if `E2` has a rigid conflict!).
mutual
theorem groundExpand_monotone {g1 g2 : Nat → List FTerm → List FTerm}
    (hSub : ∀ r args u, u ∈ g1 r args → u ∈ g2 r args) :
    ∀ t u, u ∈ groundExpand g1 t → u ∈ groundExpand g2 t
  | .const _, _, hu => hu
  | .skolem r args, u, hu => hSub r args u hu
  | .app f args, u, hu => by
    simp only [groundExpand, List.mem_map] at hu ⊢
    rcases hu with ⟨ls, hls, hEq⟩
    refine ⟨ls, ?_, hEq⟩
    apply cartesianApp_mono f
      (by rw [groundExpandList_length, groundExpandList_length]) _ ls hls
    exact groundExpandList_monotone hSub args

theorem groundExpandList_monotone {g1 g2 : Nat → List FTerm → List FTerm}
    (hSub : ∀ r args u, u ∈ g1 r args → u ∈ g2 r args) :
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
theorem groundExpand_isGround {gnorm : Nat → List FTerm → List FTerm}
    (hG : ∀ r args u, u ∈ gnorm r args → IsGround u) :
    ∀ t u, u ∈ groundExpand gnorm t → IsGround u
  | .const _, u, hu => by
    simp only [groundExpand, List.mem_singleton] at hu
    subst hu; trivial
  | .skolem r args, u, hu => hG r args u hu
  | .app f args, u, hu => by
    simp only [groundExpand, List.mem_map] at hu
    rcases hu with ⟨ls, hls, rfl⟩
    exact groundExpandList_isGround hG args ls ((mem_cartesianApp_iff f _ _).mp hls)

theorem groundExpandList_isGround {gnorm : Nat → List FTerm → List FTerm}
    (hG : ∀ r args u, u ∈ gnorm r args → IsGround u) :
    ∀ (args ls : List FTerm),
      ListRel (fun x xs => x ∈ xs) ls (groundExpandList gnorm args) → IsGroundList ls
  | [], [], .nil => trivial
  | a :: as, l :: ls, .cons hl htl =>
    ⟨groundExpand_isGround hG a l hl, groundExpandList_isGround hG as ls htl⟩
end

-- Every term produced by `groundExpand` is EUF-congruent to the input term (supports arbitrary parametric Skolems!).
mutual
theorem groundExpand_sound {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm → List FTerm}
    (hSound : ∀ r args u, u ∈ gnorm r args → Cong E (.skolem r args) u) :
    ∀ t u, u ∈ groundExpand gnorm t → Cong E t u
  | .const _, u, hu => by
    simp only [groundExpand, List.mem_singleton] at hu
    subst hu; exact Cong.refl _
  | .skolem r args, u, hu => hSound r args u hu
  | .app f args, u, hu => by
    simp only [groundExpand, List.mem_map] at hu
    rcases hu with ⟨ls, hls, rfl⟩
    exact Cong.congApp f
      (groundExpandList_sound hSound args ls ((mem_cartesianApp_iff f _ _).mp hls))

theorem groundExpandList_sound {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm → List FTerm}
    (hSound : ∀ r args u, u ∈ gnorm r args → Cong E (.skolem r args) u) :
    ∀ (args ls : List FTerm),
      ListRel (fun x xs => x ∈ xs) ls (groundExpandList gnorm args) → CongList E args ls
  | [], [], .nil => .nil
  | a :: as, l :: ls, .cons hl htl =>
    .cons (groundExpand_sound hSound a l hl) (groundExpandList_sound hSound as ls htl)
end

/-- Zero-Branching Uniqueness Theorem for Mode 1 `groundExpand`:
    on ANY consistent EGD set (`HasFiniteTreeModel E`), every term (including parametric Skolems)
    has AT MOST ONE ground normal form! -/
theorem groundExpand_unique_of_consistent {E : List (FTerm × FTerm)} {gnorm : Nat → List FTerm → List FTerm}
    (hModel : HasFiniteTreeModel E)
    (hG : ∀ r args u, u ∈ gnorm r args → IsGround u)
    (hSound : ∀ r args u, u ∈ gnorm r args → Cong E (.skolem r args) u)
    {t u1 u2 : FTerm}
    (h1 : u1 ∈ groundExpand gnorm t) (h2 : u2 ∈ groundExpand gnorm t) :
    u1 = u2 := by
  rcases hModel with ⟨D, I, ft, hSat⟩
  have hc : Cong E u1 u2 :=
    Cong.trans (Cong.symm (groundExpand_sound hSound t u1 h1))
      (groundExpand_sound hSound t u2 h2)
  exact conservative_ground_cong ft E hSat
    (groundExpand_isGround hG t u1 h1) (groundExpand_isGround hG t u2 h2) hc


/-- Positive-only Skolem congruence reuse soundness: whenever `E_pos ⊆ firedEgds P M`,
    congruent Skolem arguments denote equal terms in every model satisfying `firedEgds P M`. -/
theorem skolem_reuse_sound_of_pos_subset (P : EgdProgram) (M : Nat → Bool)
    (E_pos : List (FTerm × FTerm))
    (hSub : ∀ eq, eq ∈ E_pos → eq ∈ firedEgds P M)
    (r : Nat) (args1 args2 : List FTerm)
    (hCong : CongList E_pos args1 args2) :
    Cong (firedEgds P M) (.skolem r args1) (.skolem r args2) ∧
    (∀ (D : Type) (I : Interp D),
      SatisfiesEqs I (firedEgds P M) →
      evalTerm I (.skolem r args1) = evalTerm I (.skolem r args2)) := by
  have hSk : Cong (firedEgds P M) (.skolem r args1) (.skolem r args2) :=
    Cong.congSkolem r (congList_mono hSub hCong)
  refine ⟨hSk, ?_⟩
  intro D I hSat
  exact cong_sound I (firedEgds P M) hSat hSk

private theorem nat_beq_self (n : Nat) : (n == n) = true := beq_iff_eq.mpr rfl

-- Reflexivity of decidable `FTerm` equality `ftermEqB`.
mutual
theorem ftermEqB_refl : ∀ t : FTerm, ftermEqB t t = true
  | .const c => nat_beq_self c
  | .app f args => by
    unfold ftermEqB
    rw [nat_beq_self f, ftermListEqB_refl args]
    rfl
  | .skolem r args => by
    unfold ftermEqB
    rw [nat_beq_self r, ftermListEqB_refl args]
    rfl

theorem ftermListEqB_refl : ∀ ts : List FTerm, ftermListEqB ts ts = true
  | [] => rfl
  | t :: ts => by
    unfold ftermListEqB
    rw [ftermEqB_refl t, ftermListEqB_refl ts]
    rfl
end

/-- Pure Mode-1 ground normal-form oracle supporting arbitrary parametric Skolems:
    every output is Skolem-free ground (`IsGround`), EUF-congruent to the Skolem (`Cong E`),
    and monotone in `E`. -/
structure GroundNormOracle where
  gnormOf : List (FTerm × FTerm) → Nat → List FTerm → List FTerm
  mono : ∀ {E1 E2}, (∀ p, p ∈ E1 → p ∈ E2) → ∀ r args u, u ∈ gnormOf E1 r args → u ∈ gnormOf E2 r args
  sound : ∀ E r args u, u ∈ gnormOf E r args → Cong E (.skolem r args) u
  isGround : ∀ E r args u, u ∈ gnormOf E r args → IsGround u

def allFTermEq (g : FTerm) : List FTerm → Bool
  | [] => true
  | x :: xs => ftermEqB g x && allFTermEq g xs

/-- Extracts the unique ground normal form from a Mode-1 candidate list; returns `none` on
    empty (unresolved) or conflicting (`>= 2` distinct ground terms) lists. -/
def uniqueGround? : List FTerm → Option FTerm
  | [] => none
  | g :: rest =>
    match allFTermEq g rest with
    | true => some g
    | false => none

theorem uniqueGround_mem {xs : List FTerm} {g : FTerm} (h : uniqueGround? xs = some g) :
    g ∈ xs := by
  cases xs with
  | nil => cases h
  | cons x rest =>
    simp only [uniqueGround?] at h
    cases ha : allFTermEq x rest with
    | false => rw [ha] at h; cases h
    | true =>
      rw [ha] at h
      have heq : x = g := Option.some.inj h
      subst heq
      exact .head _

private theorem allFTermEq_true {g : FTerm} :
    ∀ (xs : List FTerm), (∀ u, u ∈ xs → u = g) → allFTermEq g xs = true
  | [], _ => rfl
  | x :: xs, h => by
    unfold allFTermEq
    rw [h x (.head _), ftermEqB_refl g, allFTermEq_true xs (fun u hu => h u (.tail _ hu))]
    rfl

theorem uniqueGround_eq_of_all_eq {xs : List FTerm} {g : FTerm}
    (hMem : g ∈ xs) (hAll : ∀ u, u ∈ xs → u = g) :
    uniqueGround? xs = some g := by
  cases xs with
  | nil => cases hMem
  | cons x rest =>
    have hx : x = g := hAll x (.head _)
    subst hx
    have hRest : allFTermEq x rest = true :=
      allFTermEq_true rest (fun u hu => hAll u (.tail _ hu))
    simp only [uniqueGround?]
    rw [hRest]

/-- Mode-1 unique ground normalization of a single term and a combined rule-local environment
    `env = freeVars ++ capVars`. Never forks non-ground Skolems (`NO cartesianApp` over Skolems!). -/
def groundNormalizeTerm (gnorm : Nat → List FTerm → List FTerm) (t : FTerm) : Option FTerm :=
  uniqueGround? (groundExpand gnorm t)

def groundNormalizeEnv (gnorm : Nat → List FTerm → List FTerm) : List FTerm → Option (List FTerm)
  | [] => some []
  | t :: ts =>
    match groundNormalizeTerm gnorm t, groundNormalizeEnv gnorm ts with
    | some g, some gs => some (g :: gs)
    | _, _ => none

theorem groundNormalizeEnv_length {gnorm : Nat → List FTerm → List FTerm}
    {env g : List FTerm} (h : groundNormalizeEnv gnorm env = some g) :
    g.length = env.length := by
  induction env generalizing g with
  | nil =>
    simp only [groundNormalizeEnv, Option.some.injEq] at h
    subst h; rfl
  | cons t ts ih =>
    simp only [groundNormalizeEnv] at h
    cases ht : groundNormalizeTerm gnorm t with
    | none => simp [ht] at h
    | some gt =>
      cases hts : groundNormalizeEnv gnorm ts with
      | none => simp [ht, hts] at h
      | some gts =>
        simp only [ht, hts, Option.some.injEq] at h
        subst h
        simp [ih hts]

theorem groundNormalizeEnv_sound {no : GroundNormOracle} {E : List (FTerm × FTerm)} :
    ∀ {env g : List FTerm},
      groundNormalizeEnv (no.gnormOf E) env = some g → CongList E env g
  | [], g, h => by
    simp only [groundNormalizeEnv, Option.some.injEq] at h
    subst h; exact .nil
  | t :: ts, g, h => by
    simp only [groundNormalizeEnv] at h
    cases ht : groundNormalizeTerm (no.gnormOf E) t with
    | none => simp [ht] at h
    | some gt =>
      cases hts : groundNormalizeEnv (no.gnormOf E) ts with
      | none => simp [ht, hts] at h
      | some gts =>
        simp only [ht, hts, Option.some.injEq] at h
        subst h
        exact .cons (groundExpand_sound (no.sound E) t gt (uniqueGround_mem ht))
          (groundNormalizeEnv_sound hts)

theorem groundNormalizeEnv_isGround {no : GroundNormOracle} {E : List (FTerm × FTerm)} :
    ∀ {env g : List FTerm},
      groundNormalizeEnv (no.gnormOf E) env = some g → IsGroundList g
  | [], g, h => by
    simp only [groundNormalizeEnv, Option.some.injEq] at h
    subst h; trivial
  | t :: ts, g, h => by
    simp only [groundNormalizeEnv] at h
    cases ht : groundNormalizeTerm (no.gnormOf E) t with
    | none => simp [ht] at h
    | some gt =>
      cases hts : groundNormalizeEnv (no.gnormOf E) ts with
      | none => simp [ht, hts] at h
      | some gts =>
        simp only [ht, hts, Option.some.injEq] at h
        subst h
        exact ⟨groundExpand_isGround (no.isGround E) t gt (uniqueGround_mem ht),
               groundNormalizeEnv_isGround hts⟩

private theorem congList_ground_eq {E : List (FTerm × FTerm)}
    (hModel : HasFiniteTreeModel E) :
    ∀ {xs ys : List FTerm}, IsGroundList xs → IsGroundList ys → CongList E xs ys → xs = ys
  | [], [], _, _, .nil => rfl
  | x :: xs, y :: ys, ⟨hGx, hGxs⟩, ⟨hGy, hGys⟩, .cons hxy htl => by
    rcases hModel with ⟨D, I, ft, hSat⟩
    have heq : x = y := conservative_ground_cong ft E hSat hGx hGy hxy
    rw [heq, congList_ground_eq ⟨D, I, ft, hSat⟩ hGxs hGys htl]

theorem groundNormalizeEnv_unique_of_consistent {no : GroundNormOracle}
    {E : List (FTerm × FTerm)} (hModel : HasFiniteTreeModel E)
    {env g1 g2 : List FTerm}
    (h1 : groundNormalizeEnv (no.gnormOf E) env = some g1)
    (hCong2 : CongList E env g2) (hG2 : IsGroundList g2) :
    g1 = g2 :=
  congList_ground_eq hModel
    (groundNormalizeEnv_isGround h1) hG2
    (congList_trans (congList_symm (groundNormalizeEnv_sound h1)) hCong2)

theorem groundNormalizeEnv_monotone {no : GroundNormOracle}
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2)
    (hModel2 : HasFiniteTreeModel E2) :
    ∀ {env g : List FTerm},
      groundNormalizeEnv (no.gnormOf E1) env = some g →
      groundNormalizeEnv (no.gnormOf E2) env = some g
  | [], g, h => h
  | t :: ts, g, h => by
    simp only [groundNormalizeEnv] at h ⊢
    cases ht : groundNormalizeTerm (no.gnormOf E1) t with
    | none => simp [ht] at h
    | some gt =>
      cases hts : groundNormalizeEnv (no.gnormOf E1) ts with
      | none => simp [ht, hts] at h
      | some gts =>
        simp only [ht, hts, Option.some.injEq] at h
        subst h
        have hMem2 : gt ∈ groundExpand (no.gnormOf E2) t :=
          groundExpand_monotone (no.mono hSub) t gt (uniqueGround_mem ht)
        have ht2 : groundNormalizeTerm (no.gnormOf E2) t = some gt :=
          uniqueGround_eq_of_all_eq hMem2 (fun u hu =>
            groundExpand_unique_of_consistent hModel2 (no.isGround E2) (no.sound E2) hu hMem2)
        have hts2 : groundNormalizeEnv (no.gnormOf E2) ts = some gts :=
          groundNormalizeEnv_monotone hSub hModel2 hts
        rw [ht2, hts2]

private theorem congList_get {E : List (FTerm × FTerm)} :
    ∀ {xs ys : List FTerm}, CongList E xs ys →
      ∀ (i : Nat) (hx : i < xs.length) (hy : i < ys.length), Cong E xs[i] ys[i]
  | [], [], .nil, _, hx, _ => by cases hx
  | _ :: _, _ :: _, .cons h1 _, 0, _, _ => h1
  | _ :: _, _ :: _, .cons _ htl, i + 1, hx, hy =>
    congList_get htl i (Nat.lt_of_succ_lt_succ hx) (Nat.lt_of_succ_lt_succ hy)

private theorem isGroundList_get :
    ∀ {xs : List FTerm}, IsGroundList xs →
      ∀ (i : Nat) (hx : i < xs.length), IsGround xs[i]
  | [], _, _, hx => by cases hx
  | _ :: _, ⟨h1, _⟩, 0, _ => h1
  | _ :: _, ⟨_, htl⟩, i + 1, hx => isGroundList_get htl i (Nat.lt_of_succ_lt_succ hx)

/-- Blocker-4 Functional Consistency Theorem (`groundNormalizeEnv_functional_consistency`):
    under ANY consistent EGD set, if two slots `i, j` in a rule environment are EGD-congruent
    (including identical Skolem occurrences `env[i] = env[j] = s1`), then `groundNormalizeEnv`
    MUST assign them the EXACT SAME ground value `g[i] = g[j]`. -/
theorem groundNormalizeEnv_functional_consistency {no : GroundNormOracle}
    {E : List (FTerm × FTerm)} (hModel : HasFiniteTreeModel E)
    {env g : List FTerm}
    (hNorm : groundNormalizeEnv (no.gnormOf E) env = some g)
    (i j : Nat) (hi : i < env.length) (hj : j < env.length)
    (hgi : i < g.length) (hgj : j < g.length)
    (hCong : Cong E env[i] env[j]) :
    g[i] = g[j] := by
  rcases hModel with ⟨D, I, ft, hSat⟩
  have hCL := groundNormalizeEnv_sound hNorm
  have hGL := groundNormalizeEnv_isGround hNorm
  have hGi := congList_get hCL i hi hgi
  have hGj := congList_get hCL j hj hgj
  have hEq : Cong E g[i] g[j] := Cong.trans (Cong.symm hGi) (Cong.trans hCong hGj)
  exact conservative_ground_cong ft E hSat (isGroundList_get hGL i hgi) (isGroundList_get hGL j hgj) hEq

/-! ## 8. Honest FOL+Equality+Opaque 3-Valued WFS+EGD Soundness -/

/-- An opaque `when` rule `head :- posBody, not negBody, when pred(env)`, where `env`
    carries the combined rule-local logic variables and captured Skolems (`freeVars ++ capEnv`). -/
structure OpaqueWhenRule where
  head : Nat
  posBody : List Nat
  negBody : List Nat
  env : List FTerm
  pred : List FTerm → Bool

/-- An opaque non-constructor `bind` rule `head(out) :- posBody, not negBody, bind ?y fn(env)`. -/
structure OpaqueBindRule where
  headRel : Nat
  posBody : List Nat
  negBody : List Nat
  env : List FTerm
  fn : List FTerm → Option FTerm
  headOf : FTerm → Option Nat

/-- Full Option-A WFS+EGD program with honest opaque `when` and non-constructor `bind` rules. -/
structure OpaqueEgdProgram where
  baseProg : EgdProgram
  whenRules : List OpaqueWhenRule
  bindRules : List OpaqueBindRule
  bind_head_rel : ∀ b, b ∈ bindRules → ∀ v a, b.headOf v = some a →
    a < baseProg.bound ∧ baseProg.atomRel a = b.headRel

/-- Ground-extensional interpretation of opaque Lisp `when`/`bind` expressions under EGD set `E`:
    agrees with exact ground evaluation `pred g` / `fn g` on every environment congruent to a
    ground list `g` (ground Leibniz extensionality), and is unconstrained on non-ground envs. -/
structure OpaqueInterp (E : List (FTerm × FTerm)) where
  evalWhen : (List FTerm → Bool) → List FTerm → Bool
  evalBind : (List FTerm → Option FTerm) → List FTerm → Option FTerm
  when_ground_ext : ∀ pred env g, CongList E env g → IsGroundList g → evalWhen pred env = pred g
  bind_ground_ext : ∀ fn env g, CongList E env g → IsGroundList g → evalBind fn env = fn g

/-- 3-valued opaque `when` evaluation in `lo`/`seed`: fires iff all inputs uniquely ground-normalize
    under `E` and `pred` holds on that unique ground vector. -/
def opaqueWhenLo (pred : List FTerm → Bool)
    (gnorm : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=
  match groundNormalizeEnv gnorm env with
  | some g => pred g
  | none => false

/-- 3-valued opaque `when` over-approximation in `hi`: evaluates `pred` iff all inputs uniquely
    ground-normalize under the sound lower-bound `E_lo`, and over-approximates `true` otherwise. -/
def opaqueWhenHi (pred : List FTerm → Bool)
    (gnormLo : Nat → List FTerm → List FTerm) (env : List FTerm) : Bool :=
  match groundNormalizeEnv gnormLo env with
  | some g => pred g
  | none => true

/-- 3-valued opaque non-constructor `bind` evaluation in `lo`/`seed`: evaluates `fn` iff all inputs
    uniquely ground-normalize under `E`. -/
def opaqueBindLo (fn : List FTerm → Option FTerm)
    (gnorm : Nat → List FTerm → List FTerm) (env : List FTerm) : Option FTerm :=
  match groundNormalizeEnv gnorm env with
  | some g => fn g
  | none => none

/-- Unconditional monotonicity of `opaqueWhenLo` on consistent EGD extensions — holds for
    ARBITRARY predicates `pred`, including anti-monotone `not (= ?x 1)`! -/
theorem opaqueWhenLo_monotone {no : GroundNormOracle} (pred : List FTerm → Bool)
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) (hModel2 : HasFiniteTreeModel E2)
    (env : List FTerm)
    (hLo : opaqueWhenLo pred (no.gnormOf E1) env = true) :
    opaqueWhenLo pred (no.gnormOf E2) env = true := by
  unfold opaqueWhenLo at hLo ⊢
  cases h1 : groundNormalizeEnv (no.gnormOf E1) env with
  | none => simp [h1] at hLo
  | some g =>
    simp only [h1] at hLo
    rw [groundNormalizeEnv_monotone hSub hModel2 h1]
    exact hLo

/-- Antitonicity of `opaqueWhenHi` in `E_lo` on consistent EGD extensions! -/
theorem opaqueWhenHi_antitone {no : GroundNormOracle} (pred : List FTerm → Bool)
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2) (hModel2 : HasFiniteTreeModel E2)
    (env : List FTerm)
    (hHi2 : opaqueWhenHi pred (no.gnormOf E2) env = true) :
    opaqueWhenHi pred (no.gnormOf E1) env = true := by
  unfold opaqueWhenHi at hHi2 ⊢
  cases h1 : groundNormalizeEnv (no.gnormOf E1) env with
  | none => rfl
  | some g =>
    rw [groundNormalizeEnv_monotone hSub hModel2 h1] at hHi2
    exact hHi2

theorem opaqueWhenLo_sound {no : GroundNormOracle} (pred : List FTerm → Bool)
    {Elo EM : List (FTerm × FTerm)} (hSub : ∀ p, p ∈ Elo → p ∈ EM)
    (OI : OpaqueInterp EM) (env : List FTerm)
    (hLo : opaqueWhenLo pred (no.gnormOf Elo) env = true) :
    OI.evalWhen pred env = true := by
  unfold opaqueWhenLo at hLo
  cases h1 : groundNormalizeEnv (no.gnormOf Elo) env with
  | none => simp [h1] at hLo
  | some g =>
    simp only [h1] at hLo
    rw [OI.when_ground_ext pred env g (congList_mono hSub (groundNormalizeEnv_sound h1))
          (groundNormalizeEnv_isGround h1)]
    exact hLo

theorem opaqueWhenHi_sound {no : GroundNormOracle} (pred : List FTerm → Bool)
    {Elo EM : List (FTerm × FTerm)} (hSub : ∀ p, p ∈ Elo → p ∈ EM)
    (OI : OpaqueInterp EM) (env : List FTerm)
    (hM : OI.evalWhen pred env = true) :
    opaqueWhenHi pred (no.gnormOf Elo) env = true := by
  unfold opaqueWhenHi
  cases h1 : groundNormalizeEnv (no.gnormOf Elo) env with
  | none => rfl
  | some g =>
    dsimp only
    rw [← OI.when_ground_ext pred env g (congList_mono hSub (groundNormalizeEnv_sound h1))
          (groundNormalizeEnv_isGround h1)]
    exact hM

theorem opaqueBindLo_sound {no : GroundNormOracle} (fn : List FTerm → Option FTerm)
    {Elo EM : List (FTerm × FTerm)} (hSub : ∀ p, p ∈ Elo → p ∈ EM)
    (OI : OpaqueInterp EM) (env : List FTerm) {v : FTerm}
    (hLo : opaqueBindLo fn (no.gnormOf Elo) env = some v) :
    OI.evalBind fn env = some v := by
  unfold opaqueBindLo at hLo
  cases h1 : groundNormalizeEnv (no.gnormOf Elo) env with
  | none => simp [h1] at hLo
  | some g =>
    simp only [h1] at hLo
    rw [OI.bind_ground_ext fn env g (congList_mono hSub (groundNormalizeEnv_sound h1))
          (groundNormalizeEnv_isGround h1)]
    exact hLo

/-- Pure Mode-1 extensional semantic interpretation of an atom set `S` modulo `CongList E`. -/
def extInterp (P : EgdProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool) (a : Nat) : Prop :=
  ∃ a', a' < P.bound ∧ S a' = true ∧ P.atomRel a' = P.atomRel a ∧
    CongList E (P.atomArgs a') (P.atomArgs a)

theorem extInterp_of_mem (P : EgdProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool)
    {a : Nat} (ha : a < P.bound) (hS : S a = true) :
    extInterp P E S a :=
  ⟨a, ha, hS, rfl, congList_refl _⟩

theorem extInterp_cong (P : EgdProgram) (E : List (FTerm × FTerm)) (S : Nat → Bool)
    {a b : Nat} (hRel : P.atomRel a = P.atomRel b)
    (hA : extInterp P E S a) (hCong : CongList E (P.atomArgs a) (P.atomArgs b)) :
    extInterp P E S b := by
  rcases hA with ⟨a', ha', hSa', hRel', hCong'⟩
  exact ⟨a', ha', hSa', hRel'.trans hRel, congList_trans hCong' hCong⟩

/-- Honest semantic closure for a full `OpaqueEgdProgram` under ground-extensional `OI`. -/
structure OpaquePropClosed (P : OpaqueEgdProgram) (negCtx : Nat → Bool)
    (EM : List (FTerm × FTerm)) (OI : OpaqueInterp EM)
    (E : List (FTerm × FTerm)) (S : Nat → Prop) : Prop where
  base_closed : ∀ a, a < P.baseProg.bound → P.baseProg.base a = true → S a
  rule_closed : ∀ r, r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
    (∀ p, p ∈ r.posBody → S p) →
    (∀ n, n ∈ r.negBody → negCtx n = false) →
    S r.head
  when_closed : ∀ w, w ∈ P.whenRules → w.head < P.baseProg.bound →
    (∀ p, p ∈ w.posBody → S p) →
    (∀ n, n ∈ w.negBody → negCtx n = false) →
    OI.evalWhen w.pred w.env = true →
    S w.head
  bind_closed : ∀ b, b ∈ P.bindRules →
    (∀ p, p ∈ b.posBody → S p) →
    (∀ n, n ∈ b.negBody → negCtx n = false) →
    ∀ v a, OI.evalBind b.fn b.env = some v → b.headOf v = some a → a < P.baseProg.bound →
    S a
  cong_closed : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    S a → P.baseProg.atomRel a = P.baseProg.atomRel b →
    CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    S b

/-- Consistent, minimal 2-valued FOL+Equality+Opaque model of `P`. -/
structure ConsistentOpaqueModel (P : OpaqueEgdProgram) (M : Nat → Bool)
    (OI : OpaqueInterp (firedEgds P.baseProg M)) : Prop where
  sat : HasFiniteTreeModel (firedEgds P.baseProg M)
  closed : OpaquePropClosed P M (firedEgds P.baseProg M) OI (firedEgds P.baseProg M) (fun a => M a = true)
  minimal : ∀ (S : Nat → Prop) (E_S : List (FTerm × FTerm)),
    (∀ e, e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → S p) →
      (∀ n, n ∈ e.negBody → M n = false) →
      (e.lhs, e.rhs) ∈ E_S) →
    OpaquePropClosed P M (firedEgds P.baseProg M) OI E_S S →
    ∀ a, a < P.baseProg.bound → M a = true → S a

/-- Stratification boundary (`computeEgdStratification`):
    every `when` rule with non-empty `env` (including 0-arity `pos` + `capEnv`, closing Blocker 1!)
    and every `bind` rule MUST reside at or above `egdStratum` (never in `preRels`). -/
structure OpaqueStratified (P : OpaqueEgdProgram) (relStratum : Nat → Nat) (egdStratum : Nat) : Prop where
  base_strat : StratifiedPrefix P.baseProg relStratum egdStratum
  when_above_egd : ∀ w, w ∈ P.whenRules → w.env ≠ [] →
    egdStratum ≤ relStratum (P.baseProg.atomRel w.head)
  bind_above_egd : ∀ b, b ∈ P.bindRules →
    egdStratum ≤ relStratum b.headRel

/-- Runtime upper-bound closure (`hiStep`) using Mode-1 `groundExpand` + 3-valued `opaqueWhenHi`
    evaluated against `E_lo` + zero unresolved active opaque `bind` rules (otherwise the evaluator
    retries `pre`/`seed` or returns `.failClosed .unresolvedOpaqueBind`). -/
structure OpaqueRuntimeClosed (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (negCtx : Nat → Bool) (Elo : List (FTerm × FTerm))
    (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : Prop where
  base_closed : ∀ a, a < P.baseProg.bound → P.baseProg.base a = true → hi a = true
  rule_closed : ∀ r, r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
    (∀ p, p ∈ r.posBody → extInterp P.baseProg Ehi hi p) →
    (∀ n, n ∈ r.negBody → negCtx n = false) →
    hi r.head = true
  when_closed : ∀ w, w ∈ P.whenRules → w.head < P.baseProg.bound →
    (∀ p, p ∈ w.posBody → extInterp P.baseProg Ehi hi p) →
    (∀ n, n ∈ w.negBody → negCtx n = false) →
    opaqueWhenHi w.pred (no.gnormOf Elo) w.env = true →
    hi w.head = true
  bind_resolved_and_closed : ∀ b, b ∈ P.bindRules →
    (∀ p, p ∈ b.posBody → extInterp P.baseProg Ehi hi p) →
    (∀ n, n ∈ b.negBody → negCtx n = false) →
    ∃ g, groundNormalizeEnv (no.gnormOf Elo) b.env = some g ∧
      ∀ v a, b.fn g = some v → b.headOf v = some a → a < P.baseProg.bound → hi a = true
  egd_closed : ∀ e, e ∈ P.baseProg.egds →
    (∀ p, p ∈ e.posBody → extInterp P.baseProg Ehi hi p) →
    (∀ n, n ∈ e.negBody → negCtx n = false) →
    (e.lhs, e.rhs) ∈ Ehi

/-- End-to-End Upper-Bound Theorem for Mode-1 + 3-Valued Opaque WFS+EGD (`hi_step_bounds_model_opaque`):
    given `lo ⊆ M` and `Elo ⊆ firedEgds M`, any `OpaqueRuntimeClosed` `(hi, Ehi)` bounds EVERY
    consistent model `(M, OI)` modulo `Ehi` and contains EVERY EGD fired by `M`. -/
theorem hi_step_bounds_model_opaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (M lo hi : Nat → Bool) (Elo Ehi : List (FTerm × FTerm))
    (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hM : ConsistentOpaqueModel P M OI)
    (hLo : ∀ a, lo a = true → M a = true)
    (hElo : ∀ eq, eq ∈ Elo → eq ∈ firedEgds P.baseProg M)
    (hHi : OpaqueRuntimeClosed P no lo Elo hi Ehi)
    (hEgdPosBound : ∀ e, e ∈ P.baseProg.egds → ∀ p, p ∈ e.posBody → p < P.baseProg.bound) :
    (∀ a, a < P.baseProg.bound → M a = true → extInterp P.baseProg Ehi hi a) ∧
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
      (∀ p, p ∈ e.posBody → extInterp P.baseProg Ehi hi p) →
      (∀ n, n ∈ e.negBody → M n = false) →
      (e.lhs, e.rhs) ∈ Ehi := by
    intro e he hPos hNeg
    exact hHi.egd_closed e he hPos (fun n hn => hNegLo n (hNeg n hn))
  have hClosed : OpaquePropClosed P M (firedEgds P.baseProg M) OI Ehi (extInterp P.baseProg Ehi hi) := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a ha hb
      exact extInterp_of_mem P.baseProg Ehi hi ha (hHi.base_closed a ha hb)
    · intro r hr hlt hPos hNeg
      exact extInterp_of_mem P.baseProg Ehi hi hlt
        (hHi.rule_closed r hr hlt hPos (fun n hn => hNegLo n (hNeg n hn)))
    · intro w hw hlt hPos hNeg hWhen
      exact extInterp_of_mem P.baseProg Ehi hi hlt
        (hHi.when_closed w hw hlt hPos (fun n hn => hNegLo n (hNeg n hn))
          (opaqueWhenHi_sound w.pred hElo OI w.env hWhen))
    · intro b hb hPos hNeg v a hBind hHead haB
      rcases hHi.bind_resolved_and_closed b hb hPos (fun n hn => hNegLo n (hNeg n hn)) with
        ⟨g, hNorm, hFire⟩
      have hFnG : b.fn g = some v := by
        rw [← OI.bind_ground_ext b.fn b.env g
              (congList_mono hElo (groundNormalizeEnv_sound hNorm))
              (groundNormalizeEnv_isGround hNorm)]
        exact hBind
      exact extInterp_of_mem P.baseProg Ehi hi haB (hFire v a hFnG hHead haB)
    · intro a b _ _ hA hRel hCong
      exact extInterp_cong P.baseProg Ehi hi hRel hA hCong
  have hBound : ∀ a, a < P.baseProg.bound → M a = true → extInterp P.baseProg Ehi hi a :=
    hM.minimal (extInterp P.baseProg Ehi hi) Ehi hEgdSup hClosed
  refine ⟨hBound, ?_⟩
  intro eq heq
  rw [firedEgds, mem_activeEgds_iff] at heq
  rcases heq with ⟨e, he, hPos, hNeg, rfl⟩
  exact hEgdSup e he (fun p hp => hBound p (hEgdPosBound e he p hp) (hPos p hp)) hNeg

-- Inductive Mode-1 lower-bound closure for opaque WFS+EGD alternation (`DerivedBelowHiOpaque`).
mutual
inductive DerivedBelowHiOpaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : Nat → Prop where
  | base {a : Nat} : a < P.baseProg.bound → P.baseProg.base a = true →
      DerivedBelowHiOpaque P no hi Ehi a
  | rule {r : GroundRule} : r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
      (∀ p, p ∈ r.posBody → DerivedBelowHiOpaque P no hi Ehi p) →
      (∀ n, n ∈ r.negBody → n < P.baseProg.bound ∧ ¬ extInterp P.baseProg Ehi hi n) →
      DerivedBelowHiOpaque P no hi Ehi r.head
  | whenRule {w : OpaqueWhenRule} {E : List (FTerm × FTerm)} :
      w ∈ P.whenRules → w.head < P.baseProg.bound →
      (∀ p, p ∈ w.posBody → DerivedBelowHiOpaque P no hi Ehi p) →
      (∀ n, n ∈ w.negBody → n < P.baseProg.bound ∧ ¬ extInterp P.baseProg Ehi hi n) →
      (∀ eq, eq ∈ E → EgdBelowHiOpaque P no hi Ehi eq) →
      opaqueWhenLo w.pred (no.gnormOf E) w.env = true →
      DerivedBelowHiOpaque P no hi Ehi w.head
  | bindRule {b : OpaqueBindRule} {E : List (FTerm × FTerm)} {v : FTerm} {a : Nat} :
      b ∈ P.bindRules → a < P.baseProg.bound →
      (∀ p, p ∈ b.posBody → DerivedBelowHiOpaque P no hi Ehi p) →
      (∀ n, n ∈ b.negBody → n < P.baseProg.bound ∧ ¬ extInterp P.baseProg Ehi hi n) →
      (∀ eq, eq ∈ E → EgdBelowHiOpaque P no hi Ehi eq) →
      opaqueBindLo b.fn (no.gnormOf E) b.env = some v →
      b.headOf v = some a →
      DerivedBelowHiOpaque P no hi Ehi a
  | cong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      DerivedBelowHiOpaque P no hi Ehi a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → EgdBelowHiOpaque P no hi Ehi eq) →
      CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      DerivedBelowHiOpaque P no hi Ehi b

inductive EgdBelowHiOpaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (hi : Nat → Bool) (Ehi : List (FTerm × FTerm)) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → DerivedBelowHiOpaque P no hi Ehi p) →
      (∀ n, n ∈ e.negBody → n < P.baseProg.bound ∧ ¬ extInterp P.baseProg Ehi hi n) →
      EgdBelowHiOpaque P no hi Ehi (e.lhs, e.rhs)
end

/-- End-to-End Alternation Lower-Bound Theorem (`alternation_bounds_sound_opaque`). -/
theorem alternation_bounds_sound_opaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (M hi : Nat → Bool) (Ehi : List (FTerm × FTerm))
    (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hM : ConsistentOpaqueModel P M OI)
    (hHi : ∀ a, a < P.baseProg.bound → M a = true → extInterp P.baseProg Ehi hi a) :
    (∀ a, DerivedBelowHiOpaque P no hi Ehi a → M a = true) ∧
    (∀ eq, EgdBelowHiOpaque P no hi Ehi eq → eq ∈ firedEgds P.baseProg M) := by
  have hNegF : ∀ n, n < P.baseProg.bound → ¬ extInterp P.baseProg Ehi hi n → M n = false := by
    intro n hn hNot
    cases hm : M n with
    | false => rfl
    | true => exact False.elim (hNot (hHi n hn hm))
  constructor
  · intro a ha
    exact DerivedBelowHiOpaque.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN))
      (fun hw hlt _ hneg _ hWhen ihPos ihE =>
        hM.closed.when_closed _ hw hlt ihPos
          (fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN)
          (opaqueWhenLo_sound _ ihE OI _ hWhen))
      (fun hb hlt _ hneg _ hBind hHead ihPos ihE =>
        hM.closed.bind_closed _ hb ihPos
          (fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN)
          _ _ (opaqueBindLo_sound _ ihE OI _ hBind) hHead hlt)
      (fun haB hbB _ hRel _ hCong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hRel (congList_mono ihE hCong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN, rfl⟩)
      ha
  · intro eq heq
    exact EgdBelowHiOpaque.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN))
      (fun hw hlt _ hneg _ hWhen ihPos ihE =>
        hM.closed.when_closed _ hw hlt ihPos
          (fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN)
          (opaqueWhenLo_sound _ ihE OI _ hWhen))
      (fun hb hlt _ hneg _ hBind hHead ihPos ihE =>
        hM.closed.bind_closed _ hb ihPos
          (fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN)
          _ _ (opaqueBindLo_sound _ ihE OI _ hBind) hHead hlt)
      (fun haB hbB _ hRel _ hCong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hRel (congList_mono ihE hCong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn => let ⟨hnB, hnN⟩ := hneg n hn; hNegF n hnB hnN, rfl⟩)
      heq

-- Stratified Safe Seed Closure (`SafeSeedAtomOpaque`) for Mode-1 + Opaque rules.
mutual
inductive SafeSeedAtomOpaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool) : Nat → Prop where
  | base {a : Nat} : a < P.baseProg.bound → P.baseProg.base a = true →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre a
  | rule {r : GroundRule} : r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
      (∀ p, p ∈ r.posBody → SafeSeedAtomOpaque P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ r.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre r.head
  | whenRule {w : OpaqueWhenRule} {E : List (FTerm × FTerm)} :
      w ∈ P.whenRules → w.head < P.baseProg.bound →
      (∀ p, p ∈ w.posBody → SafeSeedAtomOpaque P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ w.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      (∀ eq, eq ∈ E → SafeSeedEgdOpaque P no relStratum egdStratum hiPre eq) →
      opaqueWhenLo w.pred (no.gnormOf E) w.env = true →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre w.head
  | bindRule {b : OpaqueBindRule} {E : List (FTerm × FTerm)} {v : FTerm} {a : Nat} :
      b ∈ P.bindRules → a < P.baseProg.bound →
      (∀ p, p ∈ b.posBody → SafeSeedAtomOpaque P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ b.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      (∀ eq, eq ∈ E → SafeSeedEgdOpaque P no relStratum egdStratum hiPre eq) →
      opaqueBindLo b.fn (no.gnormOf E) b.env = some v →
      b.headOf v = some a →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre a
  | cong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → SafeSeedEgdOpaque P no relStratum egdStratum hiPre eq) →
      CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      SafeSeedAtomOpaque P no relStratum egdStratum hiPre b

inductive SafeSeedEgdOpaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → SafeSeedAtomOpaque P no relStratum egdStratum hiPre p) →
      (∀ n, n ∈ e.negBody → n < P.baseProg.bound ∧ relStratum (P.baseProg.atomRel n) < egdStratum ∧ hiPre n = false) →
      SafeSeedEgdOpaque P no relStratum egdStratum hiPre (e.lhs, e.rhs)
end

/-- Stratified Safe-Seed Soundness (`safe_seed_sound_opaque`). -/
theorem safe_seed_sound_opaque (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (relStratum : Nat → Nat) (egdStratum : Nat) (hiPre : Nat → Bool)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hM : ConsistentOpaqueModel P M OI)
    (hHiPre : ∀ n, n < P.baseProg.bound → relStratum (P.baseProg.atomRel n) < egdStratum →
      M n = true → hiPre n = true) :
    (∀ a, SafeSeedAtomOpaque P no relStratum egdStratum hiPre a → M a = true) ∧
    (∀ eq, SafeSeedEgdOpaque P no relStratum egdStratum hiPre eq → eq ∈ firedEgds P.baseProg M) := by
  have hNegF : ∀ n, n < P.baseProg.bound → relStratum (P.baseProg.atomRel n) < egdStratum →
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
    exact SafeSeedAtomOpaque.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun eq _ => eq ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF))
      (fun hw hlt _ hneg _ hWhen ihPos ihE =>
        hM.closed.when_closed _ hw hlt ihPos
          (fun n hn => let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF)
          (opaqueWhenLo_sound _ ihE OI _ hWhen))
      (fun hb hlt _ hneg _ hBind hHead ihPos ihE =>
        hM.closed.bind_closed _ hb ihPos
          (fun n hn => let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF)
          _ _ (opaqueBindLo_sound _ ihE OI _ hBind) hHead hlt)
      (fun haB hbB _ hRel _ hCong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hRel (congList_mono ihE hCong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF, rfl⟩)
      ha
  · intro eq heq
    exact SafeSeedEgdOpaque.rec
      (motive_1 := fun x _ => M x = true)
      (motive_2 := fun p _ => p ∈ firedEgds P.baseProg M)
      (fun hlt hb => hM.closed.base_closed _ hlt hb)
      (fun hr hlt _ hneg ihPos =>
        hM.closed.rule_closed _ hr hlt ihPos (fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF))
      (fun hw hlt _ hneg _ hWhen ihPos ihE =>
        hM.closed.when_closed _ hw hlt ihPos
          (fun n hn => let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF)
          (opaqueWhenLo_sound _ ihE OI _ hWhen))
      (fun hb hlt _ hneg _ hBind hHead ihPos ihE =>
        hM.closed.bind_closed _ hb ihPos
          (fun n hn => let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF)
          _ _ (opaqueBindLo_sound _ ihE OI _ hBind) hHead hlt)
      (fun haB hbB _ hRel _ hCong ihA ihE =>
        hM.closed.cong_closed _ _ haB hbB ihA hRel (congList_mono ihE hCong))
      (fun he _ hneg ihPos => by
        show (_, _) ∈ activeEgds P.baseProg M M
        rw [mem_activeEgds_iff]
        exact ⟨_, he, ihPos, fun n hn =>
          let ⟨hnB, hnLt, hnF⟩ := hneg n hn; hNegF n hnB hnLt hnF, rfl⟩)
      heq

/-- Explicit fail-closed triggers in Lion's Mode-1 + 3-Valued Opaque Option A evaluator. -/
inductive FailClosedReason where
  | hiCycle
  | budgetOverflow
  | undecidedHiConflict
  | unresolvedOpaqueBind

inductive OpaqueOutcome where
  | converged (lo hi : Nat → Bool) (Elo Ehi : List (FTerm × FTerm))
  | inconsistent
  | failClosed (reason : FailClosedReason)

def opaqueTruth (P : OpaqueEgdProgram) (out : OpaqueOutcome) (a : Nat) : Bel :=
  match out with
  | .inconsistent => Bel.C
  | .failClosed _ => Bel.U
  | .converged lo hi Elo Ehi => ⟨extInterp P.baseProg Elo lo a, extInterp P.baseProg Ehi hi a⟩

def opaqueCanCert (out : OpaqueOutcome) (a : Nat) : Bool :=
  match out with
  | .converged lo hi _ _ => lo a && hi a
  | .inconsistent => false
  | .failClosed _ => false

def OpaqueValid (P : OpaqueEgdProgram) (out : OpaqueOutcome) : Prop :=
  match out with
  | .converged lo hi Elo Ehi =>
    ∀ M OI, ConsistentOpaqueModel P M OI →
      ∀ a, a < P.baseProg.bound →
        (extInterp P.baseProg Elo lo a → M a = true) ∧ (M a = true → extInterp P.baseProg Ehi hi a)
  | .inconsistent => ∀ M OI, ¬ ConsistentOpaqueModel P M OI
  | .failClosed _ => True

/-- End-to-End Option A Mode-1 + 3-Valued Opaque Soundness Theorem (`optionA_opaque_sound`):
    NEVER certifies a false `Bel.T`, NEVER rejects a true atom as `Bel.F`, NEVER emits a false
    `WfsCert`, and NEVER reports false `Bel.C` on a consistent DB! -/
theorem optionA_opaque_sound (P : OpaqueEgdProgram) (out : OpaqueOutcome)
    (hValid : OpaqueValid P out)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hM : ConsistentOpaqueModel P M OI)
    (a : Nat) (ha : a < P.baseProg.bound) :
    ((opaqueTruth P out a).lo → M a = true) ∧
    (M a = true → (opaqueTruth P out a).hi) ∧
    (opaqueCanCert out a = true → M a = true) := by
  cases out with
  | converged lo hi Elo Ehi =>
    have hb := hValid M OI hM a ha
    refine ⟨hb.1, hb.2, fun hc => ?_⟩
    simp only [opaqueCanCert, Bool.and_eq_true] at hc
    exact hb.1 (extInterp_of_mem P.baseProg Elo lo ha hc.1)
  | inconsistent =>
    exact False.elim (hValid M OI hM)
  | failClosed _ =>
    refine ⟨fun h => False.elim h, fun _ => trivial, fun hc => by cases hc⟩

/-! ## 9. Constructive Negative & Positive Controls (Blocker 1, Blocker 4, T8, Unresolved `bind` + Repro 2G) -/

namespace OpaqueControls

def s1 : FTerm := .skolem 1 []
def s2 : FTerm := .skolem 2 []
def c1 : FTerm := .const 1
def c2 : FTerm := .const 2
def c5 : FTerm := .const 5
def c6 : FTerm := .const 6
def c7 : FTerm := .const 7
def mkPair (x y : FTerm) : FTerm := .app 7 [x, y]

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

/-- Constructive Mode-1 `GroundNormOracle` covering `(s1, c1)`, `(s1, c5)`, and `(s2, c2)`. -/
def ctlGnormFn (E : List (FTerm × FTerm)) : Nat → List FTerm → List FTerm
  | 1, [] =>
    (if hasEqPair E s1 c1 then [c1] else []) ++
    (if hasEqPair E s1 c5 then [c5] else [])
  | 2, [] => if hasEqPair E s2 c2 then [c2] else []
  | _, _ => []

def ctlOracle : GroundNormOracle where
  gnormOf := ctlGnormFn
  mono := by
    intro E1 E2 hSub r args u hu
    cases r with
    | zero => cases hu
    | succ r1 =>
      cases r1 with
      | zero =>
        cases args with
        | cons _ _ => cases hu
        | nil =>
          simp only [ctlGnormFn, List.mem_append] at hu ⊢
          rcases hu with h1 | h5
          · left
            cases hp : hasEqPair E1 s1 c1 with
            | false => simp [hp] at h1
            | true => simp [hp, hasEqPair_mono hSub hp] at h1 ⊢; exact h1
          · right
            cases hp : hasEqPair E1 s1 c5 with
            | false => simp [hp] at h5
            | true => simp [hp, hasEqPair_mono hSub hp] at h5 ⊢; exact h5
      | succ r2 =>
        cases r2 with
        | zero =>
          cases args with
          | cons _ _ => cases hu
          | nil =>
            simp only [ctlGnormFn] at hu ⊢
            cases hp : hasEqPair E1 s2 c2 with
            | false => simp [hp] at hu
            | true => simp [hp, hasEqPair_mono hSub hp] at hu ⊢; exact hu
        | succ _ => cases hu
  sound := by
    intro E r args u hu
    cases r with
    | zero => cases hu
    | succ r1 =>
      cases r1 with
      | zero =>
        cases args with
        | cons _ _ => cases hu
        | nil =>
          simp only [ctlGnormFn, List.mem_append] at hu
          rcases hu with h1 | h5
          · cases hp : hasEqPair E s1 c1 with
            | false => simp [hp] at h1
            | true =>
              simp only [hp, ↓reduceIte, List.mem_singleton] at h1; subst h1
              exact Cong.base (hasEqPair_sound hp)
          · cases hp : hasEqPair E s1 c5 with
            | false => simp [hp] at h5
            | true =>
              simp only [hp, ↓reduceIte, List.mem_singleton] at h5; subst h5
              exact Cong.base (hasEqPair_sound hp)
      | succ r2 =>
        cases r2 with
        | zero =>
          cases args with
          | cons _ _ => cases hu
          | nil =>
            simp only [ctlGnormFn] at hu
            cases hp : hasEqPair E s2 c2 with
            | false => simp [hp] at hu
            | true =>
              simp only [hp, ↓reduceIte, List.mem_singleton] at hu; subst hu
              exact Cong.base (hasEqPair_sound hp)
        | succ _ => cases hu
  isGround := by
    intro E r args u hu
    cases r with
    | zero => cases hu
    | succ r1 =>
      cases r1 with
      | zero =>
        cases args with
        | cons _ _ => cases hu
        | nil =>
          simp only [ctlGnormFn, List.mem_append] at hu
          rcases hu with h1 | h5
          · cases hp : hasEqPair E s1 c1 with
            | false => simp [hp] at h1
            | true => simp only [hp, ↓reduceIte, List.mem_singleton] at h1; subst h1; trivial
          · cases hp : hasEqPair E s1 c5 with
            | false => simp [hp] at h5
            | true => simp only [hp, ↓reduceIte, List.mem_singleton] at h5; subst h5; trivial
      | succ r2 =>
        cases r2 with
        | zero =>
          cases args with
          | cons _ _ => cases hu
          | nil =>
            simp only [ctlGnormFn] at hu
            cases hp : hasEqPair E s2 c2 with
            | false => simp [hp] at hu
            | true => simp only [hp, ↓reduceIte, List.mem_singleton] at hu; subst hu; trivial
        | succ _ => cases hu

def eqSlot01 : List FTerm → Bool
  | [a, b] => ftermEqB a b
  | _ => false

def neqSlot01 : List FTerm → Bool
  | [a, b] => !(ftermEqB a b)
  | _ => false

def neqOne : List FTerm → Bool
  | [a] => !(ftermEqB a c1)
  | _ => false

/-- Control 1 (Blocker 4 Negative + Positive Control):
    Old Cartesian `partialExpandEnv` expands `[s1, s1]` under `[(s1, 5)]` into `[[s1,s1], [s1,5], [5,s1], [5,5]]`,
    falsely satisfying `neqSlot01 [s1, 5] = true` (`s1 ≠ s1`)!
    In contrast, Mode-1 `groundNormalizeEnv` maps `[s1, s1]` uniquely to `some [5, 5]`,
    satisfies `groundNormalizeEnv_functional_consistency` (`g[0] = g[1]`), and rejects `neqSlot01` (`false`)! -/
theorem cartesian_functional_consistency_broken_vs_groundNormalizeEnv :
    let E := [(s1, c5)]
    let oldCartesian := cartesianApp 0 [[s1, c5], [s1, c5]]
    ([s1, c5] ∈ oldCartesian ∧ neqSlot01 [s1, c5] = true) ∧
    groundNormalizeEnv (ctlOracle.gnormOf E) [s1, s1] = some [c5, c5] ∧
    opaqueWhenLo neqSlot01 (ctlOracle.gnormOf E) [s1, s1] = false ∧
    (∀ g, groundNormalizeEnv (ctlOracle.gnormOf E) [s1, s1] = some g →
      ∀ (h0 : 0 < g.length) (h1 : 1 < g.length), g[0] = g[1]) := by
  have hMod : HasFiniteTreeModel [(s1, c5)] := by
    refine ⟨FTerm, herbrandInterp (fun r args => if r == 1 && args.isEmpty then c5 else .skolem r args),
      herbrandInterp_finiteTree _, ?_⟩
    intro p hp
    cases hp with
    | head => rfl
    | tail _ hnil => cases hnil
  have hOld : [s1, c5] ∈ cartesianApp 0 [[s1, c5], [s1, c5]] := by
    change [s1, c5] ∈ [[s1, s1], [s1, c5], [c5, s1], [c5, c5]]
    exact .tail _ (.head _)
  refine ⟨⟨hOld, rfl⟩, rfl, rfl, fun g hNorm h0 h1 => ?_⟩
  exact groundNormalizeEnv_functional_consistency hMod hNorm 0 1 (by decide) (by decide) h0 h1 (Cong.refl s1)

-- Control 2 (Blocker 1 Stratification: 0-arity `go` + `capEnv` `when (= 5 s1)`):
--   Atoms: 0 = go (base), 1 = ok :- go, when (= 5 s1), 2 = bad :- go, not ok.
--   EGD:   s1 = 5 :- go.
def b1StratRel : Nat → Nat
  | 0 => 0  -- go
  | 1 => 1  -- ok
  | 2 => 2  -- bad
  | n => n + 10

def b1StratBase : EgdProgram where
  bound := 3
  base := fun a => a == 0
  rules := [⟨2, [0], [1]⟩]     -- bad :- go, not ok
  egds := [⟨s1, c5, [0], []⟩]  -- s1 = 5 :- go
  atomRel := b1StratRel
  atomArgs := fun _ => []
  atomKeyInj := by
    intro a b ha hb hrel _
    have : a = 0 ∨ a = 1 ∨ a = 2 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl <;>
    first | rfl | (dsimp [b1StratRel] at hrel; omega)

def b1StratProg : OpaqueEgdProgram where
  baseProg := b1StratBase
  whenRules := [⟨1, [0], [], [c5, s1], eqSlot01⟩]  -- ok :- go, when (= 5 s1) [0-arity pos + capEnv!]
  bindRules := []
  bind_head_rel := fun _ h => by cases h

def b1StratModel : Nat → Bool
  | 0 => true   -- go
  | 1 => true   -- ok
  | _ => false  -- bad

mutual
theorem evalTerm_herbrand_ground (f : Nat → List FTerm → FTerm) :
    ∀ t : FTerm, IsGround t → evalTerm (herbrandInterp f) t = t
  | .const _, _ => rfl
  | .skolem _ _, hG => False.elim hG
  | .app g args, hG => congrArg (FTerm.app g) (evalTerms_herbrand_ground f args hG)

theorem evalTerms_herbrand_ground (f : Nat → List FTerm → FTerm) :
    ∀ ts : List FTerm, IsGroundList ts → evalTerms (herbrandInterp f) ts = ts
  | [], _ => rfl
  | t :: ts, ⟨hGt, hGts⟩ => by
    simp only [evalTerms, evalTerm_herbrand_ground f t hGt, evalTerms_herbrand_ground f ts hGts]
end

theorem congList_evalTerms {D : Type} (I : Interp D) {E : List (FTerm × FTerm)}
    (hSat : SatisfiesEqs I E) :
    ∀ {xs ys : List FTerm}, CongList E xs ys → evalTerms I xs = evalTerms I ys
  | [], [], .nil => rfl
  | _ :: _, _ :: _, .cons h1 htl => by
    simp only [evalTerms, cong_sound I E hSat h1, congList_evalTerms I hSat htl]

/-- Constructive zero-choice `OpaqueInterp` induced by any Herbrand Skolem valuation `f`
    satisfying `E`: evaluates opaque predicates/functions at `evalTerms (herbrandInterp f) env`. -/
def herbrandOpaqueInterp (f : Nat → List FTerm → FTerm) (E : List (FTerm × FTerm))
    (hSat : SatisfiesEqs (herbrandInterp f) E) : OpaqueInterp E where
  evalWhen pred env := pred (evalTerms (herbrandInterp f) env)
  evalBind fn env := fn (evalTerms (herbrandInterp f) env)
  when_ground_ext := fun pred env g hCong hG => by
    rw [congList_evalTerms (herbrandInterp f) hSat hCong, evalTerms_herbrand_ground f g hG]
  bind_ground_ext := fun fn env g hCong hG => by
    rw [congList_evalTerms (herbrandInterp f) hSat hCong, evalTerms_herbrand_ground f g hG]

def b1StratValuation (r : Nat) (args : List FTerm) : FTerm :=
  if r == 1 && args.isEmpty then c5 else .skolem r args

theorem b1StratValuation_sat :
    SatisfiesEqs (herbrandInterp b1StratValuation) (firedEgds b1StratProg.baseProg b1StratModel) := by
  intro p hp
  have hF : firedEgds b1StratProg.baseProg b1StratModel = [(s1, c5)] := rfl
  rw [hF] at hp
  cases hp with
  | head => rfl
  | tail _ hnil => cases hnil

def b1StratOI : OpaqueInterp (firedEgds b1StratProg.baseProg b1StratModel) :=
  herbrandOpaqueInterp b1StratValuation (firedEgds b1StratProg.baseProg b1StratModel) b1StratValuation_sat

theorem b1StratModel_consistent : ConsistentOpaqueModel b1StratProg b1StratModel b1StratOI := by
  refine ⟨⟨FTerm, herbrandInterp b1StratValuation, herbrandInterp_finiteTree _, b1StratValuation_sat⟩, ?_, ?_⟩
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [b1StratProg, b1StratBase] at hb; exact hb
      subst this; rfl
    · intro r hr _ _ hNeg
      simp only [b1StratProg, b1StratBase, List.mem_singleton] at hr; subst hr
      have h1 := hNeg 1 (.head _); cases h1
    · intro w hw _ _ _ _
      simp only [b1StratProg, List.mem_singleton] at hw; subst hw; rfl
    · intro b hb; cases hb
    · intro a b ha hb hMa hRel _
      have : a = 0 ∨ a = 1 ∨ a = 2 := by simp [b1StratProg, b1StratBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 := by simp [b1StratProg, b1StratBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl <;>
      first | rfl | exact absurd hRel (by decide) | cases hMa
  · intro S _ _ hClosedS a ha hMa
    have hS0 : S 0 := hClosedS.base_closed 0 (by decide) rfl
    have hS1 : S 1 := hClosedS.when_closed ⟨1, [0], [], [c5, s1], eqSlot01⟩ (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn) rfl
    have : a = 0 ∨ a = 1 ∨ a = 2 := by simp [b1StratProg, b1StratBase] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl
    · exact hS0
    · exact hS1
    · cases hMa

/-- Control 2 (Blocker 1 Stratification Negative + Positive Control):
    On `go; ok :- go, when (= 5 s1); egd s1 = 5 :- go; bad :- go, not ok`:
    1. Misclassifying `ok` into `preRels` (`relStratum 1 = 0 < 1 = egdStratum`) VIOLATES
       `OpaqueStratified` and yields `hiPre ok = false`, falsely certifying `bad = true`
       against `b1StratModel` (`ok = true, bad = false`)!
    2. Placing `ok` at `egdStratum` (`relStratum 1 = 1`) SATISFIES `OpaqueStratified`, derives
       `ok` via `SafeSeedAtomOpaque`, and guarantees `M(ok) = true ∧ M(bad) = false` in EVERY
       consistent model `(M, OI)`! -/
theorem blocker1_capEnv_stratification_control :
    let badStratum : Nat → Nat := fun r => if r == 2 then 1 else 0
    let goodStratum : Nat → Nat := fun r => if r == 0 then 0 else 1
    let hiPreBad : Nat → Bool := fun a => a == 0
    let loBad : Nat → Bool := fun a => a == 0 || (a == 2 && !(hiPreBad 1))
    (¬ OpaqueStratified b1StratProg badStratum 1 ∧
      loBad 2 = true ∧ b1StratModel 2 = false ∧
      ConsistentOpaqueModel b1StratProg b1StratModel b1StratOI) ∧
    (OpaqueStratified b1StratProg goodStratum 1 ∧
      SafeSeedAtomOpaque b1StratProg ctlOracle goodStratum 1 (fun a => a == 0) 1 ∧
      ∀ M OI, ConsistentOpaqueModel b1StratProg M OI → M 1 = true ∧ M 2 = false) := by
  let badStratum : Nat → Nat := fun r => if r == 2 then 1 else 0
  let goodStratum : Nat → Nat := fun r => if r == 0 then 0 else 1
  have hNotStrat : ¬ OpaqueStratified b1StratProg badStratum 1 := by
    intro hS
    have hGe := hS.when_above_egd ⟨1, [0], [], [c5, s1], eqSlot01⟩ (.head _) (fun h => by cases h)
    simp [b1StratProg, b1StratBase, b1StratRel, badStratum] at hGe
  have hGoodStrat : OpaqueStratified b1StratProg goodStratum 1 := by
    refine ⟨⟨?_, ?_, ?_⟩, ?_, ?_⟩
    · intro r hr hLt
      simp only [b1StratProg, b1StratBase, List.mem_singleton] at hr; subst hr
      exact absurd hLt (by decide)
    · intro r hr hLt
      simp only [b1StratProg, b1StratBase, List.mem_singleton] at hr; subst hr
      exact absurd hLt (by decide)
    · intro a _ _
      trivial
    · intro w hw _
      simp only [b1StratProg, List.mem_singleton] at hw; subst hw
      decide
    · intro b hb; cases hb
  have hS0 : SafeSeedAtomOpaque b1StratProg ctlOracle goodStratum 1 (fun a => a == 0) 0 :=
    .base (by decide) rfl
  have hEgd : SafeSeedEgdOpaque b1StratProg ctlOracle goodStratum 1 (fun a => a == 0) (s1, c5) :=
    .fire (e := ⟨s1, c5, [0], []⟩) (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn)
  have hS1 : SafeSeedAtomOpaque b1StratProg ctlOracle goodStratum 1 (fun a => a == 0) 1 :=
    .whenRule (w := ⟨1, [0], [], [c5, s1], eqSlot01⟩) (E := [(s1, c5)]) (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn)
      (fun eq heq => by simp only [List.mem_singleton] at heq; subst heq; exact hEgd)
      rfl
  refine ⟨⟨hNotStrat, rfl, rfl, b1StratModel_consistent⟩, hGoodStrat, hS1, ?_⟩
  intro M OI hM
  have hM0 : M 0 = true := hM.closed.base_closed 0 (by decide) rfl
  have hM1 : M 1 = true :=
    (safe_seed_sound_opaque b1StratProg ctlOracle goodStratum 1 (fun a => a == 0) M OI hM
      (fun n hn hlt _ => by
        have : n = 0 ∨ n = 1 ∨ n = 2 := by simp [b1StratProg, b1StratBase] at hn; omega
        rcases this with rfl | rfl | rfl
        · rfl
        · simp [b1StratProg, b1StratBase, b1StratRel, goodStratum] at hlt
        · simp [b1StratProg, b1StratBase, b1StratRel, goodStratum] at hlt)).1 1 hS1
  refine ⟨hM1, ?_⟩
  let S : Nat → Prop := fun a => a ≠ 2 ∧ M a = true
  have hClosedS : OpaquePropClosed b1StratProg M (firedEgds b1StratProg.baseProg M) OI
      (firedEgds b1StratProg.baseProg M) S := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [b1StratProg, b1StratBase] at hb; exact hb
      subst this; exact ⟨by decide, hM0⟩
    · intro r hr _ _ hNeg
      simp only [b1StratProg, b1StratBase, List.mem_singleton] at hr; subst hr
      have h1 := hNeg 1 (.head _)
      rw [hM1] at h1; cases h1
    · intro w hw _ _ _ _
      simp only [b1StratProg, List.mem_singleton] at hw; subst hw
      exact ⟨by decide, hM1⟩
    · intro b hb; cases hb
    · intro a b ha hb hSa hRel _
      have : a = 0 ∨ a = 1 ∨ a = 2 := by simp [b1StratProg, b1StratBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 := by simp [b1StratProg, b1StratBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl <;>
      first | exact hSa | exact absurd hRel (by decide)
  cases hM2 : M 2 with
  | false => rfl
  | true =>
    have hS2 := hM.minimal S (firedEgds b1StratProg.baseProg M)
      (fun e he hPos hNeg => by
        rw [firedEgds, mem_activeEgds_iff]
        exact ⟨e, he, fun p hp => (hPos p hp).2, hNeg, rfl⟩)
      hClosedS 2 (by decide) hM2
    exact False.elim (hS2.1 rfl)

-- Control 3 (T8 Anti-Monotone Killer):
--   Atoms: 0 = p(s1) [base], 1 = p(1), 2 = obs :- p(s1), when (not (= s1 1)), 3 = bad :- p(s1), not obs.
--   EGD:   s1 = 1 :- p(s1), not obs.
def t8Rel : Nat → Nat
  | 0 => 0  -- p(s1)
  | 1 => 0  -- p(1)
  | 2 => 1  -- obs
  | 3 => 2  -- bad
  | n => n + 10

def t8Args : Nat → List FTerm
  | 0 => [s1]
  | 1 => [c1]
  | _ => []

def t8Base : EgdProgram where
  bound := 4
  base := fun a => a == 0
  rules := [⟨3, [0], [2]⟩]     -- bad :- p(s1), not obs
  egds := [⟨s1, c1, [0], [2]⟩] -- s1 = 1 :- p(s1), not obs
  atomRel := t8Rel
  atomArgs := t8Args
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
    first | rfl | (dsimp [t8Rel] at hrel; omega) | (dsimp [t8Args, s1, c1] at hargs; cases hargs)

def t8Prog : OpaqueEgdProgram where
  baseProg := t8Base
  whenRules := [⟨2, [0], [], [s1], neqOne⟩]  -- obs :- p(s1), when (not (= s1 1))
  bindRules := []
  bind_head_rel := fun _ h => by cases h

-- Model M1 of T8: s1 ↦ 1 => obs = F, bad = T, E = [(s1, 1)], p(s1) = T, p(1) = T
def t8Model1 : Nat → Bool
  | 0 => true   -- p(s1)
  | 1 => true   -- p(1)
  | 3 => true   -- bad
  | _ => false  -- obs

-- Model M2 of T8: s1 ↦ 2 => obs = T, bad = F, E = [], p(s1) = T, p(1) = F
def t8Model2 : Nat → Bool
  | 0 => true   -- p(s1)
  | 2 => true   -- obs
  | _ => false  -- p(1), bad

def t8Val1 (r : Nat) (args : List FTerm) : FTerm :=
  if r == 1 && args.isEmpty then c1 else .skolem r args

def t8Val2 (r : Nat) (args : List FTerm) : FTerm :=
  if r == 1 && args.isEmpty then c2 else .skolem r args

theorem t8Val1_sat : SatisfiesEqs (herbrandInterp t8Val1) (firedEgds t8Prog.baseProg t8Model1) := by
  intro p hp
  have hF : firedEgds t8Prog.baseProg t8Model1 = [(s1, c1)] := rfl
  rw [hF] at hp
  cases hp with
  | head => rfl
  | tail _ hnil => cases hnil

theorem t8Val2_sat : SatisfiesEqs (herbrandInterp t8Val2) (firedEgds t8Prog.baseProg t8Model2) := by
  intro p hp
  have hF : firedEgds t8Prog.baseProg t8Model2 = [] := rfl
  rw [hF] at hp
  cases hp

def t8OI1 : OpaqueInterp (firedEgds t8Prog.baseProg t8Model1) :=
  herbrandOpaqueInterp t8Val1 (firedEgds t8Prog.baseProg t8Model1) t8Val1_sat

def t8OI2 : OpaqueInterp (firedEgds t8Prog.baseProg t8Model2) :=
  herbrandOpaqueInterp t8Val2 (firedEgds t8Prog.baseProg t8Model2) t8Val2_sat

theorem t8Model1_consistent : ConsistentOpaqueModel t8Prog t8Model1 t8OI1 := by
  refine ⟨⟨FTerm, herbrandInterp t8Val1, herbrandInterp_finiteTree _, t8Val1_sat⟩, ?_, ?_⟩
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [t8Prog, t8Base] at hb; exact hb
      subst this; rfl
    · intro r hr _ _ _
      simp only [t8Prog, t8Base, List.mem_singleton] at hr; subst hr; rfl
    · intro w hw _ _ _ hWhen
      simp only [t8Prog, List.mem_singleton] at hw; subst hw
      cases hWhen
    · intro b hb; cases hb
    · intro a b ha hb hMa hRel _
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by simp [t8Prog, t8Base] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
      first | rfl | exact absurd hRel (by decide) | cases hMa
  · intro S E_S hEgdS hClosedS a ha hMa
    have hS0 : S 0 := hClosedS.base_closed 0 (by decide) rfl
    have hE1 : (s1, c1) ∈ E_S :=
      hEgdS ⟨s1, c1, [0], [2]⟩ (.head _)
        (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
        (fun n hn => by simp only [List.mem_singleton] at hn; subst hn; rfl)
    have hS1 : S 1 := hClosedS.cong_closed 0 1 (by decide) (by decide) hS0 rfl
      (.cons (Cong.base hE1) .nil)
    have hS3 : S 3 := hClosedS.rule_closed ⟨3, [0], [2]⟩ (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun n hn => by simp only [List.mem_singleton] at hn; subst hn; rfl)
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl
    · exact hS0
    · exact hS1
    · cases hMa
    · exact hS3

theorem t8Model2_consistent : ConsistentOpaqueModel t8Prog t8Model2 t8OI2 := by
  refine ⟨⟨FTerm, herbrandInterp t8Val2, herbrandInterp_finiteTree _, t8Val2_sat⟩, ?_, ?_⟩
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [t8Prog, t8Base] at hb; exact hb
      subst this; rfl
    · intro r hr _ _ hNeg
      simp only [t8Prog, t8Base, List.mem_singleton] at hr; subst hr
      have h2 := hNeg 2 (.head _); cases h2
    · intro w hw _ _ _ _
      simp only [t8Prog, List.mem_singleton] at hw; subst hw; rfl
    · intro b hb; cases hb
    · intro a b ha hb hMa hRel hCong
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by simp [t8Prog, t8Base] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl <;>
      first | rfl | exact absurd hRel (by decide) | exact absurd hMa (by decide) |
      (have hB : ftermListEqB (evalTerms (herbrandInterp t8Val2) (t8Prog.baseProg.atomArgs 0))
          (evalTerms (herbrandInterp t8Val2) (t8Prog.baseProg.atomArgs 1)) = true := by
         rw [congList_evalTerms (herbrandInterp t8Val2) t8Val2_sat hCong]; exact ftermListEqB_refl _;
       exact absurd hB (by decide))
  · intro S _ _ hClosedS a ha hMa
    have hS0 : S 0 := hClosedS.base_closed 0 (by decide) rfl
    have hS2 : S 2 := hClosedS.when_closed ⟨2, [0], [], [s1], neqOne⟩ (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn) rfl
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl
    · exact hS0
    · cases hMa
    · exact hS2
    · cases hMa

/-- Control 3 (T8 Anti-Monotone Killer Negative + Positive Control):
    `p(s1); obs :- p(?x), when (not (= ?x 1)); bad :- not obs; s1 = 1 :- not obs`
    has TWO consistent models (`t8Model1`: `obs=F, bad=T`; `t8Model2`: `obs=T, bad=F`),
    so ANY 2-valued verdict (`Bel.T` or `Bel.F`) for `obs` or `bad` is unsound.
    Mode-1 + 3-valued opaque WFS (`opaqueWhenLo = false`, `opaqueWhenHi = true`) converges
    with `lo = {p(s1)}`, `hi = {p(s1), p(1), obs, bad}` — soundly assigning `Bel.U` to BOTH! -/
theorem t8_antimonotone_when_control :
    let loT8 : Nat → Bool := fun a => a == 0
    let hiT8 : Nat → Bool := fun a => a < 4
    let outT8 : OpaqueOutcome := .converged loT8 hiT8 [] [(s1, c1)]
    ConsistentOpaqueModel t8Prog t8Model1 t8OI1 ∧
    ConsistentOpaqueModel t8Prog t8Model2 t8OI2 ∧
    t8Model1 2 = false ∧ t8Model1 3 = true ∧
    t8Model2 2 = true ∧ t8Model2 3 = false ∧
    opaqueWhenLo neqOne (ctlOracle.gnormOf []) [s1] = false ∧
    opaqueWhenHi neqOne (ctlOracle.gnormOf []) [s1] = true ∧
    OpaqueRuntimeClosed t8Prog ctlOracle loT8 [] hiT8 [(s1, c1)] ∧
    (¬ (opaqueTruth t8Prog outT8 2).lo ∧ (opaqueTruth t8Prog outT8 2).hi) ∧
    (¬ (opaqueTruth t8Prog outT8 3).lo ∧ (opaqueTruth t8Prog outT8 3).hi) ∧
    opaqueCanCert outT8 2 = false ∧ opaqueCanCert outT8 3 = false := by
  let loT8 : Nat → Bool := fun a => a == 0
  let hiT8 : Nat → Bool := fun a => a < 4
  have hRT : OpaqueRuntimeClosed t8Prog ctlOracle loT8 [] hiT8 [(s1, c1)] := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a ha _; exact decide_eq_true ha
    · intro r hr hlt _ _; exact decide_eq_true hlt
    · intro w hw hlt _ _ _; exact decide_eq_true hlt
    · intro b hb; cases hb
    · intro e he _ _
      simp only [t8Prog, t8Base, List.mem_singleton] at he; subst he; exact .head _
  have hNoLo2 : ¬ extInterp t8Prog.baseProg [] loT8 2 := by
    rintro ⟨a', _, hLo, hRel, _⟩
    have : a' = 0 := by simpa [loT8] using hLo
    subst this; cases hRel
  have hNoLo3 : ¬ extInterp t8Prog.baseProg [] loT8 3 := by
    rintro ⟨a', _, hLo, hRel, _⟩
    have : a' = 0 := by simpa [loT8] using hLo
    subst this; cases hRel
  exact ⟨t8Model1_consistent, t8Model2_consistent, rfl, rfl, rfl, rfl, rfl, rfl, hRT,
    ⟨hNoLo2, extInterp_of_mem t8Prog.baseProg [(s1, c1)] hiT8 (by decide) rfl⟩,
    ⟨hNoLo3, extInterp_of_mem t8Prog.baseProg [(s1, c1)] hiT8 (by decide) rfl⟩,
    rfl, rfl⟩

-- Control 4 (Blocker 1 Ground `p(1)` + `s1 = 1` + `when (= ?x s1)`):
--   Atoms: 0 = p(1) [base], 1 = ok :- p(1), when (= 1 s1), 2 = bad :- p(1), not ok.
--   EGD:   s1 = 1 :- p(1).
def b1CapRel : Nat → Nat
  | 0 => 0  -- p
  | 1 => 1  -- ok
  | 2 => 2  -- bad
  | n => n + 10

def b1CapArgs : Nat → List FTerm
  | 0 => [c1]
  | _ => []

def b1CapBase : EgdProgram where
  bound := 3
  base := fun a => a == 0
  rules := [⟨2, [0], [1]⟩]     -- bad :- p(1), not ok
  egds := [⟨s1, c1, [0], []⟩]  -- s1 = 1 :- p(1)
  atomRel := b1CapRel
  atomArgs := b1CapArgs
  atomKeyInj := by
    intro a b ha hb hrel _
    have : a = 0 ∨ a = 1 ∨ a = 2 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl <;>
    first | rfl | (dsimp [b1CapRel] at hrel; omega)

def b1CapProg : OpaqueEgdProgram where
  baseProg := b1CapBase
  whenRules := [⟨1, [0], [], [c1, s1], eqSlot01⟩]
  bindRules := []
  bind_head_rel := fun _ h => by cases h

/-- Control 4 (Blocker 1 Ground `capEnv` Positive Control):
    On `p(1); s1 = 1; ok :- p(?x), when (= ?x s1); bad :- p(1), not ok`,
    `groundNormalizeEnv` maps `[c1, s1] ↦ some [c1, c1]`, `opaqueWhenLo` fires `ok` via
    `SafeSeedAtomOpaque`, and EVERY consistent model `(M, OI)` has `M(ok) = true ∧ M(bad) = false`! -/
theorem blocker1_ground_capEnv_control :
    groundNormalizeEnv (ctlOracle.gnormOf [(s1, c1)]) [c1, s1] = some [c1, c1] ∧
    opaqueWhenLo eqSlot01 (ctlOracle.gnormOf [(s1, c1)]) [c1, s1] = true ∧
    SafeSeedAtomOpaque b1CapProg ctlOracle (fun r => if r == 0 then 0 else 1) 1 (fun a => a == 0) 1 ∧
    (∀ M OI, ConsistentOpaqueModel b1CapProg M OI → M 1 = true ∧ M 2 = false) := by
  let st : Nat → Nat := fun r => if r == 0 then 0 else 1
  have hS0 : SafeSeedAtomOpaque b1CapProg ctlOracle st 1 (fun a => a == 0) 0 := .base (by decide) rfl
  have hEgd : SafeSeedEgdOpaque b1CapProg ctlOracle st 1 (fun a => a == 0) (s1, c1) :=
    .fire (e := ⟨s1, c1, [0], []⟩) (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn)
  have hS1 : SafeSeedAtomOpaque b1CapProg ctlOracle st 1 (fun a => a == 0) 1 :=
    .whenRule (w := ⟨1, [0], [], [c1, s1], eqSlot01⟩) (E := [(s1, c1)]) (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn)
      (fun eq heq => by simp only [List.mem_singleton] at heq; subst heq; exact hEgd)
      rfl
  refine ⟨rfl, rfl, hS1, ?_⟩
  intro M OI hM
  have hM0 : M 0 = true := hM.closed.base_closed 0 (by decide) rfl
  have hM1 : M 1 = true :=
    (safe_seed_sound_opaque b1CapProg ctlOracle st 1 (fun a => a == 0) M OI hM
      (fun n hn hlt _ => by
        have : n = 0 ∨ n = 1 ∨ n = 2 := by simp [b1CapProg, b1CapBase] at hn; omega
        rcases this with rfl | rfl | rfl
        · rfl
        · simp [b1CapProg, b1CapBase, b1CapRel, st] at hlt
        · simp [b1CapProg, b1CapBase, b1CapRel, st] at hlt)).1 1 hS1
  refine ⟨hM1, ?_⟩
  let S : Nat → Prop := fun a => a ≠ 2 ∧ M a = true
  have hClosedS : OpaquePropClosed b1CapProg M (firedEgds b1CapProg.baseProg M) OI
      (firedEgds b1CapProg.baseProg M) S := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [b1CapProg, b1CapBase] at hb; exact hb
      subst this; exact ⟨by decide, hM0⟩
    · intro r hr _ _ hNeg
      simp only [b1CapProg, b1CapBase, List.mem_singleton] at hr; subst hr
      have h1 := hNeg 1 (.head _); rw [hM1] at h1; cases h1
    · intro w hw _ _ _ _
      simp only [b1CapProg, List.mem_singleton] at hw; subst hw
      exact ⟨by decide, hM1⟩
    · intro b hb; cases hb
    · intro a b ha hb hSa hRel _
      have : a = 0 ∨ a = 1 ∨ a = 2 := by simp [b1CapProg, b1CapBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 := by simp [b1CapProg, b1CapBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl <;>
      first | exact hSa | exact absurd hRel (by decide)
  cases hM2 : M 2 with
  | false => rfl
  | true =>
    have hS2 := hM.minimal S (firedEgds b1CapProg.baseProg M)
      (fun e he hPos hNeg => by
        rw [firedEgds, mem_activeEgds_iff]
        exact ⟨e, he, fun p hp => (hPos p hp).2, hNeg, rfl⟩)
      hClosedS 2 (by decide) hM2
    exact False.elim (hS2.1 rfl)

-- Control 5 (4-line Unresolved-`bind` Bomb + Repro 2G):
--   Atoms: 0 = p(s1) [base], 1 = p(5), 2 = r(6), 3 = r(7), 4 = bad :- p(s1), not r(7).
--   Bind:  r(?y) :- p(s1), bind ?y (if (= s1 5) 6 7).
--   EGD:   s1 = 5 :- p(s1), bad.
def bindBombFn : List FTerm → Option FTerm
  | [x] => some (if ftermEqB x c5 then c6 else c7)
  | _ => none

def bindBombHeadOf : FTerm → Option Nat
  | .const 6 => some 2
  | .const 7 => some 3
  | _ => none

def bindBombRel : Nat → Nat
  | 0 => 0  -- p(s1)
  | 1 => 0  -- p(5)
  | 2 => 1  -- r(6)
  | 3 => 1  -- r(7)
  | 4 => 2  -- bad
  | n => n + 10

def bindBombArgs : Nat → List FTerm
  | 0 => [s1]
  | 1 => [c5]
  | 2 => [c6]
  | 3 => [c7]
  | _ => []

def bindBombBase : EgdProgram where
  bound := 5
  base := fun a => a == 0
  rules := [⟨4, [0], [3]⟩]     -- bad :- p(s1), not r(7)
  egds := [⟨s1, c5, [0, 4], []⟩]  -- s1 = 5 :- p(s1), bad
  atomRel := bindBombRel
  atomArgs := bindBombArgs
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by omega
    have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 := by omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
    rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
    first | rfl | (dsimp [bindBombRel] at hrel; omega) |
      (dsimp [bindBombArgs, s1, c5, c6, c7] at hargs; cases hargs)

def bindBombProg : OpaqueEgdProgram where
  baseProg := bindBombBase
  whenRules := []
  bindRules := [⟨1, [0], [], [s1], bindBombFn, bindBombHeadOf⟩]
  bind_head_rel := by
    intro b hb v a hHead
    simp only [List.mem_singleton] at hb; subst hb
    cases v with
    | skolem _ _ => cases hHead
    | app _ _ => cases hHead
    | const c =>
      unfold bindBombHeadOf at hHead
      cases c with
      | zero => cases hHead
      | succ c1' => cases c1' with
        | zero => cases hHead
        | succ c2' => cases c2' with
          | zero => cases hHead
          | succ c3' => cases c3' with
            | zero => cases hHead
            | succ c4' => cases c4' with
              | zero => cases hHead
              | succ c5' => cases c5' with
                | zero => cases hHead
                | succ c6' => cases c6' with
                  | zero =>
                    simp only [Option.some.injEq] at hHead; subst hHead; exact ⟨by decide, rfl⟩
                  | succ c7' => cases c7' with
                    | zero =>
                      simp only [Option.some.injEq] at hHead; subst hHead; exact ⟨by decide, rfl⟩
                    | succ _ => cases hHead

-- Consistent model M of `bindBombProg`: s1 ↦ 2 => bind returns 7 => r(7) = T, bad = F, E = []!
def bindBombModel : Nat → Bool
  | 0 => true   -- p(s1)
  | 3 => true   -- r(7)
  | _ => false  -- p(5), r(6), bad

theorem bindBombVal_sat :
    SatisfiesEqs (herbrandInterp t8Val2) (firedEgds bindBombProg.baseProg bindBombModel) := by
  intro p hp
  have hF : firedEgds bindBombProg.baseProg bindBombModel = [] := rfl
  rw [hF] at hp
  cases hp

def bindBombOI : OpaqueInterp (firedEgds bindBombProg.baseProg bindBombModel) :=
  herbrandOpaqueInterp t8Val2 (firedEgds bindBombProg.baseProg bindBombModel) bindBombVal_sat

theorem bindBombModel_consistent : ConsistentOpaqueModel bindBombProg bindBombModel bindBombOI := by
  refine ⟨⟨FTerm, herbrandInterp t8Val2, herbrandInterp_finiteTree _, bindBombVal_sat⟩, ?_, ?_⟩
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a _ hb
      have : a = 0 := by simp [bindBombProg, bindBombBase] at hb; exact hb
      subst this; rfl
    · intro r hr _ _ hNeg
      simp only [bindBombProg, bindBombBase, List.mem_singleton] at hr; subst hr
      have h3 := hNeg 3 (.head _); cases h3
    · intro w hw; cases hw
    · intro b hb _ _ v a hBind hHead _
      simp only [bindBombProg, List.mem_singleton] at hb; subst hb
      have hv : v = c7 := by
        change some c7 = some v at hBind
        exact (Option.some.inj hBind).symm
      subst hv
      change some 3 = some a at hHead
      have ha3 : a = 3 := (Option.some.inj hHead).symm
      subst ha3; rfl
    · intro a b ha hb hMa hRel hCong
      have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by simp [bindBombProg, bindBombBase] at ha; omega
      have : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 := by simp [bindBombProg, bindBombBase] at hb; omega
      rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      rcases ‹b = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl <;>
      first | rfl | exact absurd hRel (by decide) | exact absurd hMa (by decide) |
      (have hB : ftermListEqB (evalTerms (herbrandInterp t8Val2) (bindBombProg.baseProg.atomArgs 0))
          (evalTerms (herbrandInterp t8Val2) (bindBombProg.baseProg.atomArgs 1)) = true := by
         rw [congList_evalTerms (herbrandInterp t8Val2) bindBombVal_sat hCong]; exact ftermListEqB_refl _;
       exact absurd hB (by decide)) |
      (have hB : ftermListEqB (evalTerms (herbrandInterp t8Val2) (bindBombProg.baseProg.atomArgs 3))
          (evalTerms (herbrandInterp t8Val2) (bindBombProg.baseProg.atomArgs 2)) = true := by
         rw [congList_evalTerms (herbrandInterp t8Val2) bindBombVal_sat hCong]; exact ftermListEqB_refl _;
       exact absurd hB (by decide))
  · intro S _ _ hClosedS a ha hMa
    have hS0 : S 0 := hClosedS.base_closed 0 (by decide) rfl
    have hS3 : S 3 := hClosedS.bind_closed ⟨1, [0], [], [s1], bindBombFn, bindBombHeadOf⟩ (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hS0)
      (fun _ hn => by cases hn) c7 3 rfl rfl (by decide)
    have : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 := by simp [bindBombProg, bindBombBase] at ha; omega
    rcases ‹a = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl
    · exact hS0
    · cases hMa
    · cases hMa
    · exact hS3
    · cases hMa

/-- Control 5 (4-line Unresolved-`bind` Bomb & Repro 2G Control):
    1. On `p(s1); r(?y) :- p(?x), bind ?y (if (= ?x 5) 6 7); bad :- not r(7); s1 = 5 :- bad`,
       `bindBombModel` is a consistent model with `bad = false`, while `groundNormalizeEnv` on `[s1]`
       under `E_lo = []` returns `none`, triggering `.failClosed .unresolvedOpaqueBind` -> `Bel.U`
       and `opaqueCanCert = false` (NEVER false `bad = Bel.T`)!
    2. On Repro 2G (`p(pair(s1, s2)); s2 = 2; obs :- p(pair(s1, 2))`), `groundNormalizeEnv` under
       `[(s2, c2)]` on `[mkPair s1 s2]` returns `none`, so `opaqueWhenHi` returns `true` -> `obs = Bel.U`
       (NEVER falsely rejecting `obs` as `Bel.F`)! -/
theorem unresolved_bind_bomb_and_repro2G_control :
    ConsistentOpaqueModel bindBombProg bindBombModel bindBombOI ∧
    bindBombModel 4 = false ∧
    groundNormalizeEnv (ctlOracle.gnormOf []) [s1] = none ∧
    opaqueTruth bindBombProg (.failClosed .unresolvedOpaqueBind) 4 = Bel.U ∧
    opaqueCanCert (.failClosed .unresolvedOpaqueBind) 4 = false ∧
    groundNormalizeEnv (ctlOracle.gnormOf [(s2, c2)]) [mkPair s1 s2] = none ∧
    opaqueWhenHi (fun _ => false) (ctlOracle.gnormOf [(s2, c2)]) [mkPair s1 s2] = true :=
  ⟨bindBombModel_consistent, rfl, rfl, rfl, rfl, rfl, rfl⟩

end OpaqueControls

/-! ## 9. Opaque `LogicWorld` Certificate Soundness (`$opaque` Liar Sentinel) -/

/-- 3-valued Belnap embedding of a classical 2-valued model `M` (bounded by `P.baseProg.bound`)
    together with a fresh undecided sentinel atom `u` (`"$opaque" ↦ Bel.U`). -/
def opaqueBelModel (bound : Nat) (M : Nat → Bool) (u : Nat) : Nat → Bel :=
  fun a => if a = u then Bel.U else if a < bound then Bel.ofBool (M a) else Bel.F

/-- Exact contract verified by `verifyWfsWorld` for a `LogicWorld` representing an
    `OpaqueEgdProgram` with fresh liar-sentinel atom `u` (`"$opaque"`):
    1. `u` is strictly disjoint from program atoms `< P.baseProg.bound` and absent from `w.base`.
    2. `$opaque_liar` (`u :- not u`) is present in `w.rules`.
    3. Every non-`u`-guarded ground rule in `w.rules` is sound in `(M, OI)`.
    4. Every base fact, rule, firing opaque `when`/`bind` rule, and EGD congruence bridge of `P`
       is represented in `w.rules` (possibly guarded by `not u`). -/
structure OpaqueWorldEmbed (P : OpaqueEgdProgram) (w : LogicWorld) (u : Nat)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M)) : Prop where
  bound_le : P.baseProg.bound ≤ w.bound
  u_lt : u < w.bound
  u_fresh : P.baseProg.bound ≤ u
  base_sound : ∀ a, a < w.bound → w.base a = true → a < P.baseProg.bound ∧ M a = true
  base_covers : ∀ a, a < P.baseProg.bound → P.baseProg.base a = true → w.base a = true
  liar_mem : GroundRule.mk u [] [u] ∈ w.rules
  exact_rule_sound : ∀ r, r ∈ w.rules → r.head < w.bound → u ∉ r.negBody →
    (∀ p, p ∈ r.posBody → p < P.baseProg.bound ∧ M p = true) →
    (∀ n, n ∈ r.negBody → n ≠ u ∧ (n < P.baseProg.bound → M n = false)) →
    r.head < P.baseProg.bound ∧ M r.head = true
  prog_rules_covered : ∀ r, r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
    ∃ rw, rw ∈ w.rules ∧ rw.head = r.head ∧
      (∀ p, p ∈ rw.posBody → p ∈ r.posBody) ∧
      (∀ n, n ∈ rw.negBody → n = u ∨ n ∈ r.negBody)
  when_rules_covered : ∀ wr, wr ∈ P.whenRules → wr.head < P.baseProg.bound →
    OI.evalWhen wr.pred wr.env = true →
    ∃ rw, rw ∈ w.rules ∧ rw.head = wr.head ∧
      (∀ p, p ∈ rw.posBody → p ∈ wr.posBody) ∧
      (∀ n, n ∈ rw.negBody → n = u ∨ n ∈ wr.negBody)
  bind_rules_covered : ∀ br, br ∈ P.bindRules → ∀ v a,
    OI.evalBind br.fn br.env = some v → br.headOf v = some a → a < P.baseProg.bound →
    ∃ rw, rw ∈ w.rules ∧ rw.head = a ∧
      (∀ p, p ∈ rw.posBody → p ∈ br.posBody) ∧
      (∀ n, n ∈ rw.negBody → n = u ∨ n ∈ br.negBody)
  cong_rules_covered : ∀ (hi : Nat → Bool),
    (∀ a, a < P.baseProg.bound → P.baseProg.base a = true → hi a = true) →
    (∀ r, r ∈ w.rules → (∀ p, p ∈ r.posBody → hi p = true) →
      (∀ n, n ∈ r.negBody → n = u ∨ (n < P.baseProg.bound → M n = false)) → hi r.head = true) →
    ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
      hi a = true → P.baseProg.atomRel a = P.baseProg.atomRel b →
      CongList (activeEgds P.baseProg hi M) (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      hi b = true

theorem opaqueBelModel_wfsModel
    (P : OpaqueEgdProgram) (w : LogicWorld) (u : Nat)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hM : ConsistentOpaqueModel P M OI)
    (hE : OpaqueWorldEmbed P w u M OI) :
    WFSModel w (opaqueBelModel P.baseProg.bound M u) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro a
    unfold opaqueBelModel
    split
    · intro h; cases h
    · split
      · intro h; exact h
      · intro h; cases h
  · intro a ha hb
    have ⟨haB, hMa⟩ := hE.base_sound a ha hb
    have hNeq : a ≠ u := Nat.ne_of_lt (Nat.lt_of_lt_of_le haB hE.u_fresh)
    simp [opaqueBelModel, hNeq, haB, Bel.ofBool, hMa]
  · intro r hr hlt hPos hNeg
    by_cases hu : u ∈ r.negBody
    · have hFalse := hNeg u hu
      simp [opaqueBelModel, Bel.U] at hFalse
    · have hPosM : ∀ p, p ∈ r.posBody → p < P.baseProg.bound ∧ M p = true := by
        intro p hp
        have hP := hPos p hp
        by_cases hpu : p = u
        · subst hpu; simp [opaqueBelModel, Bel.U] at hP
        · by_cases hpB : p < P.baseProg.bound
          · simp [opaqueBelModel, hpu, hpB, Bel.ofBool] at hP
            exact ⟨hpB, hP⟩
          · simp [opaqueBelModel, hpu, hpB, Bel.F] at hP
      have hNegM : ∀ n, n ∈ r.negBody → n ≠ u ∧ (n < P.baseProg.bound → M n = false) := by
        intro n hn
        have hN := hNeg n hn
        by_cases hnu : n = u
        · subst hnu; exact absurd hn hu
        · refine ⟨hnu, fun hnB => ?_⟩
          simp [opaqueBelModel, hnu, hnB, Bel.ofBool] at hN
          exact hN
      have ⟨hHeadB, hHeadM⟩ := hE.exact_rule_sound r hr hlt hu hPosM hNegM
      have hHeadNeq : r.head ≠ u := Nat.ne_of_lt (Nat.lt_of_lt_of_le hHeadB hE.u_fresh)
      simp [opaqueBelModel, hHeadNeq, hHeadB, Bel.ofBool, hHeadM]
  · intro hi hBaseHi hRuleHi a ha hHiA
    have hBaseProg : ∀ x, x < P.baseProg.bound → P.baseProg.base x = true → hi x = true :=
      fun x hx hb => hBaseHi x (Nat.lt_of_lt_of_le hx hE.bound_le) (hE.base_covers x hx hb)
    have hRuleHi' : ∀ r, r ∈ w.rules →
        (∀ p, p ∈ r.posBody → hi p = true) →
        (∀ n, n ∈ r.negBody → n = u ∨ (n < P.baseProg.bound → M n = false)) → hi r.head = true := by
      intro r hr hPos hNeg
      apply hRuleHi r hr hPos
      intro n hn
      rcases hNeg n hn with rfl | hMn
      · simp [opaqueBelModel, Bel.U]
      · by_cases hnu : n = u
        · subst hnu; simp [opaqueBelModel, Bel.U]
        · by_cases hnB : n < P.baseProg.bound
          · simp [opaqueBelModel, hnu, hnB, Bel.ofBool, hMn hnB]
          · simp [opaqueBelModel, hnu, hnB, Bel.F]
    by_cases hau : a = u
    · subst hau
      exact hRuleHi' ⟨a, [], [a]⟩ hE.liar_mem (fun _ hp => by cases hp)
        (fun n hn => by simp only [List.mem_singleton] at hn; exact Or.inl hn)
    · by_cases haB : a < P.baseProg.bound
      · simp [opaqueBelModel, hau, haB, Bel.ofBool] at hHiA
        have hEgdS : ∀ e, e ∈ P.baseProg.egds →
            (∀ p, p ∈ e.posBody → hi p = true) →
            (∀ n, n ∈ e.negBody → M n = false) →
            (e.lhs, e.rhs) ∈ activeEgds P.baseProg hi M := by
          intro e he hPos hNeg
          rw [mem_activeEgds_iff]
          exact ⟨e, he, hPos, hNeg, rfl⟩
        have hClosedS : OpaquePropClosed P M (firedEgds P.baseProg M) OI
            (activeEgds P.baseProg hi M) (fun x => hi x = true) := by
          refine ⟨hBaseProg, ?_, ?_, ?_, ?_⟩
          · intro r hr hlt hPos hNeg
            rcases hE.prog_rules_covered r hr hlt with ⟨rw, hrw, hHead, hSubP, hSubN⟩
            rw [← hHead]
            exact hRuleHi' rw hrw (fun p hp => hPos p (hSubP p hp))
              (fun n hn => match hSubN n hn with
                | Or.inl h => Or.inl h
                | Or.inr h => Or.inr (fun _ => hNeg n h))
          · intro wr hwr hlt hPos hNeg hWhen
            rcases hE.when_rules_covered wr hwr hlt hWhen with ⟨rw, hrw, hHead, hSubP, hSubN⟩
            rw [← hHead]
            exact hRuleHi' rw hrw (fun p hp => hPos p (hSubP p hp))
              (fun n hn => match hSubN n hn with
                | Or.inl h => Or.inl h
                | Or.inr h => Or.inr (fun _ => hNeg n h))
          · intro br hbr hPos hNeg v x hBind hHead hx
            rcases hE.bind_rules_covered br hbr v x hBind hHead hx with ⟨rw, hrw, hH, hSubP, hSubN⟩
            rw [← hH]
            exact hRuleHi' rw hrw (fun p hp => hPos p (hSubP p hp))
              (fun n hn => match hSubN n hn with
                | Or.inl h => Or.inl h
                | Or.inr h => Or.inr (fun _ => hNeg n h))
          · intro x y hx hy hHiX hRel hCong
            exact hE.cong_rules_covered hi hBaseProg hRuleHi' x y hx hy hHiX hRel hCong
        exact hM.minimal (fun x => hi x = true) (activeEgds P.baseProg hi M) hEgdS hClosedS a haB hHiA
      · simp [opaqueBelModel, hau, haB, Bel.F] at hHiA

/-- End-to-End Opaque `WfsCert` Soundness Theorem (`wfs_cert_opaque_sound`):
    If a `LogicWorld` `w` with fresh `$opaque` liar sentinel `u` satisfies `OpaqueWorldEmbed`
    for every consistent model `(M, OI)` of `P`, then ANY `WFSCert` accepted by `checkDeriv w c target`
    guarantees `M target = true` in EVERY consistent model (blocking ALL forged certs for undecided/false
    atoms like `bad` or `obs` on T8!). -/
theorem wfs_cert_opaque_sound
    (P : OpaqueEgdProgram) (w : LogicWorld) (u : Nat) (c : WFSCert) (target : Nat)
    (hBound : target < P.baseProg.bound)
    (hCheck : checkDeriv w c target = true)
    (hEmbed : ∀ M OI, ConsistentOpaqueModel P M OI → OpaqueWorldEmbed P w u M OI) :
    ∀ M OI, ConsistentOpaqueModel P M OI → M target = true := by
  intro M OI hM
  have hE := hEmbed M OI hM
  have hNeq : target ≠ u := Nat.ne_of_lt (Nat.lt_of_lt_of_le hBound hE.u_fresh)
  have hHolds : WFSHolds w target := checkDeriv_sound w c target hCheck
  have hLo : (opaqueBelModel P.baseProg.bound M u target).lo :=
    (hHolds.2 (opaqueBelModel P.baseProg.bound M u) (opaqueBelModel_wfsModel P w u M OI hM hE)).1
  simpa [opaqueBelModel, hNeq, hBound, Bel.ofBool] using hLo

namespace OpaqueControls

/-- Canonical `LogicWorld` for T8 with fresh `$opaque` liar sentinel `u = 4`:
    - `0 = p(s1)` [base], `1 = p(1)`, `2 = obs`, `3 = bad`, `4 = $opaque`
    - rules:
      - `bad :- p(s1), not obs`         (exact `lo` rule)
      - `obs :- p(s1), not $opaque`     (`overApprox` `hiStep` rule)
      - `p(1) :- p(s1), not obs`        (`$egd_cong` bridge for `s1 = 1 :- p(s1), not obs`)
      - `$opaque :- not $opaque`        (`$opaque_liar` sentinel) -/
def t8OpaqueWorld : LogicWorld where
  bound := 5
  base := fun a => a == 0
  rules := [
    ⟨3, [0], [2]⟩,
    ⟨2, [0], [4]⟩,
    ⟨1, [0], [2]⟩,
    ⟨4, [], [4]⟩
  ]

theorem t8OpaqueWorld_embed1 : OpaqueWorldEmbed t8Prog t8OpaqueWorld 4 t8Model1 t8OI1 := by
  refine ⟨by decide, by decide, by decide, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · intro a _ hb
    have ha : a = 0 := by simpa [t8OpaqueWorld] using hb
    subst ha; exact ⟨by decide, rfl⟩
  · intro a _ hb
    have ha : a = 0 := by simpa [t8Prog, t8Base] using hb
    subst ha; rfl
  · exact .tail _ (.tail _ (.tail _ (.head _)))
  · intro r hr _ hNoU _ _
    simp only [t8OpaqueWorld, List.mem_cons, List.not_mem_nil, or_false] at hr
    rcases hr with rfl | rfl | rfl | rfl
    · exact ⟨by decide, rfl⟩
    · exact absurd (.head _) hNoU
    · exact ⟨by decide, rfl⟩
    · exact absurd (.head _) hNoU
  · intro r hr _
    simp only [t8Prog, t8Base, List.mem_singleton] at hr; subst hr
    exact ⟨⟨3, [0], [2]⟩, .head _, rfl, fun _ h => h, fun _ h => Or.inr h⟩
  · intro wr hwr _ hWhen
    simp only [t8Prog, List.mem_singleton] at hwr; subst hwr
    cases hWhen
  · intro br hbr; cases hbr
  · intro hi hBase hRule a b ha hb hHiA hRel _
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
    have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by simp [t8Prog, t8Base] at hb; omega
    rcases hA with rfl | rfl | rfl | rfl <;> rcases hB with rfl | rfl | rfl | rfl
    all_goals first
      | exact hHiA
      | exact absurd hRel (by decide)
      | exact hBase 0 (by decide) rfl
      | exact hRule ⟨1, [0], [2]⟩ (.tail _ (.tail _ (.head _)))
          (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact hHiA)
          (fun n hn => by simp only [List.mem_singleton] at hn; subst hn; exact Or.inr (fun _ => rfl))

theorem t8OpaqueWorld_embed2 : OpaqueWorldEmbed t8Prog t8OpaqueWorld 4 t8Model2 t8OI2 := by
  refine ⟨by decide, by decide, by decide, ?_, ?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · intro a _ hb
    have ha : a = 0 := by simpa [t8OpaqueWorld] using hb
    subst ha; exact ⟨by decide, rfl⟩
  · intro a _ hb
    have ha : a = 0 := by simpa [t8Prog, t8Base] using hb
    subst ha; rfl
  · exact .tail _ (.tail _ (.tail _ (.head _)))
  · intro r hr _ hNoU _ hNeg
    simp only [t8OpaqueWorld, List.mem_cons, List.not_mem_nil, or_false] at hr
    rcases hr with rfl | rfl | rfl | rfl
    · have h2 := (hNeg 2 (.head _)).2 (by decide); cases h2
    · exact absurd (.head _) hNoU
    · have h2 := (hNeg 2 (.head _)).2 (by decide); cases h2
    · exact absurd (.head _) hNoU
  · intro r hr _
    simp only [t8Prog, t8Base, List.mem_singleton] at hr; subst hr
    exact ⟨⟨3, [0], [2]⟩, .head _, rfl, fun _ h => h, fun _ h => Or.inr h⟩
  · intro wr hwr _ _
    simp only [t8Prog, List.mem_singleton] at hwr; subst hwr
    exact ⟨⟨2, [0], [4]⟩, .tail _ (.head _), rfl, fun _ h => h,
      fun n hn => by simp only [List.mem_singleton] at hn; exact Or.inl hn⟩
  · intro br hbr; cases hbr
  · intro hi _ _ a b ha hb hHiA hRel hCong
    have hEmpty : activeEgds t8Prog.baseProg hi t8Model2 = [] := by
      unfold activeEgds egdActive t8Prog t8Base t8Model2
      simp
    rw [hEmpty] at hCong
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by simp [t8Prog, t8Base] at ha; omega
    have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by simp [t8Prog, t8Base] at hb; omega
    rcases hA with rfl | rfl | rfl | rfl <;> rcases hB with rfl | rfl | rfl | rfl
    all_goals first
      | exact hHiA
      | exact absurd hRel (by decide)
      | (have hEq := congList_evalTerms (herbrandInterp t8Val2)
           (fun _ h => by cases h) hCong
         have hB' : ftermListEqB (evalTerms (herbrandInterp t8Val2) (t8Prog.baseProg.atomArgs 0))
             (evalTerms (herbrandInterp t8Val2) (t8Prog.baseProg.atomArgs 1)) = true := by
           first | (rw [hEq]; exact ftermListEqB_refl _) | (rw [← hEq]; exact ftermListEqB_refl _)
         exact absurd hB' (by decide))

/-- Control 6 (T8 Opaque `LogicWorld` Non-Forgeability — closes Blocker 1 formally):
    With `$opaque_liar` and `r_obs (negBody = [$opaque])` in `t8OpaqueWorld`:
    1. BOTH `t8Model1` and `t8Model2` embed faithfully into `t8OpaqueWorld`.
    2. NO `WFSCert` in existence can prove `bad` (`3`), `obs` (`2`), or `$opaque` (`4`).
    3. Valid `WFSCert` proves base fact `p(s1)` (`0`). -/
theorem t8_opaque_world_blocks_forged_bad_cert :
    OpaqueWorldEmbed t8Prog t8OpaqueWorld 4 t8Model1 t8OI1 ∧
    OpaqueWorldEmbed t8Prog t8OpaqueWorld 4 t8Model2 t8OI2 ∧
    (∀ c : WFSCert, checkDeriv t8OpaqueWorld c 3 = false) ∧
    (∀ c : WFSCert, checkDeriv t8OpaqueWorld c 2 = false) ∧
    (∀ c : WFSCert, checkDeriv t8OpaqueWorld c 4 = false) ∧
    checkDeriv t8OpaqueWorld ⟨[], fun a => a < 5, .baseFact 0⟩ 0 = true := by
  refine ⟨t8OpaqueWorld_embed1, t8OpaqueWorld_embed2, ?_, ?_, ?_, by decide⟩
  · intro c
    cases h : checkDeriv t8OpaqueWorld c 3 with
    | false => rfl
    | true =>
      have hHolds := checkDeriv_sound t8OpaqueWorld c 3 h
      have hM2 := (hHolds.2 (opaqueBelModel t8Prog.baseProg.bound t8Model2 4)
        (opaqueBelModel_wfsModel t8Prog t8OpaqueWorld 4 t8Model2 t8OI2
          t8Model2_consistent t8OpaqueWorld_embed2)).1
      cases hM2
  · intro c
    cases h : checkDeriv t8OpaqueWorld c 2 with
    | false => rfl
    | true =>
      have hHolds := checkDeriv_sound t8OpaqueWorld c 2 h
      have hM1 := (hHolds.2 (opaqueBelModel t8Prog.baseProg.bound t8Model1 4)
        (opaqueBelModel_wfsModel t8Prog t8OpaqueWorld 4 t8Model1 t8OI1
          t8Model1_consistent t8OpaqueWorld_embed1)).1
      cases hM1
  · intro c
    cases h : checkDeriv t8OpaqueWorld c 4 with
    | false => rfl
    | true =>
      have hHolds := checkDeriv_sound t8OpaqueWorld c 4 h
      have hU := (hHolds.2 (opaqueBelModel t8Prog.baseProg.bound t8Model1 4)
        (opaqueBelModel_wfsModel t8Prog t8OpaqueWorld 4 t8Model1 t8OI1
          t8Model1_consistent t8OpaqueWorld_embed1)).1
      cases hU

end OpaqueControls

/-! ## 10. Schema-Constrained Opaque WFS+EGD Soundness & Never-Drop `hiFull` + Isolated `hiNoOA` Gate -/

/-- Ground relation schema specification (`rel -> groundArgs -> fits?`). -/
structure SchemaSpec where
  fitsGround : Nat → List FTerm → Bool

/-- Ground-extensional, congruence-invariant interpretation of `SchemaSpec` under EGD theory `E`. -/
structure SchemaInterp (P : OpaqueEgdProgram) (sch : SchemaSpec) (E : List (FTerm × FTerm)) where
  fitsAtom : Nat → Prop
  ground_ext : ∀ a g, a < P.baseProg.bound →
    CongList E (P.baseProg.atomArgs a) g →
    IsGroundList g →
    (fitsAtom a ↔ sch.fitsGround (P.baseProg.atomRel a) g = true)
  cong_inv : ∀ a b, a < P.baseProg.bound → b < P.baseProg.bound →
    P.baseProg.atomRel a = P.baseProg.atomRel b →
    CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
    (fitsAtom a ↔ fitsAtom b)

/-- A consistent classical model `(M, OI)` that additionally satisfies every declared `rel` schema. -/
structure ConsistentSchemaModel (P : OpaqueEgdProgram) (sch : SchemaSpec)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (SI : SchemaInterp P sch (firedEgds P.baseProg M)) : Prop where
  opaqueModel : ConsistentOpaqueModel P M OI
  schema_valid : ∀ a, a < P.baseProg.bound → M a = true → SI.fitsAtom a

/-- Runtime outcomes of schema-checked Option A Mode-1 + 3-valued opaque WFS+EGD evaluation. -/
inductive SchemaOutcome where
  | converged (lo hi : Nat → Bool) (Elo Ehi : List (FTerm × FTerm))
  | inconsistent
  | schemaError
  | failClosed (reason : FailClosedReason)

def schemaTruth (P : OpaqueEgdProgram) (out : SchemaOutcome) (a : Nat) : Bel :=
  match out with
  | .inconsistent => Bel.C
  | .schemaError => Bel.U
  | .failClosed _ => Bel.U
  | .converged lo hi Elo Ehi => ⟨extInterp P.baseProg Elo lo a, extInterp P.baseProg Ehi hi a⟩

def schemaCanCert (out : SchemaOutcome) (a : Nat) : Bool :=
  match out with
  | .converged lo hi _ _ => lo a && hi a
  | .inconsistent => false
  | .schemaError => false
  | .failClosed _ => false

def SchemaValid (P : OpaqueEgdProgram) (sch : SchemaSpec) (out : SchemaOutcome) : Prop :=
  match out with
  | .converged lo hi Elo Ehi =>
    ∀ M OI SI, ConsistentSchemaModel P sch M OI SI →
      ∀ a, a < P.baseProg.bound →
        (extInterp P.baseProg Elo lo a → M a = true) ∧ (M a = true → extInterp P.baseProg Ehi hi a)
  | .inconsistent => ∀ M OI SI, ¬ ConsistentSchemaModel P sch M OI SI
  | .schemaError => True
  | .failClosed _ => True

/-- End-to-End Schema-Constrained Option A Soundness (`schema_optionA_sound`):
    NEVER produces false `Bel.T`, NEVER produces false `Bel.F`, NEVER emits a false `WfsCert`,
    and NEVER reports false `Bel.C` on a schema-valid consistent DB! -/
theorem schema_optionA_sound (P : OpaqueEgdProgram) (sch : SchemaSpec) (out : SchemaOutcome)
    (hValid : SchemaValid P sch out)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (SI : SchemaInterp P sch (firedEgds P.baseProg M))
    (hM : ConsistentSchemaModel P sch M OI SI)
    (a : Nat) (ha : a < P.baseProg.bound) :
    ((schemaTruth P out a).lo → M a = true) ∧
    (M a = true → (schemaTruth P out a).hi) ∧
    (schemaCanCert out a = true → M a = true) := by
  cases out with
  | converged lo hi Elo Ehi =>
    have hb := hValid M OI SI hM a ha
    refine ⟨hb.1, hb.2, fun hc => ?_⟩
    simp only [schemaCanCert, Bool.and_eq_true] at hc
    exact hb.1 (extInterp_of_mem P.baseProg Elo lo ha hc.1)
  | inconsistent =>
    exact False.elim (hValid M OI SI hM)
  | schemaError =>
    refine ⟨fun h => False.elim h, fun _ => trivial, fun hc => by cases hc⟩
  | failClosed _ =>
    refine ⟨fun h => False.elim h, fun _ => trivial, fun hc => by cases hc⟩

/-- Never-Drop `hiFull` Schema Soundness Theorem (`never_drop_hi_preserves_schema_soundness`):
    If `hiFull` NEVER drops matching heads or EGD bridges on schema rejection (`OpaqueRuntimeClosed`),
    then `hiFull` bounds EVERY `ConsistentSchemaModel`, and gating convergence with ANY boolean
    post-convergence schema gate `gateOk` (`false ↦ .schemaError`, `true ↦ .converged lo hiFull`)
    unconditionally preserves `SchemaValid` (and hence `schema_optionA_sound`)! -/
theorem never_drop_hi_preserves_schema_soundness
    (P : OpaqueEgdProgram) (sch : SchemaSpec) (no : GroundNormOracle)
    (lo hiFull : Nat → Bool) (Elo EhiFull : List (FTerm × FTerm))
    (hLoBound : ∀ a, lo a = true → a < P.baseProg.bound)
    (hLo : ∀ M OI SI, ConsistentSchemaModel P sch M OI SI →
      (∀ a, a < P.baseProg.bound → extInterp P.baseProg Elo lo a → M a = true) ∧
      (∀ eq, eq ∈ Elo → eq ∈ firedEgds P.baseProg M))
    (hHiFull : OpaqueRuntimeClosed P no lo Elo hiFull EhiFull)
    (hEgdPosBound : ∀ e, e ∈ P.baseProg.egds → ∀ p, p ∈ e.posBody → p < P.baseProg.bound)
    (gateOk : Bool) :
    (∀ M OI SI, ConsistentSchemaModel P sch M OI SI →
      (∀ a, a < P.baseProg.bound → M a = true → extInterp P.baseProg EhiFull hiFull a) ∧
      (∀ eq, eq ∈ firedEgds P.baseProg M → eq ∈ EhiFull)) ∧
    SchemaValid P sch (if gateOk then .converged lo hiFull Elo EhiFull else .schemaError) := by
  have hBound : ∀ M OI SI, ConsistentSchemaModel P sch M OI SI →
      (∀ a, a < P.baseProg.bound → M a = true → extInterp P.baseProg EhiFull hiFull a) ∧
      (∀ eq, eq ∈ firedEgds P.baseProg M → eq ∈ EhiFull) := by
    intro M OI SI hM
    have ⟨hLoExt, hEloM⟩ := hLo M OI SI hM
    have hLoRaw : ∀ a, lo a = true → M a = true := fun a hla =>
      hLoExt a (hLoBound a hla) (extInterp_of_mem P.baseProg Elo lo (hLoBound a hla) hla)
    exact hi_step_bounds_model_opaque P no M lo hiFull Elo EhiFull OI
      hM.opaqueModel hLoRaw hEloM hHiFull hEgdPosBound
  refine ⟨hBound, ?_⟩
  cases gateOk with
  | false => trivial
  | true =>
    intro M OI SI hM a ha
    exact ⟨(hLo M OI SI hM).1 a ha, (hBound M OI SI hM).1 a ha⟩

/-- Deferred-`hi` `$opaque`-Guarded World Soundness (`deferred_hi_opaque_world_sound`):
    Recording a schema-deferred `hiFull` rule `rd` into `w.rules` with `u = "$opaque" ∈ rd.negBody`
    preserves `OpaqueWorldEmbed` (and therefore `wfs_cert_opaque_sound`) for EVERY model `(M, OI)`. -/
theorem deferred_hi_opaque_world_sound
    (P : OpaqueEgdProgram) (w : LogicWorld) (u : Nat) (rd : GroundRule)
    (M : Nat → Bool) (OI : OpaqueInterp (firedEgds P.baseProg M))
    (hE : OpaqueWorldEmbed P w u M OI)
    (hU : u ∈ rd.negBody) :
    OpaqueWorldEmbed P { w with rules := rd :: w.rules } u M OI := by
  refine ⟨hE.bound_le, hE.u_lt, hE.u_fresh, hE.base_sound, hE.base_covers,
    .tail _ hE.liar_mem, ?_, ?_, ?_, ?_, ?_⟩
  · intro r hr hlt hNoU hPos hNeg
    cases hr with
    | head => exact absurd hU hNoU
    | tail _ hr' => exact hE.exact_rule_sound r hr' hlt hNoU hPos hNeg
  · intro r hr hlt
    rcases hE.prog_rules_covered r hr hlt with ⟨rw, hrw, hH, hP, hN⟩
    exact ⟨rw, .tail _ hrw, hH, hP, hN⟩
  · intro wr hwr hlt hWhen
    rcases hE.when_rules_covered wr hwr hlt hWhen with ⟨rw, hrw, hH, hP, hN⟩
    exact ⟨rw, .tail _ hrw, hH, hP, hN⟩
  · intro br hbr v a hBind hHead ha
    rcases hE.bind_rules_covered br hbr v a hBind hHead ha with ⟨rw, hrw, hH, hP, hN⟩
    exact ⟨rw, .tail _ hrw, hH, hP, hN⟩
  · intro hi hBase hRule a b ha hb hHiA hRel hCong
    exact hE.cong_rules_covered hi hBase (fun r hr => hRule r (.tail _ hr)) a b ha hb hHiA hRel hCong

-- Isolated convergence-only `hiNoOA` closure (`hiLoCong.noOverApprox = true`):
-- evaluates unresolved `when` as `false` (`opaqueWhenLo`), never assuming any `overApprox` branch.
mutual
inductive HiNoOAAtom (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (lo : Nat → Bool) (Elo : List (FTerm × FTerm)) : Nat → Prop where
  | base {a : Nat} : a < P.baseProg.bound → P.baseProg.base a = true →
      HiNoOAAtom P no lo Elo a
  | rule {r : GroundRule} : r ∈ P.baseProg.rules → r.head < P.baseProg.bound →
      (∀ p, p ∈ r.posBody → HiNoOAAtom P no lo Elo p) →
      (∀ n, n ∈ r.negBody → lo n = false) →
      HiNoOAAtom P no lo Elo r.head
  | whenRule {w : OpaqueWhenRule} : w ∈ P.whenRules → w.head < P.baseProg.bound →
      (∀ p, p ∈ w.posBody → HiNoOAAtom P no lo Elo p) →
      (∀ n, n ∈ w.negBody → lo n = false) →
      opaqueWhenLo w.pred (no.gnormOf Elo) w.env = true →
      HiNoOAAtom P no lo Elo w.head
  | bindRule {b : OpaqueBindRule} {g : List FTerm} {v : FTerm} {a : Nat} :
      b ∈ P.bindRules → a < P.baseProg.bound →
      (∀ p, p ∈ b.posBody → HiNoOAAtom P no lo Elo p) →
      (∀ n, n ∈ b.negBody → lo n = false) →
      groundNormalizeEnv (no.gnormOf Elo) b.env = some g →
      b.fn g = some v → b.headOf v = some a →
      HiNoOAAtom P no lo Elo a
  | cong {a b : Nat} {E : List (FTerm × FTerm)} :
      a < P.baseProg.bound → b < P.baseProg.bound →
      HiNoOAAtom P no lo Elo a →
      P.baseProg.atomRel a = P.baseProg.atomRel b →
      (∀ eq, eq ∈ E → HiNoOAEgd P no lo Elo eq) →
      CongList E (P.baseProg.atomArgs a) (P.baseProg.atomArgs b) →
      HiNoOAAtom P no lo Elo b

inductive HiNoOAEgd (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (lo : Nat → Bool) (Elo : List (FTerm × FTerm)) : (FTerm × FTerm) → Prop where
  | fire {e : EgdRule} : e ∈ P.baseProg.egds →
      (∀ p, p ∈ e.posBody → HiNoOAAtom P no lo Elo p) →
      (∀ n, n ∈ e.negBody → lo n = false) →
      HiNoOAEgd P no lo Elo (e.lhs, e.rhs)
end

/-- Isolated `hiNoOA` Containment & Zero-OverApprox-Assumption Theorem (`hiNoOA_subset_hiFull_sound`):
    1. Every atom and EGD derived in isolated `hiNoOA` is contained in EVERY `OpaqueRuntimeClosed` `(hiFull, EhiFull)`.
    2. Every `when` firing in `hiNoOA` holds in EVERY `OpaqueInterp` extending `Elo` (zero `overApprox` assumptions). -/
theorem hiNoOA_subset_hiFull_sound (P : OpaqueEgdProgram) (no : GroundNormOracle)
    (lo hiFull : Nat → Bool) (Elo EhiFull : List (FTerm × FTerm))
    (hHiFull : OpaqueRuntimeClosed P no lo Elo hiFull EhiFull) :
    (∀ a, HiNoOAAtom P no lo Elo a → extInterp P.baseProg EhiFull hiFull a) ∧
    (∀ eq, HiNoOAEgd P no lo Elo eq → eq ∈ EhiFull) ∧
    (∀ (w : OpaqueWhenRule), opaqueWhenLo w.pred (no.gnormOf Elo) w.env = true →
      ∀ (E : List (FTerm × FTerm)), (∀ eq, eq ∈ Elo → eq ∈ E) →
        ∀ (OI : OpaqueInterp E), OI.evalWhen w.pred w.env = true) := by
  have hWhenLoHi : ∀ (pred : List FTerm → Bool) (env : List FTerm),
      opaqueWhenLo pred (no.gnormOf Elo) env = true →
      opaqueWhenHi pred (no.gnormOf Elo) env = true := by
    intro pred env h
    unfold opaqueWhenLo at h
    unfold opaqueWhenHi
    cases hNorm : groundNormalizeEnv (no.gnormOf Elo) env with
    | none => simp [hNorm] at h
    | some g => simp [hNorm] at h ⊢; exact h
  refine ⟨?_, ?_, ?_⟩
  · intro a ha
    exact HiNoOAAtom.rec
      (motive_1 := fun x _ => extInterp P.baseProg EhiFull hiFull x)
      (motive_2 := fun eq _ => eq ∈ EhiFull)
      (fun hlt hb => extInterp_of_mem P.baseProg EhiFull hiFull hlt (hHiFull.base_closed _ hlt hb))
      (fun hr hlt _ hneg ihPos =>
        extInterp_of_mem P.baseProg EhiFull hiFull hlt (hHiFull.rule_closed _ hr hlt ihPos hneg))
      (fun hw hlt _ hneg hWhen ihPos =>
        extInterp_of_mem P.baseProg EhiFull hiFull hlt
          (hHiFull.when_closed _ hw hlt ihPos hneg (hWhenLoHi _ _ hWhen)))
      (fun hb hlt _ hneg hNorm hFn hHead ihPos => by
        rcases hHiFull.bind_resolved_and_closed _ hb ihPos hneg with ⟨g', hNorm', hFire⟩
        rw [hNorm] at hNorm'
        cases hNorm'
        exact extInterp_of_mem P.baseProg EhiFull hiFull hlt (hFire _ _ hFn hHead hlt))
      (fun _ _ _ hRel _ hCong ihA ihE =>
        extInterp_cong P.baseProg EhiFull hiFull hRel ihA (congList_mono ihE hCong))
      (fun he _ hneg ihPos => hHiFull.egd_closed _ he ihPos hneg)
      ha
  · intro eq heq
    exact HiNoOAEgd.rec
      (motive_1 := fun x _ => extInterp P.baseProg EhiFull hiFull x)
      (motive_2 := fun p _ => p ∈ EhiFull)
      (fun hlt hb => extInterp_of_mem P.baseProg EhiFull hiFull hlt (hHiFull.base_closed _ hlt hb))
      (fun hr hlt _ hneg ihPos =>
        extInterp_of_mem P.baseProg EhiFull hiFull hlt (hHiFull.rule_closed _ hr hlt ihPos hneg))
      (fun hw hlt _ hneg hWhen ihPos =>
        extInterp_of_mem P.baseProg EhiFull hiFull hlt
          (hHiFull.when_closed _ hw hlt ihPos hneg (hWhenLoHi _ _ hWhen)))
      (fun hb hlt _ hneg hNorm hFn hHead ihPos => by
        rcases hHiFull.bind_resolved_and_closed _ hb ihPos hneg with ⟨g', hNorm', hFire⟩
        rw [hNorm] at hNorm'
        cases hNorm'
        exact extInterp_of_mem P.baseProg EhiFull hiFull hlt (hFire _ _ hFn hHead hlt))
      (fun _ _ _ hRel _ hCong ihA ihE =>
        extInterp_cong P.baseProg EhiFull hiFull hRel ihA (congList_mono ihE hCong))
      (fun he _ hneg ihPos => hHiFull.egd_closed _ he ihPos hneg)
      heq
  · intro w hWhen E hSub OI
    exact opaqueWhenLo_sound w.pred hSub OI w.env hWhen

namespace SchemaControls

open OpaqueControls

-- Control 7 (Round-3 Blocker 1 — Schema-Dropping in `hi` is Unsound vs Never-Drop `hiFull` is Sound):
--   Atoms: 0 = base(1), 1 = tk(k), 2 = tu(u), 3 = out(k), 4 = out([u]), 5 = c()
--   Schema: `out` (rel 3) requires `arr` (`app 8 [_]`).
--   Rules:  `r_oa_egd` fires `k = [u]` via `when (= k k)` (captured via `oa_trig` atom `6` in ground model),
--           `r_out`: `out(k) :- tk(k), not c()`
--           `r_c`:   `c() :- tu(u), not out([u])`
def sK : FTerm := .skolem 1 []
def sU : FTerm := .skolem 2 []
def mkArr (x : FTerm) : FTerm := .app 8 [x]

def c7Rel : Nat → Nat
  | 0 => 0  -- base
  | 1 => 1  -- tk
  | 2 => 2  -- tu
  | 3 => 3  -- out
  | 4 => 3  -- out
  | 5 => 4  -- c
  | 6 => 5  -- oa_trig
  | n => n + 10

def c7Args : Nat → List FTerm
  | 0 => [c1]
  | 1 => [sK]
  | 2 => [sU]
  | 3 => [sK]
  | 4 => [mkArr sU]
  | 5 => []
  | 6 => []
  | _ => []

def c7Base : EgdProgram where
  bound := 7
  base := fun a => a == 0 || a == 1 || a == 2
  rules := [
    ⟨3, [1], [5]⟩,   -- out(k) :- tk(k), not c()
    ⟨5, [2], [4]⟩    -- c()    :- tu(u), not out([u])
  ]
  egds := [⟨sK, mkArr sU, [6], []⟩]  -- k = [u] :- oa_trig
  atomRel := c7Rel
  atomArgs := c7Args
  atomKeyInj := by
    intro a b ha hb hrel hargs
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by omega
    have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 ∨ b = 6 := by omega
    rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    rcases hB with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    first | rfl | (dsimp [c7Rel] at hrel; omega) | (dsimp [c7Args, sK, mkArr] at hargs; cases hargs)

def c7Prog : OpaqueEgdProgram where
  baseProg := c7Base
  whenRules := [⟨6, [1], [], [sK, sK], eqSlot01⟩]  -- oa_trig :- tk(k), when (= k k)
  bindRules := []
  bind_head_rel := fun _ h => by cases h

def c7Schema : SchemaSpec where
  fitsGround := fun rel args =>
    if rel == 3 then
      match args with
      | [.app 8 [_]] => true
      | _ => false
    else true

-- Model M1: k = [c2], u = c2, oa_trig = true, out(k) = true, out([u]) = true, c() = false!
def c7Model1 : Nat → Bool
  | 0 | 1 | 2 | 3 | 4 | 6 => true
  | _ => false

def c7Val1 : Nat → List FTerm → FTerm
  | 1, [] => mkArr c2
  | 2, [] => c2
  | r, args => .skolem r args

theorem c7Val1_sat : SatisfiesEqs (herbrandInterp c7Val1) (firedEgds c7Prog.baseProg c7Model1) := by
  intro p hp
  rw [firedEgds, mem_activeEgds_iff] at hp
  rcases hp with ⟨e, he, _, _, rfl⟩
  simp only [c7Prog, c7Base, List.mem_singleton] at he; subst he; rfl

def c7OI1 : OpaqueInterp (firedEgds c7Prog.baseProg c7Model1) :=
  herbrandOpaqueInterp c7Val1 (firedEgds c7Prog.baseProg c7Model1) c7Val1_sat

def c7SI1 : SchemaInterp c7Prog c7Schema (firedEgds c7Prog.baseProg c7Model1) where
  fitsAtom := fun a => c7Schema.fitsGround (c7Prog.baseProg.atomRel a) (evalTerms (herbrandInterp c7Val1) (c7Prog.baseProg.atomArgs a)) = true
  ground_ext := by
    intro a g _ hCong hG
    rw [congList_evalTerms (herbrandInterp c7Val1) c7Val1_sat hCong,
      evalTerms_herbrand_ground c7Val1 g hG]
  cong_inv := by
    intro a b _ _ hRel hCong
    rw [hRel, congList_evalTerms (herbrandInterp c7Val1) c7Val1_sat hCong]

theorem c7Model1_consistent : ConsistentSchemaModel c7Prog c7Schema c7Model1 c7OI1 c7SI1 := by
  refine ⟨⟨?_, ?_, ?_⟩, ?_⟩
  · exact ⟨FTerm, herbrandInterp c7Val1, herbrandInterp_finiteTree _, c7Val1_sat⟩
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a ha hb
      have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by
        simp [c7Prog, c7Base] at ha; omega
      rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> first | rfl | cases hb
    · intro r hr _ _ hNeg
      simp only [c7Prog, c7Base, List.mem_cons, List.not_mem_nil, or_false] at hr
      rcases hr with rfl | rfl
      · rfl
      · have h4 := hNeg 4 (.head _); cases h4
    · intro w hw _ _ _ _
      simp only [c7Prog, List.mem_singleton] at hw; subst hw; rfl
    · intro b hb; cases hb
    · intro a b ha hb hMa hRel hCong
      have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by
        simp [c7Prog, c7Base] at ha; omega
      have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 ∨ b = 6 := by
        simp [c7Prog, c7Base] at hb; omega
      rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
      rcases hB with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
      first | rfl | exact absurd hMa (by decide) | simp [c7Prog, c7Base, c7Rel] at hRel
  · intro S E_S hEgdS hClosed a ha hMa
    have h0 : S 0 := hClosed.base_closed 0 (by decide) rfl
    have h1 : S 1 := hClosed.base_closed 1 (by decide) rfl
    have h2 : S 2 := hClosed.base_closed 2 (by decide) rfl
    have h6 : S 6 := hClosed.when_closed ⟨6, [1], [], [sK, sK], eqSlot01⟩ (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact h1)
      (fun _ hn => by cases hn) rfl
    have hE : (sK, mkArr sU) ∈ E_S := hEgdS ⟨sK, mkArr sU, [6], []⟩ (.head _)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact h6)
      (fun _ hn => by cases hn)
    have h3 : S 3 := hClosed.rule_closed ⟨3, [1], [5]⟩ (.head _) (by decide)
      (fun p hp => by simp only [List.mem_singleton] at hp; subst hp; exact h1)
      (fun n hn => by simp only [List.mem_singleton] at hn; subst hn; rfl)
    have h4 : S 4 := hClosed.cong_closed 3 4 (by decide) (by decide) h3 rfl
      (CongList.cons (Cong.base hE) CongList.nil)
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by
      simp [c7Prog, c7Base] at ha; omega
    rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl
    · exact h0
    · exact h1
    · exact h2
    · exact h3
    · exact h4
    · cases hMa
    · exact h6
  · intro a ha hMa
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by
      simp [c7Prog, c7Base] at ha; omega
    rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> first | rfl | cases hMa

def c7HiDropped : Nat → Bool
  | 0 | 1 | 2 | 5 | 6 => true
  | _ => false

def c7HiFull : Nat → Bool
  | 0 | 1 | 2 | 3 | 4 | 5 | 6 => true
  | _ => false

def c7LoBase : Nat → Bool
  | 0 | 1 | 2 => true
  | _ => false

/-- Control 7 (`schema_drop_hi_unsound_vs_never_drop`):
    Formalizes Round-3 Blocker 1 constructively:
    1. Consistent schema-valid model `c7Model1` has `c() = false` (`5`) and `out([u]) = true` (`4`).
    2. Dropping schema-deferred `out(k)` (`3`) from `hi_0` (`c7HiDropped`) lets `DerivedBelowHiOpaque`
       derive `c()` (`5`) as `Bel.T` — contradicting `c7Model1 5 = false`!
    3. Never-dropping `out(k)` in `hiFull` (`c7HiFull`) satisfies `OpaqueRuntimeClosed`, makes
       `schemaTruth ... 5 = Bel.U`, and blocks certification (`schemaCanCert ... 5 = false`)! -/
theorem schema_drop_hi_unsound_vs_never_drop :
    ConsistentSchemaModel c7Prog c7Schema c7Model1 c7OI1 c7SI1 ∧
    c7Model1 5 = false ∧
    DerivedBelowHiOpaque c7Prog ctlOracle c7HiDropped [(sK, mkArr sU)] 5 ∧
    OpaqueRuntimeClosed c7Prog ctlOracle c7LoBase [] c7HiFull [(sK, mkArr sU)] ∧
    schemaTruth c7Prog (.converged c7LoBase c7HiFull [] [(sK, mkArr sU)]) 5 = Bel.U ∧
    schemaCanCert (.converged c7LoBase c7HiFull [] [(sK, mkArr sU)]) 5 = false := by
  refine ⟨c7Model1_consistent, rfl, ?_, ?_, ?_, rfl⟩
  · refine @DerivedBelowHiOpaque.rule c7Prog ctlOracle c7HiDropped [(sK, mkArr sU)] ⟨5, [2], [4]⟩ (.tail _ (.head _)) (by decide)
      (fun p hp => by
        simp only [List.mem_singleton] at hp; subst hp
        exact DerivedBelowHiOpaque.base (by decide) rfl)
      (fun n hn => by
        simp only [List.mem_singleton] at hn; subst hn
        refine ⟨by decide, fun hExt => ?_⟩
        rcases hExt with ⟨b, hbB, hbHi, hRel, _⟩
        have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 ∨ b = 6 := by
          simp [c7Prog, c7Base] at hbB; omega
        rcases hB with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
          first | exact absurd hbHi (by decide) | simp [c7Prog, c7Base, c7Rel] at hRel)
  · refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro a ha hb
      have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 ∨ a = 4 ∨ a = 5 ∨ a = 6 := by
        simp [c7Prog, c7Base] at ha; omega
      rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> first | rfl | cases hb
    · intro r hr _ _ _
      simp only [c7Prog, c7Base, List.mem_cons, List.not_mem_nil, or_false] at hr
      rcases hr with rfl | rfl <;> rfl
    · intro w hw _ _ _ _
      simp only [c7Prog, List.mem_singleton] at hw; subst hw; rfl
    · intro b hb; cases hb
    · intro e he _ _
      simp only [c7Prog, c7Base, List.mem_singleton] at he; subst he
      exact .head _
  · have hNotLo : ¬ extInterp c7Prog.baseProg [] c7LoBase 5 := by
      intro ⟨b, hbB, hbLo, hRel, _⟩
      have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 ∨ b = 4 ∨ b = 5 ∨ b = 6 := by
        simp [c7Prog, c7Base] at hbB; omega
      rcases hB with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
        first | exact absurd hbLo (by decide) | simp [c7Prog, c7Base, c7Rel] at hRel
    have hInHi : extInterp c7Prog.baseProg [(sK, mkArr sU)] c7HiFull 5 :=
      extInterp_of_mem c7Prog.baseProg [(sK, mkArr sU)] c7HiFull (by decide) rfl
    dsimp only [schemaTruth, Bel.U]
    have hLoF : extInterp c7Prog.baseProg [] c7LoBase 5 = False :=
      propext ⟨fun h => False.elim (hNotLo h), fun h => False.elim h⟩
    have hHiT : extInterp c7Prog.baseProg [(sK, mkArr sU)] c7HiFull 5 = True :=
      propext ⟨fun _ => trivial, fun _ => hInHi⟩
    rw [hLoF, hHiT]

-- Control 8 (`oa_schema_collision_vs_non_oa_schema_error`):
--   (a) Speculative `overApprox` schema collision (`kB3Egd`): `go` (`0`, base), `q(s2)` (`1`),
--       `q(999)` (`2`, violates `not (lit 999)`), `bad :- go, not q(999)` (`3`), `oa_trig :- when (= s1 99)` (`4`).
--       In `hiNoOA`, `oa_trig` does NOT fire -> `q(999)` is NOT derived -> `gateOk = true` -> `.converged`
--       proves `go = Bel.T` and keeps `bad = Bel.U`!
--   (b) Non-opaque schema violation + unrelated `r_oa` (`kR2B3Head`): `p(1)` (`0`, base), `u :- not u` (`1`),
--       `out("evil") :- p(1), not u` (`2`, violates `rel out [int]`), unrelated `oa :- p(1), when (= s1 99)` (`3`).
--       Isolated `HiNoOAAtom` derives `out("evil")` (`2`) with `fitsGround = false` -> triggers `.schemaError`
--       where `schemaTruth = Bel.U` and `schemaCanCert = false`!
def c8bRel : Nat → Nat
  | 0 => 0  -- p
  | 1 => 1  -- u
  | 2 => 2  -- out
  | 3 => 3  -- oa
  | n => n + 10

def c8bArgs : Nat → List FTerm
  | 0 => [c1]
  | 1 => []
  | 2 => [c7]  -- "evil" sentinel const
  | 3 => []
  | _ => []

def c8bBase : EgdProgram where
  bound := 4
  base := fun a => a == 0
  rules := [
    ⟨1, [], [1]⟩,     -- u :- not u
    ⟨2, [0], [1]⟩     -- out("evil") :- p(1), not u
  ]
  egds := []
  atomRel := c8bRel
  atomArgs := c8bArgs
  atomKeyInj := by
    intro a b ha hb hrel _
    have hA : a = 0 ∨ a = 1 ∨ a = 2 ∨ a = 3 := by omega
    have hB : b = 0 ∨ b = 1 ∨ b = 2 ∨ b = 3 := by omega
    rcases hA with rfl | rfl | rfl | rfl <;>
    rcases hB with rfl | rfl | rfl | rfl <;>
    first | rfl | (dsimp [c8bRel] at hrel; omega)

def c8bProg : OpaqueEgdProgram where
  baseProg := c8bBase
  whenRules := [⟨3, [0], [], [s1], neqOne⟩]
  bindRules := []
  bind_head_rel := fun _ h => by cases h

def c8bSchema : SchemaSpec where
  fitsGround := fun rel args =>
    if rel == 2 then
      match args with
      | [.const 7] => false
      | _ => true
    else true

theorem oa_schema_collision_vs_non_oa_schema_error :
    -- (a) In `c7Prog` (`kB3Egd`-style OA EGD with unresolved `when`), isolated `HiNoOAAtom` does NOT fire `oa_trig` (`6`):
    (¬ HiNoOAAtom c7Prog ctlOracle c7LoBase [] 6) ∧
    -- (b) In `c8bProg` (`r_bad_schema :- not u` + unrelated `r_oa`), isolated `HiNoOAAtom` STILL derives `out("evil")` (`2`)
    --     violating `c8bSchema`, triggering `.schemaError` with `schemaTruth = Bel.U` and `schemaCanCert = false`:
    HiNoOAAtom c8bProg ctlOracle (fun a => a == 0) [] 2 ∧
    c8bSchema.fitsGround (c8bRel 2) (c8bArgs 2) = false ∧
    SchemaValid c8bProg c8bSchema .schemaError ∧
    schemaTruth c8bProg .schemaError 2 = Bel.U ∧
    schemaCanCert .schemaError 2 = false := by
  refine ⟨?_, ?_, rfl, trivial, rfl, rfl⟩
  · intro h6
    have hNo6 : ∀ a, HiNoOAAtom c7Prog ctlOracle c7LoBase [] a → a ≠ 6 := by
      intro a ha
      exact HiNoOAAtom.rec
        (motive_1 := fun x _ => x ≠ 6)
        (motive_2 := fun _ _ => False)
        (fun _ hb hEq => by subst hEq; cases hb)
        (fun hr _ _ _ _ hEq => by
          simp only [c7Prog, c7Base, List.mem_cons, List.not_mem_nil, or_false] at hr
          rcases hr with rfl | rfl <;> cases hEq)
        (fun hw _ _ _ hWhen _ => by
          simp only [c7Prog, List.mem_singleton] at hw; subst hw
          cases hWhen)
        (fun hb _ _ _ _ _ _ _ => by cases hb)
        (fun {a0 _ _} haB _ _ hRel _ _ ihA _ hEq => by
          subst hEq
          have hA : a0 = 0 ∨ a0 = 1 ∨ a0 = 2 ∨ a0 = 3 ∨ a0 = 4 ∨ a0 = 5 ∨ a0 = 6 := by
            simp [c7Prog, c7Base] at haB; omega
          rcases hA with rfl | rfl | rfl | rfl | rfl | rfl | rfl
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · simp [c7Prog, c7Base, c7Rel] at hRel
          · exact ihA rfl)
        (fun he _ _ ihPos => by
          simp only [c7Prog, c7Base, List.mem_singleton] at he; subst he
          exact ihPos 6 (.head _) rfl)
        ha
    exact hNo6 6 h6 rfl
  · exact @HiNoOAAtom.rule c8bProg ctlOracle (fun a => a == 0) [] ⟨2, [0], [1]⟩ (.tail _ (.head _)) (by decide)
      (fun p hp => by
        simp only [List.mem_singleton] at hp; subst hp
        exact HiNoOAAtom.base (by decide) rfl)
      (fun n hn => by simp only [List.mem_singleton] at hn; subst hn; rfl)

end SchemaControls

#print axioms schema_optionA_sound
#print axioms never_drop_hi_preserves_schema_soundness
#print axioms deferred_hi_opaque_world_sound
#print axioms hiNoOA_subset_hiFull_sound
#print axioms SchemaControls.schema_drop_hi_unsound_vs_never_drop
#print axioms SchemaControls.oa_schema_collision_vs_non_oa_schema_error

/-!
## Section 11: Dynamic Value-Entry Mode-1 Normalization (`KernelState.normVal`),
## Uncatchable Steering, `vHole` Handling, and Unconditional `when` Stratification
-/

/-- Checks whether a term contains any opaque hole leaf (`isHole c = true`) at any depth. -/
def hasHoleTerm (isHole : Nat → Bool) : FTerm → Bool
  | .const c => isHole c
  | .app _ args => hasHoleList isHole args
  | .skolem _ args => hasHoleList isHole args
where
  hasHoleList (isHole : Nat → Bool) : List FTerm → Bool
    | [] => false
    | t :: ts => hasHoleTerm isHole t || hasHoleList isHole ts

inductive NormAbort where
  | unresolved
  | conflict
  | fail
deriving DecidableEq, Repr

inductive NormStatus where
  | ground (g : FTerm)
  | abort (a : NormAbort)

/-- Runtime `Val`-entry Mode-1 normalizer (`createGroundValNormalizer` / `KernelState.normVal`):
    rejects every hole-bearing term unconditionally as `.abort .unresolved` (even without Skolems!),
    and otherwise returns the unique hole-free ground normal form under `gnorm`. -/
def normVal (isHole : Nat → Bool) (gnorm : Nat → List FTerm → List FTerm) (t : FTerm) : NormStatus :=
  if hasHoleTerm isHole t then .abort .unresolved
  else
    match groundNormalizeTerm gnorm t with
    | some g =>
      if hasHoleTerm isHole g then .abort .unresolved
      else .ground g
    | none => .abort .unresolved

theorem normVal_sound {no : GroundNormOracle} {isHole : Nat → Bool}
    {E : List (FTerm × FTerm)} {t g : FTerm}
    (h : normVal isHole (no.gnormOf E) t = .ground g) :
    Cong E t g ∧ IsGround g ∧ hasHoleTerm isHole g = false := by
  unfold normVal at h
  cases hh : hasHoleTerm isHole t with
  | true => simp [hh] at h
  | false =>
    simp only [hh, Bool.false_eq_true, ↓reduceIte] at h
    cases hg : groundNormalizeTerm (no.gnormOf E) t with
    | none => simp [hg] at h
    | some g0 =>
      simp only [hg] at h
      cases hhg : hasHoleTerm isHole g0 with
      | true => simp [hhg] at h
      | false =>
        simp only [hhg, Bool.false_eq_true, ↓reduceIte, NormStatus.ground.injEq] at h
        subst h
        exact ⟨groundExpand_sound (no.sound E) t g0 (uniqueGround_mem hg),
               groundExpand_isGround (no.isGround E) t g0 (uniqueGround_mem hg),
               hhg⟩

theorem normVal_monotone {no : GroundNormOracle} {isHole : Nat → Bool}
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2)
    (hModel2 : HasFiniteTreeModel E2)
    {t g : FTerm}
    (h1 : normVal isHole (no.gnormOf E1) t = .ground g) :
    normVal isHole (no.gnormOf E2) t = .ground g := by
  unfold normVal at h1 ⊢
  cases hh : hasHoleTerm isHole t with
  | true => simp [hh] at h1
  | false =>
    simp only [hh, Bool.false_eq_true, ↓reduceIte] at h1 ⊢
    cases hg : groundNormalizeTerm (no.gnormOf E1) t with
    | none => simp [hg] at h1
    | some g0 =>
      simp only [hg] at h1
      cases hhg : hasHoleTerm isHole g0 with
      | true => simp [hhg] at h1
      | false =>
        simp only [hhg, Bool.false_eq_true, ↓reduceIte, NormStatus.ground.injEq] at h1
        subst h1
        have hMem2 : g0 ∈ groundExpand (no.gnormOf E2) t :=
          groundExpand_monotone (no.mono hSub) t g0 (uniqueGround_mem hg)
        have hg2 : groundNormalizeTerm (no.gnormOf E2) t = some g0 :=
          uniqueGround_eq_of_all_eq hMem2 (fun u hu =>
            groundExpand_unique_of_consistent hModel2 (no.isGround E2) (no.sound E2) hu hMem2)
        simp [hg2, hhg]

inductive EvalNormRes where
  | ok (v : FTerm)
  | err
  | abort (a : NormAbort)

/-- Pure rule expression language capturing all exhaustive runtime `Val`-entry boundaries:
    variable lookup (`var`), `quote`, `hole`, dynamic runtime synthesis (`dynSynth`: `json/decode`,
    pure `host` fns), `match` `quote`/`fits` patterns (`matchQuote`), pure ops, and `catch`. -/
inductive NormExpr where
  | var (idx : Nat)
  | quote (v : FTerm)
  | hole (lbl : Nat)
  | dynSynth (fn : FTerm → FTerm) (arg : NormExpr)
  | matchQuote (scrut : NormExpr) (pat : FTerm) (onMatch onMiss : NormExpr)
  | pureEq (lhs rhs : NormExpr)
  | pureIf (cond tBranch fBranch : NormExpr)
  | raiseErr
  | catchErr (body handler : NormExpr)

/-- Runtime evaluation under `KernelState.normVal`: every `Val` entering evaluation is normalized
    or aborts via uncatchable steering (`.abort a`), which `catchErr` strictly propagates. -/
def evalNorm (isHole : Nat → Bool) (gnorm : Nat → List FTerm → List FTerm)
    (env : Nat → FTerm) : NormExpr → EvalNormRes
  | .var idx =>
    match normVal isHole gnorm (env idx) with
    | .ground g => .ok g
    | .abort a => .abort a
  | .quote v =>
    match normVal isHole gnorm v with
    | .ground g => .ok g
    | .abort a => .abort a
  | .hole _ => .abort .unresolved
  | .dynSynth fn arg =>
    match evalNorm isHole gnorm env arg with
    | .ok av =>
      match normVal isHole gnorm (fn av) with
      | .ground g => .ok g
      | .abort a => .abort a
    | .err => .err
    | .abort a => .abort a
  | .matchQuote scrut pat onMatch onMiss =>
    match evalNorm isHole gnorm env scrut with
    | .ok sv =>
      match normVal isHole gnorm pat with
      | .ground pg =>
        if ftermEqB sv pg then evalNorm isHole gnorm env onMatch
        else evalNorm isHole gnorm env onMiss
      | .abort a => .abort a
    | .err => .err
    | .abort a => .abort a
  | .pureEq lhs rhs =>
    match evalNorm isHole gnorm env lhs, evalNorm isHole gnorm env rhs with
    | .ok lv, .ok rv => .ok (if ftermEqB lv rv then .const 1 else .const 0)
    | .err, _ => .err
    | .abort a, _ => .abort a
    | .ok _, .err => .err
    | .ok _, .abort a => .abort a
  | .pureIf cond tB fB =>
    match evalNorm isHole gnorm env cond with
    | .ok cv =>
      if ftermEqB cv (.const 1) then evalNorm isHole gnorm env tB
      else evalNorm isHole gnorm env fB
    | .err => .err
    | .abort a => .abort a
  | .raiseErr => .err
  | .catchErr body handler =>
    match evalNorm isHole gnorm env body with
    | .ok v => .ok v
    | .err => evalNorm isHole gnorm env handler
    | .abort a => .abort a

/-- Classical Herbrand reference evaluation of `NormExpr` under valuation `val`. -/
def evalClassical (val : Nat → List FTerm → FTerm) (env : Nat → FTerm) :
    NormExpr → Option FTerm
  | .var idx => some (evalTerm (herbrandInterp val) (env idx))
  | .quote v => some (evalTerm (herbrandInterp val) v)
  | .hole _ => none
  | .dynSynth fn arg =>
    match evalClassical val env arg with
    | some av => some (evalTerm (herbrandInterp val) (fn av))
    | none => none
  | .matchQuote scrut pat onMatch onMiss =>
    match evalClassical val env scrut with
    | some sv =>
      if ftermEqB sv (evalTerm (herbrandInterp val) pat) then evalClassical val env onMatch
      else evalClassical val env onMiss
    | none => none
  | .pureEq lhs rhs =>
    match evalClassical val env lhs, evalClassical val env rhs with
    | some lv, some rv => some (if ftermEqB lv rv then .const 1 else .const 0)
    | _, _ => none
  | .pureIf cond tB fB =>
    match evalClassical val env cond with
    | some cv =>
      if ftermEqB cv (.const 1) then evalClassical val env tB
      else evalClassical val env fB
    | none => none
  | .raiseErr => none
  | .catchErr body handler =>
    match evalClassical val env body with
    | some v => some v
    | none => evalClassical val env handler

/-- Induced 3-valued `when` and `bind` operators from `evalNorm`. -/
def runtimeWhenLo (isHole : Nat → Bool) (gnorm : Nat → List FTerm → List FTerm)
    (env : Nat → FTerm) (e : NormExpr) : Bool :=
  match evalNorm isHole gnorm env e with
  | .ok v => ftermEqB v (.const 1)
  | .err => false
  | .abort _ => false

def runtimeWhenHi (isHole : Nat → Bool) (gnormLo : Nat → List FTerm → List FTerm)
    (env : Nat → FTerm) (e : NormExpr) : Bool :=
  match evalNorm isHole gnormLo env e with
  | .ok v => ftermEqB v (.const 1)
  | .err => false
  | .abort _ => true

def runtimeBindLo (isHole : Nat → Bool) (gnorm : Nat → List FTerm → List FTerm)
    (env : Nat → FTerm) (e : NormExpr) : Option FTerm :=
  match evalNorm isHole gnorm env e with
  | .ok v => some v
  | .err => none
  | .abort _ => none

/-- Theorem 1 (`evalNorm_catch_preserves_abort`): `catch` NEVER swallows an EGD normalization abort. -/
theorem evalNorm_catch_preserves_abort (isHole : Nat → Bool)
    (gnorm : Nat → List FTerm → List FTerm) (env : Nat → FTerm)
    (body handler : NormExpr) (a : NormAbort)
    (hBody : evalNorm isHole gnorm env body = .abort a) :
    evalNorm isHole gnorm env (.catchErr body handler) = .abort a := by
  simp [evalNorm, hBody]

/-- Theorem 2 (`evalNorm_ground_result`): every `.ok v` returned by `evalNorm` is strictly
    Skolem-free (`IsGround v`) and hole-free (`hasHoleTerm isHole v = false`). -/
theorem evalNorm_ground_result {no : GroundNormOracle} {isHole : Nat → Bool}
    (hB0 : isHole 0 = false) (hB1 : isHole 1 = false)
    {E : List (FTerm × FTerm)} {env : Nat → FTerm} :
    ∀ {e : NormExpr} {v : FTerm},
      evalNorm isHole (no.gnormOf E) env e = .ok v →
      IsGround v ∧ hasHoleTerm isHole v = false
  | .var idx, v, h => by
    simp only [evalNorm] at h
    cases hn : normVal isHole (no.gnormOf E) (env idx) with
    | abort _ => simp [hn] at h
    | ground g =>
      simp only [hn, EvalNormRes.ok.injEq] at h; subst h
      exact ⟨(normVal_sound hn).2.1, (normVal_sound hn).2.2⟩
  | .quote qv, v, h => by
    simp only [evalNorm] at h
    cases hn : normVal isHole (no.gnormOf E) qv with
    | abort _ => simp [hn] at h
    | ground g =>
      simp only [hn, EvalNormRes.ok.injEq] at h; subst h
      exact ⟨(normVal_sound hn).2.1, (normVal_sound hn).2.2⟩
  | .hole _, _, h => by cases h
  | .dynSynth fn arg, v, h => by
    simp only [evalNorm] at h
    cases ha : evalNorm isHole (no.gnormOf E) env arg with
    | err => simp [ha] at h
    | abort _ => simp [ha] at h
    | ok av =>
      simp only [ha] at h
      cases hn : normVal isHole (no.gnormOf E) (fn av) with
      | abort _ => simp [hn] at h
      | ground g =>
        simp only [hn, EvalNormRes.ok.injEq] at h; subst h
        exact ⟨(normVal_sound hn).2.1, (normVal_sound hn).2.2⟩
  | .matchQuote scrut pat onM onMiss, v, h => by
    simp only [evalNorm] at h
    cases hs : evalNorm isHole (no.gnormOf E) env scrut with
    | err => simp [hs] at h
    | abort _ => simp [hs] at h
    | ok sv =>
      simp only [hs] at h
      cases hp : normVal isHole (no.gnormOf E) pat with
      | abort _ => simp [hp] at h
      | ground pg =>
        simp only [hp] at h
        cases hEq : ftermEqB sv pg with
        | true =>
          simp only [hEq, ↓reduceIte] at h
          exact evalNorm_ground_result hB0 hB1 h
        | false =>
          simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h
          exact evalNorm_ground_result hB0 hB1 h
  | .pureEq lhs rhs, v, h => by
    simp only [evalNorm] at h
    cases hl : evalNorm isHole (no.gnormOf E) env lhs with
    | err => simp [hl] at h
    | abort _ => simp [hl] at h
    | ok lv =>
      cases hr : evalNorm isHole (no.gnormOf E) env rhs with
      | err => simp [hl, hr] at h
      | abort _ => simp [hl, hr] at h
      | ok rv =>
        simp only [hl, hr, EvalNormRes.ok.injEq] at h; subst h
        cases ftermEqB lv rv with
        | true => exact ⟨trivial, hB1⟩
        | false => exact ⟨trivial, hB0⟩
  | .pureIf cond tB fB, v, h => by
    simp only [evalNorm] at h
    cases hc : evalNorm isHole (no.gnormOf E) env cond with
    | err => simp [hc] at h
    | abort _ => simp [hc] at h
    | ok cv =>
      simp only [hc] at h
      cases hEq : ftermEqB cv (.const 1) with
      | true =>
        simp only [hEq, ↓reduceIte] at h
        exact evalNorm_ground_result hB0 hB1 h
      | false =>
        simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h
        exact evalNorm_ground_result hB0 hB1 h
  | .raiseErr, _, h => by cases h
  | .catchErr body handler, v, h => by
    simp only [evalNorm] at h
    cases hb : evalNorm isHole (no.gnormOf E) env body with
    | abort _ => simp [hb] at h
    | ok bv =>
      simp only [hb, EvalNormRes.ok.injEq] at h; subst h
      exact evalNorm_ground_result hB0 hB1 hb
    | err =>
      simp only [hb] at h
      exact evalNorm_ground_result hB0 hB1 h

/-- Theorem 3 (`evalNorm_monotone`): under consistent `E1 ⊆ E2`, every non-aborting result
    (`.ok v` or `.err`) of `evalNorm` is preserved identically, inducing monotone `runtimeWhenLo`,
    antitone `runtimeWhenHi`, and monotone `runtimeBindLo`. -/
theorem evalNorm_monotone {no : GroundNormOracle} {isHole : Nat → Bool}
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2)
    (hModel2 : HasFiniteTreeModel E2)
    {env : Nat → FTerm} :
    ∀ {e : NormExpr} {r : EvalNormRes},
      (r = .err ∨ ∃ v, r = .ok v) →
      evalNorm isHole (no.gnormOf E1) env e = r →
      evalNorm isHole (no.gnormOf E2) env e = r
  | .var idx, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hn : normVal isHole (no.gnormOf E1) (env idx) with
    | abort a =>
      rw [hn] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | ground g =>
      rw [hn] at h; rw [normVal_monotone hSub hModel2 hn]; exact h
  | .quote qv, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hn : normVal isHole (no.gnormOf E1) qv with
    | abort a =>
      rw [hn] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | ground g =>
      rw [hn] at h; rw [normVal_monotone hSub hModel2 hn]; exact h
  | .hole _, r, hNA, h => by
    simp only [evalNorm] at h; subst h
    rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
  | .dynSynth fn arg, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases ha : evalNorm isHole (no.gnormOf E1) env arg with
    | abort a =>
      simp only [ha] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | err =>
      simp only [ha] at h
      simp only [evalNorm_monotone hSub hModel2 (.inl rfl) ha]; exact h
    | ok av =>
      simp only [ha] at h
      simp only [evalNorm_monotone hSub hModel2 (.inr ⟨av, rfl⟩) ha]
      cases hn : normVal isHole (no.gnormOf E1) (fn av) with
      | abort a =>
        simp only [hn] at h; subst h
        rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
      | ground g =>
        simp only [hn] at h; simp only [normVal_monotone hSub hModel2 hn]; exact h
  | .matchQuote scrut pat onM onMiss, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hs : evalNorm isHole (no.gnormOf E1) env scrut with
    | abort a =>
      simp only [hs] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | err =>
      simp only [hs] at h
      simp only [evalNorm_monotone hSub hModel2 (.inl rfl) hs]; exact h
    | ok sv =>
      simp only [hs] at h
      simp only [evalNorm_monotone hSub hModel2 (.inr ⟨sv, rfl⟩) hs]
      cases hp : normVal isHole (no.gnormOf E1) pat with
      | abort a =>
        simp only [hp] at h; subst h
        rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
      | ground pg =>
        simp only [hp] at h; simp only [normVal_monotone hSub hModel2 hp]
        cases hEq : ftermEqB sv pg with
        | true =>
          simp only [hEq, ↓reduceIte] at h ⊢
          exact evalNorm_monotone hSub hModel2 hNA h
        | false =>
          simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢
          exact evalNorm_monotone hSub hModel2 hNA h
  | .pureEq lhs rhs, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hl : evalNorm isHole (no.gnormOf E1) env lhs with
    | abort a =>
      simp only [hl] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | err =>
      simp only [hl] at h
      simp only [evalNorm_monotone hSub hModel2 (.inl rfl) hl]; exact h
    | ok lv =>
      simp only [hl] at h
      simp only [evalNorm_monotone hSub hModel2 (.inr ⟨lv, rfl⟩) hl]
      cases hr : evalNorm isHole (no.gnormOf E1) env rhs with
      | abort a =>
        simp only [hr] at h; subst h
        rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
      | err =>
        simp only [hr] at h
        simp only [evalNorm_monotone hSub hModel2 (.inl rfl) hr]; exact h
      | ok rv =>
        simp only [hr] at h
        simp only [evalNorm_monotone hSub hModel2 (.inr ⟨rv, rfl⟩) hr]; exact h
  | .pureIf cond tB fB, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hc : evalNorm isHole (no.gnormOf E1) env cond with
    | abort a =>
      simp only [hc] at h; subst h
      rcases hNA with h0 | ⟨_, h0⟩ <;> cases h0
    | err =>
      simp only [hc] at h
      simp only [evalNorm_monotone hSub hModel2 (.inl rfl) hc]; exact h
    | ok cv =>
      simp only [hc] at h
      simp only [evalNorm_monotone hSub hModel2 (.inr ⟨cv, rfl⟩) hc]
      cases hEq : ftermEqB cv (.const 1) with
      | true =>
        simp only [hEq, ↓reduceIte] at h ⊢
        exact evalNorm_monotone hSub hModel2 hNA h
      | false =>
        simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢
        exact evalNorm_monotone hSub hModel2 hNA h
  | .raiseErr, r, _, h => h
  | .catchErr body handler, r, hNA, h => by
    simp only [evalNorm] at h ⊢
    cases hb : evalNorm isHole (no.gnormOf E1) env body with
    | abort a =>
      simp only [hb] at h; subst h
      rcases hNA with hc | ⟨_, hc⟩ <;> cases hc
    | ok bv =>
      simp only [hb] at h
      simp only [evalNorm_monotone hSub hModel2 (.inr ⟨bv, rfl⟩) hb]; exact h
    | err =>
      simp only [hb] at h
      simp only [evalNorm_monotone hSub hModel2 (.inl rfl) hb]
      exact evalNorm_monotone hSub hModel2 hNA h

theorem runtimeWhen_monotone_antitone {no : GroundNormOracle} {isHole : Nat → Bool}
    {E1 E2 : List (FTerm × FTerm)}
    (hSub : ∀ p, p ∈ E1 → p ∈ E2)
    (hModel2 : HasFiniteTreeModel E2)
    (env : Nat → FTerm) (e : NormExpr) :
    (runtimeWhenLo isHole (no.gnormOf E1) env e = true →
      runtimeWhenLo isHole (no.gnormOf E2) env e = true) ∧
    (runtimeWhenHi isHole (no.gnormOf E2) env e = true →
      runtimeWhenHi isHole (no.gnormOf E1) env e = true) ∧
    (∀ v, runtimeBindLo isHole (no.gnormOf E1) env e = some v →
      runtimeBindLo isHole (no.gnormOf E2) env e = some v) := by
  refine ⟨?_, ?_, ?_⟩
  · intro h1
    unfold runtimeWhenLo at h1 ⊢
    cases hr : evalNorm isHole (no.gnormOf E1) env e with
    | ok v =>
      rw [hr] at h1
      rw [evalNorm_monotone hSub hModel2 (.inr ⟨v, rfl⟩) hr]; exact h1
    | err => simp [hr] at h1
    | abort _ => simp [hr] at h1
  · intro h2
    unfold runtimeWhenHi at h2 ⊢
    cases hr : evalNorm isHole (no.gnormOf E1) env e with
    | abort _ => rfl
    | err =>
      rw [evalNorm_monotone hSub hModel2 (.inl rfl) hr] at h2; cases h2
    | ok v =>
      rw [evalNorm_monotone hSub hModel2 (.inr ⟨v, rfl⟩) hr] at h2; exact h2
  · intro v h1
    unfold runtimeBindLo at h1 ⊢
    cases hr : evalNorm isHole (no.gnormOf E1) env e with
    | ok v0 =>
      rw [hr] at h1
      rw [evalNorm_monotone hSub hModel2 (.inr ⟨v0, rfl⟩) hr]; exact h1
    | err => simp [hr] at h1
    | abort _ => simp [hr] at h1

private theorem normVal_herbrand {no : GroundNormOracle} {isHole : Nat → Bool}
    {E : List (FTerm × FTerm)} {val : Nat → List FTerm → FTerm}
    (hSat : SatisfiesEqs (herbrandInterp val) E)
    {t g : FTerm} (h : normVal isHole (no.gnormOf E) t = .ground g) :
    evalTerm (herbrandInterp val) t = g := by
  have ⟨hCong, hG, _⟩ := normVal_sound h
  rw [cong_sound (herbrandInterp val) E hSat hCong]
  exact OpaqueControls.evalTerm_herbrand_ground val g hG

/-- Theorem 4 (`evalNorm_sound_in_models`): every non-aborting evaluation of `evalNorm` under `E`
    agrees identically with classical Herbrand evaluation under EVERY valuation satisfying `E`
    (exact Leibniz extensionality across `var`, `quote`, `dynSynth`, `matchQuote`, and `catch`). -/
theorem evalNorm_sound_in_models {no : GroundNormOracle} {isHole : Nat → Bool}
    {E : List (FTerm × FTerm)} {val : Nat → List FTerm → FTerm}
    (hSat : SatisfiesEqs (herbrandInterp val) E)
    {env : Nat → FTerm} :
    ∀ {e : NormExpr},
      (∀ v, evalNorm isHole (no.gnormOf E) env e = .ok v → evalClassical val env e = some v) ∧
      (evalNorm isHole (no.gnormOf E) env e = .err → evalClassical val env e = none)
  | .var idx => by
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hn : normVal isHole (no.gnormOf E) (env idx) with
      | abort _ => simp [hn] at h
      | ground g =>
        simp only [hn, EvalNormRes.ok.injEq] at h; subst h
        simp [evalClassical, normVal_herbrand hSat hn]
    · simp only [evalNorm] at h
      cases hn : normVal isHole (no.gnormOf E) (env idx) <;> simp [hn] at h
  | .quote qv => by
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hn : normVal isHole (no.gnormOf E) qv with
      | abort _ => simp [hn] at h
      | ground g =>
        simp only [hn, EvalNormRes.ok.injEq] at h; subst h
        simp [evalClassical, normVal_herbrand hSat hn]
    · simp only [evalNorm] at h
      cases hn : normVal isHole (no.gnormOf E) qv <;> simp [hn] at h
  | .hole _ => And.intro (fun _ h => nomatch h) (fun h => nomatch h)
  | .dynSynth fn arg => by
    have ⟨ihOk, ihErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := arg)
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases ha : evalNorm isHole (no.gnormOf E) env arg with
      | err => simp [ha] at h
      | abort _ => simp [ha] at h
      | ok av =>
        simp only [ha] at h
        cases hn : normVal isHole (no.gnormOf E) (fn av) with
        | abort _ => simp [hn] at h
        | ground g =>
          simp only [hn, EvalNormRes.ok.injEq] at h; subst h
          simp [evalClassical, ihOk av ha, normVal_herbrand hSat hn]
    · simp only [evalNorm] at h
      cases ha : evalNorm isHole (no.gnormOf E) env arg with
      | abort _ => simp [ha] at h
      | err => simp [evalClassical, ihErr ha]
      | ok av =>
        simp only [ha] at h
        cases hn : normVal isHole (no.gnormOf E) (fn av) <;> simp [hn] at h
  | .matchQuote scrut pat onM onMiss => by
    have ⟨ihSOk, ihSErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := scrut)
    have ⟨ihMOk, ihMErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := onM)
    have ⟨ihNOk, ihNErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := onMiss)
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hs : evalNorm isHole (no.gnormOf E) env scrut with
      | err => simp [hs] at h
      | abort _ => simp [hs] at h
      | ok sv =>
        simp only [hs] at h
        cases hp : normVal isHole (no.gnormOf E) pat with
        | abort _ => simp [hp] at h
        | ground pg =>
          simp only [hp] at h
          simp only [evalClassical, ihSOk sv hs, normVal_herbrand hSat hp]
          cases hEq : ftermEqB sv pg with
          | true => simp only [hEq, ↓reduceIte] at h ⊢; exact ihMOk v h
          | false => simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢; exact ihNOk v h
    · simp only [evalNorm] at h
      cases hs : evalNorm isHole (no.gnormOf E) env scrut with
      | abort _ => simp [hs] at h
      | err => simp [evalClassical, ihSErr hs]
      | ok sv =>
        simp only [hs] at h
        cases hp : normVal isHole (no.gnormOf E) pat with
        | abort _ => simp [hp] at h
        | ground pg =>
          simp only [hp] at h
          simp only [evalClassical, ihSOk sv hs, normVal_herbrand hSat hp]
          cases hEq : ftermEqB sv pg with
          | true => simp only [hEq, ↓reduceIte] at h ⊢; exact ihMErr h
          | false => simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢; exact ihNErr h
  | .pureEq lhs rhs => by
    have ⟨ihLOk, ihLErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := lhs)
    have ⟨ihROk, ihRErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := rhs)
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hl : evalNorm isHole (no.gnormOf E) env lhs with
      | err => simp [hl] at h
      | abort _ => simp [hl] at h
      | ok lv =>
        cases hr : evalNorm isHole (no.gnormOf E) env rhs with
        | err => simp [hl, hr] at h
        | abort _ => simp [hl, hr] at h
        | ok rv =>
          simp only [hl, hr, EvalNormRes.ok.injEq] at h; subst h
          simp [evalClassical, ihLOk lv hl, ihROk rv hr]
    · simp only [evalNorm] at h
      cases hl : evalNorm isHole (no.gnormOf E) env lhs with
      | abort _ => simp [hl] at h
      | err => simp [evalClassical, ihLErr hl]
      | ok lv =>
        cases hr : evalNorm isHole (no.gnormOf E) env rhs with
        | abort _ => simp [hl, hr] at h
        | ok _ => simp [hl, hr] at h
        | err => simp [evalClassical, ihLOk lv hl, ihRErr hr]
  | .pureIf cond tB fB => by
    have ⟨ihCOk, ihCErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := cond)
    have ⟨ihTOk, ihTErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := tB)
    have ⟨ihFOk, ihFErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := fB)
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hc : evalNorm isHole (no.gnormOf E) env cond with
      | err => simp [hc] at h
      | abort _ => simp [hc] at h
      | ok cv =>
        simp only [hc] at h
        simp only [evalClassical, ihCOk cv hc]
        cases hEq : ftermEqB cv (.const 1) with
        | true => simp only [hEq, ↓reduceIte] at h ⊢; exact ihTOk v h
        | false => simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢; exact ihFOk v h
    · simp only [evalNorm] at h
      cases hc : evalNorm isHole (no.gnormOf E) env cond with
      | abort _ => simp [hc] at h
      | err => simp [evalClassical, ihCErr hc]
      | ok cv =>
        simp only [hc] at h
        simp only [evalClassical, ihCOk cv hc]
        cases hEq : ftermEqB cv (.const 1) with
        | true => simp only [hEq, ↓reduceIte] at h ⊢; exact ihTErr h
        | false => simp only [hEq, Bool.false_eq_true, ↓reduceIte] at h ⊢; exact ihFErr h
  | .raiseErr => And.intro (fun _ h => nomatch h) (fun _ => rfl)
  | .catchErr body handler => by
    have ⟨ihBOk, ihBErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := body)
    have ⟨ihHOk, ihHErr⟩ := evalNorm_sound_in_models (no := no) (isHole := isHole) hSat (env := env) (e := handler)
    refine ⟨fun v h => ?_, fun h => ?_⟩
    · simp only [evalNorm] at h
      cases hb : evalNorm isHole (no.gnormOf E) env body with
      | abort _ => simp [hb] at h
      | ok bv =>
        simp only [hb, EvalNormRes.ok.injEq] at h; subst h
        simp [evalClassical, ihBOk bv hb]
      | err =>
        simp only [hb] at h
        simp [evalClassical, ihBErr hb, ihHOk v h]
    · simp only [evalNorm] at h
      cases hb : evalNorm isHole (no.gnormOf E) env body with
      | abort _ => simp [hb] at h
      | ok _ => simp [hb] at h
      | err =>
        simp only [hb] at h
        simp [evalClassical, ihBErr hb, ihHErr h]

/-- Theorem 5 (`all_when_above_egd_stratified`): unconditional `when` stratification
    (`∀ w ∈ P.whenRules, egdStratum ≤ relStratum w.head`, removing the static `w.env ≠ []` /
    `capEnv` exemption!) strictly implies `OpaqueStratified`, preventing 0-`freeVars` dynamic
    `json/decode` / `hole` / `host` rules from leaking into `preRels`. -/
theorem all_when_above_egd_stratified (P : OpaqueEgdProgram)
    (relStratum : Nat → Nat) (egdStratum : Nat)
    (hBase : StratifiedPrefix P.baseProg relStratum egdStratum)
    (hAllWhen : ∀ w, w ∈ P.whenRules → egdStratum ≤ relStratum (P.baseProg.atomRel w.head))
    (hAllBind : ∀ b, b ∈ P.bindRules → egdStratum ≤ relStratum b.headRel) :
    OpaqueStratified P relStratum egdStratum :=
  ⟨hBase, fun w hw _ => hAllWhen w hw, hAllBind⟩

namespace RuntimeNormControls

def isHole999 : Nat → Bool := fun c => c == 999
def emptyGnorm : Nat → List FTerm → List FTerm := fun _ _ => []
def s1 : FTerm := .skolem 1 []
def c5 : FTerm := .const 5
def eq5Gnorm : Nat → List FTerm → List FTerm
  | 1, [] => [c5]
  | _, _ => []

/-- Control 9 (`vhole_bypass_unsound_vs_normVal`):
    A pure `vHole` constant (`999`) has NO Skolems, so `groundNormalizeTerm` alone silently accepts it
    as ground (`some (.const 999)`), whereas `normVal isHole999` rejects it as `.abort .unresolved`,
    making `runtimeWhenLo = false`, `runtimeWhenHi = true` (`Bel.U`), and uncatchable by `catchErr`. -/
theorem vhole_bypass_unsound_vs_normVal :
    groundNormalizeTerm emptyGnorm (.const 999) = some (.const 999) ∧
    normVal isHole999 emptyGnorm (.const 999) = .abort .unresolved ∧
    runtimeWhenLo isHole999 emptyGnorm (fun _ => .const 999) (.pureEq (.var 0) (.quote c5)) = false ∧
    runtimeWhenHi isHole999 emptyGnorm (fun _ => .const 999) (.pureEq (.var 0) (.quote c5)) = true ∧
    evalNorm isHole999 emptyGnorm (fun _ => .const 0) (.catchErr (.hole 999) (.quote (.const 0))) =
      .abort .unresolved := by
  exact ⟨rfl, rfl, rfl, rfl, rfl⟩

/-- Control 10 (`dynSynth_catch_and_strat_control`):
    A 0-`freeVars` `when` expression using `dynSynth` (modeling `json/decode '{"$unknown":1}'`)
    inside `catchErr` and `matchQuote`:
    1. Under `E = []`, `evalNorm` returns `.abort .unresolved` (uncatchable by `catchErr`!), yielding
       `runtimeWhenLo = false` and `runtimeWhenHi = true` (`Bel.U`).
    2. Under `E = [(s1, c5)]`, `evalNorm` returns `.ok (.const 1)` (`true`) and `matchQuote` matches `c5`. -/
theorem dynSynth_catch_and_strat_control :
    let dynExpr : NormExpr :=
      .catchErr (.pureEq (.dynSynth (fun _ => s1) (.quote (.const 0))) (.quote c5)) (.quote (.const 0))
    let matchExpr : NormExpr :=
      .matchQuote (.quote c5) s1 (.quote (.const 1)) (.quote (.const 0))
    evalNorm isHole999 emptyGnorm (fun _ => .const 0) dynExpr = .abort .unresolved ∧
    runtimeWhenLo isHole999 emptyGnorm (fun _ => .const 0) dynExpr = false ∧
    runtimeWhenHi isHole999 emptyGnorm (fun _ => .const 0) dynExpr = true ∧
    evalNorm isHole999 eq5Gnorm (fun _ => .const 0) dynExpr = .ok (.const 1) ∧
    evalNorm isHole999 emptyGnorm (fun _ => .const 0) matchExpr = .abort .unresolved ∧
    evalNorm isHole999 eq5Gnorm (fun _ => .const 0) matchExpr = .ok (.const 1) := by
  exact ⟨rfl, rfl, rfl, rfl, rfl, rfl⟩

end RuntimeNormControls

#print axioms evalNorm_catch_preserves_abort
#print axioms evalNorm_ground_result
#print axioms evalNorm_monotone
#print axioms runtimeWhen_monotone_antitone
#print axioms evalNorm_sound_in_models
#print axioms all_when_above_egd_stratified
#print axioms RuntimeNormControls.vhole_bypass_unsound_vs_normVal
#print axioms RuntimeNormControls.dynSynth_catch_and_strat_control

#print axioms occurs_check_unsat
#print axioms conservative_ground_cong
#print axioms lower_strata_unique_model
#print axioms safe_seed_sound
#print axioms safe_seed_conflict_unsat
#print axioms dead_rel_empty_in_models
#print axioms hi_step_bounds_model
#print axioms alternation_bounds_sound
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
#print axioms skolem_reuse_sound_of_pos_subset
#print axioms groundNormalizeEnv_sound
#print axioms groundNormalizeEnv_isGround
#print axioms groundNormalizeEnv_unique_of_consistent
#print axioms groundNormalizeEnv_monotone
#print axioms groundNormalizeEnv_functional_consistency
#print axioms opaqueWhenLo_monotone
#print axioms opaqueWhenHi_antitone
#print axioms opaqueWhenLo_sound
#print axioms opaqueWhenHi_sound
#print axioms opaqueBindLo_sound
#print axioms hi_step_bounds_model_opaque
#print axioms alternation_bounds_sound_opaque
#print axioms safe_seed_sound_opaque
#print axioms optionA_opaque_sound
#print axioms OpaqueControls.cartesian_functional_consistency_broken_vs_groundNormalizeEnv
#print axioms OpaqueControls.blocker1_capEnv_stratification_control
#print axioms OpaqueControls.t8_antimonotone_when_control
#print axioms OpaqueControls.blocker1_ground_capEnv_control
#print axioms OpaqueControls.unresolved_bind_bomb_and_repro2G_control
#print axioms opaqueBelModel_wfsModel
#print axioms wfs_cert_opaque_sound
#print axioms OpaqueControls.t8_opaque_world_blocks_forged_bad_cert

end Lion.KernelV2.StratifiedEgdWfs
