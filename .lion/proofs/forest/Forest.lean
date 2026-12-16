import Strategy

/- GF.FOREST. Keep the labels erased by positive inference. A proof contains
   exactly the live children, in the order given by the game. A repeated
   target belief does not identify the choices made at two different labels.
   The budget counts commands. Signed layer d+1 permits d commands. -/
namespace Lion.Forest
open Strategy

variable {I : Interface} {A B R X Y : Type}

inductive Plan (I : Interface) (A : Type) where
  | answer (a : A)
  | command (c : I.Cmd) (children : List (Sigma I.Reply × Plan I A))

-- One list for each alternative, concatenated in the order of the rows.
def collect (f : X → List Y) : List X → List Y
  | [] => []
  | x :: xs => f x ++ collect f xs

private theorem appended (xs ys : List Y) (y : Y) :
    y ∈ xs ++ ys ↔ y ∈ xs ∨ y ∈ ys := by
  induction xs with
  | nil => exact ⟨Or.inr, fun h => h.elim (fun e => by cases e) id⟩
  | cons x xs ih =>
    constructor
    · intro h
      cases h with
      | head => exact .inl (.head _)
      | tail _ h => exact (ih.mp h).imp_left (.tail _)
    · rintro (h|h)
      · cases h with
        | head => exact .head _
        | tail _ h => exact .tail _ (ih.mpr (.inl h))
      · exact .tail _ (ih.mpr (.inr h))

theorem member (f : X → List Y) (xs : List X) (y : Y) :
    y ∈ collect f xs ↔ ∃ x ∈ xs, y ∈ f x := by
  induction xs with
  | nil => exact ⟨fun e => (by cases e),fun ⟨_,e,_⟩ => by cases e⟩
  | cons x xs ih =>
    apply Iff.trans (appended (f x) (collect f xs) y)
    constructor
    · rintro (h|h)
      · exact ⟨x,.head _,h⟩
      obtain ⟨z,hz,mem⟩ := ih.mp h
      exact ⟨z,.tail _ hz,mem⟩
    · rintro ⟨z,hz,mem⟩
      cases hz with
      | head => exact .inl mem
      | tail _ h => exact .inr (ih.mpr ⟨z,h,mem⟩)

private theorem mapped (f : X → Y) (xs : List X) (y : Y) :
    y ∈ xs.map f ↔ ∃ x ∈ xs, f x = y := by
  induction xs with
  | nil => exact ⟨fun e => (by cases e),fun ⟨_,e,_⟩ => by cases e⟩
  | cons x xs ih =>
    constructor
    · intro h
      cases h with
      | head => exact ⟨x,.head _,rfl⟩
      | tail _ m =>
        obtain ⟨z,hz,e⟩ := ih.mp m
        exact ⟨z,.tail _ hz,e⟩
    · rintro ⟨z,m,rfl⟩
      cases m with
      | head => exact .head _
      | tail _ h => exact .tail _ (ih.mpr ⟨z,h,rfl⟩)

-- Rightmost factors vary fastest. No comparison of target beliefs.
def product (label : R → X) (pool : B → List Y) : List (R × B) → List (List (X × Y))
  | [] => [[]]
  | (r,z) :: ps =>
    collect (fun y => (product label pool ps).map (fun ys => (label r,y) :: ys)) (pool z)

def record (label : R → X) (child : R → B → Y) (ps : List (R × B)) :=
  ps.map (fun p => (label p.1,child p.1 p.2))

theorem independent (label : R → X) (pool : B → List Y) (child : R → B → Y)
    (ps : List (R × B)) :
    record label child ps ∈ product label pool ps ↔ ∀ p ∈ ps, child p.1 p.2 ∈ pool p.2 := by
  induction ps with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => .head _⟩
  | cons p ps ih =>
    rcases p with ⟨r,z⟩
    rw [product]
    apply Iff.trans (member _ _ _)
    constructor
    · rintro ⟨y,mem,others⟩
      obtain ⟨ys,tail,eq⟩ := (mapped _ _ _).mp others
      change (label r,y) :: ys = (label r,child r z) :: record label child ps at eq
      cases eq
      intro p m
      cases m with
      | head => exact mem
      | tail _ h => exact ih.mp tail _ h
    · intro h
      exact ⟨_,h _ (.head _),(mapped _ _ _).mpr
        ⟨_,ih.mpr (fun p m => h p (.tail _ m)),rfl⟩⟩

