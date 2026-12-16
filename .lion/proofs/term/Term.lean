import Std

/- GF.TERM. Ordered interactions with fresh Boolean replies on every call.
   No assumptions about purity, independence or stability of these replies.
   "was" is the identity only in this Boolean model. -/
namespace Lion.Term

inductive Atom where
  | x | y | z

inductive Tree where
  | tip (value : Bool)
  | ask (name : Atom) (yes no : Tree)

open Tree

def read (a : Atom) := ask a (tip true) (tip false)

-- Replace each answer by the continuation selected by that answer.
def pick : Tree → Tree → Tree → Tree
  | tip true, p, _ => p
  | tip false, _, q => q
  | ask a l r, p, q => ask a (pick l p q) (pick r p q)

inductive Gate where
  | neg | was | both | either | implies | cond

open Gate

def yes : Gate → Tree → Tree
  | neg, _ => tip false
  | was, _ | either, _ => tip true
  | both, b | implies, b | Gate.cond, b => b

def no : Gate → Tree → Tree → Tree
  | neg, _, _ | implies, _, _ => tip true
  | was, _, _ | both, _, _ => tip false
  | either, b, _ => b
  | Gate.cond, _, c => c

def act (g : Gate) (a b c : Tree) := pick a (yes g b) (no g b c)

-- A derivation is a finite term. Unused input slots are ignored and
-- always admit false as padding. F selects any subset of the six gates.
inductive Gen (F : Gate → Prop) (ok : Tree → Prop) : Tree → Prop where
  | val (v : Bool) : ok (tip v) → Gen F ok (tip v)
  | var (a : Atom) : ok (read a) → Gen F ok (read a)
  | op {g a b c} : F g → Gen F ok a → Gen F ok b → Gen F ok c →
      ok (act g a b c) → Gen F ok (act g a b c)

def depth : Tree → Nat
  | tip _ => 0
  | ask _ l r => (max (depth l) (depth r)).succ

abbrev Fits (n : Nat) (a : Tree) := depth a ≤ n
abbrev Free (F : Gate → Prop) (t : Tree) := Gen F (fun _ => True) t

variable {F : Gate → Prop} {n : Nat} {t : Tree}

theorem sound (h : Gen F (Fits n) t) : Free F t ∧ Fits n t := by
  induction h with
  | val v ok => exact ⟨.val v trivial,ok⟩
  | var a ok => exact ⟨.var a trivial,ok⟩
  | op en _ _ _ ok a b c => exact ⟨.op en a.1 b.1 c.1 trivial,ok⟩

private theorem bounds (a b : Nat) : a ≤ max a b ∧ b ≤ max a b := by
  change a ≤ (if a ≤ b then b else a) ∧ b ≤ (if a ≤ b then b else a)
  by_cases h : a ≤ b
  · rw [if_pos h]; exact ⟨h,Nat.le_refl _⟩
  · rw [if_neg h]; exact ⟨Nat.le_refl _,Nat.le_of_not_ge h⟩

private theorem liftMax {a b c d : Nat} (l : a ≤ c) (r : b ≤ d) :
    max a b ≤ max c d := by
  change (if a ≤ b then b else a) ≤ max c d
  by_cases h : a ≤ b
  · rw [if_pos h]; exact Nat.le_trans r (bounds c d).2
  · rw [if_neg h]; exact Nat.le_trans l (bounds c d).1

theorem guardDepth (a b c : Tree) : depth a ≤ depth (pick a b c) := by
  induction a with
  | tip v => exact Nat.zero_le _
  | ask _ _ _ l r => exact Nat.succ_le_succ (liftMax l r)

def clip (n : Nat) (a : Tree) := if depth a ≤ n then a else tip false

theorem same {a : Tree} (ok : Fits n a) : clip n a = a := if_pos ok

theorem clipTip (n : Nat) (b : Bool) : clip n (tip b) = tip b :=
  same (Nat.zero_le _)

-- Replacing all over-deep alternatives cannot change any small result:
-- at each reachable leaf the selected alternative is itself small.
theorem alternatives (a b c : Tree) (ok : Fits n (pick a b c)) :
    pick a (clip n b) (clip n c) = pick a b c := by
  induction a with
  | tip v =>
    cases v
    · exact same (a := c) ok
    · exact same (a := b) ok
  | ask q l r hl hr =>
    have bound : max (depth (pick l b c)) (depth (pick r b c)) ≤ n :=
      Nat.le_trans (Nat.le_succ _) ok
    rw [pick,pick,hl (Nat.le_trans (bounds _ _).1 bound),
      hr (Nat.le_trans (bounds _ _).2 bound)]

