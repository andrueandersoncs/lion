import Forest

/- GF.REPLIES. An ordered list of (source, public label, target) for each
   command. The supplied state enumeration sets the order of each belief.
   A sorted duplicate-free enumeration yields a sorted duplicate-free
   subsequence. The semantic theorem only needs coverage. -/
namespace Lion.Replies

variable {W R C A X : Type}
abbrev Edge (W R : Type) := W × R × W

structure Belief (W : Type) where
  states : List W
  inhabited : ∃ w, w ∈ states

-- A constructive list membership test avoids quotient or classical axioms.
def has [DecidableEq X] (xs : List X) (x : X) : Bool :=
  xs.any fun y => decide (y = x)

def restrictTo (p : X → Bool) : List X → List X
  | [] => []
  | a :: xs => if p a then a :: restrictTo p xs else restrictTo p xs

def enabled [DecidableEq W] (b : Belief W) (es : List (Edge W R)) : Bool :=
  b.states.all fun w => es.any fun e => decide (e.1 = w)

def labels [DecidableEq W] [DecidableEq R] (b : Belief W) :
    List R → List (Edge W R) → List R
  | _, [] => []
  | seen, (w,r,_) :: es =>
    if has b.states w && !(has seen r) then r :: labels b (r :: seen) es
    else labels b seen es

def possible [DecidableEq W] [DecidableEq R] (b : Belief W)
    (es : List (Edge W R)) (r : R) (v : W) : Bool :=
  es.any fun e => has b.states e.1 && (decide (e.2.1 = r) && decide (e.2.2 = v))

-- Total on absent labels too. group below asks only for live labels.
def pack (b : Belief W) : List W → Belief W
  | [] => b
  | v :: vs => ⟨v :: vs, v, .head _⟩

def successor [DecidableEq W] [DecidableEq R] (ws : List W)
    (b : Belief W) (es : List (Edge W R)) (r : R) :=
  pack b (restrictTo (possible b es r) ws)

def group [DecidableEq W] [DecidableEq R] (ws : List W)
    (b : Belief W) (es : List (Edge W R)) : List (R × Belief W) :=
  if enabled b es then (labels b [] es).map fun r => (r,successor ws b es r)
  else []

-- Specification. A dead source cannot reserve an early label position.
def Allowed (b : Belief W) (es : List (Edge W R)) :=
  ∀ w ∈ b.states, ∃ r v, (w,r,v) ∈ es

def After (b : Belief W) (es : List (Edge W R)) (r : R) (v : W) :=
  ∃ w ∈ b.states, (w,r,v) ∈ es

inductive Ordered (b : Belief W) : List R → List (Edge W R) → List R → Prop
  | done : Ordered b seen [] []
  | skip : (w ∉ b.states ∨ r ∈ seen) → Ordered b seen es rs →
      Ordered b seen ((w,r,v) :: es) rs
  | take : w ∈ b.states → r ∉ seen → Ordered b (r :: seen) es rs →
      Ordered b seen ((w,r,v) :: es) (r :: rs)

def Canonical (ws : List W) (z : Belief W) := ∃ p, z.states = restrictTo p ws

def Correct (ws : List W) (b : Belief W) (es : List (Edge W R))
    (rows : List (R × Belief W)) :=
  (¬ Allowed b es → rows = []) ∧
  (Allowed b es → Ordered b [] es (rows.map Prod.fst)) ∧
  ∀ r z, (r,z) ∈ rows → Canonical ws z ∧ ∀ v, v ∈ z.states ↔ After b es r v

private theorem cons (x y : X) (xs : List X) : x ∈ y :: xs ↔ x = y ∨ x ∈ xs := by
  constructor
  · intro h
    cases h with
    | head => exact .inl rfl
    | tail _ h => exact .inr h
  · rintro (rfl | h)
    · exact .head _
    · exact .tail _ h

private theorem andB (a b : Bool) : (a && b) = true ↔ a = true ∧ b = true := by
  cases a with
  | false => exact ⟨(fun x => nomatch x), fun h => h.left⟩
  | true => exact ⟨fun h => ⟨rfl,h⟩, fun h => h.right⟩

