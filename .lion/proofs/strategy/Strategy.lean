import Core
import Signed

/- GF.STRATEGY. A ground atom names a nonempty set of compatible worlds.
   Reuse the public interaction trees of UNIFY and the signed rule evaluator.
   No strategy may branch on a hidden source or target of a transition. -/
namespace Lion.Strategy

variable {I : Interface} {A B : Type}

inductive Move (I : Interface) (A : Type) where
  | answer (a : A)
  | command (c : I.Cmd)

-- B can name just the reachable sets. The finite presentation must cover
-- the actual interface, even for a reply shared by several hidden outcomes.
structure Game (I : Interface) (A B : Type) where
  holds : B → I.World → Prop
  inhabited : ∀ b, ∃ w, holds b w
  goal : Test I A
  groups : B → (c : I.Cmd) → List (I.Reply c × B)
  replyEq : ∀ c, DecidableEq (I.Reply c)
  covers : ∀ b c, (∀ w, holds b w → ∃ r v, I.step c w r v) →
    ∀ w r v, holds b w → I.step c w r v → ∃ z, (r,z) ∈ groups b c
  exactGroup : ∀ b c r z, (r,z) ∈ groups b c →
    ∀ v, holds z v ↔ ∃ w, holds b w ∧ I.step c w r v

variable (g : Game I A B)

def Legal (b : B) : Move I A → Prop
  | .answer a => ∀ w, g.holds b w → g.goal w a
  | .command c => ∀ w, g.holds b w → ∃ r v, I.step c w r v

def Needs (b : B) (ok : B → Prop) : Move I A → Prop
  | .answer _ => True
  | .command c => ∀ pair ∈ g.groups b c, ok pair.2

def Ready (b : B) (ok : B → Prop) := ∃ m, Legal g b m ∧ Needs g b ok m

-- Depth is a bound on commands only. A legal return costs zero.
def Depth : Nat → Tree I A → Prop
  | _, .ret _ => True
  | 0, .call _ _ => False
  | n+1, .call _ k => ∀ r, Depth n (k r)

def first : Tree I A → Move I A
  | .ret a => .answer a
  | .call c _ => .command c

-- k counts rule layers. Zero layers produce nothing, not even an answer.
def Fits (b : B) : Nat → Tree I A → Prop
  | 0, _ => False
  | d+1, t => Depth d t ∧ ∀ w, g.holds b w → t.must g.goal w

def Wins (k : Nat) (b : B) := ∃ t, Fits g b k t

theorem enabled {b : B} {c : I.Cmd} (h : Legal g b (.command c)) :
    ∃ pair, pair ∈ g.groups b c := by
  obtain ⟨w,hw⟩ := g.inhabited b
  obtain ⟨r,v,step⟩ := h w hw
  obtain ⟨z,mem⟩ := g.covers b c h w r v hw step
  exact ⟨(r,z),mem⟩

-- Assemble the public continuation by finite recursion, without choice.
-- Unreachable replies receive a default tree of the same bounded depth.
private theorem assemble {R T : Type} [DecidableEq R] (rows : List (R × B))
    (ok : R → T → Prop) (safe : T → Prop) (base : T) (init : safe base)
    (each : ∀ pair ∈ rows, ∃ t, safe t ∧ ok pair.1 t) :
    ∃ k : R → T, (∀ r, safe (k r)) ∧ ∀ pair ∈ rows, ok pair.1 (k pair.1) := by
  induction rows with
  | nil => exact ⟨fun _ => base, fun _ => init, fun _ h => by cases h⟩
  | cons row rows ih =>
    obtain ⟨t,sound,hit⟩ := each row (.head _)
    obtain ⟨k,good,rest⟩ := ih (fun p h => each p (.tail _ h))
    refine ⟨fun r => if r = row.1 then t else k r,?_,?_⟩
    · intro r; dsimp only; split <;> first | exact sound | exact good _
    · intro p mem
      dsimp only
      split
      · rename_i eq
        rw [eq]; exact hit
      · rename_i ne
        cases mem with
        | head => exact False.elim (ne rfl)
        | tail _ h => exact rest _ h

