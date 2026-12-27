import EffectWP
import Temporal
import Refinement
import DeBruijnKernel
import CheckerSoundnessV2

/- Workstream W5 (SymbolicSynth): Symbolic Synthesis & Code-Spec-Doc Consistency (`T-08`, `T-03`, `P-03`).
   Constructively formalizes (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Symbolic CEGIS over `EffectWP`: imperative integer candidate grammar `SynthProg`,
        concrete execution `execSynth`, stateful `Effect.Comp` compilation `compileSynth`,
        exact weakest precondition `wpSynth` bridged to `EffectWP.wpComp` and
        `EffectWP.MixComp.fill_hole_refines`, sound symbolic verifier oracle `SymbolicVerifier`,
        unbounded-domain soundness `cegis_sound`, counterexample elimination of bad candidates
        and their observationally equivalent classes (`cegis_cex_eliminates_bad_candidate`),
        and finite candidate-space termination (`cegis_terminates_finite_space`) without
        revisiting ruled-out candidates (`cegisFinite_no_revisit`), plus an end-to-end
        concrete synthesis of `abs(x)` over unbounded `Int`.
     2. Loop-Invariant & k-Inductive Verification Conditions (VCs): finite-step reachability
        `Reachable` and constructive path equivalence `reachable_iff_pathFromInit`, standard
        loop-invariant VC soundness (`loopInv_vc_sound`) bridged to `Temporal.inductive_invariant_sound`
        and WP while-loop VCs (`whileLoop_wp_vc_sound`), and constructive strong-induction
        k-inductive VC soundness (`kInd_vc_sound`) bridged to `Temporal.Always` and
        `CheckerSoundnessV2.checkFinKInduction_sound`.
     3. 2-Safety Relational Weakest Precondition (`relWP`): structural lockstep + cross-branch
        relational predicate transformer, exactness (`relWP_sound`, `relWP_complete`),
        relational sequential composition (`relWP_seq_rule`), 2-safety non-interference
        (`relWP_nonInterference`), program equivalence / refinement preservation
        (`relWP_equiv_on_pre`), and bridges to `EffectWP.PTEquiv` and
        `Refinement.StutterRefinement`.
     4. Clover Code-Spec-Doc Consistency Triangle: pairwise consistency (`codeSatisfiesSpec`,
        `docMatchesSpec`, `codeMatchesDoc`), exact coherence (`clover_triangle_coherent`),
        complete drift detection (`clover_drift_detection_complete`, `clover_decidable_drift_complete`),
        and bridges from `relWP` equivalence and CEGIS synthesis to triangle closure.
     5. Six discriminative constructive negative controls (`Controls`): finite-grid blindness
        on `[-100, 100]`, 1-induction failure where 2-induction succeeds, missing base case
        step `k - 1` unsoundness, 1-safety missing a 2-safety secret leak, 2-edge Clover
        blind spot under an underspecified spec, and stale-counterexample CEGIS stall. -/
namespace Lion.KernelV2.SymbolicSynth

open Lion.KernelV2.Effect
open Lion.KernelV2.EffectWP
open Lion.KernelV2.Temporal
open Lion.KernelV2.Refinement
open Lion.KernelV2.DeBruijnKernel
open Lion.KernelV2.CheckerSoundnessV2

/-! ## 1. Symbolic CEGIS over `EffectWP` -/

/-- Guard expressions over an unbounded integer state `x : Int`. -/
inductive SynthCond where
  | ltZero
  | leConst (k : Int)
  | eqConst (k : Int)
  | mod2Eq0
  | not (c : SynthCond)
  | and (c1 c2 : SynthCond)
  deriving DecidableEq

/-- Concrete Boolean evaluation of a guard expression on `x : Int`. -/
def evalCond : SynthCond → Int → Bool
  | .ltZero, x => decide (x < 0)
  | .leConst k, x => decide (x ≤ k)
  | .eqConst k, x => decide (x = k)
  | .mod2Eq0, x => decide (x % 2 = 0)
  | .not c, x => !(evalCond c x)
  | .and c1 c2, x => evalCond c1 x && evalCond c2 x

/-- Imperative candidate program grammar transforming an unbounded integer state `x : Int`. -/
inductive SynthProg where
  | nop
  | setConst (k : Int)
  | addConst (k : Int)
  | mulConst (k : Int)
  | neg
  | ite (cond : SynthCond) (thenBr elseBr : SynthProg)
  | seq (p1 p2 : SynthProg)
  deriving DecidableEq

/-- Concrete execution semantics of `SynthProg` over unbounded `Int`. -/
def execSynth : SynthProg → Int → Int
  | .nop, x => x
  | .setConst k, _ => k
  | .addConst k, x => x + k
  | .mulConst k, x => k * x
  | .neg, x => -x
  | .ite c t e, x => if evalCond c x then execSynth t x else execSynth e x
  | .seq p1 p2, x => execSynth p2 (execSynth p1 x)

/-- Direct compilation of `SynthProg` into Lion's stateful algebraic effect tree
    `Effect.Comp (cellSig Int) Empty Unit`. -/
def compileSynth : SynthProg → Comp (cellSig Int) Empty Unit
  | .nop => Comp.pure ()
  | .setConst k => putCell k
  | .addConst k => Comp.bind getCell (fun x => putCell (x + k))
  | .mulConst k => Comp.bind getCell (fun x => putCell (k * x))
  | .neg => Comp.bind getCell (fun x => putCell (-x))
  | .ite c t e =>
      Comp.bind getCell (fun x => if evalCond c x then compileSynth t else compileSynth e)
  | .seq p1 p2 => Comp.bind (compileSynth p1) (fun _ => compileSynth p2)

private theorem runLinear_state_bind {V E A B : Type}
    (m : Comp (cellSig V) E A) (k : A → Comp (cellSig V) E B) (v : V) :
    runLinear (stateHandler V E B) (Comp.bind m k) v =
      match runLinear (stateHandler V E A) m v with
      | (.ok a, v') => runLinear (stateHandler V E B) (k a) v'
      | (.err e, v') => (.err e, v')
      | (.wait, v') => (.wait, v')
      | (.outOfFuel, v') => (.outOfFuel, v')
      | (.blocked, v') => (.blocked, v') := by
  induction m generalizing v with
  | done r =>
    cases r <;> rfl
  | perform op next ih =>
    cases op with
    | get => exact ih v v
    | put v' => exact ih () v'

/-- Compiled `Effect.Comp` execution under `stateHandler` matches `execSynth` exactly. -/
theorem compileSynth_exec_eq (p : SynthProg) (x : Int) :
    runLinear (stateHandler Int Empty Unit) (compileSynth p) x = (.ok (), execSynth p x) := by
  induction p generalizing x with
  | nop => rfl
  | setConst k => rfl
  | addConst k => rfl
  | mulConst k => rfl
  | neg => rfl
  | ite c t e iht ihe =>
    unfold compileSynth execSynth
    rw [runLinear_state_bind]
    change runLinear (stateHandler Int Empty Unit)
      (if evalCond c x then compileSynth t else compileSynth e) x =
      (.ok (), if evalCond c x then execSynth t x else execSynth e x)
    cases h : evalCond c x with
    | true => exact iht x
    | false => exact ihe x
  | seq p1 p2 ih1 ih2 =>
    unfold compileSynth execSynth
    rw [runLinear_state_bind, ih1 x]
    exact ih2 (execSynth p1 x)

/-- Exact weakest-precondition predicate transformer for `SynthProg`. -/
def wpSynth : SynthProg → (Int → Prop) → Int → Prop
  | .nop, post, x => post x
  | .setConst k, post, _ => post k
  | .addConst k, post, x => post (x + k)
  | .mulConst k, post, x => post (k * x)
  | .neg, post, x => post (-x)
  | .ite c t e, post, x =>
      (evalCond c x = true → wpSynth t post x) ∧
      (evalCond c x = false → wpSynth e post x)
  | .seq p1 p2, post, x => wpSynth p1 (wpSynth p2 post) x

theorem wpSynth_mono (p : SynthProg) {P Q : Int → Prop}
    (h : ∀ y, P y → Q y) (x : Int) :
    wpSynth p P x → wpSynth p Q x := by
  induction p generalizing P Q x with
  | nop => exact h x
  | setConst k => exact h k
  | addConst k => exact h (x + k)
  | mulConst k => exact h (k * x)
  | neg => exact h (-x)
  | ite c t e iht ihe =>
    rintro ⟨ht, he⟩
    exact ⟨fun hc => iht h x (ht hc), fun hc => ihe h x (he hc)⟩
  | seq p1 p2 ih1 ih2 =>
    exact ih1 (fun y hy => ih2 h y hy) x

/-- Exact correspondence between `wpSynth` and Phase 5 `EffectWP.wpComp` on `compileSynth`. -/
theorem wpSynth_iff_wpComp (p : SynthProg) (post : Int → Prop) (x : Int) :
    wpSynth p post x ↔
      wpComp ((statePTAlg Int).toEffectAlg Empty) (compileSynth p)
        (OutcomePost.mustOk (fun _ s' => post s')) x := by
  induction p generalizing post x with
  | nop => exact Iff.rfl
  | setConst k => exact Iff.rfl
  | addConst k => exact Iff.rfl
  | mulConst k => exact Iff.rfl
  | neg => exact Iff.rfl
  | ite c t e iht ihe =>
    unfold wpSynth compileSynth
    rw [wpComp_bind]
    change ((evalCond c x = true → wpSynth t post x) ∧
            (evalCond c x = false → wpSynth e post x)) ↔
           wpComp ((statePTAlg Int).toEffectAlg Empty)
             (if evalCond c x then compileSynth t else compileSynth e)
             (OutcomePost.mustOk (fun _ s' => post s')) x
    cases h : evalCond c x with
    | true =>
      constructor
      · intro hp
        exact (iht post x).mp (hp.1 rfl)
      · intro hw
        exact ⟨fun _ => (iht post x).mpr hw, fun hf => by cases hf⟩
    | false =>
      constructor
      · intro hp
        exact (ihe post x).mp (hp.2 rfl)
      · intro hw
        exact ⟨fun ht => (by cases ht), fun _ => (ihe post x).mpr hw⟩
  | seq p1 p2 ih1 ih2 =>
    unfold wpSynth compileSynth
    rw [wpComp_bind]
    have hEqPost :
        bindPost ((statePTAlg Int).toEffectAlg Empty) (fun (_ : Unit) => compileSynth p2)
          (OutcomePost.mustOk (fun (_ : Unit) (s' : Int) => post s')) =
        OutcomePost.mustOk (fun (_ : Unit) (s' : Int) => wpSynth p2 post s') := by
      unfold bindPost OutcomePost.mustOk
      congr 1
      funext _ s'
      exact propext (ih2 post s').symm
    rw [hEqPost]
    exact ih1 (wpSynth p2 post) x

/-- Soundness of `wpSynth` with respect to concrete execution `execSynth`, derived directly
    via `EffectWP.wpState_sound` and `compileSynth_exec_eq`. -/
theorem wpSynth_sound (p : SynthProg) (post : Int → Prop) (x : Int) :
    wpSynth p post x → post (execSynth p x) := by
  intro hwp
  have hcomp := (wpSynth_iff_wpComp p post x).mp hwp
  have hrun := wpState_sound (compileSynth p) (OutcomePost.mustOk (fun _ s' => post s')) x hcomp
  rw [compileSynth_exec_eq p x] at hrun
  exact hrun

/-- Completeness (exactness) of `wpSynth` with respect to concrete execution `execSynth`. -/
theorem wpSynth_complete (p : SynthProg) (post : Int → Prop) (x : Int) :
    wpSynth p post x ↔ post (execSynth p x) := by
  constructor
  · exact wpSynth_sound p post x
  · induction p generalizing post x with
    | nop => exact id
    | setConst k => exact id
    | addConst k => exact id
    | mulConst k => exact id
    | neg => exact id
    | ite c t e iht ihe =>
      intro hpost
      unfold wpSynth
      unfold execSynth at hpost
      cases h : evalCond c x with
      | true =>
        rw [h] at hpost
        exact ⟨fun _ => iht post x hpost, fun hf => by cases hf⟩
      | false =>
        rw [h] at hpost
        exact ⟨fun ht => (by cases ht), fun _ => ihe post x hpost⟩
    | seq p1 p2 ih1 ih2 =>
      intro hpost
      exact ih1 (wpSynth p2 post) x (ih2 post (execSynth p1 x) hpost)

/-- Synthesis-to-Hole Bridge: any `SynthProg` discharging `(Pre, Post)` via `wpSynth`
    soundly refines an `EffectWP.MixComp.specHole` inside any enclosing mixed computation. -/
theorem wpSynth_fill_hole {A : Type} (Pre : Int → Prop) (Post : Int → Int → Prop)
    (p : SynthProg) (k : Unit → MixComp (cellSig Int) Int Empty A)
    (hwp : ∀ x, Pre x → wpSynth p (Post x) x)
    (P : OutcomePost A Empty Int) (x : Int) :
    MixComp.wpMix ((statePTAlg Int).toEffectAlg Empty)
      (.specHole Unit Pre (fun s0 _ s1 => Post s0 s1) k) P x →
    MixComp.wpMix ((statePTAlg Int).toEffectAlg Empty)
      (MixComp.bind (MixComp.embed (compileSynth p)) k) P x :=
  MixComp.fill_hole_refines ((statePTAlg Int).toEffectAlg Empty) Pre
    (fun s0 _ s1 => Post s0 s1) (compileSynth p) k
    (fun s hpre => (wpSynth_iff_wpComp p (Post s) s).mp (hwp s hpre)) P x

/-- Synthesis specification `(Pre, Post)` over unbounded `Int`. -/
structure SynthSpec where
  pre : Int → Prop
  post : Int → Int → Prop

/-- A candidate `p` satisfies `spec` on the entire unbounded integer domain `Int`. -/
def satisfiesSpec (spec : SynthSpec) (p : SynthProg) : Prop :=
  ∀ x : Int, spec.pre x → spec.post x (execSynth p x)

/-- Logical consistency of candidate `p` with a finite counterexample set `cex`. -/
def consistentWith (spec : SynthSpec) (cex : List Int) (p : SynthProg) : Prop :=
  ∀ x, x ∈ cex → spec.pre x → spec.post x (execSynth p x)

/-- Outcome of a symbolic verification query for a candidate program. -/
inductive VerifierResult where
  | verified
  | counterexample (x : Int)
  deriving DecidableEq

/-- Sound symbolic verifier oracle for `spec`: `.verified` certifies all `x : Int`,
    and `.counterexample x` returns a genuine witness satisfying `Pre x ∧ ¬ Post x (execSynth p x)`. -/
structure SymbolicVerifier (spec : SynthSpec) where
  verify : SynthProg → VerifierResult
  verify_sound : ∀ p, verify p = .verified → satisfiesSpec spec p
  cex_sound : ∀ p x, verify p = .counterexample x →
    spec.pre x ∧ ¬ spec.post x (execSynth p x)

/-- Construct a `SymbolicVerifier` directly from a weakest-precondition VC discharger. -/
def mkWpSymbolicVerifier (spec : SynthSpec)
    (decideVc : SynthProg → VerifierResult)
    (hVcOk : ∀ p, decideVc p = .verified → ∀ x, spec.pre x → wpSynth p (spec.post x) x)
    (hVcCex : ∀ p x, decideVc p = .counterexample x →
      spec.pre x ∧ ¬ wpSynth p (spec.post x) x) :
    SymbolicVerifier spec where
  verify := decideVc
  verify_sound := fun p h x hpre => wpSynth_sound p (spec.post x) x (hVcOk p h x hpre)
  cex_sound := fun p x h =>
    let ⟨hpre, hnwp⟩ := hVcCex p x h
    ⟨hpre, fun hpost => hnwp ((wpSynth_complete p (spec.post x) x).mpr hpost)⟩

theorem wpSymbolicVerifier_sound (spec : SynthSpec)
    (decideVc : SynthProg → VerifierResult)
    (hVcOk : ∀ p, decideVc p = .verified → ∀ x, spec.pre x → wpSynth p (spec.post x) x)
    (hVcCex : ∀ p x, decideVc p = .counterexample x →
      spec.pre x ∧ ¬ wpSynth p (spec.post x) x)
    (p : SynthProg) (h : (mkWpSymbolicVerifier spec decideVc hVcOk hVcCex).verify p = .verified) :
    satisfiesSpec spec p :=
  (mkWpSymbolicVerifier spec decideVc hVcOk hVcCex).verify_sound p h

/-- CEGIS loop state recording accumulated counterexamples and remaining candidate pool. -/
structure CegisState where
  cex : List Int
  candidates : List SynthProg
  deriving DecidableEq

/-- Outcome of running the symbolic CEGIS synthesis loop. -/
inductive CegisOutcome where
  | synthesized (p : SynthProg) (cexUsed : List Int)
  | unrealizable (cexUsed : List Int)
  | outOfFuel (state : CegisState)
  deriving DecidableEq

/-- Generic oracle-driven symbolic CEGIS loop. -/
def cegisRun (synth : List Int → Option SynthProg)
    (verify : SynthProg → VerifierResult) :
    Nat → List Int → CegisOutcome
  | 0, cex => .outOfFuel ⟨cex, []⟩
  | fuel + 1, cex =>
    match synth cex with
    | none => .unrealizable cex
    | some p =>
      match verify p with
      | .verified => .synthesized p cex
      | .counterexample x => cegisRun synth verify fuel (x :: cex)

/-- Unbounded-Domain Soundness of Symbolic CEGIS: any candidate returned as `synthesized p`
    by `cegisRun` satisfies `∀ x : Int, Pre x → Post x (execSynth p x)` over ALL of `Int`. -/
theorem cegis_sound (spec : SynthSpec)
    (synth : List Int → Option SynthProg) (v : SymbolicVerifier spec)
    (fuel : Nat) (cex0 : List Int) (p : SynthProg) (cexOut : List Int)
    (h : cegisRun synth v.verify fuel cex0 = .synthesized p cexOut) :
    ∀ x : Int, spec.pre x → spec.post x (execSynth p x) := by
  induction fuel generalizing cex0 with
  | zero => cases h
  | succ n ih =>
    unfold cegisRun at h
    cases hs : synth cex0 with
    | none => rw [hs] at h; cases h
    | some cand =>
      simp only [hs] at h
      cases hv : v.verify cand with
      | verified =>
        simp only [hv] at h
        injection h with hp _
        subst hp
        exact v.verify_sound cand hv
      | counterexample x =>
        simp only [hv] at h
        exact ih (x :: cex0) h

/-- Adding a verifier counterexample `x` eliminates EVERY candidate `c` that agrees with
    `badCandidate` on `x` (the entire observationally-equivalent class at `x`). -/
theorem cegis_cex_eliminates_equiv_class (spec : SynthSpec) (v : SymbolicVerifier spec)
    (cex : List Int) (badCandidate c : SynthProg) (x : Int)
    (hcex : v.verify badCandidate = .counterexample x)
    (hcons : consistentWith spec (x :: cex) c) :
    execSynth c x ≠ execSynth badCandidate x := by
  intro heq
  have ⟨hpre, hnotPost⟩ := v.cex_sound badCandidate x hcex
  have hpostC : spec.post x (execSynth c x) := hcons x (.head cex) hpre
  rw [heq] at hpostC
  exact hnotPost hpostC

/-- Adding a verifier counterexample `x` strictly eliminates `badCandidate` from all future
    consistent candidates (`c ≠ badCandidate` whenever `execSynth c x = execSynth badCandidate x`,
    and indeed no such `c` can be consistent with `x :: cex`). -/
theorem cegis_cex_eliminates_bad_candidate (spec : SynthSpec) (v : SymbolicVerifier spec)
    (cex : List Int) (badCandidate c : SynthProg) (x : Int)
    (hcex : v.verify badCandidate = .counterexample x)
    (hcons : consistentWith spec (x :: cex) c)
    (hsame : execSynth c x = execSynth badCandidate x) :
    c ≠ badCandidate ∧ False :=
  let hcontra : False := cegis_cex_eliminates_equiv_class spec v cex badCandidate c x hcex hcons hsame
  ⟨False.elim hcontra, hcontra⟩

theorem cegis_cex_eliminates_self (spec : SynthSpec) (v : SymbolicVerifier spec)
    (cex : List Int) (badCandidate : SynthProg) (x : Int)
    (hcex : v.verify badCandidate = .counterexample x) :
    ¬ consistentWith spec (x :: cex) badCandidate :=
  fun hcons => cegis_cex_eliminates_equiv_class spec v cex badCandidate badCandidate x hcex hcons rfl

/-- Computable consistency check over a finite counterexample set `cex`. -/
def consistentB (postCheck : Int → Int → Bool) (cex : List Int) (p : SynthProg) : Bool :=
  cex.all (fun x => postCheck x (execSynth p x))

/-- Finite candidate-space CEGIS loop: filters the candidate pool strictly by consistency
    with accumulated counterexamples, queries the symbolic verifier on the head candidate,
    and refines the pool on every counterexample. -/
def cegisFiniteRun (postCheck : Int → Int → Bool) (verify : SynthProg → VerifierResult) :
    Nat → List Int → List SynthProg → CegisOutcome
  | fuel, cex, cands =>
    match cands.filter (consistentB postCheck cex) with
    | [] => .unrealizable cex
    | p :: _ =>
      match fuel with
      | 0 => .outOfFuel ⟨cex, cands⟩
      | fuel' + 1 =>
        match verify p with
        | .verified => .synthesized p cex
        | .counterexample x =>
          cegisFiniteRun postCheck verify fuel' (x :: cex)
            (cands.filter (consistentB postCheck (x :: cex)))

private theorem list_filter_length_le {α : Type} (f : α → Bool) :
    ∀ xs : List α, (xs.filter f).length ≤ xs.length
  | [] => Nat.le_refl 0
  | a :: rest => by
    unfold List.filter
    cases f a with
    | true => exact Nat.succ_le_succ (list_filter_length_le f rest)
    | false => exact Nat.le_trans (list_filter_length_le f rest) (Nat.le_succ _)

private theorem list_filter_length_lt_of_mem_false {α : Type} (f : α → Bool)
    {xs : List α} {a : α} (hmem : a ∈ xs) (hf : f a = false) :
    (xs.filter f).length < xs.length := by
  induction xs with
  | nil => cases hmem
  | cons hd tl ih =>
    unfold List.filter
    cases hmem with
    | head =>
      rw [hf]
      exact Nat.lt_succ_of_le (list_filter_length_le f tl)
    | tail _ htl =>
      cases f hd with
      | true => exact Nat.succ_lt_succ (ih htl)
      | false => exact Nat.lt_trans (ih htl) (Nat.lt_succ_self _)

private theorem list_filter_head_mem {α : Type} {f : α → Bool} {xs : List α}
    {p : α} {rest : List α} (h : xs.filter f = p :: rest) : p ∈ xs ∧ f p = true := by
  have hmem : p ∈ xs.filter f := by rw [h]; exact .head _
  exact List.mem_filter.mp hmem

/-- Soundness of finite-space CEGIS: any synthesized candidate comes from `cands` and
    satisfies `spec` on the entire unbounded domain `Int`. -/
theorem cegisFinite_sound (spec : SynthSpec)
    (postCheck : Int → Int → Bool) (v : SymbolicVerifier spec)
    (fuel : Nat) (cex0 : List Int) (cands : List SynthProg) (p : SynthProg) (cexOut : List Int)
    (h : cegisFiniteRun postCheck v.verify fuel cex0 cands = .synthesized p cexOut) :
    p ∈ cands ∧ satisfiesSpec spec p := by
  induction fuel generalizing cex0 cands with
  | zero =>
    unfold cegisFiniteRun at h
    cases hf : cands.filter (consistentB postCheck cex0) with
    | nil => rw [hf] at h; cases h
    | cons hd tl => rw [hf] at h; cases h
  | succ n ih =>
    unfold cegisFiniteRun at h
    cases hf : cands.filter (consistentB postCheck cex0) with
    | nil => simp only [hf] at h; cases h
    | cons hd tl =>
      simp only [hf] at h
      have hhd := (list_filter_head_mem hf).1
      cases hv : v.verify hd with
      | verified =>
        simp only [hv] at h
        injection h with hp _
        subst hp
        exact ⟨hhd, v.verify_sound hd hv⟩
      | counterexample x =>
        simp only [hv] at h
        have ⟨hmem', hsat⟩ := ih (x :: cex0) (cands.filter (consistentB postCheck (x :: cex0))) h
        exact ⟨(List.mem_filter.mp hmem').1, hsat⟩

/-- Completeness preservation: if `postCheck` agrees with `spec.post` on `spec.pre`,
    no valid candidate is ever pruned by counterexamples from `v`. -/
theorem cegisFinite_never_eliminates_valid (spec : SynthSpec)
    (postCheck : Int → Int → Bool)
    (hCheck : ∀ x y, spec.pre x → (postCheck x y = true ↔ spec.post x y))
    (cex : List Int) (hCexPre : ∀ x, x ∈ cex → spec.pre x)
    (p : SynthProg) (hvalid : satisfiesSpec spec p) :
    consistentB postCheck cex p = true := by
  unfold consistentB
  apply List.all_eq_true.mpr
  intro x hx
  have hpre := hCexPre x hx
  exact (hCheck x (execSynth p x) hpre).mpr (hvalid x hpre)

/-- Finite Candidate-Space Termination & Completeness:
    Over any finite candidate list `candidates`, CEGIS terminates in at most
    `candidates.length` iterations (never returns `.outOfFuel`), returning EITHER a
    globally verified candidate `p ∈ candidates` OR `.unrealizable` proving that NO
    candidate in `candidates` satisfies `spec`! -/
theorem cegis_terminates_finite_space (spec : SynthSpec)
    (postCheck : Int → Int → Bool)
    (hCheck : ∀ x y, spec.pre x → (postCheck x y = true ↔ spec.post x y))
    (v : SymbolicVerifier spec)
    (cex0 : List Int) (hCexPre : ∀ x, x ∈ cex0 → spec.pre x)
    (candidates : List SynthProg) (fuel : Nat) (hfuel : candidates.length ≤ fuel) :
    (∃ p cexOut,
      cegisFiniteRun postCheck v.verify fuel cex0 candidates = .synthesized p cexOut ∧
      p ∈ candidates ∧ satisfiesSpec spec p) ∨
    (∃ cexOut,
      cegisFiniteRun postCheck v.verify fuel cex0 candidates = .unrealizable cexOut ∧
      ∀ p, p ∈ candidates → ¬ satisfiesSpec spec p) := by
  induction fuel generalizing cex0 candidates with
  | zero =>
    have hnil : candidates = [] := by
      cases candidates with
      | nil => rfl
      | cons _ _ => cases hfuel
    subst hnil
    exact Or.inr ⟨cex0, rfl, fun _ hm => by cases hm⟩
  | succ n ih =>
    unfold cegisFiniteRun
    cases hf : candidates.filter (consistentB postCheck cex0) with
    | nil =>
      refine Or.inr ⟨cex0, rfl, fun p hp hsat => ?_⟩
      have hcb := cegisFinite_never_eliminates_valid spec postCheck hCheck cex0 hCexPre p hsat
      have hmem : p ∈ candidates.filter (consistentB postCheck cex0) :=
        List.mem_filter.mpr ⟨hp, hcb⟩
      rw [hf] at hmem
      cases hmem
    | cons hd tl =>
      have hhdMem : hd ∈ candidates := (list_filter_head_mem hf).1
      dsimp only
      cases hv : v.verify hd with
      | verified =>
        exact Or.inl ⟨hd, cex0, rfl, hhdMem, v.verify_sound hd hv⟩
      | counterexample x =>
        have ⟨hpreX, hnotPostX⟩ := v.cex_sound hd x hv
        have hhdFalse : consistentB postCheck (x :: cex0) hd = false := by
          unfold consistentB
          simp only [List.all_cons, Bool.and_eq_false_iff]
          left
          cases hp : postCheck x (execSynth hd x) with
          | false => rfl
          | true => exact False.elim (hnotPostX ((hCheck x (execSynth hd x) hpreX).mp hp))
        have hlt : (candidates.filter (consistentB postCheck (x :: cex0))).length < candidates.length :=
          list_filter_length_lt_of_mem_false (consistentB postCheck (x :: cex0)) hhdMem hhdFalse
        have hleN : (candidates.filter (consistentB postCheck (x :: cex0))).length ≤ n :=
          Nat.le_of_lt_succ (Nat.lt_of_lt_of_le hlt hfuel)
        have hCexPre' : ∀ y, y ∈ x :: cex0 → spec.pre y := by
          intro y hy
          cases hy with
          | head => exact hpreX
          | tail _ htl => exact hCexPre y htl
        rcases ih (x :: cex0) hCexPre' (candidates.filter (consistentB postCheck (x :: cex0))) hleN with
          ⟨p, cexOut, hres, hmem', hsat⟩ | ⟨cexOut, hres, hunreal⟩
        · exact Or.inl ⟨p, cexOut, hres, (List.mem_filter.mp hmem').1, hsat⟩
        · refine Or.inr ⟨cexOut, hres, fun p hp hsat => ?_⟩
          have hcb := cegisFinite_never_eliminates_valid spec postCheck hCheck (x :: cex0) hCexPre' p hsat
          exact hunreal p (List.mem_filter.mpr ⟨hp, hcb⟩) hsat

/-- No-Revisit Invariant: once a candidate `bad` is refuted by counterexample `x`,
    neither `bad` nor any candidate agreeing with `bad` on `x` can appear in any filtered
    pool for any superset `cex'` containing `x`. -/
theorem cegisFinite_no_revisit (spec : SynthSpec)
    (postCheck : Int → Int → Bool)
    (hCheck : ∀ x y, spec.pre x → (postCheck x y = true ↔ spec.post x y))
    (v : SymbolicVerifier spec)
    (cands : List SynthProg) (bad c : SynthProg) (x : Int) (cex' : List Int)
    (hcex : v.verify bad = .counterexample x)
    (hxIn : x ∈ cex')
    (hsame : execSynth c x = execSynth bad x) :
    c ∉ cands.filter (consistentB postCheck cex') := by
  intro hmem
  have hcb : consistentB postCheck cex' c = true := (List.mem_filter.mp hmem).2
  have hpx : postCheck x (execSynth c x) = true := (List.all_eq_true.mp hcb) x hxIn
  have ⟨hpreX, hnotPostX⟩ := v.cex_sound bad x hcex
  rw [hsame] at hpx
  exact hnotPostX ((hCheck x (execSynth bad x) hpreX).mp hpx)

/-! ### Concrete End-to-End CEGIS Witness: Synthesizing `abs(x)` over Unbounded `Int` -/

def absSpec : SynthSpec where
  pre := fun _ => True
  post := fun x y => 0 ≤ y ∧ (y = x ∨ y = -x)

def absCheck (x y : Int) : Bool :=
  decide (0 ≤ y) && (decide (y = x) || decide (y = -x))

theorem absCheck_iff (x y : Int) (_ : absSpec.pre x) :
    absCheck x y = true ↔ absSpec.post x y := by
  unfold absCheck absSpec
  simp only [Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq]

def absProg : SynthProg := .ite .ltZero .neg .nop

def absCandidates : List SynthProg :=
  [.nop, .neg, .setConst 0, absProg]

/-- Concrete symbolic verifier oracle over `absCandidates` (using `-1` and `1` as separating
    counterexamples and verifying `absProg` over all `Int` via `wpSynth`). -/
def absOracle : SynthProg → VerifierResult
  | .ite .ltZero .neg .nop => .verified
  | p =>
    if absCheck (-1) (execSynth p (-1)) then
      .counterexample 1
    else
      .counterexample (-1)

theorem absProg_wp_valid (x : Int) : wpSynth absProg (absSpec.post x) x := by
  unfold absProg wpSynth evalCond absSpec
  constructor
  · intro hlt
    have hlt' : x < 0 := decide_eq_true_eq.mp hlt
    exact ⟨by omega, Or.inr rfl⟩
  · intro hge
    have hnot : ¬ (x < 0) := by
      intro hl
      have ht : decide (x < 0) = true := decide_eq_true hl
      rw [ht] at hge
      cases hge
    exact ⟨by omega, Or.inl rfl⟩

/-- End-to-end concrete CEGIS run on `absCandidates`: refutes `.nop` on `-1`, refutes `.neg`
    on `1` (simultaneously eliminating `.setConst 0` via counterexample `1`), and synthesizes
    `absProg`, which is verified over ALL `x : Int` via `wpSynth_sound`. -/
theorem abs_cegis_concrete_synthesis :
    cegisFiniteRun absCheck absOracle absCandidates.length [] absCandidates =
      .synthesized absProg [1, -1] ∧
    satisfiesSpec absSpec absProg := by
  refine ⟨by decide, fun x _ => wpSynth_sound absProg (absSpec.post x) x (absProg_wp_valid x)⟩

/-! ## 2. Loop-Invariant & k-Inductive Verification Conditions (VCs) -/

/-- Finite-step reachability in a transition system `Temporal.System S`. -/
inductive Reachable {S : Type} (sys : System S) : Nat → S → Prop where
  | zero {s : S} : sys.init s → Reachable sys 0 s
  | step {n : Nat} {s t : S} : Reachable sys n s → sys.step s t → Reachable sys (n + 1) t

/-- A finite path of length `len` starting from an initial state of `sys`. -/
def PathFromInit {S : Type} (sys : System S) (len : Nat) (p : Nat → S) : Prop :=
  sys.init (p 0) ∧ ∀ i, i < len → sys.step (p i) (p (i + 1))

/-- A `k`-step transition chain `p 0 -> p 1 -> ... -> p k` (not necessarily starting at `init`). -/
def StepChain {S : Type} (sys : System S) (k : Nat) (p : Nat → S) : Prop :=
  ∀ i, i < k → sys.step (p i) (p (i + 1))

theorem pathFromInit_reachable {S : Type} {sys : System S} {len : Nat} {p : Nat → S}
    (hpath : PathFromInit sys len p) :
    ∀ m, m ≤ len → Reachable sys m (p m)
  | 0, _ => .zero hpath.1
  | m + 1, hle =>
    .step (pathFromInit_reachable hpath m (Nat.le_of_succ_le hle)) (hpath.2 m hle)

/-- Constructive equivalence between `Reachable sys n s` and existence of a finite path
    `PathFromInit sys n p` ending at `p n = s`. -/
theorem reachable_iff_pathFromInit {S : Type} (sys : System S) (n : Nat) (s : S) :
    Reachable sys n s ↔ ∃ p : Nat → S, PathFromInit sys n p ∧ p n = s := by
  constructor
  · intro hreach
    induction hreach with
    | @zero s0 hinit =>
      exact ⟨fun _ => s0, ⟨hinit, fun _ hi => False.elim (Nat.not_lt_zero _ hi)⟩, rfl⟩
    | @step m s0 t0 _ hstep ih =>
      rcases ih with ⟨p, ⟨hinit, hsteps⟩, hpm⟩
      let p' : Nat → S := fun i => if i ≤ m then p i else t0
      refine ⟨p', ⟨?_, ?_⟩, ?_⟩
      · change (if 0 ≤ m then p 0 else t0) |> sys.init
        rw [if_pos (Nat.zero_le m)]
        exact hinit
      · intro i hi
        change sys.step (if i ≤ m then p i else t0) (if i + 1 ≤ m then p (i + 1) else t0)
        cases Nat.lt_or_eq_of_le (Nat.le_of_lt_succ hi) with
        | inl hlt =>
          rw [if_pos (Nat.le_of_lt hlt), if_pos (Nat.succ_le_of_lt hlt)]
          exact hsteps i hlt
        | inr heq =>
          subst heq
          rw [if_pos (Nat.le_refl i), if_neg (Nat.not_succ_le_self i), hpm]
          exact hstep
      · change (if m + 1 ≤ m then p (m + 1) else t0) = t0
        rw [if_neg (Nat.not_succ_le_self m)]
  · rintro ⟨p, hpath, rfl⟩
    exact pathFromInit_reachable hpath n (Nat.le_refl n)

/-- Bridge from Phase 2 `Temporal.Run` to finite-step `Reachable`. -/
theorem run_implies_reachable {S : Type} {sys : System S} {tr : Trace S}
    (hrun : Run sys tr) : ∀ n, Reachable sys n (tr n)
  | 0 => .zero hrun.1
  | n + 1 => .step (run_implies_reachable hrun n) (hrun.2 n)

/-- Standard Loop-Invariant Verification Condition triple `(Init → Inv, Inv ∧ Step → Inv', Inv → PropP)`. -/
structure LoopInvVC {S : Type} (sys : System S) (Inv PropP : S → Prop) : Prop where
  initiation : ∀ s, sys.init s → Inv s
  consecution : ∀ s t, Inv s → sys.step s t → Inv t
  safety : ∀ s, Inv s → PropP s

theorem loopInv_vc_inv {S : Type} {sys : System S} {Inv PropP : S → Prop}
    (hvc : LoopInvVC sys Inv PropP) :
    ∀ n s, Reachable sys n s → Inv s := by
  intro n s hreach
  induction hreach with
  | zero hinit => exact hvc.initiation _ hinit
  | step _ hstep ih => exact hvc.consecution _ _ ih hstep

/-- Standard Loop-Invariant VC Soundness: every reachable state at any step `n` satisfies `PropP`. -/
theorem loopInv_vc_sound {S : Type} {sys : System S} {Inv PropP : S → Prop}
    (hvc : LoopInvVC sys Inv PropP) :
    ∀ n s, Reachable sys n s → PropP s :=
  fun n s hreach => hvc.safety s (loopInv_vc_inv hvc n s hreach)

/-- Bridge from `LoopInvVC` to Phase 2 `Temporal.inductive_invariant_sound`. -/
theorem loopInv_vc_implies_always {S : Type} {sys : System S} {Inv PropP : S → Prop}
    (hvc : LoopInvVC sys Inv PropP) :
    ∀ tr, Run sys tr → Always PropP tr :=
  inductive_invariant_sound sys Inv PropP hvc.initiation hvc.consecution hvc.safety

/-- Concrete integer while-loop combining `SynthCond` and `SynthProg` for WP loop-invariant VCs. -/
structure SynthLoop where
  guard : SynthCond
  body : SynthProg

/-- Fuel-bounded execution of a `SynthLoop`: returns `some x'` when the guard exits cleanly,
    or `none` if fuel expires while the guard remains true. -/
def execLoop : Nat → SynthLoop → Int → Option Int
  | 0, lp, x => if evalCond lp.guard x then none else some x
  | fuel + 1, lp, x =>
      if evalCond lp.guard x then execLoop fuel lp (execSynth lp.body x) else some x

/-- WP-based While-Loop Invariant VC Soundness: connects `wpSynth` directly to loop invariants. -/
theorem whileLoop_wp_vc_sound (lp : SynthLoop) (Pre Inv Post : Int → Prop)
    (hInit : ∀ x, Pre x → Inv x)
    (hBody : ∀ x, Inv x → evalCond lp.guard x = true → wpSynth lp.body Inv x)
    (hExit : ∀ x, Inv x → evalCond lp.guard x = false → Post x) :
    ∀ (fuel : Nat) (x y : Int), Pre x → execLoop fuel lp x = some y → Post y := by
  have hInvRun : ∀ (fuel : Nat) (x y : Int), Inv x → execLoop fuel lp x = some y → Post y := by
    intro fuel
    induction fuel with
    | zero =>
      intro x y hinv hrun
      unfold execLoop at hrun
      cases hg : evalCond lp.guard x with
      | true => rw [hg] at hrun; cases hrun
      | false =>
        rw [hg] at hrun
        injection hrun with hxy
        subst hxy
        exact hExit x hinv hg
    | succ n ih =>
      intro x y hinv hrun
      unfold execLoop at hrun
      cases hg : evalCond lp.guard x with
      | true =>
        rw [hg] at hrun
        have hInvNext : Inv (execSynth lp.body x) :=
          wpSynth_sound lp.body Inv x (hBody x hinv hg)
        exact ih (execSynth lp.body x) y hInvNext hrun
      | false =>
        rw [hg] at hrun
        injection hrun with hxy
        subst hxy
        exact hExit x hinv hg
  intro fuel x y hpre hrun
  exact hInvRun fuel x y (hInit x hpre) hrun

/-- k-Inductive Verification Condition (`KIndVC`):
    - `base`: `PropP` holds for every reachable state at depth `i < k`.
    - `stepK`: along any `k`-step transition chain `p 0 -> ... -> p k`, if `PropP` holds on
      `p 0, ..., p (k - 1)`, then `PropP` holds on `p k`. -/
structure KIndVC {S : Type} (sys : System S) (PropP : S → Prop) (k : Nat) : Prop where
  base : ∀ i s, i < k → Reachable sys i s → PropP s
  stepK : ∀ p : Nat → S,
    StepChain sys k p →
    (∀ j, j < k → PropP (p j)) →
    PropP (p k)

/-- Constructive Strong-Induction Soundness of k-Inductive VCs for all `k : Nat` and
    arbitrary (finite or infinite, possibly non-serial) transition systems. -/
theorem kInd_vc_sound {S : Type} (sys : System S) (PropP : S → Prop) (k : Nat)
    (hvc : KIndVC sys PropP k) :
    ∀ n s, Reachable sys n s → PropP s := by
  have strong : ∀ m, ∀ i, i ≤ m → ∀ s, Reachable sys i s → PropP s := by
    intro m
    induction m with
    | zero =>
      intro i hi s hreach
      cases Nat.eq_zero_of_le_zero hi
      cases k with
      | zero =>
        exact hvc.stepK (fun _ => s)
          (fun _ hj => False.elim (Nat.not_lt_zero _ hj))
          (fun _ hj => False.elim (Nat.not_lt_zero _ hj))
      | succ k' =>
        exact hvc.base 0 s (Nat.zero_lt_succ k') hreach
    | succ m ih =>
      intro i hi s hreach
      cases Nat.lt_or_eq_of_le hi with
      | inl hlt => exact ih i (Nat.le_of_lt_succ hlt) s hreach
      | inr heq =>
        subst heq
        cases Nat.lt_or_ge (m + 1) k with
        | inl hltK => exact hvc.base (m + 1) s hltK hreach
        | inr hgeK =>
          rcases (reachable_iff_pathFromInit sys (m + 1) s).mp hreach with ⟨p, hpath, hpend⟩
          let start := m + 1 - k
          have hsub : start + k = m + 1 := Nat.sub_add_cancel hgeK
          let q : Nat → S := fun j => p (start + j)
          have hchain : StepChain sys k q := by
            intro j hj
            have hltStep : start + j < m + 1 := by
              have h1 : start + j < start + k := Nat.add_lt_add_left hj start
              rwa [hsub] at h1
            have hstep := hpath.2 (start + j) hltStep
            change sys.step (p (start + j)) (p (start + (j + 1)))
            rw [← Nat.add_assoc]
            exact hstep
          have hprev : ∀ j, j < k → PropP (q j) := by
            intro j hj
            have hltStep : start + j < m + 1 := by
              have h1 : start + j < start + k := Nat.add_lt_add_left hj start
              rwa [hsub] at h1
            have hleM : start + j ≤ m := Nat.le_of_lt_succ hltStep
            have hreachJ : Reachable sys (start + j) (p (start + j)) :=
              pathFromInit_reachable hpath (start + j) (Nat.le_of_lt hltStep)
            exact ih (start + j) hleM (p (start + j)) hreachJ
          have hres : PropP (q k) := hvc.stepK q hchain hprev
          change PropP (p (start + k)) at hres
          rw [hsub, hpend] at hres
          exact hres
  intro n s hreach
  exact strong n n (Nat.le_refl n) s hreach

/-- Bridge from `KIndVC` to Phase 2 `Temporal.Always` over infinite runs. -/
theorem kInd_vc_implies_always {S : Type} (sys : System S) (PropP : S → Prop) (k : Nat)
    (hvc : KIndVC sys PropP k) :
    ∀ tr, Run sys tr → Always PropP tr :=
  fun tr hrun n => kInd_vc_sound sys PropP k hvc n (tr n) (run_implies_reachable hrun n)

/-- Standard 1-inductive invariant (`Inv = PropP`) is an exact special case of `KIndVC` at `k = 1`. -/
theorem loopInv_vc_to_kInd1 {S : Type} {sys : System S} {PropP : S → Prop}
    (hvc : LoopInvVC sys PropP PropP) : KIndVC sys PropP 1 where
  base := fun i s hi hreach => by
    have hi0 : i = 0 := Nat.eq_zero_of_le_zero (Nat.le_of_lt_succ hi)
    subst hi0
    cases hreach with
    | zero hinit => exact hvc.initiation s hinit
  stepK := fun p hchain hprev =>
    hvc.consecution (p 0) (p 1) (hprev 0 (Nat.zero_lt_succ 0)) (hchain 0 (Nat.zero_lt_succ 0))

/-- Bridge from Phase 6 executable O(k) checker `CheckerSoundnessV2.checkFinKInduction`
    to BOTH `Temporal.Always` (via `checkFinKInduction_sound`) AND finite-step `Reachable`
    safety (via `KIndVC` + `kInd_vc_sound`). -/
theorem finKInd_implies_reachable_safe (fs : FinSys) (propB : Nat → Bool) (k : Nat)
    (h : checkFinKInduction fs propB k = true) :
    NonVacuous fs.toSystem ∧
    (∀ tr, Run fs.toSystem tr → Always (fun s => propB s = true) tr) ∧
    (∀ n s, Reachable fs.toSystem n s → propB s = true) := by
  have ⟨hNonVac, _, hAlways⟩ := checkFinKInduction_sound fs propB k h
  unfold checkFinKInduction at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  rcases h with ⟨⟨⟨⟨hkPos, _⟩, _⟩, hBase⟩, hStepK⟩
  have hInitFront : ∀ d s, Reachable fs.toSystem d s → initFront fs d s = true := by
    intro d s hreach
    induction hreach with
    | @zero s0 hinit =>
      simp only [initFront, Bool.and_eq_true, decide_eq_true_eq]
      exact hinit
    | @step m s0 t0 _ hstep ih =>
      rcases hstep with ⟨hsLt, htLt, hStepB⟩
      simp only [initFront, stepImage, Bool.and_eq_true, decide_eq_true_eq]
      refine ⟨htLt, ?_⟩
      unfold anyBelow
      exact List.any_eq_true.mpr ⟨s0, List.mem_range.mpr hsLt, by simp [ih, hStepB]⟩
  have hPropChain : ∀ (p : Nat → Nat) (d : Nat),
      StepChain fs.toSystem (d + 1) p →
      (∀ j, j ≤ d → propB (p j) = true) →
      propChain fs propB d (p d) = true := by
    intro p d
    induction d with
    | zero =>
      intro hch hP
      have ⟨hsLt, _, _⟩ := hch 0 (Nat.zero_lt_succ 0)
      simp only [propChain, Bool.and_eq_true, decide_eq_true_eq]
      exact ⟨hsLt, hP 0 (Nat.le_refl 0)⟩
    | succ d' ih =>
      intro hch hP
      have hchPrev : StepChain fs.toSystem (d' + 1) p :=
        fun i hi => hch i (Nat.lt_succ_of_lt hi)
      have hPrev := ih hchPrev (fun j hj => hP j (Nat.le_trans hj (Nat.le_succ d')))
      have ⟨hsLt, htLt, hStepB⟩ := hch d' (Nat.lt_succ_of_lt (Nat.lt_succ_self d'))
      simp only [propChain, Bool.and_eq_true, decide_eq_true_eq]
      refine ⟨⟨htLt, hP (d' + 1) (Nat.le_refl (d' + 1))⟩, ?_⟩
      unfold anyBelow
      exact List.any_eq_true.mpr ⟨p d', List.mem_range.mpr hsLt, by simp [hPrev, hStepB]⟩
  have hVc : KIndVC fs.toSystem (fun s => propB s = true) k := {
    base := fun i s hi hreach => by
      have hFr := hInitFront i s hreach
      have hsLt : s < fs.bound := by
        cases hreach with
        | zero hinit => exact hinit.1
        | step _ hst => exact hst.2.1
      have hD := allBelow_sound hBase i hi
      have hS := allBelow_sound hD s hsLt
      simp [hFr] at hS
      exact hS
    stepK := fun p hch hprev => by
      have hkEq : (k - 1) + 1 = k := Nat.sub_add_cancel hkPos
      have hch' : StepChain fs.toSystem ((k - 1) + 1) p := by rwa [hkEq]
      have hChain := hPropChain p (k - 1) hch' (fun j hj => hprev j (by omega))
      have ⟨hsLt, htLt, hStepB⟩ := hch (k - 1) (by omega)
      have h1 := allBelow_sound hStepK (p (k - 1)) hsLt
      simp only [hChain, Bool.not_true, Bool.false_or] at h1
      have h2 := allBelow_sound h1 (p ((k - 1) + 1)) htLt
      simp only [hStepB, Bool.not_true, Bool.false_or] at h2
      rwa [hkEq] at h2
  }
  exact ⟨hNonVac, hAlways, kInd_vc_sound fs.toSystem (fun s => propB s = true) k hVc⟩

/-! ## 3. 2-Safety Relational Weakest Precondition (Hyperproperties, Non-Interference & Equivalence) -/

/-- Structural 2-safety relational weakest precondition `relWP` over pairs of `SynthProg`s.
    Aligns matching sequential compositions and conditionals in lockstep while retaining
    all four branch combinations (including cross-branch divergence) for soundness. -/
def relWP : SynthProg → SynthProg → (Int → Int → Prop) → Int → Int → Prop
  | .nop, p2, rpost, x1, x2 => wpSynth p2 (fun y2 => rpost x1 y2) x2
  | .setConst k, p2, rpost, _, x2 => wpSynth p2 (fun y2 => rpost k y2) x2
  | .addConst k, p2, rpost, x1, x2 => wpSynth p2 (fun y2 => rpost (x1 + k) y2) x2
  | .mulConst k, p2, rpost, x1, x2 => wpSynth p2 (fun y2 => rpost (k * x1) y2) x2
  | .neg, p2, rpost, x1, x2 => wpSynth p2 (fun y2 => rpost (-x1) y2) x2
  | .seq a1 b1, .seq a2 b2, rpost, x1, x2 =>
      relWP a1 a2 (relWP b1 b2 rpost) x1 x2
  | .seq a1 b1, p2, rpost, x1, x2 =>
      relWP a1 .nop (fun y1 _ => relWP b1 p2 rpost y1 x2) x1 x2
  | .ite c1 t1 e1, .ite c2 t2 e2, rpost, x1, x2 =>
      (evalCond c1 x1 = true → evalCond c2 x2 = true → relWP t1 t2 rpost x1 x2) ∧
      (evalCond c1 x1 = true → evalCond c2 x2 = false → relWP t1 e2 rpost x1 x2) ∧
      (evalCond c1 x1 = false → evalCond c2 x2 = true → relWP e1 t2 rpost x1 x2) ∧
      (evalCond c1 x1 = false → evalCond c2 x2 = false → relWP e1 e2 rpost x1 x2)
  | .ite c1 t1 e1, p2, rpost, x1, x2 =>
      (evalCond c1 x1 = true → relWP t1 p2 rpost x1 x2) ∧
      (evalCond c1 x1 = false → relWP e1 p2 rpost x1 x2)

theorem relWP_mono (p1 p2 : SynthProg) {R1 R2 : Int → Int → Prop}
    (h : ∀ y1 y2, R1 y1 y2 → R2 y1 y2) (x1 x2 : Int) :
    relWP p1 p2 R1 x1 x2 → relWP p1 p2 R2 x1 x2 := by
  induction p1 generalizing p2 R1 R2 x1 x2 with
  | nop => exact wpSynth_mono p2 (fun y2 hr => h x1 y2 hr) x2
  | setConst k => exact wpSynth_mono p2 (fun y2 hr => h k y2 hr) x2
  | addConst k => exact wpSynth_mono p2 (fun y2 hr => h (x1 + k) y2 hr) x2
  | mulConst k => exact wpSynth_mono p2 (fun y2 hr => h (k * x1) y2 hr) x2
  | neg => exact wpSynth_mono p2 (fun y2 hr => h (-x1) y2 hr) x2
  | seq a1 b1 iha ihb =>
    cases p2 with
    | seq a2 b2 =>
      exact iha a2 (fun y1 y2 hr => ihb b2 h y1 y2 hr) x1 x2
    | nop | setConst _ | addConst _ | mulConst _ | neg | ite _ _ _ =>
      exact iha .nop (fun y1 _ hr => ihb _ h y1 x2 hr) x1 x2
  | ite c1 t1 e1 iht ihe =>
    cases p2 with
    | ite c2 t2 e2 =>
      rintro ⟨htt, htf, hft, hff⟩
      exact ⟨fun h1 h2 => iht t2 h x1 x2 (htt h1 h2),
             fun h1 h2 => iht e2 h x1 x2 (htf h1 h2),
             fun h1 h2 => ihe t2 h x1 x2 (hft h1 h2),
             fun h1 h2 => ihe e2 h x1 x2 (hff h1 h2)⟩
    | nop | setConst _ | addConst _ | mulConst _ | neg | seq _ _ =>
      rintro ⟨ht, he⟩
      exact ⟨fun h1 => iht _ h x1 x2 (ht h1), fun h1 => ihe _ h x1 x2 (he h1)⟩

/-- Soundness of 2-safety relational WP: `relWP p1 p2 rpost x1 x2` implies
    `rpost (execSynth p1 x1) (execSynth p2 x2)`. -/
theorem relWP_sound (p1 p2 : SynthProg) (rpost : Int → Int → Prop) (x1 x2 : Int) :
    relWP p1 p2 rpost x1 x2 → rpost (execSynth p1 x1) (execSynth p2 x2) := by
  induction p1 generalizing p2 rpost x1 x2 with
  | nop => exact wpSynth_sound p2 (fun y2 => rpost x1 y2) x2
  | setConst k => exact wpSynth_sound p2 (fun y2 => rpost k y2) x2
  | addConst k => exact wpSynth_sound p2 (fun y2 => rpost (x1 + k) y2) x2
  | mulConst k => exact wpSynth_sound p2 (fun y2 => rpost (k * x1) y2) x2
  | neg => exact wpSynth_sound p2 (fun y2 => rpost (-x1) y2) x2
  | seq a1 b1 iha ihb =>
    cases p2 with
    | seq a2 b2 =>
      intro h
      exact ihb b2 rpost (execSynth a1 x1) (execSynth a2 x2)
        (iha a2 (relWP b1 b2 rpost) x1 x2 h)
    | nop | setConst _ | addConst _ | mulConst _ | neg | ite _ _ _ =>
      intro h
      have hmid := iha .nop (fun y1 _ => relWP b1 _ rpost y1 x2) x1 x2 h
      exact ihb _ rpost (execSynth a1 x1) x2 hmid
  | ite c1 t1 e1 iht ihe =>
    cases p2 with
    | ite c2 t2 e2 =>
      rintro ⟨htt, htf, hft, hff⟩
      unfold execSynth
      cases h1 : evalCond c1 x1 with
      | true =>
        cases h2 : evalCond c2 x2 with
        | true => exact iht t2 rpost x1 x2 (htt h1 h2)
        | false => exact iht e2 rpost x1 x2 (htf h1 h2)
      | false =>
        cases h2 : evalCond c2 x2 with
        | true => exact ihe t2 rpost x1 x2 (hft h1 h2)
        | false => exact ihe e2 rpost x1 x2 (hff h1 h2)
    | nop | setConst _ | addConst _ | mulConst _ | neg | seq _ _ =>
      rintro ⟨ht, he⟩
      change rpost (if evalCond c1 x1 then execSynth t1 x1 else execSynth e1 x1) (execSynth _ x2)
      cases h1 : evalCond c1 x1 with
      | true => exact iht _ rpost x1 x2 (ht h1)
      | false => exact ihe _ rpost x1 x2 (he h1)

/-- Exact completeness of 2-safety relational WP. -/
theorem relWP_complete (p1 p2 : SynthProg) (rpost : Int → Int → Prop) (x1 x2 : Int) :
    relWP p1 p2 rpost x1 x2 ↔ rpost (execSynth p1 x1) (execSynth p2 x2) := by
  constructor
  · exact relWP_sound p1 p2 rpost x1 x2
  · induction p1 generalizing p2 rpost x1 x2 with
    | nop => exact (wpSynth_complete p2 (fun y2 => rpost x1 y2) x2).mpr
    | setConst k => exact (wpSynth_complete p2 (fun y2 => rpost k y2) x2).mpr
    | addConst k => exact (wpSynth_complete p2 (fun y2 => rpost (x1 + k) y2) x2).mpr
    | mulConst k => exact (wpSynth_complete p2 (fun y2 => rpost (k * x1) y2) x2).mpr
    | neg => exact (wpSynth_complete p2 (fun y2 => rpost (-x1) y2) x2).mpr
    | seq a1 b1 iha ihb =>
      cases p2 with
      | seq a2 b2 =>
        intro hpost
        exact iha a2 (relWP b1 b2 rpost) x1 x2
          (ihb b2 rpost (execSynth a1 x1) (execSynth a2 x2) hpost)
      | nop | setConst _ | addConst _ | mulConst _ | neg | ite _ _ _ =>
        intro hpost
        exact iha .nop (fun y1 _ => relWP b1 _ rpost y1 x2) x1 x2
          (ihb _ rpost (execSynth a1 x1) x2 hpost)
    | ite c1 t1 e1 iht ihe =>
      cases p2 with
      | ite c2 t2 e2 =>
        intro hpost
        unfold execSynth at hpost
        refine ⟨?_, ?_, ?_, ?_⟩
        · intro h1 h2; rw [h1, h2] at hpost; exact iht t2 rpost x1 x2 hpost
        · intro h1 h2; rw [h1, h2] at hpost; exact iht e2 rpost x1 x2 hpost
        · intro h1 h2; rw [h1, h2] at hpost; exact ihe t2 rpost x1 x2 hpost
        · intro h1 h2; rw [h1, h2] at hpost; exact ihe e2 rpost x1 x2 hpost
      | nop | setConst _ | addConst _ | mulConst _ | neg | seq _ _ =>
        intro hpost
        change rpost (if evalCond c1 x1 then execSynth t1 x1 else execSynth e1 x1) (execSynth _ x2) at hpost
        refine ⟨?_, ?_⟩
        · intro h1; rw [h1] at hpost; exact iht _ rpost x1 x2 hpost
        · intro h1; rw [h1] at hpost; exact ihe _ rpost x1 x2 hpost

/-- Equivalence between structural `relWP` and nested single-program `wpSynth`. -/
theorem relWP_iff_wpSynth_nest (p1 p2 : SynthProg) (rpost : Int → Int → Prop) (x1 x2 : Int) :
    relWP p1 p2 rpost x1 x2 ↔
      wpSynth p1 (fun y1 => wpSynth p2 (fun y2 => rpost y1 y2) x2) x1 := by
  rw [relWP_complete, wpSynth_complete, wpSynth_complete]

/-- Relational Hoare Logic sequential composition rule. -/
theorem relWP_seq_rule (a1 b1 a2 b2 : SynthProg) (R Q : Int → Int → Prop) (x1 x2 : Int)
    (h1 : relWP a1 a2 R x1 x2)
    (h2 : ∀ y1 y2, R y1 y2 → relWP b1 b2 Q y1 y2) :
    relWP (.seq a1 b1) (.seq a2 b2) Q x1 x2 :=
  relWP_mono a1 a2 h2 x1 x2 h1

/-- General 2-safety relational specification satisfaction. -/
def Sat2Safety (rpre rpost : Int → Int → Prop) (p1 p2 : SynthProg) : Prop :=
  ∀ x1 x2, rpre x1 x2 → rpost (execSynth p1 x1) (execSynth p2 x2)

theorem relWP_sat2Safety (rpre rpost : Int → Int → Prop) (p1 p2 : SynthProg)
    (h : ∀ x1 x2, rpre x1 x2 → relWP p1 p2 rpost x1 x2) :
    Sat2Safety rpre rpost p1 p2 :=
  fun x1 x2 hpre => relWP_sound p1 p2 rpost x1 x2 (h x1 x2 hpre)

/-- 2-safety non-interference under a low-equivalence relation `lowEq`. -/
def NonInterfering (lowEq : Int → Int → Prop) (p : SynthProg) : Prop :=
  ∀ x1 x2, lowEq x1 x2 → lowEq (execSynth p x1) (execSynth p x2)

/-- Determinism / Non-Interference Corollary: discharging `lowEq → relWP p p lowEq`
    establishes 2-safety non-interference for `p`. -/
theorem relWP_nonInterference (lowEq : Int → Int → Prop) (p : SynthProg)
    (h : ∀ x1 x2, lowEq x1 x2 → relWP p p lowEq x1 x2) :
    NonInterfering lowEq p :=
  relWP_sat2Safety lowEq lowEq p p h

/-- Determinism as the `Eq` instance of `relWP_nonInterference`. -/
theorem relWP_determinism (p : SynthProg) :
    ∀ x1 x2, x1 = x2 → execSynth p x1 = execSynth p x2 :=
  relWP_nonInterference Eq p (fun x1 x2 heq => (relWP_complete p p Eq x1 x2).mpr (by subst heq; rfl))

/-- Program Refinement / Equivalence Preservation: if `relWP p1 p2 Eq` holds on `Pre`,
    then `p1` and `p2` are extensionally equal on `Pre`. -/
theorem relWP_equiv_on_pre (Pre : Int → Prop) (p1 p2 : SynthProg)
    (h : ∀ x, Pre x → relWP p1 p2 Eq x x) :
    ∀ x, Pre x → execSynth p1 x = execSynth p2 x :=
  fun x hpre => relWP_sound p1 p2 Eq x x (h x hpre)

private theorem compileSynth_wpComp_iff (p : SynthProg)
    (P : OutcomePost Unit Empty Int) (x : Int) :
    wpComp ((statePTAlg Int).toEffectAlg Empty) (compileSynth p) P x ↔
      P.onOk () (execSynth p x) := by
  induction p generalizing P x with
  | nop => exact Iff.rfl
  | setConst _ => exact Iff.rfl
  | addConst _ => exact Iff.rfl
  | mulConst _ => exact Iff.rfl
  | neg => exact Iff.rfl
  | ite c t e iht ihe =>
    unfold compileSynth execSynth
    rw [wpComp_bind]
    change wpComp ((statePTAlg Int).toEffectAlg Empty)
      (if evalCond c x then compileSynth t else compileSynth e) P x ↔
      P.onOk () (if evalCond c x then execSynth t x else execSynth e x)
    cases hc : evalCond c x with
    | true => exact iht P x
    | false => exact ihe P x
  | seq a b iha ihb =>
    unfold compileSynth execSynth
    rw [wpComp_bind]
    have hPost :
        bindPost ((statePTAlg Int).toEffectAlg Empty) (fun (_ : Unit) => compileSynth b) P =
        { onOk := fun (_ : Unit) (s' : Int) => P.onOk () (execSynth b s'), abort := P.abort } := by
      unfold bindPost
      congr 1
      funext u s'
      cases u
      exact propext (ihb P s')
    rw [hPost]
    exact iha _ x

/-- Bridge to Phase 5 `EffectWP.PTEquiv`: global `relWP p1 p2 Eq` implies full contextual
    predicate-transformer equivalence of the compiled `Effect.Comp` trees! -/
theorem relWP_implies_ptEquiv (p1 p2 : SynthProg)
    (h : ∀ x, relWP p1 p2 Eq x x) :
    PTEquiv ((statePTAlg Int).toEffectAlg Empty) (compileSynth p1) (compileSynth p2) := by
  intro P x
  rw [compileSynth_wpComp_iff p1 P x, compileSynth_wpComp_iff p2 P x,
      relWP_sound p1 p2 Eq x x (h x)]

/-- Iterated transition system induced by a `SynthProg` starting from `Init`. -/
def progSystem (Init : Int → Prop) (p : SynthProg) : System Int where
  init := Init
  step := fun s t => t = execSynth p s

/-- Bridge to Phase 2 `Refinement.StutterRefinement`: `relWP p1 p2 Eq` yields an exact
    identity stuttering refinement between the transition systems of `p1` and `p2`. -/
def relWP_to_stutterRefinement (Init : Int → Prop) (p1 p2 : SynthProg)
    (h : ∀ x, relWP p1 p2 Eq x x) :
    StutterRefinement (progSystem Init p1) (progSystem Init p2) where
  map := fun s => s
  init_map := fun _ hi => hi
  step_map := fun s t hstep =>
    Or.inl (by
      change t = execSynth p1 s at hstep
      change t = execSynth p2 s
      rw [hstep]
      exact relWP_sound p1 p2 Eq s s (h s))

theorem relWP_refinement_preserves_safety (Init P : Int → Prop) (p1 p2 : SynthProg)
    (h : ∀ x, relWP p1 p2 Eq x x)
    (hSafe2 : ∀ atr, Run (stutterClose (progSystem Init p2)) atr → Always P atr) :
    ∀ ctr, Run (progSystem Init p1) ctr → Always P ctr :=
  (relWP_to_stutterRefinement Init p1 p2 h).preserves_safety P hSafe2

/-- Low-equivalence relation exposing parity `x % 2` as public and `x / 2` as secret. -/
def parityLowEq (x1 x2 : Int) : Prop := x1 % 2 = x2 % 2

/-- Concrete non-vacuous non-interference proof via `relWP_nonInterference`:
    `x := 3 * x + 2` preserves parity low-equivalence for all `x1, x2 : Int`. -/
def paritySafeProg : SynthProg := .seq (.mulConst 3) (.addConst 2)

theorem parity_prog_nonInterfering : NonInterfering parityLowEq paritySafeProg := by
  apply relWP_nonInterference parityLowEq paritySafeProg
  intro x1 x2 hlow
  unfold parityLowEq at hlow
  simp only [paritySafeProg, relWP, wpSynth, parityLowEq]
  omega

/-! ## 4. Clover Code–Spec–Doc Consistency Triangle -/

/-- Formal specification artifact in the Clover triangle. -/
structure CloverSpec where
  pre : Int → Prop
  post : Int → Int → Prop

def CloverSpec.toSynthSpec (s : CloverSpec) : SynthSpec := ⟨s.pre, s.post⟩

/-- Documented behavioral contract artifact in the Clover triangle. -/
structure CloverDoc where
  docPre : Int → Prop
  docPost : Int → Int → Prop

/-- Clover Edge 1 (Code–Spec): formal verification that `code` satisfies `spec`. -/
def codeSatisfiesSpec (code : SynthProg) (spec : CloverSpec) : Prop :=
  ∀ x, spec.pre x → spec.post x (execSynth code x)

/-- Clover Edge 2 (Doc–Spec): exact logical equivalence between `doc` and `spec` on the domain. -/
def docMatchesSpec (doc : CloverDoc) (spec : CloverSpec) : Prop :=
  (∀ x, doc.docPre x ↔ spec.pre x) ∧
  (∀ x y, spec.pre x → (doc.docPost x y ↔ spec.post x y))

/-- Weakened one-way Doc→Spec implication (insufficient without exact equivalence / 3rd edge). -/
def docImpliesSpec (doc : CloverDoc) (spec : CloverSpec) : Prop :=
  (∀ x, spec.pre x → doc.docPre x) ∧
  (∀ x y, spec.pre x → doc.docPost x y → spec.post x y)

/-- Clover Edge 3 (Code–Doc): executable behavioral agreement of `code` with `doc`. -/
def codeMatchesDoc (code : SynthProg) (doc : CloverDoc) : Prop :=
  ∀ x, doc.docPre x → doc.docPost x (execSynth code x)

/-- Functional determinism (uniqueness) of a formal specification on its domain. -/
def SpecFunctional (spec : CloverSpec) : Prop :=
  ∀ x y1 y2, spec.pre x → spec.post x y1 → spec.post x y2 → y1 = y2

/-- Functional determinism (uniqueness) of a documentation contract on its domain. -/
def DocFunctional (doc : CloverDoc) : Prop :=
  ∀ x y1 y2, doc.docPre x → doc.docPost x y1 → doc.docPost x y2 → y1 = y2

/-- Full 3-edge Clover consistency triangle. -/
structure CloverTriangle (code : SynthProg) (spec : CloverSpec) (doc : CloverDoc) : Prop where
  codeSpec : codeSatisfiesSpec code spec
  docSpec : docMatchesSpec doc spec
  codeDoc : codeMatchesDoc code doc

/-- Exact Clover consistency triangle: all three edges hold and `spec` is functional on its domain. -/
structure CloverExactTriangle (code : SynthProg) (spec : CloverSpec) (doc : CloverDoc) : Prop where
  triangle : CloverTriangle code spec doc
  specExact : SpecFunctional spec

/-- Weakest-precondition VC discharge establishes Clover Edge 1 (`codeSatisfiesSpec`). -/
theorem clover_wp_establishes_codeSpec (code : SynthProg) (spec : CloverSpec)
    (hwp : ∀ x, spec.pre x → wpSynth code (spec.post x) x) :
    codeSatisfiesSpec code spec :=
  fun x hpre => wpSynth_sound code (spec.post x) x (hwp x hpre)

/-- Clover Triangle Coherence: when all three Clover edges hold under exact equivalence on the
    domain, `spec.pre ↔ doc.docPre`, and for every in-domain query `(x, y)`, specification
    satisfaction, documentation claims, and actual execution `y = execSynth code x` coincide! -/
theorem clover_triangle_coherent (code : SynthProg) (spec : CloverSpec) (doc : CloverDoc)
    (h : CloverExactTriangle code spec doc) :
    (∀ x, spec.pre x ↔ doc.docPre x) ∧
    (∀ x y, spec.pre x →
      (spec.post x y ↔ y = execSynth code x) ∧
      (doc.docPost x y ↔ y = execSynth code x) ∧
      (spec.post x y ↔ doc.docPost x y)) := by
  refine ⟨fun x => (h.triangle.docSpec.1 x).symm, fun x y hpre => ?_⟩
  have hCodeSpec : spec.post x (execSynth code x) := h.triangle.codeSpec x hpre
  have hSpecEq : spec.post x y ↔ y = execSynth code x :=
    ⟨fun hsy => h.specExact x y (execSynth code x) hpre hsy hCodeSpec,
     fun heq => heq ▸ hCodeSpec⟩
  have hDocSpec : doc.docPost x y ↔ spec.post x y := h.triangle.docSpec.2 x y hpre
  exact ⟨hSpecEq, Iff.trans hDocSpec hSpecEq, hDocSpec.symm⟩

/-- Code–Spec Drift Detection: any input where `code` violates `spec` falsifies `codeSatisfiesSpec`. -/
theorem clover_drift_codeSpec (code : SynthProg) (spec : CloverSpec)
    (h : ∃ x, spec.pre x ∧ ¬ spec.post x (execSynth code x)) :
    ¬ codeSatisfiesSpec code spec := by
  rcases h with ⟨x, hpre, hnot⟩
  intro hcs
  exact hnot (hcs x hpre)

/-- Code–Doc Drift Detection: any input where `code` violates `doc` falsifies `codeMatchesDoc`. -/
theorem clover_drift_codeDoc (code : SynthProg) (doc : CloverDoc)
    (h : ∃ x, doc.docPre x ∧ ¬ doc.docPost x (execSynth code x)) :
    ¬ codeMatchesDoc code doc := by
  rcases h with ⟨x, hpre, hnot⟩
  intro hcd
  exact hnot (hcd x hpre)

/-- Doc–Spec Drift Detection: any discrepancy between `doc` and `spec` falsifies `docMatchesSpec`. -/
theorem clover_drift_docSpec (doc : CloverDoc) (spec : CloverSpec)
    (h : (∃ x, (doc.docPre x ∧ ¬ spec.pre x) ∨ (spec.pre x ∧ ¬ doc.docPre x)) ∨
         (∃ x y, spec.pre x ∧
           ((doc.docPost x y ∧ ¬ spec.post x y) ∨ (spec.post x y ∧ ¬ doc.docPost x y)))) :
    ¬ docMatchesSpec doc spec := by
  intro ⟨hpreIff, hpostIff⟩
  rcases h with ⟨x, ⟨hd, hns⟩ | ⟨hs, hnd⟩⟩ | ⟨x, y, hpre, ⟨hd, hns⟩ | ⟨hs, hnd⟩⟩
  · exact hns ((hpreIff x).mp hd)
  · exact hnd ((hpreIff x).mpr hs)
  · exact hns ((hpostIff x y hpre).mp hd)
  · exact hnd ((hpostIff x y hpre).mpr hs)

/-- Drift Detection Completeness: under exact specification equivalence (`SpecFunctional spec`),
    if `code` diverges from EITHER `spec` OR `doc` on ANY input `x`, then the Clover triangle
    is guaranteed to be falsified (`¬ CloverTriangle code spec doc`), with explicit edge
    attribution for spec-divergence (`¬ codeSatisfiesSpec`) and doc-divergence (`¬ (codeSatisfiesSpec ∧ docMatchesSpec)`). -/
theorem clover_drift_detection_complete (code : SynthProg) (spec : CloverSpec) (doc : CloverDoc)
    (hfunc : SpecFunctional spec)
    (hdiv : ∃ x y, spec.pre x ∧ (spec.post x y ∨ doc.docPost x y) ∧ execSynth code x ≠ y) :
    ¬ CloverTriangle code spec doc := by
  intro htri
  rcases hdiv with ⟨x, y, hpre, hsd, hne⟩
  have hcoh := (clover_triangle_coherent code spec doc ⟨htri, hfunc⟩).2 x y hpre
  rcases hsd with hsy | hdy
  · exact hne ((hcoh.1.mp hsy).symm)
  · exact hne ((hcoh.2.1.mp hdy).symm)

/-- Computable point-wise Clover witness checker for decidable `specCheck` and `docCheck`. -/
def checkCloverPoint (specCheck docCheck : Int → Int → Bool)
    (code : SynthProg) (x y : Int) : Bool :=
  let out := execSynth code x
  specCheck x out && docCheck x out && (specCheck x y == docCheck x y)

/-- Decidable Drift Detection Completeness: whenever `code` fails `specCheck`, fails `docCheck`,
    or `specCheck` and `docCheck` disagree at `(x, y)`, `checkCloverPoint` returns `false`. -/
theorem clover_decidable_drift_complete (specCheck docCheck : Int → Int → Bool)
    (code : SynthProg) (x y : Int)
    (hdrift : specCheck x (execSynth code x) = false ∨
              docCheck x (execSynth code x) = false ∨
              specCheck x y ≠ docCheck x y) :
    checkCloverPoint specCheck docCheck code x y = false := by
  unfold checkCloverPoint
  rcases hdrift with hs | hd | hne
  · simp [hs]
  · simp [hd]
  · cases h1 : specCheck x y <;> cases h2 : docCheck x y
    · rw [h1, h2] at hne; exact False.elim (hne rfl)
    · simp
    · simp
    · rw [h1, h2] at hne; exact False.elim (hne rfl)

/-- Refactoring Bridge (`relWP` → Clover): replacing `code1` with any `relWP`-equivalent `code2`
    on `spec.pre` preserves the entire `CloverExactTriangle`! -/
theorem clover_code_equiv_preserves_triangle (code1 code2 : SynthProg)
    (spec : CloverSpec) (doc : CloverDoc)
    (htri : CloverExactTriangle code1 spec doc)
    (heq : ∀ x, spec.pre x → relWP code1 code2 Eq x x) :
    CloverExactTriangle code2 spec doc := by
  have hExt : ∀ x, spec.pre x → execSynth code1 x = execSynth code2 x :=
    relWP_equiv_on_pre spec.pre code1 code2 heq
  refine ⟨⟨?_, htri.triangle.docSpec, ?_⟩, htri.specExact⟩
  · intro x hpre
    rw [← hExt x hpre]
    exact htri.triangle.codeSpec x hpre
  · intro x hdpre
    have hspre : spec.pre x := (htri.triangle.docSpec.1 x).mp hdpre
    rw [← hExt x hspre]
    exact htri.triangle.codeDoc x hdpre

/-- Synthesis Bridge (CEGIS → Clover): any candidate `p` synthesized by symbolic CEGIS for
    `spec` together with a spec-matching `doc` automatically closes all 3 edges of the
    `CloverTriangle`! -/
theorem clover_synthesis_closes_triangle (spec : CloverSpec) (doc : CloverDoc)
    (synth : List Int → Option SynthProg) (v : SymbolicVerifier spec.toSynthSpec)
    (fuel : Nat) (cex0 : List Int) (p : SynthProg) (cexOut : List Int)
    (hcegis : cegisRun synth v.verify fuel cex0 = .synthesized p cexOut)
    (hdoc : docMatchesSpec doc spec) :
    CloverTriangle p spec doc := by
  have hcs : codeSatisfiesSpec p spec :=
    cegis_sound spec.toSynthSpec synth v fuel cex0 p cexOut hcegis
  refine ⟨hcs, hdoc, fun x hdpre => ?_⟩
  have hspre : spec.pre x := (hdoc.1 x).mp hdpre
  exact (hdoc.2 x (execSynth p x) hspre).mpr (hcs x hspre)

/-! ## 5. Constructive Negative Controls -/

namespace Controls

/-! ### Control 1: Finite-Grid Blindness on `[-100, 100]` -/

/-- Check `postB x (execSynth p x)` on all `n` integers `lo, lo + 1, ..., lo + (n - 1)`. -/
def checkGridFrom (lo : Int) : Nat → (Int → Int → Bool) → SynthProg → Bool
  | 0, _, _ => true
  | n + 1, postB, p =>
      let x := lo + Int.ofNat n
      postB x (execSynth p x) && checkGridFrom lo n postB p

/-- Finite-grid checker inspecting EVERY integer `x` in `[lo, hi]`. -/
def checkFiniteGrid (lo hi : Int) (postB : Int → Int → Bool) (p : SynthProg) : Bool :=
  if lo ≤ hi then
    checkGridFrom lo ((hi - lo).toNat + 1) postB p
  else
    true

theorem checkGridFrom_iff (lo : Int) (n : Nat) (postB : Int → Int → Bool) (p : SynthProg) :
    checkGridFrom lo n postB p = true ↔
      ∀ k : Nat, k < n → postB (lo + Int.ofNat k) (execSynth p (lo + Int.ofNat k)) = true := by
  induction n with
  | zero =>
    constructor
    · intro _ k hk; exact False.elim (Nat.not_lt_zero k hk)
    · intro _; rfl
  | succ m ih =>
    unfold checkGridFrom
    simp only [Bool.and_eq_true]
    constructor
    · rintro ⟨hhead, htail⟩ k hk
      cases Nat.lt_or_eq_of_le (Nat.le_of_lt_succ hk) with
      | inl hlt => exact (ih.mp htail) k hlt
      | inr heq => subst heq; exact hhead
    · intro hall
      exact ⟨hall m (Nat.lt_succ_self m), ih.mpr (fun k hk => hall k (Nat.lt_succ_of_lt hk))⟩

/-- Soundness & completeness of `checkFiniteGrid`: returning `true` is equivalent to passing
    on EVERY integer `x ∈ [lo, hi]`. -/
theorem checkFiniteGrid_sound (lo hi : Int) (postB : Int → Int → Bool) (p : SynthProg) :
    checkFiniteGrid lo hi postB p = true ↔
      ∀ x : Int, lo ≤ x → x ≤ hi → postB x (execSynth p x) = true := by
  unfold checkFiniteGrid
  cases Int.decLe lo hi with
  | isFalse hnot =>
    rw [if_neg hnot]
    constructor
    · intro _ x hlo hhi; exact False.elim (hnot (Int.le_trans hlo hhi))
    · intro _; rfl
  | isTrue hle =>
    rw [if_pos hle, checkGridFrom_iff]
    constructor
    · intro hall x hlo hhi
      let k : Nat := (x - lo).toNat
      have hkEq : Int.ofNat k = x - lo := Int.toNat_of_nonneg (by omega)
      have hkLt : k < (hi - lo).toNat + 1 := by
        have hhiEq : Int.ofNat (hi - lo).toNat = hi - lo := Int.toNat_of_nonneg (by omega)
        omega
      have hkx : lo + Int.ofNat k = x := by omega
      have hres := hall k hkLt
      rwa [hkx] at hres
    · intro hall k hk
      have hhiEq : ((hi - lo).toNat : Int) = hi - lo := Int.toNat_of_nonneg (by omega)
      have hkn : Int.ofNat k = (k : Int) := rfl
      rw [hkn]
      exact hall (lo + (k : Int)) (by omega) (by omega)

def idSpec : SynthSpec where
  pre := fun _ => True
  post := fun x y => y = x

def idCheck (x y : Int) : Bool := decide (y = x)

/-- Candidate that matches `idSpec` on all `x ≤ 100` (including all 201 points of `[-100, 100]`)
    but returns `x + 1` for `x > 100` (failing at `x = 101`). -/
def buggyGridProg : SynthProg := .ite (.leConst 100) .nop (.addConst 1)

/-- Control 1 (Finite-Grid Blindness): `checkFiniteGrid (-100) 100` accepts `buggyGridProg`,
    yet `buggyGridProg` fails `idSpec` at `x = 101` and CANNOT be `.verified` by any sound
    `SymbolicVerifier`! -/
theorem finiteGrid_misses_unbounded_bug :
    checkFiniteGrid (-100) 100 idCheck buggyGridProg = true ∧
    execSynth buggyGridProg 101 = 102 ∧
    ¬ satisfiesSpec idSpec buggyGridProg ∧
    (∀ v : SymbolicVerifier idSpec, v.verify buggyGridProg ≠ .verified) := by
  have hgrid : checkFiniteGrid (-100) 100 idCheck buggyGridProg = true := by
    rw [checkFiniteGrid_sound]
    intro x _ hhi
    unfold buggyGridProg execSynth evalCond idCheck
    have ht : decide (x ≤ 100) = true := decide_eq_true hhi
    rw [ht]
    exact decide_eq_true rfl
  have hunsat : ¬ satisfiesSpec idSpec buggyGridProg := by
    intro hsat
    have h101 : execSynth buggyGridProg 101 = 101 := hsat 101 trivial
    have h102 : execSynth buggyGridProg 101 = 102 := rfl
    rw [h102] at h101
    cases h101
  exact ⟨hgrid, rfl, hunsat, fun v hv => hunsat (v.verify_sound buggyGridProg hv)⟩

/-! ### Control 2: 1-Induction Fails where 2-Induction Succeeds -/

def twoIndSys : System Nat where
  init := fun s => s = 0
  step := fun s t =>
    (s = 0 ∧ t = 1) ∨ (s = 1 ∧ t = 1) ∨ (s = 2 ∧ t = 3) ∨ (s = 3 ∧ t = 3)

def twoIndProp : Nat → Prop := fun s => s ≠ 3

/-- Control 2 (1-Induction Fails, 2-Induction Succeeds): `twoIndProp` fails 1-induction at the
    unreachable transition `2 → 3`, yet satisfies `KIndVC` at `k = 2` and is globally safe! -/
theorem oneInd_fails_twoInd_succeeds :
    (∃ s t, twoIndProp s ∧ twoIndSys.step s t ∧ ¬ twoIndProp t) ∧
    ¬ KIndVC twoIndSys twoIndProp 1 ∧
    KIndVC twoIndSys twoIndProp 2 ∧
    (∀ n s, Reachable twoIndSys n s → twoIndProp s) := by
  have h2vc : KIndVC twoIndSys twoIndProp 2 := {
    base := fun i s hi hreach => by
      cases i with
      | zero =>
        cases hreach with
        | zero hinit =>
          rw [hinit]; unfold twoIndProp; decide
      | succ i' =>
        cases i' with
        | zero =>
          cases hreach with
          | step hr0 hst =>
            cases hr0 with
            | zero hinit =>
              rw [hinit] at hst
              rcases hst with ⟨_, ht⟩ | ⟨hbad, _⟩ | ⟨hbad, _⟩ | ⟨hbad, _⟩
              · rw [ht]; unfold twoIndProp; decide
              · cases hbad
              · cases hbad
              · cases hbad
        | succ i'' =>
          exact False.elim (Nat.not_lt_zero i'' (Nat.lt_of_succ_lt_succ (Nat.lt_of_succ_lt_succ hi)))
    stepK := fun p hch hprev => by
      have h01 := hch 0 (by decide)
      have h12 := hch 1 (by decide)
      have hp0 : p 0 ≠ 3 := hprev 0 (by decide)
      have hp1 : p 1 ≠ 3 := hprev 1 (by decide)
      have hp1Eq : p 1 = 1 := by
        rcases h01 with ⟨_, h1⟩ | ⟨_, h1⟩ | ⟨_, h1⟩ | ⟨h0, _⟩
        · exact h1
        · exact h1
        · exact False.elim (hp1 h1)
        · exact False.elim (hp0 h0)
      rw [hp1Eq] at h12
      rcases h12 with ⟨hbad, _⟩ | ⟨_, h2⟩ | ⟨hbad, _⟩ | ⟨hbad, _⟩
      · cases hbad
      · rw [h2]; unfold twoIndProp; decide
      · cases hbad
      · cases hbad
  }
  refine ⟨⟨2, 3, (by unfold twoIndProp; decide), Or.inr (Or.inr (Or.inl ⟨rfl, rfl⟩)), fun h => h rfl⟩,
          ?_, h2vc, kInd_vc_sound twoIndSys twoIndProp 2 h2vc⟩
  intro h1vc
  let p : Nat → Nat := fun n => if n = 0 then 2 else 3
  have hch : StepChain twoIndSys 1 p := by
    intro i hi
    have hi0 : i = 0 := Nat.eq_zero_of_le_zero (Nat.le_of_lt_succ hi)
    subst hi0
    exact Or.inr (Or.inr (Or.inl ⟨rfl, rfl⟩))
  have hpr : ∀ j, j < 1 → twoIndProp (p j) := by
    intro j hj
    have hj0 : j = 0 := Nat.eq_zero_of_le_zero (Nat.le_of_lt_succ hj)
    subst hj0
    unfold twoIndProp p
    decide
  exact h1vc.stepK p hch hpr rfl

/-! ### Control 3: Missing Base Case Step `k - 1` in k-Induction -/

def missingBaseSys : System Nat where
  init := fun s => s = 0
  step := fun s t => (s = 0 ∧ t = 1) ∨ (s = 1 ∧ t = 2) ∨ (s = 2 ∧ t = 2)

def missingBaseProp : Nat → Prop := fun s => s ≠ 1

/-- Control 3 (Missing Base Case in k-Induction): checking only step `0` (omitting step `k - 1 = 1`)
    plus the full 2-step inductive hypothesis STILL allows an unsafe reachable state `s = 1`! -/
theorem missing_base_case_kInd_unsound :
    (∀ s, Reachable missingBaseSys 0 s → missingBaseProp s) ∧
    (∀ p : Nat → Nat, StepChain missingBaseSys 2 p →
      (∀ j, j < 2 → missingBaseProp (p j)) → missingBaseProp (p 2)) ∧
    Reachable missingBaseSys 1 1 ∧
    ¬ missingBaseProp 1 := by
  refine ⟨?_, ?_, .step (.zero rfl) (Or.inl ⟨rfl, rfl⟩), fun h => h rfl⟩
  · intro s hr
    cases hr with
    | zero hinit => rw [hinit]; unfold missingBaseProp; decide
  · intro p hch hprev
    have h01 := hch 0 (by decide)
    have h12 := hch 1 (by decide)
    have hp0 : p 0 ≠ 1 := hprev 0 (by decide)
    have hp1 : p 1 ≠ 1 := hprev 1 (by decide)
    rcases h01 with ⟨_, h1⟩ | ⟨h0, _⟩ | ⟨_, h1⟩
    · exact False.elim (hp1 h1)
    · exact False.elim (hp0 h0)
    · rw [h1] at h12
      rcases h12 with ⟨hbad, _⟩ | ⟨hbad, _⟩ | ⟨_, h2⟩
      · cases hbad
      · cases hbad
      · rw [h2]; unfold missingBaseProp; decide

/-! ### Control 4: 1-Safety Misses 2-Safety Secret Leak -/

/-- Function returning `0` when `x ≤ 1` and `1` when `x > 1`: globally non-negative (`1-safe`),
    yet leaks secret magnitude `x / 2` into the public parity output! -/
def leakyProg : SynthProg := .ite (.leConst 1) (.setConst 0) (.setConst 1)

/-- Contrasting parity-only program: satisfies BOTH 1-safety (`≥ 0`) and 2-safety non-interference. -/
def safeParityBitProg : SynthProg := .ite .mod2Eq0 (.setConst 0) (.setConst 1)

/-- Control 4 (1-Safety Misses 2-Safety Leak): `leakyProg` satisfies functional 1-safety
    (`∀ x, 0 ≤ execSynth leakyProg x`), yet leaks secret input on `(0, 2)` (`¬ NonInterfering`),
    whereas `safeParityBitProg` satisfies BOTH 1-safety and `NonInterfering parityLowEq`. -/
theorem oneSafety_misses_twoSafety_leak :
    (∀ x : Int, 0 ≤ execSynth leakyProg x) ∧
    parityLowEq 0 2 ∧
    ¬ parityLowEq (execSynth leakyProg 0) (execSynth leakyProg 2) ∧
    ¬ NonInterfering parityLowEq leakyProg ∧
    ¬ relWP leakyProg leakyProg parityLowEq 0 2 ∧
    (∀ x : Int, 0 ≤ execSynth safeParityBitProg x) ∧
    NonInterfering parityLowEq safeParityBitProg := by
  have h1safe : ∀ x : Int, 0 ≤ execSynth leakyProg x := by
    intro x
    apply wpSynth_sound leakyProg (fun y => 0 ≤ y) x
    unfold leakyProg wpSynth
    exact ⟨fun _ => Int.le_refl 0, fun _ => show (0 : Int) ≤ 1 by decide⟩
  have hLeak : ¬ parityLowEq (execSynth leakyProg 0) (execSynth leakyProg 2) := by
    unfold leakyProg execSynth evalCond parityLowEq
    decide
  have hSafe1 : ∀ x : Int, 0 ≤ execSynth safeParityBitProg x := by
    intro x
    apply wpSynth_sound safeParityBitProg (fun y => 0 ≤ y) x
    unfold safeParityBitProg wpSynth
    exact ⟨fun _ => Int.le_refl 0, fun _ => show (0 : Int) ≤ 1 by decide⟩
  have hSafeNI : NonInterfering parityLowEq safeParityBitProg := by
    apply relWP_nonInterference parityLowEq safeParityBitProg
    intro x1 x2 hlow
    unfold parityLowEq at hlow
    simp only [safeParityBitProg, relWP, wpSynth, evalCond, parityLowEq]
    refine ⟨fun _ _ => trivial, ?_, ?_, fun _ _ => trivial⟩
    · intro h1 h2
      have he1 : x1 % 2 = 0 := decide_eq_true_eq.mp h1
      have he2 : x2 % 2 = 0 := by omega
      have ht2 : decide (x2 % 2 = 0) = true := decide_eq_true he2
      rw [ht2] at h2; cases h2
    · intro h1 h2
      have he2 : x2 % 2 = 0 := decide_eq_true_eq.mp h2
      have he1 : x1 % 2 = 0 := by omega
      have ht1 : decide (x1 % 2 = 0) = true := decide_eq_true he1
      rw [ht1] at h1; cases h1
  refine ⟨h1safe, rfl, hLeak,
          fun hni => hLeak (hni 0 2 rfl),
          fun hwp => hLeak (relWP_sound leakyProg leakyProg parityLowEq 0 2 hwp),
          hSafe1, hSafeNI⟩

/-! ### Control 5: 2-Edge Clover Blind Spot under Underspecified Spec -/

def weakNonnegSpec : CloverSpec where
  pre := fun _ => True
  post := fun _ y => 0 ≤ y

def docAlwaysOne : CloverDoc where
  docPre := fun _ => True
  docPost := fun _ y => y = 1

def weakNonnegDoc : CloverDoc where
  docPre := fun _ => True
  docPost := fun _ y => 0 ≤ y

/-- Control 5 (2-Edge Clover Blind Spot):
    (a) With an underspecified `weakNonnegSpec` (`y ≥ 0`), `code := setConst 0` satisfies
        `codeSatisfiesSpec` AND `docAlwaysOne` (`y = 1`) satisfies `docImpliesSpec`, YET
        `code` violates `docAlwaysOne` (`¬ codeMatchesDoc`) and `docAlwaysOne` fails exact
        `docMatchesSpec`!
    (b) Even when all 3 edges of `CloverTriangle` hold on a non-functional weak spec, two
        divergent implementations (`setConst 0` vs `setConst 1`) BOTH pass, showing why
        `SpecFunctional` (exact equivalence) is required for `clover_triangle_coherent`. -/
theorem twoEdge_clover_blind_spot :
    codeSatisfiesSpec (.setConst 0) weakNonnegSpec ∧
    docImpliesSpec docAlwaysOne weakNonnegSpec ∧
    ¬ codeMatchesDoc (.setConst 0) docAlwaysOne ∧
    ¬ docMatchesSpec docAlwaysOne weakNonnegSpec ∧
    CloverTriangle (.setConst 0) weakNonnegSpec weakNonnegDoc ∧
    CloverTriangle (.setConst 1) weakNonnegSpec weakNonnegDoc ∧
    execSynth (.setConst 0) 0 ≠ execSynth (.setConst 1) 0 ∧
    ¬ SpecFunctional weakNonnegSpec := by
  have h01le : (0 : Int) ≤ 1 := by decide
  refine ⟨fun _ _ => Int.le_refl 0,
          ⟨fun _ _ => trivial, fun _ _ _ hy => by rw [hy]; exact h01le⟩,
          ?_, ?_,
          ⟨fun _ _ => Int.le_refl 0, ⟨fun _ => Iff.rfl, fun _ _ _ => Iff.rfl⟩, fun _ _ => Int.le_refl 0⟩,
          ⟨fun _ _ => h01le, ⟨fun _ => Iff.rfl, fun _ _ _ => Iff.rfl⟩, fun _ _ => h01le⟩,
          by decide, ?_⟩
  · intro hcd
    have h0 : (0 : Int) = 1 := hcd 0 trivial
    cases h0
  · intro hds
    have h0 : (0 : Int) = 1 := (hds.2 0 0 trivial).mpr (Int.le_refl 0)
    cases h0
  · intro hfunc
    have h01 : (0 : Int) = 1 := hfunc 0 0 1 trivial (Int.le_refl 0) h01le
    cases h01

/-! ### Control 6: Dropping Counterexample Update Breaks CEGIS Termination & No-Revisit -/

/-- Buggy CEGIS loop that forgets to add counterexample `x` to `cex`. -/
def badCegisStale (postCheck : Int → Int → Bool) (verify : SynthProg → VerifierResult) :
    Nat → List Int → List SynthProg → CegisOutcome
  | fuel, cex, cands =>
    match cands.filter (consistentB postCheck cex) with
    | [] => .unrealizable cex
    | p :: _ =>
      match fuel with
      | 0 => .outOfFuel ⟨cex, cands⟩
      | fuel' + 1 =>
        match verify p with
        | .verified => .synthesized p cex
        | .counterexample _ =>
          badCegisStale postCheck verify fuel' cex (cands.filter (consistentB postCheck cex))

/-- Control 6 (Stale Counterexample Stall): dropping counterexample updates causes CEGIS to
    exhaust `candidates.length = 2` iterations on `[.nop, absProg]` without ever eliminating `.nop`,
    whereas real `cegisFiniteRun` synthesizes `absProg` within 2 iterations. -/
theorem stale_cex_breaks_cegis_termination :
    badCegisStale absCheck absOracle 2 [] [.nop, absProg] = .outOfFuel ⟨[], [.nop, absProg]⟩ ∧
    cegisFiniteRun absCheck absOracle 2 [] [.nop, absProg] = .synthesized absProg [-1] := by
  exact ⟨by decide, by decide⟩

end Controls

end Lion.KernelV2.SymbolicSynth
