import Std

/- KERNEL.P3 (ChaseEUF).
   Unifies Datalog+- existential chase (TGDs with deterministic Skolem value
   invention + EGDs) with SMT EUF congruence closure over one shared first-order
   term algebra and one decidable congruence certificate checker.
   Proves:
   1. EUF congruence soundness across all T-interpretations (0 axioms).
   2. Decidable congruence certificate checker soundness (checkCong_sound).
   3. Hard-constant merge conflict -> unsatisfiability across all rigid models.
   4. Skolem TGD universal model homomorphism extension + EGD shared Cong merge.
   5. Skolem depth bound for non-cyclic rules vs. unbounded depth on cyclic TGDs. -/
namespace Lion.KernelV2.ChaseEUF

/-! ## 1. Unified First-Order Term Algebra (Constants, Skolem Witnesses, Functions) -/

inductive FTerm where
  | const (c : Nat)
  | skolem (ruleId : Nat) (args : List FTerm)
  | app (fn : Nat) (args : List FTerm)

mutual
def ftermEqB : FTerm → FTerm → Bool
  | .const a, .const b => a == b
  | .skolem r1 xs, .skolem r2 ys => r1 == r2 && ftermListEqB xs ys
  | .app f1 xs, .app f2 ys => f1 == f2 && ftermListEqB xs ys
  | _, _ => false

def ftermListEqB : List FTerm → List FTerm → Bool
  | [], [] => true
  | x :: xs, y :: ys => ftermEqB x y && ftermListEqB xs ys
  | _, _ => false
end

mutual
theorem ftermEqB_sound : ∀ a b : FTerm, ftermEqB a b = true → a = b
  | .const a, .const b, h => by
    simp only [ftermEqB, beq_iff_eq] at h
    exact congrArg FTerm.const h
  | .skolem r1 xs, .skolem r2 ys, h => by
    simp only [ftermEqB, Bool.and_eq_true, beq_iff_eq] at h
    rw [h.1, ftermListEqB_sound xs ys h.2]
  | .app f1 xs, .app f2 ys, h => by
    simp only [ftermEqB, Bool.and_eq_true, beq_iff_eq] at h
    rw [h.1, ftermListEqB_sound xs ys h.2]
  | .const _, .skolem _ _, h => by cases h
  | .const _, .app _ _, h => by cases h
  | .skolem _ _, .const _, h => by cases h
  | .skolem _ _, .app _ _, h => by cases h
  | .app _ _, .const _, h => by cases h
  | .app _ _, .skolem _ _, h => by cases h

theorem ftermListEqB_sound : ∀ xs ys : List FTerm, ftermListEqB xs ys = true → xs = ys
  | [], [], _ => rfl
  | x :: xs, y :: ys, h => by
    simp only [ftermListEqB, Bool.and_eq_true] at h
    rw [ftermEqB_sound x y h.1, ftermListEqB_sound xs ys h.2]
  | [], _ :: _, h => by cases h
  | _ :: _, [], h => by cases h
end

/-! ## 2. Semantic T-Interpretations & Rigid Constants -/

structure Interp (D : Type) where
  constVal : Nat → D
  skolemVal : Nat → List D → D
  fnVal : Nat → List D → D

mutual
def evalTerm {D : Type} (I : Interp D) : FTerm → D
  | .const c => I.constVal c
  | .skolem r args => I.skolemVal r (evalTerms I args)
  | .app f args => I.fnVal f (evalTerms I args)

def evalTerms {D : Type} (I : Interp D) : List FTerm → List D
  | [] => []
  | t :: ts => evalTerm I t :: evalTerms I ts
end

def RigidInterp {D : Type} (I : Interp D) : Prop :=
  ∀ c1 c2, I.constVal c1 = I.constVal c2 → c1 = c2

def SatisfiesEqs {D : Type} (I : Interp D) (E : List (FTerm × FTerm)) : Prop :=
  ∀ p, p ∈ E → evalTerm I p.1 = evalTerm I p.2

