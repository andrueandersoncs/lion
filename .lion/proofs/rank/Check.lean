import Local

/- GF.RANK. Boolean checker for the table after decoding literals and
   validating array shapes and natural numbers. No solver is consulted.
   The list of atoms supplies both the traversal and the cutoff n. -/
namespace Lion.Rank.Check

open Local

variable {A : Type}

def rangeOK (n : Nat) (t : Table A) (a : A) : Bool :=
  decide (1 ≤ t.P a) && (decide (t.P a ≤ n+1) && decide (t.N a ≤ n+1))

def earlier (t : Table A) (a : A) : Lit A → Bool
  | .neg _ => true
  | .pos c => decide (t.height c < t.height a)

def backed (t : Table A) (a : A) (l : Lit A) : Bool :=
  decide (opposite t l > t.N a) ||
    (decide (opposite t l = t.N a) && earlier t a l)

def posUpper (r : Rules A) (n : Nat) (t : Table A) (a : A) : Bool :=
  decide (t.P a = n+1) || (r a).any (fun b => b.all (fun l => decide (cost t l < t.P a)))

def posLower (r : Rules A) (t : Table A) (a : A) : Bool :=
  decide (t.P a = 1) || (r a).all (fun b => b.any (fun l => decide (cost t l ≥ t.P a - 1)))

def negUpper (r : Rules A) (n : Nat) (t : Table A) (a : A) : Bool :=
  decide (t.N a = n+1) || (r a).all (fun b => b.any (fun l => decide (opposite t l ≤ t.N a)))

def negLower (r : Rules A) (t : Table A) (a : A) : Bool :=
  decide (t.N a = 0) || (r a).any (fun b => b.all (backed t a))

def row (r : Rules A) (n : Nat) (t : Table A) (a : A) : Bool :=
  posUpper r n t a && (posLower r t a && (negUpper r n t a && negLower r t a))

def check (atoms : List A) (r : Rules A) (t : Table A) : Bool :=
  atoms.all (rangeOK atoms.length t) && atoms.all (row r atoms.length t)

-- Reflect list searches constructively, without propositional extensionality.
private theorem both {p q : Prop} {a b : Bool} (s : a = true ↔ p) (t : b = true ↔ q) :
    (a && b) = true ↔ p ∧ q := by
  have h : (a && b) = true ↔ a = true ∧ b = true := by
    cases a with
    | false => exact ⟨(fun x => nomatch x),fun x => x.left⟩
    | true => exact ⟨fun x => ⟨rfl,x⟩,fun x => x.right⟩
  exact h.trans ⟨fun z => ⟨s.mp z.1,t.mp z.2⟩,fun z => ⟨s.mpr z.1,t.mpr z.2⟩⟩

private theorem either {p q : Prop} {a b : Bool} (s : a = true ↔ p) (t : b = true ↔ q) :
    (a || b) = true ↔ p ∨ q := by
  have h : (a || b) = true ↔ a = true ∨ b = true := by
    cases a with
    | false => exact ⟨fun x => .inr x,fun x => x.elim (fun e => nomatch e) id⟩
    | true => exact ⟨fun _ => .inl rfl,fun _ => rfl⟩
  exact h.trans ⟨fun z => z.imp s.mp t.mp,fun z => z.imp s.mpr t.mpr⟩

private theorem test {p : Prop} [Decidable p] : decide p = true ↔ p :=
  ⟨of_decide_eq_true,decide_eq_true⟩

private theorem every {f : A → Bool} {p : A → Prop} (xs : List A)
    (h : ∀ a, f a = true ↔ p a) : xs.all f = true ↔ ∀ x ∈ xs, p x := by
  induction xs with
  | nil =>
    exact ⟨(fun _ _ z => nomatch z),fun _ => rfl⟩
  | cons a xs ih =>
    apply (both (h a) ih).trans
    constructor
    · intro ok x mem
      cases mem with
      | head => exact ok.1
      | tail _ m => exact ok.2 x m
    · exact fun ok => ⟨ok a (.head xs),fun x m => ok x (.tail a m)⟩

private theorem someOf {f : A → Bool} {p : A → Prop} (xs : List A)
    (h : ∀ a, f a = true ↔ p a) : xs.any f = true ↔ ∃ x ∈ xs, p x := by
  induction xs with
  | nil =>
    constructor
    · intro e; cases e
    · rintro ⟨x,m,_⟩; cases m
  | cons a xs ih =>
    apply (either (h a) ih).trans
    constructor
    · rintro (ha | ⟨x,m,hx⟩)
      · exact ⟨a,.head xs,ha⟩
      · exact ⟨x,.tail a m,hx⟩
    · rintro ⟨x,m,hx⟩
      cases m with
      | head => exact .inl hx
      | tail _ m => exact .inr ⟨x,m,hx⟩

