import Strategy

namespace Lion.Conflict

/- Families of finite edges denote upward closed sets of losing beliefs.
   The order and multiplicity of a chosen edge are immaterial to containment. -/
variable {W J : Type}

abbrev Family (W : Type) := List W → Prop
abbrev Belief (W : Type) := W → Bool

def Inside (e : List W) (b : Belief W) := ∀ w ∈ e, b w = true

def Blocks (f : Family W) (b : Belief W) := ∃ e, f e ∧ Inside e b

theorem upward (f : Family W) (b d : Belief W) (le : ∀ w, b w = true → d w = true) :
    Blocks f b → Blocks f d :=
  fun ⟨e,m,h⟩ => ⟨e,m,fun w i => le w (h w i)⟩

-- Keep only actual edges and retain a subset of every original edge.
theorem absorption (f small : Family W) (keep : ∀ e, small e → f e)
    (cover : ∀ e, f e → ∃ d, small d ∧ ∀ w ∈ d, w ∈ e) (b : Belief W) :
    Blocks small b ↔ Blocks f b := by
  constructor
  · exact fun ⟨e,h,m⟩ => ⟨e,keep _ h,m⟩
  · rintro ⟨e,h,m⟩
    obtain ⟨d,g,sub⟩ := cover e h
    exact ⟨d,g,fun w i => m w (sub w i)⟩

-- Reordering an edge and deleting repeated occurrences can change its
-- literal identity. It suffices to exhibit edges contained in each other.
def Refines (f g : Family W) := ∀ e, f e → ∃ d, g d ∧ ∀ w ∈ d, w ∈ e

theorem transport {f g : Family W} (h : Refines f g) (b : Belief W) :
    Blocks f b → Blocks g b := by
  rintro ⟨e,m,inB⟩
  obtain ⟨d,n,sub⟩ := h e m
  exact ⟨d,n,fun w i => inB w (sub w i)⟩

theorem normalization {f g : Family W} (h : Refines f g) (k : Refines g f) (b : Belief W) :
    Blocks f b ↔ Blocks g b :=
  ⟨transport h b,transport k b⟩

def plus (f g : Family W) : Family W := fun e => f e ∨ g e

def times (f g : Family W) : Family W := fun e => ∃ s t, f s ∧ g t ∧ e = s ++ t

def sum (js : List J) (f : J → Family W) : Family W := fun e => ∃ j ∈ js, f j e

def product (f : J → Family W) : List J → Family W
  | [] => fun e => e = []
  | j :: js => times (f j) (product f js)

def pick (ws : List W) (p : W → Bool) : Family W :=
  fun e => ∃ w ∈ ws, p w = true ∧ e = [w]

theorem addition (f g : Family W) (b : Belief W) :
    Blocks (plus f g) b ↔ Blocks f b ∨ Blocks g b := by
  constructor
  · rintro ⟨e,h|h,i⟩
    · exact .inl ⟨e,h,i⟩
    · exact .inr ⟨e,h,i⟩
  · rintro (⟨e,h,i⟩|⟨e,h,i⟩)
    · exact ⟨e,.inl h,i⟩
    · exact ⟨e,.inr h,i⟩

private theorem joined (s t : List W) (b : Belief W) (x : Inside s b) (y : Inside t b) :
    Inside (s ++ t) b := by
  induction s with
  | nil => exact y
  | cons u s ih =>
    intro w m
    cases m with
    | head => exact x _ (.head _)
    | tail _ m => exact ih (fun v i => x v (.tail _ i)) w m

theorem multiplication (f g : Family W) (b : Belief W) :
    Blocks (times f g) b ↔ Blocks f b ∧ Blocks g b := by
  constructor
  · rintro ⟨e,⟨s,t,x,y,rfl⟩,h⟩
    exact ⟨⟨s,x,fun w i => h w (List.mem_append_left _ i)⟩,
      ⟨t,y,fun w i => h w (List.mem_append_right _ i)⟩⟩
  · rintro ⟨⟨s,x,hs⟩,⟨t,y,ht⟩⟩
    exact ⟨_,⟨s,t,x,y,rfl⟩,joined s t b hs ht⟩

