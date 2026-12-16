import Std

/- GF.TRACE models the prefix traversal in make-true.json and reconstruct.
   Each node is a path. Its children are the permitted unused actions in
   their original order. The world is restored before each assessment.
   A visit retains the full assessment, including opaque diagnostics.
   Both methods derive price from the incumbent and visited from the log. -/
namespace Lion.Trace

inductive Verdict where | goal | blocked | openPath

structure Assessment (E : Type) where
  verdict : Verdict
  detail : E

inductive Forest (P : Type) where
  | nil
  | node (path : P) (children siblings : Forest P)

variable {P E : Type}

abbrev Visit (P E : Type) := P × Assessment E
abbrev Oracle (P E : Type) := P → Assessment E

structure Result (P E : Type) where
  best : Option P
  visits : List (Visit P E)
  cut : Bool

def start : Result P E := ⟨none,[],false⟩

def log (s : Result P E) (p : P) (v : Assessment E) : Result P E :=
  {s with visits := s.visits ++ [(p,v)]}

def stop (s : Result P E) := {s with cut := true}

variable (cost : P → Nat) (measure check : Oracle P E) (budget : Nat)

def improves (p : P) : Option P → Bool
  | none => true
  | some incumbent => decide (cost p < cost incumbent)

-- Recursive descent. A propagated cut makes the remaining reduction inert.
def search : Forest P → Result P E → Result P E
  | .nil,s => s
  | .node p kids rest,s =>
    if s.cut then s
    else if improves cost p s.best then
      if s.visits.length = budget then stop s
      else
        let a := measure p
        let seen := log s p a
        let next := match a.verdict with
          | .goal => {seen with best := some p}
          | .blocked => seen
          | .openPath => search kids seen
        search rest next
    else search rest s

-- Head is top of stack. Pushing last through first places the first
-- sibling on top. The structural fuel counts *pops*, including skips.
-- Only an actual assessment consumes the external budget.
abbrev Pending (P : Type) := List (P × Forest P)

def push : Forest P → Pending P → Pending P
  | .nil,k => k
  | .node p kids rest,k => (p,kids) :: push rest k

def size : Forest P → Nat
  | .nil => 0
  | .node _ kids rest => (size kids + size rest) + 1

def pop (p : P) (kids : Forest P) (k : Pending P) (s : Result P E) :
    Pending P × Result P E :=
  let skip := match s.best with
    | none => false
    | some q => decide (cost p ≥ cost q)
  if skip then (k,s)
  else if s.visits.length = budget then ([],stop s)
  else
    let a := check p
    let seen := log s p a
    match a.verdict with
    | .goal => (k,{seen with best := some p})
    | .blocked => (k,seen)
    | .openPath => (push kids k,seen)

def machine : Nat → Pending P → Result P E → Option (Result P E)
  | _,[],s => some s
  | 0,_ :: _,s => if s.cut then some s else none
  | n+1,(p,kids) :: k,s =>
    if s.cut then some s
    else
      let out := pop cost check budget p kids k s
      machine n out.1 out.2

def verify (f : Forest P) (visits : List (Visit P E)) (answer : Result P E) :=
  machine cost check budget (size f) (push f []) start = some answer ∧
  visits = answer.visits

theorem halt (f : Forest P) (s : Result P E) (h : s.cut = true) :
    search cost measure budget f s = s := by
  cases f with
  | nil => rfl
  | node _ _ _ => rw [search,if_pos h]

theorem stopped (n : Nat) (k : Pending P) (s : Result P E) (h : s.cut = true) :
    machine cost check budget n k s = some s := by
  cases k with
  | nil => cases n <;> rfl
  | cons x xs =>
    rcases x with ⟨p,kids⟩
    cases n <;> rw [machine,if_pos h]

theorem skip (p : P) (q : Option P) :
    (match q with
      | none => false
      | some x => decide (cost p ≥ cost x)) = !improves cost p q := by
  cases q with
  | none => rfl
  | some x =>
    change decide (cost x ≤ cost p) = !improves cost p (some x)
    cases Nat.lt_or_ge (cost p) (cost x) with
    | inl h =>
      rw [improves,decide_eq_true h,decide_eq_false (Nat.not_le_of_lt h)]
      rfl
    | inr h =>
      rw [improves,decide_eq_true h,decide_eq_false (Nat.not_lt_of_ge h)]
      rfl

