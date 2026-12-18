import Core
import Fiber
import Effect
import Bilattice
import Evidence

/- KERNEL.P5 (EffectWP). Predicate transformer semantics for Lion's 5-outcome
   algebraic effect trees (`Effect.Comp`), handler-indexed soundness, Plotkin-Power
   algebraic effect equivalences, fuel-bounded ("petrol") partial & well-founded
   total correctness for general recursion as an effect (`RecSig`), and
   universe-safe specification holes (`MixComp`) with bidirectional stepwise
   refinement — adapting Swierstra & Baanen (ICFP 2019) to Lion's one-shot
   linear handlers, uncatchable steering signals, bilattice truth, and non-vacuity.
   Zero sorry, zero custom axioms. -/
namespace Lion.KernelV2.EffectWP

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.Bilattice

/-! ## 1. Five-Outcome Predicate Transformer Algebra on `Effect.Comp` -/

-- Explicit non-ok postcondition channels (error + 3 uncatchable steering channels).
structure AbortPost (E St : Type) : Type where
  onErr : E → St → Prop
  onWait : St → Prop
  onOutOfFuel : St → Prop
  onBlocked : St → Prop

-- Complete 5-outcome postcondition parameterized by result type `A`, error `E`, state `St`.
structure OutcomePost (A E St : Type) : Type where
  onOk : A → St → Prop
  abort : AbortPost E St

namespace OutcomePost

def eval {A E St : Type} (P : OutcomePost A E St) : Outcome A E → St → Prop
  | .ok v, s => P.onOk v s
  | .err e, s => P.abort.onErr e s
  | .wait, s => P.abort.onWait s
  | .outOfFuel, s => P.abort.onOutOfFuel s
  | .blocked, s => P.abort.onBlocked s

def le {A E St : Type} (P Q : OutcomePost A E St) : Prop :=
  (∀ a s, P.onOk a s → Q.onOk a s) ∧
  (∀ e s, P.abort.onErr e s → Q.abort.onErr e s) ∧
  (∀ s, P.abort.onWait s → Q.abort.onWait s) ∧
  (∀ s, P.abort.onOutOfFuel s → Q.abort.onOutOfFuel s) ∧
  (∀ s, P.abort.onBlocked s → Q.abort.onBlocked s)

-- Total guarantee postcondition: only `.ok v` satisfying `Q v s` passes;
-- errors and all three steering outcomes are rejected (`False`).
def mustOk {A E St : Type} (Q : A → St → Prop) : OutcomePost A E St where
  onOk := Q
  abort := {
    onErr := fun _ _ => False
    onWait := fun _ => False
    onOutOfFuel := fun _ => False
    onBlocked := fun _ => False
  }

-- Fuel-safe partial-correctness postcondition: `.ok v` must satisfy `Q v s`;
-- `.outOfFuel` is allowed (never fabricates a wrong `.ok`), while unhandled `.err`,
-- `.wait`, and `.blocked` are rejected.
def fuelSafe {A E St : Type} (Q : A → St → Prop) : OutcomePost A E St where
  onOk := Q
  abort := {
    onErr := fun _ _ => False
    onWait := fun _ => False
    onOutOfFuel := fun _ => True
    onBlocked := fun _ => False
  }

end OutcomePost

-- Monotone predicate-transformer algebra for an effect signature `S`, state `St`, and error `E`.
-- Polymorphic in return type `A`, enabling universal Kleisli compositionality.
structure EffectAlg (S : Sig) (St E : Type) : Type 1 where
  step : (op : S.Op) → AbortPost E St → (S.Reply op → St → Prop) → St → Prop
  mono : ∀ op ap1 ap2 K1 K2,
    (∀ e s, ap1.onErr e s → ap2.onErr e s) →
    (∀ s, ap1.onWait s → ap2.onWait s) →
    (∀ s, ap1.onOutOfFuel s → ap2.onOutOfFuel s) →
    (∀ s, ap1.onBlocked s → ap2.onBlocked s) →
    (∀ r s, K1 r s → K2 r s) →
    ∀ s, step op ap1 K1 s → step op ap2 K2 s

-- Pure-resuming PT algebra (ignores `AbortPost`), lifting cleanly to any error type `E`.
structure PurePTAlg (S : Sig) (St : Type) : Type 1 where
  step : (op : S.Op) → (S.Reply op → St → Prop) → St → Prop
  mono : ∀ op K1 K2, (∀ r s, K1 r s → K2 r s) → ∀ s, step op K1 s → step op K2 s

def PurePTAlg.toEffectAlg {S : Sig} {St : Type} (alg : PurePTAlg S St) (E : Type) :
    EffectAlg S St E where
  step := fun op _ K s => alg.step op K s
  mono := fun op _ _ K1 K2 _ _ _ _ hK s hs => alg.mono op K1 K2 hK s hs

-- Weakest-precondition fold over `Effect.Comp S E A`.
def wpComp {S : Sig} {St E A : Type} (alg : EffectAlg S St E) :
    Comp S E A → OutcomePost A E St → St → Prop
  | .done r, P, s => P.eval r s
  | .perform op next, P, s =>
    alg.step op P.abort (fun r s' => wpComp alg (next r) P s') s

theorem wpComp_mono {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) {P Q : OutcomePost A E St} (h : OutcomePost.le P Q) (s : St) :
    wpComp alg m P s → wpComp alg m Q s := by
  induction m generalizing s with
  | done r =>
    cases r with
    | ok v => exact h.1 v s
    | err e => exact h.2.1 e s
    | wait => exact h.2.2.1 s
    | outOfFuel => exact h.2.2.2.1 s
    | blocked => exact h.2.2.2.2 s
  | perform op next ih =>
    exact alg.mono op P.abort Q.abort _ _
      h.2.1 h.2.2.1 h.2.2.2.1 h.2.2.2.2
      (fun r s' => ih r s') s

def bindPost {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (k : A → Comp S E B) (P : OutcomePost B E St) : OutcomePost A E St where
  onOk := fun a s => wpComp alg (k a) P s
  abort := P.abort

-- Exact Kleisli compositionality for ANY monotone `EffectAlg` (Swierstra & Baanen §4.2).
theorem wpComp_bind {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) (k : A → Comp S E B) (P : OutcomePost B E St) (s : St) :
    wpComp alg (Comp.bind m k) P s ↔ wpComp alg m (bindPost alg k P) s := by
  induction m generalizing s with
  | done r =>
    cases r <;> exact Iff.rfl
  | perform op next ih =>
    unfold Comp.bind wpComp
    have hfun : (fun r s' => wpComp alg (Comp.bind (next r) k) P s') =
        (fun r s' => wpComp alg (next r) (bindPost alg k P) s') :=
      funext (fun r => funext (fun s' => propext (ih r s')))
    rw [hfun]
    exact Iff.rfl

-- Structured `catchComp` postcondition: transforms ONLY `.err`; leaves all 3 steering
-- channels (`wait`, `outOfFuel`, `blocked`) untouched!
def catchPost {S : Sig} {St E A : Type} (alg : PurePTAlg S St)
    (h : E → Comp S E A) (P : OutcomePost A E St) : OutcomePost A E St where
  onOk := P.onOk
  abort := {
    onErr := fun e s => wpComp (alg.toEffectAlg E) (h e) P s
    onWait := P.abort.onWait
    onOutOfFuel := P.abort.onOutOfFuel
    onBlocked := P.abort.onBlocked
  }

