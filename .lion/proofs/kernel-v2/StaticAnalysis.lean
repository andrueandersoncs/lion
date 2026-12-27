import Core
import Fiber
import Effect
import CanonicalData
import CalmZSet

/- KERNEL.W4 (StaticAnalysis).
   Formalizes Workstream W4 (`T-04`, `P-01`, `P-02`, `P-04`, `S-06`):
   1. Static Capability / Effect-Tier Analysis (`staticCheckCaps`, `inferEffects`,
      principal effect characterization, handler discharge without capability escalation,
      and direct bridges to `Effect.Comp` / `Effect.runLinear` and `Fiber.restrict`).
   2. One-Shot Linear `resume` Checking (`resumeCount`, `checkHandlersLinear`,
      `checkOneShotResume`) with sequential sum (`let`/`binOp`), branch `max` (`if`),
      and inner-handler shadowing, proved sound against operational `ResumeToken`
      (`available | consumed`) semantics (`doubleResume`-freedom and ≤ 1 dynamic use).
   3. Structural Subtyping (`schemaIncludes`) & Refinement Schemas (`{v : RSchema | phi(v)}`)
      over closed/open records, arrays, unions, and decidable refinement predicates,
      proving reflexivity, transitivity, soundness (`schemaIncludes_sound`), and
      refinement strengthening (`refine_strengthening_sound`), plus a bridge to
      `CanonicalData.QRat` exact rational intervals.
   4. Datafun-Style Static CALM Monotonicity Typing (`Polarity := const | mono | anti | nonmono`)
      over relational queries (`constSet`, `rel`, `recVar`, `union`, `posJoin`, `filter`,
      `neg`, `aggCount`, `lfp`) with Z-set denotation, proving `staticMono_sound` and
      bridging directly to `CalmZSet.calm_monotone_confluent`.
   5. Seven constructive negative controls proving flawed shortcuts fail on concrete witnesses.

   Zero sorry, zero custom axioms, zero Classical.choice, zero warnings. -/
namespace Lion.KernelV2.StaticAnalysis

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.CanonicalData
open Lion.KernelV2.CalmZSet

/-! ## 0. Constructive Decidable Helpers (Zero `Classical.choice`) -/

def strEqB (a b : String) : Bool :=
  match String.decEq a b with
  | isTrue _ => true
  | isFalse _ => false

theorem strEqB_refl (a : String) : strEqB a a = true := by
  unfold strEqB
  cases h : String.decEq a a with
  | isTrue _ => rfl
  | isFalse hne => exact absurd rfl hne

theorem strEqB_eq_true_iff (a b : String) : strEqB a b = true ↔ a = b := by
  unfold strEqB
  cases String.decEq a b with
  | isTrue heq => exact ⟨fun _ => heq, fun _ => rfl⟩
  | isFalse hne => exact ⟨fun hf => Bool.noConfusion hf, fun heq => absurd heq hne⟩

theorem natBeq_refl (a : Nat) : Nat.beq a a = true := by
  induction a with
  | zero => rfl
  | succ _ ih => exact ih

theorem natBeq_eq_true_iff (a b : Nat) : Nat.beq a b = true ↔ a = b := by
  induction a generalizing b with
  | zero =>
    cases b with
    | zero => exact ⟨fun _ => rfl, fun _ => rfl⟩
    | succ _ => exact ⟨fun h => Bool.noConfusion h, fun h => Nat.noConfusion h⟩
  | succ _ ih =>
    cases b with
    | zero => exact ⟨fun h => Bool.noConfusion h, fun h => Nat.noConfusion h⟩
    | succ m =>
      constructor
      · intro h; exact congrArg Nat.succ ((ih m).mp h)
      · intro h; exact (ih m).mpr (Nat.succ.inj h)

theorem natBeq_eq_false_iff (a b : Nat) : Nat.beq a b = false ↔ a ≠ b := by
  cases h : Nat.beq a b with
  | false =>
    constructor
    · intro _ heq
      have ht : Nat.beq a b = true := (natBeq_eq_true_iff a b).mpr heq
      rw [h] at ht
      exact Bool.noConfusion ht
    · intro _; rfl
  | true =>
    constructor
    · intro hf; exact Bool.noConfusion hf
    · intro hne; exact absurd ((natBeq_eq_true_iff a b).mp h) hne

def intLeB (a b : Int) : Bool :=
  match Int.decLe a b with
  | isTrue _ => true
  | isFalse _ => false

theorem intLeB_eq_true_iff (a b : Int) : intLeB a b = true ↔ a ≤ b := by
  unfold intLeB
  cases Int.decLe a b with
  | isTrue h => exact ⟨fun _ => h, fun _ => rfl⟩
  | isFalse h => exact ⟨fun hf => Bool.noConfusion hf, fun hle => absurd hle h⟩

def intEqB (a b : Int) : Bool :=
  match Int.decEq a b with
  | isTrue _ => true
  | isFalse _ => false

theorem intEqB_eq_true_iff (a b : Int) : intEqB a b = true ↔ a = b := by
  unfold intEqB
  cases Int.decEq a b with
  | isTrue h => exact ⟨fun _ => h, fun _ => rfl⟩
  | isFalse h => exact ⟨fun hf => Bool.noConfusion hf, fun heq => absurd heq h⟩

def natLeB (a b : Nat) : Bool :=
  match Nat.decLe a b with
  | isTrue _ => true
  | isFalse _ => false

theorem natLeB_eq_true_iff (a b : Nat) : natLeB a b = true ↔ a ≤ b := by
  unfold natLeB
  cases Nat.decLe a b with
  | isTrue h => exact ⟨fun _ => h, fun _ => rfl⟩
  | isFalse h => exact ⟨fun hf => Bool.noConfusion hf, fun hle => absurd hle h⟩

/-! ## 1. Static Capability / Effect-Tier Analysis (`T-04`, `P-01`) -/

abbrev CapOp := Nat
abbrev VarId := Nat
abbrev CapMask := List CapOp

def capMem (op : CapOp) : CapMask → Bool
  | [] => false
  | x :: xs => if Nat.beq x op then true else capMem op xs

def capEmpty : CapMask := []
def capSingle (op : CapOp) : CapMask := [op]
def capAdd (m : CapMask) (op : CapOp) : CapMask := op :: m
def capUnion (a b : CapMask) : CapMask := a ++ b

def capInter (a b : CapMask) : CapMask :=
  match a with
  | [] => []
  | x :: xs => if capMem x b then x :: capInter xs b else capInter xs b

def capRemove (m : CapMask) (op : CapOp) : CapMask :=
  match m with
  | [] => []
  | x :: xs => if Nat.beq x op then capRemove xs op else x :: capRemove xs op

def capSubB : CapMask → CapMask → Bool
  | [], _ => true
  | x :: xs, b => capMem x b && capSubB xs b

def capSubset (a b : CapMask) : Prop :=
  ∀ op, capMem op a = true → capMem op b = true

theorem capSubset_refl (a : CapMask) : capSubset a a :=
  fun _ h => h

theorem capSubset_trans {a b c : CapMask} (hab : capSubset a b) (hbc : capSubset b c) :
    capSubset a c :=
  fun op h => hbc op (hab op h)

theorem capMem_capAdd_iff (op x : CapOp) (m : CapMask) :
    capMem op (capAdd m x) = true ↔ op = x ∨ capMem op m = true := by
  change (if Nat.beq x op then true else capMem op m) = true ↔ op = x ∨ capMem op m = true
  cases h : Nat.beq x op with
  | true =>
    have heq : x = op := (natBeq_eq_true_iff x op).mp h
    exact ⟨fun _ => Or.inl heq.symm, fun _ => rfl⟩
  | false =>
    have hne : x ≠ op := (natBeq_eq_false_iff x op).mp h
    constructor
    · intro hm; exact Or.inr hm
    · intro hor
      cases hor with
      | inl heq => exact absurd heq.symm hne
      | inr hm => exact hm

theorem capMem_capUnion_iff (op : CapOp) (a b : CapMask) :
    capMem op (capUnion a b) = true ↔ capMem op a = true ∨ capMem op b = true := by
  induction a with
  | nil =>
    exact ⟨fun h => Or.inr h, fun hor => by
      cases hor with
      | inl hf => exact Bool.noConfusion hf
      | inr hb => exact hb⟩
  | cons x xs ih =>
    unfold capUnion at ih ⊢
    change (if Nat.beq x op then true else capMem op (xs ++ b)) = true ↔
           (if Nat.beq x op then true else capMem op xs) = true ∨ capMem op b = true
    cases Nat.beq x op with
    | true => exact ⟨fun _ => Or.inl rfl, fun _ => rfl⟩
    | false => exact ih

theorem capMem_capInter_iff (op : CapOp) (a b : CapMask) :
    capMem op (capInter a b) = true ↔ capMem op a = true ∧ capMem op b = true := by
  induction a with
  | nil =>
    exact ⟨fun h => Bool.noConfusion h, fun h => Bool.noConfusion h.1⟩
  | cons x xs ih =>
    unfold capInter
    cases hb : capMem x b with
    | true =>
      change (if Nat.beq x op then true else capMem op (capInter xs b)) = true ↔
             (if Nat.beq x op then true else capMem op xs) = true ∧ capMem op b = true
      cases h : Nat.beq x op with
      | true =>
        have heq : x = op := (natBeq_eq_true_iff x op).mp h
        subst heq
        exact ⟨fun _ => ⟨rfl, hb⟩, fun _ => rfl⟩
      | false => exact ih
    | false =>
      change capMem op (capInter xs b) = true ↔
             (if Nat.beq x op then true else capMem op xs) = true ∧ capMem op b = true
      cases h : Nat.beq x op with
      | true =>
        have heq : x = op := (natBeq_eq_true_iff x op).mp h
        subst heq
        constructor
        · intro hm
          have hpair := ih.mp hm
          rw [hb] at hpair
          exact Bool.noConfusion hpair.2
        · intro hpair
          rw [hb] at hpair
          exact Bool.noConfusion hpair.2
      | false => exact ih

theorem capMem_capRemove_iff (op target : CapOp) (m : CapMask) :
    capMem op (capRemove m target) = true ↔ capMem op m = true ∧ op ≠ target := by
  induction m with
  | nil =>
    exact ⟨fun h => Bool.noConfusion h, fun h => Bool.noConfusion h.1⟩
  | cons x xs ih =>
    unfold capRemove
    cases ht : Nat.beq x target with
    | true =>
      have hxt : x = target := (natBeq_eq_true_iff x target).mp ht
      change capMem op (capRemove xs target) = true ↔
             (if Nat.beq x op then true else capMem op xs) = true ∧ op ≠ target
      cases hx : Nat.beq x op with
      | true =>
        have hxo : x = op := (natBeq_eq_true_iff x op).mp hx
        constructor
        · intro hm
          have hpair := ih.mp hm
          exact absurd (hxo.symm.trans hxt) hpair.2
        · intro hpair
          exact absurd (hxo.symm.trans hxt) hpair.2
      | false => exact ih
    | false =>
      have hxt : x ≠ target := (natBeq_eq_false_iff x target).mp ht
      change (if Nat.beq x op then true else capMem op (capRemove xs target)) = true ↔
             (if Nat.beq x op then true else capMem op xs) = true ∧ op ≠ target
      cases hx : Nat.beq x op with
      | true =>
        have hxo : x = op := (natBeq_eq_true_iff x op).mp hx
        exact ⟨fun _ => ⟨rfl, fun heq => hxt (hxo.trans heq)⟩, fun _ => rfl⟩
      | false => exact ih

theorem capSubB_iff_capSubset (a b : CapMask) :
    capSubB a b = true ↔ capSubset a b := by
  induction a with
  | nil =>
    exact ⟨fun _ _ h => Bool.noConfusion h, fun _ => rfl⟩
  | cons x xs ih =>
    unfold capSubB
    constructor
    · intro h op hop
      have hsplit := Bool.and_eq_true_iff.mp h
      change (if Nat.beq x op then true else capMem op xs) = true at hop
      cases hx : Nat.beq x op with
      | true =>
        have heq : x = op := (natBeq_eq_true_iff x op).mp hx
        rw [← heq]
        exact hsplit.1
      | false =>
        rw [hx] at hop
        exact ih.mp hsplit.2 op hop
    · intro hsub
      apply Bool.and_eq_true_iff.mpr
      constructor
      · apply hsub x
        change (if Nat.beq x x then true else capMem x xs) = true
        rw [natBeq_refl]
        rfl
      · apply ih.mpr
        intro op hop
        apply hsub op
        change (if Nat.beq x op then true else capMem op xs) = true
        cases Nat.beq x op with
        | true => rfl
        | false => exact hop

theorem capSubset_capUnion_iff (a b c : CapMask) :
    capSubset (capUnion a b) c ↔ capSubset a c ∧ capSubset b c := by
  constructor
  · intro h
    exact ⟨fun op ha => h op ((capMem_capUnion_iff op a b).mpr (Or.inl ha)),
           fun op hb => h op ((capMem_capUnion_iff op a b).mpr (Or.inr hb))⟩
  · intro ⟨ha, hb⟩ op hab
    cases (capMem_capUnion_iff op a b).mp hab with
    | inl h1 => exact ha op h1
    | inr h2 => exact hb op h2

theorem capSubset_capAdd_right_iff (a b : CapMask) (op : CapOp) :
    capSubset a (capAdd b op) ↔ capSubset (capRemove a op) b := by
  constructor
  · intro h x hx
    have ⟨hxa, hne⟩ := (capMem_capRemove_iff x op a).mp hx
    cases (capMem_capAdd_iff x op b).mp (h x hxa) with
    | inl heq => exact absurd heq hne
    | inr hxb => exact hxb
  · intro h x hxa
    cases hne : Nat.beq x op with
    | true =>
      exact (capMem_capAdd_iff x op b).mpr (Or.inl ((natBeq_eq_true_iff x op).mp hne))
    | false =>
      have hneq : x ≠ op := (natBeq_eq_false_iff x op).mp hne
      have hxb := h x ((capMem_capRemove_iff x op a).mpr ⟨hxa, hneq⟩)
      exact (capMem_capAdd_iff x op b).mpr (Or.inr hxb)

theorem capSubset_capInter_right_iff (a b c : CapMask) :
    capSubset a (capInter b c) ↔ capSubset a b ∧ capSubset a c := by
  constructor
  · intro h
    exact ⟨fun op ha => ((capMem_capInter_iff op b c).mp (h op ha)).1,
           fun op ha => ((capMem_capInter_iff op b c).mp (h op ha)).2⟩
  · intro ⟨hb, hc⟩ op ha
    exact (capMem_capInter_iff op b c).mpr ⟨hb op ha, hc op ha⟩

/-! ### Expression AST (`SExpr`), Static Capability Checking & Principal Effect Inference -/

inductive SBinOp where
  | add
  | sub
  | eq
  deriving DecidableEq

inductive SExpr where
  | lit (n : Int)
  | var (x : VarId)
  | binOp (op : SBinOp) (a b : SExpr)
  | letE (x : VarId) (rhs body : SExpr)
  | ifE (cond thn els : SExpr)
  | perform (op : CapOp) (arg : SExpr)
  | handle (op : CapOp) (param : VarId) (body hBody : SExpr)
  | restrict (caps : CapMask) (body : SExpr)
  | resume (arg : SExpr)
  deriving DecidableEq

def staticCheckCaps (allowed : CapMask) : SExpr → Bool
  | .lit _ => true
  | .var _ => true
  | .binOp _ a b => staticCheckCaps allowed a && staticCheckCaps allowed b
  | .letE _ rhs body => staticCheckCaps allowed rhs && staticCheckCaps allowed body
  | .ifE c t f => staticCheckCaps allowed c && staticCheckCaps allowed t && staticCheckCaps allowed f
  | .perform op arg => capMem op allowed && staticCheckCaps allowed arg
  | .handle op _ body hBody =>
      staticCheckCaps (capAdd allowed op) body && staticCheckCaps allowed hBody
  | .restrict caps body => staticCheckCaps (capInter allowed caps) body
  | .resume arg => staticCheckCaps allowed arg

def inferEffects : SExpr → CapMask
  | .lit _ => capEmpty
  | .var _ => capEmpty
  | .binOp _ a b => capUnion (inferEffects a) (inferEffects b)
  | .letE _ rhs body => capUnion (inferEffects rhs) (inferEffects body)
  | .ifE c t f => capUnion (inferEffects c) (capUnion (inferEffects t) (inferEffects f))
  | .perform op arg => capAdd (inferEffects arg) op
  | .handle op _ body hBody => capUnion (capRemove (inferEffects body) op) (inferEffects hBody)
  | .restrict _ body => inferEffects body
  | .resume arg => inferEffects arg

def restrictOk : SExpr → Bool
  | .lit _ => true
  | .var _ => true
  | .binOp _ a b => restrictOk a && restrictOk b
  | .letE _ rhs body => restrictOk rhs && restrictOk body
  | .ifE c t f => restrictOk c && restrictOk t && restrictOk f
  | .perform _ arg => restrictOk arg
  | .handle _ _ body hBody => restrictOk body && restrictOk hBody
  | .restrict caps body => restrictOk body && capSubB (inferEffects body) caps
  | .resume arg => restrictOk arg

