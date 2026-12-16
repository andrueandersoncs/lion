import Std

/- GF.MAXIMA. One observation is a complete payload together with its
   sufficient facts. A failure may have a payload too. -/
namespace Lion.Maxima
open scoped Classical

abbrev World (F : Type) := F → Prop

structure Reply (F L : Type) where
  label : L
  support : World F

abbrev Reader (F L : Type) := World F → Reply F L
variable {F L : Type}

def sub (u v : World F) := ∀ x, u x → v x

def interval (a : Reader F L) (u w : World F) :=
  sub (a u).support w ∧ sub w u

def Contracts (a : Reader F L) :=
  (∀ u, sub (a u).support u) ∧ ∀ u w, interval a u w → a w = a u

def covered (a : Reader F L) (s : List (World F)) (w : World F) :=
  ∃ u ∈ s, interval a u w

def Complete (a : Reader F L) (s : List (World F)) := ∀ w, covered a s w

def reconstruct (a : Reader F L) (s : List (World F)) (w : World F) (r : Reply F L) :=
  ∃ u ∈ s, interval a u w ∧ r = a u

def Maximal (p : World F → Prop) (u : World F) :=
  p u ∧ ∀ v, p v → sub u v → v = u

def peak (a : Reader F L) (u : World F) :=
  ∀ v, a v = a u → sub u v → v = u

def next (a : Reader F L) (s : List (World F)) :=
  Maximal (fun w => ¬covered a s w)

variable {a b : Reader F L} {s t : List (World F)} {u v w : World F}

theorem refl (w : World F) : sub w w := fun _ h => h

theorem trans (h : sub u v) (g : sub v w) : sub u w := fun x i => g x (h x i)

theorem antisymm (h : sub u v) (g : sub v u) : u = v :=
  funext fun x => propext ⟨h x,g x⟩

theorem self (h : Contracts a) (u : World F) : interval a u u := ⟨h.1 u,refl u⟩

theorem observed (h : Contracts a) (g : u ∈ s) : covered a s u := ⟨u,g,self h u⟩

theorem sound {r : Reply F L} (h : Contracts a) (g : reconstruct a s u r) :
    r = a u := by
  obtain ⟨v,_,i,e⟩ := g
  exact e.trans (h.2 v u i).symm

theorem exactCover (h : Contracts a) :
    Complete a s ↔ ∀ w r, reconstruct a s w r ↔ r = a w := by
  constructor
  · intro all x r
    refine ⟨sound h, ?_⟩
    intro e
    obtain ⟨y,mem,i⟩ := all x
    exact ⟨y,mem,i,e.trans (h.2 y x i)⟩
  · intro eq x
    obtain ⟨y,mem,i,_⟩ := (eq x (a x)).mpr rfl
    exact ⟨y,mem,i⟩

-- The critical step. A larger input with the same response could not
-- already have been covered, since its covering interval also contains u.
theorem selected (h : Contracts a) (pick : next a s u) : peak a u := by
  intro v eq inc
  apply pick.2 v _ inc
  rintro ⟨w,mem,i⟩
  have same : a w = a u := (h.2 w v i).symm.trans eq
  exact pick.1 ⟨w,mem,by rw [same]; exact h.1 u,trans inc i.2⟩

theorem necessary (h : Contracts a) (all : Complete a s) (m : peak a u) : u ∈ s := by
  obtain ⟨v,mem,i⟩ := all u
  exact m v (h.2 v u i).symm i.2 ▸ mem

-- A finite fact inventory gives a finite inventory of all worlds.
def empty : World F := fun _ => False

def insert (x : F) (u : World F) : World F := fun y => y = x ∨ u y

def worlds : List F → List (World F)
  | [] => [empty]
  | x :: xs => worlds xs ++ (worlds xs).map (insert x)

theorem enumerate {xs : List F} (h : ∀ x, u x → x ∈ xs) : u ∈ worlds xs := by
  induction xs generalizing u with
  | nil =>
    have eq : u = empty := antisymm (fun x g => False.elim (List.not_mem_nil (h x g)))
      (fun _ g => False.elim g)
    exact eq.symm ▸ (List.Mem.head [])
  | cons x xs ih =>
    let v : World F := fun y => u y ∧ y ≠ x
    have mv : v ∈ worlds xs := ih fun y g =>
      (List.mem_cons.mp (h y g.1)).resolve_left g.2
    rw [worlds, List.mem_append]
    by_cases yes : u x
    · right
      refine List.mem_map.mpr ⟨v,mv,antisymm ?_ ?_⟩
      · intro y g
        exact g.elim (fun eq => eq.symm ▸ yes) (fun m => m.1)
      · intro y g
        by_cases e : y = x
        · exact Or.inl e
        · exact Or.inr ⟨g,e⟩
    · left
      have eq : v = u := antisymm (fun _ g => g.1)
        (fun _ g => ⟨g,fun e => yes (e ▸ g)⟩)
      exact eq ▸ mv

