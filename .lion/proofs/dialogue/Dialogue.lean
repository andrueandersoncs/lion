import Std

/- GF.DIALOGUE. A deterministic, well-founded Boolean dialogue.
   Terminal values can include errors, refusals, limits, or work.
   Each new run sees an immutable world and the same program. -/
namespace Lion.Dialogue
open scoped Classical

abbrev World (I : Type) := I → Bool
abbrev Log (I : Type) := List (I × Bool)
abbrev Row (I R : Type) := Log I × R

inductive Tree (I R : Type) where
  | done (r : R)
  | ask (i : I) (next : Bool → Tree I R)

variable {I R : Type}

def run : Tree I R → World I → Row I R
  | .done r, _ => ([],r)
  | .ask i next, w =>
    let tail := run (next (w i)) w
    ((i,w i) :: tail.1,tail.2)

def fits (w : World I) (p : Log I) := ∀ e ∈ p, w e.1 = e.2

def seen (p : Log I) (i : I) := ∃ b, (i,b) ∈ p

def needs (p : Log I) (i : I) := (i,true) ∈ p

def starts (t : Tree I R) (w : World I) (p : Log I) :=
  ∃ rest, (run t w).1 = p ++ rest

def ready (t : Tree I R) (p : Log I) := ∃ w, starts t w p

variable {t : Tree I R} {u v w : World I} {p q : Log I} {i : I} {b : Bool}

theorem concat (w : World I) (p q : Log I) : fits w (p ++ q) ↔ fits w p ∧ fits w q := by
  constructor
  · intro h
    exact ⟨fun e g => h e (List.mem_append_left _ g), fun e g => h e (List.mem_append_right _ g)⟩
  · rintro ⟨a,c⟩ e g
    exact (List.mem_append.mp g).elim (a e) (c e)

theorem one (w : World I) (p : Log I) (i : I) (b : Bool) :
    fits w (p ++ [(i,b)]) ↔ fits w p ∧ w i = b := by
  rw [concat]
  simp [fits]

theorem valid (t : Tree I R) (w : World I) : fits w (run t w).1 := by
  induction t with
  | done r => simp [run,fits]
  | ask i k ih =>
    intro e mem
    cases mem with
    | head => rfl
    | tail _ g => exact ih (w i) e g

theorem initial (h : starts t w p) : fits w p := by
  obtain ⟨rest,g⟩ := h
  have ok := valid t w
  rw [g] at ok
  exact ((concat w _ _).mp ok).1

-- Required for validating an online fork, including its order and repeats.
theorem transfer (h : starts t u p) (matchBits : fits v p) : starts t v p := by
  obtain ⟨rest,e⟩ := h
  induction t generalizing p with
  | done r => exact ⟨rest,e⟩
  | ask i k ih =>
    cases p with
    | nil => exact ⟨_,rfl⟩
    | cons pair tail =>
      obtain ⟨head,eq⟩ := List.cons.inj e
      subst pair
      have same : v i = u i := matchBits _ (.head _)
      obtain ⟨s,g⟩ := ih (u i) (fun z m => matchBits z (.tail _ m)) eq
      exact ⟨s,by simp only [run,same,g,List.cons_append]⟩

theorem replay (t : Tree I R) (u v : World I) :
    run t v = run t u ↔ fits v (run t u).1 := by
  constructor
  · intro eq
    rw [← eq]
    exact valid t v
  · induction t with
    | done r => exact fun _ => rfl
    | ask i k ih =>
      intro h
      have same : v i = u i := h _ (.head _)
      have rest := ih (u i) (fun z m => h z (.tail _ m))
      simp only [run,same,rest]

theorem contraction (less : ∀ i, v i = true → u i = true)
    (keep : ∀ i, needs (run t u).1 i → v i = true) : run t v = run t u := by
  apply (replay t u v).mpr
  rintro ⟨i,b⟩ g
  have knew : u i = b := valid t u _ g
  cases b with
  | true => exact keep i g
  | false =>
    change v i = false
    cases e : v i with
    | false => rfl
    | true => exact Bool.noConfusion (knew.symm.trans (less i e))