variable (g : Game I A B) (tab : Table g) (rank : Rank B)

-- Projection erases dead replies. At the boundary a command with no
-- children is printed, but no legal such command can be derived there.
def project : Nat → B → Tree I A → Plan I A
  | _, _, .ret a => .answer a
  | 0, _, .call c _ => .command c []
  | d+1, b, .call c k => .command c
      (record (fun r => ⟨c,r⟩) (fun r z => project d z (k r)) (g.groups b c))

def within (d : Nat) : Option Nat → Bool
  | none => false
  | some n => decide (n ≤ d)

theorem affordable (d : Nat) (x : Option Nat) :
    within d x = true ↔ Under (d+1) x := by
  cases x with
  | none => exact ⟨fun h => (by cases h),fun ⟨_,h,_⟩ => by cases h⟩
  | some n =>
    constructor
    · intro h
      exact ⟨n,rfl,Nat.lt_succ_of_le (of_decide_eq_true h)⟩
    · rintro ⟨j,e,h⟩
      cases e
      exact decide_eq_true (Nat.lt_succ_iff.mp h)

-- Keep all affordable choices, including slower choices on shorter paths.
def emit (pool : B → List (Plan I A)) (b : B) : Move I A → List (Plan I A)
  | .answer a => [.answer a]
  | .command c => (product (fun r => ⟨c,r⟩) pool (g.groups b c)).map (.command c)

variable [DecidableEq B]

def layerOf (pool : B → List (Plan I A)) (d : Nat) (b : B) :=
  collect (fun p : B × Move I A =>
    if p.1 = b ∧ within d (price g rank b p.2) = true then emit g pool b p.2 else []) tab.rows

def plans : Nat → B → List (Plan I A)
  | 0 => layerOf g tab rank (fun _ => []) 0
  | d+1 => layerOf g tab rank (plans d) (d+1)

theorem alternative (pool : B → List (Plan I A)) (d : Nat) (b : B) (p : Plan I A) :
    p ∈ layerOf g tab rank pool d b ↔
    ∃ m, Legal g b m ∧ Under (d+1) (price g rank b m) ∧ p ∈ emit g pool b m := by
  unfold layerOf
  apply Iff.trans (member _ _ _)
  constructor
  · rintro ⟨⟨z,m⟩,row,h⟩
    dsimp only at h
    split at h
    · rename_i test
      obtain ⟨rfl,allowed⟩ := test
      exact ⟨m,(tab.exact _ _).mp row,(affordable _ _).mp allowed,h⟩
    · cases h
  · rintro ⟨m,h,priceOk,e⟩
    refine ⟨(b,m),(tab.exact _ _).mpr h,?_⟩
    exact (if_pos (show b = b ∧ within d (price g rank b m) = true from
      ⟨rfl,(affordable _ _).mpr priceOk⟩)).symm ▸ e

variable {g rank}

omit [DecidableEq B] in
theorem prune (ok : Local g rank) (b : B) (d : Nat) (m : Move I A) :
    (Legal g b m ∧ Under (d+1) (price g rank b m)) ↔
    ∃ t, first t = m ∧ Fits g b (d+1) t := by
  apply Iff.trans _ (firstMove g b d m).symm
  apply Iff.trans (and_congr_right (fun _ => priceBound g rank d b m))
  cases m with
  | answer a => exact Iff.rfl
  | command c =>
    exact ⟨fun h => ⟨h.1,fun p m => (certified ok d _).mp (h.2 p m)⟩,
      fun h => ⟨h.1,fun p m => (certified ok d _).mpr (h.2 p m)⟩⟩