variable {r : Rules A} {n : Nat} {t : Table A}

theorem backedIff (a : A) (l : Lit A) :
    backed t a l = true ↔ t.N a ≤ opposite t l ∧ descends t a l := by
  have tied (eq : opposite t l = t.N a) : earlier t a l = true ↔ descends t a l := by
    cases l with
    | neg => exact ⟨fun _ => trivial,fun _ => rfl⟩
    | pos => exact ⟨fun h _ => of_decide_eq_true h,fun h => decide_eq_true (h eq)⟩
  apply (either test (both test Iff.rfl)).trans
  constructor
  · rintro (gt | ⟨eq,h⟩)
    · refine ⟨Nat.le_of_lt gt,?_⟩
      cases l with
      | neg => trivial
      | pos => exact fun eq => False.elim (Nat.not_le.mpr gt (Nat.le_of_eq eq))
    · exact ⟨Nat.le_of_eq eq.symm,(tied eq).mp h⟩
  · rintro ⟨le,ok⟩
    cases Nat.lt_or_eq_of_le le with
    | inl lt => exact .inl lt
    | inr eq => exact .inr ⟨eq.symm,(tied eq.symm).mpr ok⟩

def Bounds (n : Nat) (t : Table A) (a : A) :=
  0 < t.P a ∧ t.P a ≤ n+1 ∧ t.N a ≤ n+1

def LocalRow (r : Rules A) (n : Nat) (t : Table A) (a : A) :=
  (t.P a = n+1 ∨ ∃ b ∈ r a, ∀ l ∈ b, cost t l < t.P a) ∧
  (t.P a = 1 ∨ ∀ b ∈ r a, ∃ l ∈ b, t.P a - 1 ≤ cost t l) ∧
  (t.N a = n+1 ∨ ∀ b ∈ r a, ∃ l ∈ b, opposite t l ≤ t.N a) ∧
  (t.N a = 0 ∨ ∃ b ∈ r a, ∀ l ∈ b, t.N a ≤ opposite t l ∧ descends t a l)

theorem rangeIff (a : A) : rangeOK n t a = true ↔ Bounds n t a :=
  both test (both test test)

theorem rowIff (a : A) : row r n t a = true ↔ LocalRow r n t a :=
  both (either test (someOf (r a) (fun b => every b (fun _ => test))))
    (both (either test (every (r a) (fun b => someOf b (fun _ => test))))
      (both (either test (every (r a) (fun b => someOf b (fun _ => test))))
        (either test (someOf (r a) (fun b => every b (backedIff a))))))

private theorem pred {p : Nat} (hp : 0 < p) : p - 1 + 1 = p := by
  cases p with
  | zero => exact False.elim (Nat.not_lt_zero _ hp)
  | succ => rfl

-- The upper and lower cutoffs squeeze each threshold from both sides.
theorem fromRows (bounds : ∀ a, Bounds n t a) (rows : ∀ a, LocalRow r n t a) :
    Accept r n t := by
  have support (a : A) (pos : 0 < t.N a) :
      ∃ b ∈ r a, ∀ l ∈ b, t.N a ≤ opposite t l ∧ descends t a l := by
    cases (rows a).2.2.2 with
    | inl h => exact False.elim (Nat.not_le.mpr pos (Nat.le_of_eq h))
    | inr h => exact h
  refine ⟨fun a => (bounds a).2.1,fun a => (bounds a).2.2,fun a => (bounds a).1,
    ?_,?_,support⟩
  · intro a d hd
    constructor
    · intro le
      rcases (rows a).1 with top | ⟨b,m,lt⟩
      · rw [top] at le
        exact False.elim (Nat.not_le.mpr hd (Nat.le_of_succ_le_succ le))
      · exact ⟨b,m,fun l h => Nat.le_of_lt_succ (Nat.lt_of_lt_of_le (lt l h) le)⟩
    · rintro ⟨b,m,ok⟩
      cases (rows a).2.1 with
      | inl one => rw [one]; exact Nat.succ_le_succ (Nat.zero_le _)
      | inr hard =>
        obtain ⟨l,h,ge⟩ := hard b m
        have le := Nat.succ_le_succ (Nat.le_trans ge (ok l h))
        exact Nat.le_trans (Nat.le_of_eq (pred (bounds a).1).symm) le
  · intro a d hd
    constructor
    · intro le b m
      cases (rows a).2.2.1 with
      | inl top =>
        rw [top] at le
        exact False.elim (Nat.not_lt.mpr hd le)
      | inr hard =>
        obtain ⟨l,h,cheap⟩ := hard b m
        exact ⟨l,h,Nat.le_trans cheap le⟩
    · intro blocked
      apply Nat.le_of_not_gt
      intro gt
      obtain ⟨b,m,bc⟩ := support a (Nat.lt_of_le_of_lt (Nat.zero_le d) gt)
      obtain ⟨l,h,cheap⟩ := blocked b m
      exact Nat.not_le.mpr gt (Nat.le_trans (bc l h).1 cheap)

