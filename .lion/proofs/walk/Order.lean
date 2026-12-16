import Std

/- GF.WALK. V is the universe visited by the first pass, including
   targets absent from the initial seed list. Edges are stable throughout.
   A completed flood must visit exactly the reachable unassigned vertices.
   No order is required of that flood within a single component. -/
namespace Lion.Walk

variable {V : Type} {E : V → V → Prop} {x y z : V}

inductive Path (E : V → V → Prop) : V → V → Prop where
  | here {x} : Path E x x
  | cons {x y z} : E x y → Path E y z → Path E x z

theorem Path.trans (a : Path E x y) (b : Path E y z) : Path E x z := by
  induction a with
  | here => exact b
  | cons e _ ih => exact .cons e (ih b)

def Together (E : V → V → Prop) (x y : V) := Path E x y ∧ Path E y x

-- Exactly the interface needed from the forward pass.
structure Order (E : V → V → Prop) (root : V → V) (finish : V → Nat) : Prop where
  member : ∀ x, Together E x (root x)
  classes : ∀ x y, root x = root y ↔ Together E x y
  last : ∀ x, finish x ≤ finish (root x)
  cross : ∀ x y, E x y → root x ≠ root y → finish (root y) < finish (root x)

variable {root : V → V} {finish enter : V → Nat}

theorem Order.stable (o : Order E root finish) (x : V) : root (root x) = root x :=
  ((o.classes x _).mpr (o.member x)).symm

-- Sufficient DFS invariants, assumed of timestamps on one common clock.
-- Every edge target has been opened by its source's close. An opening
-- inside a live interval belongs to that subtree and closes inside it.
-- Each chosen root is a member with earliest entry in its class.
structure DFS (E : V → V → Prop) (root : V → V) (enter finish : V → Nat) : Prop where
  valid : ∀ x, enter x < finish x
  opens : ∀ x y, enter x = enter y → x = y
  closes : ∀ x y, finish x = finish y → x = y
  examined : ∀ x y, E x y → enter y < finish x
  nested : ∀ x y, enter x ≤ enter y → enter y < finish x →
    Path E x y ∧ finish y ≤ finish x
  member : ∀ x, Together E x (root x)
  first : ∀ x y, Together E x y → enter (root x) ≤ enter y

namespace DFS
variable (d : DFS E root enter finish)
include d

theorem classes : root x = root y ↔ Together E x y := by
  obtain ⟨a,b⟩ := d.member x
  obtain ⟨c,e⟩ := d.member y
  constructor
  · intro same
    rw [same] at a b
    exact ⟨a.trans e, c.trans b⟩
  · rintro ⟨p,q⟩
    exact d.opens _ _ (Nat.le_antisymm
      (d.first x _ ⟨p.trans c, e.trans q⟩) (d.first y _ ⟨q.trans a, b.trans p⟩))

-- A path inside a component cannot escape the enclosing interval if
-- every vertex of that component first opened at or after its start.
private theorem enclosed (r : V) (p : Path E x y) (q : Path E y x)
    (starts : enter r ≤ enter (root x)) (ends : finish x ≤ finish r) :
    finish y ≤ finish r := by
  induction p with
  | here => exact ends
  | @cons a b _ edge tail ih =>
    have back := q.trans (.cons edge .here)
    have same := d.classes.mpr (show Together E a b from
      ⟨.cons edge .here, tail.trans q⟩)
    have opened := Nat.le_trans starts (d.first a b ⟨.cons edge .here, tail.trans q⟩)
    have nested := d.nested r b opened (Nat.lt_of_lt_of_le (d.examined a b edge) ends)
    exact ih back (same ▸ starts) nested.2

theorem last (x : V) : finish x ≤ finish (root x) := by
  have same := d.classes.mpr (d.member x)
  exact d.enclosed (root x) (d.member x).2 (d.member x).1
    (Nat.le_of_eq (congrArg enter same)) (Nat.le_refl _)