/-! ## 3. Shared EUF Congruence Closure (Datalog EGD + SMT EUF) -/

mutual
inductive Cong (E : List (FTerm × FTerm)) : FTerm → FTerm → Prop where
  | refl (t : FTerm) : Cong E t t
  | base {a b : FTerm} : (a, b) ∈ E → Cong E a b
  | symm {a b : FTerm} : Cong E a b → Cong E b a
  | trans {a b c : FTerm} : Cong E a b → Cong E b c → Cong E a c
  | congApp (f : Nat) {xs ys : List FTerm} :
      CongList E xs ys → Cong E (.app f xs) (.app f ys)
  | congSkolem (r : Nat) {xs ys : List FTerm} :
      CongList E xs ys → Cong E (.skolem r xs) (.skolem r ys)

inductive CongList (E : List (FTerm × FTerm)) : List FTerm → List FTerm → Prop where
  | nil : CongList E [] []
  | cons {x y : FTerm} {xs ys : List FTerm} :
      Cong E x y → CongList E xs ys → CongList E (x :: xs) (y :: ys)
end

-- Constructive EUF soundness across ALL T-interpretations (0 axioms!).
theorem cong_sound {D : Type} (I : Interp D) (E : List (FTerm × FTerm))
    (hE : SatisfiesEqs I E) {a b : FTerm} (h : Cong E a b) :
    evalTerm I a = evalTerm I b := by
  exact Cong.rec
    (motive_1 := fun a b _ => evalTerm I a = evalTerm I b)
    (motive_2 := fun xs ys _ => evalTerms I xs = evalTerms I ys)
    (fun _ => rfl)
    (fun hmem => hE _ hmem)
    (fun _ ih => ih.symm)
    (fun _ _ ih1 ih2 => ih1.trans ih2)
    (fun f _ _ _ ih => congrArg (I.fnVal f) ih)
    (fun r _ _ _ ih => congrArg (I.skolemVal r) ih)
    rfl
    (fun _ _ ih1 ih2 => by
      change evalTerm I _ :: evalTerms I _ = evalTerm I _ :: evalTerms I _
      rw [ih1, ih2])
    h

-- Rigid constant merge contradiction -> unsatisfiable in EVERY rigid model!
theorem contradiction_unsat (E : List (FTerm × FTerm)) {c1 c2 : Nat}
    (hne : c1 ≠ c2) (hc : Cong E (.const c1) (.const c2)) :
    ∀ (D : Type) (I : Interp D), RigidInterp I → ¬ SatisfiesEqs I E := by
  intro D I hRigid hSat
  have heq : I.constVal c1 = I.constVal c2 := cong_sound I E hSat hc
  exact hne (hRigid c1 c2 heq)

/-! ## 4. Small Decidable EUF Certificate Checker (De Bruijn Primitive) -/

inductive CongCert where
  | refl
  | ax (idx : Nat)
  | symm (p : CongCert)
  | trans (mid : FTerm) (p q : CongCert)
  | congApp (f : Nat) (ps : List CongCert)
  | congSkolem (r : Nat) (ps : List CongCert)

def getEq? : List (FTerm × FTerm) → Nat → Option (FTerm × FTerm)
  | [], _ => none
  | p :: _, 0 => some p
  | _ :: ps, n + 1 => getEq? ps n

theorem getEq?_mem {E : List (FTerm × FTerm)} {idx : Nat} {p : FTerm × FTerm}
    (h : getEq? E idx = some p) : p ∈ E := by
  induction E generalizing idx with
  | nil => cases h
  | cons hd tl ih =>
    cases idx with
    | zero =>
      cases h
      exact .head _
    | succ n =>
      exact .tail _ (ih h)