-- The continuation lemma gives extra fuel to unused siblings and
-- unexpanded subtrees. No path consumes fuel as an assessment budget.
theorem continuation (same : ∀ p, check p = measure p) (f : Forest P) (s : Result P E)
    (k : Pending P) (base : Nat) (answer : Result P E)
    (tail : ∀ n, base ≤ n →
      machine cost check budget n k (search cost measure budget f s) = some answer)
    (fuel : Nat) (enough : size f + base ≤ fuel) :
    machine cost check budget fuel (push f k) s = some answer := by
  induction f generalizing s k base fuel with
  | nil => rw [size,Nat.zero_add] at enough; exact tail fuel enough
  | node p kids rest inner outer =>
    rw [size,Nat.succ_add] at enough
    cases fuel with
    | zero => cases enough
    | succ n =>
      have room := Nat.le_of_succ_le_succ enough
      rw [Nat.add_assoc] at room
      have later := Nat.le_trans (Nat.le_add_left _ _) room
      rw [push,machine]
      rw [search] at tail
      by_cases cut : s.cut = true
      · rw [if_pos cut]
        rw [if_pos cut] at tail
        have done := tail base (Nat.le_refl _)
        rw [stopped _ _ _ _ _ _ cut] at done
        exact done
      rw [if_neg cut] at tail ⊢
      dsimp only [pop]
      rw [skip]
      cases cheaper : improves cost p s.best with
      | false =>
        rw [if_neg (by rw [cheaper]; intro h; cases h)] at tail
        exact outer s k base tail n later
      | true =>
        rw [if_pos cheaper] at tail
        rw [if_neg (show ¬(!true) = true by intro h; cases h)]
        by_cases exhausted : s.visits.length = budget
        · rw [if_pos exhausted] at tail
          have done := tail base (Nat.le_refl _)
          rw [stopped _ _ _ _ _ _ rfl] at done
          rw [if_pos exhausted]
          cases n <;> exact done
        rw [if_neg exhausted] at tail
        rw [if_neg exhausted,same p]
        dsimp only at tail
        cases verdict : (measure p).verdict <;> rw [verdict] at tail
        · exact outer _ k base tail n later
        · exact outer _ k base tail n later
        · exact inner _ (push rest k) (size rest + base) (outer _ k base tail) n room

theorem stack (same : ∀ p, check p = measure p) (f : Forest P) (s : Result P E) :
    machine cost check budget (size f) (push f []) s =
      some (search cost measure budget f s) := by
  apply continuation cost measure check budget same f s [] 0 _ _ _ (Nat.le_refl _)
  intro n _
  cases n <;> rfl

theorem checked (same : ∀ p, check p = measure p) (f : Forest P)
    (visits : List (Visit P E)) (answer : Result P E) :
    verify cost check budget f visits answer ↔
      answer = search cost measure budget f start ∧ visits = answer.visits := by
  unfold verify
  rw [stack cost measure check budget same]
  exact ⟨fun h => ⟨(Option.some.inj h.1).symm,h.2⟩,
    fun h => ⟨congrArg some h.1.symm,h.2⟩⟩

-- Independent specification for completed searches. Visit every reachable
-- candidate in preorder with no price cutoff or budget. Only open nodes
-- can be extended. A strict comparison keeps the first minimum on a tie.
def firstMinimum : Forest P → Option P → Option P
  | .nil,b => b
  | .node p kids rest,b =>
    match (measure p).verdict with
    | .goal => firstMinimum rest (if improves cost p b then some p else b)
    | .blocked => firstMinimum rest b
    | .openPath => firstMinimum rest (firstMinimum kids b)

def Increasing : Nat → Forest P → Prop
  | _,.nil => True
  | lo,.node p kids rest =>
    lo ≤ cost p ∧ Increasing (cost p) kids ∧ Increasing lo rest

theorem noBetter (f : Forest P) (q : P) (lo : Nat) (prices : Increasing cost lo f)
    (cheap : cost q ≤ lo) : firstMinimum cost measure f (some q) = some q := by
  induction f generalizing lo with
  | nil => rfl
  | node p kids rest inner outer =>
    obtain ⟨root,hk,hr⟩ := prices
    have le := Nat.le_trans cheap root
    have skipP : improves cost p (some q) = false :=
      decide_eq_false (Nat.not_lt_of_ge le)
    rw [firstMinimum]
    cases h : (measure p).verdict with
    | goal => rw [skipP]; exact outer lo hr cheap
    | blocked => exact outer lo hr cheap
    | openPath =>
      rw [inner (cost p) hk le]
      exact outer lo hr cheap