theorem gateClip (g : Gate) (a b c : Tree) (ok : Fits n (act g a b c)) :
    act g (clip n a) (clip n b) (clip n c) = act g a b c := by
  have l : yes g (clip n b) = clip n (yes g b) := by
    cases g <;> first | rfl | exact (clipTip _ _).symm
  have r : no g (clip n b) (clip n c) = clip n (no g b c) := by
    cases g <;> first | rfl | exact (clipTip _ _).symm
  have left : Fits n a := Nat.le_trans (guardDepth a (yes g b) (no g b c)) ok
  unfold act
  rw [l,r,same left]
  exact alternatives _ _ _ ok

theorem prune (n : Nat) (h : Free F t) : Gen F (Fits n) (clip n t) := by
  induction h with
  | val v _ => rw [clipTip]; exact .val v (Nat.zero_le _)
  | var a _ =>
    unfold clip
    split
    · exact .var a ‹_›
    · exact .val false (Nat.zero_le _)
  | @op g a b c en _ _ _ _ ha hb hc =>
    unfold clip
    split
    · rename_i ok
      have eq := gateClip g a b c ok
      have fit : Fits n (act g (clip n a) (clip n b) (clip n c)) := by rw [eq]; exact ok
      exact eq ▸ (Gen.op en ha hb hc fit)
    · exact .val false (Nat.zero_le _)

theorem cutoff : Gen F (Fits n) t ↔ Free F t ∧ Fits n t :=
  ⟨sound, fun ⟨h,ok⟩ => same ok ▸ prune n h⟩

-- A sensitive endpoint changes its answer with the final reply.
-- The orientation d is the output on the true reply.
def Last (a : Atom) (d : Bool) : Tree → Prop
  | tip _ => False
  | ask name l r => (name = a ∧ l = tip d ∧ r = tip (!d)) ∨ Last a d l ∨ Last a d r

def Uniform (t : Tree) :=
  ∀ a d b e, Last a d t → Last b e t → a = b ∧ d = e

def Literal (p : Tree) := ∃ v, p = tip v

private theorem noneLast {a d p} (l : Literal p) (h : Last a d p) : False := by
  obtain ⟨_,rfl⟩ := l
  exact h

-- Each endpoint lies in a copied branch or was already an endpoint of
-- the test. The latter is possible only with two literal continuations.
theorem origin {a d t p q} (h : Last a d (pick t p q)) :
    Last a d p ∨ Last a d q ∨
      Literal p ∧ Literal q ∧ ∃ e, Last a e t ∧ pick (tip e) p q = tip d := by
  induction t with
  | tip v =>
    cases v
    · exact .inr (.inl h)
    · exact .inl h
  | ask name l r hl hr =>
    rw [pick,Last] at h
    rcases h with ⟨xa,left,right⟩ | left | right
    · right; right
      cases l with
      | ask => cases left
      | tip u =>
        cases r with
        | ask => cases right
        | tip v =>
          have diff : u ≠ v := by
            intro eq
            rw [eq] at left
            have bad := left.symm.trans right
            cases d <;> cases bad
          cases u <;> cases v
          · exact False.elim (diff rfl)
          · exact ⟨⟨_,right⟩,⟨_,left⟩,false,.inl ⟨xa,rfl,rfl⟩,left⟩
          · exact ⟨⟨_,left⟩,⟨_,right⟩,true,.inl ⟨xa,rfl,rfl⟩,left⟩
          · exact False.elim (diff rfl)
    · rcases hl left with h | h | ⟨lp,lq,e,hit,eq⟩
      · exact .inl h
      · exact .inr (.inl h)
      · exact .inr (.inr ⟨lp,lq,e,.inr (.inl hit),eq⟩)
    · rcases hr right with h | h | ⟨lp,lq,e,hit,eq⟩
      · exact .inl h
      · exact .inr (.inl h)
      · exact .inr (.inr ⟨lp,lq,e,.inr (.inr hit),eq⟩)