theorem cross (edge : E x y) (diff : root x ≠ root y) :
    finish (root y) < finish (root x) := by
  apply Nat.lt_of_le_of_ne _ (fun h => diff (d.closes _ _ h.symm))
  cases Nat.le_total (enter (root x)) (enter (root y)) with
  | inl order =>
    have opened := Nat.le_trans order (d.first y y ⟨.here,.here⟩)
    have nested := d.nested _ _ opened (Nat.lt_of_lt_of_le (d.examined _ _ edge) (d.last x))
    exact d.enclosed _ (d.member y).1 (d.member y).2 order nested.2
  | inr order =>
    apply Nat.le_of_not_gt
    intro later
    have back := (d.nested _ _ order (Nat.lt_trans (d.valid _) later)).1
    exact diff (d.classes.mpr ⟨.cons edge .here,
      (d.member y).1.trans (back.trans (d.member x).2)⟩)

theorem order : Order E root finish :=
  ⟨d.member, fun _ _ => d.classes, d.last, fun _ _ => d.cross⟩
end DFS

-- A path in the transpose, from the seed, staying in the live set.
inductive Flood (E : V → V → Prop) (live : V → Prop) (s : V) : V → Prop where
  | start : live s → Flood E live s s
  | add {x y} : Flood E live s x → E y x → live y → Flood E live s y

def Whole (root : V → V) (live : V → Prop) :=
  ∀ x y, live x → root x = root y → live y

variable [DecidableEq V]

section Step
variable {live : V → Prop} {s : V} (o : Order E root finish)
include o

theorem component (whole : Whole root live) (seed : live s)
    (latest : ∀ x, live x → finish x ≤ finish s) (v : V) :
    Flood E live s v ↔ root v = root s := by
  constructor
  · intro reached
    induction reached with
    | start => rfl
    | @add x y _ edge avail same =>
      have bound := latest (root y) (whole y _ avail (o.stable y).symm)
      by_cases tied : root y = root x
      · exact tied.trans same
      · have earlier := o.cross _ _ edge tied
        rw [same] at earlier
        exact False.elim (Nat.not_lt_of_ge (Nat.le_trans bound (o.last s)) earlier)
  · intro same
    obtain ⟨path,back⟩ := (o.classes _ _).mp same
    clear same
    induction path with
    | here => exact .start seed
    | @cons a b z edge tail ih =>
      exact .add (ih seed latest (back.trans (.cons edge .here))) edge
        (whole z a seed ((o.classes _ _).mpr ⟨back,.cons edge tail⟩))

theorem remaining (whole : Whole root live) (seed : live s)
    (latest : ∀ x, live x → finish x ≤ finish s) :
    Whole root (fun v => live v ∧ ¬Flood E live s v) := by
  rintro x y ⟨available,miss⟩ same
  exact ⟨whole x y available same, fun hit =>
    miss ((component o whole seed latest x).mpr
      (same.trans ((component o whole seed latest y).mp hit)))⟩
end Step

-- Second pass. The Boolean function visit marks one search, stopping at
-- vertices already assigned by earlier roots. Only its extension matters.
abbrev Visit (V : Type) := (V → Bool) → V → V → Bool

def Complete (E : V → V → Prop) (visit : Visit V) :=
  ∀ live s, live s = true → ∀ v,
    visit live s v = true ↔ Flood E (fun x => live x = true) s v

structure Result (V : Type) where
  roots : List V
  label : V → V

def scan (visit : Visit V) : List V → (V → Bool) → Result V
  | [], _ => ⟨[], id⟩
  | s :: tail, live =>
    if live s then
      let hit := visit live s
      let rest := scan visit tail (fun v => live v && !(hit v))
      ⟨s :: rest.roots, fun v => if hit v then s else rest.label v⟩
    else scan visit tail live

def leaders (root : V → V) (xs : List V) := xs.filter (fun x => decide (root x = x))
def Descending (finish : V → Nat) (xs : List V) :=
  xs.Pairwise (fun a b => finish b < finish a)