theorem firstMove (b : B) (k : Nat) (m : Move I A) :
    (∃ t, first t = m ∧ Fits g b (k+1) t) ↔ Legal g b m ∧ Needs g b (Wins g k) m := by
  constructor
  · rintro ⟨t,rfl,depth,all⟩
    cases t with
    | ret a => exact ⟨all,trivial⟩
    | call c next =>
      refine ⟨fun w hw => (all w hw).1,?_⟩
      cases k with
      | zero => cases depth
      | succ k =>
        rintro ⟨r,z⟩ mem
        refine ⟨next r,depth r,?_⟩
        intro v hv
        obtain ⟨w,hw,step⟩ := (g.exactGroup b c r z mem v).mp hv
        exact (all w hw).2 r v step
  · rintro ⟨legal,needs⟩
    cases m with
    | answer a => exact ⟨.ret a,rfl,(by cases k <;> trivial),legal⟩
    | command c =>
      obtain ⟨pair,mem⟩ := enabled g legal
      obtain ⟨t,works⟩ := needs pair mem
      cases k with
      | zero => cases works
      | succ k =>
        letI := g.replyEq c
        let ok (r : I.Reply c) (p : Tree I A) :=
          ∀ w, g.holds b w → ∀ v, I.step c w r v → p.must g.goal v
        have each : ∀ e ∈ g.groups b c, ∃ p, Depth k p ∧ ok e.1 p := by
          rintro ⟨r,z⟩ h
          obtain ⟨p,depth,all⟩ := needs (r,z) h
          exact ⟨p,depth,fun w hw v step =>
            all v ((g.exactGroup b c r z h v).mpr ⟨w,hw,step⟩)⟩
        obtain ⟨next,depth,all⟩ := assemble (g.groups b c) ok (Depth k) t works.1 each
        refine ⟨.call c next,rfl,depth,?_⟩
        intro w hw
        refine ⟨legal w hw,?_⟩
        intro r v step
        obtain ⟨z,h⟩ := g.covers b c legal w r v hw step
        exact all (r,z) h w hw v step

theorem decision (k : Nat) (b : B) : Wins g (k+1) b ↔ Ready g b (Wins g k) := by
  constructor
  · rintro ⟨t,h⟩
    exact ⟨first t,(firstMove g b k _).mp ⟨t,rfl,h⟩⟩
  · rintro ⟨m,h⟩
    obtain ⟨t,_,ok⟩ := (firstMove g b k m).mpr h
    exact ⟨t,ok⟩

theorem monotone {p q : B → Prop} (sub : ∀ z, p z → q z) (b : B) :
    Ready g b p → Ready g b q := by
  rintro ⟨m,h,needs⟩
  refine ⟨m,h,?_⟩
  cases m with
  | answer _ => trivial
  | command _ => exact fun x hx => sub x.2 (needs x hx)

theorem more (k : Nat) (b : B) : Wins g k b → Wins g (k+1) b := by
  induction k generalizing b with
  | zero => rintro ⟨_,h⟩; cases h
  | succ k ih => exact fun h => (decision g _ _).mpr (monotone g ih b ((decision g k b).mp h))

-- One row per legal decision. Uniqueness of occurrences is unnecessary
-- for truth, so the theorem also tolerates duplicate enumeration.
structure Table where
  atoms : List B
  all : Signed.Complete atoms
  rows : List (B × Move I A)
  exact : ∀ b m, (b,m) ∈ rows ↔ Legal g b m

def premises (b : B) : Move I A → List (Signed.Lit B)
  | .answer _ => []
  | .command c => (g.groups b c).map fun p => .pos p.2

def compile (rows : List (B × Move I A)) : List (Signed.Clause B) :=
  rows.map fun p => ⟨p.1,premises g p.1 p.2⟩