theorem alternatives (f : J → Family W) (js : List J) (b : Belief W) :
    Blocks (sum js f) b ↔ ∃ j ∈ js, Blocks (f j) b :=
  ⟨fun ⟨e,⟨j,i,h⟩,m⟩ => ⟨j,i,e,h,m⟩,fun ⟨j,i,e,h,m⟩ => ⟨e,⟨j,i,h⟩,m⟩⟩

theorem obligations (f : J → Family W) (js : List J) (b : Belief W) :
    Blocks (product f js) b ↔ ∀ j ∈ js, Blocks (f j) b := by
  induction js with
  | nil => exact ⟨fun _ _ i => (by cases i),fun _ => ⟨[],rfl,fun _ i => by cases i⟩⟩
  | cons j js ih =>
    apply (multiplication _ _ _).trans
    constructor
    · rintro ⟨x,y⟩ k i
      cases i with
      | head => exact x
      | tail _ m => exact ih.mp y k m
    · exact fun h => ⟨h _ (.head _),ih.mpr (fun k i => h k (.tail _ i))⟩

theorem singleton (ws : List W) (p : W → Bool) (b : Belief W) :
    Blocks (pick ws p) b ↔ ∃ w ∈ ws, b w = true ∧ p w = true := by
  constructor
  · rintro ⟨e,⟨w,i,y,rfl⟩,h⟩
    exact ⟨w,i,h _ (.head _),y⟩
  · rintro ⟨w,i,h,y⟩
    refine ⟨[w],⟨w,i,y,rfl⟩,?_⟩
    intro v m
    cases m with
    | head => exact h
    | tail _ n => cases n

-- Elementary list and Boolean laws stated without propositional extensionality.
private theorem someTrue (xs : List J) (p : J → Bool) :
    (∃ i ∈ xs, p i = true) ↔ xs.any p = true := by
  induction xs with
  | nil => exact ⟨fun ⟨_,m,_⟩ => (by cases m),fun h => Bool.noConfusion h⟩
  | cons x xs ih =>
    rw [List.any_cons]
    cases e : p x with
    | true => exact ⟨fun _ => rfl,fun _ => ⟨x,.head _,e⟩⟩
    | false =>
      constructor
      · rintro ⟨y,m,h⟩
        cases m with
        | head => rw [e] at h; cases h
        | tail _ i => exact ih.mp ⟨y,i,h⟩
      · intro h
        obtain ⟨y,i,t⟩ := ih.mpr h
        exact ⟨y,.tail _ i,t⟩

private theorem everyFalse (xs : List J) (p : J → Bool) :
    (∀ i ∈ xs, p i = false) ↔ xs.any p = false := by
  constructor
  · intro h
    apply Bool.eq_false_iff.mpr
    intro yes
    obtain ⟨i,m,e⟩ := (someTrue _ _).mpr yes
    exact Bool.noConfusion ((h i m).symm.trans e)
  · intro h i m
    exact Bool.eq_false_iff.mpr (fun e => Bool.noConfusion
      (h.symm.trans ((someTrue _ _).mp ⟨i,m,e⟩)))

private theorem someFalse (xs : List J) (p : J → Bool) :
    (∃ i ∈ xs, p i = false) ↔ xs.all p = false := by
  induction xs with
  | nil => exact ⟨fun ⟨_,m,_⟩ => (by cases m),fun h => Bool.noConfusion h⟩
  | cons x xs ih =>
    rw [List.all_cons]
    cases e : p x with
    | false => exact ⟨fun _ => rfl,fun _ => ⟨x,.head _,e⟩⟩
    | true =>
      constructor
      · rintro ⟨y,m,h⟩
        cases m with
        | head => rw [e] at h; cases h
        | tail _ i => exact ih.mp ⟨y,i,h⟩
      · intro h
        obtain ⟨y,i,t⟩ := ih.mpr h
        exact ⟨y,.tail _ i,t⟩