-- Construct a costly premise, without using classical quantifier duality.
private theorem expensive (b : List (Lit A)) (k : Nat)
    (bad : ¬ ∀ l ∈ b, cost t l < k) : ∃ l ∈ b, k ≤ cost t l := by
  induction b with
  | nil => exact False.elim (bad (fun _ m => nomatch m))
  | cons l b ih =>
    cases Nat.lt_or_ge (cost t l) k with
    | inr ge => exact ⟨l,.head b,ge⟩
    | inl lt =>
      have badTail : ¬ ∀ x ∈ b, cost t x < k := by
        intro tail
        apply bad
        intro x m
        cases m with
        | head => exact lt
        | tail _ h => exact tail x h
      obtain ⟨x,m,ge⟩ := ih badTail
      exact ⟨x,.tail l m,ge⟩

private theorem lower (a : A) (p : Nat) (start : 0 < p) (cap : p ≤ n+1)
    (small : ∀ d, d < n → (∃ b ∈ r a, ∀ l ∈ b, cost t l ≤ d) → p ≤ d+1) :
    p = 1 ∨ ∀ b ∈ r a, ∃ l ∈ b, p - 1 ≤ cost t l := by
  cases p with
  | zero => exact False.elim (Nat.not_lt_zero _ start)
  | succ j =>
    cases j with
    | zero => exact .inl rfl
    | succ d =>
      right
      intro b m
      apply expensive
      intro lt
      have le := small d (Nat.le_of_succ_le_succ cap)
        ⟨b,m,fun l h => Nat.le_of_lt_succ (lt l h)⟩
      exact Nat.not_le.mpr (Nat.lt_succ_self _) le

theorem toRow (ok : Accept r n t) (a : A) : LocalRow r n t a := by
  refine ⟨?_,lower a _ (ok.start a) (ok.capP a) (fun d hd => (ok.positive a d hd).mpr),
    ?_,?_⟩
  · cases Nat.lt_or_eq_of_le (ok.capP a) with
    | inr eq => exact .inl eq
    | inl lt =>
      right
      have e := pred (ok.start a)
      have hd : t.P a - 1 < n := Nat.le_trans (Nat.le_of_eq e) (Nat.le_of_lt_succ lt)
      obtain ⟨b,m,cheap⟩ := (ok.positive a _ hd).mp (Nat.le_of_eq e.symm)
      exact ⟨b,m,fun l h => Nat.lt_of_lt_of_le (Nat.lt_succ_of_le (cheap l h)) (Nat.le_of_eq e)⟩
  · cases Nat.lt_or_eq_of_le (ok.capN a) with
    | inr eq => exact .inl eq
    | inl lt => exact .inr ((ok.negative a _ (Nat.le_of_lt_succ lt)).mp (Nat.le_refl _))
  · cases Nat.eq_zero_or_pos (t.N a) with
    | inl eq => exact .inl eq
    | inr gt => exact .inr (ok.support a gt)

theorem checkIff (atoms : List A) (complete : ∀ a, a ∈ atoms) :
    check atoms r t = true ↔ Accept r atoms.length t := by
  apply (both (every atoms rangeIff) (every atoms rowIff)).trans
  constructor
  · rintro ⟨bounds,rows⟩
    exact fromRows (fun a => bounds a (complete a)) (fun a => rows a (complete a))
  · exact fun ok => ⟨fun a _ => ⟨ok.start a,ok.capP a,ok.capN a⟩,fun a _ => toRow ok a⟩

theorem checkedUnique (atoms : List A) (complete : ∀ a, a ∈ atoms)
    {u : Table A} (s : check atoms r t) (v : check atoms r u) (a : A) :
    t.P a = u.P a ∧ t.N a = u.N a :=
  unique ((checkIff atoms complete).mp s) ((checkIff atoms complete).mp v) a

#print axioms backedIff
#print axioms rangeIff
#print axioms rowIff
#print axioms fromRows
#print axioms toRow
#print axioms checkIff
#print axioms checkedUnique

end Lion.Rank.Check
