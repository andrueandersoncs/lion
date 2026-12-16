import Conflict

/- GF.READS. Finite deterministic trees may branch on either result of a
   read and ask the same fact repeatedly. Initial absence is different from
   later deletion, but neither can become a positive reply under further
   deletion. There are no other inputs or effects in this protocol. -/
namespace Lion.Reads
open Lion.Conflict

variable {F : Type}

inductive Program (F : Type) where
  | give (v : Bool)
  | ask (index : F) (yes no : Program F)

abbrev Trace (F : Type) := List (F × Bool)
abbrev Observation (F : Type) := Bool × Trace F

def prepend (i : F) (b : Bool) (tail : Observation F) : Observation F :=
  (tail.1, (i,b) :: tail.2)

def play (read : F → Bool) : Program F → Observation F
  | .give v => (v, [])
  | .ask i yes no =>
    let b := read i
    prepend i b (if b then play read yes else play read no)

def reply (initial : F → Bool) (d : Cut F) (i : F) := initial i && !d i

def run (initial : F → Bool) (program : Program F) (d : Cut F) :=
  play (reply initial d) program

def Goal (initial : F → Bool) (program : Program F) (d : Cut F) :=
  (run initial program d).1 = false

-- A read log is a sufficient and necessary specification for replaying
-- that exact path. The two functions may disagree everywhere else.
def Accurate (read : F → Bool) (trace : Trace F) :=
  ∀ i b, (i,b) ∈ trace → read i = b

theorem accurate (read : F → Bool) (program : Program F) :
    Accurate read (play read program).2 := by
  induction program with
  | give => intro _ _ h; cases h
  | ask i yes no hy hn =>
    have tail : Accurate read (if read i then play read yes else play read no).2 := by
      split
      · exact hy
      · exact hn
    intro j b hit
    cases hit with
    | head => rfl
    | tail _ h => exact tail j b h

theorem path (read other : F → Bool) (program : Program F) :
    play other program = play read program ↔ Accurate other (play read program).2 := by
  constructor
  · intro same
    rw [← same]
    exact accurate other program
  · induction program with
    | give => intro _; rfl
    | ask i yes no hy hn =>
      intro log
      have bit := log i (read i) (.head _)
      have tail : Accurate other (if read i then play read yes else play read no).2 :=
        fun j b h => log j b (.tail _ h)
      rw [play, play.eq_2 read, bit]
      cases h : read i <;> rw [h] at tail
      · exact congrArg (prepend i false) (hn tail)
      · exact congrArg (prepend i true) (hy tail)

variable [DecidableEq F]

-- A positive index is emitted at its first visit. remove sets a bit in
-- a private seen mask. It does not edit the input.
def collect (seen : Cut F) : Trace F → List F
  | [] => []
  | (_,false) :: rest => collect seen rest
  | (i,true) :: rest =>
    if seen i then collect seen rest else i :: collect (remove seen i) rest

def keys (trace : Trace F) := collect empty trace

private theorem collectMember (seen : Cut F) (i : F) (trace : Trace F) :
    i ∈ collect seen trace ↔ (i,true) ∈ trace ∧ seen i = false := by
  induction trace generalizing seen with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨h, _⟩; cases h
  | cons row rest ih =>
    obtain ⟨j, b⟩ := row
    cases b with
    | false =>
      constructor
      · intro h
        obtain ⟨read, unused⟩ := (ih seen).mp h
        exact ⟨.tail _ read, unused⟩
      · rintro ⟨read, unused⟩
        cases read with
        | tail _ read => exact (ih seen).mpr ⟨read, unused⟩
    | true =>
      rw [collect]
      cases used : seen j with
      | true =>
        constructor
        · intro h
          obtain ⟨read, unused⟩ := (ih seen).mp h
          exact ⟨.tail _ read, unused⟩
        · rintro ⟨read, unused⟩
          cases read with
          | head => exact Bool.noConfusion (unused.symm.trans used)
          | tail _ read => exact (ih seen).mpr ⟨read, unused⟩
      | false =>
        constructor
        · intro h
          change i ∈ j :: collect (remove seen j) rest at h
          cases h with
          | head => exact ⟨.head _, used⟩
          | tail _ h =>
            obtain ⟨read, unused⟩ := (ih _).mp h
            unfold remove at unused
            split at unused
            · cases unused
            · exact ⟨.tail _ read, unused⟩
        · rintro ⟨read, unused⟩
          by_cases same : i = j
          · subst j; exact .head _
          · cases read with
            | head => exact (same rfl).elim
            | tail _ h =>
              refine .tail _ ((ih _).mpr ⟨h, ?_⟩)
              unfold remove
              rw [if_neg same, unused]

