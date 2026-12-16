import Std

namespace Lion.Choices

/- One group indexes configurations and allowed changes. Apply changes
   on the right. Output may be an entire record of observations. -/
structure Edits (G : Type) where
  id : G
  mul : G → G → G
  inv : G → G
  left : ∀ x, mul id x = x
  right : ∀ x, mul x id = x
  assoc : ∀ x y z, mul (mul x y) z = mul x (mul y z)
  undo : ∀ x, mul (inv x) x = id
  redo : ∀ x, mul x (inv x) = id

variable {G O V S I : Type}

namespace Edits
variable (g : Edits G) (f : G → O)

def history (x : G) : List G → G
  | [] => x
  | d :: ds => history (g.mul x d) ds

def Future (x y : G) := ∀ d, f (g.mul x d) = f (g.mul y d)

def Period (p : G) := ∀ z, f (g.mul p z) = f z

-- For xor, the difference is y xor x. For noncommutative groups the
-- order matters. The group of periods acts on the left.
def difference (x y : G) := g.mul y (g.inv x)

theorem period (x y : G) : g.Future f x y ↔ g.Period f (g.difference x y) := by
  constructor
  · intro h z
    have a := h (g.mul (g.inv x) z)
    rw [← g.assoc, g.redo, g.left, ← g.assoc] at a
    exact a.symm
  · intro h d
    have a := h (g.mul x d)
    unfold difference at a
    rw [g.assoc, ← g.assoc (g.inv x), g.undo, g.left] at a
    exact a.symm

theorem subgroup (p q : G) (hp : g.Period f p) (hq : g.Period f q) :
    g.Period f g.id ∧ g.Period f (g.mul p q) ∧ g.Period f (g.inv p) := by
  refine ⟨?_,?_,?_⟩
  · intro z; rw [g.left]
  · intro z; rw [g.assoc, hp, hq]
  · intro z
    have a := hp (g.mul (g.inv p) z)
    rw [← g.assoc, g.redo, g.left] at a
    exact a.symm

theorem read (x y : G) (h : g.Future f x y) : f x = f y := by
  have a := h g.id
  rw [g.right,g.right] at a
  exact a

theorem update (x y d : G) (h : g.Future f x y) :
    g.Future f (g.mul x d) (g.mul y d) := by
  intro z
  rw [g.assoc,g.assoc]
  exact h _

theorem sequences (x y : G) :
    g.Future f x y ↔ ∀ ds, f (g.history x ds) = f (g.history y ds) := by
  constructor
  · intro h ds
    induction ds generalizing x y with
    | nil => exact g.read f x y h
    | cons d ds ih => exact ih _ _ (g.update f x y d h)
  · exact fun h d => h [d]

-- Equal observation partitions suffice, including a lossless recoding
-- of outputs. The two presentations must support the same edits.
theorem presentation (other : G → V)
    (eq : ∀ x y, f x = f y ↔ other x = other y) (x y : G) :
    g.Future f x y ↔ g.Future other x y :=
  ⟨fun h d => (eq _ _).mp (h d),fun h d => (eq _ _).mpr (h d)⟩

end Edits

/- A store may use any representation, with no linearity or group law.
   The only live information passed to a subsequent edit is its state. -/
structure Machine (G O S : Type) where
  encode : G → S
  step : S → G → S
  see : S → O

namespace Machine
variable (m : Machine G O S) (g : Edits G) (f : G → O)

def run (s : S) : List G → S
  | [] => s
  | d :: ds => run (m.step s d) ds

def Correct := ∀ x ds, m.see (m.run (m.encode x) ds) = f (g.history x ds)

def Indistinguishable (s t : S) :=
  ∀ ds, m.see (m.run s ds) = m.see (m.run t ds)

theorem intrinsic (h : m.Correct g f) (x y : G) :
    m.Indistinguishable (m.encode x) (m.encode y) ↔ g.Future f x y := by
  apply Iff.trans _ (g.sequences f x y).symm
  exact ⟨fun e ds => ((h x ds).symm.trans (e ds)).trans (h y ds),
    fun e ds => ((h x ds).trans (e ds)).trans (h y ds).symm⟩

