import Std

/- GF.DELTA. A finite positive derivation reads ordered alternatives. A row
   identifies a read response, including any key or occurrence identity the
   observer needs. Alternatives and later tests can depend on earlier replies,
   never implicitly on the world. Repeated alternatives retain multiplicity.

   This models successful paths, not effects, failures, budgets or termination
   of arbitrary host programs. Filtering in two worlds assumes a common order
   of potential witnesses. An absence test needs its own updated response.
   Physical plans below must supply the same complete source-indexed paths. -/
namespace Lion.Observe

inductive Program (R A : Type) where
  | done (a : A)
  | read (choices : List R) (next : R → Program R A)

abbrev Path (R A : Type) := List R × A
abbrev Event (R A : Type) := Nat × Path R A
abbrev World (R : Type) := R → Bool

variable {R A : Type}

def prepend (r : R) (p : Path R A) : Path R A := (r :: p.1, p.2)

def run (live : World R) : Program R A → List (Path R A)
  | .done a => [([], a)]
  | .read choices next =>
    choices.flatMap fun r =>
      if live r then (run live (next r)).map (prepend r) else []

-- The insertion algorithm. Until the first new occurrence, recurse only
-- through common rows. At that occurrence switch to arbitrary current rows.
-- For a removal run the same algorithm with the worlds interchanged.
def shift (r : R) (e : Event R A) : Event R A := (e.1 + 1, prepend r e.2)
def start (r : R) (p : Path R A) : Event R A := (0, prepend r p)

def update (before now : World R) : Program R A → List (Event R A)
  | .done _ => []
  | .read choices next =>
    choices.flatMap fun r =>
      if now r then
        if before r then (update before now (next r)).map (shift r)
        else (run now (next r)).map (start r)
      else []

-- Independent specification by first *original* read index, before
-- projecting away the witness. Every occurrence keeps its relative order.
def owner (before : World R) (reads : List R) : Option Nat :=
  reads.findIdx? fun r => !before r

def tag (before : World R) (p : Path R A) : Option (Event R A) :=
  (owner before p.1).map fun i => (i, p)

theorem ordered (before now : World R) (q : Program R A) :
    update before now q = (run now q).filterMap (tag before) := by
  induction q with
  | done a => rfl
  | read choices next ih =>
    rw [update, run, List.filterMap_flatMap]
    apply congrArg (fun f => choices.flatMap f)
    funext r
    cases live : now r
    · simp [live]
    · cases prior : before r
      · simp only [prior, live, Bool.false_eq_true, ↓reduceIte, List.filterMap_map]
        induction run now (next r) with
        | nil => rfl
        | cons p ps h =>
          simp [Function.comp_def, tag, prepend, owner, prior, List.findIdx?_cons, start] at h ⊢
      · simp only [prior, live, ↓reduceIte, ih, List.map_filterMap, List.filterMap_map]
        apply congrArg (fun f => (run now (next r)).filterMap f)
        funext p
        simp [tag, owner, prepend, prior, List.findIdx?_cons, Function.comp_def, shift]

def present (before : World R) (p : Path R A) : Bool := p.1.all before

theorem common (before now : World R) (q : Program R A) :
    (run now q).filter (present before) = run (fun r => before r && now r) q := by
  induction q with
  | done a => rfl
  | read choices next ih =>
    rw [run, List.filter_flatMap, run]
    apply congrArg (fun f => choices.flatMap f)
    funext r
    cases live : now r
    · simp [live]
    · cases prior : before r
      · simp [List.filter_map, present, prepend, Function.comp_def, prior]
      · simp only [prior, live, Bool.and_self, ↓reduceIte, List.filter_map]
        have same : present before ∘ prepend (A := A) r = present before := by
          funext p
          simp [Function.comp_def, present, prepend, prior]
        rw [same, ih]

-- The physical plan can start from the changed goal. It must test lower
-- *source* positions wherever the planner put them. Positions, not row values,
-- identify repeated reads of one relation.
def selected (before : World R) (reads : List R) (i : Fin reads.length)
    (plan : List (Fin reads.length)) : Bool :=
  !before reads[i] && plan.all fun j => if j < i then before reads[j] else true