-- A nonempty family contained in a finite inventory has a maximal element.
theorem top {p : World F → Prop} (bound : ∀ w, p w → w ∈ s)
    (existsOne : ∃ w, p w) : ∃ w, Maximal p w := by
  induction s generalizing p with
  | nil =>
    obtain ⟨w,h⟩ := existsOne
    exact False.elim (List.not_mem_nil (bound w h))
  | cons u tail ih =>
    by_cases max : Maximal p u
    · exact ⟨u,max⟩
    let q : World F → Prop := fun w => p w ∧ w ≠ u
    have larger (h : p u) : ∃ w, q w ∧ sub u w := by
      apply Classical.byContradiction
      intro no
      refine max ⟨h,?_⟩
      intro w hw inc
      exact Classical.byContradiction fun ne => no ⟨w,⟨hw,ne⟩,inc⟩
    have live : ∃ w, q w := by
      obtain ⟨w,hw⟩ := existsOne
      by_cases eq : w = u
      · obtain ⟨v,hv,_⟩ := larger (eq ▸ hw)
        exact ⟨v,hv⟩
      · exact ⟨w,hw,eq⟩
    obtain ⟨w,hw,limit⟩ := ih
      (fun w (h : q w) => (List.mem_cons.mp (bound w h.1)).resolve_left h.2) live
    refine ⟨w,hw.1,?_⟩
    intro v hv inc
    by_cases eq : v = u
    · subst v
      obtain ⟨z,hz,g⟩ := larger hv
      have e := limit z hz (trans inc g)
      exact antisymm (e ▸ g) inc
    · exact limit v ⟨hv,eq⟩ inc

def FiniteFacts (F : Type) := ∃ xs : List F, ∀ x, x ∈ xs

theorem completeIff (h : Contracts a) (fin : FiniteFacts F) :
    Complete a s ↔ ∀ u, peak a u → u ∈ s := by
  refine ⟨fun all _ => necessary h all,?_⟩
  intro contains w
  obtain ⟨xs,list⟩ := fin
  apply Classical.byContradiction
  intro gap
  obtain ⟨x,pick⟩ := top (p := fun v => ¬covered a s v) (s := worlds xs)
    (fun _ _ => enumerate (fun f _ => list f)) ⟨w,gap⟩
  exact pick.1 (observed h (contains x (selected h pick)))

-- Change exactly one input. Using the whole world as its new support
-- leaves no smaller worlds on which the new response must persist.
noncomputable def patch (a : Reader F L) (u : World F) (new : L) : Reader F L :=
  fun w => if w = u then ⟨new,u⟩ else a w

def isolated (a : Reader F L) (u : World F) :=
  ∃ b, Contracts b ∧ (∀ w, w ≠ u → b w = a w) ∧ b u ≠ a u

theorem own (a : Reader F L) (u : World F) (new : L) :
    patch a u new u = ⟨new,u⟩ := if_pos rfl

theorem other (a : Reader F L) (new : L) (ne : w ≠ u) :
    patch a u new w = a w := if_neg ne

theorem replacement (h : Contracts a) (m : peak a u) (new : L) :
    Contracts (patch a u new) := by
  constructor
  · intro v
    by_cases e : v = u
    · subst v
      rw [own]
      exact refl _
    · rw [other a new e]
      exact h.1 v
  · intro v w i
    unfold interval at i
    by_cases e : v = u
    · subst v
      rw [own] at i
      exact congrArg (patch a u new) (antisymm i.2 i.1)
    · rw [other a new e] at i ⊢
      have eq := h.2 v w i
      have ne : w ≠ u := by
        intro same
        subst w
        exact e (m v eq.symm i.2)
      exact (other a new ne).trans eq

theorem forced (h : Contracts a) (g : isolated a u) : peak a u := by
  obtain ⟨b,hb,away,diff⟩ := g
  intro v eq inc
  apply Classical.byContradiction
  intro ne
  have same := (away v ne).trans eq
  have i : interval b v u := ⟨by rw [same]; exact h.1 u,inc⟩
  exact diff ((hb.2 v u i).trans same)