theorem member (i : F) (trace : Trace F) : i ∈ keys trace ↔ (i,true) ∈ trace :=
  ⟨fun h => ((collectMember empty i trace).mp h).1,
    fun h => (collectMember empty i trace).mpr ⟨h, rfl⟩⟩

theorem distinct (trace : Trace F) : (keys trace).Nodup := by
  have dedup (seen : Cut F) : (collect seen trace).Nodup := by
    induction trace generalizing seen with
    | nil => exact .nil
    | cons row rest ih =>
      obtain ⟨i, b⟩ := row
      cases b with
      | false => exact ih seen
      | true =>
        rw [collect]
        split
        · exact ih seen
        · refine .cons ?_ (ih _)
          intro j hit eq
          subst j
          have missed := ((collectMember _ _ _).mp hit).2
          unfold remove at missed
          rw [if_pos rfl] at missed
          cases missed
  exact dedup empty

variable (initial : F → Bool) (program : Program F)

omit [DecidableEq F] in
private theorem available (d : Cut F) (i : F) (yes : reply initial d i = true) :
    initial i = true ∧ d i = false := by
  unfold reply at yes
  cases first : initial i <;> rw [first] at yes
  · cases yes
  · cases h : d i <;> rw [h] at yes
    · exact ⟨rfl, rfl⟩
    · cases yes

omit [DecidableEq F] in
private theorem staysAbsent (d x : Cut F) (grows : Extends d x) (i : F)
    (no : reply initial d i = false) : reply initial x i = false := by
  unfold reply at no ⊢
  cases first : initial i
  · rfl
  · rw [first] at no
    cases h : d i <;> rw [h] at no
    · cases no
    · rw [grows i h]; rfl

theorem live (d : Cut F) : Live d (keys (run initial program d).2) := by
  intro i hit
  have yes := accurate (reply initial d) program i true ((member _ _).mp hit)
  exact (available initial d i yes).2

-- Avoiding the positive reads is necessary and sufficient to preserve
-- the full trace. No special operator for negation is needed here.
theorem stable (d x : Cut F) (grows : Extends d x) :
    Live x (keys (run initial program d).2) ↔
    run initial program x = run initial program d := by
  constructor
  · intro kept
    apply (path _ _ _).mpr
    intro i b hit
    have was := accurate (reply initial d) program i b hit
    cases b with
    | false => exact staysAbsent initial d x grows i was
    | true =>
      have retained := kept i ((member _ _).mpr hit)
      unfold reply
      rw [(available initial d i was).1, retained]; rfl
  · intro same
    rw [← same]
    exact live initial program x

theorem essential (d : Cut F) (i : F) (hit : i ∈ keys (run initial program d).2) :
    Extends d (remove d i) ∧ run initial program (remove d i) ≠ run initial program d := by
  have more : Extends d (remove d i) := by
    intro j deleted
    unfold remove
    split
    · rfl
    · exact deleted
  refine ⟨more, ?_⟩
  intro same
  have held := (stable initial program d _ more).mpr same i hit
  unfold remove at held
  rw [if_pos rfl] at held
  cases held

-- Among sets of currently available facts, these keys are least by
-- inclusion for exact observation preservation. A guarantee with an
-- already deleted fact in its premise would have no qualifying extensions.
theorem least (d : Cut F) (fs : List F) (possible : Live d fs)
    (protects : ∀ x, Extends d x → Live x fs →
      run initial program x = run initial program d) :
    ∀ i ∈ keys (run initial program d).2, i ∈ fs := by
  intro i hit
  obtain ⟨more, changed⟩ := essential initial program d i hit
  rcases support (remove d i) fs with ⟨_, held⟩ | ⟨_, j, found, removed⟩
  · exact (changed (protects _ more held)).elim
  · unfold remove at removed
    split at removed
    · rename_i eq; exact eq ▸ found
    · exact Bool.noConfusion ((possible j found).symm.trans removed)

def observe : Oracle F := fun d =>
  let answer := run initial program d
  if answer.1 then some (keys answer.2) else none

