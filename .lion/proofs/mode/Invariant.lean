import Std

/- GF.MODE. The three finite invariant phases in logic/bmc.ts after state
   interning and successful mask evaluation. Fin n indexes a dense ordered
   universe. Labels need neither equality nor unique representatives. Lists
   retain order and duplicates. No premise requires an outgoing edge.

   A supplied certificate has its own fields. Absent or malformed required
   input to its decoder is represented by none. Optional safety is instead
   omitted from the projection altogether. No claim here verifies a JavaScript
   parser, sparse arrays, effectful mask evaluation, the separate BMC-step
   phase, or correspondence between supplied fields and a live database. -/
namespace Lion.Invariant

abbrev Mask (n : Nat) := Fin n → Bool
abbrev Edge (n : Nat) := Fin n × Fin n

structure Graph (n : Nat) where
  initial : List (Fin n)
  edges : List (Edge n)
  inv : Mask n
  property : Option (Mask n)

inductive Certificate (n : Nat) where
  | initiation (initial : List (Fin n)) (inv : Mask n)
  | consecution (edges : List (Edge n)) (inv : Mask n)
  | safety (inv property : Mask n)

inductive Counterexample (S : Type) where
  | initiation (state : S)
  | consecution (source target : S)
  | safety (state : S)
  deriving DecidableEq

structure Obligation (S : Type) where
  witness : Counterexample S
  premise : Bool
  conclusion : Bool

variable {n : Nat} {S : Type}

def project (g : Graph n) : List (Certificate n) :=
  .initiation g.initial g.inv :: .consecution g.edges g.inv ::
    match g.property with
    | none => []
    | some p => [.safety g.inv p]

-- Each row asks one implication. The witness retains the original states.
def rows (state : Fin n → S) : Certificate n → List (Obligation S)
  | .initiation initial inv =>
    initial.map fun i => ⟨.initiation (state i), true, inv i⟩
  | .consecution edges inv =>
    edges.map fun (u,v) => ⟨.consecution (state u) (state v), inv u, inv v⟩
  | .safety inv property =>
    (List.finRange n).map fun i => ⟨.safety (state i), inv i, property i⟩

def Holds (o : Obligation S) : Prop := o.premise = true → o.conclusion = true
def fails (o : Obligation S) : Bool := o.premise && !o.conclusion

def ordered (g : Graph n) (state : Fin n → S) :=
  (project g).flatMap (rows state)

def search (g : Graph n) (state : Fin n → S) : Option (Counterexample S) :=
  ((ordered g state).find? fails).map Obligation.witness

-- Direct translation of the three loops in checkIndexedInvariantMasks.
def loops (g : Graph n) (state : Fin n → S) : Option (Counterexample S) :=
  let init := (g.initial.find? fun i => !g.inv i).map fun i =>
    Counterexample.initiation (state i)
  let step := (g.edges.find? fun (u,v) => g.inv u && !g.inv v).map fun (u,v) =>
    Counterexample.consecution (state u) (state v)
  let safe := match g.property with
    | none => none
    | some p => ((List.finRange n).find? fun i => g.inv i && !p i).map fun i =>
      Counterexample.safety (state i)
  init.or (step.or safe)

theorem phased (g : Graph n) (state : Fin n → S) :
    search g state = loops g state := by
  cases g with
  | mk initial edges inv property =>
    cases property <;>
      simp only [search, ordered, project, rows, loops, List.flatMap_cons, List.flatMap_nil,
        List.append_nil, List.find?_append, Option.map_or, Option.or_none,
        List.find?_map, Option.map_map] <;>
      rfl

theorem earliest (g : Graph n) (state : Fin n → S) (w : Counterexample S) :
    search g state = some w ↔
      ∃ row, ¬Holds row ∧
        (∃ before after, ordered g state = before ++ row :: after ∧
          ∀ r ∈ before, Holds r) ∧ row.witness = w := by
  have bad (o : Obligation S) : fails o = true ↔ ¬Holds o := by
    cases o with
    | mk w a b => cases a <;> cases b <;> simp [fails, Holds]
  have good (o : Obligation S) : (!fails o) = true ↔ Holds o := by
    cases o with
    | mk w a b => cases a <;> cases b <;> simp [fails, Holds]
  simp only [search, Option.map_eq_some_iff, List.find?_eq_some_iff_append,
    bad, good, and_assoc]