theorem singleton (h : Contracts a) {new : L} (fresh : new ≠ (a u).label) :
    isolated a u ↔ peak a u := by
  refine ⟨forced h,fun m => ⟨patch a u new,replacement h m new,fun _ => other a new,?_⟩⟩
  intro eq
  rw [own] at eq
  exact fresh (congrArg Reply.label eq)

def agrees (a b : Reader F L) (s : List (World F)) := ∀ w ∈ s, b w = a w

def Identifies (a : Reader F L) (s : List (World F)) :=
  ∀ b, Contracts b → agrees a b s → b = a

def Fresh (L : Type) := ∀ l : L, ∃ k, k ≠ l

theorem determined (h : Contracts a) (all : Complete a s) : Identifies a s := by
  intro b hb same
  funext w
  obtain ⟨u,mem,i⟩ := all w
  have eq := same u mem
  have j : interval b u w := ⟨by rw [eq]; exact i.1,i.2⟩
  exact ((hb.2 u w j).trans eq).trans (h.2 u w i).symm

theorem mandatory (h : Contracts a) (labels : Fresh L) (knows : Identifies a s)
    (m : peak a u) : u ∈ s := by
  obtain ⟨k,fresh⟩ := labels (a u).label
  obtain ⟨b,hb,away,diff⟩ := (singleton h fresh).mpr m
  apply Classical.byContradiction
  intro skipped
  have same : agrees a b s := fun w mem => away w fun eq => skipped (eq ▸ mem)
  exact diff (congrFun (knows b hb same) u)

theorem identifiedIff (h : Contracts a) (labels : Fresh L) (fin : FiniteFacts F) :
    Identifies a s ↔ Complete a s :=
  ⟨fun k => (completeIff h fin).mpr fun _ => mandatory h labels k, determined h⟩

-- The policy may choose future queries based on the whole transcript.
-- No bound on its internal work is assumed. Only terminating runs count.
inductive Action (F L : Type) where
  | query (u : World F)
  | finish (out : Reader F L)

abbrev History (F L : Type) := List (World F × Reply F L)
abbrev Policy (F L : Type) := History F L → Action F L

inductive Run (p : Policy F L) (a : Reader F L) :
    History F L → List (World F) → Reader F L → Prop where
  | stop {log out} (done : p log = .finish out) : Run p a log [] out
  | ask {log u us out} (query : p log = .query u)
      (more : Run p a ((u,a u) :: log) us out) : Run p a log (u :: us) out

def Correct (p : Policy F L) :=
  ∀ a s out, Contracts a → Run p a [] s out → out = a

variable {p : Policy F L} {out : Reader F L}

theorem replay {log : History F L} (run : Run p a log s out) (same : agrees a b s) :
    Run p b log s out := by
  induction run with
  | stop done => exact .stop done
  | @ask log u us result query _ ih =>
    apply Run.ask query
    rw [same u (.head _)]
    exact ih (fun v mem => same v (.tail _ mem))

theorem transcript (h : Contracts a) (ok : Correct p) (run : Run p a [] s out) :
    Identifies a s := by
  intro b hb same
  exact (ok b s out hb (replay run same)).symm.trans (ok a s out h run)

theorem adaptive (h : Contracts a) (labels : Fresh L) (ok : Correct p)
    (run : Run p a [] s out) (m : peak a u) : u ∈ s :=
  mandatory h labels (transcript h ok run) m

-- A greedy trace is stored in reverse order. Ties among eligible worlds
-- are completely free. A new query can never repeat an earlier one.
inductive Reached (a : Reader F L) : List (World F) → Prop where
  | start : Reached a []
  | extend {s u} : Reached a s → next a s u → Reached a (u :: s)

theorem trace (h : Contracts a) (run : Reached a s) :
    s.Nodup ∧ ∀ u ∈ s, peak a u := by
  induction run with
  | start => simp
  | extend _ pick ih =>
    refine ⟨List.nodup_cons.mpr ⟨fun mem => pick.1 (observed h mem),ih.1⟩,?_⟩
    intro u mem
    cases mem with
    | head => exact selected h pick
    | tail _ old => exact ih.2 u old

theorem exactQuestions (h : Contracts a) (run : Reached a s) (all : Complete a s)
    (u : World F) : u ∈ s ↔ peak a u :=
  ⟨(trace h run).2 u, necessary h all⟩

