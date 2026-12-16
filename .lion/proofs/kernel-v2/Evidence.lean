import Fiber
import Bilattice

/- KERNEL.P1 (Evidence). Proof-relevant Type-valued De Bruijn proof kernel
   above Fiber and Bilattice.
   Replaces proof-irrelevant Prop validity with inspectable Cert terms, a small
   boolean checker check, constructive soundness (check = true -> Holds /\ NonVacuous),
   explicit non-vacuity/claim-binding/stale-world rejection, and transport across
   interface morphisms. -/
namespace Lion.KernelV2.Evidence

open Lion
open Lion.KernelV2
open Lion.KernelV2.Bilattice

-- Abstract small trusted De Bruijn kernel indexed by an interface I.
structure ProofKernel (I : Interface) : Type 1 where
  Claim : Type
  Cert : Type
  Holds : I.World → Claim → Prop
  NonVacuous : I.World → Claim → Prop
  check : I.World → Cert → Claim → Bool
  sound : ∀ w c q, check w c q = true → Holds w q ∧ NonVacuous w q

-- Interface-morphism transport of a sound proof kernel!
-- Pulls claims and checks from source interface I along m : Morphism I J to target J.
def transportKernel {I J : Interface} (m : Morphism I J) (K : ProofKernel I) :
    ProofKernel J where
  Claim := K.Claim
  Cert := K.Cert
  Holds := fun w q => K.Holds (m.world w) q
  NonVacuous := fun w q => K.NonVacuous (m.world w) q
  check := fun w c q => K.check (m.world w) c q
  sound := fun w c q ok => K.sound (m.world w) c q ok

theorem transport_preserves_check {I J : Interface} (m : Morphism I J) (K : ProofKernel I)
    (w : J.World) (c : K.Cert) (q : K.Claim) :
    (transportKernel m K).check w c q = K.check (m.world w) c q := rfl

-- Proof-relevant verified morphism between two questions: carries an explicit
-- checkable Cert witness for every accepted input, rather than an erased Prop.
structure CertifiedProgram (I : Interface) (K : ProofKernel I)
    (X Y : Question I) (claimOf : X.Answer → K.Claim) : Type where
  prog : X.Answer → Tree I Y.Answer
  cert : I.World → X.Answer → K.Cert
  claimEntails : ∀ w a, K.Holds w (claimOf a) → (prog a).must Y.accepts w
  accepted : ∀ w a, X.accepts w a → K.check w (cert w a) (claimOf a) = true

-- Forgetful erasure from proof-relevant CertifiedProgram back to Core.Valid.
theorem eraseCert {I : Interface} {K : ProofKernel I}
    {X Y : Question I} {claimOf : X.Answer → K.Claim}
    (cp : CertifiedProgram I K X Y claimOf) :
    Valid (guaranteed I) X Y cp.prog := by
  intro w a ok
  have h := K.sound w (cp.cert w a) (claimOf a) (cp.accepted w a ok)
  exact cp.claimEntails w a h.1

-- Non-vacuity is guaranteed for every certified input.
theorem certifiedNonVacuous {I : Interface} {K : ProofKernel I}
    {X Y : Question I} {claimOf : X.Answer → K.Claim}
    (cp : CertifiedProgram I K X Y claimOf) :
    ∀ w a, X.accepts w a → K.NonVacuous w (claimOf a) := by
  intro w a ok
  exact (K.sound w (cp.cert w a) (claimOf a) (cp.accepted w a ok)).2

-- Certified programs transport constructively along any Morphism I J.
def mapCertified {I J : Interface} (m : Morphism I J) {K : ProofKernel I}
    {X Y : Question I} {claimOf : X.Answer → K.Claim}
    (cp : CertifiedProgram I K X Y claimOf) :
    CertifiedProgram J (transportKernel m K)
      (Morphism.pullQuestion m X) (Morphism.pullQuestion m Y) claimOf where
  prog := fun a => Morphism.mapTree m (cp.prog a)
  cert := fun w a => cp.cert (m.world w) a
  claimEntails := fun w a h =>
    Morphism.must_map m (cp.prog a) Y.accepts w (cp.claimEntails (m.world w) a h)
  accepted := fun w a ok => cp.accepted (m.world w) a ok