theorem disjoint (a : fits w (run t u).1) (c : fits w (run t v).1) :
    run t u = run t v := ((replay t u w).mpr a).symm.trans ((replay t v w).mpr c)

-- Branch at the next query, retaining the complete earlier log.
theorem branch (h : starts t u (p ++ [(i,b)])) (prior : fits v p) :
    starts t v (p ++ [(i,v i)]) := by
  obtain ⟨rest,e⟩ := h
  induction t generalizing p with
  | done r =>
    cases p <;> simp [run] at e
  | ask j k ih =>
    cases p with
    | nil =>
      have head := (List.cons.inj e).1
      have eq : j = i := (Prod.mk.inj head).1
      subst j
      exact ⟨_,rfl⟩
    | cons pair tail =>
      obtain ⟨head,eq⟩ := List.cons.inj e
      subst pair
      have same : v j = u j := prior _ (.head _)
      obtain ⟨s,g⟩ := ih (u j) (fun z m => prior z (.tail _ m)) eq
      exact ⟨s,by simp only [run,same,g,List.cons_append]⟩

noncomputable def representative (p : Log I) : World I :=
  fun i => decide (needs p i)

noncomputable def setBit (u : World I) (i : I) (b : Bool) : World I :=
  fun j => if j = i then b else u j

theorem realizes (h : fits w p) : fits (representative p) p := by
  rintro ⟨i,b⟩ g
  cases b with
  | true => exact decide_eq_true (show needs p i from g)
  | false =>
    apply decide_eq_false
    intro other
    exact Bool.noConfusion ((h (i,false) g).symm.trans (h (i,true) other))

theorem repeated (known : seen p i) (a : fits u p) (c : fits v p) : u i = v i := by
  obtain ⟨b,m⟩ := known
  exact (a _ m).trans (c _ m).symm

theorem fresh (absent : ¬seen p i) (h : fits u p) (b : Bool) :
    fits (setBit u i b) p := by
  rintro ⟨j,c⟩ g
  have ne : j ≠ i := fun e => absent ⟨c,e ▸ g⟩
  exact (if_neg ne).trans (h _ g)

theorem opposite (h : starts t u (p ++ [(i,b)])) (absent : ¬seen p i) :
    ready t (p ++ [(i,!b)]) := by
  have previous := ((one u p i b).mp (initial h)).1
  have e := branch h (fresh absent previous (!b))
  have same : setBit u i (!b) i = !b := if_pos rfl
  rw [same] at e
  exact ⟨_,e⟩

-- A single scan of the suffix saves one opposite prefix per new index.
-- Extend the prefix even on a repeat, to retain every event in order.
noncomputable def forks (p : Log I) : Log I → List (Log I)
  | [] => []
  | (i,b) :: rest =>
    let more := forks (p ++ [(i,b)]) rest
    if seen p i then more else (p ++ [(i,!b)]) :: more

noncomputable def mark (w : World I) (p : Log I) : Nat := if fits w p then 1 else 0

noncomputable def tally (w : World I) : List (Log I) → Nat
  | [] => 0
  | p :: ps => mark w p + tally w ps

theorem repeatMark (ok : fits u (p ++ [(i,b)])) (known : seen p i) (w : World I) :
    mark w p = mark w (p ++ [(i,b)]) := by
  obtain ⟨a,c⟩ := (one _ _ _ _).mp ok
  have iff : fits w (p ++ [(i,b)]) ↔ fits w p := by
    rw [one]
    exact ⟨And.left,fun g => ⟨g,(repeated known g a).trans c⟩⟩
  simp only [mark,iff]

theorem binary (w : World I) (p : Log I) (i : I) (b : Bool) :
    mark w p = mark w (p ++ [(i,b)]) + mark w (p ++ [(i,!b)]) := by
  cases b <;> cases g : w i <;> simp [mark,one,g]