theorem permutation (before : World R) (reads : List R) (i : Fin reads.length)
    (plan : List (Fin reads.length)) (valid : plan.Perm (List.finRange reads.length)) :
    selected before reads i plan = true ↔ owner before reads = some i.val := by
  rw [selected, Bool.and_eq_true, List.all_eq_true, owner, List.findIdx?_eq_some_iff_getElem]
  constructor
  · rintro ⟨changed, prior⟩
    refine ⟨i.isLt, changed, ?_⟩
    intro j lt
    let pos : Fin reads.length := ⟨j, Nat.lt_trans lt i.isLt⟩
    have seen : pos ∈ plan := by
      rw [valid.mem_iff, List.mem_iff_getElem]
      exact ⟨j, by rw [List.length_finRange]; exact pos.isLt, by rw [List.getElem_finRange]; rfl⟩
    have smaller : pos < i := lt
    have old := prior pos seen
    rw [if_pos smaller] at old
    simpa [pos] using old
  · rintro ⟨_, changed, prior⟩
    refine ⟨changed, ?_⟩
    intro j _
    split
    · rename_i lt
      simpa using prior j.val lt
    · rfl

-- In fact each possible owner may have a different physical plan.
theorem unique (before : World R) (reads : List R)
    (plans : Fin reads.length → List (Fin reads.length))
    (valid : ∀ i, (plans i).Perm (List.finRange reads.length)) :
    reads.all before = false ↔
      ∃ i, selected before reads i (plans i) = true ∧
        ∀ j, selected before reads j (plans j) = true → j = i := by
  have unchanged : owner before reads = none ↔ reads.all before = true := by
    simp [owner, List.findIdx?_eq_none_iff, List.all_eq_true]
  constructor
  · intro changed
    cases h : owner before reads with
    | none => rw [unchanged.mp h] at changed; contradiction
    | some idx =>
      have lt := (List.findIdx?_eq_some_iff_findIdx_eq.mp h).1
      let i : Fin reads.length := ⟨idx, lt⟩
      refine ⟨i, (permutation _ _ _ _ (valid i)).mpr h, ?_⟩
      intro j accepted
      exact Fin.ext (Option.some.inj (((permutation _ _ _ _ (valid j)).mp accepted).symm.trans h))
  · rintro ⟨i, found, _⟩
    have h := (permutation _ _ _ _ (valid i)).mp found
    cases e : reads.all before
    · rfl
    · rw [unchanged.mpr e] at h; contradiction

theorem event (before now : World R) (q : Program R A) (p : Path R A)
    (i : Fin p.1.length) (plan : List (Fin p.1.length))
    (valid : plan.Perm (List.finRange p.1.length)) :
    (i.val, p) ∈ update before now q ↔
      p ∈ run now q ∧ selected before p.1 i plan = true := by
  rw [ordered, permutation _ _ _ _ valid, List.mem_filterMap]
  constructor
  · rintro ⟨path, mem, tagged⟩
    obtain ⟨j, first, eq⟩ := Option.map_eq_some_iff.mp tagged
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj eq
    exact ⟨mem, first⟩
  · rintro ⟨mem, first⟩
    exact ⟨p, mem, by simp [tag, first]⟩

-- Integer weights may count an individual path, all supports of one
-- answer, or any other additive observation, before set projection.
def total {X : Type} (weight : X → Int) (xs : List X) : Int := (xs.map weight).sum

theorem splitWeight (before now : World R) (q : Program R A) (w : Path R A → Int) :
    total w (run now q) =
      total w (run (fun r => before r && now r) q) +
      total (w ∘ Prod.snd) (update before now q) := by
  rw [ordered, ← common]
  induction run now q with
  | nil => rfl
  | cons p ps ih =>
    have keep : owner before p.1 = none ↔ present before p = true := by
      simp [owner, List.findIdx?_eq_none_iff, present, List.all_eq_true]
    cases h : owner before p.1 with
    | none =>
      have tagged : tag before p = none := by simp [tag, h]
      simp only [total, List.filter_cons, keep.mp h, ↓reduceIte, List.filterMap_cons,
        tagged, List.map_cons, List.sum_cons] at ih ⊢
      omega
    | some i =>
      have dropped : present before p ≠ true := fun e => by rw [keep.mpr e] at h; contradiction
      have tagged : tag before p = some (i,p) := by simp [tag, h]
      simp only [total, List.filter_cons, dropped, Bool.false_eq_true, ↓reduceIte, List.filterMap_cons,
        tagged, List.map_cons, List.sum_cons, Function.comp_apply] at ih ⊢
      omega

theorem integrate (old new : World R) (q : Program R A) (w : Path R A → Int) :
    total w (run new q) =
      total w (run old q) - total (w ∘ Prod.snd) (update new old q) +
      total (w ∘ Prod.snd) (update old new q) := by
  have added := splitWeight old new q w
  have removed := splitWeight new old q w
  have agree : (fun r => new r && old r) = (fun r => old r && new r) := by
    funext r
    exact Bool.and_comm _ _
  rw [agree] at removed
  omega

