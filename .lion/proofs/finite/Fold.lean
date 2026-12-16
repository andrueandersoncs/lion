import Outcomes

/- GF.RUN. A policy has a finite horizon and one public reply type.
   Only the interpreter sees the state. We assume an exact finite table
   per command and state. The state space itself need not be finite. -/
namespace Lion.Finite
variable {W C R A : Type}

structure Table (W C R : Type) where
  rows : C → W → List (R × W)
  step : C → W → R → W → Prop
  exactRows : ∀ c w r v, (r,v) ∈ rows c w ↔ step c w r v

variable (T : Table W C R)

abbrev model : Interface := ⟨W, C, fun _ => R, T.step⟩

abbrev Stage (R A C : Type) := List R → A ⊕ C
abbrev Leaf (W A : Type) := Option (W × A)

-- Independent specification in the original calculus. History contains
-- the replies in the order they were received, never the successor states.
def compile (finish : List R → A) : List (Stage R A C) → List R → Tree (model T) A
  | [], h => .ret (finish h)
  | f :: fs, h => match f h with
    | .inl a => .ret a
    | .inr c => .call c (fun r => compile finish fs (h ++ [r]))

def expand (xs : List (R × W)) (k : R → W → List (Leaf W A)) :=
  if xs.isEmpty then [none] else xs.flatMap (fun p => k p.1 p.2)

def advance (f : Stage R A C) (rest : List R → W → List (Leaf W A))
    (h : List R) (w : W) : List (Leaf W A) :=
  match f h with
  | .inl a => [some (w,a)]
  | .inr c => expand (T.rows c w) (fun r => rest (h ++ [r]))

def run (finish : List R → A) (fs : List (Stage R A C)) :=
  fs.reverse.foldl (fun rest f => advance T f rest)
    (fun h w => [some (w,finish h)])

theorem expand_mem (xs : List (R × W)) (k : R → W → List (Leaf W A)) (e : Leaf W A) :
    e ∈ expand xs k ↔ (e = none ∧ ¬∃ r v, (r,v) ∈ xs) ∨
      ∃ r v, (r,v) ∈ xs ∧ e ∈ k r v := by
  cases xs with
  | nil => simp [expand]
  | cons p ps =>
    have enabled : ∃ r v, (r,v) ∈ p :: ps := ⟨p.1, p.2, List.mem_cons_self⟩
    simp only [expand, List.isEmpty_cons, Bool.false_eq_true, if_false, enabled,
      not_true, and_false, false_or, List.mem_flatMap, Prod.exists]

variable (finish : List R → A) (fs : List (Stage R A C)) (h : List R) (w : W)

-- Equality of membership, without assuming a row order or unique rows.
theorem membership (e : Leaf W A) :
    e ∈ run T finish fs h w ↔ Outcome.leaf (compile T finish fs h) w e := by
  induction fs generalizing h w with
  | nil => simp [run, compile, Outcome.leaf]
  | cons f fs ih =>
    have cons : run T finish (f :: fs) = advance T f (run T finish fs) := by
      simp [run, List.foldl_append]
    rw [cons, compile]
    unfold advance
    cases f h with
    | inl a => simp [Outcome.leaf]
    | inr c =>
      simp only [expand_mem, T.exactRows, ih, Outcome.leaf, model]

theorem nonempty : run T finish fs h w ≠ [] := by
  obtain ⟨e, hit⟩ := Outcome.serial (compile T finish fs h) w
  exact List.ne_nil_of_mem ((membership T finish fs h w e).mpr hit)

def pass (q : W → A → Bool) : Leaf W A → Bool
  | none => false
  | some (v,a) => q v a

variable (q : W → A → Bool)

theorem pass_iff (e : Leaf W A) :
    pass q e = true ↔ Outcome.accepts (I:=model T) (fun v a => q v a = true) e := by
  cases e <;> simp [pass, Outcome.accepts]

theorem possible :
    (run T finish fs h w).any (pass q) = true ↔
      (compile T finish fs h).may (fun v a => q v a = true) w := by
  simp only [List.any_eq_true, membership, pass_iff T, Outcome.may_iff]

theorem guaranteed :
    (run T finish fs h w).all (pass q) = true ↔
      (compile T finish fs h).must (fun v a => q v a = true) w := by
  simp only [List.all_eq_true, membership, pass_iff T, Outcome.must_iff]

#print axioms expand_mem
#print axioms membership
#print axioms nonempty
#print axioms pass_iff
#print axioms possible
#print axioms guaranteed

end Lion.Finite