theorem uncut (f : Forest P) (s : Result P E)
    (done : (search cost measure budget f s).cut = false) : s.cut = false := by
  cases cut : s.cut with
  | false => rfl
  | true =>
    rw [halt _ _ _ _ _ cut,cut] at done
    cases done

theorem complete (f : Forest P) (s : Result P E) (lo : Nat)
    (prices : Increasing cost lo f)
    (done : (search cost measure budget f s).cut = false) :
    (search cost measure budget f s).best = firstMinimum cost measure f s.best := by
  induction f generalizing s lo with
  | nil => rfl
  | node p kids rest inner outer =>
    obtain ⟨_,hk,hr⟩ := prices
    have active := uncut _ _ _ _ _ done
    rw [search,active] at done ⊢
    rw [firstMinimum]
    cases better : improves cost p s.best with
    | false =>
      rw [better] at done
      have ih := outer s lo hr done
      cases verdict : (measure p).verdict with
      | goal => exact ih
      | blocked => exact ih
      | openPath =>
        have same : firstMinimum cost measure kids s.best = s.best := by
          cases e : s.best with
          | none => rw [e] at better; cases better
          | some q =>
            rw [e,improves] at better
            exact noBetter _ _ _ _ _ hk (Nat.le_of_not_lt (of_decide_eq_false better))
        rw [same]
        exact ih
    | true =>
      rw [better] at done
      by_cases exhausted : s.visits.length = budget
      · rw [if_pos exhausted] at done
        cases done
      rw [if_neg exhausted] at done ⊢
      dsimp only at done ⊢
      cases verdict : (measure p).verdict <;> rw [verdict] at done
      · exact outer _ lo hr done
      · exact outer _ lo hr done
      · have before := uncut _ _ _ rest _ done
        have inside := inner _ (cost p) hk before
        exact (outer _ lo hr done).trans (congrArg (firstMinimum cost measure rest) inside)

-- The coverage checker compares sets of path keys, not their order.
-- For each strictly cheaper key x, account for every open parent even if
-- that parent itself no longer lies under the final bound.
variable (child : P → P → Prop)

def due (x : P) : Pending P → Prop
  | [] => False
  | (p,_) :: k => p = x ∨ due x k

def Follows : Forest P → Prop
  | .nil => True
  | .node p kids rest =>
    (∀ x, due x (push kids []) ↔ child p x) ∧ Follows kids ∧ Follows rest

def found (test : Visit P E → Prop) : List (Visit P E) → Prop
  | [] => False
  | v :: vs => test v ∨ found test vs

def seen (x : P) (s : Result P E) := found (fun v => v.1 = x) s.visits
def owed (x : P) (s : Result P E) :=
  found (fun v => v.2.verdict = .openPath ∧ child v.1 x) s.visits

def balance (root : Prop) (x : P) (s : Result P E) (k : Pending P) :=
  (seen x s ∨ due x k) ↔ (root ∨ owed child x s)

theorem pending (x : P) (kids : Forest P) (k : Pending P) :
    due x (push kids k) ↔ due x (push kids []) ∨ due x k := by
  induction kids with
  | nil => exact ⟨Or.inr,fun h => h.elim False.elim id⟩
  | node p _ rest _ ih =>
    exact (or_congr_right ih).trans or_assoc.symm

theorem logged (test : Visit P E → Prop) (vs : List (Visit P E)) (v : Visit P E) :
    found test (vs ++ [v]) ↔ found test vs ∨ test v := by
  induction vs with
  | nil => exact ⟨fun h => h.elim Or.inr False.elim,fun h => h.elim False.elim Or.inl⟩
  | cons a vs ih => exact (or_congr_right ih).trans or_assoc.symm

def newly (a : Assessment E) (kids : Forest P) (k : Pending P) :=
  match a.verdict with
  | .openPath => push kids k
  | _ => k

theorem afterVisit (x p : P) (kids : Forest P) (k : Pending P)
    (edges : due x (push kids []) ↔ child p x) (a : Assessment E) :
    due x (newly a kids k) ↔ (a.verdict = .openPath ∧ child p x) ∨ due x k := by
  unfold newly
  cases a.verdict with
  | goal | blocked =>
    exact ⟨Or.inr,fun h => h.elim (fun ⟨e,_⟩ => by cases e) id⟩
  | openPath =>
    exact (pending _ _ _).trans
      (or_congr_left ⟨fun h => ⟨rfl,edges.mp h⟩,fun h => edges.mpr h.2⟩)