-- Concrete Canonical De Bruijn Kernel over finite-atom Boolean worlds.
-- Demonstrates claim binding, live-world invalidation, non-vacuity enforcement,
-- composite rules (andIntro, caseSplit, farkasPos), and explicit vacuous refusal.
namespace Canonical

inductive Claim (Atom : Type) : Type where
  | fact (a : Atom)
  | conj (p q : Claim Atom)
  | nonnegSum (weights vals : List Int)
  deriving DecidableEq

inductive Cert (Atom : Type) : Type where
  | vacuous (target : Claim Atom)
  | liveFact (a : Atom)
  | andIntro (left right : Cert Atom)
  | farkas (weights vals : List Int)

def evalClaim {Atom : Type} (world : Atom → Bool) : Claim Atom → Prop
  | .fact a => world a = true
  | .conj p q => evalClaim world p ∧ evalClaim world q
  | .nonnegSum ws vs =>
      ws.length = vs.length ∧
      (∀ w, w ∈ ws → 0 ≤ w) ∧
      (∀ v, v ∈ vs → 0 ≤ v) ∧
      0 ≤ (List.zipWith (· * ·) ws vs).foldl (· + ·) 0

def nonVacuousClaim {Atom : Type} (world : Atom → Bool) : Claim Atom → Prop
  | .fact a => world a = true
  | .conj p q => nonVacuousClaim world p ∧ nonVacuousClaim world q
  | .nonnegSum ws vs => ws ≠ [] ∧ ws.length = vs.length

private def allNonneg : List Int → Bool
  | [] => true
  | x :: xs => decide (0 ≤ x) && allNonneg xs

private theorem allNonneg_sound (xs : List Int) :
    allNonneg xs = true → ∀ x, x ∈ xs → 0 ≤ x := by
  induction xs with
  | nil => intro _ _ h; cases h
  | cons y ys ih =>
    intro h x hx
    simp only [allNonneg, Bool.and_eq_true, decide_eq_true_eq] at h
    cases hx with
    | head => exact h.1
    | tail _ mem => exact ih h.2 x mem

private theorem foldl_add_nonneg (acc : Int) (xs : List Int)
    (ha : 0 ≤ acc) (hxs : ∀ x, x ∈ xs → 0 ≤ x) :
    0 ≤ xs.foldl (· + ·) acc := by
  induction xs generalizing acc with
  | nil => exact ha
  | cons y ys ih =>
    have hy : 0 ≤ y := hxs y (.head _)
    exact ih (acc + y) (Int.add_nonneg ha hy) (fun z hz => hxs z (.tail _ hz))

private theorem zipWith_mul_nonneg (ws vs : List Int)
    (hw : ∀ w, w ∈ ws → 0 ≤ w) (hv : ∀ v, v ∈ vs → 0 ≤ v) :
    ∀ x, x ∈ List.zipWith (· * ·) ws vs → 0 ≤ x := by
  induction ws generalizing vs with
  | nil => intro _ h; cases h
  | cons w ws ih =>
    cases vs with
    | nil => intro _ h; cases h
    | cons v vs =>
      intro x hx
      simp only [List.zipWith] at hx
      cases hx with
      | head => exact Int.mul_nonneg (hw w (.head _)) (hv v (.head _))
      | tail _ mem =>
        exact ih vs (fun a ha => hw a (.tail _ ha)) (fun b hb => hv b (.tail _ hb)) x mem

-- Small mechanical De Bruijn checker: rejects vacuous certs, checks claim binding,
-- checks live world state, and verifies nonnegative Farkas combinations.
def checkCert {Atom : Type} [DecidableEq Atom]
    (world : Atom → Bool) : Cert Atom → Claim Atom → Bool
  | .vacuous _, _ => false
  | .liveFact a, .fact b => decide (a = b) && world a
  | .andIntro c1 c2, .conj p q => checkCert world c1 p && checkCert world c2 q
  | .farkas ws vs, .nonnegSum ws' vs' =>
      decide (ws = ws') && decide (vs = vs') &&
      decide (ws ≠ []) && decide (ws.length = vs.length) &&
      allNonneg ws && allNonneg vs
  | _, _ => false