-- Acceptance is computed directly on supplied fields, without a search
-- result or a graph. The outer flag means "vacuous === true".
def check (vacuous : Bool) : Option (Certificate n) → Bool
  | none => false
  | some c => (!vacuous && decide (0 < n)) &&
    match c with
    | .initiation initial inv =>
      !initial.isEmpty && initial.all inv
    | .consecution edges inv =>
      (List.finRange n).any inv && edges.all fun (u,v) => !inv u || inv v
    | .safety inv p =>
      (List.finRange n).any inv && (List.finRange n).all fun i => !inv i || p i

def Supported : Certificate n → Prop
  | .initiation initial _ => initial ≠ []
  | .consecution _ inv | .safety inv _ => ∃ i, inv i = true

def Truth : Certificate n → Prop
  | .initiation initial inv => ∀ i ∈ initial, inv i = true
  | .consecution edges inv => ∀ e ∈ edges, inv e.1 = true → inv e.2 = true
  | .safety inv property => ∀ i, inv i = true → property i = true

theorem member (i : Fin n) : i ∈ List.finRange n := by
  have bound : i.val < (List.finRange n).length := by
    rw [List.length_finRange]
    exact i.isLt
  exact List.mem_iff_getElem.mpr ⟨i.val, bound, by rw [List.getElem_finRange]; rfl⟩

theorem checked (vac : Bool) (c : Certificate n) :
    check vac (some c) = true ↔ vac = false ∧ 0 < n ∧ Supported c ∧ Truth c := by
  have imp (a b : Bool) : (!a || b) = true ↔ (a = true → b = true) := by
    cases a <;> cases b <;> decide
  cases c <;> simp [check, Supported, Truth, List.all_eq_true, List.any_eq_true,
    imp, member, and_assoc]

theorem quantified (state : Fin n → S) (c : Certificate n) :
    (∀ r ∈ rows state c, Holds r) ↔ Truth c := by
  cases c <;> simp only [rows, List.forall_mem_map] <;> simp [Holds, Truth, member]

theorem acceptance (state : Fin n → S) (vac : Bool) (c : Certificate n) :
    check vac (some c) = true ↔
      vac = false ∧ 0 < n ∧ Supported c ∧ ∀ r ∈ rows state c, Holds r := by
  rw [checked, quantified]

theorem noViolation (g : Graph n) (state : Fin n → S) :
    search g state = none ↔ ∀ c ∈ project g, Truth c := by
  have good (o : Obligation S) : (¬fails o = true) ↔ Holds o := by
    cases o with
    | mk w a b => cases a <;> cases b <;> simp [fails, Holds]
  simp only [search, Option.map_eq_none_iff, List.find?_eq_none, good,
    ordered, List.forall_mem_flatMap, quantified]

-- Only the obligations projected from this graph share the initial support.
-- Supplied certificates in general need their individual support tests.
def replay (g : Graph n) : Bool :=
  (project g).all fun c => check false (some c)

theorem agreement (g : Graph n) (state : Fin n → S) :
    replay g = true ↔ g.initial ≠ [] ∧ search g state = none := by
  rw [replay, List.all_eq_true, noViolation]
  have first : Certificate.initiation g.initial g.inv ∈ project g := .head _
  constructor
  · intro h
    exact ⟨((checked _ _).mp (h _ first)).2.2.1,
      fun c hc => ((checked _ c).mp (h c hc)).2.2.2⟩
  · rintro ⟨nonempty, all⟩
    obtain ⟨i, rest, init⟩ := List.ne_nil_iff_exists_cons.mp nonempty
    have witness : ∃ j, g.inv j = true :=
      ⟨i, all _ first i (by rw [init]; exact .head _)⟩
    intro c hc
    refine (checked _ c).mpr ⟨rfl, Nat.zero_lt_of_lt i.isLt, ?_, all _ hc⟩
    cases prop : g.property <;> simp [project, prop] at hc
    · rcases hc with rfl | rfl
      · exact nonempty
      · exact witness
    · rcases hc with rfl | rfl | rfl
      · exact nonempty
      · exact witness
      · exact witness

theorem onDomain (g : Graph n) (state : Fin n → S) (nonempty : g.initial ≠ []) :
    replay g = true ↔ search g state = none := by
  rw [agreement g state]
  simp [nonempty]

-- The public finite invariant producer handles empty initiation before
-- running the loops. Every result in this path has k = 1.
inductive Result (n : Nat) (S : Type) where
  | vacuousInitiation
  | failed (witness : Counterexample S)
  | proved (proof : List (Certificate n))

def produce (g : Graph n) (state : Fin n → S) : Result n S :=
  if g.initial.isEmpty then .vacuousInitiation
  else match search g state with
    | some w => .failed w
    | none => .proved (project g)