def root : Plan I A → Move I A
  | .answer a => .answer a
  | .command c _ => .command c

omit [DecidableEq B] in
private theorem fromMove {m : Move I A} {pool : B → List (Plan I A)} {b : B}
    {p : Plan I A} (h : p ∈ emit g pool b m) : root p = m := by
  cases m with
  | answer a =>
    cases h with
    | head => rfl
    | tail _ h => cases h
  | command c =>
    obtain ⟨_,_,rfl⟩ := (mapped _ _ _).mp h
    rfl

variable (g rank)

def previous (d : Nat) : B → List (Plan I A) :=
  match d with
  | 0 => fun _ => []
  | n+1 => plans g tab rank n

theorem accepted (ok : Local g rank) (b : B) (d : Nat) (t : Tree I A) :
    project g d b t ∈ plans g tab rank d b ↔
      (∃ u, first u = first t ∧ Fits g b (d+1) u) ∧
      project g d b t ∈ emit g (previous g tab rank d) b (first t) := by
  have outer : root (project g d b t) = first t := by cases d <;> cases t <;> rfl
  have unfoldPlans : plans g tab rank d b =
      layerOf g tab rank (previous g tab rank d) d b := by cases d <;> rfl
  rw [unfoldPlans]
  apply Iff.trans (alternative _ _ _ _ _ _ _)
  constructor
  · rintro ⟨m,h,c,e⟩
    have same := outer.symm.trans (fromMove e)
    subst m
    exact ⟨(prune ok _ _ _).mp ⟨h,c⟩,e⟩
  · rintro ⟨h,e⟩
    obtain ⟨legal,cost⟩ := (prune ok _ _ _).mpr h
    exact ⟨_,legal,cost,e⟩

omit [DecidableEq B] in
theorem call (b : B) (d : Nat) (c : I.Cmd) (k : I.Reply c → Tree I A) :
    Fits g b (d+2) (.call c k) ↔
      Legal g b (.command c) ∧ (∀ r, Depth d (k r)) ∧
      ∀ p ∈ g.groups b c, Fits g p.2 (d+1) (k p.1) := by
  constructor
  · rintro ⟨depth,all⟩
    refine ⟨fun w hw => (all w hw).1,depth,?_⟩
    rintro ⟨r,z⟩ m
    refine ⟨depth r,?_⟩
    intro v hv
    obtain ⟨w,hw,step⟩ := (g.exactGroup b c r z m v).mp hv
    exact (all w hw).2 r v step
  · rintro ⟨legal,depth,each⟩
    refine ⟨depth,fun w hw => ⟨legal w hw,?_⟩⟩
    intro r v step
    obtain ⟨z,m⟩ := g.covers b c legal w r v hw step
    exact (each (r,z) m).2 v ((g.exactGroup b c r z m v).mpr ⟨w,hw,step⟩)