private theorem allRows {R : Type} (xs : List (R × B)) (p q : Signed.Val B) :
    Signed.body Signed.scalar p q (xs.map fun x => .pos x.2) = true ↔
    ∀ x ∈ xs, p x.2 = true := by
  induction xs with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => rfl⟩
  | cons x xs ih =>
    change (p x.2 && Signed.body Signed.scalar p q _) = true ↔ _
    constructor
    · intro h y mem
      cases e : p x.2 with
      | false => rw [e] at h; cases h
      | true =>
        rw [e] at h
        cases mem with
        | head => exact e
        | tail _ m => exact ih.mp h _ m
    · intro h
      rw [h x (.head _)]
      exact ih.mpr (fun y m => h y (.tail _ m))

theorem required (b : B) (m : Move I A) (p q : Signed.Val B) :
    Signed.body Signed.scalar p q (premises g b m) = true ↔ Needs g b (fun z => p z) m := by
  cases m with
  | answer _ => exact ⟨fun _ => trivial,fun _ => rfl⟩
  | command c => exact allRows (g.groups b c) p q

private theorem alternatives (x y : Bool) : (x || y) = true ↔ x = true ∨ y = true := by
  cases x <;> cases y <;> decide

variable (tab : Table g)

section
variable [DecidableEq B]

theorem entries (rows : List (B × Move I A)) (p q : Signed.Val B) (b : B) :
    Signed.step Signed.scalar p q (compile g rows) b = true ↔
    p b = true ∨ ∃ m, (b,m) ∈ rows ∧ Needs g b (fun z => p z) m := by
  induction rows with
  | nil =>
    constructor
    · exact Or.inl
    · rintro (old | ⟨_,mem,_⟩)
      · exact old
      · cases mem
  | cons row rows ih =>
    rcases row with ⟨x,m⟩
    dsimp only [compile,List.map_cons,Signed.step]
    by_cases e : x = b
    · subst x
      rw [if_pos rfl]
      constructor
      · intro h
        rcases (alternatives _ _).mp h with head | tail
        · exact .inr ⟨m,.head _,(required g b m p q).mp head⟩
        rcases ih.mp tail with old | ⟨d,mem,ok⟩
        · exact .inl old
        · exact .inr ⟨d,.tail _ mem,ok⟩
      · intro h
        apply (alternatives _ _).mpr
        rcases h with old | ⟨d,mem,ok⟩
        · exact .inr (ih.mpr (.inl old))
        cases mem with
        | head => exact .inl ((required g b m p q).mpr ok)
        | tail _ prior => exact .inr (ih.mpr (.inr ⟨d,prior,ok⟩))
    · rw [if_neg e]
      constructor
      · intro h
        rcases ih.mp h with old | ⟨d,mem,ok⟩
        · exact .inl old
        · exact .inr ⟨d,.tail _ mem,ok⟩
      · rintro (old | ⟨d,mem,ok⟩)
        · exact ih.mpr (.inl old)
        cases mem with
        | head => exact False.elim (e rfl)
        | tail _ prior => exact ih.mpr (.inr ⟨d,prior,ok⟩)

theorem enabledStep (p q : Signed.Val B) (b : B) :
    Signed.step Signed.scalar p q (compile g tab.rows) b = true ↔
    p b = true ∨ Ready g b (fun z => p z) := by
  apply (entries g tab.rows p q b).trans
  constructor
  · rintro (old | ⟨m,mem,ok⟩)
    · exact .inl old
    · exact .inr ⟨m,(tab.exact b m).mp mem,ok⟩
  · rintro (old | ⟨m,h,ok⟩)
    · exact .inl old
    · exact .inr ⟨m,(tab.exact b m).mpr h,ok⟩

def empty : Signed.Val B := fun _ => false

def layer (q : Signed.Val B) := Signed.inner Signed.scalar (compile g tab.rows) empty q