theorem separates (h : m.Correct g f) (x y : G) (same : m.encode x = m.encode y) :
    g.Future f x y :=
  (m.intrinsic g f h x y).mp (fun ds => by rw [same])

theorem injection (h : m.Correct g f) (r : I → G)
    (apart : ∀ i j, g.Future f (r i) (r j) → i = j) :
    ∀ i j, m.encode (r i) = m.encode (r j) → i = j :=
  fun i j same => apart i j (m.separates g f h _ _ same)

private theorem removeOne (s : S) (states : List S) (mem : s ∈ states) :
    ∃ rest : List S, states.length = rest.length + 1 ∧
      ∀ t ∈ states, t ≠ s → t ∈ rest := by
  induction mem with
  | head tail =>
    refine ⟨tail,rfl,?_⟩
    intro t i ne
    cases i with
    | head => exact False.elim (ne rfl)
    | tail _ h => exact h
  | tail a _ ih =>
    obtain ⟨rest,len,has⟩ := ih
    refine ⟨a :: rest,congrArg Nat.succ len,?_⟩
    intro t i ne
    cases i with
    | head => exact .head _
    | tail _ h => exact .tail _ (has _ h ne)

-- No equality test on the state type, no assumption of canonical encoding.
theorem capacity (h : m.Correct g f) (reps : List G)
    (apart : reps.Pairwise (fun x y => ¬g.Future f x y))
    (states : List S) (all : ∀ x ∈ reps, m.encode x ∈ states) :
    reps.length ≤ states.length := by
  induction apart generalizing states with
  | nil => exact Nat.zero_le _
  | cons diff _ ih =>
    obtain ⟨rest,len,has⟩ := removeOne _ _ (all _ (.head _))
    rw [len]
    apply Nat.succ_le_succ
    apply ih rest
    intro y i
    exact has _ (all y (.tail _ i))
      (fun e => diff y i (m.separates g f h _ y e.symm))

theorem bits (h : m.Correct g f) (reps : List G)
    (apart : reps.Pairwise (fun x y => ¬g.Future f x y))
    (states : List S) (all : ∀ x ∈ reps, m.encode x ∈ states)
    (k : Nat) (budget : states.length ≤ 2 ^ k) : reps.length ≤ 2 ^ k :=
  Nat.le_trans (m.capacity g f h reps apart states all) budget

end Machine

namespace Edits
variable (g : Edits G) (f : G → O)

-- Exact representation for any output and group, read extensionally.
def futures : Machine G O (G → O) where
  encode x d := f (g.mul x d)
  step s d := fun z => s (g.mul d z)
  see s := s g.id

theorem futureAction (s : G → O) (x : G) (rep : ∀ z, s z = f (g.mul x z))
    (ds : List G) (d : G) :
    (g.futures f).run s ds d = f (g.mul (g.history x ds) d) := by
  induction ds generalizing s x with
  | nil => exact rep d
  | cons e ds ih =>
    apply ih ((g.futures f).step s e) (g.mul x e)
    intro z
    rw [g.assoc]
    exact rep _

theorem futureCorrect : (g.futures f).Correct g f := by
  intro x ds
  have h := g.futureAction f ((g.futures f).encode x) x (fun _ => rfl) ds g.id
  rw [g.right] at h
  exact h

-- A finite implementation stores just one representative per class.
-- The classifier may be supplied, or computed from a complete list.
def check [DecidableEq O] (edits : List G) (x y : G) : Bool :=
  edits.all (fun d => decide (f (g.mul x d) = f (g.mul y d)))