private theorem bothTrue (x y : Bool) : x = true ∧ y = true ↔ (x && y) = true := by
  cases x <;> cases y <;> decide

private theorem bothFalse (x y : Bool) : x = false ∧ y = false ↔ (x || y) = false := by
  cases x <;> cases y <;> decide

private theorem eitherFalse (x y : Bool) : x = false ∨ y = false ↔ (x && y) = false := by
  cases x <;> cases y <;> decide

private theorem reject (x y : Bool) : x = true ∧ (!y) = true ↔ (!x || y) = false := by
  cases x <;> cases y <;> decide

/- The lists specify the finite universe. A command may have zero, one
   or many outcomes for a source. All sources giving the same public reply
   must share a continuation. The empty belief needs no continuation. -/
structure Arena where
  World : Type
  Answer : Type
  Cmd : Type
  Reply : Cmd → Type
  worlds : List World
  answers : List Answer
  commands : List Cmd
  replies : (c : Cmd) → List (Reply c)
  goal : World → Answer → Bool
  step : (c : Cmd) → World → Reply c → World → Bool

namespace Arena
variable (g : Arena)

-- Independent bounded decision by recursion on reply images.
def every (b : Belief g.World) (p : g.World → Bool) :=
  g.worlds.all (fun w => !b w || p w)

def done (b : Belief g.World) :=
  !g.worlds.any b || g.answers.any (fun a => g.every b (fun w => g.goal w a))

def enabled (c : g.Cmd) (w : g.World) :=
  (g.replies c).any (fun r => g.worlds.any (g.step c w r))

def image (b : Belief g.World) (c : g.Cmd) (r : g.Reply c) : Belief g.World :=
  fun v => g.worlds.any (fun w => b w && g.step c w r v)

def works (next : Belief g.World → Bool) (b : Belief g.World) (c : g.Cmd) :=
  g.every b (g.enabled c) && (g.replies c).all (fun r => next (g.image b c r))

def win : Nat → Belief g.World → Bool
  | 0, b => g.done b
  | n+1, b => g.done b || g.commands.any (g.works (win n) b)

-- Independent construction of conflicts without enumerating beliefs.
def outside (p : g.World → Bool) := pick g.worlds (fun w => !p w)

def refused : Family g.World :=
  times (pick g.worlds (fun _ => true))
    (product (fun a => g.outside (fun w => g.goal w a)) g.answers)

def pull (f : Family g.World) (c : g.Cmd) (r : g.Reply c) : Family g.World :=
  fun e => ∃ targets, f targets ∧
    product (fun v => pick g.worlds (fun w => g.step c w r v)) targets e

def failure (f : Family g.World) (c : g.Cmd) :=
  plus (g.outside (g.enabled c)) (sum (g.replies c) (g.pull f c))

def loss : Nat → Family g.World
  | 0 => g.refused
  | n+1 => times g.refused (product (g.failure (loss n)) g.commands)

variable (b : Belief g.World)

theorem outsideLaw (p : g.World → Bool) :
    Blocks (g.outside p) b ↔ g.every b p = false := by
  apply (singleton _ _ _).trans
  apply Iff.trans _ (someFalse _ _)
  exact ⟨fun ⟨w,m,h⟩ => ⟨w,m,(reject _ _).mp h⟩,
    fun ⟨w,m,h⟩ => ⟨w,m,(reject _ _).mpr h⟩⟩

theorem noAnswer : Blocks g.refused b ↔ g.done b = false := by
  apply (multiplication _ _ _).trans
  apply Iff.trans _ (bothFalse _ _)
  constructor
  · rintro ⟨inh,all⟩
    obtain ⟨w,m,h,_⟩ := (singleton _ _ _).mp inh
    have e := (someTrue _ _).mp ⟨w,m,h⟩
    exact ⟨by rw [e]; rfl, (everyFalse _ _).mp (fun a i =>
      (g.outsideLaw b _).mp ((obligations _ _ _).mp all a i))⟩
  · rintro ⟨inh,all⟩
    have e : g.worlds.any b = true := by
      cases eq : g.worlds.any b with
      | false => rw [eq] at inh; cases inh
      | true => rfl
    obtain ⟨w,m,h⟩ := (someTrue _ _).mpr e
    exact ⟨(singleton _ _ _).mpr ⟨w,m,h,rfl⟩, (obligations _ _ _).mpr
      (fun a i => (g.outsideLaw b _).mpr ((everyFalse _ _).mpr all a i))⟩