private theorem anyB (xs : List X) (f : X → Bool) :
    xs.any f = true ↔ ∃ x ∈ xs, f x = true := by
  induction xs with
  | nil =>
    constructor
    · intro e; cases e
    · rintro ⟨_,h,_⟩; cases h
  | cons x xs ih =>
    change (f x || xs.any f) = true ↔ _
    cases e : f x with
    | true => exact ⟨fun _ => ⟨x,.head _,e⟩,fun _ => rfl⟩
    | false =>
      apply ih.trans
      constructor
      · rintro ⟨a,m,h⟩
        exact ⟨a,.tail _ m,h⟩
      · rintro ⟨a,m,h⟩
        cases m with
        | head => rw [e] at h; cases h
        | tail _ m => exact ⟨a,m,h⟩

private theorem allB (xs : List X) (f : X → Bool) :
    xs.all f = true ↔ ∀ x ∈ xs, f x = true := by
  induction xs with
  | nil => exact ⟨(fun _ _ h => nomatch h),fun _ => rfl⟩
  | cons x xs ih =>
    apply (andB (f x) (xs.all f)).trans
    constructor
    · intro h a m
      cases m with
      | head => exact h.left
      | tail _ m => exact ih.mp h.right a m
    · exact fun h => ⟨h x (.head _),ih.mpr (fun a m => h a (.tail _ m))⟩

theorem listMembership [DecidableEq X] (xs : List X) (x : X) :
    has xs x = true ↔ x ∈ xs := by
  apply (anyB xs (fun y => decide (y = x))).trans
  constructor
  · rintro ⟨y,m,h⟩
    exact (of_decide_eq_true h : y = x) ▸ m
  · exact fun m => ⟨x,m,decide_eq_true rfl⟩

theorem retained (ws : List W) (p : W → Bool) (v : W) :
    v ∈ restrictTo p ws ↔ v ∈ ws ∧ p v = true := by
  induction ws with
  | nil => exact ⟨(fun h => nomatch h),fun h => h.left⟩
  | cons w ws ih =>
    rw [restrictTo]
    split
    · rename_i h
      constructor
      · intro m
        cases m with
        | head => exact ⟨.head _,h⟩
        | tail _ m => exact ⟨.tail _ (ih.mp m).1,(ih.mp m).2⟩
      · rintro ⟨m,k⟩
        cases m with
        | head => exact .head _
        | tail _ m => exact .tail _ (ih.mpr ⟨m,k⟩)
    · rename_i h
      apply ih.trans
      constructor
      · exact fun m => ⟨.tail _ m.1,m.2⟩
      · rintro ⟨m,k⟩
        cases m with
        | head => exact False.elim (h k)
        | tail _ m => exact ⟨m,k⟩

theorem restrictionOrder {p : W → Bool} {rel : W → W → Prop}
    {ws : List W} (h : ws.Pairwise rel) : (restrictTo p ws).Pairwise rel := by
  induction h with
  | nil => exact .nil
  | cons step _ ih =>
    rw [restrictTo]
    split
    · exact .cons (fun a m => step a ((retained _ _ _).mp m).1) ih
    · exact ih

variable {b : Belief W} {es : List (Edge W R)} {ws : List W}

theorem enabledIff [DecidableEq W] : enabled b es = true ↔ Allowed b es := by
  unfold enabled
  apply (allB _ _).trans
  constructor
  · intro h w hw
    obtain ⟨⟨u,r,v⟩,m,eq⟩ := (anyB _ _).mp (h w hw)
    obtain rfl : u = w := of_decide_eq_true eq
    exact ⟨r,v,m⟩
  · intro h w hw
    obtain ⟨r,v,m⟩ := h w hw
    exact (anyB _ _).mpr ⟨(w,r,v),m,decide_eq_true rfl⟩

variable [DecidableEq W] [DecidableEq R]