-- The invariant is exact even when the list still contains assigned
-- vertices. A vertex is live iff its root occurs among the pending seeds.
theorem scanCorrect {visit : Visit V} (o : Order E root finish) (complete : Complete E visit)
    (xs : List V) (live : V → Bool) (sorted : Descending finish xs)
    (pending : ∀ v, live v = true ↔ root v ∈ xs) :
    (scan visit xs live).roots = leaders root xs ∧
    ∀ v, live v = true → (scan visit xs live).label v = root v := by
  induction xs generalizing live with
  | nil => exact ⟨rfl, fun v h => False.elim (List.not_mem_nil ((pending v).mp h))⟩
  | cons s tail ih =>
    obtain ⟨earlier, sortedTail⟩ := List.pairwise_cons.mp sorted
    have latest : ∀ v, live v = true → finish v ≤ finish s := by
      intro v avail
      apply Nat.le_trans (o.last v)
      cases List.mem_cons.mp ((pending v).mp avail) with
      | inl same => exact Nat.le_of_eq (congrArg finish same)
      | inr mem => exact Nat.le_of_lt (earlier _ mem)
    have pivot : live s = true ↔ root s = s := by
      constructor
      · intro avail
        cases List.mem_cons.mp ((pending s).mp avail) with
        | inl same => exact same
        | inr mem => exact False.elim (Nat.not_lt_of_ge (o.last s) (earlier _ mem))
      · intro same
        exact (pending s).mpr (List.mem_cons.mpr (.inl same))
    rw [scan, leaders, List.filter_cons]
    by_cases seed : live s = true
    · have fixed := pivot.mp seed
      have whole : Whole root (fun x => live x = true) := by
        intro x y avail same
        exact (pending y).mpr (same ▸ (pending x).mp avail)
      have hit (v : V) : visit live s v = true ↔ root v = s := by
        refine (complete live s seed v).trans ?_
        rw [component o whole seed latest, fixed]
      let rest := fun v => live v && !(visit live s v)
      have stays (v : V) : rest v = true ↔ root v ∈ tail := by
        simp only [rest, Bool.and_eq_true, Bool.not_eq_eq_eq_not, Bool.not_true,
          Bool.eq_false_iff, Ne, hit, pending, List.mem_cons]
        constructor
        · rintro ⟨casesV, diff⟩
          exact casesV.resolve_left diff
        · intro mem
          exact ⟨.inr mem, fun same =>
            Nat.lt_irrefl _ (earlier s (same ▸ mem))⟩
      obtain ⟨roots,labels⟩ := ih rest sortedTail stays
      rw [if_pos seed, if_pos (decide_eq_true fixed)]
      refine ⟨congrArg (List.cons s) roots, ?_⟩
      intro v avail
      change (if visit live s v then s else (scan visit tail rest).label v) = root v
      by_cases seen : visit live s v = true
      · rw [if_pos seen, (hit v).mp seen]
      · rw [if_neg seen]
        exact labels v ((stays v).mpr
          ((List.mem_cons.mp ((pending v).mp avail)).resolve_left (fun h => seen ((hit v).mpr h))))
    · rw [if_neg seed, if_neg (fun same => seed (pivot.mpr (of_decide_eq_true same)))]
      apply ih live sortedTail
      intro v
      rw [pending, List.mem_cons]
      have diff : root v ≠ s := by
        intro same
        apply seed
        apply pivot.mpr
        rw [←same, o.stable]
      exact ⟨fun h => h.resolve_left diff, .inr⟩

-- Push each vertex into its bucket in discovery order. This equation
-- describes contents only, independent of the cost of array append.
def push (label : V → V) (rows : V → List V) (x r : V) :=
  if label x = r then rows r ++ [x] else rows r

theorem bucket (label : V → V) (rows : V → List V) (xs : List V) (r : V) :
    xs.foldl (push label) rows r = rows r ++ xs.filter (fun v => decide (label v = r)) := by
  induction xs generalizing rows with
  | nil => exact (List.append_nil _).symm
  | cons x xs ih =>
    rw [List.foldl_cons, ih, List.filter_cons]
    by_cases eq : label x = r
    · rw [if_pos (decide_eq_true eq), push, if_pos eq, List.append_assoc]
      rfl
    · rw [if_neg (fun h => eq (of_decide_eq_true h)), push, if_neg eq]