theorem split (h : (run t u).1 = p ++ q) :
    (∀ s ∈ forks p q, ready t s) ∧
    ∀ v, mark v p = mark v (run t u).1 + tally v (forks p q) := by
  induction q generalizing p with
  | nil => simp [h,forks,tally]
  | cons e tail ih =>
    obtain ⟨j,c⟩ := e
    have more : (run t u).1 = (p ++ [(j,c)]) ++ tail := by
      simp [h]
    obtain ⟨r,eq⟩ := ih more
    have start : starts t u (p ++ [(j,c)]) := ⟨tail,more⟩
    rw [forks]
    by_cases old : seen p j
    · rw [if_pos old]
      exact ⟨r,fun v => (repeatMark (initial start) old v).trans (eq v)⟩
    · rw [if_neg old]
      constructor
      · intro s m
        cases m with
        | head => exact opposite start old
        | tail _ mem => exact r s mem
      · intro v
        rw [binary v p j c,eq v,tally]
        omega

theorem add (w : World I) (a b : List (Log I)) :
    tally w (a ++ b) = tally w a + tally w b := by
  induction a with
  | nil => simp [tally]
  | cons p ps ih => rw [List.cons_append,tally,ih,tally,Nat.add_assoc]

theorem reorder (w : World I) {a b : List (Log I)} (h : a.Perm b) :
    tally w a = tally w b := by
  induction h with
  | nil => rfl
  | cons _ _ ih => rw [tally,tally,ih]
  | swap => simp only [tally]; omega
  | trans _ _ ih ik => exact ih.trans ik

noncomputable def execute (t : Tree I R) (p : Log I) := run t (representative p)

noncomputable def queue (p : Log I) (out : Row I R) :=
  forks p (out.1.drop p.length)

theorem prefixCheck (live : ready t p) :
    (execute t p).1 = p ++ (execute t p).1.drop p.length := by
  obtain ⟨u,h⟩ := live
  obtain ⟨rest,eq⟩ := transfer h (realizes (initial h))
  unfold execute
  rw [eq,List.drop_left]

theorem newBit (missing : ¬ seen p i) (read : (i,b) ∈ (execute t p).1) :
    b = false := by
  have g : representative p i = b := valid t (representative p) _ read
  exact g.symm.trans (decide_eq_false (fun hit => missing ⟨true,hit⟩))

-- A pop executes the complete dialogue on one world. Queue order is free.
inductive Reached (t : Tree I R) : List (Row I R) → List (Log I) → Prop where
  | root : Reached t [] [[]]
  | pop {rows p ps} (before : Reached t rows (p :: ps)) :
      Reached t (execute t p :: rows) (queue p (execute t p) ++ ps)
  | reorder {rows a b} (before : Reached t rows a) (same : a.Perm b) : Reached t rows b

def genuine (t : Tree I R) (rows : List (Row I R)) :=
  ∀ r ∈ rows, ∃ w, run t w = r

def exactOnce (ps : List (Log I)) := ∀ w, tally w ps = 1

variable {rows : List (Row I R)} {ps : List (Log I)}

theorem invariant (h : Reached t rows ps) :
    genuine t rows ∧ (∀ p ∈ ps, ready t p) ∧
    ∀ w, tally w (rows.map Prod.fst) + tally w ps = 1 := by
  induction h with
  | root =>
    refine ⟨fun _ m => False.elim (List.not_mem_nil m),?_,?_⟩
    · intro p mem
      have eq := List.mem_singleton.mp mem
      subst p
      exact ⟨fun _ => false,_,rfl⟩
    · intro w
      simp [tally,mark,fits]
  | @pop prev p todo _ ih =>
    obtain ⟨gs,a,b⟩ := ih
    have head := a _ (.head _)
    obtain ⟨build,cover⟩ := split (t := t) (u := representative p) (prefixCheck head)
    refine ⟨?_,?_,?_⟩
    · intro row mem
      exact (List.mem_cons.mp mem).elim (fun e => ⟨_,e.symm⟩) (gs row)
    · intro s mem
      exact (List.mem_append.mp mem).elim (build s) (fun g => a s (.tail _ g))
    · intro w
      have prior := b w
      rw [tally,cover w] at prior
      rw [List.map_cons,tally,add]
      unfold queue execute
      unfold execute at prior
      omega
  | reorder _ same ih =>
    exact ⟨ih.1,fun p m => ih.2.1 p (same.mem_iff.mpr m),
      fun w => by rw [← reorder w same]; exact ih.2.2 w⟩