private theorem fresh (seen : List R) (w : W) (r : R) :
    (has b.states w && !(has seen r)) = true ↔ w ∈ b.states ∧ r ∉ seen := by
  apply (andB _ _).trans
  constructor
  · rintro ⟨hw,h⟩
    refine ⟨(listMembership _ _).mp hw,?_⟩
    intro m
    rw [(listMembership _ _).mpr m] at h
    cases h
  · rintro ⟨hw,h⟩
    refine ⟨(listMembership _ _).mpr hw,?_⟩
    cases a : has seen r with
    | false => rfl
    | true => exact False.elim (h ((listMembership _ _).mp a))

theorem order (b : Belief W) (es : List (Edge W R)) (seen : List R) :
    Ordered b seen es (labels b seen es) := by
  induction es generalizing seen with
  | nil => exact .done
  | cons e es ih =>
    rcases e with ⟨w,r,v⟩
    rw [labels]
    split
    · rename_i h
      obtain ⟨hw,hr⟩ := (fresh _ _ _).mp h
      exact .take hw hr (ih _)
    · rename_i h
      apply Ordered.skip _ (ih seen)
      cases hw : has b.states w with
      | false => exact .inl fun m => by rw [(listMembership _ _).mpr m] at hw; cases hw
      | true =>
        cases hr : has seen r with
        | true => exact .inr ((listMembership _ _).mp hr)
        | false => rw [hw,hr] at h; exact False.elim (h rfl)

theorem orderUnique {rs seen : List R} (h : Ordered b seen es rs) :
    rs = labels b seen es := by
  induction h with
  | done => rfl
  | skip why _ ih =>
    rw [labels,if_neg]
    · exact ih
    · intro both
      obtain ⟨hw,hr⟩ := (fresh _ _ _).mp both
      exact why.elim (fun no => no hw) hr
  | take hw hr _ ih =>
    rw [labels,if_pos ((fresh _ _ _).mpr ⟨hw,hr⟩),ih]

omit [DecidableEq W] in
theorem labelsExact {rs seen : List R} (h : Ordered b seen es rs) (x : R) :
    x ∈ rs ↔ x ∉ seen ∧ ∃ v, After b es x v := by
  induction h with
  | done =>
    constructor
    · intro h; cases h
    · rintro ⟨_,v,w,_,m⟩; cases m
  | skip why _ ih =>
    apply ih.trans
    constructor
    · rintro ⟨hx,v,w,hw,m⟩
      exact ⟨hx,v,w,hw,.tail _ m⟩
    · rintro ⟨hx,v,w,hw,m⟩
      cases m with
      | head => exact False.elim (why.elim (fun no => no hw) hx)
      | tail _ m => exact ⟨hx,v,w,hw,m⟩
  | @take w seen r rest rs v hw hr _ ih =>
    constructor
    · intro m
      cases m with
      | head => exact ⟨hr,v,w,hw,.head _⟩
      | tail _ m =>
        obtain ⟨hx,u,z,hz,m⟩ := ih.mp m
        exact ⟨fun h => hx (.tail _ h),u,z,hz,.tail _ m⟩
    · rintro ⟨hx,u,z,hz,m⟩
      cases m with
      | head => exact .head _
      | tail _ m =>
        by_cases eq : x = r
        · exact (cons _ _ _).mpr (.inl eq)
        · exact .tail _ (ih.mpr ⟨fun h => ((cons _ _ _).mp h).elim eq hx,u,z,hz,m⟩)

omit [DecidableEq W] in
theorem labelsUnique {rs seen : List R} (h : Ordered b seen es rs) : rs.Nodup := by
  induction h with
  | done => exact .nil
  | skip _ _ ih => exact ih
  | take _ _ sub ih =>
    exact .cons (fun _ m eq => ((labelsExact sub _).mp m).1
      ((cons _ _ _).mpr (.inl eq.symm))) ih