def components (visit : Visit V) (seen post : List V) : List (List V) :=
  let groups := scan visit post.reverse (fun _ => true)
  let rows := seen.foldl (push groups.label) (fun _ => [])
  (groups.roots.map (fun r => (rows r).reverse)).reverse

-- Leader closes in forward completion order. Members of each leader
-- are the reverse subsequence of first entries carrying that label.
def ordered (root : V → V) (seen post : List V) : List (List V) :=
  (leaders root post).map (fun r => seen.reverse.filter (fun v => decide (root v = r)))

theorem reconstruct {visit : Visit V} (o : Order E root finish) (complete : Complete E visit)
    (seen post : List V) (sorted : Descending finish post.reverse)
    (covers : ∀ v, v ∈ post) :
    components visit seen post = ordered root seen post := by
  obtain ⟨roots,labels⟩ := scanCorrect o complete post.reverse (fun _ => true) sorted
    (fun v => ⟨fun _ => List.mem_reverse.mpr (covers (root v)), fun _ => rfl⟩)
  unfold components ordered
  dsimp only
  unfold leaders at roots ⊢
  rw [roots, List.filter_reverse, List.map_reverse, List.reverse_reverse]
  apply List.map_congr_left
  intro r _
  rw [bucket, List.nil_append, ←List.filter_reverse]
  apply List.filter_congr
  intro x _
  rw [labels x rfl]

-- Stack trace contract for the other implementation. Push on discovery,
-- pop a prefix only at a leader's close, never close that leader again.
-- Assume the low-link test detects leaders and every popped vertex
-- belongs to this leader. Completeness and order of each row follow.
inductive Pops (root : V → V) : List V → List V → List V → List (List V) → Prop where
  | done : Pops root [] [] [] []
  | openAt {x stack seen post out} : Pops root (x :: stack) seen post out →
      Pops root stack (x :: seen) post out
  | skip {x stack seen post out} : root x ≠ x → Pops root stack seen post out →
      Pops root stack seen (x :: post) out
  | pop {x row stack seen post out} : root x = x → x ∉ post →
      (∀ v ∈ row, root v = x) → Pops root stack seen post out →
      Pops root (row ++ stack) seen (x :: post) (row :: out)

omit [DecidableEq V] in
private theorem noneKept {p : V → Bool} {xs : List V}
    (miss : ∀ v ∈ xs, ¬p v = true) : xs.filter p = [] := by
  induction xs with
  | nil => rfl
  | cons v xs ih =>
    rw [List.filter_cons, if_neg (miss v (.head _))]
    exact ih (fun w h => miss w (.tail v h))

theorem stackOrder {stack seen post : List V} {out : List (List V)}
    (p : Pops root stack seen post out) :
    (∀ v ∈ seen.reverse ++ stack, root v ∈ post) ∧
    out = (leaders root post).map (fun r =>
      (seen.reverse ++ stack).filter (fun v => decide (root v = r))) := by
  induction p with
  | done => exact ⟨fun _ h => False.elim (List.not_mem_nil h), rfl⟩
  | openAt _ ih =>
    rw [List.reverse_cons, List.append_assoc]
    exact ih
  | @skip x _ _ _ _ diff _ ih =>
    unfold leaders
    rw [List.filter_cons, if_neg (fun h => diff (of_decide_eq_true h))]
    exact ⟨fun v h => List.mem_cons_of_mem x (ih.1 v h), ih.2⟩
  | @pop x row stack seen post out fixed fresh pure _ ih =>
    constructor
    · intro v h
      rw [List.mem_append, List.mem_append] at h
      rcases h with a|b|c
      · exact List.mem_cons_of_mem x (ih.1 v (List.mem_append.mpr (.inl a)))
      · exact List.mem_cons.mpr (.inl (pure v b))
      · exact List.mem_cons_of_mem x (ih.1 v (List.mem_append.mpr (.inr c)))
    · have absent (v : V) (h : v ∈ seen.reverse ++ stack) :
          ¬decide (root v = x) = true :=
        fun eq => fresh ((of_decide_eq_true eq) ▸ ih.1 v h)
      have front : seen.reverse.filter (fun v => decide (root v = x)) = [] :=
        noneKept (fun v h => absent v (List.mem_append.mpr (.inl h)))
      have back : stack.filter (fun v => decide (root v = x)) = [] :=
        noneKept (fun v h => absent v (List.mem_append.mpr (.inr h)))
      have all : row.filter (fun v => decide (root v = x)) = row :=
        List.filter_eq_self.mpr (fun v h => decide_eq_true (pure v h))
      unfold leaders
      rw [List.filter_cons, if_pos (decide_eq_true fixed), List.map_cons,
        List.filter_append, List.filter_append, front, all, back, List.append_nil, List.nil_append]
      apply congrArg (List.cons row)
      rw [ih.2]
      apply List.map_congr_left
      intro r late
      have none : row.filter (fun v => decide (root v = r)) = [] := by
        apply noneKept
        intro v h eq
        have same := (of_decide_eq_true eq).symm.trans (pure v h)
        exact fresh (same ▸ (List.mem_filter.mp late).1)
      rw [List.filter_append, List.filter_append, List.filter_append, none, List.nil_append]