theorem pullback (f : Family g.World) (c : g.Cmd) (r : g.Reply c) :
    Blocks (g.pull f c r) b ↔ Blocks f (g.image b c r) := by
  constructor
  · rintro ⟨e,⟨ts,m,h⟩,inB⟩
    refine ⟨ts,m,?_⟩
    intro v i
    obtain ⟨w,j,x,y⟩ := (singleton _ _ _).mp
      ((obligations _ _ b).mp ⟨e,h,inB⟩ v i)
    exact (someTrue _ _).mp ⟨w,j,(bothTrue _ _).mp ⟨x,y⟩⟩
  · rintro ⟨ts,m,h⟩
    have needs : ∀ v ∈ ts, Blocks (pick g.worlds (fun w => g.step c w r v)) b := by
      intro v i
      obtain ⟨w,j,hit⟩ := (someTrue _ _).mpr (h v i)
      exact (singleton _ _ _).mpr ⟨w,j,(bothTrue _ _).mpr hit⟩
    obtain ⟨e,choices,all⟩ := (obligations _ _ b).mpr needs
    exact ⟨e,⟨ts,m,choices⟩,all⟩

theorem command (f : Family g.World) (next : Belief g.World → Bool)
    (prior : ∀ d, Blocks f d ↔ next d = false) (c : g.Cmd) :
    Blocks (g.failure f c) b ↔ g.works next b c = false := by
  apply (addition _ _ _).trans
  apply Iff.trans _ (eitherFalse _ _)
  constructor
  · rintro (missing|bad)
    · exact .inl ((g.outsideLaw b _).mp missing)
    obtain ⟨r,i,e⟩ := (alternatives _ _ _).mp bad
    exact .inr ((someFalse _ _).mp ⟨r,i,(prior _).mp ((g.pullback b f c r).mp e)⟩)
  · rintro (missing|bad)
    · exact .inl ((g.outsideLaw b _).mpr missing)
    obtain ⟨r,i,e⟩ := (someFalse _ _).mpr bad
    exact .inr ((alternatives _ _ _).mpr ⟨r,i,(g.pullback b f c r).mpr ((prior _).mpr e)⟩)

theorem exactLoss (n : Nat) : Blocks (g.loss n) b ↔ g.win n b = false := by
  induction n generalizing b with
  | zero => exact g.noAnswer b
  | succ n ih =>
    apply (multiplication _ _ _).trans
    apply Iff.trans _ (bothFalse _ _)
    constructor
    · rintro ⟨done,all⟩
      exact ⟨(g.noAnswer b).mp done,(everyFalse _ _).mp (fun c i =>
        (g.command b _ _ ih c).mp ((obligations _ _ _).mp all c i))⟩
    · rintro ⟨done,all⟩
      exact ⟨(g.noAnswer b).mpr done,(obligations _ _ _).mpr (fun c i =>
        (g.command b _ _ ih c).mpr ((everyFalse _ _).mpr all c i))⟩

theorem impossible (n : Nat) (empty : g.worlds.any b = false) :
    g.win n b = true := by
  have h : g.done b = true := by unfold done; rw [empty]; rfl
  cases n with
  | zero => exact h
  | succ n => rw [win,h]; rfl

theorem unreachable (n : Nat) (c : g.Cmd) (r : g.Reply c)
    (empty : g.worlds.any (g.image b c r) = false) :
    ¬Blocks (g.pull (g.loss n) c r) b :=
  fun h => Bool.noConfusion ((g.impossible _ n empty).symm.trans
    ((g.exactLoss _ n).mp ((g.pullback b _ c r).mp h)))