theorem shortCircuit {a b c : Tree} (ha : Uniform a) (hb : Uniform b)
    (hc : Uniform c) (one : Literal b ∨ Literal c) : Uniform (pick a b c) := by
  intro i d j e h k
  rcases origin h with p | q | ⟨lb,lc,u,j,r⟩ <;>
    rcases origin k with s | t | ⟨lb',lc',v,l,w⟩
  · exact hb _ _ _ _ p s
  · exact False.elim (one.elim (fun m => noneLast m p) (fun m => noneLast m t))
  · exact False.elim (noneLast lb' p)
  · exact False.elim (one.elim (fun m => noneLast m s) (fun m => noneLast m q))
  · exact hc _ _ _ _ q t
  · exact False.elim (noneLast lc' q)
  · exact False.elim (noneLast lb s)
  · exact False.elim (noneLast lc t)
  · obtain ⟨eq,rfl⟩ := ha _ _ _ _ j l
    exact ⟨eq,tip.inj (r.symm.trans w)⟩

theorem uniformTip (b : Bool) : Uniform (tip b) := fun _ _ _ _ h => False.elim h

theorem uniformRead (a : Atom) : Uniform (read a) := by
  intro i d j e h k
  rcases h with ⟨a1,l,_⟩ | h | h
  · rcases k with ⟨a2,r,_⟩ | k | k
    · exact ⟨a1.symm.trans a2,tip.inj (l.symm.trans r)⟩
    · exact False.elim k
    · exact False.elim k
  · exact False.elim h
  · exact False.elim h

theorem endpoint (h : Free F t) : F Gate.cond ∨ Uniform t := by
  induction h with
  | val b _ => exact .inr (uniformTip b)
  | var name _ => exact .inr (uniformRead name)
  | @op g a b c en _ _ _ _ ha hb hc =>
    rcases ha with h | ha
    · exact .inl h
    rcases hb with h | hb
    · exact .inl h
    rcases hc with h | hc
    · exact .inl h
    have side : F Gate.cond ∨ Literal (yes g b) ∨ Literal (no g b c) := by
      cases g with
      | neg | was | either => exact .inr (.inl ⟨_,rfl⟩)
      | both | implies => exact .inr (.inr ⟨_,rfl⟩)
      | cond => exact .inl en
    rcases side with h | side
    · exact .inl h
    refine .inr (shortCircuit ha ?_ ?_ side)
    · cases g <;> first | exact hb | exact uniformTip _
    · cases g <;> first | exact hb | exact hc | exact uniformTip _

theorem uniform (exclude : ¬ F Gate.cond) (h : Free F t) : Uniform t :=
  (endpoint h).resolve_left exclude

open Atom

def branch := act Gate.cond (read x) (read y) (read z)

theorem needsCond (h : Free F branch) : F Gate.cond := by
  rcases endpoint h with en | uni
  · exact en
  have bad := uni y true z true
    (.inr (.inl (.inl ⟨rfl,rfl,rfl⟩))) (.inr (.inr (.inl ⟨rfl,rfl,rfl⟩)))
  cases bad.1

theorem polarity (exclude : ¬ F Gate.cond) :
    ¬ Free F (ask x (read y) (ask y (tip false) (tip true))) := by
  intro h
  have bad := uniform exclude h y true y false
    (.inr (.inl (.inl ⟨rfl,rfl,rfl⟩))) (.inr (.inr (.inl ⟨rfl,rfl,rfl⟩)))
  cases bad.2

-- Positive expansions, with arbitrary effectful argument trees.
theorem compose (a b c d e : Tree) :
    pick (pick a b c) d e = pick a (pick b d e) (pick c d e) := by
  induction a with
  | tip u => cases u <;> rfl
  | ask _ _ _ l r => rw [pick,pick,pick,l,r]

theorem identity (a : Tree) : pick a (tip true) (tip false) = a := by
  induction a with
  | tip u => cases u <;> rfl
  | ask _ _ _ l r => rw [pick,l,r]

abbrev bottom := tip false
abbrev imp (a b : Tree) := act implies a b bottom
abbrev inv (a : Tree) := imp a bottom

theorem negByImp (a : Tree) : act neg a bottom bottom = inv a := rfl

theorem bothByImp (a b : Tree) :
    inv (imp a (inv b)) = act both a b bottom := by
  change pick (pick a (pick b bottom (tip true)) (tip true)) bottom (tip true) =
    pick a b bottom
  rw [compose,compose]
  change pick a (pick b (tip true) bottom) bottom = _
  rw [identity]

theorem eitherByImp (a b : Tree) : imp (inv a) b = act either a b bottom := by
  change pick (pick a bottom (tip true)) b (tip true) = pick a (tip true) b
  rw [compose]
  rfl

theorem impFromBoth (a b : Tree) :
    act neg (act both a (act neg b bottom bottom) bottom) bottom bottom = imp a b := by
  change pick (pick a (pick b bottom (tip true)) bottom) bottom (tip true) =
    pick a b (tip true)
  rw [compose,compose]
  change pick a (pick b (tip true) bottom) (tip true) = _
  rw [identity]

theorem impFromEither (a b : Tree) :
    act either (act neg a bottom bottom) b bottom = imp a b := by
  change pick (pick a bottom (tip true)) (tip true) b = pick a b (tip true)
  rw [compose]
  rfl

theorem condComplete (en : F Gate.cond) (a : Tree) : Free F a := by
  induction a with
  | tip v => exact .val v trivial
  | ask name _ _ l r => exact Gen.op en (.var name trivial) l r trivial

theorem condCriterion : (∀ a, Free F a) ↔ F Gate.cond :=
  ⟨fun h => needsCond (h branch),condComplete⟩

theorem impliesComplete {G : Gate → Prop} (noCond : ¬ F Gate.cond)
    (en : G implies) (h : Free F t) : Free G t := by
  have use {a b} (ha : Free G a) (hb : Free G b) : Free G (imp a b) :=
    .op en ha hb (.val false trivial) trivial
  have flip {a} (ha : Free G a) : Free G (inv a) := use ha (.val false trivial)
  induction h with
  | val v _ => exact .val v trivial
  | var a _ => exact .var a trivial
  | @op g a b c ok _ _ _ _ ha hb _ =>
    cases g with
    | neg => exact flip ha
    | was =>
      change Free G (pick a (tip true) (tip false))
      rw [identity]
      exact ha
    | implies => exact use ha hb
    | both => exact bothByImp a b ▸ flip (use ha (flip hb))
    | either => exact eitherByImp a b ▸ use (flip ha) hb
    | cond => exact False.elim (noCond ok)

-- A second observation, on the same term. A gate may expose its own tag,
-- no tag, or any input tag, including even an ignored argument's tag.
-- This overapproximation is used only to rule out missing tags.
inductive Joint (F : Gate → Prop) : Tree → Option Gate → Prop where
  | val (v : Bool) : Joint F (tip v) none
  | var (a : Atom) : Joint F (read a) none
  | op {g a b c i j k o} : F g → Joint F a i → Joint F b j → Joint F c k →
      (o = none ∨ o = some g ∨ o = i ∨ o = j ∨ o = k) → Joint F (act g a b c) o

theorem forget {o} (h : Joint F t o) : Free F t := by
  induction h with
  | val v => exact .val v trivial
  | var a => exact .var a trivial
  | op en _ _ _ _ a b c => exact .op en a b c trivial

theorem inherits {o} (h : Joint F t o) (target : Gate) (observed : o = some target) :
    F target := by
  induction h with
  | val | var => cases observed
  | op en _ _ _ out l r s =>
    rcases out with empty | own | a | b | c
    · cases empty.symm.trans observed
    · exact Option.some.inj (own.symm.trans observed) ▸ en
    · exact l (a.symm.trans observed)
    · exact r (b.symm.trans observed)
    · exact s (c.symm.trans observed)

theorem jointNeedsAll (conditional : Free F branch)
    (tags : ∀ g, g ≠ Gate.cond → ∃ a, Joint F a (some g)) (g : Gate) : F g := by
  have seen (op : Gate) (h : op ≠ Gate.cond) : F op := by
    obtain ⟨_,proof⟩ := tags op h
    exact inherits proof op rfl
  cases g with
  | cond => exact needsCond conditional
  | neg | was | either | both | implies => exact seen _ (by intro e; cases e)

-- Distinguish callbacks by observing just the next request or the final
-- Boolean after each finite reply prefix. Extra replies leave a tip fixed.
def view : Tree → List Bool → Sum Bool Atom
  | tip b, _ => .inl b
  | ask name _ _, [] => .inr name
  | ask _ l _, true :: rest => view l rest
  | ask _ _ r, false :: rest => view r rest

theorem separates (p q : Tree) (eq : ∀ word, view p word = view q word) : p = q := by
  induction p generalizing q with
  | tip b =>
    cases q with
    | ask => cases eq []
    | tip c => exact congrArg tip (Sum.inl.inj (eq []))
  | ask name l r hl hr =>
    cases q with
    | tip => cases eq []
    | ask name' u v =>
      have label : name = name' := Sum.inr.inj (eq [])
      rw [label,hl u (fun w => eq (true :: w)),hr v (fun w => eq (false :: w))]

theorem repeated :
    let p := act both (read x) (read x) bottom
    view p [true,false] = .inl false ∧ view (read x) [true,false] = .inl true :=
  ⟨rfl,rfl⟩

theorem discarded :
    let deep := act both (read x) branch bottom
    depth deep = 3 ∧ act both bottom deep bottom = bottom ∧
    depth (act both (read y) deep bottom) = 4 :=
  ⟨rfl,rfl,rfl⟩

#print axioms sound
#print axioms guardDepth
#print axioms alternatives
#print axioms gateClip
#print axioms prune
#print axioms cutoff
#print axioms origin
#print axioms shortCircuit
#print axioms endpoint
#print axioms uniform
#print axioms needsCond
#print axioms polarity
#print axioms compose
#print axioms identity
#print axioms negByImp
#print axioms bothByImp
#print axioms eitherByImp
#print axioms impFromBoth
#print axioms impFromEither
#print axioms condComplete
#print axioms condCriterion
#print axioms impliesComplete
#print axioms forget
#print axioms inherits
#print axioms jointNeedsAll
#print axioms separates
#print axioms repeated
#print axioms discarded

end Lion.Term
