import Core
import Outcomes
import Signed
import Authority
import Scoped
import Behavior
import Fiber
import Effect
import Bilattice
import Evidence

/- KERNEL.P1 (BridgeIslands). Compiles Core Spine v2 together with five
   previously separate or disconnected Lean modules in one Lean 4.21.0 build
   and proves exact embedding theorems unifying them:
   (1) unified/Core + Outcomes  (conservative Core extension)
   (2) signed/Signed            (3-valued Well-Founded Semantics -> Bilattice)
   (3) authority/Authority      (proof-authority Galois algebra -> Evidence)
   (4) requests/Scoped          (two-world assuming staging -> Effect.runAssuming)
   (5) parity/Behavior          (finite/infinite Machines -> Effect.runLinear) -/
namespace Lion.KernelV2.Bridge

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.Bilattice
open Lion.KernelV2.Evidence

-- Island 1: Conservative embedding of unified/Core.lean and unified/Outcomes.lean.
-- At Morphism.id and Bel.ofProp, Core Spine v2 agrees identically with Tree.may,
-- Tree.must, and Outcome.leaf without altering any existing Core theorem.
theorem island1_core_conservative {I : Interface} {A : Type}
    (t : Tree I A) (Q : Test I A) (w : I.World) :
    Morphism.mapTree (Morphism.id I) t = t ∧
    mayB t (fun v a => Bel.ofProp (Q v a)) w = Bel.ofProp (t.may Q w) ∧
    mustB t (fun v a => Bel.ofProp (Q v a)) w = Bel.ofProp (t.must Q w) ∧
    (t.may Q w ↔ ∃ e, Outcome.leaf t w e ∧ Outcome.accepts Q e) ∧
    (t.must Q w ↔ ∀ e, Outcome.leaf t w e → Outcome.accepts Q e) :=
  ⟨Morphism.mapTree_id t, rfl, rfl, Outcome.may_iff t Q w, Outcome.must_iff t Q w⟩

-- Island 2: Embedding Van Gelder 3-valued Well-Founded Semantics (signed/Signed.lean)
-- into Bilattice.Bel. Every alternating-fixpoint bound (lo, hi) is Bel.Consistent,
-- and any undecided atom (lo = false, hi = true) blocks definite proof certification.
def ofSigned {A : Type} (b : Lion.Signed.Bounds A Bool) (a : A) : Bel where
  lo := b.lo a = true
  hi := b.hi a = true

theorem island2_signed_wfs_consistent {A : Type} [DecidableEq A]
    (cs : List (Lion.Signed.Clause A)) (facts : A → Bool) (n k : Nat) (a : A) :
    (ofSigned (Lion.Signed.run Lion.Signed.scalar cs facts n k) a).Consistent :=
  Lion.Signed.consistent cs facts n k a

theorem island2_signed_undecided_blocks_proof {A : Type}
    (b : Lion.Signed.Bounds A Bool) (a : A)
    (hlo : b.lo a = false) (hhi : b.hi a = true) :
    ¬Bel.certifies (ofSigned b a) ∧ ¬Bel.certifies (Bel.neg (ofSigned b a)) := by
  constructor
  · intro h
    unfold Bel.certifies ofSigned at h
    rw [hlo] at h
    cases h
  · intro h
    unfold Bel.certifies Bel.neg ofSigned at h
    exact h hhi

-- Island 3: Recovering proof-authority Galois algebra (authority/Authority.lean)
-- from a sound De Bruijn ProofKernel and its transport along interface morphisms.
def kernelReq {I : Interface} (K : ProofKernel I) (w : I.World) (q : K.Claim) (c : K.Cert) :
    Lion.Authority.Request I.World K.Claim K.Cert :=
  ⟨w, q, c⟩

def kernelLocal {I : Interface} (K : ProofKernel I)
    (x : Lion.Authority.Request I.World K.Claim K.Cert) : Prop :=
  K.check x.world x.evidence x.claim = true

def kernelRequirement {I : Interface} (K : ProofKernel I)
    (x : Lion.Authority.Request I.World K.Claim K.Cert) : Prop :=
  K.Holds x.world x.claim ∧ K.NonVacuous x.world x.claim

def kernelObs {I : Interface} (K : ProofKernel I)
    (x : Lion.Authority.Request I.World K.Claim K.Cert) : I.World × K.Claim :=
  (x.world, x.claim)

theorem island3_authority_safe {I : Interface} (K : ProofKernel I) :
    Lion.Authority.Safe (kernelLocal K) (kernelRequirement K) :=
  fun x ok => K.sound x.world x.evidence x.claim ok

theorem island3_authority_greatest {I : Interface} (K : ProofKernel I)
    (x : Lion.Authority.Request I.World K.Claim K.Cert) :
    kernelLocal K x →
      Lion.Authority.Authorize (kernelLocal K) (kernelObs K) (kernelRequirement K) x := by
  intro ok
  exact ⟨ok, fun y yok _ => K.sound y.world y.evidence y.claim yok⟩