theorem update (x p : P) (kids : Forest P) (k : Pending P)
    (edges : due x (push kids []) ↔ child p x) (a : Assessment E)
    (s : Result P E) (root : Prop)
    (before : balance child root x s ((p,kids) :: k)) :
    balance child root x (log s p a) (newly a kids k) := by
  have visited : seen x (log s p a) ↔ seen x s ∨ p = x := logged _ _ _
  have required : owed child x (log s p a) ↔
      owed child x s ∨ (a.verdict = .openPath ∧ child p x) := logged _ _ _
  have now := afterVisit child x p kids k edges a
  constructor
  · intro h
    have was : (seen x s ∨ due x ((p,kids) :: k)) ∨
        (a.verdict = .openPath ∧ child p x) := by
      rcases h with vis | todo
      · rcases visited.mp vis with old | here
        · exact .inl (.inl old)
        · exact .inl (.inr (.inl here))
      · rcases now.mp todo with added | old
        · exact .inr added
        · exact .inl (.inr (.inr old))
    rcases was with old | added
    · exact (before.mp old).imp_right (fun o => required.mpr (.inl o))
    · exact .inr (required.mpr (.inr added))
  · intro h
    have was : (root ∨ owed child x s) ∨ (a.verdict = .openPath ∧ child p x) :=
      or_assoc.mpr (h.imp_right required.mp)
    rcases was with old | added
    · rcases before.mpr old with v | todo
      · exact .inl (visited.mpr (.inl v))
      rcases todo with here | later
      · exact .inl (visited.mpr (.inr here))
      · exact .inr (now.mpr (.inr later))
    · exact .inr (now.mpr (.inl added))

private theorem trans (x p : P) (b : Option P) (hx : improves cost x (some p) = true)
    (hp : improves cost p b = true) : improves cost x b = true := by
  cases b with
  | none => rfl
  | some q =>
    exact decide_eq_true (Nat.lt_trans (of_decide_eq_true hx) (of_decide_eq_true hp))

theorem carry (x : P) (root : Prop) (f : Forest P) (s : Result P E) (k : Pending P)
    (edges : Follows child f)
    (done : (search cost measure budget f s).cut = false)
    (cheap : improves cost x (search cost measure budget f s).best = true) :
    improves cost x s.best = true ∧ (balance child root x s (push f k) →
      balance child root x (search cost measure budget f s) k) := by
  induction f generalizing k s with
  | nil => exact ⟨cheap,id⟩
  | node p kids rest inner outer =>
    obtain ⟨here,below,later⟩ := edges
    have active := uncut _ _ _ _ _ done
    rw [search,active] at done cheap ⊢
    cases better : improves cost p s.best with
    | false =>
      rw [better] at done cheap
      obtain ⟨old,next⟩ := outer s k later done cheap
      refine ⟨old,fun prior => next ?_⟩
      have ne : p ≠ x := by
        intro e; rw [e,old] at better; cases better
      exact (or_congr_right (show due x (push rest k) ↔ p = x ∨ due x (push rest k)
        from ⟨Or.inr,fun h => h.elim (fun e => False.elim (ne e)) id⟩)).trans prior
    | true =>
      rw [better] at done cheap
      by_cases exhausted : s.visits.length = budget
      · rw [if_pos exhausted] at done
        cases done
      rw [if_neg exhausted] at done cheap ⊢
      dsimp only at done cheap ⊢
      have advance := update child x p kids (push rest k) (here x) (measure p) s root
      unfold newly at advance
      cases verdict : (measure p).verdict <;> rw [verdict] at done cheap advance
      · obtain ⟨middle,next⟩ := outer _ k later done cheap
        exact ⟨trans cost x p s.best middle better,fun prev => next (advance prev)⟩
      · obtain ⟨middle,next⟩ := outer _ k later done cheap
        exact ⟨middle,fun prev => next (advance prev)⟩
      · obtain ⟨middle,next⟩ := outer _ k later done cheap
        obtain ⟨old,inside⟩ := inner _ (push rest k) below
          (uncut _ _ _ _ _ done) middle
        exact ⟨old,fun prev => next (inside (advance prev))⟩

