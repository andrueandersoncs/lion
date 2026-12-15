/- Total observations of a database with independent, named facts.
   An action keeps a chosen set of facts. There are no deletion receipts.
   A list covering the fact universe is required only where indicated. -/
namespace Retraction

variable {F A B : Type}
abbrev World (F : Type) := F → Prop
def sub (u w : World F) := ∀ i, u i → w i
def keep (w k : World F) : World F := fun i => w i ∧ k i
def drop (w : World F) (f : F) : World F := fun i => w i ∧ i ≠ f
def Eqv (o : World F → A) (w v : World F) :=
  ∀ k, o (keep w k) = o (keep v k)
def core (o : World F → A) (w : World F) : World F :=
  fun f => ∃ u, sub u w ∧ o u ≠ o (drop u f)

variable (o : World F → A) (w v k : World F)

theorem compose : keep (keep w v) k = keep w (keep v k) := by
  funext i
  simp [keep, and_assoc]

theorem restrict (h : Eqv o w v) : Eqv o (keep w k) (keep v k) := by
  intro m
  rw [compose, compose]
  exact h _

theorem inside : sub (core o w) w := by
  rintro f ⟨u, incl, diff⟩
  apply incl
  apply Classical.byContradiction
  intro absent
  apply diff
  have eq : u = drop u f := by
    funext i
    apply propext
    exact ⟨fun h => ⟨h, fun e => absent (e ▸ h)⟩, And.left⟩
  exact congrArg o eq

-- A fact that matters after some removal belongs to *every* equivalent world.
theorem necessary (h : Eqv o w v) : sub (core o w) v := by
  rintro f ⟨u, incl, diff⟩
  apply Classical.byContradiction
  intro absent
  have a : keep w u = u := by
    funext i
    exact propext ⟨And.right, fun h => ⟨incl i h, h⟩⟩
  have b : keep w (drop u f) = drop u f := by
    funext i
    exact propext ⟨And.right, fun h => ⟨incl i h.1, h⟩⟩
  have c : keep v u = keep v (drop u f) := by
    funext i
    exact propext ⟨fun h => ⟨h.1,h.2,fun e => absent (e ▸ h.1)⟩, fun h => ⟨h.1,h.2.1⟩⟩
  apply diff
  calc o u = o (keep v u) := by simpa only [a] using h u
       _ = o (keep v (drop u f)) := congrArg o c
       _ = o (drop u f) := by simpa only [b] using (h (drop u f)).symm

def trim (u live : World F) (xs : List F) : World F :=
  fun f => u f ∧ (live f ∨ f ∉ xs)

-- Remove irrelevant facts one at a time. Relevance is tested over all
-- subworlds of the original world, so earlier removals cannot invalidate it.
theorem prune (xs : List F) (u : World F) (h : sub u w) :
    o u = o (trim u (core o w) xs) := by
  induction xs generalizing u with
  | nil => apply congrArg o; funext i; simp [trim]
  | cons f rest ih =>
    by_cases live : core o w f
    · have eq : trim u (core o w) (f :: rest) = trim u (core o w) rest := by
        funext i
        by_cases e : i = f
        · simp [trim, e, live]
        · simp [trim, e]
      rw [eq]
      exact ih u h
    · have eq : trim u (core o w) (f :: rest) = trim (drop u f) (core o w) rest := by
        funext i
        by_cases e : i = f
        · simp [trim, drop, e, live]
        · simp [trim, drop, e]
      have same : o u = o (drop u f) :=
        Classical.byContradiction (fun diff => live ⟨u,h,diff⟩)
      rw [eq, same]
      exact ih (drop u f) (fun i a => h i a.1)

def FiniteFacts (F : Type) := ∃ xs : List F, ∀ i, i ∈ xs

theorem sufficient (fin : FiniteFacts F) : Eqv o w (core o w) := by
  obtain ⟨xs, all⟩ := fin
  intro m
  have e : trim (keep w m) (core o w) xs = keep (core o w) m := by
    funext i
    simp only [trim, keep, all, not_true_eq_false, or_false]
    exact propext ⟨fun h => ⟨h.2,h.1.2⟩, fun h => ⟨⟨inside o w i h.1,h.2⟩,h.1⟩⟩
  rw [← e]
  exact prune o w xs _ (fun _ => And.left)

theorem least (fin : FiniteFacts F) :
    Eqv o w (core o w) ∧ sub (core o w) w ∧ ∀ u, Eqv o w u → sub (core o w) u :=
  ⟨sufficient o w fin, inside o w, necessary o w⟩

theorem exact_key (fin : FiniteFacts F) : Eqv o w v ↔ core o w = core o v := by
  constructor
  · intro h
    have a := necessary o w (core o v) (fun m => (h m).trans (sufficient o v fin m))
    have b := necessary o v (core o w) (fun m => (h m).symm.trans (sufficient o w fin m))
    exact funext (fun i => propext ⟨a i, b i⟩)
  · intro eq m
    rw [sufficient o w fin m, sufficient o v fin m, eq]

theorem step (fin : FiniteFacts F) :
    core o (keep w k) = core o (keep (core o w) k) :=
  (exact_key o _ _ fin).mp (restrict o _ _ k (sufficient o w fin))