-- Proposal checking. The input is an arbitrary total public tree. To use
-- Fits literally its syntactic depth must be bounded even at dead labels.
theorem proposal (ok : Local g rank) (d : Nat) (b : B) (t : Tree I A) :
    Fits g b (d+1) t ↔ Depth d t ∧ project g d b t ∈ plans g tab rank d b := by
  induction d generalizing b t with
  | zero =>
    cases t with
    | ret a =>
      apply Iff.trans _ (and_congr_right (fun _ => (accepted g tab rank ok b 0 (.ret a)).symm))
      constructor
      · intro h
        exact ⟨h.1,⟨_,rfl,h⟩,.head _⟩
      · rintro ⟨_,⟨u,h,fit⟩,_⟩
        cases u <;> cases h
        exact fit
    | call c k => exact ⟨fun h => False.elim h.1,fun h => False.elim h.1⟩
  | succ d ih =>
    apply Iff.trans _ (and_congr_right (fun _ => (accepted g tab rank ok b (d+1) t).symm))
    cases t with
    | ret a =>
      constructor
      · intro h
        exact ⟨h.1,⟨_,rfl,h⟩,.head _⟩
      · rintro ⟨_,⟨u,h,fit⟩,_⟩
        cases u <;> cases h
        exact fit
    | call c k =>
      constructor
      · intro h
        obtain ⟨_,_,each⟩ := (call g b d c k).mp h
        refine ⟨h.1,⟨_,rfl,h⟩,(mapped _ _ _).mpr ⟨_,?_,rfl⟩⟩
        exact (independent _ _ _ _).mpr (fun p m => ((ih _ _).mp (each p m)).2)
      · rintro ⟨depth,⟨u,e,fit⟩,mem⟩
        obtain ⟨legal,_⟩ := (firstMove g b (d+1) _).mp ⟨u,e,fit⟩
        refine (call g b d c k).mpr ⟨legal,depth,?_⟩
        obtain ⟨ys,hys,e⟩ := (mapped _ _ _).mp mem
        dsimp only [project] at e
        cases e
        exact fun p m => (ih _ _).mpr ⟨depth _,(independent _ _ _ _).mp hys p m⟩

-- One slot per distinct *live reply*, not per transition. For an enabled
-- command every slot must be listed and must describe exactly the possible
-- targets (Game.covers, Game.exactGroup). Those conditions alone allow
-- duplicate label slots. We exclude duplicates only for the converse.
def Distinct (ps : List (R × B)) := ps.Pairwise (fun x y => x.1 ≠ y.1)
def Grouped := ∀ b c, Legal g b (.command c) → Distinct (g.groups b c)

omit [DecidableEq B] in
private theorem sameRecord {u v : R → B → Y} {ps : List (R × B)} (label : R → X)
    (equal : ∀ p ∈ ps, u p.1 p.2 = v p.1 p.2) :
    record label u ps = record label v ps := by
  induction ps with
  | nil => rfl
  | cons p ps ih =>
    unfold record
    rw [List.map_cons,List.map_cons,equal p (.head _)]
    exact congrArg (List.cons _) (ih (fun q m => equal q (.tail _ m)))

omit [DecidableEq B] in
theorem assemble {T : Type} [DecidableEq R] (label : R → X) (pool : B → List Y)
    (render : B → T → Y) (safe : T → Prop) (default : T) (init : safe default)
    (lift : ∀ b y, y ∈ pool b → ∃ t, safe t ∧ render b t = y)
    (ps : List (R × B)) (distinct : Distinct ps) (ys : List (X × Y))
    (h : ys ∈ product label pool ps) :
    ∃ k : R → T, (∀ r, safe (k r)) ∧ record label (fun r z => render z (k r)) ps = ys := by
  induction ps generalizing ys with
  | nil =>
    cases h with
    | head => exact ⟨fun _ => default,fun _ => init,rfl⟩
    | tail _ h => cases h
  | cons p ps ih =>
    rcases p with ⟨r,z⟩
    obtain ⟨apart,tail⟩ := List.pairwise_cons.mp distinct
    rw [product] at h
    obtain ⟨y,mem,h⟩ := (member _ _ _).mp h
    obtain ⟨rest,inRest,rfl⟩ := (mapped _ _ _).mp h
    obtain ⟨t,good,rfl⟩ := lift z y mem
    obtain ⟨k,bounded,rfl⟩ := ih tail rest inRest
    let next := fun x => if x = r then t else k x
    refine ⟨next,fun x => ?_,?_⟩
    · unfold next
      split
      · exact good
      · exact bounded x
    · have same : next r = t := if_pos rfl
      have others : ∀ q ∈ ps, render q.2 (next q.1) = render q.2 (k q.1) :=
        fun q m => congrArg (render q.2) (if_neg (Ne.symm (apart q m)))
      change (label r,render z (next r)) :: record label (fun x u => render u (next x)) ps = _
      rw [same]
      exact congrArg (List.cons _) (sameRecord label others)

