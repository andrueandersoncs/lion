import Local

/- GF.RANK. The producer carries a time of last change on each denial.
The checker need not know how the producer chose those times. -/
namespace Lion.Rank.Produce
open Lion.Rank.Local

variable {A B : Type} {d n k : Nat} {f g : B → Nat} {x : B}

-- Direct comparisons avoid transferring principles about equality of
-- propositions into arithmetic facts about the verifier's charges.
private theorem minRight {a b : Nat} (h : b ≤ a) : min a b = b := by
  rw [Nat.min_def]
  split
  · exact Nat.le_antisymm (by assumption) h
  · rfl

private theorem maxLeft {a b : Nat} (h : b ≤ a) : max a b = a := by
  rw [Nat.max_def]
  split
  · exact Nat.le_antisymm h (by assumption)
  · rfl

private theorem minLo (a b : Nat) : min a b ≤ a := by
  cases Nat.le_total a b with
  | inl h => exact Nat.le_of_eq (Nat.min_eq_left h)
  | inr h => rw [minRight h]; exact h
private theorem minHi (a b : Nat) : min a b ≤ b := by
  cases Nat.le_total a b with
  | inl h => rw [Nat.min_eq_left h]; exact h
  | inr h => exact Nat.le_of_eq (minRight h)
private theorem maxLo (a b : Nat) : a ≤ max a b := by
  cases Nat.le_total a b with
  | inl h => rw [Nat.max_eq_right h]; exact h
  | inr h => exact Nat.le_of_eq (maxLeft h).symm
private theorem maxHi (a b : Nat) : b ≤ max a b := by
  cases Nat.le_total a b with
  | inl h => exact Nat.le_of_eq (Nat.max_eq_right h).symm
  | inr h => rw [maxLeft h]; exact h

private theorem minBound {a b c : Nat} (h : c ≤ a ∧ c ≤ b) : c ≤ min a b := by
  rw [Nat.min_def]; split
  · exact h.1
  · exact h.2
private theorem maxBound {a b c : Nat} (h : a ≤ c) (u : b ≤ c) : max a b ≤ c := by
  rw [Nat.max_def]; split
  · exact u
  · exact h

private theorem cancelL {a b c : Nat} (h : a+b ≤ a+c) : b ≤ c :=
  Nat.le_of_not_gt fun g => Nat.not_le.mpr (Nat.add_lt_add_left g a) h
private theorem cancelR {a b c : Nat} (h : b+a ≤ c+a) : b ≤ c :=
  Nat.le_of_not_gt fun g => Nat.not_le.mpr (Nat.add_lt_add_right g a) h

def low (f : B → Nat) (top : Nat) : List B → Nat
  | [] => top
  | y :: ys => min (f y) (low f top ys)

def high (f : B → Nat) : List B → Nat
  | [] => 0
  | y :: ys => max (f y) (high f ys)

theorem lower (b : List B) (below : d < n) :
    low f n b ≤ d ↔ ∃ y ∈ b, f y ≤ d := by
  induction b with
  | nil =>
    constructor
    · exact fun h => False.elim (Nat.not_le.mpr below h)
    · rintro ⟨_,h,_⟩; cases h
  | cons y ys ih =>
    change min (f y) (low f n ys) ≤ d ↔ _
    constructor
    · intro h
      cases Nat.le_total (f y) (low f n ys) with
      | inl le => rw [Nat.min_eq_left le] at h; exact ⟨y,.head _,h⟩
      | inr le =>
        rw [minRight le] at h
        obtain ⟨z,hz,v⟩ := ih.mp h
        exact ⟨z,.tail _ hz,v⟩
    · rintro ⟨z,hz,v⟩
      cases hz with
      | head => exact Nat.le_trans (minLo _ _) v
      | tail _ h => exact Nat.le_trans (minHi _ _) (ih.mpr ⟨z,h,v⟩)

theorem upper (b : List B) : high f b ≤ d ↔ ∀ y ∈ b, f y ≤ d := by
  induction b with
  | nil => exact ⟨fun _ _ h => (by cases h), fun _ => Nat.zero_le _⟩
  | cons y ys ih =>
    rw [high]
    constructor
    · intro h z hz
      cases hz with
      | head => exact Nat.le_trans (maxLo _ _) h
      | tail _ hm => exact ih.mp (Nat.le_trans (maxHi _ _) h) _ hm
    · intro h
      exact maxBound (h _ (.head _)) (ih.mpr fun _ hm => h _ (.tail _ hm))