theorem progress (h : Contracts a) (gap : ¬covered a (u :: s) w) :
    w ≠ u ∧ ¬covered a s w := by
  constructor
  · intro eq
    subst w
    exact gap (observed h (.head _))
  · rintro ⟨v,mem,i⟩
    exact gap ⟨v,.tail _ mem,i⟩

theorem finish (h : Contracts a) (run : Reached a s) (n : Nat)
    (size : t.length ≤ n) (bound : ∀ w, ¬covered a s w → w ∈ t) :
    ∃ r, Reached a r ∧ Complete a r ∧ s ⊆ r ∧ r.length ≤ s.length + n := by
  induction n generalizing s t with
  | zero =>
    refine ⟨s,run,?_,fun _ i => i,by omega⟩
    intro w
    apply Classical.byContradiction
    intro gap
    have pos := List.length_pos_of_mem (bound w gap)
    omega
  | succ n ih =>
    by_cases pending : ∃ w, ¬covered a s w
    · obtain ⟨u,pick⟩ := top bound pending
      have mem := bound u pick.1
      have size' : (t.erase u).length ≤ n := by
        rw [List.length_erase_of_mem mem]
        omega
      have bound' : ∀ w, ¬covered a (u :: s) w → w ∈ t.erase u := by
        intro w gap
        obtain ⟨ne,old⟩ := progress h gap
        exact (List.mem_erase_of_ne ne).mpr (bound w old)
      obtain ⟨r,run',all,inc,limit⟩ := ih (.extend run pick) size' bound'
      refine ⟨r,run',all,fun _ i => inc (.tail _ i),?_⟩
      rw [List.length_cons] at limit
      omega
    · exact ⟨s,run,fun w => Classical.byContradiction (fun g => pending ⟨w,g⟩),
        fun _ i => i,by omega⟩

theorem termination (h : Contracts a) (fin : FiniteFacts F) (run : Reached a s) :
    ∃ r, Reached a r ∧ Complete a r ∧ s ⊆ r := by
  obtain ⟨xs,inventory⟩ := fin
  obtain ⟨r,g,c,i,_⟩ := finish h run (worlds xs).length (Nat.le_refl _)
    fun _ _ => enumerate fun x _ => inventory x
  exact ⟨r,g,c,i⟩

theorem count {A : Type} {xs ys : List A} (nd : xs.Nodup) (inc : xs ⊆ ys) :
    xs.length ≤ ys.length := by
  induction xs generalizing ys with
  | nil => exact Nat.zero_le _
  | cons x xs ih =>
    obtain ⟨ne,rest⟩ := List.nodup_cons.mp nd
    obtain ⟨mem,sublist⟩ := List.cons_subset.mp inc
    have smaller : xs ⊆ ys.erase x := by
      intro y hy
      exact (List.mem_erase_of_ne (fun (eq : y = x) => ne (eq ▸ hy))).mpr (sublist hy)
    have limit := ih rest smaller
    rw [List.length_erase_of_mem mem] at limit
    have pos := List.length_pos_of_mem mem
    rw [List.length_cons]
    omega

theorem optimal (h : Contracts a) (labels : Fresh L) (run : Reached a s)
    (ok : Correct p) (competitor : Run p a [] t out) :
    s ⊆ t ∧ s.length ≤ t.length := by
  obtain ⟨nd,all⟩ := trace h run
  have inc : s ⊆ t := fun u mem => adaptive h labels ok competitor (all u mem)
  exact ⟨inc,count nd inc⟩

-- A concrete class of contracting readers. Losing facts can only disable
-- an earlier conjunctive rule. An unconditional default needs no support.
noncomputable def first (fallback : L) : List (Reply F L) → Reader F L
  | [], _ => ⟨fallback,empty⟩
  | r :: tail, u => if sub r.support u then r else first fallback tail u

theorem ordered (fallback : L) (rules : List (Reply F L)) : Contracts (first fallback rules) := by
  induction rules with
  | nil =>
    constructor
    · exact fun _ _ g => False.elim g
    · exact fun _ _ _ => rfl
  | cons r tail ih =>
    constructor
    · intro u
      rw [first]
      split
      · assumption
      · exact ih.1 u
    · intro u w i
      unfold interval at i
      rw [first] at i
      rw [first, first]
      by_cases yes : sub r.support u
      · rw [if_pos yes] at i
        rw [if_pos yes, if_pos i.1]
      · rw [if_neg yes] at i
        have no : ¬sub r.support w := fun e => yes (trans e i.2)
        rw [if_neg yes, if_neg no]
        exact ih.2 u w i