theorem complete (h : Reached t rows []) : exactOnce (rows.map Prod.fst) := by
  intro w
  exact (invariant h).2.2 w

theorem occurrences (h : genuine t rows) (w : World I) :
    (rows.filter (fun r => decide (run t w = r))).length = tally w (rows.map Prod.fst) := by
  induction rows with
  | nil => rfl
  | cons row rest ih =>
    obtain ⟨v,rfl⟩ := h row (.head _)
    have eq := ih (fun r m => h r (.tail _ m))
    rw [List.filter_cons,List.map_cons,tally]
    by_cases hit : fits w (run t v).1
    · rw [if_pos (decide_eq_true ((replay _ _ _).mpr hit)),List.length_cons,eq,mark,if_pos hit]
      omega
    · rw [if_neg (fun yes => hit ((replay _ _ _).mp (of_decide_eq_true yes))),eq,mark,if_neg hit]
      omega

theorem discovery (h : Reached t rows []) (w : World I) :
    (rows.filter (fun r => decide (run t w = r))).length = 1 :=
  (occurrences (invariant h).1 w).trans (complete h w)

-- Count assignments by setting each coordinate both ways. This is an
-- independent semantics for the weight check, not the online search.
noncomputable def total (f : World I → Nat) : List I → World I → Nat
  | [], w => f w
  | i :: xs, w => total f xs (setBit w i false) + total f xs (setBit w i true)

def outside (keys : List I) (w v : World I) := ∀ i, i ∉ keys → v i = w i

theorem bound {f : World I → Nat} (cap : ∀ v, f v ≤ 1) (keys : List I) (w : World I) :
    total f keys w ≤ 2^keys.length ∧
    (total f keys w = 2^keys.length ↔ ∀ v, outside keys w v → f v = 1) := by
  induction keys generalizing w with
  | nil =>
    refine ⟨cap w,?_⟩
    constructor
    · intro eq v ext
      have e : v = w := funext fun x => ext x (List.not_mem_nil)
      exact e.symm ▸ (show f w = 1 from eq)
    · intro all
      exact all w (fun _ _ => rfl)
  | cons i xs ih =>
    obtain ⟨l,lo⟩ := ih (setBit w i false)
    obtain ⟨r,hi⟩ := ih (setBit w i true)
    rw [total,List.length_cons,Nat.pow_succ]
    refine ⟨by omega,?_⟩
    constructor
    · intro e v ext
      have hit : outside xs (setBit w i (v i)) v := by
        intro j off
        by_cases eq : j = i
        · subst j
          exact (if_pos rfl).symm
        · rw [setBit,if_neg eq]
          exact ext j (fun g => (List.mem_cons.mp g).elim eq off)
      cases value : v i with
      | false => rw [value] at hit; exact lo.mp (by omega) v hit
      | true => rw [value] at hit; exact hi.mp (by omega) v hit
    · intro all
      have both (b : Bool) : ∀ v, outside xs (setBit w i b) v → f v = 1 := by
        intro v hv
        apply all
        intro j off
        rw [hv j (fun g => off (.tail _ g)),setBit,if_neg (fun e => off (List.mem_cons.mpr (.inl e)))]
      rw [lo.mpr (both false),hi.mpr (both true)]
      omega

noncomputable def width (keys : List I) (p : Log I) :=
  keys.countP fun x => decide (seen p x)

theorem blocked {keys : List I} (off : i ∉ keys) (absent : w i ≠ b) (m : (i,b) ∈ p) :
    total (fun v => mark v p) keys w = 0 := by
  induction keys generalizing w with
  | nil =>
    have bad : ¬fits w p := fun h => absent (h _ m)
    exact if_neg bad
  | cons j xs ih =>
    have ne : i ≠ j := fun e => off (List.mem_cons.mpr (.inl e))
    have missing : i ∉ xs := fun g => off (.tail _ g)
    have both (c : Bool) : setBit w j c i ≠ b := by
      rw [setBit,if_neg ne]
      exact absent
    rw [total,ih missing (both false),ih missing (both true)]