theorem possibleIff (r : R) (v : W) : possible b es r v = true ↔ After b es r v := by
  unfold possible
  apply (anyB _ _).trans
  constructor
  · rintro ⟨⟨w,x,y⟩,m,test⟩
    obtain ⟨hw,xy⟩ := (andB _ _).mp test
    obtain ⟨hx,hy⟩ := (andB _ _).mp xy
    obtain rfl : x = r := of_decide_eq_true hx
    obtain rfl : y = v := of_decide_eq_true hy
    exact ⟨w,(listMembership _ _).mp hw,m⟩
  · rintro ⟨w,hw,m⟩
    exact ⟨(w,r,v),m,(andB _ _).mpr ⟨(listMembership _ _).mpr hw,
      (andB _ _).mpr ⟨decide_eq_true rfl,decide_eq_true rfl⟩⟩⟩

variable (full : ∀ w, w ∈ ws)
include full in
theorem successorExact (r : R) (live : ∃ v, After b es r v) :
    Canonical ws (successor ws b es r) ∧
    ∀ v, v ∈ (successor ws b es r).states ↔ After b es r v := by
  have hit (v : W) : v ∈ restrictTo (possible b es r) ws ↔ After b es r v :=
    (retained _ _ _).trans ⟨fun h => (possibleIff r v).mp h.2,
      fun h => ⟨full v,(possibleIff r v).mpr h⟩⟩
  have eq : (successor ws b es r).states = restrictTo (possible b es r) ws := by
    unfold successor
    cases e : restrictTo (possible b es r) ws with
    | cons => rfl
    | nil =>
      obtain ⟨v,h⟩ := live
      have absurd := (hit v).mpr h
      rw [e] at absurd
      cases absurd
  exact ⟨⟨_,eq⟩,fun v => eq.symm ▸ hit v⟩

omit [DecidableEq R] in
private theorem paired (f : R → X) (rs : List R) (x : R) (z : X) :
    (x,z) ∈ rs.map (fun r => (r,f r)) ↔ x ∈ rs ∧ z = f x := by
  induction rs with
  | nil => exact ⟨(fun m => nomatch m),fun h => nomatch h.1⟩
  | cons r rs ih =>
    rw [List.map_cons]
    constructor
    · intro m
      cases m with
      | head => exact ⟨.head _,rfl⟩
      | tail _ m => exact ⟨.tail _ (ih.mp m).1,(ih.mp m).2⟩
    · rintro ⟨m,rfl⟩
      cases m with
      | head => exact .head _
      | tail _ m => exact .tail _ (ih.mpr ⟨m,rfl⟩)

theorem occurs (r : R) (z : Belief W) :
    (r,z) ∈ group ws b es ↔
    Allowed b es ∧ (∃ v, After b es r v) ∧ z = successor ws b es r := by
  rw [group]
  split
  · rename_i h
    apply (paired _ _ _ _).trans
    have mem := labelsExact (order b es []) r
    exact ⟨fun m => ⟨enabledIff.mp h,(mem.mp m.1).2,m.2⟩,
      fun m => ⟨mem.mpr ⟨(fun e => nomatch e),m.2.1⟩,m.2.2⟩⟩
  · rename_i h
    exact ⟨(fun m => nomatch m),fun m => False.elim (h (enabledIff.mpr m.1))⟩

omit [DecidableEq R] in
private theorem onlyLabels (f : R → X) (rs : List R) :
    (rs.map (fun r => (r,f r))).map Prod.fst = rs := by
  induction rs with
  | nil => rfl
  | cons r rs ih => exact congrArg (r :: ·) ih

include full in
theorem correct (b : Belief W) (es : List (Edge W R)) :
    Correct ws b es (group ws b es) := by
  refine ⟨?_,?_,?_⟩
  · intro h
    rw [group,if_neg (fun ok => h (enabledIff.mp ok))]
  · intro h
    rw [group,if_pos (enabledIff.mpr h),onlyLabels]
    exact order b es []
  · intro r z m
    obtain ⟨_,live,rfl⟩ := (occurs _ _).mp m
    exact successorExact full r live

