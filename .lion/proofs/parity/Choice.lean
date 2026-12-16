import Std

/- GF.CONTRACT. Fix a residual program and every external input to its
   checks. A total assignment chooses a value at each hole. 'ok' describes
   exactly the accepted assignments for that fixed basis. Holding a site
   discloses its value from the original assignment b. This file assumes
   neither that a compiler implements ok nor that acceptance implies any
   semantic guarantee. Equality to b is a separate recovery condition. -/
namespace Lion.Choice

variable {I V : Type}

def Agrees (b : I → V) (held : I → Prop) (x : I → V) : Prop :=
  ∀ i, held i → x i = b i

def Recovers (ok : (I → V) → Prop) (b : I → V) (held : I → Prop) : Prop :=
  ok b ∧ ∀ x, ok x → Agrees b held x → x = b

-- A disclosure is a hitting set for the supports of all accepted changes.
def Hits (ok : (I → V) → Prop) (b : I → V) (held : I → Prop) : Prop :=
  ∀ x, ok x → x ≠ b → ∃ i, held i ∧ x i ≠ b i

variable {ok : (I → V) → Prop} {b : I → V} {held : I → Prop}

theorem hitting : Recovers ok b held ↔ ok b ∧ Hits ok b held := by
  constructor
  · rintro ⟨valid, unique⟩
    refine ⟨valid, ?_⟩
    intro x hx different
    apply Classical.byContradiction
    intro missed
    apply different
    apply unique x hx
    intro i fixed
    exact Classical.byContradiction fun h => missed ⟨i, fixed, h⟩
  · rintro ⟨valid, hits⟩
    refine ⟨valid, ?_⟩
    intro x hx agrees
    apply Classical.byContradiction
    intro different
    obtain ⟨i, fixed, changed⟩ := hits x hx different
    exact changed (agrees i fixed)

-- A lower-bound certificate may reuse the same alternative against many
-- cheaper proposals. On a finite inventory, cost can count held sites or
-- charge a representation-dependent price. No search procedure is assumed.
def Cheapest (ok : (I → V) → Prop) (b : I → V) (held : I → Prop)
    (cost : (I → Prop) → Nat) : Prop :=
  Recovers ok b held ∧ ∀ other, Recovers ok b other → cost held ≤ cost other

theorem optimal (cost : (I → Prop) → Nat) :
    Cheapest ok b held cost ↔
      ok b ∧ Hits ok b held ∧
      ∀ other, cost other < cost held → ∃ x, ok x ∧ Agrees b other x ∧ x ≠ b := by
  constructor
  · rintro ⟨recovers, lower⟩
    refine ⟨recovers.1, (hitting.mp recovers).2, ?_⟩
    intro other cheaper
    apply Classical.byContradiction
    intro none
    apply Nat.not_le_of_lt cheaper
    apply lower other
    refine ⟨recovers.1, ?_⟩
    intro x hx agrees
    exact Classical.byContradiction fun h => none ⟨x, hx, agrees, h⟩
  · rintro ⟨valid, hits, witness⟩
    refine ⟨hitting.mpr ⟨valid, hits⟩, ?_⟩
    intro other recovers
    apply Nat.le_of_not_lt
    intro cheaper
    obtain ⟨x, hx, agrees, changed⟩ := witness other cheaper
    exact changed (recovers.2 x hx agrees)

variable [DecidableEq I]

def edit (b : I → V) (i : I) (v : V) : I → V :=
  fun j => if j = i then v else b j

def LocallyUnique (ok : (I → V) → Prop) (b : I → V) (held : I → Prop) : Prop :=
  ∀ i, ¬held i → ∀ v, ok (edit b i v) → v = b i

-- Only projections from completions of this disclosure onto this baseline
-- are needed. No independence assumption on other fibers is necessary.
def Rectangular (ok : (I → V) → Prop) (b : I → V) (held : I → Prop) : Prop :=
  ∀ x, ok x → Agrees b held x → ∀ i, ¬held i → ok (edit b i (x i))

theorem independent (valid : ok b) (allow : I → V → Prop)
    (factor : ∀ x, ok x ↔ ∀ i, allow i (x i)) :
    Rectangular ok b held := by
  intro x hx _ i _
  apply (factor _).mpr
  intro j
  by_cases h : j = i
  · subst j
    simpa [edit] using (factor x).mp hx i
  · simpa [edit, h] using (factor b).mp valid j