theorem realize (ok : Local g rank) (groups : Grouped g) (d : Nat) (b : B) (p : Plan I A)
    (mem : p ∈ plans g tab rank d b) :
    ∃ t, Fits g b (d+1) t ∧ project g d b t = p := by
  suffices ∃ t, Depth d t ∧ project g d b t = p by
    obtain ⟨t,dep,rfl⟩ := this
    exact ⟨t,(proposal g tab rank ok d b t).mpr ⟨dep,mem⟩,rfl⟩
  induction d generalizing b p with
  | zero =>
    obtain ⟨m,h,c,e⟩ := (alternative _ _ _ _ _ _ _).mp mem
    obtain ⟨t,rfl,fit⟩ := (prune ok _ _ _).mp ⟨h,c⟩
    cases t with
    | ret a =>
      cases e with
      | head => exact ⟨.ret a,trivial,rfl⟩
      | tail _ h => cases h
    | call _ _ => exact False.elim fit.1
  | succ d ih =>
    obtain ⟨m,h,c,e⟩ := (alternative _ _ _ _ _ _ _).mp mem
    obtain ⟨t,rfl,fit⟩ := (prune ok _ _ _).mp ⟨h,c⟩
    cases t with
    | ret a =>
      cases e with
      | head => exact ⟨.ret a,trivial,rfl⟩
      | tail _ h => cases h
    | call cmd k =>
      letI := g.replyEq cmd
      obtain ⟨pair,_⟩ := enabled g (b:=b) (c:=cmd) h
      obtain ⟨ys,memYs,rfl⟩ := (mapped _ _ _).mp e
      obtain ⟨next,depth,projects⟩ := assemble (fun r => (⟨cmd,r⟩ : Sigma I.Reply))
        (plans g tab rank d) (project g d) (Depth d) (k pair.1) (fit.1 pair.1)
        (fun z p m => ih z p m) (g.groups b cmd) (groups b cmd h) ys memYs
      exact ⟨.call cmd next,depth,congrArg (Plan.command cmd) projects⟩

-- Exact equality of the two families after forgetting impossible replies.
theorem exactPlans (ok : Local g rank) (groups : Grouped g) (d : Nat) (b : B) (p : Plan I A) :
    p ∈ plans g tab rank d b ↔ ∃ t, Fits g b (d+1) t ∧ project g d b t = p := by
  refine ⟨realize g tab rank ok groups d b p,?_⟩
  rintro ⟨t,fit,rfl⟩
  exact ((proposal _ tab _ ok _ _ _).mp fit).2

theorem signedLayer (ok : Local g rank) (groups : Grouped g) (d : Nat) (b : B)
    (opposite : Signed.Val B) :
    (∃ p, p ∈ plans g tab rank d b) ↔ layer g tab opposite (d+1) b = true := by
  apply Iff.trans _ (derivable g tab opposite (d+1) b).symm
  constructor
  · rintro ⟨p,mem⟩
    obtain ⟨t,h,_⟩ := realize g tab rank ok groups d b p mem
    exact ⟨t,h⟩
  · rintro ⟨t,h⟩
    exact ⟨_,((proposal _ tab _ ok _ _ _).mp h).2⟩

-- Only the root is required to be locally optimal. Children spend the
-- remaining global budget, not necessarily their own minimum.
def best (b : B) : List (Plan I A) :=
  let scores := ranks g tab tab.atoms.length
  match scores b with
  | none => []
  | some d => plans g tab scores d b

def Cheapest (b : B) (p : Plan I A) :=
  ∃ d t, Fits g b (d+1) t ∧ ¬Wins g d b ∧ project g d b t = p

