import Structure

namespace Lion.Example

-- The acceptance relation includes the basis on which a certificate is checked.
-- This forgets only the certificate. The public claim stays the same.
theorem erase_iff {I : Interface} {A E : Type}
    (check : I.World → A → E → Prop) (truth : I.World → A → Prop) :
    Valid (guaranteed I) ⟨A × E, fun w ae => check w ae.1 ae.2⟩ ⟨A,truth⟩
      (fun ae => .ret ae.1) ↔ ∀ w a e, check w a e → truth w a := by
  constructor
  · exact fun h w a e => h w (a,e)
  · exact fun h w ae => h w ae.1 ae.2

-- With read disabled the only available effects set a bit and return
-- the same acknowledgement. The read command then has no outcomes.
def memory (read : Bool) : Interface where
  World := Bool
  Cmd := Option Bool
  Reply _ := Bool
  step c w r v := match c with
    | some b => r = false ∧ v = b
    | none => read = true ∧ r = w ∧ v = w

def write (read b : Bool) : Unit → Tree (memory read) Unit :=
  fun _ => .call (some b) (fun _ => .ret ())

def accept (read : Bool) : Test (memory read) Bool := fun _ a => a = true

theorem blind (t : Tree (memory false) Bool) (w v : Bool) :
    (t.may (accept false) w ↔ t.may (accept false) v) ∧
    (t.must (accept false) w ↔ t.must (accept false) v) := by
  cases t with
  | ret => exact ⟨Iff.rfl,Iff.rfl⟩
  | call c next =>
    change Option Bool at c
    cases c <;> simp [Tree.may, Tree.must, memory]

theorem private_write :
    Same (possible (memory false)) (accept false) (write false false) (write false true) ∧
    Same (guaranteed (memory false)) (accept false) (write false false) (write false true) := by
  constructor
  · intro k
    funext w a
    exact propext (by
      change (Tree.call (some false) (fun _ => k ())).may (accept false) w ↔
        (Tree.call (some true) (fun _ => k ())).may (accept false) w
      simpa [Tree.may, memory] using (blind (k ()) false true).1)
  · intro k
    funext w a
    exact propext (by
      change (Tree.call (some false) (fun _ => k ())).must (accept false) w ↔
        (Tree.call (some true) (fun _ => k ())).must (accept false) w
      simpa [Tree.must, memory] using (blind (k ()) false true).2)

theorem readable_write :
    ¬ Same (possible (memory true)) (accept true) (write true false) (write true true) := by
  intro same
  let k : Unit → Tree (memory true) Bool := fun _ => .call none Tree.ret
  have h := congrFun (congrFun (same k) false) ()
  change (Tree.call (some false) (fun _ => k ())).may (accept true) false =
    (Tree.call (some true) (fun _ => k ())).may (accept true) false at h
  simp [k, Tree.may, accept, memory] at h

-- The claim is the current bit. Ignoring the basis or checking only an
-- old false bit licenses a wrong answer in the new true state.
def current (w a : Bool) := w = a

theorem unsound :
    ¬ Valid (guaranteed (memory false)) ⟨Bool × Unit,fun _ _ => True⟩
        ⟨Bool,current⟩ (fun ae => .ret ae.1) :=
  fun h => Bool.noConfusion (show true = false from h true (false,()) trivial)

theorem stale :
    ¬ Valid (guaranteed (memory false)) ⟨Bool × Unit,fun _ ae => current false ae.1⟩
        ⟨Bool,current⟩ (fun ae => .ret ae.1) :=
  fun h => Bool.noConfusion (show true = false from h true (false,()) rfl)

-- Access holds. Its sole source depends on the world. A named source
-- suffices to establish access, but truth alone cannot recover the name.
def named : Question (memory false) := ⟨Bool,current⟩
def access : Question (memory false) := ⟨Unit,fun _ _ => True⟩

theorem one_way :
    Valid (guaranteed (memory false)) named access (fun _ => .ret ()) ∧
    ¬ ∃ f : Unit → Bool, Valid (guaranteed (memory false)) access named
      (fun u => .ret (f u)) := by
  refine ⟨fun _ _ _ => trivial, ?_⟩
  rintro ⟨f,h⟩
  have a : false = f () := h false () trivial
  have b : true = f () := h true () trivial
  exact Bool.noConfusion (a.trans b.symm)

-- In world w the sole disallowed answer is w itself.
theorem pairwise :
    (∀ i j : Fin 3, ∃ a : Fin 3, a ≠ i ∧ a ≠ j) ∧
    ¬ (∃ a : Fin 3, ∀ i : Fin 3, a ≠ i) := by
  constructor
  · intro i j
    apply Classical.byContradiction
    intro h
    have cover : ∀ k : Fin 3, k = i ∨ k = j := by
      intro k
      by_cases hi : k = i
      · exact Or.inl hi
      · exact Or.inr (Classical.byContradiction (fun hj => h ⟨k, hi, hj⟩))
    have zero := cover 0
    have one := cover 1
    have two := cover 2
    omega
  · rintro ⟨a, h⟩
    exact h a rfl

#print axioms erase_iff
#print axioms private_write
#print axioms readable_write
#print axioms unsound
#print axioms stale
#print axioms one_way
#print axioms pairwise

end Lion.Example
