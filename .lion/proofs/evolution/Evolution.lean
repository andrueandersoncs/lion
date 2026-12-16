import Std

namespace Lion.Evolution

-- C consists of all candidate changes for the fixed inputs, target and
-- build context. A check is a predicate on C. The factorization result
-- asserts existence of a predicate, not a terminating decision procedure.
variable {C O T Z : Type}

def Separates (view : C → O) (wanted : C → Prop) :=
  ∀ x y, view x = view y → (wanted x ↔ wanted y)

theorem factor (view : C → O) (wanted : C → Prop) :
    (∃ check : O → Prop, ∀ c, check (view c) ↔ wanted c) ↔ Separates view wanted := by
  constructor
  · rintro ⟨check,h⟩ x y same
    exact ((h x).symm.trans (by rw [same] : check (view x) ↔ check (view y))).trans (h y)
  · intro h
    exact ⟨fun obs => ∃ x, view x = obs ∧ wanted x,
      fun y => ⟨fun ⟨x,e,ok⟩ => (h x y e).mp ok,fun ok => ⟨y,rfl,ok⟩⟩⟩

def Retains (base shared : C → Prop) := ∀ c, ¬base c → ¬shared c

def Agreement (left right : C → T) (c : C) := left c = right c

-- Compare against the same designated expectation on both sides. For
-- a pinned target take expected to be constant across changes.
theorem blindSpot [DecidableEq T] (expected first second : C → T) :
    Retains (Agreement first expected) (Agreement first second) ↔
      ∀ c, first c = second c → first c = expected c := by
  constructor
  · intro keep c same
    by_cases ok : first c = expected c
    · exact ok
    · exact (keep c ok same).elim
  · exact fun h c no same => no (h c same)

-- When both paths always agree, preserving all rejections would require
-- the common result to satisfy the reference on every candidate change.
theorem common [DecidableEq T] (expected first second : C → T)
    (shared : ∀ c, first c = second c) :
    Retains (Agreement first expected) (Agreement first second) ↔
      ∀ c, first c = expected c :=
  (blindSpot _ _ _).trans ⟨fun h c => h c (shared c),fun h c _ => h c⟩

def Restored (base shared extra : C → Prop) :=
  ∀ c, (shared c ∧ extra c) ↔ base c

theorem supplied (base shared extra : C → Prop) :
    Restored base shared extra ↔ (∀ c, base c → shared c) ∧
      ∀ c, shared c → (extra c ↔ base c) := by
  constructor
  · exact fun h => ⟨fun c ok => ((h c).mpr ok).1,fun c s =>
      ⟨fun e => (h c).mp ⟨s,e⟩,fun ok => ((h c).mpr ok).2⟩⟩
  · exact fun ⟨passes,check⟩ c =>
      ⟨fun ⟨s,e⟩ => (check c s).mp e,fun ok =>
        ⟨passes c ok,(check c (passes c ok)).mpr ok⟩⟩

-- The independent observation need separate opposite verdicts only
-- among survivors. No additional rejection can recover a lost success.
theorem repair (base shared : C → Prop) (view : C → O) :
    (∃ check : O → Prop, Restored base shared (fun c => check (view c))) ↔
      (∀ c, base c → shared c) ∧
      ∀ x y, shared x → shared y → view x = view y → (base x ↔ base y) := by
  constructor
  · rintro ⟨check,h⟩
    obtain ⟨pass,good⟩ := (supplied _ _ _).mp h
    refine ⟨pass,?_⟩
    intro x y a b eq
    exact ((good x a).symm.trans (by rw [eq] : check (view x) ↔ check (view y))).trans
      (good y b)
  · rintro ⟨pass,good⟩
    refine ⟨fun obs => ∃ c, view c = obs ∧ base c,(supplied _ _ _).mpr ⟨pass,?_⟩⟩
    intro y b
    exact ⟨fun ⟨x,e,h⟩ => (good x y (pass x h) b e).mp h,fun h => ⟨y,rfl,h⟩⟩

-- The same client at the same context receives the same target. A
-- collection of clients can recover target equality only if separating.
theorem compose (first expected : C → T) (client : T → Z) (c : C)
    (ok : Agreement first expected c) :
    Agreement (client ∘ first) (client ∘ expected) c := congrArg client ok

theorem clients {I : Type} (client : I → T → Z) :
    (∀ (D : Type) (first expected : D → T) (c : D),
      (∀ i, Agreement (client i ∘ first) (client i ∘ expected) c) ↔
        Agreement first expected c) ↔
      ∀ x y, (∀ i, client i x = client i y) → x = y := by
  constructor
  · intro all x y h
    exact (all Unit (fun _ => x) (fun _ => y) ()).mp h
  · intro sep D first expected c
    exact ⟨sep (first c) (expected c),fun e i => compose _ _ (client i) c e⟩

-- Same additive cost units throughout. The checker is charged once.
def total (fixed replacement verifier : Nat) := fixed + (replacement + verifier)

theorem retaining (fixed retired replacement verifier : Nat) (full : retired ≤ verifier) :
    fixed + retired ≤ total fixed replacement verifier :=
  Nat.add_le_add (Nat.le_refl _) (Nat.le_trans full (Nat.le_add_left _ _))

namespace Controls

-- Fixed input (true,false). The policy may authorize changing conjunction
-- to disjunction. Both evaluators implement the proposed operation.
structure Change where
  authorized : Bool
  proposed : Bool

def first (c : Change) := if c.proposed then true || false else true && false

def second (c : Change) := if c.proposed then !false else !true

def expected (c : Change) := c.authorized

def pinned (_ : Change) := false

def pass := Agreement first second

def wanted := Agreement first expected

def good : Change := ⟨false,false⟩

def fault : Change := ⟨false,true⟩

def update : Change := ⟨true,true⟩

theorem shared (c : Change) : pass c := by
  unfold pass Agreement first second
  cases c.proposed <;> rfl

theorem controls :
    wanted good ∧ Agreement first pinned good ∧ ¬wanted fault ∧ wanted update ∧
      ¬Agreement first pinned fault ∧ ¬Agreement first pinned update :=
  ⟨rfl,rfl,(fun h => by cases h),rfl,(fun h => by cases h),fun h => by cases h⟩

theorem missed : ¬Retains wanted pass :=
  fun keep => keep fault controls.2.2.1 (shared fault)

-- Even both exact results together cannot reveal whether the change
-- was authorized. A fixed expectation rejects the legitimate change too.
theorem insufficient :
    ¬∃ check : Bool × Bool → Prop,
      Restored wanted pass (fun c => check (first c,second c)) := by
  intro h
  have eq := ((repair _ _ _).mp h).2 update fault (shared update) (shared fault) rfl
  exact controls.2.2.1 (eq.mp controls.2.2.2.1)

def external (c : Change) := c.proposed = c.authorized

theorem restored : Restored wanted pass external := by
  apply (supplied _ _ _).mpr
  refine ⟨fun c _ => shared c,?_⟩
  rintro ⟨a,p⟩ _
  cases p <;> exact Iff.rfl

end Controls

#print axioms factor
#print axioms blindSpot
#print axioms common
#print axioms supplied
#print axioms repair
#print axioms compose
#print axioms clients
#print axioms retaining
#print axioms Controls.shared
#print axioms Controls.controls
#print axioms Controls.missed
#print axioms Controls.insufficient
#print axioms Controls.restored

end Lion.Evolution