-- Dependent sequencing. The suffix is chosen by the public answer, not
-- by its provenance. Keep provenance for the composed explanation.
variable {B : Type}

def bind (q : Program R A) (k : A → Program R B) : Program R B :=
  match q with
  | .done a => k a
  | .read choices next => .read choices fun r => bind (next r) k

def extend (xs : List R) (p : Path R B) : Path R B := (xs ++ p.1, p.2)

theorem runBind (live : World R) (q : Program R A) (k : A → Program R B) :
    run live (bind q k) =
      (run live q).flatMap fun p => (run live (k p.2)).map (extend p.1) := by
  induction q with
  | done a =>
    have identity : extend (B := B) ([] : List R) = id := by funext p; rfl
    simp [bind, run, identity]
  | read choices next ih =>
    rw [bind, run, run, List.flatMap_assoc]
    apply congrArg (fun f => choices.flatMap f)
    funext r
    cases h : live r
    · rfl
    · simp only [↓reduceIte, ih, List.map_flatMap, List.flatMap_map, List.map_map]
      rfl

-- Ordered product rule. A changed prefix owns the whole current suffix.
-- A common prefix lifts just the suffix events. The two groups interleave
-- in the order of the original prefixes, even for equal projected answers.
theorem updateBind (before now : World R) (q : Program R A) (k : A → Program R B) :
    update before now (bind q k) =
      (run now q).flatMap fun p =>
        match owner before p.1 with
        | some i => (run now (k p.2)).map fun s => (i, extend p.1 s)
        | none => (update before now (k p.2)).map fun e =>
          (e.1 + p.1.length, extend p.1 e.2) := by
  rw [ordered, runBind, List.filterMap_flatMap]
  apply congrArg (fun f => (run now q).flatMap f)
  funext p
  rw [List.filterMap_map]
  cases h : owner before p.1 with
  | none =>
    rw [ordered, List.map_filterMap]
    apply congrArg (fun f => (run now (k p.2)).filterMap f)
    funext s
    unfold owner at h
    simp [Function.comp_def, tag, owner, extend, List.findIdx?_append, h]
  | some i =>
    simp only [← List.filterMap_eq_map]
    apply congrArg (fun f => (run now (k p.2)).filterMap f)
    funext s
    unfold owner at h
    simp [Function.comp_def, tag, owner, extend, List.findIdx?_append, h]

-- Recursion needs an additional grounding condition. A rule lists all its
-- premises. A finite rank forbids a cycle from serving as its own source.
def level (seed : R → Prop) (rule : List R → R → Prop) : Nat → R → Prop
  | 0, x => seed x
  | n+1, x => seed x ∨ ∃ ps, rule ps x ∧ ∀ p ∈ ps, level seed rule n p

def grounded (seed : R → Prop) (rule : List R → R → Prop) (x : R) :=
  ∃ n, level seed rule n x

def Closed (seed : R → Prop) (rule : List R → R → Prop) (holds : R → Prop) :=
  (∀ x, seed x → holds x) ∧
  ∀ ps x, rule ps x → (∀ p ∈ ps, holds p) → holds x

variable (seed : R → Prop) (rule : List R → R → Prop)

theorem raise {m n : Nat} (le : m ≤ n) (x : R) :
    level seed rule m x → level seed rule n x := by
  induction n generalizing m x with
  | zero =>
    have : m = 0 := by omega
    subst m
    exact id
  | succ n ih =>
    cases m with
    | zero => exact Or.inl
    | succ m =>
      rintro (base | ⟨ps, applies, earlier⟩)
      · exact Or.inl base
      · exact Or.inr ⟨ps, applies, fun p hp =>
          ih (Nat.le_of_succ_le_succ le) p (earlier p hp)⟩

theorem least :
    Closed seed rule (grounded seed rule) ∧
    ∀ holds, Closed seed rule holds → ∀ x, grounded seed rule x → holds x := by
  have bound (ps : List R) (all : ∀ p ∈ ps, grounded seed rule p) :
      ∃ n, ∀ p ∈ ps, level seed rule n p := by
    induction ps with
    | nil => exact ⟨0, by simp⟩
    | cons p ps ih =>
      obtain ⟨m, front⟩ := all p (.head _)
      obtain ⟨n, rest⟩ := ih (fun q h => all q (.tail _ h))
      refine ⟨max m n, ?_⟩
      intro q h
      rcases List.mem_cons.mp h with rfl | back
      · exact raise seed rule (Nat.le_max_left _ _) _ front
      · exact raise seed rule (Nat.le_max_right _ _) _ (rest q back)
  constructor
  · refine ⟨fun _ h => ⟨0, h⟩, ?_⟩
    intro ps x applies all
    obtain ⟨n, previous⟩ := bound ps all
    exact ⟨n+1, Or.inr ⟨ps, applies, previous⟩⟩
  · rintro holds ⟨base, step⟩ x ⟨n, derivation⟩
    induction n generalizing x with
    | zero => exact base x derivation
    | succ n ih =>
      rcases derivation with fact | ⟨ps, applies, previous⟩
      · exact base x fact
      · exact step ps x applies fun p hp => ih p (previous p hp)