theorem checked [DecidableEq O] (edits : List G) (complete : ∀ d, d ∈ edits) (x y : G) :
    g.check f edits x y = true ↔ g.Future f x y := by
  have aux (ds : List G) : g.check f ds x y = true ↔
      ∀ d ∈ ds, f (g.mul x d) = f (g.mul y d) := by
    induction ds with
    | nil => exact ⟨fun _ _ i => (by cases i),fun _ => rfl⟩
    | cons e ds ih =>
      unfold check
      rw [List.all_cons]
      constructor
      · intro h d m
        cases b : decide (f (g.mul x e) = f (g.mul y e)) with
        | false => rw [b] at h; cases h
        | true =>
          rw [b] at h
          cases m with
          | head => exact of_decide_eq_true b
          | tail _ i => exact ih.mp h d i
      · intro h
        rw [decide_eq_true (h e (.head _))]
        exact ih.mpr (fun d i => h d (.tail _ i))
  exact ⟨fun h d => (aux edits).mp h d (complete d),
    fun h => (aux edits).mpr (fun d _ => h d)⟩

def Apart (rs : List G) := rs.Pairwise (fun x y => ¬g.Future f x y)
def Covers (rs : List G) := ∀ x, ∃ y ∈ rs, g.Future f x y

variable (same : G → G → Bool) (sound : ∀ x y, same x y = true ↔ g.Future f x y)

def reduce : List G → List G
  | [] => []
  | x :: xs =>
    let rs := reduce xs
    if rs.any (same x) then rs else x :: rs

def choose (x : G) : List G → G
  | [] => x
  | r :: rs => if same x r then r else choose x rs

def compact (rs : List G) : Machine G O G where
  encode x := choose same x rs
  step s d := choose same (g.mul s d) rs
  see := f

private theorem anyTrue (rs : List G) (p : G → Bool) :
    rs.any p = true ↔ ∃ y ∈ rs, p y = true := by
  induction rs with
  | nil => exact ⟨fun h => Bool.noConfusion h, fun ⟨_,i,_⟩ => by cases i⟩
  | cons r rs ih =>
    rw [List.any_cons]
    cases b : p r with
    | true => exact ⟨fun _ => ⟨r,.head _,b⟩,fun _ => rfl⟩
    | false =>
      constructor
      · intro h
        obtain ⟨y,i,ok⟩ := ih.mp h
        exact ⟨y,.tail _ i,ok⟩
      · rintro ⟨y,m,ok⟩
        cases m with
        | head => rw [b] at ok; cases ok
        | tail _ i => exact ih.mpr ⟨y,i,ok⟩

private theorem unique (rs : List G) (apart : g.Apart f rs) (x y : G)
    (a : x ∈ rs) (b : y ∈ rs) (eq : g.Future f x y) : x = y := by
  induction apart with
  | nil => cases a
  | cons diff _ ih =>
    cases a with
    | head =>
      cases b with
      | head => rfl
      | tail _ m => exact False.elim (diff y m eq)
    | tail _ i =>
      cases b with
      | head => exact False.elim (diff x i (fun d => (eq d).symm))
      | tail _ m => exact ih i m

include sound

theorem representatives (xs : List G) (all : ∀ x, x ∈ xs) :
    g.Apart f (reduce same xs) ∧ g.Covers f (reduce same xs) := by
  have aux (ys : List G) : g.Apart f (reduce same ys) ∧
      ∀ x ∈ ys, ∃ y ∈ reduce same ys, g.Future f x y := by
    induction ys with
    | nil => exact ⟨.nil,fun _ m => by cases m⟩
    | cons z ys ih =>
      by_cases hit : (reduce same ys).any (same z) = true
      · have e : reduce same (z :: ys) = reduce same ys := if_pos hit
        rw [e]
        refine ⟨ih.1,?_⟩
        intro x m
        cases m with
        | head =>
          obtain ⟨y,i,h⟩ := (anyTrue _ _).mp hit
          exact ⟨y,i,(sound _ _).mp h⟩
        | tail _ i => exact ih.2 x i
      · have e : reduce same (z :: ys) = z :: reduce same ys := if_neg hit
        rw [e]
        refine ⟨.cons (fun y i h => hit ((anyTrue _ _).mpr
          ⟨y,i,(sound _ _).mpr h⟩)) ih.1,?_⟩
        intro x m
        cases m with
        | head => exact ⟨z,.head _,fun _ => rfl⟩
        | tail _ i =>
          obtain ⟨y,j,h⟩ := ih.2 x i
          exact ⟨y,.tail _ j,h⟩
  exact ⟨(aux xs).1,fun x => (aux xs).2 x (all x)⟩