theorem sound : Sound (Goal initial program) (observe initial program) := by
  constructor
  · intro d accepted
    unfold observe at accepted
    unfold Goal
    cases h : (run initial program d).1
    · rfl
    · change (if (run initial program d).1 then some (keys (run initial program d).2)
        else none) = none at accepted
      rw [h] at accepted
      cases accepted
  · intro d fs reported
    change (if (run initial program d).1 then some (keys (run initial program d).2)
      else none) = some fs at reported
    split at reported
    · rename_i yes
      cases reported
      refine ⟨live initial program d, ?_⟩
      intro x more fixed
      rcases support x (keys (run initial program d).2) with ⟨_, held⟩ | ⟨_, hit⟩
      · unfold Goal at fixed
        rw [(stable initial program d x more).mp held, yes] at fixed
        cases fixed
      · exact hit
    · cases reported

theorem repairs (inventory : List F) (total : ∀ f, f ∈ inventory)
    (tree : Tree F) (leaves : List (Cut F))
    (accepted : replay (observe initial program) empty tree = some leaves) :
    (∀ d ∈ cheapest inventory leaves, Minimum (Goal initial program) inventory d) ∧
    ∀ x, Minimum (Goal initial program) inventory x →
      ∃ d ∈ cheapest inventory leaves, ∀ f, d f = x f :=
  minima (sound initial program) inventory total tree leaves accepted

namespace Controls

def both : Bool → Bool := fun _ => true
def literal : Program Bool := .give true
def extra : Program Bool := .ask true literal literal
def reread : Program Bool := .ask true (.ask false extra extra) (.give false)

-- Same truth table on all inputs. The extra read adds one observation,
-- and a further child is required to certify that no deletion can help.
theorem work (init : Bool → Bool) (d : Cut Bool) :
    (run init literal d).1 = (run init extra d).1 ∧
    (run init literal d).2 = [] ∧ (run init extra d).2 = [(true, reply init d true)] ∧
    observe both literal empty = some [] ∧ observe both extra empty = some [true] ∧
    replay (observe both literal) empty (.split [] .nil) = some [] ∧
    replay (observe both extra) empty (.split [] .nil) = none ∧
    replay (observe both extra) empty
      (.split [true] (.cons true (.split [] .nil) .nil)) = some [] := by
  have one : run init extra d = (true, [(true, reply init d true)]) := by
    unfold run extra
    rw [play]
    cases reply init d true <;> rfl
  rw [one]
  exact ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩

-- A repeat stays in the trace. Only the conflict drops repetitions.
-- An absent input behaves like a removed input and stays out of the list.
theorem ordered :
    run both reread empty = (true, [(true,true), (false,true), (true,true)]) ∧
    observe both reread empty = some [true,false] ∧
    run id reread empty = (true, [(true,true), (false,false), (true,true)]) ∧
    observe id reread empty = some [true] ∧
    observe both reread (remove empty false) = some [true] ∧
    observe both reread (remove empty true) = none :=
  ⟨rfl, rfl, rfl, rfl, rfl, rfl⟩

-- Revisit the nonmonotone example of Conflict.lean. The failed test
-- inside the negation is what forces the first deletion.
def negated : Program Bool := .ask true literal (.ask false (.give false) literal)

theorem negative (d : Cut Bool) :
    (run both negated d).1 = Lion.Conflict.Controls.negative d ∧
    observe both negated empty = some [true] ∧
    observe both negated (remove empty true) = none ∧
    observe both negated (remove (remove empty true) false) = some [] ∧
    replay (observe both negated) empty (.split [] .nil) = none ∧
    replay (observe both negated) empty (.split [true] (.cons true .success .nil)) =
      some [remove empty true] := by
  refine ⟨?_, rfl, rfl, rfl, rfl, rfl⟩
  unfold run negated
  rw [play, play.eq_2]
  unfold reply both Lion.Conflict.Controls.negative Lion.Conflict.Controls.present
  cases d true <;> cases d false <;> rfl

end Controls

#print axioms accurate
#print axioms path
#print axioms member
#print axioms distinct
#print axioms live
#print axioms stable
#print axioms essential
#print axioms least
#print axioms sound
#print axioms repairs
#print axioms Controls.work
#print axioms Controls.ordered
#print axioms Controls.negative

end Lion.Reads