mutual
def checkCong (E : List (FTerm × FTerm)) : CongCert → FTerm → FTerm → Bool
  | .refl, a, b => ftermEqB a b
  | .ax idx, a, b =>
    match getEq? E idx with
    | some (x, y) => ftermEqB a x && ftermEqB b y
    | none => false
  | .symm p, a, b => checkCong E p b a
  | .trans mid p q, a, b => checkCong E p a mid && checkCong E q mid b
  | .congApp f ps, .app f1 xs, .app f2 ys =>
    f == f1 && f == f2 && checkCongList E ps xs ys
  | .congSkolem r ps, .skolem r1 xs, .skolem r2 ys =>
    r == r1 && r == r2 && checkCongList E ps xs ys
  | _, _, _ => false

def checkCongList (E : List (FTerm × FTerm)) : List CongCert → List FTerm → List FTerm → Bool
  | [], [], [] => true
  | p :: ps, x :: xs, y :: ys => checkCong E p x y && checkCongList E ps xs ys
  | _, _, _ => false
end

mutual
theorem checkCong_sound (E : List (FTerm × FTerm)) :
    ∀ (c : CongCert) (a b : FTerm), checkCong E c a b = true → Cong E a b
  | .refl, a, b, h => by
    have heq := ftermEqB_sound a b h
    subst heq; exact .refl a
  | .ax idx, a, b, h => by
    unfold checkCong at h
    cases hg : getEq? E idx with
    | none => simp [hg] at h
    | some xy =>
      rcases xy with ⟨x, y⟩
      simp only [hg, Bool.and_eq_true] at h
      have ha := ftermEqB_sound a x h.1
      have hb := ftermEqB_sound b y h.2
      subst ha; subst hb
      exact .base (getEq?_mem hg)
  | .symm p, a, b, h => .symm (checkCong_sound E p b a h)
  | .trans mid p q, a, b, h => by
    simp only [checkCong, Bool.and_eq_true] at h
    exact .trans (checkCong_sound E p a mid h.1) (checkCong_sound E q mid b h.2)
  | .congApp f ps, .app f1 xs, .app f2 ys, h => by
    simp only [checkCong, Bool.and_eq_true, beq_iff_eq] at h
    rcases h with ⟨⟨hf1, hf2⟩, hargs⟩
    subst hf1; subst hf2
    exact .congApp f (checkCongList_sound E ps xs ys hargs)
  | .congSkolem r ps, .skolem r1 xs, .skolem r2 ys, h => by
    simp only [checkCong, Bool.and_eq_true, beq_iff_eq] at h
    rcases h with ⟨⟨hr1, hr2⟩, hargs⟩
    subst hr1; subst hr2
    exact .congSkolem r (checkCongList_sound E ps xs ys hargs)
  | .congApp _ _, .const _, _, h => by cases h
  | .congApp _ _, .skolem _ _, _, h => by cases h
  | .congApp _ _, .app _ _, .const _, h => by cases h
  | .congApp _ _, .app _ _, .skolem _ _, h => by cases h
  | .congSkolem _ _, .const _, _, h => by cases h
  | .congSkolem _ _, .app _ _, _, h => by cases h
  | .congSkolem _ _, .skolem _ _, .const _, h => by cases h
  | .congSkolem _ _, .skolem _ _, .app _ _, h => by cases h

theorem checkCongList_sound (E : List (FTerm × FTerm)) :
    ∀ (ps : List CongCert) (xs ys : List FTerm), checkCongList E ps xs ys = true → CongList E xs ys
  | [], [], [], _ => .nil
  | p :: ps, x :: xs, y :: ys, h => by
    simp only [checkCongList, Bool.and_eq_true] at h
    exact .cons (checkCong_sound E p x y h.1) (checkCongList_sound E ps xs ys h.2)
  | [], _ :: _, _, h => by cases h
  | [], [], _ :: _, h => by cases h
  | _ :: _, [], _, h => by cases h
  | _ :: _, _ :: _, [], h => by cases h
end

