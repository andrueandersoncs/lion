import Strategy

namespace Lion.Disclosure

/- A public probe has a total deterministic answer and leaves the hidden
   implementation unchanged. Replies need only be comparable within a probe.
   A class is specified by its membership bit, not by source equality. -/
structure Probes where
  World : Type
  Cmd : Type
  Reply : Cmd → Type
  eq : ∀ c, DecidableEq (Reply c)
  read : (c : Cmd) → World → Reply c

namespace Probes
variable (p : Probes)

def iface : Interface where
  World := p.World
  Cmd := p.Cmd
  Reply := p.Reply
  step c w r v := r = p.read c w ∧ v = w

abbrev Plan := Tree p.iface Bool

def path (w : p.World) : p.Plan → List p.Cmd
  | .ret _ => []
  | .call c next => c :: path w (next (p.read c w))

def verdict (w : p.World) : p.Plan → Bool
  | .ret a => a
  | .call c next => verdict w (next (p.read c w))

theorem guaranteed (t : p.Plan) (w : p.World) (q : Test p.iface Bool) :
    t.must q w ↔ q w (p.verdict w t) := by
  induction t with
  | ret => exact Iff.rfl
  | call c next ih =>
    constructor
    · exact fun h => (ih _).mp (h.2 (p.read c w) w ⟨rfl,rfl⟩)
    · intro h
      refine ⟨⟨p.read c w,w,rfl,rfl⟩,?_⟩
      rintro r v ⟨rfl,rfl⟩
      exact (ih _).mpr h

theorem bounded (t : p.Plan) (w : p.World) (k : Nat) (h : Strategy.Depth k t) :
    (p.path w t).length ≤ k := by
  induction t generalizing k with
  | ret => exact Nat.zero_le _
  | call c next ih =>
    cases k with
    | zero => cases h
    | succ k => exact Nat.succ_le_succ (ih _ k (h _))

def Split (xs : List p.Cmd) (u v : p.World) :=
  ∃ c ∈ xs, p.read c u ≠ p.read c v

-- Divergent verdicts require a first different reply along the u path.
theorem witness (t : p.Plan) (u v : p.World)
    (h : p.verdict u t ≠ p.verdict v t) : p.Split (p.path u t) u v := by
  induction t with
  | ret => exact False.elim (h rfl)
  | call c next ih =>
    letI := p.eq c
    by_cases e : p.read c u = p.read c v
    · rw [verdict, verdict, ← e] at h
      obtain ⟨d,m,ne⟩ := ih (p.read c u) h
      exact ⟨d,.tail _ m,ne⟩
    · exact ⟨c,.head _,e⟩

variable (u : p.World)

-- Continue on a matching reference reply, reject immediately otherwise.
def screen : List p.Cmd → p.Plan
  | [] => .ret true
  | c :: cs =>
    letI := p.eq c
    .call c (fun r => if r = p.read c u then screen cs else .ret false)

theorem referencePath (xs : List p.Cmd) : p.path u (p.screen u xs) = xs := by
  induction xs with
  | nil => rfl
  | cons c cs ih =>
    rw [screen, path]
    rw [if_pos rfl, ih]

theorem cost (xs : List p.Cmd) (k : Nat) :
    Strategy.Depth k (p.screen u xs) ↔ xs.length ≤ k := by
  constructor
  · intro h
    exact p.referencePath u xs ▸ p.bounded _ u k h
  · induction xs generalizing k with
    | nil => intro _; cases k <;> trivial
    | cons c cs ih =>
      intro h
      cases k with
      | zero => cases h
      | succ k =>
        rw [screen, Strategy.Depth]
        intro r
        split
        · exact ih k (Nat.le_of_succ_le_succ h)
        · cases k <;> trivial

theorem accepts (xs : List p.Cmd) (w : p.World) :
    p.verdict w (p.screen u xs) = true ↔ ∀ c ∈ xs, p.read c u = p.read c w := by
  induction xs with
  | nil => exact ⟨fun _ _ h => (by cases h), fun _ => rfl⟩
  | cons c cs ih =>
    rw [screen, verdict]
    split
    · rename_i e
      constructor
      · intro h d m
        cases m with
        | head => exact e.symm
        | tail _ m => exact ih.mp h _ m
      · exact fun h => ih.mpr (fun d m => h d (.tail _ m))
    · rename_i ne
      exact ⟨fun h => False.elim (Bool.noConfusion h),
        fun h => False.elim (ne (h c (.head _)).symm)⟩