theorem ceiling (b : List B) (cap : Nat) : low f cap b ≤ cap := by
  induction b with
  | nil => exact Nat.le_refl _
  | cons a as ih => exact Nat.le_trans (minHi _ _) ih

theorem atLeast (b : List B) (x : B) (mem : x ∈ b) : low f n b ≤ f x := by
  induction mem with
  | head => exact minLo _ _
  | tail _ _ ih => exact Nat.le_trans (minHi _ _) ih

theorem attained (b : List B) (positive : 0 < high f b) :
    ∃ z ∈ b, high f b ≤ f z := by
  induction b with
  | nil => cases positive
  | cons a as ih =>
    rw [high] at positive ⊢
    cases Nat.le_total (high f as) (f a) with
    | inl le => rw [maxLeft le]; exact ⟨_,.head _,Nat.le_refl _⟩
    | inr le =>
      rw [Nat.max_eq_right le] at positive ⊢
      obtain ⟨z,h,m⟩ := ih positive
      exact ⟨z,.tail _ h,m⟩

theorem lowMap (h : ∀ z, f z ≤ g z) (n : Nat) (b : List B) : low f n b ≤ low g n b := by
  induction b with
  | nil => exact Nat.le_refl _
  | cons a as ih =>
    rw [low,low]
    exact minBound ⟨Nat.le_trans (minLo _ _) (h a),Nat.le_trans (minHi _ _) ih⟩

theorem highMap (h : ∀ z, f z ≤ g z) (b : List B) : high f b ≤ high g b := by
  apply (upper _).mpr
  exact fun z hz => Nat.le_trans (h z) ((upper b).mp (Nat.le_refl _) z hz)

def yes (r : Rules A) (n : Nat) (t : Table A) (a : A) :=
  low (fun c => high (cost t) c + 1) (n + 1) (r a)

def no (r : Rules A) (n : Nat) (t : Table A) (a : A) :=
  high (low (opposite t) (n+1)) (r a)

def next (r : Rules A) (n k : Nat) (t : Table A) : Table A :=
  ⟨yes r n t,no r n t,fun a => if no r n t a = t.N a then t.height a else k+1⟩

def seq (r : Rules A) (n : Nat) : Nat → Table A
  | 0 => ⟨fun _ => 0, fun _ => 0, fun _ => 0⟩
  | k+1 => next r n k (seq r n k)

variable {r : Rules A} {t u : Table A}

def Below (t u : Table A) := ∀ a, t.P a ≤ u.P a ∧ t.N a ≤ u.N a

theorem opUp (h : Below t u) (l : Lit A) : opposite t l ≤ opposite u l := by
  cases l with
  | pos a => exact (h a).2
  | neg a => exact (h a).1