theorem chosen (rs : List G) (x : G) (hit : ∃ y ∈ rs, g.Future f x y) :
    choose same x rs ∈ rs ∧ g.Future f x (choose same x rs) := by
  induction rs with
  | nil => obtain ⟨_,m,_⟩ := hit; cases m
  | cons r rs ih =>
    rw [choose]
    split
    · rename_i e
      exact ⟨.head _,(sound _ _).mp e⟩
    · rename_i ne
      obtain ⟨y,m,h⟩ := hit
      cases m with
      | head => exact False.elim (ne ((sound _ _).mpr h))
      | tail _ i =>
        obtain ⟨a,b⟩ := ih ⟨y,i,h⟩
        exact ⟨.tail _ a,b⟩

variable (rs : List G) (apart : g.Apart f rs) (cover : g.Covers f rs)
include apart cover

theorem sameCode (x y : G) : choose same x rs = choose same y rs ↔ g.Future f x y := by
  obtain ⟨i,h⟩ := g.chosen f same sound rs x (cover x)
  obtain ⟨j,k⟩ := g.chosen f same sound rs y (cover y)
  constructor
  · intro e
    rw [e] at h
    exact fun d => (h d).trans (k d).symm
  · intro eq
    exact g.unique f rs apart _ _ i j (fun d => ((h d).symm.trans (eq d)).trans (k d))

theorem transition (x d : G) :
    (g.compact f same rs).step (choose same x rs) d = choose same (g.mul x d) rs := by
  have h := (g.chosen f same sound rs x (cover x)).2
  exact (g.sameCode f same sound rs apart cover _ _).mpr
    (g.update f _ _ d (fun z => (h z).symm))

theorem execution (x : G) (ds : List G) :
    (g.compact f same rs).run (choose same x rs) ds = choose same (g.history x ds) rs := by
  induction ds generalizing x with
  | nil => rfl
  | cons d ds ih =>
    rw [Machine.run,g.transition f same sound rs apart cover]
    exact ih _

theorem correct : (g.compact f same rs).Correct g f := by
  intro x ds
  change f ((g.compact f same rs).run (choose same x rs) ds) = _
  rw [g.execution f same sound rs apart cover]
  exact (g.read f _ _ (g.chosen f same sound rs _ (cover _)).2).symm

theorem minimum (m : Machine G O S) (ok : m.Correct g f)
    (states : List S) (all : ∀ x, m.encode x ∈ states) :
    (g.compact f same rs).Correct g f ∧
    (∀ x ds, (g.compact f same rs).run (choose same x rs) ds ∈ rs) ∧
    rs.length ≤ states.length := by
  refine ⟨g.correct f same sound rs apart cover,?_,
    m.capacity g f ok rs apart states (fun x _ => all x)⟩
  intro x ds
  rw [g.execution f same sound rs apart cover]
  exact (g.chosen f same sound rs _ (cover _)).1

theorem equalSize (other : G → V) (eq : ∀ x y, f x = f y ↔ other x = other y)
    (ss : List G) (sep : g.Apart other ss) (all : g.Covers other ss) :
    rs.length = ss.length := by
  have diff : g.Apart f ss :=
    List.Pairwise.imp (fun h e => h ((g.presentation f other eq _ _).mp e)) sep
  have full : g.Covers f ss := by
    intro x
    obtain ⟨y,i,h⟩ := all x
    exact ⟨y,i,(g.presentation f other eq x y).mpr h⟩
  apply Nat.le_antisymm
  · exact (g.compact f same ss).capacity g f (g.correct f same sound ss diff full)
      rs apart ss (fun x _ => (g.chosen f same sound ss x (full x)).1)
  · exact (g.compact f same rs).capacity g f (g.correct f same sound rs apart cover)
      ss diff rs (fun x _ => (g.chosen f same sound rs x (cover x)).1)