variable (live : p.World → Prop) (target : p.World → Bool)

def Correct (t : p.Plan) :=
  ∀ w, live w → t.must (fun v a => a = target v) w

def Hits (xs : List p.Cmd) :=
  ∀ w, live w → target w = false → p.Split xs u w

def Teaches (k : Nat) := ∃ xs, xs.length ≤ k ∧ p.Hits u live target xs

def Uniform := ∀ w, live w → target w = true → ∀ c, p.read c u = p.read c w

theorem extract (here : live u) (yes : target u = true) (t : p.Plan)
    (ok : p.Correct live target t) : p.Hits u live target (p.path u t) := by
  intro w hw no
  apply p.witness
  have eq (v) (hv : live v) : p.verdict v t = target v :=
    (p.guaranteed t v _).mp (ok v hv)
  rw [eq u here, eq w hw, yes, no]
  exact Bool.noConfusion

theorem assemble (same : p.Uniform u live target) (xs : List p.Cmd)
    (h : p.Hits u live target xs) : p.Correct live target (p.screen u xs) := by
  intro w hw
  apply (p.guaranteed _ _ _).mpr
  change p.verdict w (p.screen u xs) = target w
  cases e : target w with
  | true => exact (p.accepts u xs w).mpr (fun c _ => same w hw e c)
  | false =>
    obtain ⟨c,m,ne⟩ := h w hw e
    exact Bool.eq_false_iff.mpr (fun pass => ne ((p.accepts u xs w).mp pass c m))

-- A bound on live paths suffices, even if a dead reply hides a longer tree.
-- Screening keeps the exact reference path and bounds every syntactic path.
theorem decision (here : live u) (yes : target u = true) (same : p.Uniform u live target)
    (k : Nat) :
    (∃ t, p.Correct live target t ∧ ∀ w, live w → (p.path w t).length ≤ k) ↔
      p.Teaches u live target k := by
  constructor
  · rintro ⟨t,ok,h⟩
    exact ⟨_,h u here,p.extract u live target here yes t ok⟩
  · rintro ⟨xs,h,hit⟩
    exact ⟨_,p.assemble u live target same xs hit,
      fun w _ => p.bounded _ w k ((p.cost u xs k).mpr h)⟩

section Game
variable {B : Type} (g : Strategy.Game p.iface Bool B) (b : B)
  (goal : ∀ w a, g.goal w a ↔ a = target w)
  (here : g.holds b u) (yes : target u = true)
  (same : p.Uniform u (g.holds b) target)
include goal here yes same

-- The usual one-layer offset accounts for the final zero-cost return.
theorem wins (k : Nat) :
    Strategy.Wins g (k+1) b ↔ p.Teaches u (g.holds b) target k := by
  constructor
  · rintro ⟨t,depth,ok⟩
    refine ⟨_,p.bounded t u k depth,p.extract u _ target here yes t ?_⟩
    exact fun w hw => t.must_mono (fun v a => (goal v a).mp) w (ok w hw)
  · rintro ⟨xs,h,hit⟩
    refine ⟨p.screen u xs,(p.cost u xs k).mpr h,?_⟩
    exact fun w hw => (p.screen u xs).must_mono (fun v a => (goal v a).mpr) w
      (p.assemble u _ target same xs hit w hw)

theorem compiled [DecidableEq B] (tab : Strategy.Table g) (q : Signed.Val B) (k : Nat) :
    Strategy.layer g tab q (k+1) b = true ↔ p.Teaches u (g.holds b) target k :=
  (Strategy.derivable g tab q (k+1) b).trans (p.wins u target g b goal here yes same k)
end Game

def Pairs {L : Type} (label : p.World → L) (xs : List p.Cmd) :=
  ∀ v w, live v → live w → label v ≠ label w → p.Split xs v w

theorem fromPairs {L : Type} (label : p.World → L) (xs : List p.Cmd)
    (here : live u) (outside : ∀ w, live w → target w = false → label u ≠ label w)
    (all : p.Pairs live label xs) : p.Hits u live target xs :=
  fun w hw no => all u w here hw (outside w hw no)