-- Empty input supplies no fact. A legal public return first appears
-- after one round. The opposite bound can be arbitrary for positive rules.
theorem derivable (q : Signed.Val B) (k : Nat) (b : B) :
    layer g tab q k b = true ↔ Wins g k b := by
  induction k generalizing b with
  | zero =>
    constructor
    · intro h; cases h
    · rintro ⟨_,h⟩; cases h
  | succ k ih =>
    apply (enabledStep g tab (layer g tab q k) q b).trans
    constructor
    · rintro (old | step)
      · exact more g k b ((ih b).mp old)
      exact (decision g k b).mpr (monotone g (fun z => (ih z).mp) b step)
    · intro win
      exact .inr (monotone g (fun z => (ih z).mpr) b ((decision g k b).mp win))

theorem saturated (q : Signed.Val B) (b : B) :
    layer g tab q tab.atoms.length b = true ↔ ∃ d, Wins g (d+1) b := by
  constructor
  · intro hit
    exact ⟨_,more g _ b ((derivable g tab q _ b).mp hit)⟩
  · rintro ⟨d,h⟩
    have fixed := Signed.innerFixed (compile g tab.rows) empty q tab.all
    have closed := Signed.minimal (compile g tab.rows) empty q (d+1)
      (x:=layer g tab q tab.atoms.length) (fun _ h => by cases h)
      (fun z hv => (fixed z).trans hv)
    exact closed b ((derivable g tab q _ b).mpr h)

def result (k : Nat) := Signed.run Signed.scalar (compile g tab.rows) empty tab.atoms.length k

theorem bothBounds (k : Nat) (b : B) :
    ((result g tab (k+1)).lo b = true ↔ ∃ d, Wins g (d+1) b) ∧
    ((result g tab (k+1)).hi b = true ↔ ∃ d, Wins g (d+1) b) :=
  ⟨saturated g tab (result g tab k).hi b,saturated g tab (result g tab k).lo b⟩
end

-- Local ranks use none for infinity, not for zero. Check all enabled
-- commands, including losing competitors and edges back to the same atom.
abbrev Rank (B : Type) := B → Option Nat
def Under (k : Nat) (x : Option Nat) := ∃ d, x = some d ∧ d < k

def larger (a b : Nat) := if a ≤ b then b else a

def worst {R : Type} (rank : Rank B) : List (R × B) → Option Nat
  | [] => some 0
  | (_,z) :: xs =>
    match rank z, worst rank xs with
    | some a, some b => some (larger (a+1) b)
    | _, _ => none

def price (rank : Rank B) (b : B) : Move I A → Option Nat
  | .answer _ => some 0
  | .command c => worst rank (g.groups b c)

-- A finite rank has a realizing choice and is at most every finite
-- offer. An infinite rank forbids every finite offer.
def Local (rank : Rank B) :=
  ∀ b, (∀ d, rank b = some d → ∃ m, Legal g b m ∧ price g rank b m = some d) ∧
    (∀ m d, Legal g b m → price g rank b m = some d →
       ∃ e, rank b = some e ∧ e ≤ d)

private theorem belowMax (a b k : Nat) :
    larger a b < k ↔ a < k ∧ b < k := by
  unfold larger
  split
  · rename_i h
    exact ⟨fun lt => ⟨Nat.lt_of_le_of_lt h lt,lt⟩,fun p => p.2⟩
  · rename_i h
    exact ⟨fun lt => ⟨lt,Nat.lt_trans (Nat.lt_of_not_le h) lt⟩,fun p => p.1⟩

private theorem belowSome (k d : Nat) : Under k (some d) ↔ d < k := by
  constructor
  · rintro ⟨_,e,h⟩; cases e; exact h
  · exact fun h => ⟨_,rfl,h⟩