theorem cell {keys : List I} (nd : keys.Nodup) (h : fits u p)
    (fixed : ∀ e ∈ p, e.1 ∉ keys → w e.1 = e.2) :
    total (fun v => mark v p) keys w = 2^(keys.length - width keys p) := by
  induction keys generalizing w with
  | nil =>
    have hit : fits w p := fun e m => fixed e m List.not_mem_nil
    simp [total,mark,hit]
  | cons x xs ih =>
    obtain ⟨absent,nodup⟩ := List.nodup_cons.mp nd
    have good (c : Bool) (ok : ∀ e ∈ p, e.1 = x → e.2 = c) :
        total (fun v => mark v p) xs (setBit w x c) = 2^(xs.length - width xs p) := by
      apply ih nodup
      intro e m g
      rw [setBit]
      split
      · exact (ok e m ‹_›).symm
      · exact fixed e m (fun mem => (List.mem_cons.mp mem).elim ‹_› g)
    have size : width xs p ≤ xs.length := List.countP_le_length
    rw [total,List.length_cons]
    have count : width (x :: xs) p = width xs p + if seen p x then 1 else 0 := by
      simp [width,List.countP_cons]
    rw [count]
    by_cases hit : seen p x
    · rw [if_pos hit,Nat.succ_sub_succ_eq_sub]
      obtain ⟨b,m⟩ := hit
      have ok : ∀ e ∈ p, e.1 = x → e.2 = b := by
        intro e g eq
        exact ((h e g).symm.trans (congrArg u eq)).trans (h _ m)
      cases b with
      | false =>
        rw [good false ok, blocked absent (by simp [setBit]) m,Nat.add_zero]
      | true =>
        rw [good true ok, blocked absent (by simp [setBit]) m,Nat.zero_add]
    · rw [if_neg hit,Nat.add_zero]
      have all (c : Bool) : ∀ e ∈ p, e.1 = x → e.2 = c := by
        rintro ⟨i,b⟩ m eq
        change i = x at eq
        exact False.elim (hit ⟨b,eq ▸ m⟩)
      have gap : xs.length + 1 - (width xs p + 0) = Nat.succ (xs.length - width xs p) := by omega
      rw [good true (all true),good false (all false),gap,Nat.pow_succ]
      omega

theorem sum {f g : World I → Nat} (keys : List I) (w : World I) :
    total (fun v => f v + g v) keys w = total f keys w + total g keys w := by
  induction keys generalizing w with
  | nil => rfl
  | cons x xs ih => rw [total,total,total,ih,ih]; omega

theorem zeros (keys : List I) (w : World I) : total (fun _ => 0) keys w = 0 := by
  induction keys generalizing w with
  | nil => rfl
  | cons x xs ih => rw [total,ih,ih]

noncomputable def mass (keys : List I) (depth : Nat) : List (Log I) → Nat
  | [] => 0
  | p :: rest => 2^(depth - width keys p) + mass keys depth rest

def inventory (keys : List I) := keys.Nodup ∧ ∀ i, i ∈ keys

def live (ps : List (Log I)) := ∀ p ∈ ps, ∃ w, fits w p

theorem volume {keys : List I} (all : inventory keys) (ok : live ps) (w : World I) :
    total (fun v => tally v ps) keys w = mass keys keys.length ps := by
  induction ps with
  | nil => exact zeros keys w
  | cons p rest ih =>
    obtain ⟨u,h⟩ := ok p (.head _)
    have eq := cell (w := w) all.1 h (fun e _ off => False.elim (off (all.2 e.1)))
    simp only [tally,mass]
    rw [sum,eq,ih (fun s m => ok s (.tail _ m))]

-- Normalize by any upper bound on distinct reads. The checker can use
-- the greatest width observed instead of the size of the inventory.
theorem scale {keys : List I} {k : Nat} (small : k ≤ keys.length)
    (covers : ∀ p ∈ ps, width keys p ≤ k) :
    mass keys keys.length ps = 2^(keys.length-k) * mass keys k ps := by
  induction ps with
  | nil => simp [mass]
  | cons p rest ih =>
    have cap := covers p (.head _)
    have eq : keys.length - width keys p = keys.length - k + (k - width keys p) := by omega
    rw [mass,mass,eq,Nat.pow_add,Nat.mul_add,ih (fun x m => covers x (.tail _ m))]