private theorem liftLoss (i j : Nat) (le : ∀ d, Blocks (g.loss i) d → Blocks (g.loss j) d) :
    Blocks (g.loss (i+1)) b → Blocks (g.loss (j+1)) b := by
  intro h
  obtain ⟨now,all⟩ := (multiplication _ _ _).mp h
  refine (multiplication _ _ _).mpr ⟨now,(obligations _ _ _).mpr ?_⟩
  intro c m
  apply (addition _ _ _).mpr
  rcases (addition _ _ _).mp ((obligations _ _ _).mp all c m) with missing | bad
  · exact .inl missing
  obtain ⟨r,n,e⟩ := (alternatives _ _ _).mp bad
  exact .inr ((alternatives _ _ _).mpr ⟨r,n,(g.pullback _ _ c r).mpr
    (le _ ((g.pullback _ _ c r).mp e))⟩)

theorem decreasing (n : Nat) : Blocks (g.loss (n+1)) b → Blocks (g.loss n) b := by
  induction n generalizing b with
  | zero => exact fun h => ((multiplication _ _ _).mp h).1
  | succ n ih => exact g.liftLoss b (n+1) n ih

-- One direction is automatic. The check that every current edge contains
-- some next edge supplies the other and makes every later layer redundant.
theorem stop (n k : Nat) (test : Refines (g.loss n) (g.loss (n+1))) :
    Blocks (g.loss (n+k)) b ↔ Blocks (g.loss n) b := by
  induction k generalizing b with
  | zero => exact Iff.rfl
  | succ k ih =>
    exact ⟨fun h => (ih b).mp (g.decreasing b (n+k) h),
      fun h => g.liftLoss b n (n+k) (fun d => (ih d).mpr) (transport test b h)⟩

/- Connect the independent planner to actual public interaction trees.
   A Strategy.Game already supplies nonempty beliefs and exact reply groups.
   For the bridge the lists must cover the types, including all replies. -/
def iface : Interface where
  World := g.World
  Cmd := g.Cmd
  Reply := g.Reply
  step c w r v := g.step c w r v = true

variable {B : Type} (game : Strategy.Game g.iface g.Answer B)

structure Presentation : Prop where
  states : ∀ w, w ∈ g.worlds
  returns : ∀ a, a ∈ g.answers
  actions : ∀ c, c ∈ g.commands
  reports : ∀ c r, r ∈ g.replies c
  goal : ∀ w a, game.goal w a ↔ g.goal w a = true

def Represents (z : B) := ∀ w, game.holds z w ↔ b w = true

private theorem allTrue (xs : List J) (p : J → Bool) :
    (∀ i ∈ xs, p i = true) ↔ xs.all p = true := by
  induction xs with
  | nil => exact ⟨fun _ => rfl,fun _ _ h => by cases h⟩
  | cons x xs ih =>
    rw [List.all_cons]
    apply Iff.trans _ (bothTrue _ _)
    constructor
    · exact fun h => ⟨h x (.head _),ih.mp (fun y m => h y (.tail _ m))⟩
    · rintro ⟨a,t⟩ y m
      cases m with
      | head => exact a
      | tail _ h => exact ih.mpr t y h

private theorem everyLaw (complete : ∀ w, w ∈ g.worlds) (p : g.World → Bool) :
    g.every b p = true ↔ ∀ w, b w = true → p w = true := by
  constructor
  · intro h w mem
    have ok := (allTrue _ _).mpr h w (complete w)
    change (!b w || p w) = true at ok
    rw [mem] at ok
    exact ok
  · intro h
    apply (allTrue _ _).mp
    intro w _
    change (!b w || p w) = true
    cases e : b w with
    | false => rfl
    | true => exact h w e