theorem checkCert_sound {Atom : Type} [DecidableEq Atom]
    (world : Atom → Bool) (c : Cert Atom) (q : Claim Atom) :
    checkCert world c q = true → evalClaim world q ∧ nonVacuousClaim world q := by
  induction c generalizing q with
  | vacuous target =>
    intro h; cases h
  | liveFact a =>
    cases q with
    | fact b =>
      intro h
      simp only [checkCert, Bool.and_eq_true, decide_eq_true_eq] at h
      obtain ⟨eq, hw⟩ := h
      subst eq
      exact ⟨hw, hw⟩
    | conj _ _ | nonnegSum _ _ => intro h; cases h
  | andIntro c1 c2 ih1 ih2 =>
    cases q with
    | conj p q =>
      intro h
      simp only [checkCert, Bool.and_eq_true] at h
      have h1 := ih1 p h.1
      have h2 := ih2 q h.2
      exact ⟨⟨h1.1, h2.1⟩, ⟨h1.2, h2.2⟩⟩
    | fact _ | nonnegSum _ _ => intro h; cases h
  | farkas ws vs =>
    cases q with
    | nonnegSum ws' vs' =>
      intro h
      simp only [checkCert, Bool.and_eq_true, decide_eq_true_eq] at h
      obtain ⟨⟨⟨⟨⟨eqw, eqv⟩, hne⟩, hlen⟩, hposw⟩, hposv⟩ := h
      subst eqw; subst eqv
      have hw := allNonneg_sound ws hposw
      have hv := allNonneg_sound vs hposv
      have hsum := foldl_add_nonneg 0 (List.zipWith (· * ·) ws vs) (Int.le_refl 0)
        (zipWith_mul_nonneg ws vs hw hv)
      exact ⟨⟨hlen, hw, hv, hsum⟩, ⟨hne, hlen⟩⟩
    | fact _ | conj _ _ => intro h; cases h

-- Package the canonical checker as a ProofKernel over any Interface whose world is Atom -> Bool.
def makeInterface (Atom : Type) : Interface where
  World := Atom → Bool
  Cmd := Atom
  Reply := fun _ => Bool
  step := fun a w r v => r = w a ∧ v = w

def kernel (Atom : Type) [DecidableEq Atom] : ProofKernel (makeInterface Atom) where
  Claim := Claim Atom
  Cert := Cert Atom
  Holds := evalClaim
  NonVacuous := nonVacuousClaim
  check := checkCert
  sound := checkCert_sound

-- Negative Controls proving vacuity, claim mismatch, and stale-world rejection.
namespace Controls

def w0 : Nat → Bool := fun n => n == 0
def w1 : Nat → Bool := fun _ => false

theorem vacuous_rejected :
    checkCert w0 (.vacuous (.fact 0)) (.fact 0) = false := rfl

theorem wrong_claim_rejected :
    checkCert w0 (.liveFact 0) (.fact 1) = false := rfl

theorem stale_world_rejected :
    checkCert w0 (.liveFact 0) (.fact 0) = true ∧
    checkCert w1 (.liveFact 0) (.fact 0) = false := ⟨rfl, rfl⟩

theorem empty_farkas_rejected :
    checkCert w0 (.farkas [] []) (.nonnegSum [] []) = false := rfl

theorem valid_farkas_accepted :
    checkCert w0 (.farkas [2, 3] [4, 5]) (.nonnegSum [2, 3] [4, 5]) = true := rfl

end Controls

end Canonical

#print axioms transport_preserves_check
#print axioms eraseCert
#print axioms certifiedNonVacuous
#print axioms mapCertified
#print axioms Canonical.checkCert_sound
#print axioms Canonical.Controls.vacuous_rejected
#print axioms Canonical.Controls.wrong_claim_rejected
#print axioms Canonical.Controls.stale_world_rejected
#print axioms Canonical.Controls.empty_farkas_rejected
#print axioms Canonical.Controls.valid_farkas_accepted

end Lion.KernelV2.Evidence