theorem joint :
    Recovers ok b held ↔ ok b ∧ LocallyUnique ok b held ∧ Rectangular ok b held := by
  constructor
  · rintro ⟨valid, unique⟩
    refine ⟨valid, ?_, ?_⟩
    · intro i hidden v accepted
      have same : Agrees b held (edit b i v) := by
        intro j fixed
        have ne : j ≠ i := fun h => hidden (h ▸ fixed)
        simp [edit, ne]
      simpa [edit] using congrFun (unique _ accepted same) i
    · intro x hx agrees i _
      rw [unique x hx agrees]
      have unchanged : edit b i (b i) = b := by
        funext j
        by_cases h : j = i <;> simp [edit, h]
      rw [unchanged]
      exact valid
  · rintro ⟨valid, single, project⟩
    refine ⟨valid, ?_⟩
    intro x hx agrees
    funext i
    by_cases fixed : held i
    · exact agrees i fixed
    · exact single i fixed _ (project x hx agrees i fixed)

-- A successful one-site change can only be excluded by disclosing that site.
def Mandatory (ok : (I → V) → Prop) (b : I → V) (i : I) : Prop :=
  ∃ v, ok (edit b i v) ∧ v ≠ b i

theorem necessary (recovers : Recovers ok b held) :
    ∀ i, Mandatory ok b i → held i := by
  rintro i ⟨v, accepted, changed⟩
  apply Classical.byContradiction
  intro hidden
  exact changed ((joint.mp recovers).2.1 i hidden v accepted)

-- If projections are valid after disclosing the mandatory sites, those
-- sites alone are the least disclosure under inclusion. This is stronger
-- than having minimum cardinality. Coupled sites need not admit a least set.
theorem least (valid : ok b) (project : Rectangular ok b (Mandatory ok b)) :
    Recovers ok b (Mandatory ok b) ∧
    ∀ other, Recovers ok b other → ∀ i, Mandatory ok b i → other i := by
  refine ⟨joint.mpr ⟨valid, ?_, project⟩, fun _ r => necessary r⟩
  intro i hidden v accepted
  exact Classical.byContradiction fun changed => hidden ⟨v, accepted, changed⟩

namespace Controls

def equalBits (x : Bool → Bool) : Prop := x false = x true
def pair (bit : Bool) : Bool → Bool := fun _ => bit

theorem models (x : Bool → Bool) :
    equalBits x ↔ x = pair false ∨ x = pair true := by
  constructor
  · intro h
    have constant : x = pair (x false) := by
      funext i
      cases i
      · rfl
      · exact h.symm
    cases hx : x false
    · exact Or.inl (hx ▸ constant)
    · exact Or.inr (hx ▸ constant)
  · rintro (rfl | rfl) <;> rfl

-- Both uniform assignments work. Flipping either coordinate by itself
-- fails, while flipping both is an accepted alternative.
theorem coupled (bit : Bool) :
    equalBits (pair bit) ∧ LocallyUnique equalBits (pair bit) (fun _ => False) ∧
    equalBits (pair (!bit)) ∧ pair (!bit) ≠ pair bit ∧
    ¬Recovers equalBits (pair bit) (fun _ => False) ∧
    ¬Rectangular equalBits (pair bit) (fun _ => False) := by
  have single : LocallyUnique equalBits (pair bit) (fun _ => False) := by
    intro i _ v accepted
    cases i
    · exact accepted
    · exact Eq.symm accepted
  have changed : pair (!bit) ≠ pair bit := by
    intro h
    have e : (!bit) = bit := congrFun h false
    cases bit <;> contradiction
  have fails : ¬Recovers equalBits (pair bit) (fun _ => False) :=
    fun r => changed (r.2 _ rfl fun _ impossible => impossible.elim)
  exact ⟨rfl, single, rfl, changed, fails, fun h => fails (joint.mpr ⟨rfl, single, h⟩)⟩

theorem oneSuffices (bit : Bool) (keep : Bool → Prop) :
    Recovers equalBits (pair bit) keep ↔ ∃ i, keep i := by
  constructor
  · intro r
    obtain ⟨_, _, accepted, changed, _, _⟩ := coupled bit
    obtain ⟨i, shown, _⟩ := (hitting.mp r).2 _ accepted changed
    exact ⟨i, shown⟩
  · rintro ⟨i, shown⟩
    refine ⟨rfl, ?_⟩
    intro x hx agrees
    funext j
    have same : x j = x i := by
      cases j <;> cases i <;> first | rfl | exact hx | exact hx.symm
    exact same.trans (agrees i shown)

theorem inconsistent :
    let reject := fun _ : Bool → Bool => False
    let held := fun _ : Bool => False
    LocallyUnique reject (pair false) held ∧ Rectangular reject (pair false) held ∧
    Hits reject (pair false) held ∧ ¬Recovers reject (pair false) held :=
  ⟨(fun _ _ _ h => h.elim), (fun _ h => h.elim), (fun _ h => h.elim), fun r => r.1⟩

end Controls

#print axioms hitting
#print axioms optimal
#print axioms independent
#print axioms joint
#print axioms necessary
#print axioms least
#print axioms Controls.models
#print axioms Controls.coupled
#print axioms Controls.oneSuffices
#print axioms Controls.inconsistent

end Lion.Choice