private theorem worstBound {R : Type} (rank : Rank B) (xs : List (R × B)) (k : Nat) :
    Under (k+1) (worst rank xs) ↔ ∀ x ∈ xs, Under k (rank x.2) := by
  induction xs with
  | nil => exact ⟨fun _ _ h => (by cases h),fun _ => ⟨0,rfl,Nat.zero_lt_succ k⟩⟩
  | cons x xs ih =>
    rcases x with ⟨r,z⟩
    dsimp only [worst]
    constructor
    · intro h x mem
      rcases h with ⟨d,e,lt⟩
      cases a : rank z <;> cases b : worst rank xs <;> rw [a,b] at e <;> cases e
      obtain ⟨left,right⟩ := (belowMax _ _ _).mp lt
      cases mem with
      | head => exact ⟨_,a,Nat.succ_lt_succ_iff.mp left⟩
      | tail _ hx => exact ih.mp ⟨_,b,right⟩ _ hx
    · intro h
      obtain ⟨a,ea,la⟩ := h (r,z) (.head _)
      obtain ⟨b,eb,lb⟩ := ih.mpr (fun x m => h x (.tail _ m))
      change rank z = some a at ea
      rw [ea,eb]
      exact ⟨_,rfl,(belowMax _ _ _).mpr ⟨Nat.succ_lt_succ la,lb⟩⟩

theorem priceBound (rank : Rank B) (k : Nat) (b : B) (m : Move I A) :
    Under (k+1) (price g rank b m) ↔ Needs g b (fun z => Under k (rank z)) m := by
  cases m with
  | answer _ => exact ⟨fun _ => trivial,fun _ => ⟨0,rfl,Nat.zero_lt_succ k⟩⟩
  | command c => exact worstBound rank (g.groups b c) k

variable {g} {rank : Rank B}

theorem threshold (ok : Local g rank) (k : Nat) (b : B) :
    Under (k+1) (rank b) ↔ Ready g b (fun z => Under k (rank z)) := by
  constructor
  · rintro ⟨d,e,lt⟩
    obtain ⟨m,h,v⟩ := (ok b).1 d e
    exact ⟨m,h,(priceBound g rank k b m).mp ⟨d,v,lt⟩⟩
  · rintro ⟨m,h,possible⟩
    obtain ⟨d,e,lt⟩ := (priceBound g rank k b m).mpr possible
    obtain ⟨j,r,le⟩ := (ok b).2 m d h e
    exact ⟨j,r,Nat.lt_of_le_of_lt le lt⟩

theorem certified (ok : Local g rank) (k : Nat) (b : B) :
    Under k (rank b) ↔ Wins g k b := by
  induction k generalizing b with
  | zero =>
    constructor
    · rintro ⟨d,_,bad⟩; exact False.elim (Nat.not_lt_zero d bad)
    · rintro ⟨_,bad⟩; cases bad
  | succ k ih =>
    apply (threshold ok k b).trans
    apply Iff.trans _ (decision g k b).symm
    exact ⟨monotone g (fun z => (ih z).mp) b,monotone g (fun z => (ih z).mpr) b⟩

theorem optimal (ok : Local g rank) (b : B) (d : Nat) :
    rank b = some d ↔ Wins g (d+1) b ∧ ¬Wins g d b := by
  constructor
  · intro e
    refine ⟨(certified ok _ b).mp ⟨_,e,Nat.lt_succ_self d⟩,?_⟩
    intro cheaper
    have bad := (certified ok _ b).mpr cheaper
    rw [e] at bad
    exact Nat.lt_irrefl d ((belowSome _ _).mp bad)
  · rintro ⟨wins,lower⟩
    obtain ⟨j,e,lt⟩ := (certified ok _ b).mpr wins
    have le : d ≤ j := Nat.le_of_not_lt (fun l => lower ((certified ok _ b).mp ⟨_,e,l⟩))
    rw [e,Nat.le_antisymm (Nat.lt_succ_iff.mp lt) le]