def opaqueReader (payload : L) : Reader F L := fun u => ⟨payload,u⟩

theorem worst (payload : L) :
    Contracts (opaqueReader (F := F) payload) ∧ ∀ w : World F, peak (opaqueReader payload) w := by
  constructor
  · exact ⟨refl,fun u w i => congrArg _ (antisymm i.2 i.1)⟩
  · exact fun _ _ same _ => congrArg Reply.support same

theorem capacity (h : Contracts a) (run : Reached a s)
    {xs : List F} (inventory : ∀ x, x ∈ xs) : s.length ≤ (worlds xs).length :=
  count (trace h run).1 fun _ _ => enumerate fun x _ => inventory x

-- Refining the pending list needs only one deletion per required fact.
-- A pending world may already be covered by a higher sample on arrival.
def dropOne (u : World F) (x : F) : World F := fun y => u y ∧ y ≠ x

def Tracks (a : Reader F L) (s queue : List (World F)) :=
  ∀ w, ¬covered a s w → ∃ u ∈ queue, sub w u

theorem seed (a : Reader F L) : Tracks a [] [fun _ => True] :=
  fun _ _ => ⟨_,.head _,fun _ _ => True.intro⟩

theorem queued {queue : List (World F)} (inv : Tracks a s queue)
    (highest : Maximal (fun v => v ∈ queue) u) (gap : ¬covered a s u) : next a s u := by
  refine ⟨gap,?_⟩
  intro w missing inc
  obtain ⟨v,m,g⟩ := inv w missing
  have e := highest.2 v m (trans inc g)
  exact antisymm (e ▸ g) inc

theorem enqueue (h : Contracts a) {old pending : List (World F)}
    (inv : Tracks a s (u :: old)) (grows : s ⊆ t) (seen : covered a t u)
    (kept : old ⊆ pending) (push : ∀ x, (a u).support x → dropOne u x ∈ pending) :
    Tracks a t pending := by
  intro w missing
  have gap : ¬covered a s w := by
    rintro ⟨z,m,i⟩
    exact missing ⟨z,grows m,i⟩
  obtain ⟨v,mem,inc⟩ := inv w gap
  cases mem with
  | tail _ m => exact ⟨v,kept m,inc⟩
  | head =>
    apply Classical.byContradiction
    intro stuck
    obtain ⟨z,m,i⟩ := seen
    refine missing ⟨z,m,?_,trans inc i.2⟩
    rw [← h.2 z u i]
    intro x needed
    apply Classical.byContradiction
    intro absent
    exact stuck ⟨_,push x needed,fun y g => ⟨inc y g,fun (e : y = x) => absent (e ▸ g)⟩⟩

theorem exhausted (inv : Tracks a s []) : Complete a s := by
  intro w
  apply Classical.byContradiction
  intro missing
  obtain ⟨_,absurd,_⟩ := inv w missing
  exact List.not_mem_nil absurd

-- Edits are sets of flipped facts. The target inside a selected interval
-- changes just the facts forced by its lower and upper endpoints.
def flips (start goal : World F) : World F := fun x =>
  (start x ∧ ¬goal x) ∨ (goal x ∧ ¬start x)

def project (a : Reader F L) (start top : World F) : World F := fun x =>
  (a top).support x ∨ (start x ∧ top x)

def unlocked (locked changes : World F) := ∀ x, changes x → ¬locked x

theorem inside (h : Contracts a) (start top : World F) :
    interval a top (project a start top) :=
  ⟨fun _ => Or.inl,fun x hit => hit.elim (h.1 top x) (fun g => g.2)⟩

theorem closest (start : World F) (i : interval a u w) :
    sub (flips start (project a start u)) (flips start w) := by
  intro x hit
  rcases hit with ⟨yes,no⟩ | ⟨req,no⟩
  · exact Or.inl ⟨yes,fun g => no (.inr ⟨yes,i.2 x g⟩)⟩
  · exact Or.inr ⟨req.elim (i.1 x) (fun g => False.elim (no g.1)),no⟩

def goal (a : Reader F L) (start locked : World F) (want : L → Prop) (d : World F) :=
  unlocked locked d ∧ ∃ w, want (a w).label ∧ d = flips start w

