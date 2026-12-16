import Conflict

namespace Lion.Conflict.Disclose

variable {I W : Type}

-- Fixing every observation in a set is sufficient exactly when no
-- possible counterexample agrees with all of them. The counterexamples
-- may themselves be sets of worlds, failed commands or whole programs.
def fixed (rows : List W) (keys : List I) (diff : W → I → Bool)
    (keep : Belief I) : Prop :=
  ∀ w ∈ rows, ¬ (∀ i ∈ keys, keep i = true → diff w i = false)

def exclude (rows : List W) (keys : List I) (diff : W → I → Bool) :=
  product (fun w => pick keys (diff w)) rows

private theorem apart (keys : List I) (k p : Belief I) :
    (∃ i ∈ keys, k i = true ∧ p i = true) ↔
       ¬ (∀ i ∈ keys, k i = true → p i = false) := by
  constructor
  · rintro ⟨i,m,h,v⟩ f
    exact Bool.noConfusion ((f i m h).symm.trans v)
  · induction keys with
    | nil => exact fun h => False.elim (h (fun _ m => by cases m))
    | cons x xs ih =>
      intro h
      by_cases ok : k x = true ∧ p x = true
      · exact ⟨x,.head _,ok⟩
      · have tail : ¬ (∀ i ∈ xs, k i = true → p i = false) := by
          intro t
          apply h
          intro i m z
          cases m with
          | head => exact Bool.eq_false_iff.mpr (fun f => ok ⟨z,f⟩)
          | tail _ m => exact t i m z
        obtain ⟨i,m,e⟩ := ih tail
        exact ⟨i,.tail _ m,e⟩

theorem sufficient (rows : List W) (keys : List I) (diff : W → I → Bool) (k : Belief I) :
    Blocks (exclude rows keys diff) k ↔ fixed rows keys diff k := by
  unfold exclude fixed
  apply (obligations _ _ _).trans
  exact ⟨fun h w m => (apart _ _ _).mp ((singleton _ _ _).mp (h w m)),
         fun h w m => (singleton _ _ _).mpr ((apart _ _ _).mpr (h w m))⟩

def outside (k : Belief I) := fun i => !(k i)

def disjoint (xs : List I) (k : Belief I) :=
  ∀ i ∈ xs, k i = false

theorem complementary (xs : List I) (k : Belief I) :
    disjoint xs k ↔ Inside xs (outside k) := by
  constructor
  · intro h i m
    unfold outside
    rw [h i m]
    rfl
  · intro h i m
    have yes := h i m
    unfold outside at yes
    cases t : k i with
    | false => rfl
    | true => rw [t] at yes; cases yes

-- No implicit infinitary choice. Use a finite edge inventory.
def dual (edges : List (List I)) : Family I :=
  product (fun edge => pick edge (fun _ => true)) edges

def listFamily (edges : List (List I)) : Family I := fun xs => xs ∈ edges

private theorem some (edges : List (List I)) (k : Belief I) :
    (∃ e ∈ edges, disjoint e k) ↔
      ¬ (∀ e ∈ edges, ¬ disjoint e k) := by
  constructor
  · rintro ⟨e,m,h⟩ f
    exact f e m h
  · intro h
    induction edges with
    | nil => exact False.elim (h (fun _ m => by cases m))
    | cons a as ih =>
      have decide : (disjoint a k) ∨ ¬ disjoint a k := by
        clear h ih
        induction a with
        | nil => exact .inl (fun _ m => by cases m)
        | cons x xs t =>
          cases v : k x with
          | true => exact .inr (fun f => Bool.noConfusion ((f x (.head _)).symm.trans v))
          | false =>
            cases t with
            | inr n => exact .inr (fun f => n (fun i m => f i (.tail _ m)))
            | inl t =>
              left
              intro i m
              cases m with
              | head => exact v
              | tail _ m => exact t i m
      cases decide with
      | inl d => exact ⟨a,.head _,d⟩
      | inr d =>
        have rest : ¬ (∀ e ∈ as, ¬ disjoint e k) := by
          intro t
          apply h
          intro e m
          cases m with
          | head => exact d
          | tail _ m => exact t e m
        obtain ⟨e,m,f⟩ := ih rest
        exact ⟨e,.tail _ m,f⟩

theorem transversal (edges : List (List I)) (k : Belief I) :
    Blocks (dual edges) k ↔ ∀ e ∈ edges, ¬ disjoint e k := by
  unfold dual
  apply (obligations _ _ _).trans
  constructor
  · intro h e m t
    obtain ⟨i,u,v,_⟩ := (singleton _ _ _).mp (h e m)
    exact Bool.noConfusion ((t i u).symm.trans v)
  · intro h e m
    apply (singleton _ _ _).mpr
    obtain ⟨i,u,_,v⟩ := (apart e (fun _ => true) k).mpr (fun d => h e m (fun i r => d i r rfl))
    exact ⟨i,u,v,rfl⟩

theorem converse (edges : List (List I)) (k : Belief I) :
    Blocks (listFamily edges) (outside k) ↔ ¬ Blocks (dual edges) k := by
  apply Iff.trans _ (not_congr (transversal edges k)).symm
  apply Iff.trans _ (some edges k)
  exact ⟨fun ⟨e,m,d⟩ => ⟨e,m,(complementary _ _).mpr d⟩,
         fun ⟨e,m,d⟩ => ⟨e,m,(complementary _ _).mp d⟩⟩

#print axioms sufficient
#print axioms complementary
#print axioms transversal
#print axioms converse

end Lion.Conflict.Disclose