theorem checkCong_semantic_sound {D : Type} (I : Interp D) (E : List (FTerm × FTerm))
    (hE : SatisfiesEqs I E) (c : CongCert) (a b : FTerm)
    (hok : checkCong E c a b = true) :
    evalTerm I a = evalTerm I b :=
  cong_sound I E hE (checkCong_sound E c a b hok)

def checkCongConflict (E : List (FTerm × FTerm)) (c : CongCert) (c1 c2 : Nat) : Bool :=
  decide (c1 ≠ c2) && checkCong E c (.const c1) (.const c2)

theorem checkCongConflict_unsat (E : List (FTerm × FTerm)) (c : CongCert) (c1 c2 : Nat)
    (hok : checkCongConflict E c c1 c2 = true) :
    ∀ (D : Type) (I : Interp D), RigidInterp I → ¬ SatisfiesEqs I E := by
  simp only [checkCongConflict, Bool.and_eq_true, decide_eq_true_eq] at hok
  exact contradiction_unsat E hok.1 (checkCong_sound E c (.const c1) (.const c2) hok.2)

/-! ## 5. Unified Datalog+- Existential Chase (Skolem TGDs + EGD Congruence Merges) -/

structure Atom where
  rel : Nat
  args : List FTerm

structure Inst where
  facts : List Atom
  eqs : List (FTerm × FTerm)

structure Model (D : Type) where
  interp : Interp D
  rel : Nat → List D → Prop

def ModelsInst {D : Type} (M : Model D) (inst : Inst) : Prop :=
  SatisfiesEqs M.interp inst.eqs ∧
  ∀ a, a ∈ inst.facts → M.rel a.rel (evalTerms M.interp a.args)

-- Skolem-free predicate: term does not yet mention Skolem symbol `ruleId`.
mutual
def noSkolem (ruleId : Nat) : FTerm → Prop
  | .const _ => True
  | .skolem r args => r ≠ ruleId ∧ noSkolemList ruleId args
  | .app _ args => noSkolemList ruleId args

def noSkolemList (ruleId : Nat) : List FTerm → Prop
  | [] => True
  | t :: ts => noSkolem ruleId t ∧ noSkolemList ruleId ts
end

def InstNoSkolem (ruleId : Nat) (inst : Inst) : Prop :=
  (∀ p, p ∈ inst.eqs → noSkolem ruleId p.1 ∧ noSkolem ruleId p.2) ∧
  (∀ a, a ∈ inst.facts → noSkolemList ruleId a.args)

-- Updating only `skolemVal ruleId` preserves evaluation of all terms not mentioning `ruleId`.
def updateSkolem {D : Type} (I : Interp D) (ruleId : Nat) (f : List D → D) : Interp D where
  constVal := I.constVal
  fnVal := I.fnVal
  skolemVal := fun r ds => if r = ruleId then f ds else I.skolemVal r ds

mutual
theorem evalTerm_updateSkolem_eq {D : Type} (I : Interp D) (ruleId : Nat) (f : List D → D) :
    ∀ t : FTerm, noSkolem ruleId t → evalTerm (updateSkolem I ruleId f) t = evalTerm I t
  | .const _, _ => rfl
  | .skolem r args, ⟨hne, hargs⟩ => by
    change (if r = ruleId then f (evalTerms (updateSkolem I ruleId f) args)
            else I.skolemVal r (evalTerms (updateSkolem I ruleId f) args)) =
           I.skolemVal r (evalTerms I args)
    rw [if_neg hne, evalTerms_updateSkolem_eq I ruleId f args hargs]
  | .app fn args, hargs => by
    change I.fnVal fn (evalTerms (updateSkolem I ruleId f) args) =
           I.fnVal fn (evalTerms I args)
    rw [evalTerms_updateSkolem_eq I ruleId f args hargs]