omit sound apart cover in
theorem finite [DecidableEq O] (xs : List G) (all : ∀ x, x ∈ xs) :
    let test := g.check f xs
    let codes := reduce test xs
    (g.compact f test codes).Correct g f ∧
      (∀ x ds, (g.compact f test codes).run (choose test x codes) ds ∈ codes) ∧
      (∀ (m : Machine G O S), m.Correct g f → ∀ states : List S,
        (∀ x, m.encode x ∈ states) → codes.length ≤ states.length) := by
  have h := g.checked f xs all
  obtain ⟨sep,full⟩ := g.representatives f _ h xs all
  refine ⟨g.correct f _ h _ sep full,?_,?_⟩
  · intro x ds
    rw [g.execution f _ h _ sep full]
    exact (g.chosen f _ h _ _ (full _)).1
  · exact fun m ok states mem => m.capacity g f ok _ sep states (fun x _ => mem x)

end Edits

namespace Controls

abbrev Pair := Bool × Bool

def toggle : Edits Pair where
  id := (false,false)
  mul a b := (a.1 ^^ b.1,a.2 ^^ b.2)
  inv a := a
  left := by rintro ⟨x,y⟩; cases x <;> cases y <;> rfl
  right := by rintro ⟨x,y⟩; cases x <;> cases y <;> rfl
  assoc := by
    rintro ⟨a,b⟩ ⟨c,d⟩ ⟨e,f⟩
    cases a <;> cases b <;> cases c <;> cases d <;> cases e <;> cases f <;> rfl
  undo := by rintro ⟨x,y⟩; cases x <;> cases y <;> rfl
  redo := by rintro ⟨x,y⟩; cases x <;> cases y <;> rfl

def parity (x : Pair) := x.1 ^^ x.2

def axis (x : Pair) := x.1

def joint (x : Pair) := x.1 && x.2

def grid : List Pair := [(false,false),(true,false),(false,true),(true,true)]

def count (f : Pair → Bool) := (Edits.reduce (toggle.check f grid) grid).length

theorem complete : ∀ x, x ∈ grid := by
  rintro ⟨x,y⟩
  cases x <;> cases y
  · exact .head _
  · exact .tail _ (.tail _ (.head _))
  · exact .tail _ (.head _)
  · exact .tail _ (.tail _ (.tail _ (.head _)))

-- Two active coordinates can cancel. A projection has the same number
-- of states but its invisible changes are different.
theorem cancellation :
    ¬toggle.Period parity (true,false) ∧ ¬toggle.Period parity (false,true) ∧
    toggle.Period parity (true,true) ∧ toggle.Period axis (false,true) ∧
    ¬toggle.Period axis (true,true) := by
  refine ⟨fun h => Bool.noConfusion (h toggle.id),fun h => Bool.noConfusion (h toggle.id),
    ?_,?_,fun h => Bool.noConfusion (h toggle.id)⟩
  · rintro ⟨x,y⟩; cases x <;> cases y <;> rfl
  · rintro ⟨x,y⟩; cases x <;> cases y <;> rfl

theorem hidden :
    joint (false,false) = joint (true,false) ∧
    ¬toggle.Future joint (false,false) (true,false) :=
  ⟨rfl,fun h => Bool.noConfusion (h (false,true))⟩

theorem sizes : count parity = 2 ∧ count axis = 2 ∧ count joint = 4 := ⟨rfl,rfl,rfl⟩

end Controls

#print axioms Edits.period
#print axioms Edits.subgroup
#print axioms Edits.read
#print axioms Edits.update
#print axioms Edits.sequences
#print axioms Edits.presentation
#print axioms Machine.intrinsic
#print axioms Machine.separates
#print axioms Machine.injection
#print axioms Machine.capacity
#print axioms Machine.bits
#print axioms Edits.futureAction
#print axioms Edits.futureCorrect
#print axioms Edits.checked
#print axioms Edits.representatives
#print axioms Edits.chosen
#print axioms Edits.sameCode
#print axioms Edits.transition
#print axioms Edits.execution
#print axioms Edits.correct
#print axioms Edits.minimum
#print axioms Edits.equalSize
#print axioms Edits.finite
#print axioms Controls.complete
#print axioms Controls.cancellation
#print axioms Controls.hidden
#print axioms Controls.sizes

end Lion.Choices