theorem wrapper (g : Graph n) (state : Fin n → S) :
    produce g state = .proved (project g) ↔ replay g = true := by
  rw [agreement g state]
  by_cases init : g.initial = []
  · simp [produce, init]
  · cases h : search g state <;> simp [produce, init, h]

-- This corollary concerns paths in the very same supplied graph.
inductive Reachable (g : Graph n) : Fin n → Prop where
  | start {i} (initial : i ∈ g.initial) : Reachable g i
  | step {i j} (prior : Reachable g i) (edge : (i,j) ∈ g.edges) : Reachable g j

theorem reachable (g : Graph n) (accepted : replay g = true)
    (i : Fin n) (path : Reachable g i) :
    g.inv i = true ∧ ∀ p, g.property = some p → p i = true := by
  have all := (noViolation g id).mp ((agreement g id).mp accepted).2
  have init : Truth (.initiation g.initial g.inv) := all _ (.head _)
  have step : Truth (.consecution g.edges g.inv) := all _ (.tail _ (.head _))
  have inside : g.inv i = true := by
    induction path with
    | start h => exact init _ h
    | step _ edge ih => exact step _ edge ih
  refine ⟨inside, ?_⟩
  intro p hp
  have safe : Truth (.safety g.inv p) := all _ (by simp [project, hp])
  exact safe i inside

namespace Controls

def zeroOnly : Mask 3 := fun i => i == 0
def never : Mask 3 := fun _ => false
def always : Mask 3 := fun _ => true

def live : Graph 3 :=
  ⟨[0], [(0,0), (1,1), (2,2), (0,1), (0,2)], zeroOnly, some zeroOnly⟩
def supplied : Graph 3 :=
  { live with edges := live.edges.map Prod.swap }

-- Both edge lists give each vertex a successor. Reversing the implication
-- would validate the live graph. Reversing only the supplied edges actually
-- passes replay, even though state 1 violates the live safety claim.
theorem substitution :
    replay supplied = true ∧ replay live = false ∧
    search live id = some (.consecution 0 1) ∧
    Reachable live 1 ∧ live.property = some zeroOnly ∧ zeroOnly 1 = false := by
  refine ⟨rfl, rfl, rfl, ?_, rfl, rfl⟩
  exact .step (.start (i := 0) (by decide)) (by decide)

-- First initial before first edge before first safety failure. Invalid
-- targets of edges from states outside the invariant are harmless.
theorem order :
    let bad := { live with initial := [2,1,0], property := some never }
    search bad id = some (.initiation 2) ∧
    search { bad with initial := [1,2,0] } id = some (.initiation 1) ∧
    search { bad with initial := [0] } id = some (.consecution 0 1) ∧
    search { bad with initial := [0], edges := bad.edges.reverse } id =
      some (.consecution 0 2) ∧
    search { bad with initial := [0], edges := supplied.edges } id = some (.safety 0) ∧
    search { bad with initial := [2], inv := always } id = some (.safety 0) ∧
    search { bad with initial := [0], edges := supplied.edges, property := none } id = none :=
  ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩

-- The raw search would accept a graph with no initial states. The public
-- producer and replay both refuse it even though the invariant is inhabited.
theorem emptyInitial :
    let g := { supplied with initial := [] }
    search g id = none ∧ replay g = false ∧ produce g id = .vacuousInitiation :=
  ⟨rfl, rfl, rfl⟩

theorem noSupport :
    let step := Certificate.consecution live.edges never
    let safe := Certificate.safety never never
    Truth step ∧ Truth safe ∧
      check false (some step) = false ∧ check false (some safe) = false := by
  exact ⟨(fun _ _ h => by contradiction), (fun _ h => by contradiction), rfl, rfl⟩

-- The finite checker is downstream of shape decoding. none represents
-- malformed input, never a way to waive a required phase.
theorem malformed (vac : Bool) (c : Certificate n) (zero : Certificate 0) :
    check vac (none : Option (Certificate n)) = false ∧
    check true (some c) = false ∧ check vac (some zero) = false := by
  cases vac <;> exact ⟨rfl, rfl, rfl⟩

end Controls

#print axioms phased
#print axioms earliest
#print axioms checked
#print axioms quantified
#print axioms acceptance
#print axioms noViolation
#print axioms agreement
#print axioms onDomain
#print axioms wrapper
#print axioms reachable
#print axioms Controls.substitution
#print axioms Controls.order
#print axioms Controls.emptyInitial
#print axioms Controls.noSupport
#print axioms Controls.malformed

end Lion.Invariant