theorem evalTerms_updateSkolem_eq {D : Type} (I : Interp D) (ruleId : Nat) (f : List D → D) :
    ∀ ts : List FTerm, noSkolemList ruleId ts →
      evalTerms (updateSkolem I ruleId f) ts = evalTerms I ts
  | [], _ => rfl
  | t :: ts, ⟨ht, hts⟩ => by
    simp only [evalTerms]
    rw [evalTerm_updateSkolem_eq I ruleId f t ht, evalTerms_updateSkolem_eq I ruleId f ts hts]
end

-- One TGD existential chase step: invents deterministic Skolem term `skolem ruleId bodyArgs`.
def tgdStep (inst : Inst) (ruleId headRel : Nat) (bodyArgs : List FTerm) : Inst :=
  { facts := ⟨headRel, bodyArgs ++ [.skolem ruleId bodyArgs]⟩ :: inst.facts
    eqs := inst.eqs }

-- Universal model soundness of a Skolem TGD chase step:
-- If `M` models `inst` and has some existential witness `w` for `headRel` on `evalTerms M bodyArgs`,
-- then updating `M`'s Skolem interpretation at `ruleId` extends the homomorphism to `tgdStep inst`!
theorem chaseStep_tgd_universal {D : Type} (M : Model D) (inst : Inst)
    (ruleId headRel : Nat) (bodyArgs : List FTerm)
    (hFreshInst : InstNoSkolem ruleId inst)
    (hFreshArgs : noSkolemList ruleId bodyArgs)
    (hMod : ModelsInst M inst)
    (hExists : ∃ w : D, M.rel headRel (evalTerms M.interp bodyArgs ++ [w])) :
    ∃ M' : Model D, M'.rel = M.rel ∧ M'.interp.constVal = M.interp.constVal ∧
      ModelsInst M' (tgdStep inst ruleId headRel bodyArgs) := by
  rcases hExists with ⟨w, hw⟩
  let I' := updateSkolem M.interp ruleId (fun _ => w)
  let M' : Model D := ⟨I', M.rel⟩
  refine ⟨M', rfl, rfl, ?_, ?_⟩
  · intro p hp
    have hns := hFreshInst.1 p hp
    rw [evalTerm_updateSkolem_eq M.interp ruleId _ p.1 hns.1,
        evalTerm_updateSkolem_eq M.interp ruleId _ p.2 hns.2]
    exact hMod.1 p hp
  · intro a ha
    cases ha with
    | head =>
      have hbody : evalTerms I' bodyArgs = evalTerms M.interp bodyArgs :=
        evalTerms_updateSkolem_eq M.interp ruleId _ bodyArgs hFreshArgs
      have hcat : ∀ xs ys : List FTerm, evalTerms I' (xs ++ ys) = evalTerms I' xs ++ evalTerms I' ys := by
        intro xs ys
        induction xs with
        | nil => rfl
        | cons x xs ih => simp [evalTerms, ih]
      rw [hcat, hbody]
      simpa [evalTerms, evalTerm, I', updateSkolem] using hw
    | tail _ hmem =>
      have hns := hFreshInst.2 a hmem
      rw [evalTerms_updateSkolem_eq M.interp ruleId _ a.args hns]
      exact hMod.2 a hmem

-- One EGD chase step adds `(lhs, rhs)` directly to `inst.eqs`, sharing EUF `Cong`!
def egdStep (inst : Inst) (lhs rhs : FTerm) : Inst :=
  { facts := inst.facts, eqs := (lhs, rhs) :: inst.eqs }

theorem chaseStep_egd_unified {D : Type} (M : Model D) (inst : Inst) (lhs rhs : FTerm)
    (hMod : ModelsInst M inst)
    (hEgd : evalTerm M.interp lhs = evalTerm M.interp rhs) :
    ModelsInst M (egdStep inst lhs rhs) ∧
    (∀ a b, Cong (egdStep inst lhs rhs).eqs a b → evalTerm M.interp a = evalTerm M.interp b) := by
  have hSat : SatisfiesEqs M.interp ((lhs, rhs) :: inst.eqs) := by
    intro p hp
    cases hp with
    | head => exact hEgd
    | tail _ hmem => exact hMod.1 p hmem
  exact ⟨⟨hSat, hMod.2⟩, fun a b hc => cong_sound M.interp _ hSat hc⟩

/-! ## 6. Skolem Nesting Depth Bound vs. Cyclic TGD Non-Termination Control -/

mutual
def skolemDepth : FTerm → Nat
  | .const _ => 0
  | .skolem _ args => 1 + skolemDepthList args
  | .app _ args => skolemDepthList args

def skolemDepthList : List FTerm → Nat
  | [] => 0
  | t :: ts => max (skolemDepth t) (skolemDepthList ts)
end

theorem skolem_step_depth_bound (ruleId : Nat) (args : List FTerm) (k : Nat)
    (h : skolemDepthList args ≤ k) :
    skolemDepth (.skolem ruleId args) ≤ k + 1 := by
  unfold skolemDepth
  omega

-- Cyclic TGD sequence: s_0 = const 0, s_{n+1} = skolem 0 [s_n].
def cyclicTerm : Nat → FTerm
  | 0 => .const 0
  | n + 1 => .skolem 0 [cyclicTerm n]

theorem cyclic_tgd_unbounded_depth (n : Nat) :
    skolemDepth (cyclicTerm n) = n := by
  induction n with
  | zero => rfl
  | succ k ih =>
    simp only [cyclicTerm, skolemDepth, skolemDepthList, ih]
    omega

/-! ## 7. Concrete Positive & Negative Controls -/

namespace Controls

-- E = [f(c0) = c1, c0 = c2] -> cert proves f(c2) = c1 via trans + congApp + symm + ax!
def sampleEqs : List (FTerm × FTerm) :=
  [(.app 0 [.const 0], .const 1), (.const 0, .const 2)]

def sampleCert : CongCert :=
  .trans (.app 0 [.const 0]) (.congApp 0 [.symm (.ax 1)]) (.ax 0)

theorem valid_euf_cert_accepted :
    checkCong sampleEqs sampleCert (.app 0 [.const 2]) (.const 1) = true := by
  decide

-- Forged congruence claiming f(c1) = f(c2) without c1 = c2 MUST be rejected.
theorem forged_congruence_rejected :
    checkCong sampleEqs (.congApp 0 [.ax 1]) (.app 0 [.const 1]) (.app 0 [.const 2]) = false := by
  decide

-- Hard constant conflict from c0 = skolem 0 [], skolem 0 [] = c1 -> UNSAT in all rigid models!
def conflictEqs : List (FTerm × FTerm) :=
  [(.const 0, .skolem 0 []), (.skolem 0 [], .const 1)]

def conflictCert : CongCert :=
  .trans (.skolem 0 []) (.ax 0) (.ax 1)

theorem rigid_conflict_detected :
    checkCongConflict conflictEqs conflictCert 0 1 = true := by
  decide

theorem rigid_conflict_no_model :
    ∀ (D : Type) (I : Interp D), RigidInterp I → ¬ SatisfiesEqs I conflictEqs :=
  checkCongConflict_unsat conflictEqs conflictCert 0 1 rigid_conflict_detected

end Controls

#print axioms cong_sound
#print axioms contradiction_unsat
#print axioms checkCong_sound
#print axioms checkCong_semantic_sound
#print axioms checkCongConflict_unsat
#print axioms chaseStep_tgd_universal
#print axioms chaseStep_egd_unified
#print axioms skolem_step_depth_bound
#print axioms cyclic_tgd_unbounded_depth
#print axioms Controls.valid_euf_cert_accepted
#print axioms Controls.forged_congruence_rejected
#print axioms Controls.rigid_conflict_no_model

end Lion.KernelV2.ChaseEUF