namespace Controls

def off : World Bool := fun _ => false
def on : World Bool := fun _ => true
def only (bit : Bool) : World Bool := fun r => r == bit

-- Deliberately assign the same derivation to every changed occurrence.
def everyChanged (before now : World R) (q : Program R A) : List (Event R A) :=
  (run now q).flatMap fun p =>
    p.1.zipIdx.filterMap fun (r,i) => if before r then none else some (i,p)

def twice : Program Bool Bool :=
  .read [true] fun r => .read [r] fun s => .done s

theorem doubleCount :
    let exact := update off on twice
    let repeated := everyChanged off on twice
    (exact.map Prod.snd).eraseDups = (repeated.map Prod.snd).eraseDups ∧
    exact = [(0, [true,true], true)] ∧
    repeated = [(0, [true,true], true), (1, [true,true], true)] ∧
    total (fun _ => 1) exact ≠ total (fun _ => 1) repeated := by decide

-- Taking the first *visited* position would choose the second source read.
private abbrev pair := [true,true]

theorem ownerChanges :
    let first : Fin pair.length := ⟨0, by decide⟩
    let last : Fin pair.length := ⟨1, by decide⟩
    let plan := [last, first]
    plan.find? (fun i => !off pair[i]) = some last ∧
    selected off pair first plan = true ∧ selected off pair last plan = false ∧
    owner off pair = some 0 := by decide

-- Grouping the results by owner would change which answer is seen first.
theorem interleaved :
    let branch : Program Bool Bool := .read [false,true] fun x =>
      if x then .done true else .read [true] fun _ => .done false
    update (only false) on branch = [(1,[false,true],false), (0,[true],true)] := by decide

-- Equal projected answers need not keep the same explanation.
theorem whyChanges :
    let q : Program Bool Bool := .read [false,true] fun _ => .done true
    let old := only false
    let new := only true
    (run old q).map Prod.snd = (run new q).map Prod.snd ∧
    update new old q = [(0,[false],true)] ∧ update old new q = [(0,[true],true)] := by
  exact ⟨rfl, rfl, rfl⟩

-- A negative gate reads an explicit absence response (false). A tracker
-- watching only positive matches sees no reason to invalidate it.
theorem absenceChanges :
    let q : Program Bool Bool := .read [false] fun _ => .done true
    run (only false) q = [([false],true)] ∧
    (run (only false) q).flatMap (fun p => p.1.filter id) = [] ∧
    run (only true) q = [] ∧
    update (only true) (only false) q = [(0,[false],true)] := by
  exact ⟨rfl, rfl, rfl, rfl⟩

-- A single self-loop has a nonempty closed interpretation without any
-- facts. Only a finite grounded derivation justifies keeping its row.
def selfLoop (ps : List Unit) (x : Unit) := ps = [x]

theorem cycle :
    grounded (fun _ => True) selfLoop () ∧
    Closed (fun _ => False) selfLoop (fun _ => True) ∧
    ¬grounded (fun _ => False) selfLoop () := by
  have empty : Closed (fun _ => False) selfLoop (fun _ => False) := by
    refine ⟨fun _ h => h, ?_⟩
    rintro ps x h all
    exact all x (by rw [show ps = [x] from h]; exact .head _)
  exact ⟨⟨0, True.intro⟩, ⟨fun _ _ => trivial, fun _ _ _ _ => trivial⟩,
    (least _ _).2 _ empty ()⟩

end Controls

#print axioms ordered
#print axioms common
#print axioms permutation
#print axioms unique
#print axioms event
#print axioms splitWeight
#print axioms integrate
#print axioms runBind
#print axioms updateBind
#print axioms raise
#print axioms least
#print axioms Controls.doubleCount
#print axioms Controls.ownerChanges
#print axioms Controls.interleaved
#print axioms Controls.whyChanges
#print axioms Controls.absenceChanges
#print axioms Controls.cycle

end Lion.Observe