theorem strict (x : P) (f : Forest P) (edges : Follows child f)
    (done : (search cost measure budget f start).cut = false)
    (cheap : improves cost x (search cost measure budget f start).best = true) :
    seen x (search cost measure budget f start) ↔
      due x (push f []) ∨ owed child x (search cost measure budget f start) := by
  have initial : balance child (due x (push f [])) x (start : Result P E) (push f []) :=
    ⟨fun h => h.elim False.elim Or.inl,fun h => h.elim Or.inr False.elim⟩
  have final := (carry cost measure budget child x _ f start [] edges done cheap).2 initial
  exact ⟨fun h => final.mp (.inl h),fun h => (final.mpr h).elim id False.elim⟩

theorem retains (x : P) (f : Forest P) (s : Result P E) (h : seen x s) :
    seen x (search cost measure budget f s) := by
  induction f generalizing s with
  | nil => exact h
  | node p kids rest inner outer =>
    have kept : seen x (log s p (measure p)) :=
      (logged _ _ _).mpr (.inl h)
    rw [search]
    split
    · exact h
    split
    · split
      · exact h
      apply outer
      dsimp only
      cases (measure p).verdict with
      | goal | blocked => exact kept
      | openPath => exact inner _ kept
    · exact outer s h

theorem mandatory (r : P) (kids : Forest P)
    (done : (search cost measure budget (.node r kids .nil) start).cut = false) :
    seen r (search cost measure budget (.node r kids .nil) start) := by
  have visit : seen r (log start r (measure r)) := .inl rfl
  rw [search] at done ⊢
  dsimp only [start,improves] at done ⊢
  by_cases exhausted : ([] : List (Visit P E)).length = budget
  · rw [if_pos exhausted] at done
    cases done
  rw [if_neg exhausted]
  cases (measure r).verdict with
  | goal | blocked => exact visit
  | openPath => exact retains cost measure budget r kids _ visit

theorem coverage (r x : P) (kids : Forest P) (edges : Follows child (.node r kids .nil))
    (done : (search cost measure budget (.node r kids .nil) start).cut = false) :
    let out := search cost measure budget (.node r kids .nil) start
    (seen x out ∧ (r = x ∨ improves cost x out.best = true)) ↔
      (r = x ∨ improves cost x out.best = true ∧ owed child x out) := by
  dsimp only
  constructor
  · rintro ⟨vis,h | better⟩
    · exact .inl h
    rcases (strict cost measure budget child x _ edges done better).mp vis with root | h
    · exact .inl (root.elim id False.elim)
    · exact .inr ⟨better,h⟩
  · rintro (rfl | ⟨better,h⟩)
    · exact ⟨mandatory _ _ _ _ _ done,.inl rfl⟩
    exact ⟨(strict cost measure budget child x _ edges done better).mpr (.inr h),.inr better⟩

-- For the interruption criterion only, retain the price cutoff and remove
-- the budget. Budget equality is sufficient for a cut exactly when this
-- traversal would perform another assessment, not just another pop.
def unlimited : Forest P → Result P E → Result P E
  | .nil,s => s
  | .node p kids rest,s =>
    if improves cost p s.best then
      let a := measure p
      let next := log s p a
      unlimited rest (match a.verdict with
        | .goal => {next with best := some p}
        | .blocked => next
        | .openPath => unlimited kids next)
    else unlimited rest s

theorem oneMore (s : Result P E) (p : P) (a : Assessment E) :
    (log s p a).visits.length = s.visits.length + 1 := by
  change (s.visits ++ [(p,a)]).length = s.visits.length + 1
  induction s.visits with
  | nil => rfl
  | cons x xs ih => exact congrArg Nat.succ ih

theorem grows (f : Forest P) (s : Result P E) :
    s.visits.length ≤ (unlimited cost measure f s).visits.length := by
  induction f generalizing s with
  | nil => exact Nat.le_refl _
  | node p kids rest inner outer =>
    rw [unlimited]
    split
    · dsimp only
      apply Nat.le_trans _ (outer _)
      have more : s.visits.length ≤ (log s p (measure p)).visits.length :=
        (oneMore s p (measure p)).symm ▸ Nat.le_succ _
      cases (measure p).verdict with
      | goal | blocked => exact more
      | openPath => exact Nat.le_trans more (inner _)
    · exact outer _

def Paired (bounded full : Result P E) :=
  (bounded = full ∧ bounded.cut = false ∧ bounded.visits.length ≤ budget) ∨
  (bounded.cut = true ∧ bounded.visits.length = budget ∧ budget < full.visits.length)