theorem staticCheckCaps_iff_inferEffects (allowed : CapMask) (e : SExpr) :
    staticCheckCaps allowed e = true ↔
      restrictOk e = true ∧ capSubset (inferEffects e) allowed := by
  induction e generalizing allowed with
  | lit _ =>
    exact ⟨fun _ => ⟨rfl, fun _ h => Bool.noConfusion h⟩, fun _ => rfl⟩
  | var _ =>
    exact ⟨fun _ => ⟨rfl, fun _ h => Bool.noConfusion h⟩, fun _ => rfl⟩
  | binOp _ a b iha ihb =>
    unfold staticCheckCaps restrictOk inferEffects
    rw [Bool.and_eq_true_iff, Bool.and_eq_true_iff, iha, ihb, capSubset_capUnion_iff]
    exact ⟨fun ⟨⟨ra, sa⟩, ⟨rb, sb⟩⟩ => ⟨⟨ra, rb⟩, ⟨sa, sb⟩⟩,
           fun ⟨⟨ra, rb⟩, ⟨sa, sb⟩⟩ => ⟨⟨ra, sa⟩, ⟨rb, sb⟩⟩⟩
  | letE _ rhs body ihr ihb =>
    unfold staticCheckCaps restrictOk inferEffects
    rw [Bool.and_eq_true_iff, Bool.and_eq_true_iff, ihr, ihb, capSubset_capUnion_iff]
    exact ⟨fun ⟨⟨rr, sr⟩, ⟨rb, sb⟩⟩ => ⟨⟨rr, rb⟩, ⟨sr, sb⟩⟩,
           fun ⟨⟨rr, rb⟩, ⟨sr, sb⟩⟩ => ⟨⟨rr, sr⟩, ⟨rb, sb⟩⟩⟩
  | ifE c t f ihc iht ihf =>
    unfold staticCheckCaps restrictOk inferEffects
    rw [Bool.and_eq_true_iff, Bool.and_eq_true_iff, Bool.and_eq_true_iff, Bool.and_eq_true_iff,
        ihc, iht, ihf, capSubset_capUnion_iff, capSubset_capUnion_iff]
    exact ⟨fun ⟨⟨⟨rc, sc⟩, ⟨rt, st⟩⟩, ⟨rf, sf⟩⟩ => ⟨⟨⟨rc, rt⟩, rf⟩, ⟨sc, ⟨st, sf⟩⟩⟩,
           fun ⟨⟨⟨rc, rt⟩, rf⟩, ⟨sc, ⟨st, sf⟩⟩⟩ => ⟨⟨⟨rc, sc⟩, ⟨rt, st⟩⟩, ⟨rf, sf⟩⟩⟩
  | perform op arg iha =>
    unfold staticCheckCaps restrictOk inferEffects
    rw [Bool.and_eq_true_iff, iha]
    constructor
    · intro ⟨hop, ⟨ra, sa⟩⟩
      refine ⟨ra, fun x hx => ?_⟩
      cases (capMem_capAdd_iff x op (inferEffects arg)).mp hx with
      | inl heq => rw [heq]; exact hop
      | inr hxa => exact sa x hxa
    · intro ⟨ra, s⟩
      refine ⟨s op ((capMem_capAdd_iff op op (inferEffects arg)).mpr (Or.inl rfl)),
              ⟨ra, fun x hx => s x ((capMem_capAdd_iff x op (inferEffects arg)).mpr (Or.inr hx))⟩⟩
  | handle op _ body hBody ihb ihh =>
    unfold staticCheckCaps restrictOk inferEffects
    rw [Bool.and_eq_true_iff, Bool.and_eq_true_iff, ihb, ihh,
        capSubset_capAdd_right_iff, capSubset_capUnion_iff]
    exact ⟨fun ⟨⟨rb, sb⟩, ⟨rh, sh⟩⟩ => ⟨⟨rb, rh⟩, ⟨sb, sh⟩⟩,
           fun ⟨⟨rb, rh⟩, ⟨sb, sh⟩⟩ => ⟨⟨rb, sb⟩, ⟨rh, sh⟩⟩⟩
  | restrict caps body ihb =>
    simp only [staticCheckCaps, restrictOk, inferEffects]
    rw [Bool.and_eq_true_iff, ihb, capSubset_capInter_right_iff, capSubB_iff_capSubset]
    exact ⟨fun ⟨rb, ⟨sa, sc⟩⟩ => ⟨⟨rb, sc⟩, sa⟩,
           fun ⟨⟨rb, sc⟩, sa⟩ => ⟨rb, ⟨sa, sc⟩⟩⟩
  | resume arg iha =>
    simp only [staticCheckCaps, restrictOk, inferEffects]
    exact iha allowed

theorem inferEffects_sound (allowed : CapMask) (e : SExpr)
    (hres : restrictOk e = true) (hsub : capSubset (inferEffects e) allowed) :
    staticCheckCaps allowed e = true :=
  (staticCheckCaps_iff_inferEffects allowed e).mpr ⟨hres, hsub⟩

theorem staticCheckCaps_mono {a b : CapMask} {e : SExpr}
    (hsub : capSubset a b) (hok : staticCheckCaps a e = true) :
    staticCheckCaps b e = true := by
  have ⟨hr, hi⟩ := (staticCheckCaps_iff_inferEffects a e).mp hok
  exact (staticCheckCaps_iff_inferEffects b e).mpr ⟨hr, capSubset_trans hi hsub⟩

theorem handler_discharge_effects (op : CapOp) (param : VarId) (body hBody : SExpr) :
    capMem op (inferEffects (.handle op param body hBody)) = true ↔
      capMem op (inferEffects hBody) = true := by
  simp only [inferEffects]
  rw [capMem_capUnion_iff, capMem_capRemove_iff]
  constructor
  · intro hor
    cases hor with
    | inl h => exact absurd rfl h.2
    | inr hh => exact hh
  · intro hh; exact Or.inr hh

/-! ### Operational Semantics on `Effect.Comp` (Capabilities + One-Shot `ResumeToken`) -/

inductive ResumeToken where
  | available
  | consumed
  deriving DecidableEq

inductive EvalErr where
  | capViolation (op : CapOp)
  | doubleResume
  | noHandler
  deriving DecidableEq

def capSig : Effect.Sig where
  Op := CapOp × Int
  Reply := fun _ => Int

abbrev ValEnv := VarId → Int
abbrev ResCont := Int → Comp capSig EvalErr Int

def emptyValEnv : ValEnv := fun _ => 0

def updateValEnv (env : ValEnv) (x : VarId) (v : Int) : ValEnv :=
  fun y => if Nat.beq y x then v else env y

def evalBinOp : SBinOp → Int → Int → Int
  | .add, a, b => a + b
  | .sub, a, b => a - b
  | .eq, a, b => if intEqB a b then 1 else 0

