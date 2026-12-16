import Temporal

/- KERNEL.P2 (Fairness). Weak Fairness (WF), Strong Fairness (SF), strict
   separation between unfair, WF and SF liveness, and symbolic unbounded
   liveness via arbitrary well-founded ranking functions (Manna-Pnueli / TLA+). -/
namespace Lion.KernelV2.Fairness

open Lion.KernelV2.Temporal

abbrev Action (S : Type) := S → S → Prop

def Enabled {S : Type} (A : Action S) (s : S) : Prop :=
  ∃ t, A s t

def Occurs {S : Type} (A : Action S) (tr : Trace S) (n : Nat) : Prop :=
  A (tr n) (tr (n + 1))

-- Weak Fairness: if A stays continuously enabled from some time n onward, A occurs infinitely often.
def WF {S : Type} (A : Action S) (tr : Trace S) : Prop :=
  EvAlways (Enabled A) tr → ∀ n, ∃ m, n ≤ m ∧ Occurs A tr m

-- Strong Fairness: if A is enabled infinitely often (even intermittently), A occurs infinitely often.
def SF {S : Type} (A : Action S) (tr : Trace S) : Prop :=
  InfOften (Enabled A) tr → ∀ n, ∃ m, n ≤ m ∧ Occurs A tr m

-- Every strongly fair trace is weakly fair.
theorem SF_implies_WF {S : Type} (A : Action S) (tr : Trace S) :
    SF A tr → WF A tr := by
  intro hsf ⟨k, alwaysEn⟩
  apply hsf
  intro n
  exact ⟨Nat.max n k, Nat.le_max_left n k, alwaysEn (Nat.max n k) (Nat.le_max_right n k)⟩

