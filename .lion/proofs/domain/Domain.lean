import Std

/- GF.DOMAIN. A fixed derivation supplies one local obligation at each use.
   'none' is an arithmetic or structural failure. 'some xs' requires all
   names in xs. Order and repetitions are immaterial for membership. -/
namespace Lion.Domain

abbrev Permission (N : Type) := N → Prop
abbrev Use (N : Type) := Option (List N)

variable {N W : Type}

def sub (p q : Permission N) := ∀ x, p x → q x

def full : Permission N := fun _ => True

def remove (p : Permission N) (x : N) : Permission N := fun y => p y ∧ y ≠ x

def contains (xs : List N) : Permission N := fun x => x ∈ xs

def allows (p : Permission N) : Use N → Prop
  | none => False
  | some xs => sub (contains xs) p

-- Check one fixed tree directly, always passing the same permissions.
inductive Tree (N : Type) where
  | done
  | step (u : Use N) (next : Tree N)
  | split (u : Use N) (left right : Tree N)

def accepted (p : Permission N) : Tree N → Prop
  | .done => True
  | .step u t => allows p u ∧ accepted p t
  | .split u a b => allows p u ∧ accepted p a ∧ accepted p b

def union : Use N → Use N → Use N
  | some xs, some ys => some (xs ++ ys)
  | _, _ => none

-- Compile the same tree once, with no access to the permissions.
def summary : Tree N → Use N
  | .done => some []
  | .step u t => union u (summary t)
  | .split u a b => union u (union (summary a) (summary b))

def need (t : Tree N) : Permission N := fun x =>
  ∃ xs, summary t = some xs ∧ x ∈ xs

theorem join (p : Permission N) (u v : Use N) :
    allows p (union u v) ↔ allows p u ∧ allows p v := by
  cases u <;> cases v <;> simp only [union, allows, false_and, and_false]
  constructor
  · intro h
    exact ⟨fun x g => h x (List.mem_append_left _ g),
      fun x g => h x (List.mem_append_right _ g)⟩
  · rintro ⟨a,b⟩ x hx
    exact (List.mem_append.mp hx).elim (a x) (b x)

theorem fixed (p : Permission N) (t : Tree N) :
    accepted p t ↔ allows p (summary t) := by
  induction t with
  | done => simp [accepted, summary, allows, sub, contains]
  | step u t ih => rw [accepted, summary, join, ih]
  | split u a b ia ib => rw [accepted, summary, join, join, ia, ib]

theorem whole (t : Tree N) :
    accepted full t ↔ ∃ xs, summary t = some xs := by
  rw [fixed]
  cases summary t <;> simp [allows, sub, full]

theorem impossible (t : Tree N) :
    summary t = none ↔ ∀ p, ¬ accepted p t := by
  constructor
  · intro no p
    rw [fixed, no]
    exact fun h => h
  · intro h
    cases g : summary t with
    | none => rfl
    | some xs => exact False.elim (h full ((whole t).mpr ⟨xs,g⟩))

theorem weakening {p q : Permission N} {t : Tree N}
    (h : sub p q) (ok : accepted p t) : accepted q t := by
  rw [fixed] at *
  cases e : summary t with
  | none => rw [e] at ok; exact ok
  | some xs => rw [e] at ok; exact fun x hx => h x (ok x hx)

theorem required {t : Tree N} {xs : List N} (h : summary t = some xs) (x : N) :
    need t x ↔ x ∈ xs := by
  simp [need, h]

theorem minimum {t : Tree N} (ok : accepted full t) (p : Permission N) :
    accepted p t ↔ sub (need t) p := by
  obtain ⟨xs,h⟩ := (whole t).mp ok
  rw [fixed,h]
  exact ⟨fun yes x hx => yes x ((required h x).mp hx),
    fun yes x hx => yes x ((required h x).mpr hx)⟩

def Least (t : Tree N) (p : Permission N) :=
  accepted p t ∧ ∀ q, accepted q t → sub p q