theorem stepUp (h : Below t u) (r : Rules A) (n k j : Nat) :
    Below (next r n k t) (next r n j u) := by
  have h' (l : Lit A) : cost t l ≤ cost u l := by
    cases l with
    | pos a => exact (h a).1
    | neg a => exact (h a).2
  exact fun _ => ⟨lowMap (fun c => Nat.succ_le_succ (highMap h' c)) _ _,
    highMap (lowMap (opUp h) _) _⟩

theorem grows (r : Rules A) (n k : Nat) : Below (seq r n k) (seq r n (k+1)) := by
  induction k with
  | zero => exact fun _ => ⟨Nat.zero_le _, Nat.zero_le _⟩
  | succ k ih => exact stepUp ih r n k (k+1)

def Supported (r : Rules A) (t : Table A) :=
  ∀ a, 0 < t.N a → ∃ b ∈ r a, ∀ l ∈ b, t.N a ≤ opposite t l ∧ descends t a l

theorem clock (r : Rules A) (n k : Nat) (a : A) : (seq r n k).height a ≤ k := by
  induction k with
  | zero => exact Nat.le_refl _
  | succ k ih =>
    rw [seq,next]
    dsimp
    split
    · exact Nat.le_succ_of_le ih
    · exact Nat.le_refl _

private theorem keep (uT : u = next r n k t) (a : A) (eq : t.N a = u.N a) :
    u.height a = t.height a := by
  rw [uT] at eq ⊢
  exact if_pos eq.symm

private theorem tick (uT : u = next r n k t) (a : A) (lt : t.N a < u.N a) :
    u.height a = k+1 := by
  rw [uT] at lt ⊢
  exact if_neg (Nat.ne_of_gt lt)

theorem progress (h : Below t u) (uT : u = next r n k t) (earlier : Supported r t)
    (limit : ∀ a, t.height a ≤ k) : Supported r u := by
  intro a pos
  cases Nat.eq_or_lt_of_le (h a).2 with
  | inl eq =>
    obtain ⟨b,member,ok⟩ := earlier a (eq.symm ▸ pos)
    refine ⟨b,member,?_⟩
    intro l hl
    obtain ⟨lb,desc⟩ := ok l hl
    refine ⟨Nat.le_trans (Nat.le_of_eq eq.symm) (Nat.le_trans lb (opUp h l)),?_⟩
    cases l with
    | neg _ => exact True.intro
    | pos c =>
      intro same
      have stable := Nat.le_antisymm (h c).2 (Nat.le_trans (Nat.le_of_eq (same.trans eq.symm)) lb)
      rw [keep uT c stable,keep uT a eq]
      exact desc (stable.trans (same.trans eq.symm))
  | inr lt =>
    have value : u.N a = high (low (opposite t) (n+1)) (r a) := by rw [uT]; rfl
    obtain ⟨b,member,ok⟩ := attained _ (value ▸ pos : 0 < high (low (opposite t) (n+1)) (r a))
    refine ⟨b,member,?_⟩
    intro l hl
    have lb : u.N a ≤ opposite t l := Nat.le_trans (Nat.le_of_eq value)
      (Nat.le_trans ok (atLeast _ _ hl))
    refine ⟨Nat.le_trans lb (opUp h l),?_⟩
    cases l with
    | neg _ => exact True.intro
    | pos c =>
      intro same
      have stable := Nat.le_antisymm (h c).2 (Nat.le_trans (Nat.le_of_eq same) lb)
      rw [keep uT c stable,tick uT a lt]
      exact Nat.lt_succ_of_le (limit c)

theorem witness (r : Rules A) (n k : Nat) : Supported r (seq r n k) := by
  induction k with
  | zero => exact fun _ h => (by cases h)
  | succ k ih => exact progress (grows r n k) rfl ih (clock r n k)

def Flat (t u : Table A) := ∀ a, t.P a = u.P a ∧ t.N a = u.N a

theorem verified (ok : Supported r t) (stable : Flat t (next r n k t)) : Accept r n t := by
  have yp (a : A) : t.P a = yes r n t a := (stable a).1
  have nq (a : A) : t.N a = no r n t a := (stable a).2
  refine ⟨?_,?_,?_,?_,?_,ok⟩
  · intro a
    rw [yp a]
    exact ceiling _ _
  · intro a
    rw [nq a]
    exact (upper _).mpr fun _ _ => ceiling _ _
  · intro a
    apply Nat.lt_of_not_ge
    rw [yp a]
    intro le
    obtain ⟨_,_,h⟩ := (lower _ (Nat.succ_pos n)).mp le
    exact Nat.not_succ_le_zero _ h
  · intro a d hd
    rw [yp a,yes]
    apply Iff.trans (lower _ (Nat.succ_lt_succ hd))
    constructor
    · rintro ⟨b,mem,h⟩
      exact ⟨b,mem,(upper _).mp (Nat.le_of_succ_le_succ h)⟩
    · rintro ⟨b,mem,h⟩
      exact ⟨b,mem,Nat.succ_le_succ ((upper _).mpr h)⟩
  · intro a d hd
    rw [nq a,no]
    apply Iff.trans (upper _)
    exact ⟨fun h b mem => (lower b (Nat.lt_succ_of_le hd)).mp (h b mem),
      fun h b mem => (lower b (Nat.lt_succ_of_le hd)).mpr (h b mem)⟩

def weight (t : Table A) : List A → Nat
  | [] => 0
  | a :: as => (t.P a + t.N a) + weight t as

theorem bound (r : Rules A) (n k : Nat) (as : List A) :
    weight (seq r n k) as ≤ ((n+1)+(n+1))*as.length := by
  induction as with
  | nil => rw [List.length_nil,Nat.mul_zero]; exact Nat.le_refl _
  | cons a as ih =>
    rw [List.length_cons,Nat.mul_succ,Nat.add_comm,weight]
    apply Nat.add_le_add _ ih
    cases k with
    | zero => exact Nat.zero_le _
    | succ k => exact Nat.add_le_add (ceiling _ _) ((upper _).mpr fun _ _ => ceiling _ _)

theorem weighUp (h : Below t u) (as : List A) : weight t as ≤ weight u as := by
  induction as with
  | nil => exact Nat.le_refl _
  | cons a as ih => exact Nat.add_le_add (Nat.add_le_add (h a).1 (h a).2) ih

theorem same {as : List A} (h : Below t u) (eq : weight u as ≤ weight t as) :
    ∀ a ∈ as, t.P a = u.P a ∧ t.N a = u.N a := by
  induction as with
  | nil => exact fun _ h => (by cases h)
  | cons a as ih =>
    rw [weight,weight] at eq
    have one := Nat.add_le_add (h a).1 (h a).2
    have prev := Nat.le_trans (Nat.add_le_add_left (weighUp h as) (u.P a + u.N a)) eq
    have both := cancelR prev
    intro x hx
    cases hx with
    | head =>
      exact ⟨Nat.le_antisymm (h a).1
        (cancelR (Nat.le_trans (Nat.add_le_add_left (h a).2 _) both)),
        Nat.le_antisymm (h a).2
        (cancelL (Nat.le_trans (Nat.add_le_add_right (h a).1 _) both))⟩
    | tail _ mem =>
      exact ih (cancelL
        (Nat.le_trans (Nat.add_le_add_right one _) eq)) _ mem

theorem reaches (r : Rules A) (n : Nat) (as : List A) (full : ∀ a, a ∈ as) :
    ∃ k, k ≤ ((n+1)+(n+1))*as.length ∧ Flat (seq r n k) (seq r n (k+1)) := by
  let w (j : Nat) := weight (seq r n j) as
  have more (d : Nat) : (∃ k, k < d ∧ Flat (seq r n k) (seq r n (k+1))) ∨ d ≤ w d := by
    induction d with
    | zero => exact .inr (Nat.zero_le _)
    | succ d ih =>
      cases ih with
      | inl found =>
        obtain ⟨k,h,ok⟩ := found
        exact .inl ⟨k,Nat.lt_succ_of_lt h,ok⟩
      | inr lowerBound =>
        cases Nat.lt_or_ge (w d) (w (d+1)) with
        | inl gt => exact .inr (Nat.lt_of_le_of_lt lowerBound gt)
        | inr eq =>
          exact .inl ⟨d,Nat.lt_succ_self _,fun a => same (grows r n d) eq a (full a)⟩
  cases more (((n+1)+(n+1))*as.length+1) with
  | inl found =>
    obtain ⟨k,h,ok⟩ := found
    exact ⟨k,Nat.le_of_lt_succ h,ok⟩
  | inr tooLarge =>
    exact False.elim (Nat.not_succ_le_self _ (Nat.le_trans tooLarge (bound r n _ as)))

theorem complete (r : Rules A) (n : Nat) (as : List A) (full : ∀ a, a ∈ as) :
    ∃ k, k ≤ ((n+1)+(n+1))*as.length ∧ Accept r n (seq r n k) := by
  obtain ⟨k,h,s⟩ := reaches r n as full
  exact ⟨k,h,verified (k:=k) (witness r n k) s⟩

theorem exact (r : Rules A) (n : Nat) (as : List A) (full : ∀ a, a ∈ as) :
    ∃ k, Accept r n (seq r n k) ∧
      ∀ u, Accept r n u → Flat u (seq r n k) := by
  obtain ⟨k,_,h⟩ := complete r n as full
  exact ⟨k,h,fun _ h' => unique h' h⟩

#print axioms lower
#print axioms upper
#print axioms ceiling
#print axioms atLeast
#print axioms attained
#print axioms lowMap
#print axioms highMap
#print axioms opUp
#print axioms stepUp
#print axioms grows
#print axioms clock
#print axioms progress
#print axioms witness
#print axioms verified
#print axioms bound
#print axioms weighUp
#print axioms same
#print axioms reaches
#print axioms complete
#print axioms exact

end Lion.Rank.Produce