private theorem imageLaw (c : g.Cmd) (r : g.Reply c) (v : g.World) :
    g.image b c r v = true ↔ ∃ w ∈ g.worlds, b w = true ∧ g.step c w r v = true := by
  apply (someTrue _ _).symm.trans
  exact ⟨fun ⟨w,m,h⟩ => ⟨w,m,(bothTrue _ _).mpr h⟩,
    fun ⟨w,m,h⟩ => ⟨w,m,(bothTrue _ _).mp h⟩⟩

variable (pres : g.Presentation game) (z : B) (rep : g.Represents b game z)
include pres rep

private theorem legalReturn :
    g.done b = true ↔ ∃ a, Strategy.Legal game z (.answer a) := by
  obtain ⟨w,hw⟩ := game.inhabited z
  have someW := (someTrue g.worlds b).mp ⟨w,pres.states w,(rep w).mp hw⟩
  rw [done,someW]
  constructor
  · intro h
    obtain ⟨a,_,all⟩ := (someTrue _ _).mpr
      (show g.answers.any (fun a => g.every b (fun v => g.goal v a)) = true from h)
    exact ⟨a,fun v hv => (pres.goal v a).mpr
      ((g.everyLaw b pres.states _).mp all v ((rep v).mp hv))⟩
  · rintro ⟨a,h⟩
    exact (someTrue g.answers _).mp ⟨a,pres.returns a,(g.everyLaw b pres.states _).mpr
      (fun v hv => (pres.goal v a).mp (h v ((rep v).mpr hv)))⟩

private theorem legalCall (c : g.Cmd) :
    g.every b (g.enabled c) = true ↔ Strategy.Legal game z (.command c) := by
  apply (g.everyLaw b pres.states _).trans
  constructor
  · intro h w hw
    obtain ⟨r,_,ok⟩ := (someTrue _ _).mpr (h w ((rep w).mp hw))
    obtain ⟨v,_,step⟩ := (someTrue _ _).mpr ok
    exact ⟨r,v,step⟩
  · intro h w hw
    obtain ⟨r,v,step⟩ := h w ((rep w).mpr hw)
    exact (someTrue _ _).mp ⟨r,pres.reports c r,(someTrue _ _).mp ⟨v,pres.states v,step⟩⟩

private theorem group (c : g.Cmd) (r : g.Reply c) (y : B)
    (m : (r,y) ∈ game.groups z c) : g.Represents (g.image b c r) game y := by
  intro v
  apply (game.exactGroup z c r y m v).trans
  apply Iff.trans _ (g.imageLaw b c r v).symm
  exact ⟨fun ⟨w,h,e⟩ => ⟨w,pres.states w,(rep w).mp h,e⟩,
    fun ⟨w,_,h,e⟩ => ⟨w,(rep w).mpr h,e⟩⟩

theorem plans (n : Nat) : g.win n b = true ↔ Strategy.Wins game (n+1) z := by
  induction n generalizing b z with
  | zero =>
    apply (g.legalReturn b game pres z rep).trans
    constructor
    · rintro ⟨a,ok⟩
      exact ⟨.ret a,trivial,ok⟩
    · rintro ⟨t,d,h⟩
      cases t with
      | ret a => exact ⟨a,h⟩
      | call => cases d
  | succ n ih =>
    apply Iff.trans _ (Strategy.decision game (n+1) z).symm
    rw [win]
    constructor
    · intro h
      cases now : g.done b with
      | true =>
        obtain ⟨a,ok⟩ := (g.legalReturn b game pres z rep).mp now
        exact ⟨.answer a,ok,trivial⟩
      | false =>
        rw [now] at h
        obtain ⟨c,_,yes⟩ := (someTrue g.commands (g.works (g.win n) b)).mpr h
        obtain ⟨en,all⟩ := (bothTrue _ _).mpr yes
        refine ⟨.command c,(g.legalCall b game pres z rep c).mp en,?_⟩
        rintro ⟨r,y⟩ m
        exact (ih _ y (g.group b game pres z rep c r y m)).mp
          ((allTrue _ _).mpr all r (pres.reports c r))
    · rintro ⟨move,ok,needs⟩
      cases move with
      | answer a =>
        rw [(g.legalReturn b game pres z rep).mpr ⟨a,ok⟩]
        rfl
      | command c =>
        have all : ∀ r ∈ g.replies c, g.win n (g.image b c r) = true := by
          intro r _
          cases e : g.worlds.any (g.image b c r) with
          | false => exact g.impossible _ _ e
          | true =>
            obtain ⟨v,_,hv⟩ := (someTrue _ _).mpr e
            obtain ⟨w,_,hw,step⟩ := (g.imageLaw b c r v).mp hv
            obtain ⟨y,m⟩ := game.covers z c ok w r v ((rep w).mpr hw) step
            exact (ih _ y (g.group b game pres z rep c r y m)).mpr (needs (r,y) m)
        have yes : g.works (g.win n) b c = true := (bothTrue _ _).mp
          ⟨(g.legalCall b game pres z rep c).mpr ok,(allTrue _ _).mp all⟩
        rw [(someTrue _ _).mp ⟨c,pres.actions c,yes⟩]
        cases g.done b <;> rfl