-- Symbolic Unbounded Liveness via Well-Founded Ranking Functions (Manna-Pnueli / TLA+).
-- Works on ANY (possibly infinite) state type S and ANY well-founded order `lt` on R
-- (Nat, lexicographic products, ordinals, etc.).
theorem symbolic_ranking_liveness {S R : Type}
    (sys : System S) (Inv Q : S → Prop) (H : Action S)
    (lt : R → R → Prop) (wf : WellFounded lt) (rank : S → R)
    (hInv : ∀ tr, Run sys tr → Always Inv tr)
    (hHelpfulEnabled : ∀ s, Inv s → ¬Q s → Enabled H s)
    (hNonInc : ∀ s t, Inv s → ¬Q s → sys.step s t →
      Q t ∨ rank t = rank s ∨ lt (rank t) (rank s))
    (hHelpfulDec : ∀ s t, Inv s → ¬Q s → H s t → Q t ∨ lt (rank t) (rank s))
    (tr : Trace S) (hrun : Run sys tr) (hfair : WF H tr) :
    ∀ n, ∃ m, n ≤ m ∧ Q (tr m) := by
  -- Prove by well-founded induction on `r = rank (tr n)` that Q is eventually reached from n.
  have key : ∀ r, ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m) := by
    intro r
    refine wf.induction (C := fun r => ∀ n, rank (tr n) = r → ∃ m, n ≤ m ∧ Q (tr m)) r ?_
    intro r ih n hrank
    -- By classical excluded middle on whether Q ever holds at or after n:
    by_cases hQ : ∃ m, n ≤ m ∧ Q (tr m)
    · exact hQ
    · -- Suppose Q never holds at or after n. Then Inv holds everywhere and ¬Q holds for all m >= n.
      have hnoQ : ∀ m, n ≤ m → ¬Q (tr m) := fun m hge hqm => hQ ⟨m, hge, hqm⟩
      -- Therefore H is continuously enabled from n onward!
      have hen : EvAlways (Enabled H) tr :=
        ⟨n, fun m hge => hHelpfulEnabled (tr m) (hInv tr hrun m) (hnoQ m hge)⟩
      -- By Weak Fairness, H must occur at some step m >= n!
      obtain ⟨m, hnm, hocc⟩ := hfair hen n
      -- Show rank never increased between n and m, so either rank(tr m) = r or lt (rank(tr m)) r.
      have hreach : ∀ k, rank (tr (n + k)) = r ∨ lt (rank (tr (n + k))) r := by
        intro k
        induction k with
        | zero => exact Or.inl hrank
        | succ j ihj =>
          have hstep := hrun.2 (n + j)
          have hinvj := hInv tr hrun (n + j)
          have hnoqj := hnoQ (n + j) (Nat.le_add_right n j)
          have hnoqj1 := hnoQ (n + j + 1) (Nat.le_trans (Nat.le_add_right n j) (Nat.le_succ _))
          rcases ihj with heq | hlt
          · rcases hNonInc (tr (n + j)) (tr (n + j + 1)) hinvj hnoqj hstep with hq | heq' | hlt'
            · exact False.elim (hnoqj1 hq)
            · exact Or.inl (heq'.trans heq)
            · exact Or.inr (heq ▸ hlt')
          · -- Already strictly decreased below r at n + j, so IH immediately reaches Q!
            exact False.elim (by
              obtain ⟨p, hjp, hqp⟩ := ih (rank (tr (n + j))) hlt (n + j) rfl
              exact hnoQ p (Nat.le_trans (Nat.le_add_right n j) hjp) hqp)
      have hm_eq : n + (m - n) = m := Nat.add_sub_of_le hnm
      have hrm : rank (tr m) = r ∨ lt (rank (tr m)) r := by
        rw [← hm_eq]
        exact hreach (m - n)
      rcases hrm with heq | hlt
      · -- At step m, H occurs, so rank(tr (m + 1)) < rank(tr m) = r (or Q(tr (m+1)))!
        rcases hHelpfulDec (tr m) (tr (m + 1)) (hInv tr hrun m) (hnoQ m hnm) hocc with hq1 | hlt1
        · exact ⟨m + 1, Nat.le_trans hnm (Nat.le_succ m), hq1⟩
        · have hlt_r : lt (rank (tr (m + 1))) r := heq ▸ hlt1
          obtain ⟨p, hmp, hqp⟩ := ih (rank (tr (m + 1))) hlt_r (m + 1) rfl
          exact ⟨p, Nat.le_trans (Nat.le_trans hnm (Nat.le_succ m)) hmp, hqp⟩
      · obtain ⟨p, hmp, hqp⟩ := ih (rank (tr m)) hlt m rfl
        exact ⟨p, Nat.le_trans hnm hmp, hqp⟩
  intro n
  exact key (rank (tr n)) n rfl

-- LeadsTo P Q follows immediately as a corollary of symbolic_ranking_liveness!
theorem symbolic_leadsTo {S R : Type}
    (sys : System S) (Inv P Q : S → Prop) (H : Action S)
    (lt : R → R → Prop) (wf : WellFounded lt) (rank : S → R)
    (hInv : ∀ tr, Run sys tr → Always Inv tr)
    (hHelpfulEnabled : ∀ s, Inv s → ¬Q s → Enabled H s)
    (hNonInc : ∀ s t, Inv s → ¬Q s → sys.step s t →
      Q t ∨ rank t = rank s ∨ lt (rank t) (rank s))
    (hHelpfulDec : ∀ s t, Inv s → ¬Q s → H s t → Q t ∨ lt (rank t) (rank s))
    (tr : Trace S) (hrun : Run sys tr) (hfair : WF H tr) :
    LeadsTo P Q tr :=
  fun n _ => symbolic_ranking_liveness sys Inv Q H lt wf rank hInv hHelpfulEnabled hNonInc hHelpfulDec tr hrun hfair n

namespace Controls

-- Control 1: WF strictly does NOT imply SF (intermittent enabling on a 2-state toggle).
def toggleTrace : Trace Nat := fun n => n % 2
def escapeFromZero : Action Nat := fun s t => s = 0 ∧ t = 2

theorem WF_not_implies_SF :
    WF escapeFromZero toggleTrace ∧ ¬SF escapeFromZero toggleTrace := by
  constructor
  · -- WF holds vacuously because escapeFromZero is NOT continuously enabled (disabled at odd n).
    intro ⟨k, h⟩
    have hodd : (2 * k + 1) % 2 = 1 := by omega
    have hen := h (2 * k + 1) (by omega)
    rcases hen with ⟨t, h0, _⟩
    unfold toggleTrace at h0
    omega
  · -- SF fails because escapeFromZero IS enabled at every even n, yet never occurs (toggleTrace stays in {0,1}).
    intro hsf
    have hinf : InfOften (Enabled escapeFromZero) toggleTrace := by
      intro n
      refine ⟨2 * n, by omega, 2, ?_, rfl⟩
      unfold toggleTrace
      omega
    obtain ⟨m, _, _, h2⟩ := hsf hinf 0
    unfold toggleTrace at h2
    omega

-- Control 2: Fairness strictly separates stuttering loops from unfair reachability.
-- 2-state system: false can stutter (false -> false) or exit (false -> true); true loops.
def stutterSys : System Bool where
  init := fun s => s = false
  step := fun s t => (s = false ∧ (t = false ∨ t = true)) ∨ (s = true ∧ t = true)

def exitAction : Action Bool := fun s t => s = false ∧ t = true

def stuckRun : Trace Bool := fun _ => false

theorem fair_liveness_beats_unfair :
    (Run stutterSys stuckRun ∧ ¬Eventually (fun s => s = true) stuckRun) ∧
    (∀ tr, Run stutterSys tr → WF exitAction tr → Eventually (fun s => s = true) tr) := by
  constructor
  · refine ⟨⟨rfl, fun _ => Or.inl ⟨rfl, Or.inl rfl⟩⟩, ?_⟩
    rintro ⟨n, h⟩
    cases h
  · intro tr hrun hfair
    have hprog := symbolic_ranking_liveness stutterSys (fun _ => True) (fun s => s = true)
      exitAction (· < ·) Nat.lt_wfRel.wf (fun b => if b then 0 else 1)
      (fun _ _ _ => trivial)
      (fun s _ hnq => by cases s with | false => exact ⟨true, rfl, rfl⟩ | true => exact False.elim (hnq rfl))
      (fun s t _ hnq _ => by
        cases s with
        | true => exact False.elim (hnq rfl)
        | false =>
          cases t with
          | true => exact Or.inl rfl
          | false => exact Or.inr (Or.inl rfl))
      (fun _ t _ _ ⟨_, ht⟩ => Or.inl ht)
      tr hrun hfair 0
    obtain ⟨m, _, hm⟩ := hprog
    exact ⟨m, hm⟩

-- Control 3: Dropping WellFounded breaks ranking liveness!
-- On Int with rank(s) = s and step s -> s - 1, H occurs at EVERY step yet Q (s > 0) is NEVER reached.
def intDescSys : System Int where
  init := fun s => s = 0
  step := fun s t => t = s - 1

def intDecAction : Action Int := fun s t => t = s - 1
def intDescTrace : Trace Int := fun n => -(n : Int)

theorem non_wellfounded_ranking_fails :
    Run intDescSys intDescTrace ∧
    WF intDecAction intDescTrace ∧
    (∀ n, intDescTrace (n + 1) < intDescTrace n) ∧
    ¬Eventually (fun s => 0 < s) intDescTrace := by
  refine ⟨⟨rfl, fun n => ?_⟩, ?_, ?_, ?_⟩
  · unfold intDescSys intDescTrace
    dsimp only
    omega
  · intro _ n
    refine ⟨n, Nat.le_refl n, ?_⟩
    unfold Occurs intDecAction intDescTrace
    omega
  · intro n
    unfold intDescTrace
    omega
  · rintro ⟨n, hn⟩
    unfold intDescTrace at hn
    omega

end Controls

#print axioms SF_implies_WF
#print axioms symbolic_ranking_liveness
#print axioms symbolic_leadsTo
#print axioms Controls.WF_not_implies_SF
#print axioms Controls.fair_liveness_beats_unfair
#print axioms Controls.non_wellfounded_ranking_fails

end Lion.KernelV2.Fairness