theorem wpComp_catch {S : Sig} {St E A : Type} (alg : PurePTAlg S St)
    (m : Comp S E A) (h : E → Comp S E A) (P : OutcomePost A E St) (s : St) :
    wpComp (alg.toEffectAlg E) (Comp.catchComp m h) P s ↔
      wpComp (alg.toEffectAlg E) m (catchPost alg h P) s := by
  induction m generalizing s with
  | done r =>
    cases r <;> exact Iff.rfl
  | perform op next ih =>
    change alg.step op (fun r s' => wpComp (alg.toEffectAlg E) (Comp.catchComp (next r) h) P s') s ↔
      alg.step op (fun r s' => wpComp (alg.toEffectAlg E) (next r) (catchPost alg h P) s') s
    have hfun : (fun r s' => wpComp (alg.toEffectAlg E) (Comp.catchComp (next r) h) P s') =
        (fun r s' => wpComp (alg.toEffectAlg E) (next r) (catchPost alg h P) s') :=
      funext (fun r => funext (fun s' => propext (ih r s')))
    rw [hfun]

-- Refinement preorder (`⊑`) and PT-equivalence (`≃`) on Kleisli arrows and computations.
def Refines {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (f g : A → Comp S E B) : Prop :=
  ∀ (P : OutcomePost B E St) (a : A) (s : St),
    wpComp alg (f a) P s → wpComp alg (g a) P s

def PTEquiv {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m1 m2 : Comp S E A) : Prop :=
  ∀ (P : OutcomePost A E St) (s : St),
    wpComp alg m1 P s ↔ wpComp alg m2 P s

theorem refines_refl {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (f : A → Comp S E B) : Refines alg f f :=
  fun _ _ _ h => h

theorem refines_trans {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    {f g h : A → Comp S E B} (h1 : Refines alg f g) (h2 : Refines alg g h) :
    Refines alg f h :=
  fun P a s hp => h2 P a s (h1 P a s hp)

-- Ordered-monad congruence laws (Swierstra & Baanen §4.2 `compositionality-left/right`).
theorem comp_left {S : Sig} {St E A B C : Type} (alg : EffectAlg S St E)
    {f1 f2 : A → Comp S E B} (g : B → Comp S E C)
    (hf : Refines alg f1 f2) :
    Refines alg (fun a => Comp.bind (f1 a) g) (fun a => Comp.bind (f2 a) g) := by
  intro P a s h
  rw [wpComp_bind] at h ⊢
  exact hf (bindPost alg g P) a s h

theorem comp_right {S : Sig} {St E A B C : Type} (alg : EffectAlg S St E)
    (f : A → Comp S E B) {g1 g2 : B → Comp S E C}
    (hg : Refines alg g1 g2) :
    Refines alg (fun a => Comp.bind (f a) g1) (fun a => Comp.bind (f a) g2) := by
  intro P a s h
  rw [wpComp_bind] at h ⊢
  refine wpComp_mono alg (f a) ?_ s h
  exact ⟨fun b s' hb => hg P b s' hb,
         fun _ _ he => he, fun _ hw => hw, fun _ hf => hf, fun _ hb => hb⟩

theorem ptEquiv_bind_cong {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    {m1 m2 : Comp S E A} (k : A → Comp S E B)
    (heq : PTEquiv alg m1 m2) :
    PTEquiv alg (Comp.bind m1 k) (Comp.bind m2 k) := by
  intro P s
  rw [wpComp_bind, wpComp_bind]
  exact heq (bindPost alg k P) s

/-! ## 2. Closing the `Effect.Comp` ↔ `Core.Tree` / `Fiber` / `Bilattice` Gap -/

def ifaceSig (I : Interface) : Sig where
  Op := I.Cmd
  Reply := I.Reply

def treeToComp {I : Interface} {A : Type} : Tree I A → Comp (ifaceSig I) Empty A
  | .ret a => .done (.ok a)
  | .call c next => .perform c (fun r => treeToComp (next r))

def mustAlg (I : Interface) : PurePTAlg (ifaceSig I) I.World where
  step := fun c K w => (∃ r v, I.step c w r v) ∧ ∀ r v, I.step c w r v → K r v
  mono := fun _ _ _ h _ ⟨en, all⟩ => ⟨en, fun r v st => h r v (all r v st)⟩

def mayAlg (I : Interface) : PurePTAlg (ifaceSig I) I.World where
  step := fun c K w => ∃ r v, I.step c w r v ∧ K r v
  mono := fun _ _ _ h _ ⟨r, v, st, ok⟩ => ⟨r, v, st, h r v ok⟩

theorem wpComp_must_iff_tree_must {I : Interface} {A : Type}
    (t : Tree I A) (Q : Test I A) (w : I.World) :
    wpComp ((mustAlg I).toEffectAlg Empty) (treeToComp t)
      (OutcomePost.mustOk (fun a v => Q v a)) w ↔ t.must Q w := by
  induction t generalizing w with
  | ret a => exact Iff.rfl
  | call c next ih =>
    unfold treeToComp wpComp PurePTAlg.toEffectAlg mustAlg Tree.must
    constructor
    · rintro ⟨en, all⟩
      exact ⟨en, fun r v st => (ih r v).mp (all r v st)⟩
    · rintro ⟨en, all⟩
      exact ⟨en, fun r v st => (ih r v).mpr (all r v st)⟩

theorem wpComp_may_iff_tree_may {I : Interface} {A : Type}
    (t : Tree I A) (Q : Test I A) (w : I.World) :
    wpComp ((mayAlg I).toEffectAlg Empty) (treeToComp t)
      (OutcomePost.mustOk (fun a v => Q v a)) w ↔ t.may Q w := by
  induction t generalizing w with
  | ret a => exact Iff.rfl
  | call c next ih =>
    unfold treeToComp wpComp PurePTAlg.toEffectAlg mayAlg Tree.may
    constructor
    · rintro ⟨r, v, st, ok⟩
      exact ⟨r, v, st, (ih r v).mp ok⟩
    · rintro ⟨r, v, st, ok⟩
      exact ⟨r, v, st, (ih r v).mpr ok⟩

-- Fiber morphism transport lifted onto `Effect.Comp`!
def mapComp {I J : Interface} {E A : Type} (m : Morphism I J) :
    Comp (ifaceSig I) E A → Comp (ifaceSig J) E A
  | .done r => .done r
  | .perform c next => .perform (m.cmd c) (fun r' => mapComp m (next (m.reply c r')))

def pullOutcomePost {I J : Interface} {E A : Type} (m : Morphism I J)
    (P : OutcomePost A E I.World) : OutcomePost A E J.World where
  onOk := fun a w => P.onOk a (m.world w)
  abort := {
    onErr := fun e w => P.abort.onErr e (m.world w)
    onWait := fun w => P.abort.onWait (m.world w)
    onOutOfFuel := fun w => P.abort.onOutOfFuel (m.world w)
    onBlocked := fun w => P.abort.onBlocked (m.world w)
  }

theorem wpComp_fiber_transport {I J : Interface} {E A : Type} (m : Morphism I J)
    (c : Comp (ifaceSig I) E A) (P : OutcomePost A E I.World) (w : J.World) :
    wpComp ((mustAlg I).toEffectAlg E) c P (m.world w) →
    wpComp ((mustAlg J).toEffectAlg E) (mapComp m c) (pullOutcomePost m P) w := by
  induction c generalizing w with
  | done r =>
    cases r <;> exact id
  | perform op next ih =>
    rintro ⟨en, all⟩
    refine ⟨m.forward op w en, fun r' v' stepJ => ?_⟩
    exact ih (m.reply op r') v' (all (m.reply op r') (m.world v') (m.backward op w r' v' stepJ))

-- Four-valued Bilattice lifting onto `Effect.Comp`: preserves consistency and `leK`.
structure BOutcomePost (A E St : Type) : Type where
  lo : OutcomePost A E St
  hi : OutcomePost A E St

def BOutcomePost.Consistent {A E St : Type} (P : BOutcomePost A E St) : Prop :=
  OutcomePost.le P.lo P.hi

def BOutcomePost.leK {A E St : Type} (P Q : BOutcomePost A E St) : Prop :=
  OutcomePost.le P.lo Q.lo ∧ OutcomePost.le Q.hi P.hi

def wpCompB {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) (P : BOutcomePost A E St) (s : St) : Bel where
  lo := wpComp alg m P.lo s
  hi := wpComp alg m P.hi s

theorem wpCompB_consistent {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) (P : BOutcomePost A E St) (hcons : P.Consistent) (s : St) :
    (wpCompB alg m P s).Consistent :=
  wpComp_mono alg m hcons s

theorem wpCompB_monoK {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) {P Q : BOutcomePost A E St} (href : P.leK Q) (s : St) :
    Bel.leK (wpCompB alg m P s) (wpCompB alg m Q s) :=
  ⟨wpComp_mono alg m href.1 s, wpComp_mono alg m href.2 s⟩

-- Reconciling Lean's `Bilattice.lean` with `@lionlang/core`'s `value.ts`:
-- 1. `joinK` (`belJoinK` in `value.ts`): precision join (`T ⊔_k F = C`).
def joinK (a b : Bel) : Bel := ⟨a.lo ∨ b.lo, a.hi ∧ b.hi⟩

theorem joinK_comm (a b : Bel) : joinK a b = joinK b a := by
  cases a; cases b
  unfold joinK
  congr 1
  · exact propext or_comm
  · exact propext and_comm

theorem joinK_lub {a b c : Bel} (ha : Bel.leK a c) (hb : Bel.leK b c) :
    Bel.leK (joinK a b) c :=
  ⟨fun h => h.elim ha.1 hb.1, fun hc => ⟨ha.2 hc, hb.2 hc⟩⟩

theorem joinK_T_F_eq_C : joinK Bel.T Bel.F = Bel.C := by
  unfold joinK Bel.T Bel.F Bel.C
  congr 1 <;> exact propext (by simp)

-- 2. `certifiesSafe` (`belCertifies` in `value.ts`: `b.lo ∧ b.hi`), strictly rejecting
--    BOTH holes (`U`) AND contradictions (`C`) while preserving monotonicity on all
--    consistent refinements!
def certifiesSafe (b : Bel) : Prop := b.lo ∧ b.hi

theorem certifiesSafe_iff_certifies_and_consistent (b : Bel) :
    certifiesSafe b ↔ b.certifies ∧ b.Consistent :=
  ⟨fun ⟨hl, hh⟩ => ⟨hl, fun _ => hh⟩, fun ⟨hl, hc⟩ => ⟨hl, hc hl⟩⟩

theorem certifiesSafe_T : certifiesSafe Bel.T := ⟨trivial, trivial⟩
theorem not_certifiesSafe_F : ¬certifiesSafe Bel.F := fun ⟨h, _⟩ => h
theorem not_certifiesSafe_U : ¬certifiesSafe Bel.U := fun ⟨h, _⟩ => h
theorem not_certifiesSafe_C : ¬certifiesSafe Bel.C := fun ⟨_, h⟩ => h

theorem certifiesSafe_monoK_consistent {a b : Bel} (h : Bel.leK a b)
    (hb : b.Consistent) : certifiesSafe a → certifiesSafe b :=
  fun ⟨hal, _⟩ =>
    have hbl : b.lo := h.1 hal
    ⟨hbl, hb hbl⟩

/-! ## 3. Handler-Indexed Soundness & Algebraic Effect Laws (Idea A) -/

-- Compatibility contract tying a concrete one-shot `LinearHandler` to an `EffectAlg`.
structure CompatibleHandler {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (alg : EffectAlg S St E) : Prop where
  soundStep : ∀ op (P : OutcomePost A E St) K s,
    alg.step op P.abort K s →
    match H.handle op s with
    | .resume r s' => K r s'
    | .abort o s' => P.eval o s'

-- Universal handler-indexed soundness for `Effect.runLinear` (Swierstra & Baanen §3.4 & §4).
theorem wpComp_linear_sound {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (alg : EffectAlg S St E)
    (hcompat : CompatibleHandler H alg)
    (m : Comp S E A) (P : OutcomePost A E St) (s : St) :
    wpComp alg m P s → P.eval (runLinear H m s).1 (runLinear H m s).2 := by
  induction m generalizing s with
  | done r => exact id
  | perform op next ih =>
    intro hwp
    unfold runLinear
    have hstep := hcompat.soundStep op P (fun r s' => wpComp alg (next r) P s') s hwp
    cases h : H.handle op s with
    | abort o s' =>
      rw [h] at hstep
      exact hstep
    | resume r s' =>
      rw [h] at hstep
      exact ih r s' hstep

-- Universal fuel-metered soundness for `Effect.runFuel`: whenever `P.abort.onOutOfFuel`
-- allows fuel exhaustion, `runFuel H fuel m s` satisfies `P` for EVERY `fuel : Nat`.
theorem wpComp_fuel_sound {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (alg : EffectAlg S St E)
    (hcompat : CompatibleHandler H alg)
    (m : Comp S E A) (P : OutcomePost A E St) (hfuelOk : ∀ s, P.abort.onOutOfFuel s)
    (fuel : Nat) (s : St) :
    wpComp alg m P s → P.eval (runFuel H fuel m s).1 (runFuel H fuel m s).2 := by
  induction m generalizing fuel s with
  | done r =>
    cases fuel <;> exact id
  | perform op next ih =>
    intro hwp
    cases fuel with
    | zero => exact hfuelOk s
    | succ n =>
      unfold runFuel
      have hstep := hcompat.soundStep op P (fun r s' => wpComp alg (next r) P s') s hwp
      cases h : H.handle op s with
      | abort o s' =>
        rw [h] at hstep
        exact hstep
      | resume r s' =>
        rw [h] at hstep
        exact ih r n s' hstep

-- Instantiation 1: Mutable State (`stateHandler`) + ALL 4 Plotkin-Power Laws as `≃`!
def statePTAlg (V : Type) : PurePTAlg (cellSig V) V where
  step
    | .get, K, v => K v v
    | .put v', K, _ => K () v'
  mono
    | .get, _, _, h, v, hv => h v v hv
    | .put v', _, _, h, _, hv => h () v' hv

theorem state_compatible (V E A : Type) :
    CompatibleHandler (stateHandler V E A) ((statePTAlg V).toEffectAlg E) where
  soundStep
    | .get, _, _, _, h => h
    | .put _, _, _, _, h => h

theorem wpState_sound {V E A : Type} (m : Comp (cellSig V) E A)
    (P : OutcomePost A E V) (v0 : V) :
    wpComp ((statePTAlg V).toEffectAlg E) m P v0 →
      P.eval (runLinear (stateHandler V E A) m v0).1
        (runLinear (stateHandler V E A) m v0).2 :=
  wpComp_linear_sound (stateHandler V E A) ((statePTAlg V).toEffectAlg E)
    (state_compatible V E A) m P v0

-- Initial-state relational WP (`statePT'` from Swierstra & Baanen §4): relates `v0` to `(a, v1)`.
def wpStateRel {V E A : Type} (m : Comp (cellSig V) E A)
    (R : V → Outcome A E → V → Prop) (v0 : V) : Prop :=
  wpComp ((statePTAlg V).toEffectAlg E) m
    { onOk := fun a v1 => R v0 (.ok a) v1
      abort := {
        onErr := fun e v1 => R v0 (.err e) v1
        onWait := fun v1 => R v0 .wait v1
        onOutOfFuel := fun v1 => R v0 .outOfFuel v1
        onBlocked := fun v1 => R v0 .blocked v1
      } } v0

theorem wpStateRel_sound {V E A : Type} (m : Comp (cellSig V) E A)
    (R : V → Outcome A E → V → Prop) (v0 : V) :
    wpStateRel m R v0 →
      R v0 (runLinear (stateHandler V E A) m v0).1
        (runLinear (stateHandler V E A) m v0).2 := by
  intro h
  have hs := wpState_sound m _ v0 h
  cases hres : (runLinear (stateHandler V E A) m v0).1 <;>
    simp only [hres, OutcomePost.eval] at hs ⊢ <;> exact hs

-- All 4 Plotkin-Power state algebraic equations proved as contextual PT-equivalences (`≃`)!
theorem state_law_get_put {V E A : Type} (k : Comp (cellSig V) E A) :
    PTEquiv ((statePTAlg V).toEffectAlg E)
      (Comp.bind getCell (fun v => Comp.bind (putCell v) (fun _ => k))) k := by
  intro P v
  exact Iff.rfl

theorem state_law_get_get {V E A : Type} (k : V → V → Comp (cellSig V) E A) :
    PTEquiv ((statePTAlg V).toEffectAlg E)
      (Comp.bind getCell (fun v1 => Comp.bind getCell (fun v2 => k v1 v2)))
      (Comp.bind getCell (fun v => k v v)) := by
  intro P v
  exact Iff.rfl

theorem state_law_put_put {V E A : Type} (v1 v2 : V) (k : Comp (cellSig V) E A) :
    PTEquiv ((statePTAlg V).toEffectAlg E)
      (Comp.bind (putCell v1) (fun _ => Comp.bind (putCell v2) (fun _ => k)))
      (Comp.bind (putCell v2) (fun _ => k)) := by
  intro P v
  exact Iff.rfl

theorem state_law_put_get {V E A : Type} (v1 : V) (k : V → Comp (cellSig V) E A) :
    PTEquiv ((statePTAlg V).toEffectAlg E)
      (Comp.bind (putCell v1) (fun _ => Comp.bind getCell k))
      (Comp.bind (putCell v1) (fun _ => k v1)) := by
  intro P v
  exact Iff.rfl

-- Instantiation 2: Memoized Thunks (`thunkHandler` — aborting handler!).
def thunkEffectAlg {V E : Type} (body : Outcome V E) :
    EffectAlg (thunkSig V) (ThunkState V × Nat) (ThunkErr E) where
  step
    | .force, ap, K, st =>
      match forceThunk body st with
      | (.ok v, st') => K v st'
      | (.err e, st') => ap.onErr e st'
      | (.wait, st') => ap.onWait st'
      | (.outOfFuel, st') => ap.onOutOfFuel st'
      | (.blocked, st') => ap.onBlocked st'
  mono
    | .force, _, _, _, _, he, hw, hf, hb, hK, st, hs => by
      dsimp only at hs ⊢
      generalize forceThunk body st = res at hs ⊢
      rcases res with ⟨o, st'⟩
      cases o with
      | ok v => exact hK v st' hs
      | err e => exact he e st' hs
      | wait => exact hw st' hs
      | outOfFuel => exact hf st' hs
      | blocked => exact hb st' hs

theorem thunk_compatible {V E A : Type} (body : Outcome V E) :
    CompatibleHandler (thunkHandler (A := A) body) (thunkEffectAlg body) where
  soundStep
    | .force, P, K, st, hwp => by
      dsimp only [thunkHandler, thunkEffectAlg] at hwp ⊢
      generalize forceThunk body st = res at hwp ⊢
      rcases res with ⟨o, st'⟩
      cases o <;> exact hwp

theorem wpThunk_sound {V E A : Type} (body : Outcome V E)
    (m : Comp (thunkSig V) (ThunkErr E) A)
    (P : OutcomePost A (ThunkErr E) (ThunkState V × Nat)) (st : ThunkState V × Nat) :
    wpComp (thunkEffectAlg body) m P st →
      P.eval (runLinear (thunkHandler body) m st).1
        (runLinear (thunkHandler body) m st).2 :=
  wpComp_linear_sound (thunkHandler body) (thunkEffectAlg body)
    (thunk_compatible body) m P st

-- Instantiation 3: Counterfactual `assuming` scoping (`scopeHandler` / `runAssuming`).
def scopePTAlg (W : Type) : PurePTAlg (scopeSig W) W where
  step | .readWorld, K, w => K w w
  mono | .readWorld, _, _, h, w, hw => h w w hw

theorem scope_compatible (W E A : Type) :
    CompatibleHandler (scopeHandler W E A) ((scopePTAlg W).toEffectAlg E) where
  soundStep | .readWorld, _, _, _, h => h

theorem wpAssuming_sound {W E A : Type} (edit : W → W)
    (body : Comp (scopeSig W) E A) (P : OutcomePost A E W) (w : W) :
    wpComp ((scopePTAlg W).toEffectAlg E) body
      { onOk := fun a _ => P.onOk a w
        abort := {
          onErr := fun e _ => P.abort.onErr e w
          onWait := fun _ => P.abort.onWait w
          onOutOfFuel := fun _ => P.abort.onOutOfFuel w
          onBlocked := fun _ => P.abort.onBlocked w
        } } (edit w) →
      P.eval (runAssuming edit body w).1 (runAssuming edit body w).2 := by
  intro h
  have hs := wpComp_linear_sound (scopeHandler W E A) ((scopePTAlg W).toEffectAlg E)
    (scope_compatible W E A) body _ (edit w) h
  unfold runAssuming
  cases hres : (runLinear (scopeHandler W E A) body (edit w)).1 <;>
    simp only [hres, OutcomePost.eval] at hs ⊢ <;> exact hs

/-! ## 4. General Recursion as an Effect + Petrol Soundness + Total Correctness (Idea B) -/

def recSig (I : Type) (O : I → Type) : Sig where
  Op := I
  Reply := O

abbrev RecProg (I : Type) (O : I → Type) (E : Type) :=
  (i : I) → Comp (recSig I O) E (O i)

def recCall {I : Type} {O : I → Type} {E : Type} (j : I) : Comp (recSig I O) E (O j) :=
  .perform j Comp.pure

-- Five-outcome fuel-bounded ("petrol") interpreter preserving Lion's steering signals.
def petrol {I : Type} {O : I → Type} {E A : Type} (f : RecProg I O E) :
    Nat → Comp (recSig I O) E A → Outcome A E
  | _, .done r => r
  | 0, .perform _ _ => .outOfFuel
  | n + 1, .perform j k => petrol f n (Comp.bind (f j) k)

-- Non-vacuous specification for a general-recursive function `I → O i`.
structure RecSpec (I : Type) (O : I → Type) : Type where
  pre : I → Prop
  post : (i : I) → O i → Prop
  nonVacuous : ∃ i, pre i

-- Structural one-step recursion invariant (Swierstra & Baanen §6 `invariant`).
-- Rejects unhandled `.err`, `.wait`, `.blocked`; checks recursive calls preserve `pre`
-- and assumes `post` for their replies.
def recInv {I : Type} {O : I → Type} {E : Type}
    (spec : RecSpec I O) (i : I) : Comp (recSig I O) E (O i) → Prop
  | .done (.ok v) => spec.pre i → spec.post i v
  | .done (.err _) => False
  | .done .wait => False
  | .done .outOfFuel => True
  | .done .blocked => False
  | .perform j k =>
    (spec.pre i → spec.pre j) ∧
    ∀ o, spec.post j o → recInv spec i (k o)

def wpSpec {I : Type} {O : I → Type} (spec : RecSpec I O)
    (P : (i : I) → O i → Prop) (i : I) : Prop :=
  spec.pre i ∧ ∀ o, spec.post i o → P i o

def wpRec {I : Type} {O : I → Type} {E : Type}
    (spec : RecSpec I O) (f : RecProg I O E)
    (P : (i : I) → O i → Prop) (i : I) : Prop :=
  wpSpec spec P i ∧ recInv spec i (f i)

theorem recInv_bind {I : Type} {O : I → Type} {E : Type}
    (spec : RecSpec I O) {j i : I}
    (m : Comp (recSig I O) E (O j)) (k : O j → Comp (recSig I O) E (O i))
    (hm : recInv spec j m) (hpj : spec.pre j)
    (hk : ∀ o, spec.post j o → recInv spec i (k o)) :
    recInv spec i (Comp.bind m k) := by
  induction m with
  | done r =>
    cases r with
    | ok v => exact hk v (hm hpj)
    | err _ => exact False.elim hm
    | wait => exact False.elim hm
    | outOfFuel => trivial
    | blocked => exact False.elim hm
  | perform j' k' ih =>
    exact ⟨fun _ => hm.1 hpj, fun o ho => ih o (hm.2 o ho)⟩

-- Partial-correctness fuel ("petrol") soundness (Swierstra & Baanen §6):
-- For ANY fuel `n : Nat`, `petrol f n (f i)` either hits `.outOfFuel` OR returns `.ok v`
-- satisfying `P i v` (never returns a wrong `.ok`, `.err`, `.wait`, or `.blocked`!).
theorem rec_petrol_sound {I : Type} {O : I → Type} {E : Type}
    (f : RecProg I O E) (spec : RecSpec I O) (P : (i : I) → O i → Prop)
    (hall : ∀ i, spec.pre i → recInv spec i (f i)) :
    ∀ (n : Nat) (i : I) (m : Comp (recSig I O) E (O i)),
      wpSpec spec P i → recInv spec i m →
      (OutcomePost.fuelSafe (fun v (_ : Unit) => P i v)).eval (petrol f n m) () := by
  intro n
  induction n with
  | zero =>
    intro i m ⟨hpre, hpost⟩ hinv
    cases m with
    | done r =>
      cases r with
      | ok v => exact hpost v (hinv hpre)
      | err _ => exact False.elim hinv
      | wait => exact False.elim hinv
      | outOfFuel => trivial
      | blocked => exact False.elim hinv
    | perform _ _ => trivial
  | succ n ih =>
    intro i m ⟨hpre, hpost⟩ hinv
    cases m with
    | done r =>
      cases r with
      | ok v => exact hpost v (hinv hpre)
      | err _ => exact False.elim hinv
      | wait => exact False.elim hinv
      | outOfFuel => trivial
      | blocked => exact False.elim hinv
    | perform j k =>
      have hpj : spec.pre j := hinv.1 hpre
      have hbind : recInv spec i (Comp.bind (f j) k) :=
        recInv_bind spec (f j) k (hall j hpj) hpj hinv.2
      exact ih i (Comp.bind (f j) k) ⟨hpre, hpost⟩ hbind

-- Fuel-monotone lemma: adding extra fuel never invalidates a completed `.ok v` run.
theorem petrol_mono_ok {I : Type} {O : I → Type} {E A : Type}
    (f : RecProg I O E) (n : Nat) (m : Comp (recSig I O) E A) (v : A) :
    petrol f n m = .ok v → ∀ k, petrol f (n + k) m = .ok v := by
  induction n generalizing m with
  | zero =>
    intro h k
    cases m with
    | done r =>
      cases k <;> exact h
    | perform _ _ => cases h
  | succ n ih =>
    intro h k
    cases m with
    | done r =>
      simp only [petrol] at h ⊢
      exact h
    | perform j next =>
      unfold petrol at h
      have hstep : petrol f ((n + 1) + k) (.perform j next) =
          petrol f (n + k) (Comp.bind (f j) next) := by
        rw [Nat.add_right_comm]
        rfl
      rw [hstep]
      exact ih (Comp.bind (f j) next) h k

-- Fuel composition for `Comp.bind`: if `m` completes in `n1` steps and `k v` in `n2`,
-- then `Comp.bind m k` completes in `n1 + n2` steps!
theorem petrol_bind_ok {I : Type} {O : I → Type} {E A B : Type}
    (f : RecProg I O E) (n1 n2 : Nat)
    (m : Comp (recSig I O) E A) (k : A → Comp (recSig I O) E B) (a : A) (b : B)
    (hm : petrol f n1 m = .ok a) (hk : petrol f n2 (k a) = .ok b) :
    petrol f (n1 + n2) (Comp.bind m k) = .ok b := by
  induction n1 generalizing m with
  | zero =>
    cases m with
    | done r =>
      cases r with
      | ok v =>
        unfold petrol at hm
        injection hm with eq
        subst eq
        simpa [Comp.bind] using hk
      | err _ | wait | outOfFuel | blocked => cases hm
    | perform _ _ => cases hm
  | succ n1 ih =>
    cases m with
    | done r =>
      cases r with
      | ok v =>
        unfold petrol at hm
        injection hm with eq
        subst eq
        simpa [Comp.bind, Nat.add_comm] using petrol_mono_ok f n2 (k v) b hk (n1 + 1)
      | err _ | wait | outOfFuel | blocked => cases hm
    | perform j next =>
      unfold petrol at hm
      have hstep : petrol f (n1 + 1 + n2) (Comp.bind (.perform j next) k) =
          petrol f (n1 + n2) (Comp.bind (Comp.bind (f j) next) k) := by
        calc petrol f (n1 + 1 + n2) (Comp.bind (.perform j next) k)
            = petrol f ((n1 + n2) + 1) (.perform j (fun r => Comp.bind (next r) k)) := by
                rw [Nat.add_right_comm]; rfl
          _ = petrol f (n1 + n2) (Comp.bind (f j) (fun r => Comp.bind (next r) k)) := rfl
          _ = petrol f (n1 + n2) (Comp.bind (Comp.bind (f j) next) k) := by
                rw [Comp.bind_assoc]
      rw [hstep]
      exact ih (Comp.bind (f j) next) hm

-- Well-founded ranking invariant for total correctness (unifying Swierstra §6 + Lion Phase 2).
def recDecreases {I : Type} {O : I → Type} {E : Type}
    (spec : RecSpec I O) (rank : I → Nat) (bound : Nat) :
    Comp (recSig I O) E A → Prop
  | .done (.ok _) => True
  | .done (.err _) => False
  | .done .wait => False
  | .done .outOfFuel => False
  | .done .blocked => False
  | .perform j k =>
    spec.pre j ∧ rank j < bound ∧
    ∀ o, spec.post j o → recDecreases spec rank bound (k o)

-- Total correctness theorem: partial correctness (`recInv`) + well-founded Nat ranking
-- (`recDecreases`) ⇒ guaranteed termination with finite fuel AND postcondition satisfaction!
theorem rec_total_correct {I : Type} {O : I → Type} {E : Type}
    (f : RecProg I O E) (spec : RecSpec I O) (rank : I → Nat)
    (hinv : ∀ i, spec.pre i → recInv spec i (f i))
    (hdec : ∀ i, spec.pre i → recDecreases spec rank (rank i) (f i)) :
    ∀ i, spec.pre i → ∃ n v, petrol f n (f i) = .ok v ∧ spec.post i v := by
  have strong : ∀ (b : Nat) (i : I), rank i ≤ b → spec.pre i →
      ∃ n v, petrol f n (f i) = .ok v ∧ spec.post i v := by
    intro b
    induction b with
    | zero =>
      intro i hle hpre
      have hd := hdec i hpre
      have hi := hinv i hpre
      cases hfi : f i with
      | done r =>
        rw [hfi] at hd hi
        cases r with
        | ok v => exact ⟨0, v, rfl, hi hpre⟩
        | err _ | wait | outOfFuel | blocked => exact False.elim hd
      | perform j k =>
        rw [hfi] at hd
        have hlt : rank j < 0 := Nat.lt_of_lt_of_le hd.2.1 hle
        exact False.elim (Nat.not_lt_zero _ hlt)
    | succ b ih =>
      -- Helper over any computation whose calls have `rank j ≤ b`.
      have runComp : ∀ (i : I) (m : Comp (recSig I O) E (O i)),
          spec.pre i → recInv spec i m → recDecreases spec rank (b + 1) m →
          ∃ n v, petrol f n m = .ok v ∧ spec.post i v := by
        intro i m hpre hm hd
        induction m with
        | done r =>
          cases r with
          | ok v => exact ⟨0, v, rfl, hm hpre⟩
          | err _ | wait | outOfFuel | blocked => exact False.elim hd
        | perform j k ihk =>
          have hle_j : rank j ≤ b := Nat.le_of_lt_succ hd.2.1
          obtain ⟨n1, o, hpet1, hpost1⟩ := ih j hle_j hd.1
          obtain ⟨n2, v, hpet2, hpost2⟩ := ihk o (hm.2 o hpost1) (hd.2.2 o hpost1)
          refine ⟨(n1 + n2) + 1, v, ?_, hpost2⟩
          unfold petrol
          exact petrol_bind_ok f n1 n2 (f j) k o v hpet1 hpet2
      intro i hle hpre
      have hd : recDecreases spec rank (b + 1) (f i) := by
        have hlt_lift : ∀ {A} (m : Comp (recSig I O) E A),
            recDecreases spec rank (rank i) m → recDecreases spec rank (b + 1) m := by
          intro A m
          induction m with
          | done r => cases r <;> exact id
          | perform j k ihm =>
            rintro ⟨hj, hlt, hk⟩
            exact ⟨hj, Nat.lt_of_lt_of_le hlt hle, fun o ho => ihm o (hk o ho)⟩
        exact hlt_lift (f i) (hdec i hpre)
      exact runComp i (f i) hpre (hinv i hpre) hd
  intro i hpre
  exact strong (rank i) i (Nat.le_refl _) hpre

-- Concrete Case Study 1: McCarthy's 91-function (partial correctness under arbitrary fuel!).
def f91 : RecProg Nat (fun _ => Nat) Empty := fun i =>
  if 100 < i then Comp.pure (i - 10)
  else Comp.bind (recCall (i + 11)) recCall

def f91Post (i o : Nat) : Prop :=
  if 100 < i then o = i - 10 else o = 91

def f91Spec : RecSpec Nat (fun _ => Nat) where
  pre := fun _ => True
  post := f91Post
  nonVacuous := ⟨0, trivial⟩

theorem f91_inv (i : Nat) : recInv f91Spec i (f91 i) := by
  unfold f91
  split
  · rename_i hgt
    intro _
    dsimp only [f91Spec, f91Post]
    rw [if_pos hgt]
  · rename_i hle
    refine ⟨fun _ => trivial, fun (o : Nat) ho => ⟨fun _ => trivial, fun (o' : Nat) ho' _ => ?_⟩⟩
    dsimp only [f91Spec, f91Post] at ho ho' ⊢
    rw [if_neg hle]
    by_cases h1 : 100 < i + 11
    · rw [if_pos h1] at ho
      have hoN : o = i + 11 - 10 := ho
      by_cases h2 : 100 < o
      · rw [if_pos h2] at ho'
        have hoN' : o' = o - 10 := ho'
        omega
      · rw [if_neg h2] at ho'
        exact ho'
    · rw [if_neg h1] at ho
      have hoN : o = 91 := ho
      have h2 : ¬(100 < o) := by omega
      rw [if_neg h2] at ho'
      exact ho'

theorem f91_petrol_sound (n i : Nat) :
    (OutcomePost.fuelSafe (fun v (_ : Unit) => f91Post i v)).eval
      (petrol f91 n (f91 i)) () :=
  rec_petrol_sound f91 f91Spec f91Post (fun j _ => f91_inv j) n i (f91 i)
    ⟨trivial, fun _ h => h⟩ (f91_inv i)

-- Concrete Case Study 2: Total recursive `sumTo` proved terminating + exact via `rec_total_correct`!
def sumTo : RecProg Nat (fun _ => Nat) Empty
  | 0 => Comp.pure 0
  | n + 1 => Comp.bind (recCall n) (fun acc => Comp.pure (n + 1 + acc))

def sumSpec : RecSpec Nat (fun _ => Nat) where
  pre := fun _ => True
  post := fun n out => 2 * out = n * (n + 1)
  nonVacuous := ⟨0, trivial⟩

theorem sumTo_total_correct (n : Nat) :
    ∃ fuel v, petrol sumTo fuel (sumTo n) = .ok v ∧ 2 * v = n * (n + 1) := by
  refine rec_total_correct sumTo sumSpec id ?_ ?_ n trivial
  · intro i _
    cases i with
    | zero => intro _; rfl
    | succ k =>
      refine ⟨fun _ => trivial, fun acc hacc _ => ?_⟩
      change 2 * (k + 1 + acc) = (k + 1) * (k + 2)
      change 2 * acc = k * (k + 1) at hacc
      have h1 : 2 * (k + 1 + acc) = 2 * (k + 1) + 2 * acc := by omega
      rw [h1, hacc]
      have h2 : (k + 1) * (k + 2) = (k + 1) * k + (k + 1) * 2 := Nat.mul_add (k + 1) k 2
      have h3 : (k + 1) * k = k * (k + 1) := Nat.mul_comm (k + 1) k
      have h4 : (k + 1) * 2 = 2 * (k + 1) := Nat.mul_comm (k + 1) 2
      omega
  · intro i _
    cases i with
    | zero => trivial
    | succ k => exact ⟨trivial, Nat.lt_succ_self k, fun _ _ => trivial⟩

/-! ## 5. Specification Holes as an Effect & Bidirectional Stepwise Refinement (Idea C) -/

-- Universe-safe mixed code + specification trees (`Type 1`, zero `--type-in-type`!).
-- Unlike leaf-only holes, `specHole` can appear anywhere mid-computation.
inductive MixComp (S : Sig) (St E : Type) : Type → Type 1 where
  | done {A : Type} (r : Outcome A E) : MixComp S St E A
  | perform {A : Type} (op : S.Op) (k : S.Reply op → MixComp S St E A) : MixComp S St E A
  | specHole {A : Type} (B : Type) (pre : St → Prop) (post : St → B → St → Prop)
      (k : B → MixComp S St E A) : MixComp S St E A

namespace MixComp

def embed {S : Sig} {St E A : Type} : Comp S E A → MixComp S St E A
  | .done r => .done r
  | .perform op next => .perform op (fun r => embed (next r))

def bind {S : Sig} {St E A B : Type} :
    MixComp S St E A → (A → MixComp S St E B) → MixComp S St E B
  | .done (.ok a), k => k a
  | .done (.err e), _ => .done (.err e)
  | .done .wait, _ => .done .wait
  | .done .outOfFuel, _ => .done .outOfFuel
  | .done .blocked, _ => .done .blocked
  | .perform op next, k => .perform op (fun r => bind (next r) k)
  | .specHole C pre post next, k => .specHole C pre post (fun c => bind (next c) k)

-- Executable fragment gate (mirrors `containsHole` membrane in Lion).
def isExecutable {S : Sig} {St E A : Type} : MixComp S St E A → Prop
  | .done _ => True
  | .perform _ next => ∀ r, isExecutable (next r)
  | .specHole _ _ _ _ => False

-- Weakest-precondition semantics for mixed code + specification programs.
def wpMix {S : Sig} {St E A : Type} (alg : EffectAlg S St E) :
    MixComp S St E A → OutcomePost A E St → St → Prop
  | .done r, P, s => P.eval r s
  | .perform op next, P, s => alg.step op P.abort (fun r s' => wpMix alg (next r) P s') s
  | .specHole _ pre post next, P, s =>
    pre s ∧ ∀ b s', post s b s' → wpMix alg (next b) P s'

theorem wpMix_mono {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : MixComp S St E A) {P Q : OutcomePost A E St} (h : OutcomePost.le P Q) (s : St) :
    wpMix alg m P s → wpMix alg m Q s := by
  induction m generalizing s with
  | done r =>
    cases r with
    | ok v => exact h.1 v s
    | err e => exact h.2.1 e s
    | wait => exact h.2.2.1 s
    | outOfFuel => exact h.2.2.2.1 s
    | blocked => exact h.2.2.2.2 s
  | perform op next ih =>
    exact alg.mono op P.abort Q.abort _ _
      h.2.1 h.2.2.1 h.2.2.2.1 h.2.2.2.2 (fun r s' => ih r s') s
  | specHole _ _ _ next ih =>
    rintro ⟨hp, hall⟩
    exact ⟨hp, fun b s' hpost => ih b s' (hall b s' hpost)⟩

theorem embed_executable {S : Sig} {St E A : Type} (m : Comp S E A) :
    isExecutable (St := St) (embed m) := by
  induction m with
  | done _ => trivial
  | perform _ _ ih => exact ih

theorem wpMix_embed {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : Comp S E A) (P : OutcomePost A E St) (s : St) :
    wpMix alg (embed m) P s ↔ wpComp alg m P s := by
  induction m generalizing s with
  | done _ => exact Iff.rfl
  | perform op next ih =>
    unfold embed wpMix wpComp
    have hfun : (fun r s' => wpMix alg (embed (next r)) P s') =
        (fun r s' => wpComp alg (next r) P s') :=
      funext (fun r => funext (fun s' => propext (ih r s')))
    rw [hfun]

theorem wpMix_bind {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (m : MixComp S St E A) (k : A → MixComp S St E B) (P : OutcomePost B E St) (s : St) :
    wpMix alg (bind m k) P s ↔
      wpMix alg m { onOk := fun a s' => wpMix alg (k a) P s', abort := P.abort } s := by
  induction m generalizing s with
  | done r => cases r <;> exact Iff.rfl
  | perform op next ih =>
    unfold bind wpMix
    have hfun : (fun r s' => wpMix alg (bind (next r) k) P s') =
        (fun r s' => wpMix alg (next r)
          { onOk := fun a s'' => wpMix alg (k a) P s'', abort := P.abort } s') :=
      funext (fun r => funext (fun s' => propext (ih r s')))
    rw [hfun]
  | specHole _ _ _ next ih =>
    unfold bind wpMix
    constructor
    · rintro ⟨hp, hall⟩
      exact ⟨hp, fun b s' hpost => (ih b s').mp (hall b s' hpost)⟩
    · rintro ⟨hp, hall⟩
      exact ⟨hp, fun b s' hpost => (ih b s').mpr (hall b s' hpost)⟩

-- Sound hole-filling theorem: if an executable `impl : Comp S E B` refines `(pre, post)`
-- (i.e. `pre s → wpComp alg impl (mustOk (post s)) s`), then replacing `specHole B pre post k`
-- with `bind (embed impl) k` provably refines the entire enclosing mixed computation!
theorem fill_hole_refines {S : Sig} {St E A B : Type} (alg : EffectAlg S St E)
    (pre : St → Prop) (post : St → B → St → Prop)
    (impl : Comp S E B) (k : B → MixComp S St E A)
    (himpl : ∀ s, pre s → wpComp alg impl (OutcomePost.mustOk (fun b s' => post s b s')) s)
    (P : OutcomePost A E St) (s : St) :
    wpMix alg (.specHole B pre post k) P s →
    wpMix alg (bind (embed impl) k) P s := by
  rintro ⟨hpre, hk⟩
  rw [wpMix_bind, wpMix_embed]
  have h0 := himpl s hpre
  refine wpComp_mono alg impl ?_ s h0
  exact ⟨fun b s' hpost => hk b s' hpost,
         fun _ _ h => False.elim h, fun _ h => False.elim h,
         fun _ h => False.elim h, fun _ h => False.elim h⟩

-- Extract a certified executable `Comp` once every `specHole` has been refined away.
def extract {S : Sig} {St E A : Type} :
    (m : MixComp S St E A) → isExecutable m → Comp S E A
  | .done r, _ => .done r
  | .perform op next, hex => .perform op (fun r => extract (next r) (hex r))
  | .specHole _ _ _ _, hex => False.elim hex

theorem extract_wp_iff {S : Sig} {St E A : Type} (alg : EffectAlg S St E)
    (m : MixComp S St E A) (hex : isExecutable m) (P : OutcomePost A E St) (s : St) :
    wpComp alg (extract m hex) P s ↔ wpMix alg m P s := by
  induction m generalizing s with
  | done _ => exact Iff.rfl
  | perform op next ih =>
    unfold extract wpComp wpMix
    have hfun : (fun r s' => wpComp alg (extract (next r) (hex r)) P s') =
        (fun r s' => wpMix alg (next r) P s') :=
      funext (fun r => funext (fun s' => propext (ih r (hex r) s')))
    rw [hfun]
  | specHole _ _ _ _ => exact False.elim hex

theorem extract_linear_sound {S : Sig} {St E A : Type}
    (H : LinearHandler S St E A) (alg : EffectAlg S St E)
    (hcompat : CompatibleHandler H alg)
    (m : MixComp S St E A) (hex : isExecutable m)
    (P : OutcomePost A E St) (s : St) :
    wpMix alg m P s →
      P.eval (runLinear H (extract m hex) s).1 (runLinear H (extract m hex) s).2 := by
  intro h
  exact wpComp_linear_sound H alg hcompat (extract m hex) P s
    ((extract_wp_iff alg m hex P s).mpr h)

-- Bidirectional residual specification operators (`tril` / `trir` from Swierstra & Baanen §7.1).
def tril {St : Type} (Q : St → St → Prop) (pre : St → Prop) (s1 : St) : Prop :=
  ∃ s0, pre s0 ∧ Q s0 s1

def trir {St A : Type} (Q : St → St → Prop) (pre : St → Prop)
    (post : St → A → St → Prop) (s1 : St) (a : A) (s2 : St) : Prop :=
  ∀ s0, pre s0 ∧ Q s0 s1 → post s0 a s2

-- Committing to a stateful `put x` prefix transforms a goal `(pre, post)` into the
-- residual hole specification `(tril (putRel x) pre, trir (putRel x) pre post)`.
def putRel {V : Type} (x : V) (_s0 s1 : V) : Prop := s1 = x

theorem forward_put_step_sound {V E A : Type}
    (x : V) (pre : V → Prop) (post : V → A → V → Prop)
    (P : OutcomePost A E V) (v0 : V) :
    wpMix ((statePTAlg V).toEffectAlg E)
      (.specHole A pre post (fun a => .done (.ok a))) P v0 →
    wpMix ((statePTAlg V).toEffectAlg E)
      (.perform (.put x) (fun _ =>
        .specHole A (tril (putRel x) pre) (trir (putRel x) pre post)
          (fun a => .done (.ok a)))) P v0 := by
  rintro ⟨hpre, hk⟩
  refine ⟨⟨v0, hpre, rfl⟩, fun a v2 hres => ?_⟩
  exact hk a v2 (hres v0 ⟨hpre, rfl⟩)

-- Committing to a stateful `get` prefix yields a reply-indexed residual hole `r = s0`.
def getRel {V : Type} (r s0 s1 : V) : Prop := r = s0 ∧ s1 = s0

theorem forward_get_step_sound {V E A : Type}
    (pre : V → Prop) (post : V → A → V → Prop)
    (P : OutcomePost A E V) (v0 : V) :
    wpMix ((statePTAlg V).toEffectAlg E)
      (.specHole A pre post (fun a => .done (.ok a))) P v0 →
    wpMix ((statePTAlg V).toEffectAlg E)
      (.perform .get (fun r =>
        .specHole A (tril (getRel r) pre) (trir (getRel r) pre post)
          (fun a => .done (.ok a)))) P v0 := by
  rintro ⟨hpre, hk⟩
  refine ⟨⟨v0, hpre, ⟨rfl, rfl⟩⟩, fun a v2 hres => ?_⟩
  exact hk a v2 (hres v0 ⟨hpre, ⟨rfl, rfl⟩⟩)

end MixComp

/-! ## 6. Adversarial Negative Controls -/

namespace Controls

-- Control 1: A non-monotone predicate transformer directly falsifies `comp_right`!
-- `g1 = done .blocked` refines `g2 = pure ()` under `mustOk` (False -> P), yet under
-- non-monotone `antiStep`, `bind getCell g1` does NOT refine `bind getCell g2`!
def antiStep : (op : (cellSig Unit).Op) → ((cellSig Unit).Reply op → Unit → Prop) → Unit → Prop
  | .get, K, _ => ¬ K () ()
  | .put _, K, _ => ¬ K () ()

def wpAnti : Comp (cellSig Unit) Empty Unit → OutcomePost Unit Empty Unit → Unit → Prop
  | .done r, P, s => P.eval r s
  | .perform op next, P, s => antiStep op (fun r s' => wpAnti (next r) P s') s

theorem nonMonotone_breaks_comp_right :
    let f : Comp (cellSig Unit) Empty Unit := getCell
    let g1 : Unit → Comp (cellSig Unit) Empty Unit := fun _ => .done .blocked
    let g2 : Unit → Comp (cellSig Unit) Empty Unit := fun _ => Comp.pure ()
    let P := OutcomePost.mustOk (E := Empty) (fun (_ _ : Unit) => True)
    (∀ (Q : OutcomePost Unit Empty Unit) (u s : Unit),
      Q.abort.onBlocked s = False → wpAnti (g1 u) Q s → wpAnti (g2 u) Q s) ∧
    wpAnti (Comp.bind f g1) P () ∧
    ¬ wpAnti (Comp.bind f g2) P () :=
  ⟨fun _ _ _ hblk h => False.elim (hblk ▸ h), fun h => h, fun h => h trivial⟩

-- Control 2: Swierstra & Baanen's `allPT` (`Fail ↦ True`) vacuously accepts a blocked
-- computation, whereas Lion's demonic `OutcomePost.mustOk` strictly rejects `.blocked`!
def vacuousBlockedPost {A E St : Type} (Q : A → St → Prop) : OutcomePost A E St where
  onOk := Q
  abort := {
    onErr := fun _ _ => False
    onWait := fun _ => False
    onOutOfFuel := fun _ => False
    onBlocked := fun _ => True
  }

theorem vacuous_allPT_accepts_blocked :
    wpComp ((statePTAlg Nat).toEffectAlg Unit)
      (Comp.done (A := Nat) .blocked)
      (vacuousBlockedPost (fun _ _ => False)) 0 ∧
    ¬ wpComp ((statePTAlg Nat).toEffectAlg Unit)
      (Comp.done (A := Nat) .blocked)
      (OutcomePost.mustOk (fun _ _ => True)) 0 :=
  ⟨trivial, fun h => h⟩

-- Control 3: Swallowing `.outOfFuel` in a broken catch violates `wpComp_catch` steering safety!
theorem swallowed_fuel_breaks_wpCatch :
    wpComp ((statePTAlg Nat).toEffectAlg Unit)
      (Effect.Controls.badCatch 0 (.done .outOfFuel))
      (OutcomePost.mustOk (fun v _ => v = 0)) 0 ∧
    ¬ wpComp ((statePTAlg Nat).toEffectAlg Unit)
      (Comp.catchComp (.done .outOfFuel) (fun _ => .done (.ok 0)))
      (OutcomePost.mustOk (fun v _ => v = 0)) 0 :=
  ⟨rfl, fun h => h⟩

-- Control 4: A wrong `f91` specification (`o = 90` for `i ≤ 100`) fails `recInv`!
def badF91Spec : RecSpec Nat (fun _ => Nat) where
  pre := fun _ => True
  post := fun i o => if 100 < i then o = i - 10 else o = 90
  nonVacuous := ⟨0, trivial⟩

theorem wrong_f91_spec_refuted : ¬ recInv badF91Spec 100 (f91 100) := by
  intro h
  dsimp only [f91, recInv, badF91Spec] at h
  have h1 := h.2 101 (by decide)
  have h2 := h1.2 91 (by decide) trivial
  simp at h2

-- Control 5: An unfilled `specHole` can satisfy `wpMix` yet is NEVER `isExecutable`!
theorem unfilled_hole_not_executable :
    let m : MixComp (cellSig Nat) Nat Empty Nat :=
      .specHole Nat (fun s => s = 5) (fun _ b _ => b = 5) (fun b => .done (.ok b))
    MixComp.wpMix ((statePTAlg Nat).toEffectAlg Empty) m
      (OutcomePost.mustOk (fun v _ => v = 5)) 5 ∧
    ¬ MixComp.isExecutable m :=
  ⟨⟨rfl, fun _ _ hb => hb⟩, fun h => h⟩

-- Control 6: Moving from `T` to conflict `C` is a `<=_k` step yet `certifiesSafe`
-- strictly revokes certification (resolving the Lean `lo` vs TS `lo && hi` gap!).
theorem certifiesSafe_refutes_conflict_monoK :
    Bel.leK Bel.T Bel.C ∧ certifiesSafe Bel.T ∧ ¬certifiesSafe Bel.C :=
  ⟨⟨fun _ => trivial, fun h => False.elim h⟩, certifiesSafe_T, not_certifiesSafe_C⟩

end Controls

#print axioms wpComp_mono
#print axioms wpComp_bind
#print axioms wpComp_catch
#print axioms comp_left
#print axioms comp_right
#print axioms ptEquiv_bind_cong
#print axioms wpComp_must_iff_tree_must
#print axioms wpComp_may_iff_tree_may
#print axioms wpComp_fiber_transport
#print axioms wpCompB_consistent
#print axioms wpCompB_monoK
#print axioms joinK_comm
#print axioms joinK_lub
#print axioms joinK_T_F_eq_C
#print axioms certifiesSafe_iff_certifies_and_consistent
#print axioms certifiesSafe_T
#print axioms not_certifiesSafe_F
#print axioms not_certifiesSafe_U
#print axioms not_certifiesSafe_C
#print axioms certifiesSafe_monoK_consistent
#print axioms wpComp_linear_sound
#print axioms wpComp_fuel_sound
#print axioms wpState_sound
#print axioms wpStateRel_sound
#print axioms state_law_get_put
#print axioms state_law_get_get
#print axioms state_law_put_put
#print axioms state_law_put_get
#print axioms wpThunk_sound
#print axioms wpAssuming_sound
#print axioms rec_petrol_sound
#print axioms rec_total_correct
#print axioms f91_inv
#print axioms f91_petrol_sound
#print axioms sumTo_total_correct
#print axioms MixComp.wpMix_mono
#print axioms MixComp.wpMix_bind
#print axioms MixComp.fill_hole_refines
#print axioms MixComp.extract_linear_sound
#print axioms MixComp.forward_put_step_sound
#print axioms MixComp.forward_get_step_sound
#print axioms Controls.nonMonotone_breaks_comp_right
#print axioms Controls.vacuous_allPT_accepts_blocked
#print axioms Controls.swallowed_fuel_breaks_wpCatch
#print axioms Controls.wrong_f91_spec_refuted
#print axioms Controls.unfilled_hole_not_executable
#print axioms Controls.certifiesSafe_refutes_conflict_monoK

end Lion.KernelV2.EffectWP