theorem least {t : Tree N} (ok : accepted full t) : Least t (need t) :=
  ⟨(minimum ok _).mpr fun _ h => h, fun q => (minimum ok q).mp⟩

theorem unique {t : Tree N} {p q : Permission N} (a : Least t p) (b : Least t q)
    (x : N) : p x ↔ q x := ⟨a.2 q b.1 x, b.2 p a.1 x⟩

theorem meet {t : Tree N} {p q : Permission N} :
    accepted (fun x => p x ∧ q x) t ↔ accepted p t ∧ accepted q t := by
  constructor
  · intro ok
    exact ⟨weakening (fun _ h => h.1) ok,weakening (fun _ h => h.2) ok⟩
  · rintro ⟨a,b⟩
    have h : accepted full t := weakening (fun _ _ => True.intro) a
    exact (minimum h _).mpr fun x g =>
      ⟨(minimum h _).mp a x g,(minimum h _).mp b x g⟩

theorem deletion {t : Tree N} {p : Permission N} (ok : accepted p t) (x : N) :
    accepted (remove p x) t ↔ ¬ need t x := by
  have h : accepted full t := weakening (fun _ _ => True.intro) ok
  rw [minimum h]
  constructor
  · exact fun a hx => (a x hx).2 rfl
  · intro a y hy
    exact ⟨(minimum h p).mp ok y hy, fun eq => a (eq ▸ hy)⟩

theorem missing {t : Tree N} {p : Permission N} (ok : accepted p t) (x : N) :
    ¬ accepted (remove p x) t ↔ need t x := by
  rw [deletion ok]
  exact ⟨Classical.byContradiction,fun h g => g h⟩

-- An inventory may be larger than the variables actually used. One positive
-- check and one removal for each listed name suffice, even for no uses.
def recover (t : Tree N) (xs : List N) (x : N) :=
  x ∈ xs ∧ ¬accepted (remove (contains xs) x) t

theorem recovered {t : Tree N} {xs : List N} (ok : accepted (contains xs) t)
    (x : N) : recover t xs x ↔ need t x := by
  have h : accepted full t := weakening (fun _ _ => True.intro) ok
  exact ⟨fun g => (missing ok x).mp g.2,
    fun g => ⟨(minimum h _).mp ok x g,(missing ok x).mpr g⟩⟩

theorem sufficient {t : Tree N} {xs : List N} (ok : accepted (contains xs) t) :
    Least t (recover t xs) := by
  have h : accepted full t := weakening (fun _ _ => True.intro) ok
  exact ⟨(minimum h _).mpr fun x => (recovered ok x).mpr,
    fun q g x hx => (minimum h q).mp g x ((recovered ok x).mp hx)⟩

theorem empty {t : Tree N} (h : summary t = some []) :
    ∀ p, accepted p t := by
  intro p
  rw [fixed,h]
  simp [allows,sub,contains]

-- A black-box reader can be queried without revealing its tree. The
-- inventory must contain every needed name before failure is conclusive.
def infer (ask : Permission N → Bool) (xs : List N) : Use N :=
  if ask (contains xs) then some (xs.filter fun x => !ask (remove (contains xs) x))
  else none