def clash (p q : Log I) := ∃ i b, (i,b) ∈ p ∧ (i,!b) ∈ q

theorem incompatible (hp : fits u p) (hq : fits v q) :
    clash p q ↔ ¬∃ w, fits w p ∧ fits w q := by
  constructor
  · rintro ⟨i,b,a,c⟩ ⟨w,h,g⟩
    have eq : b = !b := (h _ a).symm.trans (g _ c)
    cases b <;> contradiction
  · intro h
    apply Classical.byContradiction
    intro no
    let w : World I := fun i => if seen p i then u i else v i
    apply h
    refine ⟨w,?_,?_⟩
    · rintro ⟨i,b⟩ m
      exact (if_pos (show seen p i from ⟨b,m⟩)).trans (hp _ m)
    · rintro ⟨i,c⟩ m
      change w i = c
      unfold w
      split
      · rename_i known
        obtain ⟨b,g⟩ := known
        have e : b = c := by
          cases b <;> cases c <;> first | rfl | exact False.elim (no ⟨i,_,g,m⟩)
        exact (hp _ g).trans e
      · exact hq _ m

theorem present (w : World I) (ps : List (Log I)) :
    0 < tally w ps ↔ ∃ p ∈ ps, fits w p := by
  induction ps with
  | nil => simp [tally]
  | cons p rest ih =>
    rw [tally]
    simp only [List.mem_cons,or_and_right,exists_or,exists_eq_left,← ih]
    unfold mark
    split <;> simp_all <;> omega

theorem pairwise (ok : live ps) :
    ps.Pairwise clash ↔ ∀ w, tally w ps ≤ 1 := by
  induction ps with
  | nil => simp [tally]
  | cons p rest ih =>
    obtain ⟨u,h⟩ := ok p (.head _)
    have restOk : live rest := fun x m => ok x (.tail _ m)
    rw [List.pairwise_cons,ih restOk]
    constructor
    · rintro ⟨against,cap⟩ w
      rw [tally]
      by_cases hit : fits w p
      · have none : ¬0 < tally w rest := by
          intro yes
          obtain ⟨q,m,g⟩ := (present w rest).mp yes
          exact (incompatible hit g).mp (against q m) ⟨w,hit,g⟩
        rw [mark,if_pos hit]
        omega
      · rw [mark,if_neg hit,Nat.zero_add]
        exact cap w
    · intro cap
      constructor
      · intro q m
        obtain ⟨v,g⟩ := restOk q m
        apply (incompatible h g).mpr
        rintro ⟨w,hp,hq⟩
        have size := cap w
        have hit := (present w rest).mpr ⟨q,m,hq⟩
        rw [tally,mark,if_pos hp] at size
        omega
      · intro w
        have size := cap w
        rw [tally] at size
        omega

theorem checksum {keys : List I} (all : inventory keys) (ok : live ps)
    (cap : ∀ w, tally w ps ≤ 1) :
    mass keys keys.length ps = 2^keys.length ↔ exactOnce ps := by
  let w : World I := fun _ => false
  rw [← volume all ok w,(bound cap keys w).2]
  exact ⟨fun h v => h v fun i off => False.elim (off (all.2 i)),fun h v _ => h v⟩

theorem checked {keys : List I} (all : inventory keys) (ok : live ps) {k : Nat}
    (small : k ≤ keys.length) (covers : ∀ p ∈ ps, width keys p ≤ k) :
    ps.Pairwise clash ∧ mass keys k ps = 2^k ↔ exactOnce ps := by
  have eq : mass keys keys.length ps = 2^keys.length ↔ mass keys k ps = 2^k := by
    have size : 2^keys.length = (2:Nat)^(keys.length-k) * 2^k := by
      rw [← Nat.pow_add,Nat.sub_add_cancel small]
    rw [scale small covers,size]
    exact ⟨Nat.eq_of_mul_eq_mul_left (Nat.pow_pos (by decide)),congrArg _⟩
  rw [pairwise ok,← eq]
  constructor
  · exact fun h => (checksum all ok h.1).mp h.2
  · intro h
    have cap : ∀ w, tally w ps ≤ 1 := fun w => Nat.le_of_eq (h w)
    exact ⟨cap,(checksum all ok cap).mpr h⟩