theorem impossible (ok : Local g rank) (b : B) :
    rank b = none ↔ ¬∃ d, Wins g (d+1) b := by
  constructor
  · rintro e ⟨d,h⟩
    obtain ⟨_,bad,_⟩ := (certified ok _ b).mpr h
    rw [e] at bad
    cases bad
  · intro h
    cases e : rank b with
    | none => rfl
    | some d => exact False.elim (h ⟨d,((optimal ok b d).mp e).1⟩)

theorem ties (ok : Local g rank) (b : B) (d : Nat) (best : rank b = some d)
    (m : Move I A) :
    (Legal g b m ∧ price g rank b m = some d) ↔
    ∃ t, first t = m ∧ Fits g b (d+1) t := by
  have adjust {p q : B → Prop} (h : ∀ z, p z → q z) : Needs g b p m → Needs g b q m := by
    cases m with
    | answer _ => exact id
    | command _ => exact fun needs x hx => h x.2 (needs x hx)
  apply Iff.trans _ (firstMove g b d m).symm
  constructor
  · rintro ⟨legal,cost⟩
    exact ⟨legal,adjust (fun z => (certified ok d z).mp)
      ((priceBound g rank d b m).mp ⟨d,cost,Nat.lt_succ_self d⟩)⟩
  · rintro ⟨legal,needs⟩
    obtain ⟨j,cost,lt⟩ := (priceBound g rank d b m).mpr
      (adjust (fun z => (certified ok d z).mpr) needs)
    obtain ⟨i,e,le⟩ := (ok b).2 m j legal cost
    rw [best] at e
    cases e
    exact ⟨legal,cost.trans (congrArg some (Nat.le_antisymm (Nat.lt_succ_iff.mp lt) le))⟩

-- Conversely exact depth information satisfies the local equation. The
-- checker therefore does not need to replay the generating fixed point.
theorem localOfExact (h : ∀ k b, Under k (rank b) ↔ Wins g k b) : Local g rank := by
  have offer (b : B) (m : Move I A) (d : Nat) (legal : Legal g b m)
      (cost : price g rank b m = some d) : ∃ i, rank b = some i ∧ i ≤ d := by
    have ready : Ready g b (fun z => Under d (rank z)) :=
      ⟨m,legal,(priceBound g rank d b m).mp ⟨d,cost,Nat.lt_succ_self _⟩⟩
    obtain ⟨i,e,lt⟩ := (h (d+1) b).mpr
      ((decision g d b).mpr (monotone g (fun z => (h d z).mp) b ready))
    exact ⟨i,e,Nat.lt_succ_iff.mp lt⟩
  intro b
  refine ⟨?_,offer b⟩
  intro d wins
  have possible := (h (d+1) b).mp ⟨d,wins,Nat.lt_succ_self d⟩
  obtain ⟨m,leg,needs⟩ := monotone g (fun z => (h d z).mpr) b
    ((decision g d b).mp possible)
  obtain ⟨j,cost,lt⟩ := (priceBound g rank d b m).mpr needs
  obtain ⟨i,e,le⟩ := offer b m j leg cost
  rw [wins] at e
  cases e
  exact ⟨m,leg,cost.trans (congrArg some (Nat.le_antisymm (Nat.lt_succ_iff.mp lt) le))⟩

def earliest (seen : Nat → Bool) : Nat → Option Nat
  | 0 => none
  | k+1 =>
    match earliest seen k with
    | some d => some d
    | none => if seen (k+1) then some k else none

private theorem weaken {i j : Nat} {b : B} (le : i ≤ j) (h : Wins g i b) : Wins g j b := by
  induction le with
  | refl => exact h
  | step _ ih => exact more g _ b ih

section
variable [DecidableEq B]
variable (g : Game I A B) (tab : Table g)

def ranks (k : Nat) (b : B) : Option Nat :=
  earliest (fun i => layer g tab empty i b) k