theorem joint (p : World F → B) :
    core (fun u => (o u, p u)) w = fun i => core o w i ∨ core p w i := by
  funext i
  apply propext
  constructor
  · rintro ⟨u,h,diff⟩
    by_cases eq : o u = o (drop u i)
    · exact Or.inr ⟨u,h,fun e => diff (Prod.ext eq e)⟩
    · exact Or.inl ⟨u,h,eq⟩
  · rintro (⟨u,h,diff⟩|⟨u,h,diff⟩)
    · exact ⟨u,h,fun e => diff (congrArg Prod.fst e)⟩
    · exact ⟨u,h,fun e => diff (congrArg Prod.snd e)⟩

-- The second deletion profile factors through the first precisely when
-- its core is contained in the first core in every world.
theorem factors (p : World F → B) (fin : FiniteFacts F) :
    (∀ u t, Eqv o u t → Eqv p u t) ↔ (∀ u, sub (core p u) (core o u)) := by
  constructor
  · intro h u
    exact necessary p u _ (h u _ (sufficient o u fin))
  · intro incl u t h
    have between (a b : World F) (e : Eqv o a b) :
        Eqv p a (keep a b) := by
      have subset : sub (core p a) b := fun i v => necessary o a b e i (incl a i v)
      intro m
      rw [compose, sufficient p a fin m, sufficient p a fin (keep b m)]
      apply congrArg p
      funext i
      exact propext ⟨fun v => ⟨v.1, subset i v.1, v.2⟩, fun v => ⟨v.1,v.2.2⟩⟩
    intro m
    have comm : keep u t = keep t u := funext (fun _ => propext and_comm)
    rw [between u t h m, between t u (fun n => (h n).symm) m, comm]

-- Stability is an interval condition. Merely obtaining the same answer at
-- the two endpoints does not imply stability between them.
def fromList (xs : List F) : World F := fun i => i ∈ xs

def Width (o : World F → A) (d : Nat) :=
  ∀ u, ∃ xs : List F, xs.length ≤ d ∧ sub (fromList xs) u ∧
    ∀ t, sub (fromList xs) t → sub t u → o t = o u

theorem two_reasons {d : Nat} (bounded : Width o d) (f : F) :
    core o w f ↔ ∃ xs : List F, xs.length ≤ 2*d ∧ sub (fromList xs) w ∧
      o (fromList xs) ≠ o (drop (fromList xs) f) := by
  constructor
  · rintro ⟨u,incl,diff⟩
    obtain ⟨a,sa,ha,oa⟩ := bounded u
    obtain ⟨b,sb,hb,ob⟩ := bounded (drop u f)
    let t := fromList (a ++ b)
    have tu : sub t u := by
      intro i m
      rcases List.mem_append.mp m with l|r
      · exact ha i l
      · exact (hb i r).1
    have x : o t = o u := oa t (fun _ h => List.mem_append.mpr (Or.inl h)) tu
    have y : o (drop t f) = o (drop u f) :=
      ob _ (fun i h => ⟨List.mem_append.mpr (Or.inr h), (hb i h).2⟩)
           (fun i h => ⟨tu i h.1,h.2⟩)
    exact ⟨a ++ b, by rw [List.length_append]; omega,
      fun i h => incl i (tu i h), fun eq => diff (x.symm.trans (eq.trans y))⟩
  · rintro ⟨xs,_,incl,diff⟩
    exact ⟨fromList xs,incl,diff⟩

-- In the inclusion order, taking a core is right adjoint to including
-- the fixed worlds. An observer with less information can be computed
-- directly on the richer representative, with no original world.
theorem mono (h : sub w v) : sub (core o w) (core o v) := by
  rintro i ⟨u,hu,ne⟩
  exact ⟨u, fun j hj => h j (hu j hj), ne⟩

theorem fixed (fin : FiniteFacts F) : core o (core o w) = core o w :=
  ((exact_key o w _ fin).mp (sufficient o w fin)).symm

theorem adjunction (canonical : core o v = v) :
    sub v w ↔ sub v (core o w) := by
  constructor
  · intro h
    have m := mono o v w h
    rwa [canonical] at m
  · exact fun h i hi => inside o w i (h i hi)

theorem project (p : World F → B) (fin : FiniteFacts F) :
    (∀ u t, Eqv o u t → Eqv p u t) ↔
      ∀ u, core p (core o u) = core p u := by
  constructor
  · exact fun h u => ((exact_key p u _ fin).mp (h u _ (sufficient o u fin))).symm
  · intro h u t e
    apply (exact_key p u t fin).mpr
    have eq := (exact_key o u t fin).mp e
    calc core p u = core p (core o u) := (h u).symm
         _ = core p (core o t) := congrArg (core p) eq
         _ = core p t := h t

#print axioms mono
#print axioms fixed
#print axioms adjunction
#print axioms project
#print axioms compose
#print axioms restrict
#print axioms least
#print axioms exact_key
#print axioms step
#print axioms joint
#print axioms factors
#print axioms two_reasons
end Retraction