omit [DecidableEq W] in
private theorem sameFilter (p q : W → Bool) (eq : ∀ v, p v = true ↔ q v = true)
    (ws : List W) : restrictTo p ws = restrictTo q ws := by
  induction ws with
  | nil => rfl
  | cons v ws ih =>
    rw [restrictTo,restrictTo,ih]
    cases hp : p v with
    | true => rw [(eq v).mp hp]
    | false => rw [if_neg (fun h => by cases h),if_neg (fun h => by
        have k := (eq v).mpr h
        rw [hp] at k
        cases k)]

omit [DecidableEq W] in
include full in
theorem canonicalUnique {y z : Belief W} (hy : Canonical ws y) (hz : Canonical ws z)
    (same : ∀ v, v ∈ y.states ↔ v ∈ z.states) : y = z := by
  obtain ⟨p,yp⟩ := hy
  obtain ⟨q,zq⟩ := hz
  have eq : ∀ v, p v = true ↔ q v = true := by
    intro v
    have hv := same v
    rw [yp,zq] at hv
    exact ⟨fun h => ((retained _ _ _).mp (hv.mp ((retained _ _ _).mpr ⟨full v,h⟩))).2,
      fun h => ((retained _ _ _).mp (hv.mpr ((retained _ _ _).mpr ⟨full v,h⟩))).2⟩
  have he := yp.trans ((sameFilter p q eq ws).trans zq.symm)
  cases y
  cases z
  dsimp only at he
  cases he
  rfl

omit [DecidableEq R] in
private theorem restore (f : R → X) (ys : List (R × X))
    (matchAll : ∀ r z, (r,z) ∈ ys → z = f r) :
    ys = (ys.map Prod.fst).map (fun x => (x,f x)) := by
  induction ys with
  | nil => rfl
  | cons y ys ih =>
    rcases y with ⟨r,z⟩
    obtain rfl := matchAll r z (.head _)
    exact congrArg ((r,f r) :: ·) (ih (fun a u m => matchAll a u (.tail _ m)))

include full in
theorem unique {rows : List (R × Belief W)} (ok : Correct ws b es rows) :
    rows = group ws b es := by
  rw [group]
  split
  · rename_i on
    have eq := orderUnique (ok.2.1 (enabledIff.mp on))
    have agree (r : R) (z : Belief W) (m : (r,z) ∈ rows) : z = successor ws b es r := by
      obtain ⟨canon,each⟩ := ok.2.2 r z m
      obtain ⟨v,hv⟩ := z.inhabited
      obtain ⟨target,post⟩ := successorExact full r ⟨v,(each v).mp hv⟩
      exact canonicalUnique full canon target (fun y => (each y).trans (post y).symm)
    exact (restore _ rows agree).trans (congrArg (List.map _) eq)
  · rename_i off
    exact ok.1 (fun h => off (enabledIff.mpr h))

-- Build the actual strategy premises, rather than assuming a correct grouping.
def interfaceOf (edges : C → List (Edge W R)) : Interface where
  World := W
  Cmd := C
  Reply _ := R
  step c w r v := (w,r,v) ∈ edges c

def game (ws : List W) (complete : ∀ w, w ∈ ws) (edges : C → List (Edge W R))
    (goal : W → A → Prop) : Strategy.Game (interfaceOf edges) A (Belief W) where
  holds b w := w ∈ b.states
  inhabited b := b.inhabited
  goal := goal
  groups b c := group ws b (edges c)
  replyEq _ := inferInstanceAs (DecidableEq R)
  covers b c legal w r v hw move :=
    ⟨successor ws b (edges c) r,(occurs r _).mpr ⟨legal,⟨v,w,hw,move⟩,rfl⟩⟩
  exactGroup b c r z m := ((correct complete b (edges c)).2.2 r z m).2

omit [DecidableEq R] in
private theorem distinct (f : R → X) {rs : List R} (h : rs.Nodup) :
    Forest.Distinct (rs.map fun x => (x,f x)) := by
  induction h with
  | nil => exact .nil
  | cons absent _ ih =>
    exact .cons (fun p m => absent p.1 ((paired f _ p.1 p.2).mp m).1) ih