theorem freshReplay (t : Tree I R) (rows : List (Row I R)) :
    genuine t rows ↔ ∀ r ∈ rows, execute t r.1 = r := by
  constructor
  · intro h r m
    obtain ⟨w,rfl⟩ := h r m
    exact (replay t w _).mpr (realizes (valid t w))
  · exact fun h r m => ⟨_,h r m⟩

theorem authentic (ok : genuine t rows) : live (rows.map Prod.fst) := by
  intro p m
  obtain ⟨r,mem,rfl⟩ := List.mem_map.mp m
  obtain ⟨w,rfl⟩ := ok r mem
  exact ⟨w,valid t w⟩

theorem certificate {keys : List I} (all : inventory keys) (ok : genuine t rows)
    {k : Nat} (small : k ≤ keys.length) (covers : ∀ p ∈ rows.map Prod.fst, width keys p ≤ k) :
    (rows.map Prod.fst).Pairwise clash ∧ mass keys k (rows.map Prod.fst) = 2^k ↔
    ∀ w, (rows.filter (fun r => decide (run t w = r))).length = 1 := by
  rw [checked all (authentic ok) small covers]
  exact ⟨fun h w => (occurrences ok w).trans (h w),
    fun h w => (occurrences ok w).symm.trans (h w)⟩

theorem records {keys : List I} {k : Nat} (ps : List (Log I)) : ps.length ≤ mass keys k ps := by
  induction ps with
  | nil => exact Nat.le_refl 0
  | cons p rest ih =>
    have pos : 0 < (2:Nat)^(k - width keys p) := Nat.pow_pos (by decide)
    rw [List.length_cons,mass]
    omega

theorem capacity {keys : List I} (all : inventory keys) (h : Reached t rows ps) :
    rows.length ≤ 2^keys.length := by
  obtain ⟨gs,_,profile⟩ := invariant h
  have cap (w : World I) : tally w (rows.map Prod.fst) ≤ 1 := by
    have eq := profile w
    omega
  have limit := (bound cap keys (fun _ => false)).1
  rw [volume all (authentic gs)] at limit
  have count := Nat.le_trans (records _) limit
  rw [List.length_map] at count
  exact count

theorem finish {keys : List I} (all : inventory keys) (h : Reached t rows ps) (n : Nat)
    (fuel : 2^keys.length < rows.length + n) : ∃ out, Reached t out [] := by
  induction n generalizing rows ps with
  | zero =>
    have limit := capacity all h
    omega
  | succ n ih =>
    cases ps with
    | nil => exact ⟨_,h⟩
    | cons p rest =>
      apply ih (.pop h)
      rw [List.length_cons]
      omega

theorem termination {keys : List I} (all : inventory keys) (h : Reached t rows ps) :
    ∃ out, Reached t out [] ∧ genuine t out ∧ exactOnce (out.map Prod.fst) := by
  obtain ⟨out,g⟩ := finish all h (2^keys.length + 1) (by omega)
  exact ⟨out,g,(invariant g).1,complete g⟩

theorem signed (w : World I) (p : Log I) :
    fits w p ↔ (∀ i, needs p i → w i = true) ∧ (∀ i, (i,false) ∈ p → w i = false) := by
  constructor
  · exact fun h => ⟨fun i m => h (i,true) m,fun i m => h (i,false) m⟩
  · rintro ⟨a,c⟩ ⟨i,b⟩ m
    cases b with
    | true => exact a i m
    | false => exact c i m

theorem lookup (ok : genuine t rows) {r : Row I R} (m : r ∈ rows) (w : World I) :
    run t w = r ↔ fits w r.1 := by
  obtain ⟨u,rfl⟩ := ok _ m
  exact replay t u w