theorem allCheapest (groups : Grouped g) (b : B) (p : Plan I A) :
    p ∈ best g tab b ↔ Cheapest g b p := by
  have ok := checks g tab
  unfold best
  dsimp only
  cases e : ranks g tab tab.atoms.length b with
  | none =>
    constructor
    · intro h; cases h
    · rintro ⟨d,t,h,_,_⟩
      exact False.elim ((impossible ok b).mp e ⟨d,t,h⟩)
  | some d =>
    apply Iff.trans (exactPlans g tab _ ok groups d b p)
    constructor
    · rintro ⟨t,h,eq⟩
      exact ⟨d,t,h,((optimal ok b d).mp e).2,eq⟩
    · rintro ⟨j,t,h,no,eq⟩
      have same := e.symm.trans ((optimal ok b j).mpr ⟨⟨t,h⟩,no⟩)
      cases same
      exact ⟨t,h,eq⟩

omit [DecidableEq B] in
theorem dead (d : Nat) (b : B) (c : I.Cmd) (k h : I.Reply c → Tree I A)
    (live : ∀ p ∈ g.groups b c, k p.1 = h p.1) :
    project g (d+1) b (.call c k) = project g (d+1) b (.call c h) := by
  apply congrArg (Plan.command c)
  apply sameRecord
  exact fun p mem => congrArg (project g d p.2) (live p mem)

-- Count occurrences. The theorem does not identify equal derivations.
-- It needs no uniqueness premise on the source rule list.
section
omit [DecidableEq B]

private theorem plus (xs ys : List Y) : (xs ++ ys).length = xs.length + ys.length := by
  induction xs with
  | nil => exact (Nat.zero_add _).symm
  | cons x xs ih =>
    change (xs ++ ys).length + 1 = xs.length.succ + ys.length
    rw [ih,Nat.succ_add]

private theorem many (xs : List X) (f : X → Y) : (xs.map f).length = xs.length := by
  induction xs with
  | nil => rfl
  | cons _ _ ih => exact congrArg Nat.succ ih

theorem sum (xs : List X) (f : X → List Y) (n : X → Nat)
    (sizes : ∀ x, (f x).length = n x) :
    (collect f xs).length = xs.foldr (fun x rest => n x + rest) 0 := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rw [collect,plus,sizes,ih]
    rfl

private theorem times (xs : List X) (f : X → List Y) (d : Nat)
    (sizes : ∀ x, (f x).length = d) : (collect f xs).length = xs.length * d := by
  induction xs with
  | nil => exact (Nat.zero_mul _).symm
  | cons x xs ih =>
    rw [collect,plus,sizes,ih,Nat.add_comm,List.length_cons,Nat.succ_mul]

def ways (counts : B → Nat) : List (R × B) → Nat
  | [] => 1
  | p :: ps => counts p.2 * ways counts ps

theorem multiply (label : R → X) (pool : B → List Y) (ps : List (R × B)) :
    (product label pool ps).length = ways (fun z => (pool z).length) ps := by
  induction ps with
  | nil => rfl
  | cons p ps ih =>
    rcases p with ⟨r,z⟩
    rw [product,ways]
    exact times _ _ _ (fun _ => (many _ _).trans ih)

theorem perMove (pool : B → List (Plan I A)) (b : B) (m : Move I A) :
    (emit g pool b m).length = match m with
      | .answer _ => 1
      | .command c => ways (fun z => (pool z).length) (g.groups b c) := by
  cases m with
  | answer _ => rfl
  | command c => exact (many _ _).trans (multiply _ _ _)
end

namespace Controls

-- Both labels lead to the same atom. For each left choice the right one
-- starts over. Choosing once per atom, or reversing the factors, fails.
theorem four :
    product id (fun _ : Unit => [false,true]) [(false,()),(true,())] =
      [[(false,false),(true,false)],[(false,false),(true,true)],
       [(false,true),(true,false)],[(false,true),(true,true)]] := rfl

theorem one (k : Bool → Unit → Bool) :
    record id k [(false,()),(false,())] ≠ [(false,false),(false,true)] := by
  intro e
  change [(false,k false ()),(false,k false ())] = _ at e
  have x := congrArg Prod.snd (List.cons.inj e).1
  have y := congrArg Prod.snd (List.cons.inj (List.cons.inj e).2).1
  exact Bool.noConfusion (x.symm.trans y)