end Probes

namespace Controls

/- The rows are 00 (reference), 10 and 11. The first column isolates
   the reference. Distinguishing the other two also needs the second. -/
def observe (c : Bool) (w : Option Bool) : Bool :=
  if c then w.isSome else w.getD false

def tiny : Probes := ⟨Option Bool, Bool, fun _ => Bool, fun _ => inferInstance, observe⟩

def live : tiny.World → Prop := fun _ => True
def good : tiny.World → Bool := fun w => Option.isNone w

theorem isolated : tiny.Uniform none live good := by
  rintro (_|w) _ h c
  · rfl
  · cases h

theorem oneColumn : tiny.Teaches none live good 1 ∧ ¬tiny.Teaches none live good 0 := by
  constructor
  · refine ⟨[true],Nat.le_refl _,?_⟩
    rintro (_|w) _ no
    · cases no
    · exact ⟨true,.head _,fun h => Bool.noConfusion h⟩
  · rintro ⟨xs,h,hit⟩
    cases xs with
    | nil =>
      obtain ⟨_,m,_⟩ := hit (some false) trivial rfl
      cases m
    | cons => cases h

private theorem needed (xs : List tiny.Cmd)
    (a : tiny.Split xs (some false) none) (b : tiny.Split xs (some false) (some true)) :
    2 ≤ xs.length := by
  obtain ⟨c,m,ac⟩ := a
  obtain ⟨d,n,bd⟩ := b
  cases xs with
  | nil => cases m
  | cons x xs =>
    cases xs with
    | cons => exact Nat.succ_le_succ (Nat.succ_le_succ (Nat.zero_le _))
    | nil =>
      cases m with
      | tail _ h => cases h
      | head =>
        cases n with
        | tail _ h => cases h
        | head =>
          cases c
          · exact False.elim (ac rfl)
          · exact False.elim (bd rfl)

theorem twoColumns : tiny.Pairs live id [true,false] ∧
    ∀ xs, tiny.Pairs live id xs → 2 ≤ xs.length := by
  constructor
  · rintro (_|(_|_)) (_|(_|_)) _ _ ne <;>
      first | exact False.elim (ne rfl)
            | exact ⟨true,.head _,fun h => Bool.noConfusion h⟩
            | exact ⟨false,.tail _ (.head _),fun h => Bool.noConfusion h⟩
  · intro xs pairs
    exact needed xs (pairs _ _ trivial trivial (by intro h; cases h))
      (pairs _ _ trivial trivial (by intro h; cases h))

-- Group 00 and 11 as positives. The reference still separates from
-- 10 in one probe, but both probes are required along the 10 path.
def mixed : tiny.World → Bool := fun w => w.getD true

theorem withoutUniform : tiny.Teaches none live mixed 1 ∧
    ¬tiny.Uniform none live mixed ∧
    ∀ t, tiny.Correct live mixed t → 2 ≤ (tiny.path (some false) t).length := by
  refine ⟨⟨[true],Nat.le_refl _,?_⟩,?_,?_⟩
  · rintro (_|w) _ no
    · cases no
    · exact ⟨true,.head _,fun h => Bool.noConfusion h⟩
  · exact fun h => Bool.noConfusion (h (some true) trivial rfl true)
  · intro t ok
    have eq (w : tiny.World) : tiny.verdict w t = mixed w :=
      (tiny.guaranteed t w _).mp (ok w trivial)
    apply needed
    · apply tiny.witness
      rw [eq, eq]
      exact Bool.noConfusion
    · apply tiny.witness
      rw [eq, eq]
      exact Bool.noConfusion

end Controls

#print axioms Probes.guaranteed
#print axioms Probes.bounded
#print axioms Probes.witness
#print axioms Probes.referencePath
#print axioms Probes.cost
#print axioms Probes.accepts
#print axioms Probes.extract
#print axioms Probes.assemble
#print axioms Probes.decision
#print axioms Probes.wins
#print axioms Probes.compiled
#print axioms Probes.fromPairs
#print axioms Controls.isolated
#print axioms Controls.oneColumn
#print axioms Controls.twoColumns
#print axioms Controls.withoutUniform

end Lion.Disclosure