-- Deep algebraic effect handler fold over `Effect.Comp capSig EvalErr Int`.
-- Structurally recursive on the effect tree (zero fuel, zero partial).
def handleComp (op : CapOp) (runH : Int → ResCont → Comp capSig EvalErr Int) :
    Comp capSig EvalErr Int → Comp capSig EvalErr Int
  | .done r => .done r
  | .perform (op', arg) next =>
    if Nat.beq op' op then
      runH arg (fun reply => handleComp op runH (next reply))
    else
      .perform (op', arg) (fun reply => handleComp op runH (next reply))

-- Operational evaluator producing an `Effect.Comp` tree with runtime capability guards
-- and one-shot `ResumeToken` tracking (`available` -> `consumed`, 2nd call -> `doubleResume`).
def evalExpr (allowed : CapMask) (env : ValEnv) (kRes : Option ResCont) (tok : ResumeToken) :
    SExpr → Comp capSig EvalErr (Int × ResumeToken)
  | .lit n => Comp.pure (n, tok)
  | .var x => Comp.pure (env x, tok)
  | .binOp op a b =>
    Comp.bind (evalExpr allowed env kRes tok a) fun (va, tok1) =>
      Comp.bind (evalExpr allowed env kRes tok1 b) fun (vb, tok2) =>
        Comp.pure (evalBinOp op va vb, tok2)
  | .letE x rhs body =>
    Comp.bind (evalExpr allowed env kRes tok rhs) fun (vr, tok1) =>
      evalExpr allowed (updateValEnv env x vr) kRes tok1 body
  | .ifE c t f =>
    Comp.bind (evalExpr allowed env kRes tok c) fun (vc, tok1) =>
      if intEqB vc 0 then
        evalExpr allowed env kRes tok1 f
      else
        evalExpr allowed env kRes tok1 t
  | .perform op arg =>
    Comp.bind (evalExpr allowed env kRes tok arg) fun (va, tok1) =>
      if capMem op allowed then
        Comp.perform (op, va) (fun reply => Comp.pure (reply, tok1))
      else
        Comp.raise (.capViolation op)
  | .handle op param body hBody =>
    let bodyComp :=
      Comp.bind (evalExpr (capAdd allowed op) env none .available body) fun (vb, _) =>
        Comp.pure vb
    Comp.bind
      (handleComp op
        (fun va kInner =>
          Comp.bind (evalExpr allowed (updateValEnv env param va) (some kInner) .available hBody)
            fun (vh, _) => Comp.pure vh)
        bodyComp)
      fun v => Comp.pure (v, tok)
  | .restrict caps body =>
    evalExpr (capInter allowed caps) env kRes tok body
  | .resume arg =>
    Comp.bind (evalExpr allowed env kRes tok arg) fun (va, tok1) =>
      match tok1, kRes with
      | .consumed, _ => Comp.raise .doubleResume
      | .available, none => Comp.raise .noHandler
      | .available, some k =>
        Comp.bind (k va) fun vres => Comp.pure (vres, .consumed)

-- Bridge to `Effect.LinearHandler` / `Effect.runLinear`:
def hostLinearHandler (host : CapOp → Int → Int) {A : Type} :
    Effect.LinearHandler capSig Unit EvalErr A where
  handle
    | (op, arg), () => .resume (host op arg) ()

def evalWithCaps (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (e : SExpr) : Outcome Int EvalErr :=
  match (Effect.runLinear (hostLinearHandler host)
          (evalExpr allowed env none .available e) ()).1 with
  | .ok (v, _) => .ok v
  | .err err => .err err
  | .wait => .wait
  | .outOfFuel => .outOfFuel
  | .blocked => .blocked

def evalHandlerBody (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (k : ResCont) (hBody : SExpr) :
    Outcome (Int × ResumeToken) EvalErr :=
  (Effect.runLinear (hostLinearHandler host)
    (evalExpr allowed env (some k) .available hBody) ()).1

/-! ### Capability Safety & `Fiber` Interface Attenuation Bridge -/

def CompCapSafe (allowed : CapMask) {A : Type} : Comp capSig EvalErr A → Prop
  | .done (.err (.capViolation _)) => False
  | .done _ => True
  | .perform (op, _) next =>
      capMem op allowed = true ∧ ∀ reply, CompCapSafe allowed (next reply)

theorem CompCapSafe_bind {allowed : CapMask} {A B : Type}
    {t : Comp capSig EvalErr A} {f : A → Comp capSig EvalErr B}
    (ht : CompCapSafe allowed t)
    (hf : ∀ a, CompCapSafe allowed (f a)) :
    CompCapSafe allowed (Comp.bind t f) := by
  induction t with
  | done r =>
    cases r with
    | ok a => exact hf a
    | err e => cases e with | capViolation _ => exact ht | doubleResume => trivial | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform opArg next ih =>
    rcases opArg with ⟨op, arg⟩
    exact ⟨ht.1, fun r => ih r (ht.2 r)⟩

theorem CompCapSafe_handleComp {allowed : CapMask} (op : CapOp)
    {runH : Int → ResCont → Comp capSig EvalErr Int}
    (hRun : ∀ va k, (∀ r, CompCapSafe allowed (k r)) → CompCapSafe allowed (runH va k))
    {t : Comp capSig EvalErr Int}
    (ht : CompCapSafe (capAdd allowed op) t) :
    CompCapSafe allowed (handleComp op runH t) := by
  induction t with
  | done r =>
    cases r with
    | err e => cases e with | capViolation _ => exact ht | doubleResume => trivial | noHandler => trivial
    | ok _ | wait | outOfFuel | blocked => trivial
  | perform opArg next ih =>
    rcases opArg with ⟨op', arg⟩
    unfold handleComp
    cases hEq : Nat.beq op' op with
    | true =>
      exact hRun arg (fun r => handleComp op runH (next r)) (fun r => ih r (ht.2 r))
    | false =>
      have hne : op' ≠ op := (natBeq_eq_false_iff op' op).mp hEq
      have hmem : capMem op' allowed = true := by
        cases (capMem_capAdd_iff op' op allowed).mp ht.1 with
        | inl eq => exact absurd eq hne
        | inr hm => exact hm
      exact ⟨hmem, fun r => ih r (ht.2 r)⟩

theorem evalExpr_capSafe (allowed outerAllowed : CapMask) (env : ValEnv)
    (kRes : Option ResCont) (tok : ResumeToken) (e : SExpr)
    (hsub : capSubset allowed outerAllowed)
    (hk : ∀ k, kRes = some k → ∀ v, CompCapSafe outerAllowed (k v))
    (hchk : staticCheckCaps allowed e = true) :
    CompCapSafe outerAllowed (evalExpr allowed env kRes tok e) := by
  induction e generalizing allowed outerAllowed env kRes tok with
  | lit _ => trivial
  | var _ => trivial
  | binOp _ a b iha ihb =>
    unfold staticCheckCaps at hchk
    have ⟨ha, hb⟩ := Bool.and_eq_true_iff.mp hchk
    unfold evalExpr
    apply CompCapSafe_bind (iha allowed outerAllowed env kRes tok hsub hk ha)
    intro (_, tok1)
    apply CompCapSafe_bind (ihb allowed outerAllowed env kRes tok1 hsub hk hb)
    intro _
    trivial
  | letE x rhs body ihr ihb =>
    unfold staticCheckCaps at hchk
    have ⟨hr, hb⟩ := Bool.and_eq_true_iff.mp hchk
    unfold evalExpr
    apply CompCapSafe_bind (ihr allowed outerAllowed env kRes tok hsub hk hr)
    intro (vr, tok1)
    exact ihb allowed outerAllowed (updateValEnv env x vr) kRes tok1 hsub hk hb
  | ifE c t f ihc iht ihf =>
    unfold staticCheckCaps at hchk
    have ⟨hct, hf⟩ := Bool.and_eq_true_iff.mp hchk
    have ⟨hc, ht⟩ := Bool.and_eq_true_iff.mp hct
    unfold evalExpr
    apply CompCapSafe_bind (ihc allowed outerAllowed env kRes tok hsub hk hc)
    intro (vc, tok1)
    dsimp only
    cases intEqB vc 0 with
    | true => exact ihf allowed outerAllowed env kRes tok1 hsub hk hf
    | false => exact iht allowed outerAllowed env kRes tok1 hsub hk ht
  | perform op arg iha =>
    unfold staticCheckCaps at hchk
    have ⟨hop, ha⟩ := Bool.and_eq_true_iff.mp hchk
    unfold evalExpr
    apply CompCapSafe_bind (iha allowed outerAllowed env kRes tok hsub hk ha)
    intro (va, tok1)
    rw [hop]
    exact ⟨hsub op hop, fun _ => trivial⟩
  | handle op param body hBody ihb ihh =>
    unfold staticCheckCaps at hchk
    have ⟨hb, hh⟩ := Bool.and_eq_true_iff.mp hchk
    unfold evalExpr
    have hsubAdd : capSubset (capAdd allowed op) (capAdd outerAllowed op) := by
      intro x hx
      cases (capMem_capAdd_iff x op allowed).mp hx with
      | inl heq => exact (capMem_capAdd_iff x op outerAllowed).mpr (Or.inl heq)
      | inr hm => exact (capMem_capAdd_iff x op outerAllowed).mpr (Or.inr (hsub x hm))
    have hBodyComp : CompCapSafe (capAdd outerAllowed op)
        (Comp.bind (evalExpr (capAdd allowed op) env none .available body) fun (vb, _) => Comp.pure vb) := by
      apply CompCapSafe_bind (ihb (capAdd allowed op) (capAdd outerAllowed op) env none .available hsubAdd
        (fun _ h => Option.noConfusion h) hb)
      intro _
      trivial
    apply CompCapSafe_bind
    · apply CompCapSafe_handleComp op
      · intro va kInner hkInner
        apply CompCapSafe_bind (ihh allowed outerAllowed (updateValEnv env param va) (some kInner) .available
          hsub (fun k' hk' => by cases hk'; exact hkInner) hh)
        intro _
        trivial
      · exact hBodyComp
    · intro _
      trivial
  | restrict caps body ihb =>
    unfold staticCheckCaps at hchk
    unfold evalExpr
    have hsubInter : capSubset (capInter allowed caps) outerAllowed :=
      fun x hx => hsub x ((capMem_capInter_iff x allowed caps).mp hx).1
    exact ihb (capInter allowed caps) outerAllowed env kRes tok hsubInter hk hchk
  | resume arg iha =>
    unfold staticCheckCaps at hchk
    unfold evalExpr
    apply CompCapSafe_bind (iha allowed outerAllowed env kRes tok hsub hk hchk)
    intro (va, tok1)
    cases tok1 with
    | consumed => trivial
    | available =>
      cases hkr : kRes with
      | none => trivial
      | some k =>
        apply CompCapSafe_bind (hk k hkr va)
        intro _
        trivial

theorem runLinear_capSafe_no_violation {allowed : CapMask} {A : Type}
    (host : CapOp → Int → Int) {t : Comp capSig EvalErr A}
    (hs : CompCapSafe allowed t) (op : CapOp) :
    (Effect.runLinear (hostLinearHandler host) t ()).1 ≠ .err (.capViolation op) := by
  induction t with
  | done r =>
    cases r with
    | err e =>
      cases e with
      | capViolation _ => exact False.elim hs
      | doubleResume => intro h; cases h
      | noHandler => intro h; cases h
    | ok _ | wait | outOfFuel | blocked => intro h; cases h
  | perform opArg next ih =>
    rcases opArg with ⟨op', arg⟩
    exact ih (host op' arg) (hs.2 (host op' arg))

-- Theorem 1A: Static Capability Soundness (`staticCheckCaps_sound`).
theorem staticCheckCaps_sound (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (e : SExpr)
    (hchk : staticCheckCaps allowed e = true) (op : CapOp) :
    evalWithCaps allowed host env e ≠ .err (.capViolation op) := by
  have hsafe := evalExpr_capSafe allowed allowed env none .available e
    (capSubset_refl allowed) (fun _ h => Option.noConfusion h) hchk
  have hrun := runLinear_capSafe_no_violation host hsafe op
  unfold evalWithCaps
  cases h : (Effect.runLinear (hostLinearHandler host)
      (evalExpr allowed env none .available e) ()).1 with
  | ok _ => intro hc; cases hc
  | err e =>
    dsimp only
    intro hc
    cases hc
    exact hrun h
  | wait => intro hc; cases hc
  | outOfFuel => intro hc; cases hc
  | blocked => intro hc; cases hc

-- Theorem 1B: Handler Discharge Soundness (discharges `op` in `body`, checks `hBody` under `allowed`).
theorem handler_discharge_sound (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (op : CapOp) (param : VarId) (body hBody : SExpr)
    (hBodyOk : staticCheckCaps (capAdd allowed op) body = true)
    (hHandlerOk : staticCheckCaps allowed hBody = true) (badOp : CapOp) :
    evalWithCaps allowed host env (.handle op param body hBody) ≠ .err (.capViolation badOp) := by
  apply staticCheckCaps_sound allowed host env (.handle op param body hBody) _ badOp
  unfold staticCheckCaps
  rw [hBodyOk, hHandlerOk]
  rfl

-- Theorem 1C: Direct Bridge to `Fiber.restrict` (`CapInterface` Soundness).
def capHostInterface (host : CapOp → Int → Int) : Lion.Interface where
  World := Unit
  Cmd := CapOp × Int
  Reply := fun _ => Int
  step := fun c _ r v => r = host c.1 c.2 ∧ v = ()

def allowedGuard (allowed : CapMask) : (CapOp × Int) → Prop :=
  fun c => capMem c.1 allowed = true

def compToRestrictedTree (allowed : CapMask) (host : CapOp → Int → Int) {A : Type} :
    (t : Comp capSig EvalErr A) → CompCapSafe allowed t →
      Lion.Tree (Lion.KernelV2.restrict (capHostInterface host) (allowedGuard allowed)) (Outcome A EvalErr)
  | .done r, _ => .ret r
  | .perform (op, arg) next, hs =>
      .call ⟨(op, arg), hs.1⟩ (fun reply => compToRestrictedTree allowed host (next reply) (hs.2 reply))

theorem staticCheckCaps_fiber_blocks_forbidden (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (e : SExpr) (hchk : staticCheckCaps allowed e = true)
    (op : CapOp) (arg : Int) (hForbid : capMem op allowed = false) :
    ¬ Lion.KernelV2.usesCmd (op, arg)
        (Lion.KernelV2.Morphism.mapTree
          (Lion.KernelV2.subMorphism (capHostInterface host) (allowedGuard allowed))
          (compToRestrictedTree allowed host
            (evalExpr allowed env none .available e)
            (evalExpr_capSafe allowed allowed env none .available e
              (capSubset_refl allowed) (fun _ h => Option.noConfusion h) hchk))) := by
  apply Lion.KernelV2.restrict_blocks_forbidden
  intro hmem
  unfold allowedGuard at hmem
  rw [hForbid] at hmem
  exact Bool.noConfusion hmem

/-! ## 2. One-Shot Linear `resume` Checking (`LinearUsage`) -/

-- Maximum uses of the currently in-scope `resume`:
-- sequential composition (`let`, `binOp`): SUM;
-- branching (`if`): MAX of branches (NOT sum!);
-- nested `handle`: inner handler shadows outer `resume`, so `hBody` is checked independently.
def resumeCount : SExpr → Nat
  | .lit _ => 0
  | .var _ => 0
  | .binOp _ a b => resumeCount a + resumeCount b
  | .letE _ rhs body => resumeCount rhs + resumeCount body
  | .ifE c t f => resumeCount c + Nat.max (resumeCount t) (resumeCount f)
  | .perform _ arg => resumeCount arg
  | .handle _ _ _ _ => 0
  | .restrict _ body => resumeCount body
  | .resume arg => resumeCount arg + 1

def checkHandlersLinear : SExpr → Bool
  | .lit _ => true
  | .var _ => true
  | .binOp _ a b => checkHandlersLinear a && checkHandlersLinear b
  | .letE _ rhs body => checkHandlersLinear rhs && checkHandlersLinear body
  | .ifE c t f => checkHandlersLinear c && checkHandlersLinear t && checkHandlersLinear f
  | .perform _ arg => checkHandlersLinear arg
  | .handle _ _ body hBody =>
      checkHandlersLinear body && checkHandlersLinear hBody && natLeB (resumeCount hBody) 1
  | .restrict _ body => checkHandlersLinear body
  | .resume arg => checkHandlersLinear arg

def checkOneShotResume (hBody : SExpr) : Bool :=
  checkHandlersLinear hBody && natLeB (resumeCount hBody) 1

def tokUnits : ResumeToken → Nat
  | .available => 1
  | .consumed => 0

def tokUsedCount : ResumeToken → Nat
  | .available => 0
  | .consumed => 1

def CompNoDoubleResume {A : Type} : Comp capSig EvalErr A → Prop
  | .done (.err .doubleResume) => False
  | .done _ => True
  | .perform _ next => ∀ r, CompNoDoubleResume (next r)

def CompTokenBudget (budget : Nat) (u0 : Nat) :
    Comp capSig EvalErr (Int × ResumeToken) → Prop
  | .done (.ok (_, tok')) => u0 ≤ tokUnits tok' + budget
  | .done (.err .doubleResume) => False
  | .done _ => True
  | .perform _ next => ∀ r, CompTokenBudget budget u0 (next r)

theorem CompTokenBudget_to_noDoubleResume {b u0 : Nat}
    {t : Comp capSig EvalErr (Int × ResumeToken)}
    (ht : CompTokenBudget b u0 t) : CompNoDoubleResume t := by
  induction t with
  | done r =>
    cases r with
    | err e => cases e with | doubleResume => exact ht | capViolation _ => trivial | noHandler => trivial
    | ok _ | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

theorem CompTokenBudget_shift {b delta u0 u1 : Nat}
    (hshift : u0 ≤ u1 + delta)
    {t : Comp capSig EvalErr (Int × ResumeToken)}
    (ht : CompTokenBudget b u1 t) :
    CompTokenBudget (delta + b) u0 t := by
  induction t with
  | done r =>
    cases r with
    | ok vt =>
      dsimp only [CompTokenBudget] at ht ⊢
      omega
    | err e => cases e with | doubleResume => exact ht | capViolation _ => trivial | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

theorem CompNoDoubleResume_bind {A B : Type}
    {t : Comp capSig EvalErr A} {f : A → Comp capSig EvalErr B}
    (ht : CompNoDoubleResume t) (hf : ∀ a, CompNoDoubleResume (f a)) :
    CompNoDoubleResume (Comp.bind t f) := by
  induction t with
  | done r =>
    cases r with
    | ok a => exact hf a
    | err e => cases e with | doubleResume => exact ht | capViolation _ => trivial | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

theorem CompTokenBudget_bind {b1 b2 u0 : Nat}
    {t : Comp capSig EvalErr (Int × ResumeToken)}
    {f : Int × ResumeToken → Comp capSig EvalErr (Int × ResumeToken)}
    (ht : CompTokenBudget b1 u0 t)
    (hf : ∀ v tok1, u0 ≤ tokUnits tok1 + b1 → CompTokenBudget b2 (tokUnits tok1) (f (v, tok1))) :
    CompTokenBudget (b1 + b2) u0 (Comp.bind t f) := by
  induction t with
  | done r =>
    cases r with
    | ok vt =>
      rcases vt with ⟨v, tok1⟩
      have h1 : u0 ≤ tokUnits tok1 + b1 := ht
      exact CompTokenBudget_shift h1 (hf v tok1 h1)
    | err e => cases e with | doubleResume => exact ht | capViolation _ => trivial | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

theorem CompNoDoubleResume_handleComp (op : CapOp)
    {runH : Int → ResCont → Comp capSig EvalErr Int}
    (hRun : ∀ va k, (∀ r, CompNoDoubleResume (k r)) → CompNoDoubleResume (runH va k))
    {t : Comp capSig EvalErr Int} (ht : CompNoDoubleResume t) :
    CompNoDoubleResume (handleComp op runH t) := by
  induction t with
  | done r =>
    cases r with
    | err e => cases e with | doubleResume => exact ht | capViolation _ => trivial | noHandler => trivial
    | ok _ | wait | outOfFuel | blocked => trivial
  | perform opArg next ih =>
    rcases opArg with ⟨op', arg⟩
    unfold handleComp
    cases Nat.beq op' op with
    | true => exact hRun arg (fun r => handleComp op runH (next r)) (fun r => ih r (ht r))
    | false => intro r; exact ih r (ht r)

private theorem CompNoDoubleResume_pure_tok {t : Comp capSig EvalErr Int}
    (ht : CompNoDoubleResume t) (tok : ResumeToken) :
    CompTokenBudget 0 (tokUnits tok) (Comp.bind t fun v => Comp.pure (v, tok)) := by
  induction t with
  | done r =>
    cases r with
    | ok _ =>
      unfold Comp.bind Comp.pure CompTokenBudget
      exact Nat.le_refl _
    | err e =>
      cases e with
      | doubleResume => exact ht
      | capViolation _ | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

private theorem CompNoDoubleResume_resume_consumed {t : Comp capSig EvalErr Int}
    (ht : CompNoDoubleResume t) :
    CompTokenBudget 1 1 (Comp.bind t fun vres => Comp.pure (vres, .consumed)) := by
  induction t with
  | done r =>
    cases r with
    | ok _ => exact Nat.le_refl 1
    | err e =>
      cases e with
      | doubleResume => exact ht
      | capViolation _ | noHandler => trivial
    | wait | outOfFuel | blocked => trivial
  | perform _ next ih =>
    intro r
    exact ih r (ht r)

-- Unified induction proving both:
-- (1) outside any handler (`kRes = none, tok = .available`), `evalExpr` preserves `.available` and never raises `.doubleResume`;
-- (2) inside a handler (`resumeCount e ≤ tokUnits tok`), `evalExpr` respects the static `resumeCount` budget and never raises `.doubleResume`.
theorem evalExpr_linearSafe (e : SExpr) :
    (∀ allowed env, checkHandlersLinear e = true →
      CompTokenBudget 0 1 (evalExpr allowed env none .available e)) ∧
    (∀ allowed env kRes tok,
      (∀ k, kRes = some k → ∀ v, CompNoDoubleResume (k v)) →
      checkHandlersLinear e = true →
      resumeCount e ≤ tokUnits tok →
      CompTokenBudget (resumeCount e) (tokUnits tok) (evalExpr allowed env kRes tok e)) := by
  induction e with
  | lit _ =>
    exact ⟨fun _ _ _ => Nat.le_refl 1, fun _ _ _ _ _ _ _ => Nat.le_refl _⟩
  | var _ =>
    exact ⟨fun _ _ _ => Nat.le_refl 1, fun _ _ _ _ _ _ _ => Nat.le_refl _⟩
  | binOp _ a b iha ihb =>
    constructor
    · intro allowed env hlin
      unfold checkHandlersLinear at hlin
      have ⟨hla, hlb⟩ := Bool.and_eq_true_iff.mp hlin
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (iha.1 allowed env hla)
      intro _ tok1 ht1
      cases tok1 with
      | consumed =>
        change 1 ≤ 0 + 0 at ht1
        exact False.elim (Nat.not_succ_le_zero 0 ht1)
      | available =>
        dsimp only
        apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (ihb.1 allowed env hlb)
        intro _ _ _
        exact Nat.le_refl _
    · intro allowed env kRes tok hk hlin hbud
      unfold checkHandlersLinear at hlin
      have ⟨hla, hlb⟩ := Bool.and_eq_true_iff.mp hlin
      simp only [resumeCount] at hbud ⊢
      unfold evalExpr
      have hba : resumeCount a ≤ tokUnits tok := by omega
      apply CompTokenBudget_bind (iha.2 allowed env kRes tok hk hla hba)
      intro _ tok1 ht1
      have hbb : resumeCount b ≤ tokUnits tok1 := by omega
      dsimp only
      apply CompTokenBudget_bind (b1 := resumeCount b) (b2 := 0)
        (ihb.2 allowed env kRes tok1 hk hlb hbb)
      intro _ _ _
      exact Nat.le_refl _
  | letE x rhs body ihr ihb =>
    constructor
    · intro allowed env hlin
      unfold checkHandlersLinear at hlin
      have ⟨hlr, hlb⟩ := Bool.and_eq_true_iff.mp hlin
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (ihr.1 allowed env hlr)
      intro vr tok1 ht1
      cases tok1 with
      | consumed =>
        change 1 ≤ 0 + 0 at ht1
        exact False.elim (Nat.not_succ_le_zero 0 ht1)
      | available => dsimp only; exact ihb.1 allowed (updateValEnv env x vr) hlb
    · intro allowed env kRes tok hk hlin hbud
      unfold checkHandlersLinear at hlin
      have ⟨hlr, hlb⟩ := Bool.and_eq_true_iff.mp hlin
      simp only [resumeCount] at hbud ⊢
      unfold evalExpr
      have hbr : resumeCount rhs ≤ tokUnits tok := by omega
      apply CompTokenBudget_bind (ihr.2 allowed env kRes tok hk hlr hbr)
      intro vr tok1 ht1
      have hbb : resumeCount body ≤ tokUnits tok1 := by omega
      dsimp only
      exact ihb.2 allowed (updateValEnv env x vr) kRes tok1 hk hlb hbb
  | ifE c t f ihc iht ihf =>
    constructor
    · intro allowed env hlin
      unfold checkHandlersLinear at hlin
      have ⟨hlct, hlf⟩ := Bool.and_eq_true_iff.mp hlin
      have ⟨hlc, hlt⟩ := Bool.and_eq_true_iff.mp hlct
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (ihc.1 allowed env hlc)
      intro vc tok1 ht1
      cases tok1 with
      | consumed =>
        change 1 ≤ 0 + 0 at ht1
        exact False.elim (Nat.not_succ_le_zero 0 ht1)
      | available =>
        dsimp only
        cases intEqB vc 0 with
        | true => exact ihf.1 allowed env hlf
        | false => exact iht.1 allowed env hlt
    · intro allowed env kRes tok hk hlin hbud
      unfold checkHandlersLinear at hlin
      have ⟨hlct, hlf⟩ := Bool.and_eq_true_iff.mp hlin
      have ⟨hlc, hlt⟩ := Bool.and_eq_true_iff.mp hlct
      simp only [resumeCount] at hbud ⊢
      unfold evalExpr
      have hbc : resumeCount c ≤ tokUnits tok := by omega
      apply CompTokenBudget_bind (ihc.2 allowed env kRes tok hk hlc hbc)
      intro vc tok1 ht1
      have hbm : Nat.max (resumeCount t) (resumeCount f) ≤ tokUnits tok1 := by omega
      have hbt : resumeCount t ≤ tokUnits tok1 := Nat.le_trans (Nat.le_max_left _ _) hbm
      have hbf : resumeCount f ≤ tokUnits tok1 := Nat.le_trans (Nat.le_max_right _ _) hbm
      dsimp only
      cases intEqB vc 0 with
      | true =>
        have hres := ihf.2 allowed env kRes tok1 hk hlf hbf
        have hleM : tokUnits tok1 ≤ tokUnits tok1 + (Nat.max (resumeCount t) (resumeCount f) - resumeCount f) := by omega
        have hsh := CompTokenBudget_shift hleM hres
        rw [Nat.sub_add_cancel (Nat.le_max_right _ _)] at hsh
        exact hsh
      | false =>
        have hres := iht.2 allowed env kRes tok1 hk hlt hbt
        have hleM : tokUnits tok1 ≤ tokUnits tok1 + (Nat.max (resumeCount t) (resumeCount f) - resumeCount t) := by omega
        have hsh := CompTokenBudget_shift hleM hres
        rw [Nat.sub_add_cancel (Nat.le_max_left _ _)] at hsh
        exact hsh
  | perform op arg iha =>
    constructor
    · intro allowed env hlin
      unfold checkHandlersLinear at hlin
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (iha.1 allowed env hlin)
      intro _ tok1 _
      dsimp only
      cases capMem op allowed with
      | true => intro _; exact Nat.le_refl _
      | false => trivial
    · intro allowed env kRes tok hk hlin hbud
      unfold checkHandlersLinear at hlin
      simp only [resumeCount] at hbud ⊢
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := resumeCount arg) (b2 := 0)
        (iha.2 allowed env kRes tok hk hlin hbud)
      intro _ _ _
      dsimp only
      cases capMem op allowed with
      | true => intro _; exact Nat.le_refl _
      | false => trivial
  | handle op param body hBody ihb ihh =>
    have hHandleNoDR : ∀ allowed env, checkHandlersLinear (.handle op param body hBody) = true →
        CompNoDoubleResume
          (handleComp op
            (fun va kInner =>
              Comp.bind (evalExpr allowed (updateValEnv env param va) (some kInner) .available hBody)
                fun (vh, _) => Comp.pure vh)
            (Comp.bind (evalExpr (capAdd allowed op) env none .available body) fun (vb, _) => Comp.pure vb)) := by
      intro allowed env hlin
      unfold checkHandlersLinear at hlin
      have ⟨hlbh, hcnt⟩ := Bool.and_eq_true_iff.mp hlin
      have ⟨hlb, hlh⟩ := Bool.and_eq_true_iff.mp hlbh
      have hcntLe : resumeCount hBody ≤ 1 := (natLeB_eq_true_iff _ _).mp hcnt
      apply CompNoDoubleResume_handleComp op
      · intro va kInner hkInner
        have hhBud := ihh.2 allowed (updateValEnv env param va) (some kInner) .available
          (fun k' hk' => by cases hk'; exact hkInner) hlh hcntLe
        exact CompNoDoubleResume_bind (CompTokenBudget_to_noDoubleResume hhBud) (fun _ => trivial)
      · exact CompNoDoubleResume_bind (CompTokenBudget_to_noDoubleResume (ihb.1 (capAdd allowed op) env hlb))
          (fun _ => trivial)
    constructor
    · intro allowed env hlin
      unfold evalExpr
      exact CompNoDoubleResume_pure_tok (hHandleNoDR allowed env hlin) .available
    · intro allowed env _ tok _ hlin _
      simp only [resumeCount]
      unfold evalExpr
      exact CompNoDoubleResume_pure_tok (hHandleNoDR allowed env hlin) tok
  | restrict caps body ihb =>
    constructor
    · intro allowed env hlin
      exact ihb.1 (capInter allowed caps) env hlin
    · intro allowed env kRes tok hk hlin hbud
      exact ihb.2 (capInter allowed caps) env kRes tok hk hlin hbud
  | resume arg iha =>
    constructor
    · intro allowed env hlin
      unfold checkHandlersLinear at hlin
      unfold evalExpr
      apply CompTokenBudget_bind (b1 := 0) (b2 := 0) (iha.1 allowed env hlin)
      intro _ tok1 ht1
      cases tok1 with
      | consumed =>
        change 1 ≤ 0 + 0 at ht1
        exact False.elim (Nat.not_succ_le_zero 0 ht1)
      | available => dsimp only; trivial
    · intro allowed env kRes tok hk hlin hbud
      unfold checkHandlersLinear at hlin
      simp only [resumeCount] at hbud ⊢
      unfold evalExpr
      have hba : resumeCount arg ≤ tokUnits tok := by omega
      apply CompTokenBudget_bind (b1 := resumeCount arg) (b2 := 1)
        (iha.2 allowed env kRes tok hk hlin hba)
      intro va tok1 ht1
      cases tok1 with
      | consumed =>
        change tokUnits tok ≤ 0 + resumeCount arg at ht1
        rw [Nat.zero_add] at ht1
        exact False.elim (Nat.not_succ_le_self (resumeCount arg) (Nat.le_trans hbud ht1))
      | available =>
        dsimp only
        cases hkr : kRes with
        | none => dsimp only; trivial
        | some k =>
          dsimp only
          exact CompNoDoubleResume_resume_consumed (hk k hkr va)

theorem runLinear_noDoubleResume {A : Type} (host : CapOp → Int → Int)
    {t : Comp capSig EvalErr A} (hs : CompNoDoubleResume t) :
    (Effect.runLinear (hostLinearHandler host) t ()).1 ≠ .err .doubleResume := by
  induction t with
  | done r =>
    cases r with
    | err e =>
      cases e with
      | doubleResume => exact False.elim hs
      | capViolation _ | noHandler => intro h; cases h
    | ok _ | wait | outOfFuel | blocked => intro h; cases h
  | perform opArg next ih =>
    rcases opArg with ⟨op', arg⟩
    exact ih (host op' arg) (hs (host op' arg))

-- Theorem 2A: One-Shot Linearity Soundness for Handler Bodies (`checkOneShotResume_sound`).
theorem checkOneShotResume_sound (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (k : ResCont) (hBody : SExpr)
    (hk : ∀ v, CompNoDoubleResume (k v))
    (hchk : checkOneShotResume hBody = true) :
    evalHandlerBody allowed host env k hBody ≠ .err .doubleResume := by
  unfold checkOneShotResume at hchk
  have ⟨hlin, hle⟩ := Bool.and_eq_true_iff.mp hchk
  have hcnt : resumeCount hBody ≤ 1 := (natLeB_eq_true_iff _ _).mp hle
  have hbud := (evalExpr_linearSafe hBody).2 allowed env (some k) .available
    (fun k' hk' => by cases hk'; exact hk) hlin hcnt
  exact runLinear_noDoubleResume host (CompTokenBudget_to_noDoubleResume hbud)

-- Theorem 2B: Top-level programs whose handlers pass `checkHandlersLinear` never trigger `doubleResume`.
theorem checkHandlersLinear_sound (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (e : SExpr) (hlin : checkHandlersLinear e = true) :
    evalWithCaps allowed host env e ≠ .err .doubleResume := by
  have hbud := (evalExpr_linearSafe e).1 allowed env hlin
  have hrun := runLinear_noDoubleResume host (CompTokenBudget_to_noDoubleResume hbud)
  unfold evalWithCaps
  cases h : (Effect.runLinear (hostLinearHandler host)
      (evalExpr allowed env none .available e) ()).1 with
  | ok _ => intro hc; cases hc
  | err e =>
    dsimp only
    intro hc
    cases hc
    exact hrun h
  | wait => intro hc; cases hc
  | outOfFuel => intro hc; cases hc
  | blocked => intro hc; cases hc

-- Theorem 2C: Dynamic resume invocations bounded by static `resumeCount` (≤ 1).
theorem checkOneShotResume_at_most_once (allowed : CapMask) (host : CapOp → Int → Int)
    (env : ValEnv) (k : ResCont) (hBody : SExpr)
    (hk : ∀ v, CompNoDoubleResume (k v))
    (hchk : checkOneShotResume hBody = true)
    (v : Int) (tok' : ResumeToken)
    (hres : evalHandlerBody allowed host env k hBody = .ok (v, tok')) :
    tokUsedCount tok' ≤ resumeCount hBody ∧ tokUsedCount tok' ≤ 1 := by
  unfold checkOneShotResume at hchk
  have ⟨hlin, hle⟩ := Bool.and_eq_true_iff.mp hchk
  have hcnt : resumeCount hBody ≤ 1 := (natLeB_eq_true_iff _ _).mp hle
  have hbud := (evalExpr_linearSafe hBody).2 allowed env (some k) .available
    (fun k' hk' => by cases hk'; exact hk) hlin hcnt
  have hleaf : ∀ {t : Comp capSig EvalErr (Int × ResumeToken)},
      CompTokenBudget (resumeCount hBody) 1 t →
      (Effect.runLinear (hostLinearHandler host) t ()).1 = .ok (v, tok') →
      1 ≤ tokUnits tok' + resumeCount hBody := by
    intro t ht
    induction t with
    | done r =>
      intro hr
      cases r with
      | ok vt =>
        cases hr
        exact ht
      | err _ | wait | outOfFuel | blocked => cases hr
    | perform opArg next ih =>
      rcases opArg with ⟨op', arg⟩
      intro hr
      exact ih (host op' arg) (ht (host op' arg)) hr
  have h1 := hleaf hbud hres
  cases tok' with
  | available => exact ⟨Nat.zero_le _, Nat.zero_le 1⟩
  | consumed =>
    change 1 ≤ 0 + resumeCount hBody at h1
    rw [Nat.zero_add] at h1
    exact ⟨h1, Nat.le_refl 1⟩

-- Theorem 2D: Branch `max` precision — `if cond then resume 1 else resume 2` IS accepted!
theorem if_branches_oneShot_accepted (c : VarId) :
    checkOneShotResume (.ifE (.var c) (.resume (.lit 1)) (.resume (.lit 2))) = true := rfl

-- Theorem 2E: Nested handler shadowing — inner `resume` does not consume outer `resume`!
theorem nested_handler_shadows_resume (op p : Nat) :
    checkOneShotResume
      (.letE 1 (.handle op p (.perform op (.lit 5)) (.resume (.lit 10)))
               (.resume (.var 1))) = true := rfl

/-! ## 3. Structural Subtyping (`schemaIncludes`) & Refinement Schemas (`P-02`, `P-04`) -/

inductive RVal where
  | null
  | bool (b : Bool)
  | int (n : Int)
  | str (s : String)
  | arr (xs : List RVal)
  | record (fields : List (String × RVal))

inductive RPred where
  | pTrue
  | pFalse
  | intGe (lo : Int)
  | intLe (hi : Int)
  | intEq (k : Int)
  | minLen (k : Nat)
  | pAnd (a b : RPred)
  deriving DecidableEq

def RPred.intRange (lo hi : Int) : RPred :=
  .pAnd (.intGe lo) (.intLe hi)

def evalPred : RPred → RVal → Bool
  | .pTrue, _ => true
  | .pFalse, _ => false
  | .intGe lo, .int n => intLeB lo n
  | .intLe hi, .int n => intLeB n hi
  | .intEq k, .int n => intEqB n k
  | .minLen k, .arr xs => natLeB k xs.length
  | .pAnd a b, v => evalPred a v && evalPred b v
  | _, _ => false

def predImpliesAtom : RPred → RPred → Bool
  | .pFalse, _ => true
  | .pAnd a b, c => predImpliesAtom a c || predImpliesAtom b c
  | .intGe a, .intGe b => intLeB b a
  | .intLe a, .intLe b => intLeB a b
  | .intEq k, .intEq m => intEqB k m
  | .intEq k, .intGe lo => intLeB lo k
  | .intEq k, .intLe hi => intLeB k hi
  | .minLen a, .minLen b => natLeB b a
  | _, _ => false

def predImplies (p1 : RPred) : RPred → Bool
  | .pTrue => true
  | .pAnd b c => predImplies p1 b && predImplies p1 c
  | p2 => predImpliesAtom p1 p2

private theorem predImplies_and_left_L (a b q : RPred) (h : predImplies a q = true) :
    predImplies (.pAnd a b) q = true := by
  induction q with
  | pTrue => rfl
  | pAnd c d ihc ihd =>
    simp only [predImplies] at h ⊢
    have ⟨hc, hd⟩ := Bool.and_eq_true_iff.mp h
    rw [ihc hc, ihd hd]
    rfl
  | pFalse | intGe _ | intLe _ | intEq _ | minLen _ =>
    dsimp only [predImplies, predImpliesAtom] at h ⊢
    rw [h]
    rfl

private theorem predImplies_and_left_R (a b q : RPred) (h : predImplies b q = true) :
    predImplies (.pAnd a b) q = true := by
  induction q with
  | pTrue => rfl
  | pAnd c d ihc ihd =>
    simp only [predImplies] at h ⊢
    have ⟨hc, hd⟩ := Bool.and_eq_true_iff.mp h
    rw [ihc hc, ihd hd]
    rfl
  | pFalse | intGe _ | intLe _ | intEq _ | minLen _ =>
    dsimp only [predImplies, predImpliesAtom] at h ⊢
    rw [h]
    exact Bool.or_true _

theorem predImplies_refl (p : RPred) : predImplies p p = true := by
  induction p with
  | pTrue => rfl
  | pFalse => rfl
  | intGe a => exact (intLeB_eq_true_iff a a).mpr (Int.le_refl a)
  | intLe a => exact (intLeB_eq_true_iff a a).mpr (Int.le_refl a)
  | intEq k => exact (intEqB_eq_true_iff k k).mpr rfl
  | minLen k => exact (natLeB_eq_true_iff k k).mpr (Nat.le_refl k)
  | pAnd a b iha ihb =>
    simp only [predImplies]
    rw [predImplies_and_left_L a b a iha, predImplies_and_left_R a b b ihb]
    rfl

private theorem predImpliesAtom_sound (p1 p2 : RPred) (v : RVal)
    (himp : predImpliesAtom p1 p2 = true) (h1 : evalPred p1 v = true) :
    evalPred p2 v = true := by
  induction p1 with
  | pFalse => cases h1
  | pTrue => cases himp
  | pAnd a b iha ihb =>
    simp only [predImpliesAtom] at himp
    simp only [evalPred] at h1
    have ⟨ha, hb⟩ := Bool.and_eq_true_iff.mp h1
    cases Bool.or_eq_true_iff.mp himp with
    | inl h => exact iha h ha
    | inr h => exact ihb h hb
  | intGe a =>
    cases p2 with
    | intGe lo =>
      cases v with
      | int n =>
        have hba := (intLeB_eq_true_iff lo a).mp himp
        have han := (intLeB_eq_true_iff a n).mp h1
        exact (intLeB_eq_true_iff lo n).mpr (Int.le_trans hba han)
      | null | bool _ | str _ | arr _ | record _ => cases h1
    | pTrue | pFalse | intLe _ | intEq _ | minLen _ | pAnd _ _ => cases himp
  | intLe a =>
    cases p2 with
    | intLe hi =>
      cases v with
      | int n =>
        have hab := (intLeB_eq_true_iff a hi).mp himp
        have hna := (intLeB_eq_true_iff n a).mp h1
        exact (intLeB_eq_true_iff n hi).mpr (Int.le_trans hna hab)
      | null | bool _ | str _ | arr _ | record _ => cases h1
    | pTrue | pFalse | intGe _ | intEq _ | minLen _ | pAnd _ _ => cases himp
  | intEq k =>
    cases p2 with
    | intEq m =>
      cases v with
      | int n =>
        have hkm := (intEqB_eq_true_iff k m).mp himp
        have hnk := (intEqB_eq_true_iff n k).mp h1
        exact (intEqB_eq_true_iff n m).mpr (hnk.trans hkm)
      | null | bool _ | str _ | arr _ | record _ => cases h1
    | intGe lo =>
      cases v with
      | int n =>
        have hlk := (intLeB_eq_true_iff lo k).mp himp
        have hnk := (intEqB_eq_true_iff n k).mp h1
        rw [hnk]
        exact (intLeB_eq_true_iff lo k).mpr hlk
      | null | bool _ | str _ | arr _ | record _ => cases h1
    | intLe hi =>
      cases v with
      | int n =>
        have hkh := (intLeB_eq_true_iff k hi).mp himp
        have hnk := (intEqB_eq_true_iff n k).mp h1
        rw [hnk]
        exact (intLeB_eq_true_iff k hi).mpr hkh
      | null | bool _ | str _ | arr _ | record _ => cases h1
    | pTrue | pFalse | minLen _ | pAnd _ _ => cases himp
  | minLen k =>
    cases p2 with
    | minLen m =>
      cases v with
      | arr xs =>
        have hmk := (natLeB_eq_true_iff m k).mp himp
        have hkx := (natLeB_eq_true_iff k xs.length).mp h1
        exact (natLeB_eq_true_iff m xs.length).mpr (Nat.le_trans hmk hkx)
      | null | bool _ | int _ | str _ | record _ => cases h1
    | pTrue | pFalse | intGe _ | intLe _ | intEq _ | pAnd _ _ => cases himp

theorem predImplies_sound (p1 p2 : RPred) (v : RVal)
    (himp : predImplies p1 p2 = true) (h1 : evalPred p1 v = true) :
    evalPred p2 v = true := by
  induction p2 with
  | pTrue => rfl
  | pAnd b c ihb ihc =>
    simp only [predImplies] at himp
    have ⟨hb, hc⟩ := Bool.and_eq_true_iff.mp himp
    simp only [evalPred]
    rw [ihb hb, ihc hc]
    rfl
  | pFalse | intGe _ | intLe _ | intEq _ | minLen _ =>
    exact predImpliesAtom_sound p1 _ v himp h1

private theorem predImpliesAtom_pFalse_any (p1 q : RPred)
    (hf : predImpliesAtom p1 .pFalse = true) : predImpliesAtom p1 q = true := by
  induction p1 with
  | pFalse => rfl
  | pAnd a b iha ihb =>
    simp only [predImpliesAtom] at hf ⊢
    cases Bool.or_eq_true_iff.mp hf with
    | inl h => rw [iha h]; rfl
    | inr h => rw [ihb h]; exact Bool.or_true _
  | pTrue | intGe _ | intLe _ | intEq _ | minLen _ => cases hf

private theorem predImpliesAtom_trans_step {p2 p3 : RPred}
    (h23 : predImpliesAtom p2 p3 = true) :
    ∀ p1 : RPred, predImpliesAtom p1 p2 = true → predImpliesAtom p1 p3 = true := by
  intro p1 h12
  induction p1 with
  | pFalse => rfl
  | pAnd a1 a2 ih1 ih2 =>
    simp only [predImpliesAtom] at h12 ⊢
    cases Bool.or_eq_true_iff.mp h12 with
    | inl h => rw [ih1 h]; rfl
    | inr h => rw [ih2 h]; exact Bool.or_true _
  | pTrue => cases h12
  | intGe a =>
    cases p2 with
    | intGe b =>
      cases p3 with
      | intGe c =>
        exact (intLeB_eq_true_iff c a).mpr
          (Int.le_trans ((intLeB_eq_true_iff c b).mp h23) ((intLeB_eq_true_iff b a).mp h12))
      | pTrue | pFalse | intLe _ | intEq _ | minLen _ | pAnd _ _ => cases h23
    | pTrue | pFalse | intLe _ | intEq _ | minLen _ | pAnd _ _ => cases h12
  | intLe a =>
    cases p2 with
    | intLe b =>
      cases p3 with
      | intLe c =>
        exact (intLeB_eq_true_iff a c).mpr
          (Int.le_trans ((intLeB_eq_true_iff a b).mp h12) ((intLeB_eq_true_iff b c).mp h23))
      | pTrue | pFalse | intGe _ | intEq _ | minLen _ | pAnd _ _ => cases h23
    | pTrue | pFalse | intGe _ | intEq _ | minLen _ | pAnd _ _ => cases h12
  | intEq k =>
    cases p2 with
    | intEq m =>
      have hkm := (intEqB_eq_true_iff k m).mp h12
      subst hkm
      exact h23
    | intGe a =>
      cases p3 with
      | intGe b =>
        exact (intLeB_eq_true_iff b k).mpr
          (Int.le_trans ((intLeB_eq_true_iff b a).mp h23) ((intLeB_eq_true_iff a k).mp h12))
      | pTrue | pFalse | intLe _ | intEq _ | minLen _ | pAnd _ _ => cases h23
    | intLe a =>
      cases p3 with
      | intLe b =>
        exact (intLeB_eq_true_iff k b).mpr
          (Int.le_trans ((intLeB_eq_true_iff k a).mp h12) ((intLeB_eq_true_iff a b).mp h23))
      | pTrue | pFalse | intGe _ | intEq _ | minLen _ | pAnd _ _ => cases h23
    | pTrue | pFalse | minLen _ | pAnd _ _ => cases h12
  | minLen a =>
    cases p2 with
    | minLen b =>
      cases p3 with
      | minLen c =>
        exact (natLeB_eq_true_iff c a).mpr
          (Nat.le_trans ((natLeB_eq_true_iff c b).mp h23) ((natLeB_eq_true_iff b a).mp h12))
      | pTrue | pFalse | intGe _ | intLe _ | intEq _ | pAnd _ _ => cases h23
    | pTrue | pFalse | intGe _ | intLe _ | intEq _ | pAnd _ _ => cases h12

private theorem predImpliesAtom_trans (p1 p2 p3 : RPred)
    (h12 : predImplies p1 p2 = true) (h23 : predImpliesAtom p2 p3 = true) :
    predImpliesAtom p1 p3 = true := by
  induction p2 with
  | pTrue => cases h23
  | pFalse => exact predImpliesAtom_pFalse_any p1 p3 h12
  | pAnd b1 b2 ih1 ih2 =>
    simp only [predImplies] at h12
    have ⟨h1b1, h1b2⟩ := Bool.and_eq_true_iff.mp h12
    simp only [predImpliesAtom] at h23
    cases Bool.or_eq_true_iff.mp h23 with
    | inl hb1 => exact ih1 h1b1 hb1
    | inr hb2 => exact ih2 h1b2 hb2
  | intGe _ | intLe _ | intEq _ | minLen _ =>
    exact predImpliesAtom_trans_step h23 p1 h12

theorem predImplies_trans {p1 p2 p3 : RPred}
    (h12 : predImplies p1 p2 = true) (h23 : predImplies p2 p3 = true) :
    predImplies p1 p3 = true := by
  induction p3 with
  | pTrue => rfl
  | pAnd c1 c2 ih1 ih2 =>
    simp only [predImplies] at h23 ⊢
    have ⟨hc1, hc2⟩ := Bool.and_eq_true_iff.mp h23
    rw [ih1 hc1, ih2 hc2]
    rfl
  | pFalse | intGe _ | intLe _ | intEq _ | minLen _ =>
    exact predImpliesAtom_trans p1 p2 _ h12 h23

/-! ### Structured Schemas (`RSchema`), Membership (`fitsR`), and Subtyping (`schemaIncludes`) -/

inductive RecordKind where
  | openRec
  | closedRec
  deriving DecidableEq

inductive RSchema where
  | sAny
  | sBot
  | sNull
  | sBool
  | sInt
  | sStr
  | sArr (elem : RSchema)
  | sRec (kind : RecordKind) (fields : List (String × RSchema))
  | sUnion (a b : RSchema)
  | sRefine (base : RSchema) (pred : RPred)

def lookupRField (k : String) : List (String × RVal) → Option RVal
  | [] => none
  | (k', v) :: rest => if strEqB k k' then some v else lookupRField k rest

def hasSchemaKey (k : String) : List (String × RSchema) → Bool
  | [] => false
  | (k', _) :: rest => if strEqB k k' then true else hasSchemaKey k rest

def allKeysInSchema (vfs : List (String × RVal)) (sfs : List (String × RSchema)) : Bool :=
  match vfs with
  | [] => true
  | (k, _) :: rest => hasSchemaKey k sfs && allKeysInSchema rest sfs

def keysSubset (fs1 fs2 : List (String × RSchema)) : Bool :=
  match fs1 with
  | [] => true
  | (k, _) :: rest => hasSchemaKey k fs2 && keysSubset rest fs2

def kindSub : RecordKind → RecordKind → Bool
  | _, .openRec => true
  | .closedRec, .closedRec => true
  | .openRec, .closedRec => false

theorem hasSchemaKey_of_mem {k : String} {s : RSchema} {fs : List (String × RSchema)}
    (hmem : (k, s) ∈ fs) : hasSchemaKey k fs = true := by
  induction fs with
  | nil => cases hmem
  | cons kv rest ih =>
    rcases kv with ⟨k', s'⟩
    unfold hasSchemaKey
    cases hmem with
    | head => rw [strEqB_refl]; rfl
    | tail _ hrest =>
      cases strEqB k k' with
      | true => rfl
      | false => exact ih hrest

theorem hasSchemaKey_iff_exists (k : String) (fs : List (String × RSchema)) :
    hasSchemaKey k fs = true ↔ ∃ s, (k, s) ∈ fs := by
  induction fs with
  | nil =>
    exact ⟨fun h => Bool.noConfusion h, fun ⟨_, hm⟩ => by cases hm⟩
  | cons kv rest ih =>
    rcases kv with ⟨k', s'⟩
    unfold hasSchemaKey
    cases heq : strEqB k k' with
    | true =>
      have hk : k = k' := (strEqB_eq_true_iff k k').mp heq
      subst hk
      exact ⟨fun _ => ⟨s', List.Mem.head rest⟩, fun _ => rfl⟩
    | false =>
      constructor
      · intro hr
        rcases ih.mp hr with ⟨s, hs⟩
        exact ⟨s, List.Mem.tail _ hs⟩
      · intro ⟨s, hs⟩
        cases hs with
        | head =>
          rw [strEqB_refl] at heq
          exact Bool.noConfusion heq
        | tail _ hrest => exact ih.mpr ⟨s, hrest⟩

theorem keysSubset_iff (fs1 fs2 : List (String × RSchema)) :
    keysSubset fs1 fs2 = true ↔ ∀ k s, (k, s) ∈ fs1 → hasSchemaKey k fs2 = true := by
  induction fs1 with
  | nil =>
    exact ⟨(fun _ _ _ hm => by cases hm), fun _ => rfl⟩
  | cons kv rest ih =>
    rcases kv with ⟨k1, s1⟩
    unfold keysSubset
    rw [Bool.and_eq_true_iff, ih]
    constructor
    · intro ⟨hk1, hrest⟩ k s hm
      cases hm with
      | head => exact hk1
      | tail _ hr => exact hrest k s hr
    · intro hall
      exact ⟨hall k1 s1 (List.Mem.head rest), fun k s hr => hall k s (List.Mem.tail _ hr)⟩

theorem keysSubset_refl (fs : List (String × RSchema)) : keysSubset fs fs = true :=
  (keysSubset_iff fs fs).mpr (fun _ _ hm => hasSchemaKey_of_mem hm)

theorem keysSubset_trans {fs1 fs2 fs3 : List (String × RSchema)}
    (h12 : keysSubset fs1 fs2 = true) (h23 : keysSubset fs2 fs3 = true) :
    keysSubset fs1 fs3 = true := by
  apply (keysSubset_iff fs1 fs3).mpr
  intro k s hm1
  have h2 := (keysSubset_iff fs1 fs2).mp h12 k s hm1
  rcases (hasSchemaKey_iff_exists k fs2).mp h2 with ⟨s2, hm2⟩
  exact (keysSubset_iff fs2 fs3).mp h23 k s2 hm2

theorem allKeysInSchema_mono {vfs : List (String × RVal)} {fs1 fs2 : List (String × RSchema)}
    (hsub : keysSubset fs1 fs2 = true) (hall : allKeysInSchema vfs fs1 = true) :
    allKeysInSchema vfs fs2 = true := by
  induction vfs with
  | nil => rfl
  | cons kv rest ih =>
    rcases kv with ⟨k, v⟩
    unfold allKeysInSchema at hall ⊢
    have ⟨hk, hrest⟩ := Bool.and_eq_true_iff.mp hall
    rcases (hasSchemaKey_iff_exists k fs1).mp hk with ⟨s1, hm1⟩
    have hk2 := (keysSubset_iff fs1 fs2).mp hsub k s1 hm1
    rw [hk2, ih hrest]
    rfl

mutual
def fitsR : RVal → RSchema → Bool
  | _, .sAny => true
  | _, .sBot => false
  | .null, .sNull => true
  | .bool _, .sBool => true
  | .int _, .sInt => true
  | .str _, .sStr => true
  | .arr xs, .sArr elem => fitsRList xs elem
  | .record vfs, .sRec kind sfs =>
      fitsRFields vfs sfs &&
      (match kind with | .openRec => true | .closedRec => allKeysInSchema vfs sfs)
  | v, .sUnion a b => fitsR v a || fitsR v b
  | v, .sRefine base pred => fitsR v base && evalPred pred v
  | _, _ => false

def fitsRList : List RVal → RSchema → Bool
  | [], _ => true
  | x :: xs, s => fitsR x s && fitsRList xs s

def fitsRFields : List (String × RVal) → List (String × RSchema) → Bool
  | _, [] => true
  | vfs, (k, s) :: rest =>
      (match lookupRField k vfs with
       | some v => fitsR v s
       | none => false) &&
      fitsRFields vfs rest
end

mutual
def schemaIncludes (s1 s2 : RSchema) : Bool :=
  match s1, s2 with
  | _, .sAny => true
  | .sBot, _ => true
  | .sUnion a b, s => schemaIncludes a s && schemaIncludes b s
  | .sRefine b1 p1, .sRefine b2 p2 =>
      (schemaIncludes b1 b2 && predImplies p1 p2) || schemaIncludes b1 (.sRefine b2 p2)
  | .sRefine b1 p1, .sUnion a b =>
      schemaIncludes (.sRefine b1 p1) a || schemaIncludes (.sRefine b1 p1) b ||
      schemaIncludes b1 (.sUnion a b)
  | .sRefine b1 _, s => schemaIncludes b1 s
  | s, .sUnion a b => schemaIncludes s a || schemaIncludes s b
  | s, .sRefine b2 p2 => schemaIncludes s b2 && predImplies .pTrue p2
  | .sNull, .sNull => true
  | .sBool, .sBool => true
  | .sInt, .sInt => true
  | .sStr, .sStr => true
  | .sArr e1, .sArr e2 => schemaIncludes e1 e2
  | .sRec k1 fs1, .sRec k2 fs2 =>
      kindSub k1 k2 &&
      fieldsInclude fs1 fs2 &&
      (match k2 with | .openRec => true | .closedRec => keysSubset fs1 fs2)
  | _, _ => false
termination_by sizeOf s1 + sizeOf s2

def fieldsInclude (fs1 fs2 : List (String × RSchema)) : Bool :=
  match fs2 with
  | [] => true
  | (k, s2) :: rest => fieldMatch fs1 k s2 && fieldsInclude fs1 rest
termination_by sizeOf fs1 + sizeOf fs2

def fieldMatch (fs1 : List (String × RSchema)) (k : String) (s2 : RSchema) : Bool :=
  match fs1 with
  | [] => false
  | (k1, s1) :: rest => (strEqB k1 k && schemaIncludes s1 s2) || fieldMatch rest k s2
termination_by sizeOf fs1 + sizeOf s2
end

private theorem sizeOf_mem_fields {k : String} {s : RSchema} {fs : List (String × RSchema)}
    (hm : (k, s) ∈ fs) : sizeOf s < sizeOf fs := by
  induction fs with
  | nil => cases hm
  | cons kv rest ih =>
    cases hm with
    | head => simp; omega
    | tail _ hr =>
      have h := ih hr
      simp; omega

theorem fieldMatch_iff (fs1 : List (String × RSchema)) (k : String) (s2 : RSchema) :
    fieldMatch fs1 k s2 = true ↔ ∃ s1, (k, s1) ∈ fs1 ∧ schemaIncludes s1 s2 = true := by
  induction fs1 with
  | nil =>
    unfold fieldMatch
    exact ⟨fun h => Bool.noConfusion h, fun ⟨_, hm, _⟩ => by cases hm⟩
  | cons kv rest ih =>
    rcases kv with ⟨k1, s1⟩
    unfold fieldMatch
    rw [Bool.or_eq_true_iff, Bool.and_eq_true_iff, strEqB_eq_true_iff, ih]
    constructor
    · intro hor
      cases hor with
      | inl h =>
        rcases h with ⟨heq, hinc⟩
        subst heq
        exact ⟨s1, List.Mem.head rest, hinc⟩
      | inr h =>
        rcases h with ⟨s1', hm, hinc⟩
        exact ⟨s1', List.Mem.tail _ hm, hinc⟩
    · intro ⟨s1', hm, hinc⟩
      cases hm with
      | head => exact Or.inl ⟨rfl, hinc⟩
      | tail _ hr => exact Or.inr ⟨s1', hr, hinc⟩

theorem fieldsInclude_iff (fs1 fs2 : List (String × RSchema)) :
    fieldsInclude fs1 fs2 = true ↔
      ∀ k s2, (k, s2) ∈ fs2 → ∃ s1, (k, s1) ∈ fs1 ∧ schemaIncludes s1 s2 = true := by
  induction fs2 with
  | nil =>
    unfold fieldsInclude
    exact ⟨(fun _ _ _ hm => by cases hm), fun _ => rfl⟩
  | cons kv rest ih =>
    rcases kv with ⟨k, s2⟩
    unfold fieldsInclude
    rw [Bool.and_eq_true_iff, fieldMatch_iff, ih]
    constructor
    · intro ⟨hhead, hrest⟩ k' s2' hm
      cases hm with
      | head => exact hhead
      | tail _ hr => exact hrest k' s2' hr
    · intro hall
      exact ⟨hall k s2 (List.Mem.head rest), fun k' s2' hr => hall k' s2' (List.Mem.tail _ hr)⟩

private def IsAtomSchema : RSchema → Prop
  | .sAny | .sNull | .sBool | .sInt | .sStr | .sArr _ | .sRec _ _ => True
  | .sBot | .sUnion _ _ | .sRefine _ _ => False

private inductive SchemaClass (s : RSchema) where
  | isBot (h : s = .sBot)
  | isUnion (a b : RSchema) (h : s = .sUnion a b)
  | isRefine (b : RSchema) (p : RPred) (h : s = .sRefine b p)
  | isAtom (ha : IsAtomSchema s)

private def classifySchema : (s : RSchema) → SchemaClass s
  | .sBot => .isBot rfl
  | .sUnion a b => .isUnion a b rfl
  | .sRefine b p => .isRefine b p rfl
  | .sAny => .isAtom trivial
  | .sNull => .isAtom trivial
  | .sBool => .isAtom trivial
  | .sInt => .isAtom trivial
  | .sStr => .isAtom trivial
  | .sArr _ => .isAtom trivial
  | .sRec _ _ => .isAtom trivial

private def decIsAny : (s : RSchema) → s = .sAny ∨ s ≠ .sAny
  | .sAny => .inl rfl
  | .sBot => .inr (fun h => RSchema.noConfusion h)
  | .sNull => .inr (fun h => RSchema.noConfusion h)
  | .sBool => .inr (fun h => RSchema.noConfusion h)
  | .sInt => .inr (fun h => RSchema.noConfusion h)
  | .sStr => .inr (fun h => RSchema.noConfusion h)
  | .sArr _ => .inr (fun h => RSchema.noConfusion h)
  | .sRec _ _ => .inr (fun h => RSchema.noConfusion h)
  | .sUnion _ _ => .inr (fun h => RSchema.noConfusion h)
  | .sRefine _ _ => .inr (fun h => RSchema.noConfusion h)

private theorem schemaIncludes_sAny_right (s : RSchema) :
    schemaIncludes s .sAny = true := by
  cases s <;> simp only [schemaIncludes]

private theorem schemaIncludes_sBot_left (s : RSchema) :
    schemaIncludes .sBot s = true := by
  cases s <;> simp only [schemaIncludes]

private theorem schemaIncludes_sUnion_left_iff (a b s : RSchema) :
    schemaIncludes (.sUnion a b) s = true ↔
      schemaIncludes a s = true ∧ schemaIncludes b s = true := by
  cases s with
  | sAny =>
    rw [schemaIncludes_sAny_right, schemaIncludes_sAny_right, schemaIncludes_sAny_right]
    exact ⟨fun _ => ⟨rfl, rfl⟩, fun _ => rfl⟩
  | sBot | sNull | sBool | sInt | sStr | sArr _ | sRec _ _ | sUnion _ _ | sRefine _ _ =>
    simp only [schemaIncludes, Bool.and_eq_true_iff]

private theorem schemaIncludes_sBot_right_false {s : RSchema} (ha : IsAtomSchema s) :
    schemaIncludes s .sBot = false := by
  cases s <;> first | exact False.elim ha | simp only [schemaIncludes]

private theorem schemaIncludes_sUnion_right_iff {s : RSchema} (ha : IsAtomSchema s)
    (a b : RSchema) :
    schemaIncludes s (.sUnion a b) = true ↔
      schemaIncludes s a = true ∨ schemaIncludes s b = true := by
  cases s <;> first | exact False.elim ha | simp only [schemaIncludes, Bool.or_eq_true_iff]

private theorem schemaIncludes_sRefine_right_iff {s : RSchema} (ha : IsAtomSchema s)
    (b2 : RSchema) (p2 : RPred) :
    schemaIncludes s (.sRefine b2 p2) = true ↔
      schemaIncludes s b2 = true ∧ predImplies .pTrue p2 = true := by
  cases s <;> first | exact False.elim ha | simp only [schemaIncludes, Bool.and_eq_true_iff]

private theorem schemaIncludes_sRefine_elim {b1 : RSchema} {p1 : RPred} {s2 : RSchema}
    (h : schemaIncludes (.sRefine b1 p1) s2 = true) :
    schemaIncludes b1 s2 = true ∨
    (∃ b2 p2, s2 = .sRefine b2 p2 ∧ schemaIncludes b1 b2 = true ∧ predImplies p1 p2 = true) ∨
    (∃ a b, s2 = .sUnion a b ∧
      (schemaIncludes (.sRefine b1 p1) a = true ∨ schemaIncludes (.sRefine b1 p1) b = true)) := by
  cases s2 with
  | sAny => exact Or.inl (schemaIncludes_sAny_right b1)
  | sRefine b2 p2 =>
    simp only [schemaIncludes, Bool.or_eq_true_iff, Bool.and_eq_true_iff] at h
    cases h with
    | inl hp => exact Or.inr (Or.inl ⟨b2, p2, rfl, hp.1, hp.2⟩)
    | inr hb => exact Or.inl hb
  | sUnion a b =>
    simp only [schemaIncludes, Bool.or_eq_true_iff] at h
    cases h with
    | inl hab => exact Or.inr (Or.inr ⟨a, b, rfl, hab⟩)
    | inr hb => exact Or.inl hb
  | sBot | sNull | sBool | sInt | sStr | sArr _ | sRec _ _ =>
    simp only [schemaIncludes] at h
    exact Or.inl h

private theorem schemaIncludes_atom_atom_elim {s1 s2 : RSchema}
    (ha1 : IsAtomSchema s1) (ha2 : IsAtomSchema s2) (hne : s2 ≠ .sAny)
    (h : schemaIncludes s1 s2 = true) :
    (s1 = .sNull ∧ s2 = .sNull) ∨
    (s1 = .sBool ∧ s2 = .sBool) ∨
    (s1 = .sInt ∧ s2 = .sInt) ∨
    (s1 = .sStr ∧ s2 = .sStr) ∨
    (∃ e1 e2, s1 = .sArr e1 ∧ s2 = .sArr e2 ∧ schemaIncludes e1 e2 = true) ∨
    (∃ k1 fs1 k2 fs2, s1 = .sRec k1 fs1 ∧ s2 = .sRec k2 fs2 ∧
      kindSub k1 k2 = true ∧ fieldsInclude fs1 fs2 = true ∧
      (match k2 with | .openRec => true | .closedRec => keysSubset fs1 fs2) = true) := by
  cases s1 <;> first
  | exact False.elim ha1
  | (cases s2 <;> first
    | exact False.elim ha2
    | exact absurd rfl hne
    | (unfold schemaIncludes at h; exact Bool.noConfusion h)
    | (unfold schemaIncludes at h; first
      | exact Or.inl ⟨rfl, rfl⟩
      | exact Or.inr (Or.inl ⟨rfl, rfl⟩)
      | exact Or.inr (Or.inr (Or.inl ⟨rfl, rfl⟩))
      | exact Or.inr (Or.inr (Or.inr (Or.inl ⟨rfl, rfl⟩)))
      | exact Or.inr (Or.inr (Or.inr (Or.inr (Or.inl ⟨_, _, rfl, rfl, h⟩))))
      | (have ⟨hkf, hks⟩ := Bool.and_eq_true_iff.mp h
         have ⟨hk, hfi⟩ := Bool.and_eq_true_iff.mp hkf
         exact Or.inr (Or.inr (Or.inr (Or.inr (Or.inr ⟨_, _, _, _, rfl, rfl, hk, hfi, hks⟩)))))))

private theorem schemaIncludes_union_right_L_aux (n : Nat) :
    ∀ s a b : RSchema, sizeOf s ≤ n →
      schemaIncludes s a = true → schemaIncludes s (.sUnion a b) = true := by
  induction n with
  | zero =>
    intro s _ _ hle
    have hpos : 0 < sizeOf s := by cases s <;> simp <;> omega
    omega
  | succ n ih =>
    intro s a b hle h
    cases classifySchema s with
    | isBot hs => subst hs; exact schemaIncludes_sBot_left _
    | isUnion x y hs =>
      subst hs
      have ⟨hx, hy⟩ := (schemaIncludes_sUnion_left_iff x y a).mp h
      exact (schemaIncludes_sUnion_left_iff x y (.sUnion a b)).mpr
        ⟨ih x a b (by simp at hle; omega) hx, ih y a b (by simp at hle; omega) hy⟩
    | isRefine b1 p1 hs =>
      subst hs
      simp only [schemaIncludes, Bool.or_eq_true_iff]
      exact Or.inl (Or.inl h)
    | isAtom ha =>
      exact (schemaIncludes_sUnion_right_iff ha a b).mpr (Or.inl h)

private theorem schemaIncludes_union_right_L (s a b : RSchema)
    (h : schemaIncludes s a = true) : schemaIncludes s (.sUnion a b) = true :=
  schemaIncludes_union_right_L_aux (sizeOf s) s a b (Nat.le_refl _) h

private theorem schemaIncludes_union_right_R_aux (n : Nat) :
    ∀ s a b : RSchema, sizeOf s ≤ n →
      schemaIncludes s b = true → schemaIncludes s (.sUnion a b) = true := by
  induction n with
  | zero =>
    intro s _ _ hle
    have hpos : 0 < sizeOf s := by cases s <;> simp <;> omega
    omega
  | succ n ih =>
    intro s a b hle h
    cases classifySchema s with
    | isBot hs => subst hs; exact schemaIncludes_sBot_left _
    | isUnion x y hs =>
      subst hs
      have ⟨hx, hy⟩ := (schemaIncludes_sUnion_left_iff x y b).mp h
      exact (schemaIncludes_sUnion_left_iff x y (.sUnion a b)).mpr
        ⟨ih x a b (by simp at hle; omega) hx, ih y a b (by simp at hle; omega) hy⟩
    | isRefine b1 p1 hs =>
      subst hs
      simp only [schemaIncludes, Bool.or_eq_true_iff]
      exact Or.inl (Or.inr h)
    | isAtom ha =>
      exact (schemaIncludes_sUnion_right_iff ha a b).mpr (Or.inr h)

private theorem schemaIncludes_union_right_R (s a b : RSchema)
    (h : schemaIncludes s b = true) : schemaIncludes s (.sUnion a b) = true :=
  schemaIncludes_union_right_R_aux (sizeOf s) s a b (Nat.le_refl _) h

private theorem schemaIncludes_refl_aux (n : Nat) :
    ∀ s : RSchema, sizeOf s ≤ n → schemaIncludes s s = true := by
  induction n with
  | zero =>
    intro s hle
    have hpos : 0 < sizeOf s := by cases s <;> simp <;> omega
    omega
  | succ n ih =>
    intro s hle
    cases s with
    | sAny | sBot | sNull | sBool | sInt | sStr => simp only [schemaIncludes]
    | sArr e =>
      simp only [schemaIncludes]
      exact ih e (by simp at hle; omega)
    | sRec k fs =>
      unfold schemaIncludes
      have hk : kindSub k k = true := by cases k <;> rfl
      have hfi : fieldsInclude fs fs = true := by
        apply (fieldsInclude_iff fs fs).mpr
        intro key sc hm
        have hlt := sizeOf_mem_fields hm
        exact ⟨sc, hm, ih sc (by simp at hle; omega)⟩
      rw [hk, hfi]
      cases k with
      | openRec => rfl
      | closedRec => rw [keysSubset_refl fs]; rfl
    | sUnion a b =>
      have ha := ih a (by simp at hle; omega)
      have hb := ih b (by simp at hle; omega)
      exact (schemaIncludes_sUnion_left_iff a b (.sUnion a b)).mpr
        ⟨schemaIncludes_union_right_L a a b ha, schemaIncludes_union_right_R b a b hb⟩
    | sRefine b p =>
      simp only [schemaIncludes]
      have hb := ih b (by simp at hle; omega)
      rw [hb, predImplies_refl p]
      rfl

-- Theorem 3A: Reflexivity of Structural Subtyping (`schemaIncludes_refl`).
theorem schemaIncludes_refl (s : RSchema) : schemaIncludes s s = true :=
  schemaIncludes_refl_aux (sizeOf s) s (Nat.le_refl _)

private theorem schemaIncludes_refine_left (b1 : RSchema) (p1 : RPred) (s : RSchema)
    (hb : schemaIncludes b1 s = true) : schemaIncludes (.sRefine b1 p1) s = true := by
  cases s with
  | sAny => exact schemaIncludes_sAny_right _
  | sRefine b2 p2 =>
    simp only [schemaIncludes]
    rw [hb]
    exact Bool.or_true _
  | sUnion a b =>
    simp only [schemaIncludes]
    rw [hb]
    exact Bool.or_true _
  | sBot | sNull | sBool | sInt | sStr | sArr _ | sRec _ _ =>
    simp only [schemaIncludes]
    exact hb

private theorem schemaIncludes_trans_aux (n : Nat) :
    ∀ s1 s2 s3 : RSchema, sizeOf s1 + sizeOf s2 + sizeOf s3 ≤ n →
      schemaIncludes s1 s2 = true → schemaIncludes s2 s3 = true → schemaIncludes s1 s3 = true := by
  induction n with
  | zero =>
    intro s1 _ _ hle
    have hpos : 0 < sizeOf s1 := by cases s1 <;> simp <;> omega
    omega
  | succ n ih =>
    intro s1 s2 s3 hle h12 h23
    cases classifySchema s1 with
    | isBot hs1 => subst hs1; exact schemaIncludes_sBot_left s3
    | isUnion a b hs1 =>
      subst hs1
      have ⟨ha, hb⟩ := (schemaIncludes_sUnion_left_iff a b s2).mp h12
      exact (schemaIncludes_sUnion_left_iff a b s3).mpr
        ⟨ih a s2 s3 (by simp at hle; omega) ha h23,
         ih b s2 s3 (by simp at hle; omega) hb h23⟩
    | isRefine b1 p1 hs1 =>
      subst hs1
      rcases schemaIncludes_sRefine_elim h12 with hb1 | ⟨b2, p2, hs2, hb12, hp12⟩ | ⟨x, y, hs2, hxy⟩
      · exact schemaIncludes_refine_left b1 p1 s3
          (ih b1 s2 s3 (by simp at hle; omega) hb1 h23)
      · subst hs2
        rcases schemaIncludes_sRefine_elim h23 with hb2 | ⟨b3, p3, hs3, hb23, hp23⟩ | ⟨u, v, hs3, huv⟩
        · exact schemaIncludes_refine_left b1 p1 s3
            (ih b1 b2 s3 (by simp at hle; omega) hb12 hb2)
        · subst hs3
          simp only [schemaIncludes, Bool.or_eq_true_iff, Bool.and_eq_true_iff]
          exact Or.inl ⟨ih b1 b2 b3 (by simp at hle; omega) hb12 hb23, predImplies_trans hp12 hp23⟩
        · subst hs3
          cases huv with
          | inl hu =>
            exact schemaIncludes_union_right_L (.sRefine b1 p1) u v
              (ih (.sRefine b1 p1) (.sRefine b2 p2) u (by simp at hle ⊢; omega) h12 hu)
          | inr hv =>
            exact schemaIncludes_union_right_R (.sRefine b1 p1) u v
              (ih (.sRefine b1 p1) (.sRefine b2 p2) v (by simp at hle ⊢; omega) h12 hv)
      · subst hs2
        have ⟨hx, hy⟩ := (schemaIncludes_sUnion_left_iff x y s3).mp h23
        cases hxy with
        | inl h1x => exact ih (.sRefine b1 p1) x s3 (by simp at hle ⊢; omega) h1x hx
        | inr h1y => exact ih (.sRefine b1 p1) y s3 (by simp at hle ⊢; omega) h1y hy
    | isAtom ha1 =>
      cases classifySchema s2 with
      | isBot hs2 =>
        subst hs2
        rw [schemaIncludes_sBot_right_false ha1] at h12
        exact Bool.noConfusion h12
      | isUnion x y hs2 =>
        subst hs2
        have ⟨hx, hy⟩ := (schemaIncludes_sUnion_left_iff x y s3).mp h23
        cases (schemaIncludes_sUnion_right_iff ha1 x y).mp h12 with
        | inl h1x => exact ih s1 x s3 (by simp at hle; omega) h1x hx
        | inr h1y => exact ih s1 y s3 (by simp at hle; omega) h1y hy
      | isRefine b2 p2 hs2 =>
        subst hs2
        have ⟨h1b2, hpTrue2⟩ := (schemaIncludes_sRefine_right_iff ha1 b2 p2).mp h12
        rcases schemaIncludes_sRefine_elim h23 with hb2 | ⟨b3, p3, hs3, hb23, hp23⟩ | ⟨u, v, hs3, huv⟩
        · exact ih s1 b2 s3 (by simp at hle; omega) h1b2 hb2
        · subst hs3
          exact (schemaIncludes_sRefine_right_iff ha1 b3 p3).mpr
            ⟨ih s1 b2 b3 (by simp at hle; omega) h1b2 hb23, predImplies_trans hpTrue2 hp23⟩
        · subst hs3
          cases huv with
          | inl hu =>
            exact schemaIncludes_union_right_L s1 u v
              (ih s1 (.sRefine b2 p2) u (by simp at hle ⊢; omega) h12 hu)
          | inr hv =>
            exact schemaIncludes_union_right_R s1 u v
              (ih s1 (.sRefine b2 p2) v (by simp at hle ⊢; omega) h12 hv)
      | isAtom ha2 =>
        cases classifySchema s3 with
        | isBot hs3 =>
          subst hs3
          rw [schemaIncludes_sBot_right_false ha2] at h23
          exact Bool.noConfusion h23
        | isUnion u v hs3 =>
          subst hs3
          cases (schemaIncludes_sUnion_right_iff ha2 u v).mp h23 with
          | inl hu =>
            exact schemaIncludes_union_right_L s1 u v (ih s1 s2 u (by simp at hle; omega) h12 hu)
          | inr hv =>
            exact schemaIncludes_union_right_R s1 u v (ih s1 s2 v (by simp at hle; omega) h12 hv)
        | isRefine b3 p3 hs3 =>
          subst hs3
          have ⟨hb23, hp3⟩ := (schemaIncludes_sRefine_right_iff ha2 b3 p3).mp h23
          exact (schemaIncludes_sRefine_right_iff ha1 b3 p3).mpr
            ⟨ih s1 s2 b3 (by simp at hle; omega) h12 hb23, hp3⟩
        | isAtom ha3 =>
          cases decIsAny s3 with
          | inl hs3 => subst hs3; exact schemaIncludes_sAny_right s1
          | inr hne3 =>
            rcases schemaIncludes_atom_atom_elim ha2 ha3 hne3 h23 with
              ⟨hs2, hs3⟩ | ⟨hs2, hs3⟩ | ⟨hs2, hs3⟩ | ⟨hs2, hs3⟩ |
              ⟨e2, e3, hs2, hs3, he23⟩ | ⟨k2, fs2, k3, fs3, hs2, hs3, hk23, hfi23, hks23⟩
            · subst hs2; subst hs3; exact h12
            · subst hs2; subst hs3; exact h12
            · subst hs2; subst hs3; exact h12
            · subst hs2; subst hs3; exact h12
            · subst hs2; subst hs3
              rcases schemaIncludes_atom_atom_elim ha1 ha2 (fun h => RSchema.noConfusion h) h12 with
                ⟨_, h⟩ | ⟨_, h⟩ | ⟨_, h⟩ | ⟨_, h⟩ | ⟨e1, e2', hs1, heq, he12⟩ | ⟨_, _, _, _, _, h, _, _, _⟩
              · cases h
              · cases h
              · cases h
              · cases h
              · cases heq; subst hs1
                simp only [schemaIncludes]
                exact ih e1 e2 e3 (by simp at hle; omega) he12 he23
              · cases h
            · subst hs2; subst hs3
              rcases schemaIncludes_atom_atom_elim ha1 ha2 (fun h => RSchema.noConfusion h) h12 with
                ⟨_, h⟩ | ⟨_, h⟩ | ⟨_, h⟩ | ⟨_, h⟩ | ⟨_, _, _, h, _⟩ |
                ⟨k1, fs1, k2', fs2', hs1, heq, hk12, hfi12, hks12⟩
              · cases h
              · cases h
              · cases h
              · cases h
              · cases h
              · cases heq; subst hs1
                unfold schemaIncludes
                have hk13 : kindSub k1 k3 = true := by
                  cases k1 <;> cases k2 <;> cases k3 <;>
                    first | rfl | exact Bool.noConfusion hk12 | exact Bool.noConfusion hk23
                have hfi13 : fieldsInclude fs1 fs3 = true := by
                  apply (fieldsInclude_iff fs1 fs3).mpr
                  intro key sc3 hm3
                  rcases (fieldsInclude_iff fs2 fs3).mp hfi23 key sc3 hm3 with ⟨sc2, hm2, h23s⟩
                  rcases (fieldsInclude_iff fs1 fs2).mp hfi12 key sc2 hm2 with ⟨sc1, hm1, h12s⟩
                  have hlt1 := sizeOf_mem_fields hm1
                  have hlt2 := sizeOf_mem_fields hm2
                  have hlt3 := sizeOf_mem_fields hm3
                  exact ⟨sc1, hm1, ih sc1 sc2 sc3 (by simp at hle; omega) h12s h23s⟩
                rw [hk13, hfi13]
                cases k3 with
                | openRec => rfl
                | closedRec =>
                  cases k2 with
                  | openRec => exact Bool.noConfusion hk23
                  | closedRec => rw [keysSubset_trans hks12 hks23]; rfl

-- Theorem 3B: Transitivity of Structural Subtyping (`schemaIncludes_trans`).
theorem schemaIncludes_trans {s1 s2 s3 : RSchema}
    (h12 : schemaIncludes s1 s2 = true) (h23 : schemaIncludes s2 s3 = true) :
    schemaIncludes s1 s3 = true :=
  schemaIncludes_trans_aux (sizeOf s1 + sizeOf s2 + sizeOf s3) s1 s2 s3 (Nat.le_refl _) h12 h23

private theorem fitsRFields_mem {vfs : List (String × RVal)} {sfs : List (String × RSchema)}
    (hfit : fitsRFields vfs sfs = true) {k : String} {s : RSchema} (hm : (k, s) ∈ sfs) :
    ∃ v, lookupRField k vfs = some v ∧ fitsR v s = true := by
  induction sfs with
  | nil => cases hm
  | cons kv rest ih =>
    rcases kv with ⟨k', s'⟩
    simp only [fitsRFields] at hfit
    have ⟨hhead, hrest⟩ := Bool.and_eq_true_iff.mp hfit
    cases hm with
    | head =>
      cases hlu : lookupRField k vfs with
      | none => rw [hlu] at hhead; exact Bool.noConfusion hhead
      | some v => rw [hlu] at hhead; exact ⟨v, rfl, hhead⟩
    | tail _ hr => exact ih hrest hr

private theorem fitsR_sAny (v : RVal) : fitsR v .sAny = true := by
  cases v <;> simp only [fitsR]

private theorem schemaIncludes_sound_aux (n : Nat) :
    ∀ s1 s2 : RSchema, sizeOf s1 + sizeOf s2 ≤ n →
      schemaIncludes s1 s2 = true → ∀ v : RVal, fitsR v s1 = true → fitsR v s2 = true := by
  induction n with
  | zero =>
    intro s1 _ hle
    have hpos : 0 < sizeOf s1 := by cases s1 <;> simp <;> omega
    omega
  | succ n ih =>
    intro s1 s2 hle hinc v hfit
    cases classifySchema s1 with
    | isBot hs1 =>
      subst hs1
      cases v <;> simp only [fitsR] at hfit <;> exact Bool.noConfusion hfit
    | isUnion a b hs1 =>
      subst hs1
      have ⟨ha, hb⟩ := (schemaIncludes_sUnion_left_iff a b s2).mp hinc
      simp only [fitsR] at hfit
      cases Bool.or_eq_true_iff.mp hfit with
      | inl hfa => exact ih a s2 (by simp at hle; omega) ha v hfa
      | inr hfb => exact ih b s2 (by simp at hle; omega) hb v hfb
    | isRefine b1 p1 hs1 =>
      subst hs1
      simp only [fitsR] at hfit
      have ⟨hfb1, hfp1⟩ := Bool.and_eq_true_iff.mp hfit
      rcases schemaIncludes_sRefine_elim hinc with hb1 | ⟨b2, p2, hs2, hb12, hp12⟩ | ⟨u, w, hs2, huw⟩
      · exact ih b1 s2 (by simp at hle; omega) hb1 v hfb1
      · subst hs2
        simp only [fitsR]
        rw [ih b1 b2 (by simp at hle; omega) hb12 v hfb1,
            predImplies_sound p1 p2 v hp12 hfp1]
        rfl
      · subst hs2
        simp only [fitsR]
        have hfRef : fitsR v (.sRefine b1 p1) = true := by
          simp only [fitsR]; rw [hfb1, hfp1]; rfl
        cases huw with
        | inl hu =>
          rw [ih (.sRefine b1 p1) u (by simp at hle ⊢; omega) hu v hfRef]
          rfl
        | inr hw =>
          rw [ih (.sRefine b1 p1) w (by simp at hle ⊢; omega) hw v hfRef]
          exact Bool.or_true _
    | isAtom ha1 =>
      cases classifySchema s2 with
      | isBot hs2 =>
        subst hs2
        rw [schemaIncludes_sBot_right_false ha1] at hinc
        exact Bool.noConfusion hinc
      | isUnion u w hs2 =>
        subst hs2
        simp only [fitsR]
        cases (schemaIncludes_sUnion_right_iff ha1 u w).mp hinc with
        | inl hu =>
          rw [ih s1 u (by simp at hle; omega) hu v hfit]
          rfl
        | inr hw =>
          rw [ih s1 w (by simp at hle; omega) hw v hfit]
          exact Bool.or_true _
      | isRefine b2 p2 hs2 =>
        subst hs2
        have ⟨hb, hp⟩ := (schemaIncludes_sRefine_right_iff ha1 b2 p2).mp hinc
        simp only [fitsR]
        rw [ih s1 b2 (by simp at hle; omega) hb v hfit,
            predImplies_sound .pTrue p2 v hp rfl]
        rfl
      | isAtom ha2 =>
        cases decIsAny s2 with
        | inl hs2 => subst hs2; exact fitsR_sAny v
        | inr hne2 =>
          rcases schemaIncludes_atom_atom_elim ha1 ha2 hne2 hinc with
            ⟨hs1, hs2⟩ | ⟨hs1, hs2⟩ | ⟨hs1, hs2⟩ | ⟨hs1, hs2⟩ |
            ⟨e1, e2, hs1, hs2, he12⟩ | ⟨k1, fs1, k2, fs2, hs1, hs2, hkind, hfi, hks⟩
          · subst hs1; subst hs2; exact hfit
          · subst hs1; subst hs2; exact hfit
          · subst hs1; subst hs2; exact hfit
          · subst hs1; subst hs2; exact hfit
          · subst hs1; subst hs2
            cases v with
            | arr xs =>
              simp only [fitsR] at hfit ⊢
              induction xs with
              | nil => simp only [fitsRList]
              | cons x rest ihx =>
                simp only [fitsRList] at hfit ⊢
                have ⟨hx, hr⟩ := Bool.and_eq_true_iff.mp hfit
                rw [ih e1 e2 (by simp at hle; omega) he12 x hx, ihx hr]
                rfl
            | null | bool _ | int _ | str _ | record _ =>
              simp only [fitsR] at hfit
              exact Bool.noConfusion hfit
          · subst hs1; subst hs2
            cases v with
            | record vfs =>
              unfold fitsR at hfit ⊢
              have ⟨hff1, hak1⟩ := Bool.and_eq_true_iff.mp hfit
              have hff2 : fitsRFields vfs fs2 = true := by
                have hfor := (fieldsInclude_iff fs1 fs2).mp hfi
                have hgen : ∀ sub : List (String × RSchema),
                    (∀ k sc2, (k, sc2) ∈ sub →
                      ∃ sc1, (k, sc1) ∈ fs1 ∧ schemaIncludes sc1 sc2 = true ∧ sizeOf sc2 < sizeOf fs2) →
                    fitsRFields vfs sub = true := by
                  intro sub hsub
                  induction sub with
                  | nil => simp only [fitsRFields]
                  | cons kv rest ihsub =>
                    rcases kv with ⟨k, sc2⟩
                    rcases hsub k sc2 (List.Mem.head rest) with ⟨sc1, hm1, h12s, hlt2⟩
                    rcases fitsRFields_mem hff1 hm1 with ⟨vv, hlu, hfvv⟩
                    have hlt1 := sizeOf_mem_fields hm1
                    have hfvv2 := ih sc1 sc2 (by simp at hle; omega) h12s vv hfvv
                    simp only [fitsRFields]
                    rw [hlu]
                    dsimp only
                    rw [hfvv2, ihsub (fun k' sc' hr => hsub k' sc' (List.Mem.tail _ hr))]
                    rfl
                exact hgen fs2 (fun k sc2 hm2 => by
                  rcases hfor k sc2 hm2 with ⟨sc1, hm1, h12s⟩
                  exact ⟨sc1, hm1, h12s, sizeOf_mem_fields hm2⟩)
              rw [hff2]
              cases k2 with
              | openRec => rfl
              | closedRec =>
                cases k1 with
                | openRec => exact Bool.noConfusion hkind
                | closedRec => rw [allKeysInSchema_mono hks hak1]; rfl
            | null | bool _ | int _ | str _ | arr _ =>
              simp only [fitsR] at hfit
              exact Bool.noConfusion hfit

-- Theorem 3C: Structural Subtyping Soundness (`schemaIncludes_sound`).
theorem schemaIncludes_sound {s1 s2 : RSchema} (v : RVal)
    (hinc : schemaIncludes s1 s2 = true) (hfit : fitsR v s1 = true) :
    fitsR v s2 = true :=
  schemaIncludes_sound_aux (sizeOf s1 + sizeOf s2) s1 s2 (Nat.le_refl _) hinc v hfit

-- Theorem 3D: Refinement Strengthening Soundness (`refine_strengthening_sound`).
theorem refine_strengthening_sound (s : RSchema) (p1 p2 : RPred)
    (himp : predImplies p1 p2 = true) :
    schemaIncludes (.sRefine s p1) (.sRefine s p2) = true ∧
    (∀ v, fitsR v (.sRefine s p1) = true → fitsR v (.sRefine s p2) = true) := by
  have hsub : schemaIncludes (.sRefine s p1) (.sRefine s p2) = true := by
    simp only [schemaIncludes]
    rw [schemaIncludes_refl s, himp]
    rfl
  exact ⟨hsub, fun v hf => schemaIncludes_sound v hsub hf⟩

-- Theorem 3E: Every refinement schema is a subtype of its base schema.
theorem refine_sub_base (s : RSchema) (p : RPred) :
    schemaIncludes (.sRefine s p) s = true :=
  schemaIncludes_refine_left s p s (schemaIncludes_refl s)

-- Theorem 3F: Direct Bridge to `CanonicalData.QRat` exact rational interval semantics (`sRange`).
def rvalToCanonicalInt (n : Int) : CanonicalData.Val :=
  .rat (QRat.ofInt n)

theorem refine_range_matches_canonical (n lo hi : Int) :
    fitsR (.int n) (.sRefine .sInt (RPred.intRange lo hi)) = true ↔
      (QRat.leB (QRat.ofInt lo) (QRat.ofInt n) && QRat.leB (QRat.ofInt n) (QRat.ofInt hi)) = true ∧
      QRat.le (QRat.ofInt lo) (QRat.ofInt n) ∧ QRat.le (QRat.ofInt n) (QRat.ofInt hi) := by
  simp only [fitsR, evalPred, RPred.intRange]
  rw [Bool.true_and, Bool.and_eq_true_iff, Bool.and_eq_true_iff,
      intLeB_eq_true_iff, intLeB_eq_true_iff, QRat.leB_iff, QRat.leB_iff]
  unfold QRat.le QRat.ofInt
  change (lo ≤ n ∧ n ≤ hi) ↔ (lo * 1 ≤ n * 1 ∧ n * 1 ≤ hi * 1) ∧ lo * 1 ≤ n * 1 ∧ n * 1 ≤ hi * 1
  rw [Int.mul_one, Int.mul_one, Int.mul_one]
  exact ⟨fun h => ⟨h, h⟩, fun h => h.1⟩

/-! ## 4. Datafun-Style Static CALM Monotonicity Typing (`S-06`) -/

inductive Polarity where
  | const
  | mono
  | anti
  | nonmono
  deriving DecidableEq

def polJoin : Polarity → Polarity → Polarity
  | .const, p => p
  | p, .const => p
  | .mono, .mono => .mono
  | .anti, .anti => .anti
  | _, _ => .nonmono

def polNeg : Polarity → Polarity
  | .const => .const
  | .mono => .anti
  | .anti => .mono
  | .nonmono => .nonmono

def polAgg : Polarity → Polarity
  | .const => .const
  | _ => .nonmono

def isMonoPol : Polarity → Bool
  | .const => true
  | .mono => true
  | _ => false

inductive RQuery where
  | constSet (xs : List Nat)
  | rel (r : Nat)
  | recVar (x : Nat)
  | union (q1 q2 : RQuery)
  | posJoin (q1 q2 : RQuery)
  | filter (pred : Nat → Bool) (q : RQuery)
  | neg (q : RQuery)
  | aggCount (dom : List Nat) (q : RQuery)
  | lfp (x : Nat) (steps : Nat) (body : RQuery)

-- Parametric Datafun-style polarity inference with respect to DB polarity `dbPol`
-- and recursive variable environment `varPol`.
def inferPol (dbPol : Polarity) (varPol : Nat → Polarity) : RQuery → Polarity
  | .constSet _ => .const
  | .rel _ => dbPol
  | .recVar x => varPol x
  | .union q1 q2 => polJoin (inferPol dbPol varPol q1) (inferPol dbPol varPol q2)
  | .posJoin q1 q2 => polJoin (inferPol dbPol varPol q1) (inferPol dbPol varPol q2)
  | .filter _ q => inferPol dbPol varPol q
  | .neg q => polNeg (inferPol dbPol varPol q)
  | .aggCount _ q => polAgg (inferPol dbPol varPol q)
  | .lfp x _ body =>
      let xPol := inferPol .const (fun y => if Nat.beq y x then .mono else .const) body
      if isMonoPol xPol then
        inferPol dbPol (fun y => if Nat.beq y x then .const else varPol y) body
      else
        .nonmono

def inferPolarity (q : RQuery) : Polarity :=
  inferPol .mono (fun _ => .const) q

-- Concrete Z-Set denotation bridging directly to `CalmZSet`!
abbrev DB := CalmZSet.ZSet (Nat × Nat)
abbrev ZEnv := Nat → CalmZSet.ZSet Nat

def emptyZEnv : ZEnv := fun _ => CalmZSet.zZero

def updateZEnv (env : ZEnv) (x : Nat) (z : CalmZSet.ZSet Nat) : ZEnv :=
  fun y => if Nat.beq y x then z else env y

def isPosWeight (w : Int) : Bool := intLeB 1 w
def zInd (b : Bool) : Int := if b then 1 else 0

def countActive (dom : List Nat) (z : CalmZSet.ZSet Nat) : Nat :=
  match dom with
  | [] => 0
  | x :: xs => (if isPosWeight (z x) then 1 else 0) + countActive xs z

def iterateZ (f : CalmZSet.ZSet Nat → CalmZSet.ZSet Nat) : Nat → CalmZSet.ZSet Nat
  | 0 => CalmZSet.zZero
  | n + 1 => f (iterateZ f n)

def evalQuery (env : ZEnv) (db : DB) : RQuery → CalmZSet.ZSet Nat
  | .constSet xs => fun t => zInd (capMem t xs)
  | .rel r => fun t => zInd (isPosWeight (db (r, t)))
  | .recVar x => env x
  | .union q1 q2 =>
      let z1 := evalQuery env db q1
      let z2 := evalQuery env db q2
      fun t => zInd (isPosWeight (z1 t) || isPosWeight (z2 t))
  | .posJoin q1 q2 =>
      let z1 := evalQuery env db q1
      let z2 := evalQuery env db q2
      fun t => zInd (isPosWeight (z1 t) && isPosWeight (z2 t))
  | .filter pred q => CalmZSet.zFilter pred (evalQuery env db q)
  | .neg q =>
      let z := evalQuery env db q
      fun t => zInd (!(isPosWeight (z t)))
  | .aggCount dom q =>
      let cnt := countActive dom (evalQuery env db q)
      fun t => zInd (Nat.beq t cnt)
  | .lfp x steps body =>
      iterateZ (fun acc => evalQuery (updateZEnv env x acc) db body) steps

def PolRespects {K : Type} (p : Polarity) (a b : CalmZSet.ZSet K) : Prop :=
  match p with
  | .const => a = b
  | .mono => CalmZSet.zLe a b
  | .anti => CalmZSet.zLe b a
  | .nonmono => True

private theorem isPosWeight_mono {x y : Int} (hle : x ≤ y) (hx : isPosWeight x = true) :
    isPosWeight y = true := by
  have h1x := (intLeB_eq_true_iff 1 x).mp hx
  exact (intLeB_eq_true_iff 1 y).mpr (Int.le_trans h1x hle)

private theorem zInd_mono {a b : Bool} (h : a = true → b = true) : zInd a ≤ zInd b := by
  cases a with
  | false =>
    cases b with
    | false => exact Int.le_refl 0
    | true => decide
  | true =>
    rw [h rfl]
    exact Int.le_refl 1

private theorem polRespects_refl {K : Type} (p : Polarity) (a : CalmZSet.ZSet K) :
    PolRespects p a a := by
  cases p with
  | const => rfl
  | mono => exact CalmZSet.zLe_refl a
  | anti => exact CalmZSet.zLe_refl a
  | nonmono => trivial

private theorem polRespects_to_mono {K : Type} {p : Polarity} {a b : CalmZSet.ZSet K}
    (hm : isMonoPol p = true) (h : PolRespects p a b) : CalmZSet.zLe a b := by
  cases p with
  | const => rw [h]; exact CalmZSet.zLe_refl b
  | mono => exact h
  | anti => cases hm
  | nonmono => cases hm

private theorem zUnion_mono {a1 a2 b1 b2 : CalmZSet.ZSet Nat}
    (ha : CalmZSet.zLe a1 a2) (hb : CalmZSet.zLe b1 b2) :
    CalmZSet.zLe
      (fun t => zInd (isPosWeight (a1 t) || isPosWeight (b1 t)))
      (fun t => zInd (isPosWeight (a2 t) || isPosWeight (b2 t))) := by
  intro t
  apply zInd_mono
  intro hor
  cases Bool.or_eq_true_iff.mp hor with
  | inl h1 =>
    rw [isPosWeight_mono (ha t) h1]
    rfl
  | inr h2 =>
    rw [isPosWeight_mono (hb t) h2]
    exact Bool.or_true _

private theorem zPosJoin_mono {a1 a2 b1 b2 : CalmZSet.ZSet Nat}
    (ha : CalmZSet.zLe a1 a2) (hb : CalmZSet.zLe b1 b2) :
    CalmZSet.zLe
      (fun t => zInd (isPosWeight (a1 t) && isPosWeight (b1 t)))
      (fun t => zInd (isPosWeight (a2 t) && isPosWeight (b2 t))) := by
  intro t
  apply zInd_mono
  intro hand
  have ⟨h1, h2⟩ := Bool.and_eq_true_iff.mp hand
  rw [isPosWeight_mono (ha t) h1, isPosWeight_mono (hb t) h2]
  rfl

private theorem zNeg_anti {a b : CalmZSet.ZSet Nat} (h : CalmZSet.zLe a b) :
    CalmZSet.zLe
      (fun t => zInd (!(isPosWeight (b t))))
      (fun t => zInd (!(isPosWeight (a t)))) := by
  intro t
  apply zInd_mono
  intro hnb
  cases ha : isPosWeight (a t) with
  | false => rfl
  | true =>
    have hb := isPosWeight_mono (h t) ha
    rw [hb] at hnb
    exact Bool.noConfusion hnb

-- Parametric Datafun Polarity Soundness Theorem (`inferPol_sound`).
theorem inferPol_sound (q : RQuery) (dbPol : Polarity) (varPol : Nat → Polarity)
    (db1 db2 : DB) (env1 env2 : ZEnv)
    (hdb : PolRespects dbPol db1 db2)
    (henv : ∀ x, PolRespects (varPol x) (env1 x) (env2 x)) :
    PolRespects (inferPol dbPol varPol q) (evalQuery env1 db1 q) (evalQuery env2 db2 q) := by
  induction q generalizing dbPol varPol db1 db2 env1 env2 with
  | constSet _ => rfl
  | rel r =>
    unfold inferPol evalQuery
    cases dbPol with
    | const => rw [hdb]; rfl
    | mono =>
      intro t
      exact zInd_mono (isPosWeight_mono (hdb (r, t)))
    | anti =>
      intro t
      exact zInd_mono (isPosWeight_mono (hdb (r, t)))
    | nonmono => trivial
  | recVar x => exact henv x
  | union q1 q2 ih1 ih2 =>
    have h1 := ih1 dbPol varPol db1 db2 env1 env2 hdb henv
    have h2 := ih2 dbPol varPol db1 db2 env1 env2 hdb henv
    unfold inferPol evalQuery
    cases hq1 : inferPol dbPol varPol q1 <;> rw [hq1] at h1 <;>
    cases hq2 : inferPol dbPol varPol q2 <;> rw [hq2] at h2 <;>
    unfold polJoin <;> unfold PolRespects at h1 h2 ⊢
    · rw [h1, h2]
    · rw [h1]; exact zUnion_mono (CalmZSet.zLe_refl _) h2
    · rw [h1]; exact zUnion_mono (CalmZSet.zLe_refl _) h2
    · trivial
    · rw [h2]; exact zUnion_mono h1 (CalmZSet.zLe_refl _)
    · exact zUnion_mono h1 h2
    · trivial
    · trivial
    · rw [h2]; exact zUnion_mono h1 (CalmZSet.zLe_refl _)
    · trivial
    · exact zUnion_mono h1 h2
    · trivial
    · trivial
    · trivial
    · trivial
    · trivial
  | posJoin q1 q2 ih1 ih2 =>
    have h1 := ih1 dbPol varPol db1 db2 env1 env2 hdb henv
    have h2 := ih2 dbPol varPol db1 db2 env1 env2 hdb henv
    unfold inferPol evalQuery
    cases hq1 : inferPol dbPol varPol q1 <;> rw [hq1] at h1 <;>
    cases hq2 : inferPol dbPol varPol q2 <;> rw [hq2] at h2 <;>
    unfold polJoin <;> unfold PolRespects at h1 h2 ⊢
    · rw [h1, h2]
    · rw [h1]; exact zPosJoin_mono (CalmZSet.zLe_refl _) h2
    · rw [h1]; exact zPosJoin_mono (CalmZSet.zLe_refl _) h2
    · trivial
    · rw [h2]; exact zPosJoin_mono h1 (CalmZSet.zLe_refl _)
    · exact zPosJoin_mono h1 h2
    · trivial
    · trivial
    · rw [h2]; exact zPosJoin_mono h1 (CalmZSet.zLe_refl _)
    · trivial
    · exact zPosJoin_mono h1 h2
    · trivial
    · trivial
    · trivial
    · trivial
    · trivial
  | filter pred q ih =>
    have h := ih dbPol varPol db1 db2 env1 env2 hdb henv
    unfold inferPol evalQuery
    cases hq : inferPol dbPol varPol q <;> rw [hq] at h <;> unfold PolRespects at h ⊢
    · rw [h]
    · exact CalmZSet.zFilter_mono pred h
    · exact CalmZSet.zFilter_mono pred h
    · trivial
  | neg q ih =>
    have h := ih dbPol varPol db1 db2 env1 env2 hdb henv
    unfold inferPol evalQuery
    cases hq : inferPol dbPol varPol q <;> rw [hq] at h <;> unfold polNeg <;> unfold PolRespects at h ⊢
    · rw [h]
    · exact zNeg_anti h
    · exact zNeg_anti h
    · trivial
  | aggCount dom q ih =>
    have h := ih dbPol varPol db1 db2 env1 env2 hdb henv
    unfold inferPol evalQuery
    cases hq : inferPol dbPol varPol q <;> rw [hq] at h <;> unfold polAgg <;> unfold PolRespects at h ⊢
    · rw [h]
    · trivial
    · trivial
    · trivial
  | lfp x steps body ih =>
    unfold inferPol evalQuery
    dsimp only
    cases hx : isMonoPol (inferPol .const (fun y => if Nat.beq y x then .mono else .const) body) with
    | false => trivial
    | true =>
      have hStepMono : ∀ (db : DB) (env : ZEnv) (a b : CalmZSet.ZSet Nat),
          CalmZSet.zLe a b →
          CalmZSet.zLe (evalQuery (updateZEnv env x a) db body)
                       (evalQuery (updateZEnv env x b) db body) := by
        intro db env a b hab
        have hstep := ih .const (fun y => if Nat.beq y x then .mono else .const)
          db db (updateZEnv env x a) (updateZEnv env x b) rfl
          (fun y => by
            unfold updateZEnv
            dsimp only
            cases Nat.beq y x with
            | true => exact hab
            | false => rfl)
        exact polRespects_to_mono hx hstep
      have hStepDb : ∀ (acc : CalmZSet.ZSet Nat),
          PolRespects
            (inferPol dbPol (fun y => if Nat.beq y x then .const else varPol y) body)
            (evalQuery (updateZEnv env1 x acc) db1 body)
            (evalQuery (updateZEnv env2 x acc) db2 body) := by
        intro acc
        exact ih dbPol (fun y => if Nat.beq y x then .const else varPol y)
          db1 db2 (updateZEnv env1 x acc) (updateZEnv env2 x acc) hdb
          (fun y => by
            unfold updateZEnv
            dsimp only
            cases Nat.beq y x with
            | true => rfl
            | false => exact henv y)
      induction steps with
      | zero => exact polRespects_refl _ CalmZSet.zZero
      | succ k ihk =>
        dsimp only [iterateZ]
        cases hbp : inferPol dbPol (fun y => if Nat.beq y x then .const else varPol y) body <;>
          rw [hbp] at ihk hStepDb
        · dsimp only [PolRespects] at ihk ⊢
          rw [ihk]
          exact hStepDb _
        · dsimp only [PolRespects] at ihk ⊢
          exact CalmZSet.zLe_trans (hStepDb _) (hStepMono db2 env2 _ _ ihk)
        · dsimp only [PolRespects] at ihk ⊢
          exact CalmZSet.zLe_trans (hStepDb _) (hStepMono db1 env1 _ _ ihk)
        · trivial

-- Theorem 4A: Static Monotonicity Soundness (`staticMono_sound`).
theorem staticMono_sound (q : RQuery) (db1 db2 : DB) (hle : CalmZSet.zLe db1 db2) :
    (inferPolarity q = .const → evalQuery emptyZEnv db1 q = evalQuery emptyZEnv db2 q) ∧
    (inferPolarity q = .mono → CalmZSet.zLe (evalQuery emptyZEnv db1 q) (evalQuery emptyZEnv db2 q)) ∧
    (inferPolarity q = .anti → CalmZSet.zLe (evalQuery emptyZEnv db2 q) (evalQuery emptyZEnv db1 q)) := by
  have h := inferPol_sound q .mono (fun _ => .const) db1 db2 emptyZEnv emptyZEnv hle (fun _ => rfl)
  refine ⟨fun hc => ?_, fun hm => ?_, fun ha => ?_⟩
  · unfold inferPolarity at hc; rw [hc] at h; exact h
  · unfold inferPolarity at hm; rw [hm] at h; exact h
  · unfold inferPolarity at ha; rw [ha] at h; exact h

-- Theorem 4B: Direct Bridge to `CalmZSet.Monotone`.
theorem staticMono_implies_calm_monotone (q : RQuery)
    (hm : isMonoPol (inferPolarity q) = true) :
    CalmZSet.Monotone (fun db => evalQuery emptyZEnv db q) := by
  intro db1 db2 hle
  dsimp only
  have hs := staticMono_sound q db1 db2 hle
  cases hp : inferPolarity q with
  | const => rw [hs.1 hp]; exact CalmZSet.zLe_refl _
  | mono => exact hs.2.1 hp
  | anti => rw [hp] at hm; exact Bool.noConfusion hm
  | nonmono => rw [hp] at hm; exact Bool.noConfusion hm

-- Theorem 4C: Direct CALM Confluence Bridge (`staticMono_implies_confluent` via `CalmZSet.calm_monotone_confluent`).
theorem staticMono_implies_confluent (q : RQuery)
    (hm : isMonoPol (inferPolarity q) = true)
    (base d1 d2 : DB) (hd1 : CalmZSet.IsPos d1) (hd2 : CalmZSet.IsPos d2) :
    evalQuery emptyZEnv (CalmZSet.zAdd (CalmZSet.zAdd base d1) d2) q =
      evalQuery emptyZEnv (CalmZSet.zAdd (CalmZSet.zAdd base d2) d1) q ∧
    CalmZSet.zLe (evalQuery emptyZEnv (CalmZSet.zAdd base d1) q)
                 (evalQuery emptyZEnv (CalmZSet.zAdd (CalmZSet.zAdd base d1) d2) q) ∧
    CalmZSet.zLe (evalQuery emptyZEnv (CalmZSet.zAdd base d2) q)
                 (evalQuery emptyZEnv (CalmZSet.zAdd (CalmZSet.zAdd base d1) d2) q) :=
  CalmZSet.calm_monotone_confluent (fun db => evalQuery emptyZEnv db q)
    (staticMono_implies_calm_monotone q hm) base d1 d2 hd1 hd2

-- Theorem 4D: Double negation and positive recursive `lfp` are statically `mono` (hence CALM-confluent).
theorem double_neg_is_mono (r : Nat) :
    inferPolarity (.neg (.neg (.rel r))) = .mono := rfl

theorem positive_lfp_is_mono (r steps : Nat) :
    inferPolarity (.lfp 0 steps (.union (.rel r) (.recVar 0))) = .mono := rfl

theorem negative_lfp_is_nonmono (steps : Nat) :
    inferPolarity (.lfp 0 steps (.neg (.recVar 0))) = .nonmono := rfl

/-! ## 5. Constructive Negative Controls (7 Concrete Counterexamples) -/

namespace Controls

def dummyHost : CapOp → Int → Int := fun _ x => x
def dummyCont : ResCont := fun x => Comp.pure x

-- Control 1: Using `Nat.max` instead of `+` for sequential `let` accepts a double-resume handler!
def badResumeCount : SExpr → Nat
  | .lit _ => 0
  | .var _ => 0
  | .binOp _ a b => badResumeCount a + badResumeCount b
  | .letE _ rhs body => Nat.max (badResumeCount rhs) (badResumeCount body) -- BUG: max instead of sum!
  | .ifE c t f => badResumeCount c + Nat.max (badResumeCount t) (badResumeCount f)
  | .perform _ arg => badResumeCount arg
  | .handle _ _ _ _ => 0
  | .restrict _ body => badResumeCount body
  | .resume arg => badResumeCount arg + 1

def doubleResumeExpr : SExpr :=
  .letE 0 (.resume (.lit 1)) (.resume (.lit 2))

theorem bad_let_max_allows_double_resume :
    badResumeCount doubleResumeExpr ≤ 1 ∧
    checkOneShotResume doubleResumeExpr = false ∧
    evalHandlerBody capEmpty dummyHost emptyValEnv dummyCont doubleResumeExpr = .err .doubleResume :=
  ⟨Nat.le_refl 1, rfl, rfl⟩

-- Control 2: Unchecked handler body allows capability escalation (`handle op body (perform forbidden)`).
def badStaticCheckCaps (allowed : CapMask) : SExpr → Bool
  | .lit _ => true
  | .var _ => true
  | .binOp _ a b => badStaticCheckCaps allowed a && badStaticCheckCaps allowed b
  | .letE _ rhs body => badStaticCheckCaps allowed rhs && badStaticCheckCaps allowed body
  | .ifE c t f => badStaticCheckCaps allowed c && badStaticCheckCaps allowed t && badStaticCheckCaps allowed f
  | .perform op arg => capMem op allowed && badStaticCheckCaps allowed arg
  | .handle op _ body _ => badStaticCheckCaps (capAdd allowed op) body -- BUG: forgets to check hBody!
  | .restrict caps body => badStaticCheckCaps (capInter allowed caps) body
  | .resume arg => badStaticCheckCaps allowed arg

def escalatingHandlerExpr : SExpr :=
  .handle 1 0 (.perform 1 (.lit 0)) (.perform 99 (.lit 0))

theorem unchecked_handler_allows_cap_escalation :
    badStaticCheckCaps capEmpty escalatingHandlerExpr = true ∧
    staticCheckCaps capEmpty escalatingHandlerExpr = false ∧
    evalWithCaps capEmpty dummyHost emptyValEnv escalatingHandlerExpr = .err (.capViolation 99) :=
  ⟨rfl, rfl, rfl⟩

-- Control 3: Covariant-only record subtyping ignoring missing required fields accepts an ill-typed record.
def badFieldsInclude (fs1 fs2 : List (String × RSchema)) : Bool :=
  match fs2 with
  | [] => true
  | (k, s2) :: rest =>
      (if hasSchemaKey k fs1 then fieldMatch fs1 k s2 else true) && -- BUG: skips missing required field!
      badFieldsInclude fs1 rest

def subRecSchema : RSchema := .sRec .openRec [("a", .sInt)]
def supRecSchema : RSchema := .sRec .openRec [("a", .sInt), ("b", .sStr)]
def partialRecVal : RVal := .record [("a", .int 42)]

theorem covariant_only_record_misses_required_field :
    badFieldsInclude [("a", .sInt)] [("a", .sInt), ("b", .sStr)] = true ∧
    schemaIncludes subRecSchema supRecSchema = false ∧
    fitsR partialRecVal subRecSchema = true ∧
    fitsR partialRecVal supRecSchema = false := by
  have haa : strEqB "a" "a" = true := rfl
  have hba : strEqB "b" "a" = false := rfl
  have hab : strEqB "a" "b" = false := rfl
  refine ⟨?_, ?_, ?_, ?_⟩
  · simp [badFieldsInclude, hasSchemaKey, fieldMatch, schemaIncludes, haa, hba, hab]
  · simp [subRecSchema, supRecSchema, schemaIncludes, kindSub, fieldsInclude, fieldMatch, haa, hba, hab]
  · simp [partialRecVal, subRecSchema, fitsR, fitsRFields, lookupRField, haa]
  · simp [partialRecVal, supRecSchema, fitsR, fitsRFields, lookupRField, haa, hba]

-- Control 4: Treating negation as `mono` violates monotonicity on a concrete `db1 <= db2` counterexample.
def badInferPol : RQuery → Polarity
  | .neg _ => .mono -- BUG: treats negation as monotone!
  | q => inferPolarity q

def negQuery : RQuery := .neg (.rel 0)
def dbEmpty : DB := CalmZSet.zZero
def dbWithFive : DB := CalmZSet.zSingle (0, 5) 1

theorem negation_as_mono_violates_monotonicity :
    badInferPol negQuery = .mono ∧
    inferPolarity negQuery = .anti ∧
    CalmZSet.zLe dbEmpty dbWithFive ∧
    evalQuery emptyZEnv dbEmpty negQuery 5 = 1 ∧
    evalQuery emptyZEnv dbWithFive negQuery 5 = 0 ∧
    ¬ CalmZSet.zLe (evalQuery emptyZEnv dbEmpty negQuery) (evalQuery emptyZEnv dbWithFive negQuery) := by
  have hle : CalmZSet.zLe dbEmpty dbWithFive := by
    intro k
    unfold dbEmpty dbWithFive CalmZSet.zZero CalmZSet.zSingle
    split <;> omega
  have h1 : evalQuery emptyZEnv dbEmpty negQuery 5 = 1 := rfl
  have h2 : evalQuery emptyZEnv dbWithFive negQuery 5 = 0 := by decide
  refine ⟨rfl, rfl, hle, h1, h2, ?_⟩
  intro hmono
  have h5 := hmono 5
  rw [h1, h2] at h5
  omega

-- Control 5: Dropping the refinement predicate during `schemaIncludes` accepts out-of-range `v = -1`.
def badSchemaIncludesDropRefine : RSchema → RSchema → Bool
  | s1, .sRefine base _ => schemaIncludes s1 base -- BUG: drops refinement predicate!
  | s1, s2 => schemaIncludes s1 s2

def nonNegIntSchema : RSchema := .sRefine .sInt (.intGe 0)

theorem dropped_refinement_accepts_out_of_range :
    badSchemaIncludesDropRefine .sInt nonNegIntSchema = true ∧
    schemaIncludes .sInt nonNegIntSchema = false ∧
    fitsR (.int (-1)) .sInt = true ∧
    fitsR (.int (-1)) nonNegIntSchema = false := by
  have hle : intLeB 0 (-1) = false := rfl
  refine ⟨?_, ?_, ?_, ?_⟩
  · simp [badSchemaIncludesDropRefine, nonNegIntSchema, schemaIncludes]
  · simp [nonNegIntSchema, schemaIncludes, predImplies, predImpliesAtom]
  · simp [fitsR]
  · simp [nonNegIntSchema, fitsR, evalPred, hle]

-- Control 6: Open record is NOT a subtype of a closed record (extra field violates closed schema).
def openRecSchema : RSchema := .sRec .openRec [("a", .sInt)]
def closedRecSchema : RSchema := .sRec .closedRec [("a", .sInt)]
def extraFieldRecVal : RVal := .record [("a", .int 1), ("leak", .str "x")]

theorem open_sub_closed_record_unsound :
    schemaIncludes openRecSchema closedRecSchema = false ∧
    fitsR extraFieldRecVal openRecSchema = true ∧
    fitsR extraFieldRecVal closedRecSchema = false := by
  have haa : strEqB "a" "a" = true := rfl
  have hla : strEqB "leak" "a" = false := rfl
  refine ⟨?_, ?_, ?_⟩
  · simp [openRecSchema, closedRecSchema, schemaIncludes, kindSub]
  · simp [extraFieldRecVal, openRecSchema, fitsR, fitsRFields, lookupRField, haa]
  · simp [extraFieldRecVal, closedRecSchema, fitsR, fitsRFields, lookupRField,
          allKeysInSchema, hasSchemaKey, haa, hla]

-- Control 7: Exact cardinality aggregation (`aggCount`) is genuinely non-monotone.
def countQuery : RQuery := .aggCount [5] (.rel 0)

theorem agg_count_nonmonotone :
    inferPolarity countQuery = .nonmono ∧
    CalmZSet.zLe dbEmpty dbWithFive ∧
    evalQuery emptyZEnv dbEmpty countQuery 0 = 1 ∧
    evalQuery emptyZEnv dbWithFive countQuery 0 = 0 ∧
    ¬ CalmZSet.zLe (evalQuery emptyZEnv dbEmpty countQuery) (evalQuery emptyZEnv dbWithFive countQuery) := by
  have hle : CalmZSet.zLe dbEmpty dbWithFive := by
    intro k
    unfold dbEmpty dbWithFive CalmZSet.zZero CalmZSet.zSingle
    split <;> omega
  have h1 : evalQuery emptyZEnv dbEmpty countQuery 0 = 1 := rfl
  have h2 : evalQuery emptyZEnv dbWithFive countQuery 0 = 0 := by decide
  refine ⟨rfl, hle, h1, h2, ?_⟩
  intro hmono
  have h0 := hmono 0
  rw [h1, h2] at h0
  omega

end Controls

end Lion.KernelV2.StaticAnalysis