-- A unique initial command has one hard reply and one easy reply.
-- It is safe to delay the answer even at the easy reply. This also
-- revisits the very same belief, so a repeated-state cutoff loses a tie.
inductive State where | start | busy | ready
open State

def advance : State → Bool → State
  | start, true => busy
  | _, _ => ready

def machine : Interface where
  World := State
  Cmd := Unit
  Reply _ := Bool
  step _ w r v := advance w r = v

def game : Game machine Unit State where
  holds b w := b = w
  inhabited b := ⟨b,rfl⟩
  goal w _ := w = ready
  groups b _ := [(false,advance b false),(true,advance b true)]
  replyEq _ := inferInstanceAs (DecidableEq Bool)
  covers _ _ _ _ r _ h _ := by
    cases r
    · exact ⟨_,.head _⟩
    · exact ⟨_,.tail _ (.head _)⟩
  exactGroup b _ r z mem v := by
    have eq : z = advance b r := by
      cases mem with
      | head => rfl
      | tail _ h =>
        cases h with
        | head => rfl
        | tail _ h => cases h
    cases eq
    exact ⟨fun h => ⟨b,rfl,h⟩,fun ⟨_,e,h⟩ => e.symm ▸ h⟩

def wait : Tree machine Unit := .call () (fun _ => .ret ())
def fast : Tree machine Unit := .call () (fun r => match r with | true => wait | false => .ret ())
def slow : Tree machine Unit := .call () (fun _ => wait)

private theorem move (s : State) :
    ∃ r v, machine.step () s r v := ⟨false,advance s false,rfl⟩

private theorem waitOk (s : State) (h : s ≠ start) : wait.must game.goal s := by
  refine ⟨move s,?_⟩
  intro r v step
  change advance s r = v at step
  cases step
  cases s with
  | start => exact False.elim (h rfl)
  | busy => rfl
  | ready => rfl

private theorem initial :
    ¬Wins game 2 start := by
  rintro ⟨t,dep,good⟩
  cases t with
  | ret a =>
    have bad : start = ready := good start rfl
    cases bad
  | call c k =>
    have after := (good start rfl).2 true busy rfl
    have limit := dep true
    cases e : k true with
    | ret a =>
      rw [e] at after
      have bad : busy = ready := after
      cases bad
    | call _ _ =>
      rw [e] at limit
      cases limit

theorem slack :
    Fits game start 3 fast ∧ Fits game start 3 slow ∧ ¬Wins game 2 start ∧
    project game 2 start fast ≠ project game 2 start slow ∧
    Wins game 1 ready ∧ Fits game ready 2 wait := by
  refine ⟨⟨?_,?_⟩,⟨?_,?_⟩,initial,?_,⟨.ret (),trivial,fun _ e => e.symm⟩,
    ⟨fun _ => trivial,fun _ e => e ▸ waitOk ready (by intro h; cases h)⟩⟩
  · intro r
    cases r
    · trivial
    · exact fun _ => trivial
  · rintro _ rfl
    refine ⟨move start,?_⟩
    intro r v step
    change advance start r = v at step
    cases step
    cases r
    · rfl
    · exact waitOk busy (by intro h; cases h)
  · exact fun _ _ => trivial
  · rintro _ rfl
    refine ⟨move start,?_⟩
    intro r v step
    change advance start r = v at step
    cases step
    exact waitOk _ (by cases r <;> intro h <;> cases h)
  · intro h; cases h
end Controls
#print axioms member
#print axioms independent
#print axioms affordable
#print axioms alternative
#print axioms prune
#print axioms accepted
#print axioms call
#print axioms proposal
#print axioms assemble
#print axioms realize
#print axioms exactPlans
#print axioms signedLayer
#print axioms allCheapest
#print axioms dead
#print axioms sum
#print axioms multiply
#print axioms perMove
#print axioms Controls.four
#print axioms Controls.one
#print axioms Controls.slack
end Lion.Forest