theorem consult {t : Tree N} {xs : List N} {ask : Permission N → Bool}
    (covers : sub (need t) (contains xs)) (honest : ∀ p, ask p = true ↔ accepted p t)
    (p : Permission N) :
    allows p (infer ask xs) ↔ accepted p t := by
  unfold infer
  split
  · rename_i yes
    have ok := (honest _).mp yes
    have h : accepted full t := weakening (fun _ _ => True.intro) ok
    rw [minimum h]
    have mem (x : N) :
        x ∈ xs.filter (fun y => !ask (remove (contains xs) y)) ↔ need t x := by
      rw [← recovered ok x]
      simp only [List.mem_filter, Bool.not_eq_true', recover, ← honest, Bool.not_eq_true]
    exact ⟨fun a x g => a x ((mem x).mpr g), fun a x g => a x ((mem x).mp g)⟩
  · rename_i no
    refine ⟨fun h => False.elim h,fun h => False.elim (no ((honest _).mpr ?_))⟩
    exact (minimum (weakening (fun _ _ => True.intro) h) _).mpr covers

-- The coefficient passed in is the completed sum, before a tightening.
def names (keys : List N) (coeff : N → Int) :=
  keys.filter fun x => decide (coeff x ≠ 0)

theorem support (keys : List N) (coeff : N → Int) (x : N) :
    x ∈ names keys coeff ↔ x ∈ keys ∧ coeff x ≠ 0 := by
  simp [names]

theorem cancelled {a b : N → Int} {x : N} (h : a x = -b x) (keys : List N) :
    x ∉ names keys (fun y => a y + b y) := by
  rw [support]
  exact fun g => g.2 (by omega)

-- Failure of one-name recovery for alternative derivations.
def single (x : Bool) : Tree Bool := .step (some [x]) .done

def choice (p : Permission Bool) := accepted p (single false) ∨ accepted p (single true)

theorem either (p : Permission Bool) : choice p ↔ p false ∨ p true := by
  simp [choice,single,accepted,allows,sub,contains]

theorem alternatives :
    choice full ∧ (∀ x, choice (remove full x)) ∧ ¬choice (fun _ => False) := by
  refine ⟨(either _).mpr (.inl True.intro),?_,fun h => ?_⟩
  · intro x
    cases x with
    | false => exact (either _).mpr (.inr ⟨True.intro,by decide⟩)
    | true => exact (either _).mpr (.inl ⟨True.intro,by decide⟩)
  · exact ((either _).mp h).elim id id

theorem noMinimum : ¬∃ p, choice p ∧ ∀ q, choice q → sub p q := by
  rintro ⟨p,ok,minimal⟩
  have absent (x : Bool) (hx : p x) : False :=
    (minimal _ (alternatives.2.1 x) x hx).2 rfl
  exact ((either p).mp ok).elim (absent false) (absent true)

/- Branch assumptions are local. In contrast, the same permission p
   justifies every use. The world may encode any additional constraints. -/
def covers (base low high : W → Prop) :=
  ∀ w, base w → low w ∨ high w

def branches (base low high : W → Prop) :=
  ∀ goal : W → Prop, (∀ w, base w → low w → goal w) →
    (∀ w, base w → high w → goal w) → ∀ w, base w → goal w

theorem splitRule (base low high : W → Prop) :
    covers base low high ↔ branches base low high := by
  constructor
  · exact fun h _ a b w ok => (h w ok).elim (a w ok) (b w ok)
  · intro h
    exact h (fun w => low w ∨ high w) (fun _ _ => Or.inl) (fun _ _ => Or.inr)

-- These are local soundness premises, not assertions that a particular
-- arithmetic implementation supplies them. Each terminal row must refute
-- its branch, and each transition must preserve possible worlds.
inductive Justified (p : Permission N) : (W → Prop) → Tree N → Prop where
  | done {base} (refute : ∀ w, ¬base w) : Justified p base .done
  | step {base claim : W → Prop} {u t}
      (implied : allows p u → ∀ w, base w → claim w)
      (next : Justified p (fun w => base w ∧ claim w) t) :
      Justified p base (.step u t)
  | split {base low high : W → Prop} {u a b}
      (complete : allows p u → covers base low high)
      (left : Justified p (fun w => base w ∧ low w) a)
      (right : Justified p (fun w => base w ∧ high w) b) :
      Justified p base (.split u a b)

theorem sound {p : Permission N} {base : W → Prop} {t : Tree N}
    (localLaws : Justified p base t) (valid : accepted p t) :
    ∀ w, ¬base w := by
  induction localLaws with
  | done h => exact h
  | step implied _ ih =>
    exact fun w h => ih valid.2 w ⟨h,implied valid.1 w h⟩
  | split complete _ _ a b =>
    intro w h
    exact (complete valid.1 w h).elim (fun l => a valid.2.1 w ⟨h,l⟩)
      (fun r => b valid.2.2 w ⟨h,r⟩)

def low (b x : Int) := 0 ≤ -x + b

def high (b x : Int) := 0 ≤ x + (-b-1)

theorem dichotomy (b x : Int) :
    (low b x ∨ high b x) ∧ ¬ (low b x ∧ high b x) := by
  unfold low high
  omega

-- Worlds provide numerators over a common positive denominator d. A
-- permission promises divisibility only for a licensed name.
def respects (d : Int) (p : Permission N) (world : N → Int) :=
  ∀ x, p x → ∃ n, world x = d*n

def expression (k w : N → Int) : List N → Int
  | [] => 0
  | x :: xs => k x * w x + expression k w xs

theorem integral {p : Permission N} {d : Int} {w k : N → Int} {keys : List N}
    (model : respects d p w) (ok : allows p (some (names keys k))) :
    ∃ n, expression k w keys = d*n := by
  induction keys with
  | nil => exact ⟨0,(Int.mul_zero d).symm⟩
  | cons x xs ih =>
    have use (y : N) (h : y ∈ x :: xs) (g : k y ≠ 0) : p y :=
      ok y ((support _ _ _).mpr ⟨h,g⟩)
    have rest : allows p (some (names xs k)) := by
      intro y h
      obtain ⟨mem,nz⟩ := (support xs k y).mp h
      exact use y (.tail x mem) nz
    obtain ⟨n,hn⟩ := ih rest
    by_cases h : k x = 0
    · exact ⟨n,by rw [expression,h,Int.zero_mul,Int.zero_add,hn]⟩
    obtain ⟨m,hm⟩ := model x (use x (.head _) h)
    refine ⟨k x * m + n, ?_⟩
    rw [expression,hn,hm,Int.mul_add,Int.mul_left_comm (k x) d m]

theorem licensed {p : Permission N} {d : Int} (hd : 0 < d)
    (k : N → Int) (keys : List N) (b : Int)
    (ok : allows p (some (names keys k))) :
    covers (respects d p) (fun w => 0 ≤ -expression k w keys + d*b)
      (fun w => 0 ≤ expression k w keys + d*(-b-1)) := by
  intro w h
  obtain ⟨x,hx⟩ := integral h ok
  simp only [hx]
  rcases (dichotomy b x).1 with a | a
  · left
    rw [← Int.mul_neg, ← Int.mul_add]
    exact Int.mul_nonneg (Int.le_of_lt hd) a
  · right
    rw [← Int.mul_add]
    exact Int.mul_nonneg (Int.le_of_lt hd) a

-- Numerators at denominator 2. Both children refute their branch for
-- x = b + 1/2. The conclusion is false precisely because neither applies.
def middle (b n : Int) := n = 2*b + 1

def below (b n : Int) := 0 ≤ -n + 2*b

def above (b n : Int) := 0 ≤ n + 2*(-b-1)

theorem half (b : Int) :
    (∃ n, middle b n) ∧
    (∀ n, middle b n → ¬ below b n) ∧
    (∀ n, middle b n → ¬ above b n) ∧
    ¬covers (middle b) (below b) (above b) := by
  refine ⟨⟨_,rfl⟩,?_,?_,?_⟩
  · unfold middle below
    omega
  · unfold middle above
    omega
  · intro h
    have g := h (2*b+1) rfl
    unfold below above at g
    omega

#print axioms join
#print axioms fixed
#print axioms whole
#print axioms impossible
#print axioms weakening
#print axioms required
#print axioms minimum
#print axioms least
#print axioms unique
#print axioms meet
#print axioms deletion
#print axioms missing
#print axioms recovered
#print axioms sufficient
#print axioms empty
#print axioms consult
#print axioms support
#print axioms cancelled
#print axioms either
#print axioms alternatives
#print axioms noMinimum
#print axioms splitRule
#print axioms sound
#print axioms dichotomy
#print axioms integral
#print axioms licensed
#print axioms half
end Lion.Domain