def offers (a : Reader F L) (s : List (World F)) (start locked : World F)
    (want : L → Prop) (d : World F) :=
  unlocked locked d ∧ ∃ u ∈ s, want (a u).label ∧ d = flips start (project a start u)

variable {start locked d : World F} {want : L → Prop}

theorem feasible (h : Contracts a) (o : offers a s start locked want d) :
    goal a start locked want d := by
  obtain ⟨free,u,_,yes,e⟩ := o
  exact ⟨free,project a start u,by rw [h.2 u _ (inside h start u)]; exact yes,e⟩

theorem dominates (h : Contracts a) (all : Complete a s) (g : goal a start locked want d) :
    ∃ c, offers a s start locked want c ∧ sub c d := by
  obtain ⟨free,w,yes,rfl⟩ := g
  obtain ⟨u,mem,i⟩ := all w
  have inc := closest start i
  rw [h.2 u w i] at yes
  exact ⟨_,⟨fun x hit => free x (inc x hit),u,mem,yes,rfl⟩,inc⟩

noncomputable def price (cost : F → Nat) (d : World F) : List F → Nat
  | [] => 0
  | x :: xs => (if d x then cost x else 0) + price cost d xs

theorem bill {cost : F → Nat} (positive : ∀ x, 0 < cost x) (inc : sub u v) (xs : List F) :
    price cost u xs ≤ price cost v xs ∧
    (price cost u xs = price cost v xs → ∀ x ∈ xs, v x → u x) := by
  induction xs with
  | nil => simp [price]
  | cons x xs ih =>
    obtain ⟨le,same⟩ := ih
    rw [price,price]
    by_cases hit : v x
    · rw [if_pos hit]
      by_cases keep : u x
      · rw [if_pos keep]
        refine ⟨by omega,?_⟩
        intro eq y mem g
        exact (List.mem_cons.mp mem).elim (fun e => e.symm ▸ keep)
          (fun old => same (by omega) y old g)
      · rw [if_neg keep]
        have pos := positive x
        exact ⟨by omega,fun eq => False.elim (by omega)⟩
    · rw [if_neg hit,if_neg (fun yes => hit (inc x yes))]
      refine ⟨by omega,?_⟩
      intro eq y mem g
      exact same (by omega) y ((List.mem_cons.mp mem).resolve_left (fun e => hit (e ▸ g))) g

def best (pay : World F → Nat) (valid : World F → Prop) (d : World F) :=
  valid d ∧ ∀ c, valid c → pay d ≤ pay c

theorem ties (h : Contracts a) (all : Complete a s)
    {cost : F → Nat} (positive : ∀ x, 0 < cost x) {xs : List F} (keys : ∀ x, x ∈ xs) :
    best (fun c => price cost c xs) (offers a s start locked want) d ↔
    best (fun c => price cost c xs) (goal a start locked want) d := by
  constructor
  · rintro ⟨o,opt⟩
    refine ⟨feasible h o,?_⟩
    intro c g
    obtain ⟨e,oe,inc⟩ := dominates h all g
    exact Nat.le_trans (opt e oe) (bill positive inc xs).1
  · rintro ⟨g,opt⟩
    obtain ⟨c,o,inc⟩ := dominates h all g
    obtain ⟨le,eq⟩ := bill positive inc xs
    have reverse := eq (Nat.le_antisymm le (opt c (feasible h o)))
    have same := antisymm inc (fun x => reverse x (keys x))
    exact ⟨same ▸ o,fun e oe => opt e (feasible h oe)⟩

#print axioms refl
#print axioms trans
#print axioms antisymm
#print axioms self
#print axioms observed
#print axioms sound
#print axioms exactCover
#print axioms selected
#print axioms necessary
#print axioms enumerate
#print axioms top
#print axioms completeIff
#print axioms own
#print axioms other
#print axioms replacement
#print axioms forced
#print axioms singleton
#print axioms determined
#print axioms mandatory
#print axioms identifiedIff
#print axioms replay
#print axioms transcript
#print axioms adaptive
#print axioms trace
#print axioms exactQuestions
#print axioms progress
#print axioms finish
#print axioms termination
#print axioms count
#print axioms optimal
#print axioms ordered
#print axioms worst
#print axioms capacity
#print axioms seed
#print axioms queued
#print axioms enqueue
#print axioms exhausted
#print axioms inside
#print axioms closest
#print axioms feasible
#print axioms dominates
#print axioms bill
#print axioms ties
end Lion.Maxima