theorem agreement {visit : Visit V} (o : Order E root finish) (complete : Complete E visit)
    {seen post : List V} {out : List (List V)} (sorted : Descending finish post.reverse)
    (covers : ∀ v, v ∈ post) (p : Pops root [] seen post out) :
    components visit seen post = out := by
  rw [reconstruct o complete seen post sorted covers]
  have rows := (stackOrder p).2
  simp only [List.append_nil] at rows
  exact rows.symm

namespace Controls
-- On false → true, starting at the earlier close collects both vertices.
-- So does forgetting assignments on the second search. Staying in the
-- original orientation from the latest seed also crosses the boundary.
def edge (x y : Bool) := x = false ∧ y = true

theorem direction :
    Flood edge (fun _ => True) true false ∧
    ¬Flood edge (fun v => v = true) true false ∧
    Flood (fun x y => edge y x) (fun _ => True) false true ∧
    ¬Together edge false true := by
  constructor
  · exact .add (.start trivial) ⟨rfl,rfl⟩ trivial
  refine ⟨?_, .add (.start trivial) ⟨rfl,rfl⟩ trivial, ?_⟩
  · intro h
    cases h with
    | add _ _ impossible => cases impossible
  · intro h
    cases h.2 with
    | cons e _ => cases e.1

-- First pass 0 → 1 → 0 and 1 → 2. The search from 2 would revisit
-- the first component if the previous assignments were forgotten.
def visit : Visit Nat := fun live s v => live v && (s == 2 || v != 2)
def label (v : Nat) := if v = 1 then 0 else v

theorem trace : Pops label [] [0,1,2] [2,1,0] [[2],[1,0]] := by
  refine .openAt (.openAt (.openAt ?_))
  refine .pop (row := [2]) (stack := [1,0]) rfl (by decide) ?_ ?_
  · intro v mem
    simp only [List.mem_singleton] at mem
    rw [mem]
    rfl
  · refine .skip (by decide) (.pop (row := [1,0]) (stack := []) rfl (by decide) ?_ .done)
    intro v mem
    simp only [List.mem_cons, List.not_mem_nil, or_false] at mem
    rcases mem with rfl|rfl <;> rfl

theorem distinguish :
    components visit [0,1,2] [2,1,0] = [[2],[1,0]] ∧
    components visit [0,1,2] [2,1,0] ≠ [[2],[0,1]] ∧
    components visit [0,1,2] [2,1,0] ≠ [[1,0],[2]] ∧
    components visit [0,1,2] [0,1,2] ≠ [[2],[1,0]] := by decide
end Controls

#print axioms Path.trans
#print axioms Order.stable
#print axioms DFS.classes
#print axioms DFS.last
#print axioms DFS.cross
#print axioms DFS.order
#print axioms component
#print axioms remaining
#print axioms scanCorrect
#print axioms bucket
#print axioms reconstruct
#print axioms stackOrder
#print axioms agreement
#print axioms Controls.direction
#print axioms Controls.trace
#print axioms Controls.distinguish

end Lion.Walk