theorem discovery (k : Nat) (b : B) :
    match ranks g tab k b with
    | none => ¬Wins g k b
    | some d => d < k ∧ Wins g (d+1) b ∧ ¬Wins g d b := by
  induction k with
  | zero => rintro ⟨_,h⟩; cases h
  | succ k ih =>
    unfold ranks at ih ⊢
    rw [earliest]
    cases e : earliest (fun i => layer g tab empty i b) k with
    | some d =>
      rw [e] at ih
      exact ⟨Nat.lt_succ_of_lt ih.1,ih.2⟩
    | none =>
      rw [e] at ih
      dsimp only
      cases hit : layer g tab empty (k+1) b with
      | true => exact ⟨Nat.lt_succ_self _,(derivable g tab _ _ b).mp hit,ih⟩
      | false =>
        intro ok
        have bad := (derivable g tab empty _ b).mpr ok
        rw [hit] at bad; cases bad

theorem computed (k : Nat) (b : B) :
    Under k (ranks g tab tab.atoms.length b) ↔ Wins g k b := by
  have found := discovery g tab tab.atoms.length b
  cases e : ranks g tab tab.atoms.length b with
  | none =>
    rw [e] at found
    constructor
    · rintro ⟨_,bad,_⟩; cases bad
    · intro win
      have yes := (saturated g tab empty b).mpr ⟨k,more g k b win⟩
      exact False.elim (found ((derivable g tab _ _ b).mp yes))
  | some d =>
    rw [e] at found
    apply (belowSome k d).trans
    constructor
    · exact fun lt => weaken lt found.2.1
    · intro win
      rcases Nat.lt_or_ge d k with lt | le
      · exact lt
      · exact False.elim (found.2.2 (weaken le win))

theorem checks : Local g (ranks g tab tab.atoms.length) :=
  localOfExact (computed g tab)
end

namespace Controls

-- A sensor preserving the hidden bit but always reporting the same
-- symbol. Even unlimited repetitions cannot make the two answers one.
def blind : Interface where
  World := Bool
  Cmd := Unit
  Reply _ := Unit
  step _ w _ v := w = v

def goal : Test blind Bool := fun w a => w = a

theorem individual (w : Bool) : (Tree.ret w : Tree blind Bool).must goal w := rfl

theorem merged (t : Tree blind Bool) : ¬∀ w, t.must goal w := by
  induction t with
  | ret a =>
    intro h
    have l : false = a := h false
    have r : true = a := h true
    have bad := l.trans r.symm
    cases bad
  | call _ _ ih =>
    intro h
    exact ih () (fun w => (h w).2 () w rfl)

def partialSensor : Interface where
  World := Bool
  Cmd := Unit
  Reply _ := Unit
  step _ w _ v := w = true ∧ w = v

theorem blocked :
    let t := (Tree.call () (fun _ => .ret true) : Tree partialSensor Bool)
    let accept : Test partialSensor Bool := fun _ _ => True
    t.must accept true ∧ ¬t.must accept false := by
  refine ⟨⟨⟨(),true,rfl,rfl⟩,fun _ _ _ => trivial⟩,?_⟩
  rintro ⟨⟨_,_,bad,_⟩,_⟩
  cases bad

theorem worstCase :
    worst (fun b => if b then some 3 else some 0) [((),false),((),true)] = some 4 ∧
    worst (fun b => if b then none else some 0) [((),false),((),true)] = none :=
  ⟨rfl,rfl⟩

end Controls

#print axioms enabled
#print axioms firstMove
#print axioms decision
#print axioms monotone
#print axioms more
#print axioms required
#print axioms entries
#print axioms enabledStep
#print axioms derivable
#print axioms saturated
#print axioms bothBounds
#print axioms priceBound
#print axioms threshold
#print axioms certified
#print axioms optimal
#print axioms impossible
#print axioms ties
#print axioms localOfExact
#print axioms discovery
#print axioms computed
#print axioms checks
#print axioms Controls.individual
#print axioms Controls.merged
#print axioms Controls.blocked
#print axioms Controls.worstCase

end Lion.Strategy