theorem noPlan (n : Nat) :
    Blocks (g.loss n) b ↔ ¬Strategy.Wins game (n+1) z := by
  apply (g.exactLoss b n).trans
  have eq := g.plans b game pres z rep n
  exact ⟨fun h yes => Bool.noConfusion (h.symm.trans (eq.mpr yes)),
    fun no => Bool.eq_false_iff.mpr (fun e => no (eq.mp e))⟩

end Arena

namespace Controls

-- Each answer is refused at just the world bearing its name.
def three : Arena where
  World := Option Bool
  Answer := Option Bool
  Cmd := Empty
  Reply _ := Empty
  worlds := [none,some false,some true]
  answers := [none,some false,some true]
  commands := []
  replies _ := []
  goal w a := decide (w ≠ a)
  step _ _ _ _ := false

theorem pairwise :
    Blocks (three.loss 0) (fun _ => true) ∧
    ¬Blocks (three.loss 0) (fun w : Option Bool => decide (w ≠ none)) ∧
    ¬Blocks (three.loss 0) (fun w : Option Bool => decide (w ≠ some false)) ∧
    ¬Blocks (three.loss 0) (fun w : Option Bool => decide (w ≠ some true)) :=
  ⟨(three.exactLoss _ _).mpr rfl,
    fun h => Bool.noConfusion ((three.exactLoss _ _).mp h),
    fun h => Bool.noConfusion ((three.exactLoss _ _).mp h),
    fun h => Bool.noConfusion ((three.exactLoss _ _).mp h)⟩

-- Both worlds have a move. Joining successors across distinct replies
-- invents a conflict that does not exist on either independent branch.
def sensor (shared : Bool) : Arena where
  World := Bool
  Answer := Bool
  Cmd := Unit
  Reply _ := Bool
  worlds := [false,true]
  answers := [false,true]
  commands := [()]
  replies _ := [false,true]
  goal w a := w == a
  step _ w r v := (v == w) && (r == (shared || w))

theorem labels :
    Blocks ((sensor true).loss 1) (fun _ => true) ∧
    ¬Blocks ((sensor false).loss 1) (fun _ => true) :=
  ⟨((sensor true).exactLoss _ _).mpr rfl,
    fun h => Bool.noConfusion (((sensor false).exactLoss _ _).mp h)⟩

end Controls

#print axioms upward
#print axioms absorption
#print axioms transport
#print axioms normalization
#print axioms addition
#print axioms multiplication
#print axioms alternatives
#print axioms obligations
#print axioms singleton
#print axioms Arena.outsideLaw
#print axioms Arena.noAnswer
#print axioms Arena.pullback
#print axioms Arena.command
#print axioms Arena.exactLoss
#print axioms Arena.impossible
#print axioms Arena.unreachable
#print axioms Arena.decreasing
#print axioms Arena.stop
#print axioms Arena.plans
#print axioms Arena.noPlan
#print axioms Controls.pairwise
#print axioms Controls.labels

end Lion.Conflict