theorem possible (ok : genuine t rows) (all : exactOnce (rows.map Prod.fst))
    (known : fits u p) (test : Row I R → Prop) :
    (∃ w, fits w p ∧ test (run t w)) ↔ ∃ r ∈ rows, ¬clash p r.1 ∧ test r := by
  constructor
  · rintro ⟨w,h,yes⟩
    have pos : 0 < tally w (rows.map Prod.fst) := by rw [all]; exact Nat.zero_lt_one
    obtain ⟨q,m,matchBits⟩ := (present _ _).mp pos
    obtain ⟨r,mem,rfl⟩ := List.mem_map.mp m
    have eq := (lookup ok mem w).mpr matchBits
    refine ⟨r,mem,?_,eq ▸ yes⟩
    exact fun conflict => (incompatible h matchBits).mp conflict ⟨w,h,matchBits⟩
  · rintro ⟨r,m,no,yes⟩
    obtain ⟨v,e⟩ := ok r m
    have h := (lookup ok m v).mp e
    have joint : ∃ w, fits w p ∧ fits w r.1 :=
      Classical.byContradiction fun bad => no ((incompatible known h).mpr bad)
    obtain ⟨w,hp,hr⟩ := joint
    exact ⟨w,hp,((lookup ok m w).mpr hr).symm ▸ yes⟩

theorem guaranteed (ok : genuine t rows) (all : exactOnce (rows.map Prod.fst))
    (known : fits u p) (test : Row I R → Prop) :
    (∀ w, fits w p → test (run t w)) ↔ ∀ r ∈ rows, ¬clash p r.1 → test r := by
  have eq := possible ok all known (fun r => ¬test r)
  constructor
  · intro every r mem clear
    apply Classical.byContradiction
    intro bad
    obtain ⟨w,h,g⟩ := eq.mpr ⟨r,mem,clear,bad⟩
    exact g (every w h)
  · intro every w hit
    apply Classical.byContradiction
    intro bad
    obtain ⟨r,m,clear,g⟩ := eq.mp ⟨w,hit,bad⟩
    exact g (every r m clear)

-- Two identical, genuinely observed records have the right total weight.
-- Nevertheless they miss the true world and double-count the false world.
def exampleTree : Tree Unit Unit := .ask () (fun _ => .done ())

def duplicateRows : List (Row Unit Unit) := [([((),false)],()), ([((),false)],())]

theorem duplicate :
    genuine exampleTree duplicateRows ∧ mass [()] 1 (duplicateRows.map Prod.fst) = 2 ∧
    tally (fun _ => true) (duplicateRows.map Prod.fst) = 0 ∧
    tally (fun _ => false) (duplicateRows.map Prod.fst) = 2 := by
  refine ⟨?_,?_,?_,?_⟩
  · intro r m
    simp [duplicateRows] at m
    exact ⟨fun _ => false,m.symm⟩
  · simp [duplicateRows,mass,width,List.countP_cons,seen]
  · simp [duplicateRows,tally,mark,fits]
  · simp [duplicateRows,tally,mark,fits]

#print axioms concat
#print axioms one
#print axioms valid
#print axioms initial
#print axioms transfer
#print axioms replay
#print axioms contraction
#print axioms disjoint
#print axioms branch
#print axioms realizes
#print axioms repeated
#print axioms fresh
#print axioms opposite
#print axioms repeatMark
#print axioms binary
#print axioms split
#print axioms add
#print axioms reorder
#print axioms prefixCheck
#print axioms newBit
#print axioms invariant
#print axioms complete
#print axioms occurrences
#print axioms discovery
#print axioms bound
#print axioms blocked
#print axioms cell
#print axioms sum
#print axioms zeros
#print axioms volume
#print axioms scale
#print axioms incompatible
#print axioms present
#print axioms pairwise
#print axioms checksum
#print axioms checked
#print axioms freshReplay
#print axioms authentic
#print axioms certificate
#print axioms records
#print axioms capacity
#print axioms finish
#print axioms termination
#print axioms signed
#print axioms lookup
#print axioms possible
#print axioms guaranteed
#print axioms duplicate
end Lion.Dialogue