include full in
theorem grouped (edges : C → List (Edge W R)) (goal : W → A → Prop) :
    Forest.Grouped (game ws full edges goal) := by
  intro b c legal
  change Forest.Distinct (group ws b (edges c))
  rw [group,if_pos (enabledIff.mpr legal)]
  exact distinct _ (labelsUnique (order _ _ _))

include full in
theorem enabledLegal (edges : C → List (Edge W R)) (goal : W → A → Prop)
    (b : Belief W) (c : C) :
    enabled b (edges c) = true ↔ Strategy.Legal (game ws full edges goal) b (.command c) :=
  enabledIff

include full in
theorem publicTree (edges : C → List (Edge W R)) (goal : W → A → Prop)
    (b : Belief W) (c : C) (k : Nat) :
    (∃ t, Strategy.first t = .command c ∧
      Strategy.Fits (game ws full edges goal) b (k+1) t) ↔
    enabled b (edges c) = true ∧
      ∀ p ∈ group ws b (edges c), Strategy.Wins (game ws full edges goal) k p.2 := by
  apply (Strategy.firstMove (game ws full edges goal) b k (.command c)).trans
  exact ⟨fun h => ⟨enabledIff.mpr h.1,h.2⟩,fun h => ⟨enabledIff.mp h.1,h.2⟩⟩

include full in
theorem clauses (edges : C → List (Edge W R)) (goal : W → A → Prop)
    (b : Belief W) (c : C) (p q : Signed.Val (Belief W)) :
    Signed.body Signed.scalar p q
      (Strategy.premises (game ws full edges goal) b (.command c)) = true ↔
    ∀ row ∈ group ws b (edges c), p row.2 = true :=
  Strategy.required (game ws full edges goal) b (.command c) p q

theorem nonempty (ws : List W) (b : Belief W) (es : List (Edge W R)) :
    enabled b es = true ↔ ∃ r z, (r,z) ∈ group ws b es := by
  constructor
  · intro h
    have live := enabledIff.mp h
    obtain ⟨w,hw⟩ := b.inhabited
    obtain ⟨r,v,m⟩ := live w hw
    exact ⟨r,_,(occurs _ _).mpr ⟨live,⟨v,w,hw,m⟩,rfl⟩⟩
  · rintro ⟨r,z,m⟩
    exact enabledIff.mpr ((occurs _ _).mp m).1

-- Closed controls. The first edge is invisible. Labels 9 and 2 lead to
-- identical successor beliefs, yet both choices must be kept. A repeated
-- edge adds neither a label nor a state.
def known : Belief Nat := ⟨[0,1],0,.head _⟩
def sensor : List (Edge Nat Nat) :=
  [(2,0,1),(0,9,1),(0,9,1),(1,9,0),(0,2,0),(1,2,1),(0,0,2)]

def view (es : List (Edge Nat Nat)) :=
  (group [0,1,2] known es).map fun p => (p.1,p.2.states)

theorem orderedSensor : view sensor = [(9,[0,1]),(2,[0,1]),(0,[2])] := rfl

theorem rejectSorted : view sensor ≠ [(0,[2]),(2,[0,1]),(9,[0,1])] := by decide
theorem rejectOmission : view sensor ≠ [(9,[0,1]),(0,[2])] := by decide
theorem rejectPartial : view sensor ≠ [(9,[1]),(2,[0,1]),(0,[2])] := by decide
theorem blocking : view [(0,9,1),(2,0,1)] = [] := rfl

#print axioms listMembership
#print axioms retained
#print axioms restrictionOrder
#print axioms enabledIff
#print axioms order
#print axioms orderUnique
#print axioms labelsExact
#print axioms labelsUnique
#print axioms possibleIff
#print axioms successorExact
#print axioms occurs
#print axioms correct
#print axioms canonicalUnique
#print axioms unique
#print axioms game
#print axioms grouped
#print axioms enabledLegal
#print axioms publicTree
#print axioms clauses
#print axioms nonempty
#print axioms orderedSensor
#print axioms rejectSorted
#print axioms rejectOmission
#print axioms rejectPartial
#print axioms blocking

end Lion.Replies
