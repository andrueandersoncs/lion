import BitemporalStorage
import ProllyMerge
import ReferenceCore
import Seed
import Commit
import Teach
import Conflict

/- KERNEL.P4 (BridgeStorage).
   Unifies Phase 4's Layer-B storage algebras, executable Layer-A 5-in-1 reference
   core, and active disambiguation with FOUR more prior Lean modules in one build:
     1. seed/Seed.lean       -> Effect.Outcome (compiler guard merge preserves outcomes & steering!)
     2. commit/Commit.lean   -> Effect.Outcome (4-outcome commit/firstHit maps injectively into 5-outcome algebra!)
     3. disclosure/Teach.lean -> ReferenceCore active disambiguation (Probes.witness -> findDistinguishingProbe!)
     4. conflict/Conflict.lean -> CalmZSet (Conflict.Blocks is CALM-monotone under zLe!)
   Bringing cumulative bridged prior Lean modules across Phases 1-4 to 15 distinct modules! -/
namespace Lion.KernelV2.BridgeStorage

open Lion
open Lion.KernelV2
open Lion.KernelV2.Effect
open Lion.KernelV2.CalmZSet
open Lion.KernelV2.BitemporalStorage
open Lion.KernelV2.ProllyMerge
open Lion.KernelV2.ReferenceCore

/-! ## Bridge 1: `seed/Seed.lean` -> `Effect.Outcome` Steering & Merge Preservation -/

def seedStatusToOutcome {E A : Type} : Seed.Status E A → Outcome A E
  | .ok a => .ok a
  | .fail e => .err e
  | .blocked => .blocked

theorem bridge1_seed_merge_preserves_outcome {Q S E A V : Type}
    (host : Seed.Host Q S E) (k : V → Seed.Branch Q S E A)
    (miss : Seed.Branch Q S E A) (rest : List (Seed.Expr Q × V))
    (v : V) (c : Seed.Context Q S E) (gs : List (Seed.Expr Q)) :
    seedStatusToOutcome (Seed.casesOf host k miss (Seed.copies gs v ++ rest) c).1 =
    seedStatusToOutcome
      (Seed.choose (Seed.eval host (Seed.anyGuard gs) c) (k v) (Seed.casesOf host k miss rest)).1 := by
  rw [Seed.merge host k miss rest v c gs]

theorem bridge1_seed_blocked_is_steering {E A : Type} :
    Outcome.isSteering (seedStatusToOutcome (Seed.Status.blocked : Seed.Status E A)) = true :=
  rfl

/-! ## Bridge 2: `commit/Commit.lean` -> `Effect.Outcome` 4-to-5 Outcome Embedding -/

def commitResultToOutcome {S E A : Type} : Commit.Result S E A → Outcome (A × S) E
  | .ok a s => .ok (a, s)
  | .error e _ => .err e
  | .blocked _ => .blocked
  | .suspended _ => .wait

theorem bridge2_commit_firstHit_outcome {S E A G R : Type}
    (test : G → Commit.Step S E Bool) (act : R → Commit.Step S E A)
    (rest : Commit.Step S E A) (rs : List (G × R)) (s : S) :
    commitResultToOutcome (Commit.choose test act rest rs s) =
    commitResultToOutcome (Commit.bind (Commit.first test rs) (Commit.run act rest) s) := by
  rw [Commit.firstHit test act rest rs s]

theorem bridge2_commit_steering_preserved {S E A : Type} (s : S) :
    Outcome.isSteering (commitResultToOutcome (Commit.Result.blocked s : Commit.Result S E A)) = true ∧
    Outcome.isSteering (commitResultToOutcome (Commit.Result.suspended s : Commit.Result S E A)) = true :=
  ⟨rfl, rfl⟩

/-! ## Bridge 3: `disclosure/Teach.lean` -> `ReferenceCore` Active Disambiguation (Decision #10) -/

-- For any Disclosure.Probes with uniform decidable reply type R, every divergent
-- verdict on `u` vs `v` produces a concrete probe along `p.path u t` that
-- `ReferenceCore.findDistinguishingProbe` is GUARANTEED to synthesize!
theorem bridge3_teach_active_disambig {R : Type} [DecidableEq R]
    (p : Disclosure.Probes) (hUni : ∀ c, p.Reply c = R)
    (t : p.Plan) (u v : p.World)
    (hDiv : p.verdict u t ≠ p.verdict v t) :
    let obs : p.Cmd → p.World → R := fun c w => hUni c ▸ p.read c w
    ∃ c, findDistinguishingProbe obs (p.path u t) u v = some c ∧
         c ∈ p.path u t ∧ Separates obs c u v := by
  intro obs
  obtain ⟨c0, hc0Mem, hc0Ne⟩ := p.witness t u v hDiv
  have hSep0 : Separates obs c0 u v := by
    intro hEq
    apply hc0Ne
    dsimp only [obs] at hEq
    cases hUni c0
    exact hEq
  obtain ⟨c, hFound⟩ := active_disambig_complete obs (p.path u t) u v ⟨c0, hc0Mem, hSep0⟩
  have ⟨hMem, hSep⟩ := active_disambig_sound obs (p.path u t) u v c hFound
  exact ⟨c, hFound, hMem, hSep⟩

/-! ## Bridge 4: `conflict/Conflict.lean` -> `CalmZSet` Monotone Conflict Families -/

def beliefToZSet {W : Type} (b : Conflict.Belief W) : ZSet W :=
  fun w => if b w then 1 else 0

-- Conflict families in `Conflict.lean` are strictly CALM-monotone with respect to `CalmZSet.zLe`:
-- adding positive facts can never erase an existing blocking conflict!
theorem bridge4_conflict_monotone_zset {W : Type} (f : Conflict.Family W)
    (b d : Conflict.Belief W) (hLe : zLe (beliefToZSet b) (beliefToZSet d)) :
    Conflict.Blocks f b → Conflict.Blocks f d := by
  apply Conflict.upward f b d
  intro w hbw
  have h := hLe w
  unfold beliefToZSet at h
  rw [hbw] at h
  cases hdw : d w with
  | true => rfl
  | false =>
    rw [hdw] at h
    simp at h

#print axioms bridge1_seed_merge_preserves_outcome
#print axioms bridge1_seed_blocked_is_steering
#print axioms bridge2_commit_firstHit_outcome
#print axioms bridge2_commit_steering_preserved
#print axioms bridge3_teach_active_disambig
#print axioms bridge4_conflict_monotone_zset

end Lion.KernelV2.BridgeStorage