theorem island3_authority_transport {I J : Interface} (m : Morphism I J) (K : ProofKernel I) :
    Lion.Authority.Safe (kernelLocal (transportKernel m K)) (kernelRequirement (transportKernel m K)) :=
  island3_authority_safe (transportKernel m K)

-- Island 4: Embedding two-world assuming staging (requests/Scoped.lean)
-- into Effect.runAssuming. Evaluating Scoped.under edit agrees identically with
-- running a scoped world-read computation under Effect.runAssuming while restoring
-- the enclosing destination world d.
def scopedToComp {W A : Type} (p : Lion.Scoped.Program W A) (o : W) :
    Comp (scopeSig W) Empty (List A) :=
  .perform .readWorld (fun d => Comp.pure (Lion.Scoped.force p o d))

theorem island4_scoped_under_embed {W A : Type}
    (edit : W → W) (p : Lion.Scoped.Program W A) (o d : W) :
    runAssuming edit (scopedToComp p o) d =
      (.ok (Lion.Scoped.force (Lion.Scoped.under edit p) o d), d) := rfl

-- Island 5: Embedding five-outcome linear handlers (Effect.lean) into
-- parity/Behavior.lean's finite/infinite transition Machine framework,
-- preserving exact stopping results and enabling Phase 2 coinductive bisimulation.
def toParityResult {I : Lion.Parity.Interface} :
    Effect.Outcome I.Value I.Error → Lion.Parity.Result I
  | .ok v => .ok v
  | .err e => .failed e
  | .wait => .blocked
  | .outOfFuel => .blocked
  | .blocked => .blocked

def linearToMachine {S : Sig} {St : Type} {I : Lion.Parity.Interface}
    (H : LinearHandler S St I.Error I.Value) (viewOf : St → I.View) :
    Lion.Parity.Machine I (Comp S I.Error I.Value × St) where
  view := fun p => viewOf p.2
  stop := fun p r =>
    match p.1 with
    | .done o => r = toParityResult o
    | .perform op _ =>
      match H.handle op p.2 with
      | .abort o _ => r = toParityResult o
      | .resume _ _ => False
  step := fun p ev q =>
    match p.1 with
    | .done _ => False
    | .perform op next =>
      match H.handle op p.2 with
      | .abort _ _ => False
      | .resume reply s' => ev = .tick ∧ q = (next reply, s')
  progress := fun p => by
    rcases p with ⟨m, s⟩
    cases m with
    | done o => exact Or.inl ⟨toParityResult o, rfl⟩
    | perform op next =>
      cases h : H.handle op s with
      | abort o s' =>
        left
        refine ⟨toParityResult o, ?_⟩
        dsimp only
        rw [h]
      | resume reply s' =>
        right
        refine ⟨.tick, (next reply, s'), ?_⟩
        dsimp only
        rw [h]
        exact ⟨rfl, rfl⟩

-- Every well-founded linear execution terminates in a finite Behavior.runs trace
-- whose final Result equals toParityResult (runLinear H m s).1!
theorem island5_behavior_linear_embed {S : Sig} {St : Type} {I : Lion.Parity.Interface}
    (H : LinearHandler S St I.Error I.Value) (viewOf : St → I.View)
    (m : Comp S I.Error I.Value) (s : St) :
    ∃ xs v,
      Lion.Parity.runs (linearToMachine H viewOf) (m, s)
        (.finite xs v (toParityResult (runLinear H m s).1)) := by
  induction m generalizing s with
  | done o =>
    refine ⟨[], viewOf s, (Comp.done o, s), rfl, rfl, rfl⟩
  | perform op next ih =>
    unfold runLinear
    cases h : H.handle op s with
    | abort o s' =>
      refine ⟨[], viewOf s, (.perform op next, s), rfl, rfl, ?_⟩
      dsimp only [linearToMachine]
      rw [h]
    | resume reply s' =>
      obtain ⟨xs, v, u, hpath, hview, hstop⟩ := ih reply s'
      refine ⟨(viewOf s, .tick) :: xs, v, u, ?_, hview, hstop⟩
      refine ⟨rfl, (next reply, s'), ?_, hpath⟩
      dsimp only [linearToMachine]
      rw [h]
      exact ⟨rfl, rfl⟩

#print axioms island1_core_conservative
#print axioms island2_signed_wfs_consistent
#print axioms island2_signed_undecided_blocks_proof
#print axioms island3_authority_safe
#print axioms island3_authority_greatest
#print axioms island3_authority_transport
#print axioms island4_scoped_under_embed
#print axioms island5_behavior_linear_embed

end Lion.KernelV2.Bridge