theorem compare (f : Forest P) (s : Result P E)
    (active : s.cut = false) (room : s.visits.length ≤ budget) :
    Paired budget (search cost measure budget f s) (unlimited cost measure f s) := by
  induction f generalizing s with
  | nil => exact .inl ⟨rfl,active,room⟩
  | node p kids rest inner outer =>
    rw [search,active,unlimited]
    cases better : improves cost p s.best with
    | false => exact outer _ active room
    | true =>
      by_cases exhausted : s.visits.length = budget
      · rw [if_pos exhausted]
        refine .inr ⟨rfl,exhausted,?_⟩
        have next : budget < (log s p (measure p)).visits.length := by
          rw [oneMore,exhausted]; exact Nat.lt_succ_self _
        apply Nat.lt_of_lt_of_le _ (grows cost measure rest _)
        dsimp only
        cases (measure p).verdict with
        | goal | blocked => exact next
        | openPath => exact Nat.lt_of_lt_of_le next (grows _ _ _ _)
      · rw [if_neg exhausted]
        have more : (log s p (measure p)).visits.length ≤ budget := by
          rw [oneMore]
          exact Nat.lt_of_le_of_ne room exhausted
        dsimp only
        cases (measure p).verdict with
        | goal | blocked => exact outer _ active more
        | openPath =>
          rcases inner (log s p (measure p)) active more with ⟨e,h,le⟩ | ⟨cut,limit,over⟩
          · rw [← e]; exact outer _ h le
          · rw [halt _ _ _ _ _ cut]
            exact .inr ⟨cut,limit,Nat.lt_of_lt_of_le over (grows _ _ _ _)⟩

theorem cutExactly (f : Forest P) :
    (search cost measure budget f start).cut = true ↔
    budget < (unlimited cost measure f start).visits.length := by
  rcases compare cost measure budget f start rfl (Nat.zero_le _) with ⟨e,h,le⟩ | ⟨h,_,lt⟩
  · rw [← e,h]
    exact ⟨fun h => (by cases h),fun bad => False.elim (Nat.not_lt_of_ge le bad)⟩
  · exact ⟨fun _ => lt,fun _ => h⟩

namespace Controls

def assess : Oracle Nat Nat
  | 0 => ⟨.openPath,0⟩
  | 3 => ⟨.blocked,7⟩
  | _ => ⟨.goal,0⟩

def two (a b : Nat) : Forest Nat :=
  .node 0 (.node a .nil (.node b .nil .nil)) .nil

def equalPrices : Nat → Nat
  | 0 => 0
  | _ => 1

theorem tie :
    search equalPrices assess 2 (two 1 2) start =
      ⟨some 1,[(0,assess 0),(1,assess 1)],false⟩ ∧
    search equalPrices assess 2 (two 2 1) start =
      ⟨some 2,[(0,assess 0),(2,assess 2)],false⟩ := ⟨rfl,rfl⟩

theorem interruption :
    search id assess 2 (two 2 1) start =
      ⟨some 2,[(0,assess 0),(2,assess 2)],true⟩ ∧
    search id assess 3 (two 2 1) start =
      ⟨some 1,[(0,assess 0),(2,assess 2),(1,assess 1)],false⟩ := ⟨rfl,rfl⟩

theorem blocked :
    search id assess 3 (.node 3 (.node 4 .nil .nil) .nil) start =
      ⟨none,[(3,⟨.blocked,7⟩)],false⟩ ∧
    search id assess 0 (two 1 2) start = ⟨none,[],true⟩ := ⟨rfl,rfl⟩

theorem tampered :
    let r := search id assess 2 (two 2 1) start
    ¬verify id assess 2 (two 2 1) [(2,assess 2),(0,assess 0)] r ∧
    ¬verify id assess 2 (two 2 1) [(0,assess 0)] r ∧
    ¬verify id assess 2 (two 2 1) [(0,assess 0),(2,assess 2),(1,assess 1)] r := by
  exact ⟨fun h => (by cases h.2),fun h => (by cases h.2),fun h => (by cases h.2)⟩

end Controls

#print axioms halt
#print axioms stopped
#print axioms skip
#print axioms continuation
#print axioms stack
#print axioms checked
#print axioms noBetter
#print axioms uncut
#print axioms complete
#print axioms pending
#print axioms logged
#print axioms afterVisit
#print axioms update
#print axioms carry
#print axioms strict
#print axioms retains
#print axioms mandatory
#print axioms coverage
#print axioms oneMore
#print axioms grows
#print axioms compare
#print axioms cutExactly
#print axioms Controls.tie
#print axioms Controls.interruption
#print axioms Controls.blocked
#print axioms Controls.tampered

end Lion.Trace
