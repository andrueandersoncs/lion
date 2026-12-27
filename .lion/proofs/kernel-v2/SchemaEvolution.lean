import CanonicalData
import CalmZSet
import BitemporalStorage
import ProllyMerge

/- Workstream W7 (SchemaEvolution): Live Schema/Rule Evolution & Upgrade Safety (`S-08`).
   Constructively formalizes (0 sorry, 0 custom axioms, 0 Classical.choice,
   0 warnings under `-DwarningAsError=true`):
     1. Canonical sorted unique-key records (`CanonRec`) with constructive extensionality
        (`canonRec_ext`) and order-preserving bridge to `CanonicalData.canonFields` &
        `ProllyMerge.hashEntries` (`canonRecProllyHash`).
     2. Cambria bidirectional lenses (`Lens S V`, `BijLens S V`) and Very Well-Behaved Lens Laws
        (`GetPut`, `PutGet`, `PutPut`) proved for `idLens`, `composeLens`, `renameFieldLens`,
        `swapFieldLens`, `addOptionalWithDefaultLens`, `defaultMaterializeLens`, `convertValueLens`,
        and exact `CanonicalData.QRat` `centsToDollarsLens`.
     3. Record edit algebra (`RecEdit`: `setField | delField | renameField | addDefault`),
        `EditLens` commutation, and zero-loss `CalmZSet` delta lifting (`liftLensZSet`) preserving
        linearity, group cancellation, exact finite-domain weight conservation (`zTotal`),
        round-trip invertibility, CALM monotonicity, `ProllyMerge.zMerge3` 3-way merge commutation,
        and `BitemporalStorage.queryBi` history migration commutation.
     4. Google F1 / DDaM 4-stage online schema change state machine
        (`Absent -> DeleteOnly -> WriteOnly -> Public`) under the 2-version lease invariant:
        mixed-version coexistence safety (`f1_adjacent_versions_safe`), full 4-stage upgrade
        safety (`f1_full_upgrade_lifecycle_safe`), and lossless rollback safety (`f1_rollback_safe`).
     5. Six discriminative constructive negative controls (`Controls`). -/
namespace Lion.KernelV2.SchemaEvolution

open Lion.KernelV2.CanonicalData
open Lion.KernelV2.CalmZSet
open Lion.KernelV2.BitemporalStorage
open Lion.KernelV2.ProllyMerge

/-! ## 1. Canonical Records (`CanonRec`) & Constructive Extensionality -/

abbrev FieldId := Nat

def RecSortedB : List (FieldId × Int) → Bool
  | [] => true
  | [_] => true
  | (k1, _) :: (k2, v2) :: rest => decide (k1 < k2) && RecSortedB ((k2, v2) :: rest)

def rawGet : List (FieldId × Int) → FieldId → Option Int
  | [], _ => none
  | (k', v) :: rest, k =>
    match Nat.decEq k k' with
    | isTrue _ => some v
    | isFalse _ => rawGet rest k

def rawSet : List (FieldId × Int) → FieldId → Int → List (FieldId × Int)
  | [], k, v => [(k, v)]
  | (k', v') :: rest, k, v =>
    match Nat.decLt k k' with
    | isTrue _ => (k, v) :: (k', v') :: rest
    | isFalse _ =>
      match Nat.decEq k k' with
      | isTrue _ => (k, v) :: rest
      | isFalse _ => (k', v') :: rawSet rest k v

def rawDel : List (FieldId × Int) → FieldId → List (FieldId × Int)
  | [], _ => []
  | (k', v') :: rest, k =>
    match Nat.decLt k k' with
    | isTrue _ => (k', v') :: rest
    | isFalse _ =>
      match Nat.decEq k k' with
      | isTrue _ => rest
      | isFalse _ => (k', v') :: rawDel rest k

def rawCanon : List (FieldId × Int) → List (FieldId × Int)
  | [] => []
  | (k, v) :: rest => rawSet (rawCanon rest) k v

private theorem recSortedB_tail {k : FieldId} {v : Int} {rest : List (FieldId × Int)}
    (h : RecSortedB ((k, v) :: rest) = true) : RecSortedB rest = true := by
  cases rest with
  | nil => rfl
  | cons kv2 tl =>
    unfold RecSortedB at h
    cases hlt : decide (k < kv2.1)
    · rw [hlt] at h; cases h
    · rw [hlt, Bool.true_and] at h; exact h

private theorem recSortedB_head_lt {k1 k2 : FieldId} {v1 v2 : Int} {rest : List (FieldId × Int)}
    (h : RecSortedB ((k1, v1) :: (k2, v2) :: rest) = true) : k1 < k2 := by
  unfold RecSortedB at h
  cases hlt : decide (k1 < k2)
  · rw [hlt] at h; cases h
  · exact of_decide_eq_true hlt

private theorem rawGet_of_lt_head :
    ∀ (xs : List (FieldId × Int)) (k k0 : FieldId) (v0 : Int),
      RecSortedB ((k0, v0) :: xs) = true → k < k0 → rawGet ((k0, v0) :: xs) k = none
  | [], k, k0, _, _, hlt => by
    unfold rawGet
    cases Nat.decEq k k0 with
    | isTrue heq => subst heq; exact absurd hlt (Nat.lt_irrefl _)
    | isFalse _ => rfl
  | (k1, v1) :: rest, k, k0, v0, hsort, hlt => by
    have hk01 : k0 < k1 := recSortedB_head_lt hsort
    have htail : RecSortedB ((k1, v1) :: rest) = true := recSortedB_tail hsort
    unfold rawGet
    cases Nat.decEq k k0 with
    | isTrue heq => subst heq; exact absurd hlt (Nat.lt_irrefl _)
    | isFalse _ =>
      exact rawGet_of_lt_head rest k k1 v1 htail (Nat.lt_trans hlt hk01)

theorem rawSet_sorted (k : FieldId) (v : Int) :
    ∀ (xs : List (FieldId × Int)), RecSortedB xs = true → RecSortedB (rawSet xs k v) = true
  | [], _ => rfl
  | [(k1, v1)], _ => by
    unfold rawSet
    cases Nat.decLt k k1 with
    | isTrue h =>
      simp only [RecSortedB, decide_eq_true h, Bool.true_and]
    | isFalse hnotlt =>
      cases Nat.decEq k k1 with
      | isTrue _ => rfl
      | isFalse hne =>
        have hgt : k1 < k := Nat.lt_of_le_of_ne (Nat.le_of_not_lt hnotlt) (Ne.symm hne)
        simp only [rawSet, RecSortedB, decide_eq_true hgt, Bool.true_and]
  | (k1, v1) :: (k2, v2) :: rest, hsort => by
    have h12 : k1 < k2 := recSortedB_head_lt hsort
    have htail : RecSortedB ((k2, v2) :: rest) = true := recSortedB_tail hsort
    unfold rawSet
    cases Nat.decLt k k1 with
    | isTrue h =>
      simp only [RecSortedB, decide_eq_true h, decide_eq_true h12, Bool.true_and]
      exact htail
    | isFalse hnotlt1 =>
      cases Nat.decEq k k1 with
      | isTrue h =>
        subst h
        simp only [RecSortedB, decide_eq_true h12, Bool.true_and]
        exact htail
      | isFalse hne1 =>
        have hgt1 : k1 < k := Nat.lt_of_le_of_ne (Nat.le_of_not_lt hnotlt1) (Ne.symm hne1)
        have ih := rawSet_sorted k v ((k2, v2) :: rest) htail
        unfold rawSet at ih ⊢
        cases hlt2 : Nat.decLt k k2 with
        | isTrue h2 =>
          rw [hlt2] at ih
          simp only [RecSortedB, decide_eq_true hgt1, Bool.true_and]
          exact ih
        | isFalse hnotlt2 =>
          cases heq2 : Nat.decEq k k2 with
          | isTrue h2 =>
            rw [hlt2, heq2] at ih
            simp only [RecSortedB, decide_eq_true hgt1, Bool.true_and]
            exact ih
          | isFalse hne2 =>
            rw [hlt2, heq2] at ih
            simp only [RecSortedB, decide_eq_true h12, Bool.true_and]
            exact ih

theorem rawCanon_sorted (xs : List (FieldId × Int)) : RecSortedB (rawCanon xs) = true := by
  induction xs with
  | nil => rfl
  | cons kv rest ih => exact rawSet_sorted kv.1 kv.2 (rawCanon rest) ih

private theorem rawDel_preserves_gt_head (k0 k : FieldId) (v0 : Int) :
    ∀ (xs : List (FieldId × Int)),
      RecSortedB ((k0, v0) :: xs) = true →
      RecSortedB ((k0, v0) :: rawDel xs k) = true
  | [], _ => rfl
  | (k1, v1) :: rest, hsort => by
    have h01 : k0 < k1 := recSortedB_head_lt hsort
    have htail : RecSortedB ((k1, v1) :: rest) = true := recSortedB_tail hsort
    unfold rawDel
    match hlt : Nat.decLt k k1 with
    | isTrue _ => exact hsort
    | isFalse _ =>
      match heq : Nat.decEq k k1 with
      | isTrue _ =>
        cases rest with
        | nil => rfl
        | cons kv2 tl =>
          have h12 : k1 < kv2.1 := recSortedB_head_lt htail
          have htail2 : RecSortedB (kv2 :: tl) = true := recSortedB_tail htail
          have h02 : k0 < kv2.1 := Nat.lt_trans h01 h12
          simp only [RecSortedB, decide_eq_true h02, Bool.true_and]
          exact htail2
      | isFalse _ =>
        have ih := rawDel_preserves_gt_head k1 k v1 rest htail
        simp only [RecSortedB, decide_eq_true h01, Bool.true_and]
        exact ih

theorem rawDel_sorted (k : FieldId) :
    ∀ (xs : List (FieldId × Int)), RecSortedB xs = true → RecSortedB (rawDel xs k) = true
  | [], _ => rfl
  | (k1, v1) :: rest, hsort => by
    unfold rawDel
    match hlt : Nat.decLt k k1 with
    | isTrue _ => exact hsort
    | isFalse _ =>
      match heq : Nat.decEq k k1 with
      | isTrue _ => exact recSortedB_tail hsort
      | isFalse _ => exact rawDel_preserves_gt_head k1 k v1 rest hsort

theorem rawGet_rawSet_same (k : FieldId) (v : Int) :
    ∀ (xs : List (FieldId × Int)), rawGet (rawSet xs k v) k = some v
  | [] => by
    unfold rawSet rawGet
    match h : Nat.decEq k k with
    | isTrue _ => rfl
    | isFalse hne => exact absurd rfl hne
  | (k1, v1) :: rest => by
    unfold rawSet
    match hlt : Nat.decLt k k1 with
    | isTrue _ =>
      unfold rawGet
      match h : Nat.decEq k k with
      | isTrue _ => rfl
      | isFalse hne => exact absurd rfl hne
    | isFalse _ =>
      match heq : Nat.decEq k k1 with
      | isTrue _ =>
        unfold rawGet
        match h : Nat.decEq k k with
        | isTrue _ => rfl
        | isFalse hne => exact absurd rfl hne
      | isFalse hne =>
        unfold rawGet
        match h : Nat.decEq k k1 with
        | isTrue heq' => exact absurd heq' hne
        | isFalse _ => exact rawGet_rawSet_same k v rest

theorem rawGet_rawSet_other {k q : FieldId} (hne : q ≠ k) (v : Int) :
    ∀ (xs : List (FieldId × Int)), rawGet (rawSet xs k v) q = rawGet xs q
  | [] => by
    unfold rawSet rawGet
    match h : Nat.decEq q k with
    | isTrue heq => exact absurd heq hne
    | isFalse _ => rfl
  | (k1, v1) :: rest => by
    unfold rawSet
    match hlt : Nat.decLt k k1 with
    | isTrue _ =>
      unfold rawGet
      match h : Nat.decEq q k with
      | isTrue heq => exact absurd heq hne
      | isFalse _ => rfl
    | isFalse _ =>
      match heq : Nat.decEq k k1 with
      | isTrue hkk1 =>
        subst hkk1
        unfold rawGet
        match h : Nat.decEq q k with
        | isTrue heq' => exact absurd heq' hne
        | isFalse _ => rfl
      | isFalse _ =>
        unfold rawGet
        match h : Nat.decEq q k1 with
        | isTrue _ => rfl
        | isFalse _ => exact rawGet_rawSet_other hne v rest

theorem rawGet_rawDel_same (k : FieldId) :
    ∀ (xs : List (FieldId × Int)), RecSortedB xs = true → rawGet (rawDel xs k) k = none
  | [], _ => rfl
  | (k1, v1) :: rest, hsort => by
    unfold rawDel
    match hlt : Nat.decLt k k1 with
    | isTrue h => exact rawGet_of_lt_head rest k k1 v1 hsort h
    | isFalse _ =>
      match heq : Nat.decEq k k1 with
      | isTrue hkk1 =>
        subst hkk1
        cases rest with
        | nil => rfl
        | cons kv2 tl =>
          have h12 : k < kv2.1 := recSortedB_head_lt hsort
          have htail : RecSortedB (kv2 :: tl) = true := recSortedB_tail hsort
          exact rawGet_of_lt_head tl k kv2.1 kv2.2 htail h12
      | isFalse hne =>
        unfold rawGet
        match h : Nat.decEq k k1 with
        | isTrue heq' => exact absurd heq' hne
        | isFalse _ => exact rawGet_rawDel_same k rest (recSortedB_tail hsort)

theorem rawGet_rawDel_other {k q : FieldId} (hne : q ≠ k) :
    ∀ (xs : List (FieldId × Int)), rawGet (rawDel xs k) q = rawGet xs q
  | [] => rfl
  | (k1, v1) :: rest => by
    unfold rawDel
    cases Nat.decLt k k1 with
    | isTrue _ => rfl
    | isFalse _ =>
      cases Nat.decEq k k1 with
      | isTrue hkk1 =>
        subst hkk1
        change rawGet rest q = rawGet ((k, v1) :: rest) q
        conv => rhs; unfold rawGet
        cases Nat.decEq q k with
        | isTrue heq' => exact absurd heq' hne
        | isFalse _ => rfl
      | isFalse _ =>
        change rawGet ((k1, v1) :: rawDel rest k) q = rawGet ((k1, v1) :: rest) q
        unfold rawGet
        cases Nat.decEq q k1 with
        | isTrue _ => rfl
        | isFalse _ => exact rawGet_rawDel_other hne rest

theorem raw_sorted_ext :
    ∀ (xs ys : List (FieldId × Int)),
      RecSortedB xs = true → RecSortedB ys = true →
      (∀ k, rawGet xs k = rawGet ys k) → xs = ys
  | [], [], _, _, _ => rfl
  | [], (k2, v2) :: rest2, _, _, hget => by
    have h := hget k2
    unfold rawGet at h
    cases heq : Nat.decEq k2 k2 with
    | isTrue _ => rw [heq] at h; cases h
    | isFalse hne => exact absurd rfl hne
  | (k1, v1) :: rest1, [], _, _, hget => by
    have h := hget k1
    unfold rawGet at h
    cases heq : Nat.decEq k1 k1 with
    | isTrue _ => rw [heq] at h; cases h
    | isFalse hne => exact absurd rfl hne
  | (k1, v1) :: rest1, (k2, v2) :: rest2, hs1, hs2, hget => by
    cases Nat.decLt k1 k2 with
    | isTrue h12 =>
      exfalso
      have h := hget k1
      have hnone := rawGet_of_lt_head rest2 k1 k2 v2 hs2 h12
      rw [hnone] at h
      unfold rawGet at h
      cases heq : Nat.decEq k1 k1 with
      | isTrue _ => rw [heq] at h; cases h
      | isFalse hne => exact absurd rfl hne
    | isFalse hnotlt12 =>
      cases Nat.decLt k2 k1 with
      | isTrue h21 =>
        exfalso
        have h := hget k2
        have hnone := rawGet_of_lt_head rest1 k2 k1 v1 hs1 h21
        rw [hnone] at h
        unfold rawGet at h
        cases heq : Nat.decEq k2 k2 with
        | isTrue _ => rw [heq] at h; cases h
        | isFalse hne => exact absurd rfl hne
      | isFalse hnotlt21 =>
        have hk : k1 = k2 :=
          Nat.le_antisymm (Nat.le_of_not_lt hnotlt21) (Nat.le_of_not_lt hnotlt12)
        subst hk
        have hv : v1 = v2 := by
          have h := hget k1
          unfold rawGet at h
          cases heq : Nat.decEq k1 k1 with
          | isTrue _ =>
            rw [heq] at h
            injection h
          | isFalse hne => exact absurd rfl hne
        subst hv
        have hrest : rest1 = rest2 := by
          apply raw_sorted_ext rest1 rest2 (recSortedB_tail hs1) (recSortedB_tail hs2)
          intro q
          cases Nat.decEq q k1 with
          | isTrue hq =>
            subst hq
            have h1 : rawGet rest1 q = none := by
              cases rest1 with
              | nil => rfl
              | cons kv1 tl1 =>
                exact rawGet_of_lt_head tl1 q kv1.1 kv1.2 (recSortedB_tail hs1) (recSortedB_head_lt hs1)
            have h2 : rawGet rest2 q = none := by
              cases rest2 with
              | nil => rfl
              | cons kv2 tl2 =>
                exact rawGet_of_lt_head tl2 q kv2.1 kv2.2 (recSortedB_tail hs2) (recSortedB_head_lt hs2)
            rw [h1, h2]
          | isFalse hne =>
            have h := hget q
            unfold rawGet at h
            cases hdec : Nat.decEq q k1 with
            | isTrue heq => exact absurd heq hne
            | isFalse _ =>
              rw [hdec] at h
              exact h
        rw [hrest]

structure CanonRec where
  entries : List (FieldId × Int)
  sorted : RecSortedB entries = true

theorem CanonRec.ext {a b : CanonRec} (h : a.entries = b.entries) : a = b := by
  cases a; cases b; cases h; rfl

instance : DecidableEq CanonRec := fun a b =>
  match decEq a.entries b.entries with
  | isTrue h => isTrue (CanonRec.ext h)
  | isFalse h => isFalse (fun heq => h (congrArg CanonRec.entries heq))

def canonEmpty : CanonRec := ⟨[], rfl⟩
def canonGet (r : CanonRec) (k : FieldId) : Option Int := rawGet r.entries k
def canonHas (r : CanonRec) (k : FieldId) : Bool := (canonGet r k).isSome
def canonSet (r : CanonRec) (k : FieldId) (v : Int) : CanonRec :=
  ⟨rawSet r.entries k v, rawSet_sorted k v r.entries r.sorted⟩
def canonDel (r : CanonRec) (k : FieldId) : CanonRec :=
  ⟨rawDel r.entries k, rawDel_sorted k r.entries r.sorted⟩
def canonOfList (xs : List (FieldId × Int)) : CanonRec :=
  ⟨rawCanon xs, rawCanon_sorted xs⟩

theorem canonRec_ext {a b : CanonRec} (h : ∀ k, canonGet a k = canonGet b k) : a = b :=
  CanonRec.ext (raw_sorted_ext a.entries b.entries a.sorted b.sorted h)

theorem canonGet_set_same (r : CanonRec) (k : FieldId) (v : Int) :
    canonGet (canonSet r k v) k = some v :=
  rawGet_rawSet_same k v r.entries

theorem canonGet_set_other (r : CanonRec) {k q : FieldId} (hne : q ≠ k) (v : Int) :
    canonGet (canonSet r k v) q = canonGet r q :=
  rawGet_rawSet_other hne v r.entries

theorem canonGet_del_same (r : CanonRec) (k : FieldId) :
    canonGet (canonDel r k) k = none :=
  rawGet_rawDel_same k r.entries r.sorted

theorem canonGet_del_other (r : CanonRec) {k q : FieldId} (hne : q ≠ k) :
    canonGet (canonDel r k) q = canonGet r q :=
  rawGet_rawDel_other hne r.entries

/-! ## 2. Bidirectional Lenses, Very Well-Behaved Lens Laws & Cambria Combinators -/

structure Lens (S V : Type) where
  get : S → V
  put : V → S → S

def LensGetPut {S V : Type} (l : Lens S V) : Prop :=
  ∀ s : S, l.put (l.get s) s = s

def LensPutGet {S V : Type} (l : Lens S V) : Prop :=
  ∀ (v : V) (s : S), l.get (l.put v s) = v

def LensPutPut {S V : Type} (l : Lens S V) : Prop :=
  ∀ (v1 v2 : V) (s : S), l.put v2 (l.put v1 s) = l.put v2 s

structure VWBLens {S V : Type} (l : Lens S V) : Prop where
  getPut : LensGetPut l
  putGet : LensPutGet l
  putPut : LensPutPut l

structure BijLens (S V : Type) where
  fwd : S → V
  bwd : V → S
  bwd_fwd : ∀ s : S, bwd (fwd s) = s
  fwd_bwd : ∀ v : V, fwd (bwd v) = v

def BijLens.toLens {S V : Type} (b : BijLens S V) : Lens S V where
  get := b.fwd
  put := fun v _ => b.bwd v

def bijId (S : Type) : BijLens S S where
  fwd := fun s => s
  bwd := fun s => s
  bwd_fwd := fun _ => rfl
  fwd_bwd := fun _ => rfl

def bijComp {A B C : Type} (l1 : BijLens A B) (l2 : BijLens B C) : BijLens A C where
  fwd := fun a => l2.fwd (l1.fwd a)
  bwd := fun c => l1.bwd (l2.bwd c)
  bwd_fwd := fun a => by rw [l2.bwd_fwd, l1.bwd_fwd]
  fwd_bwd := fun c => by rw [l1.fwd_bwd, l2.fwd_bwd]

def bijSymm {S V : Type} (b : BijLens S V) : BijLens V S where
  fwd := b.bwd
  bwd := b.fwd
  bwd_fwd := b.fwd_bwd
  fwd_bwd := b.bwd_fwd

theorem bijLens_vwb {S V : Type} (b : BijLens S V) : VWBLens b.toLens where
  getPut := fun s => b.bwd_fwd s
  putGet := fun v _ => b.fwd_bwd v
  putPut := fun _ _ _ => rfl

-- Combinator 1: Identity Lens
def idLens (S : Type) : Lens S S where
  get := fun s => s
  put := fun v _ => v

theorem idLens_vwb (S : Type) : VWBLens (idLens S) where
  getPut := fun _ => rfl
  putGet := fun _ _ => rfl
  putPut := fun _ _ _ => rfl

-- Combinator 2: Sequential Lens Composition
def composeLens {A B C : Type} (l1 : Lens A B) (l2 : Lens B C) : Lens A C where
  get := fun a => l2.get (l1.get a)
  put := fun c a => l1.put (l2.put c (l1.get a)) a

theorem composeLens_vwb {A B C : Type} {l1 : Lens A B} {l2 : Lens B C}
    (h1 : VWBLens l1) (h2 : VWBLens l2) : VWBLens (composeLens l1 l2) where
  getPut := fun a => by
    unfold composeLens
    dsimp only
    rw [h2.getPut, h1.getPut]
  putGet := fun c a => by
    unfold composeLens
    dsimp only
    rw [h1.putGet, h2.putGet]
  putPut := fun c1 c2 a => by
    unfold composeLens
    dsimp only
    rw [h1.putGet, h2.putPut, h1.putPut]

-- Schema-guarded record subtypes for Cambria field evolution
structure AbsentField (k : FieldId) where
  record : CanonRec
  absent : canonGet record k = none

theorem AbsentField.ext {k : FieldId} {a b : AbsentField k} (h : a.record = b.record) : a = b := by
  cases a; cases b; cases h; rfl

instance {k : FieldId} : DecidableEq (AbsentField k) := fun a b =>
  match decEq a.record b.record with
  | isTrue h => isTrue (AbsentField.ext h)
  | isFalse h => isFalse (fun heq => h (congrArg AbsentField.record heq))

structure HasField (k : FieldId) where
  record : CanonRec
  present : canonHas record k = true

theorem HasField.ext {k : FieldId} {a b : HasField k} (h : a.record = b.record) : a = b := by
  cases a; cases b; cases h; rfl

instance {k : FieldId} : DecidableEq (HasField k) := fun a b =>
  match decEq a.record b.record with
  | isTrue h => isTrue (HasField.ext h)
  | isFalse h => isFalse (fun heq => h (congrArg HasField.record heq))

structure DefaultCanonField (k : FieldId) (d : Int) where
  record : CanonRec
  elided : canonGet record k ≠ some d

theorem DefaultCanonField.ext {k : FieldId} {d : Int} {a b : DefaultCanonField k d}
    (h : a.record = b.record) : a = b := by
  cases a; cases b; cases h; rfl

-- Combinator 3a: Cambria Bijective Field Rename (Schema-Guarded `AbsentField b ↔ AbsentField a`)
def moveFieldRaw (src dst : FieldId) (r : CanonRec) : CanonRec :=
  match canonGet r src with
  | some v => canonSet (canonDel r src) dst v
  | none => r

private theorem moveFieldRaw_absent_src {src dst : FieldId} (hne : src ≠ dst) (r : CanonRec) :
    canonGet (moveFieldRaw src dst r) src = none := by
  unfold moveFieldRaw
  cases h : canonGet r src with
  | none => exact h
  | some v =>
    rw [canonGet_set_other _ hne, canonGet_del_same]

private theorem moveFieldRaw_roundtrip {a b : FieldId} (hne : a ≠ b) (r : CanonRec)
    (hb : canonGet r b = none) :
    moveFieldRaw b a (moveFieldRaw a b r) = r := by
  apply canonRec_ext
  intro q
  unfold moveFieldRaw
  cases ha : canonGet r a with
  | none =>
    rw [hb]
  | some v =>
    have hgetb : canonGet (canonSet (canonDel r a) b v) b = some v := canonGet_set_same _ _ _
    rw [hgetb]
    match hqa : Nat.decEq q a with
    | isTrue h =>
      subst h
      rw [canonGet_set_same, ha]
    | isFalse hneq_a =>
      rw [canonGet_set_other _ hneq_a]
      match hqb : Nat.decEq q b with
      | isTrue h =>
        subst h
        rw [canonGet_del_same, hb]
      | isFalse hneq_b =>
        rw [canonGet_del_other _ hneq_b, canonGet_set_other _ hneq_b, canonGet_del_other _ hneq_a]

def renameFieldBij (a b : FieldId) (hne : a ≠ b) : BijLens (AbsentField b) (AbsentField a) where
  fwd := fun s => ⟨moveFieldRaw a b s.record, moveFieldRaw_absent_src hne s.record⟩
  bwd := fun v => ⟨moveFieldRaw b a v.record, moveFieldRaw_absent_src hne.symm v.record⟩
  bwd_fwd := fun s => AbsentField.ext (moveFieldRaw_roundtrip hne s.record s.absent)
  fwd_bwd := fun v => AbsentField.ext (moveFieldRaw_roundtrip hne.symm v.record v.absent)

def renameFieldLens (a b : FieldId) (hne : a ≠ b) : Lens (AbsentField b) (AbsentField a) :=
  (renameFieldBij a b hne).toLens

theorem renameFieldLens_vwb (a b : FieldId) (hne : a ≠ b) :
    VWBLens (renameFieldLens a b hne) :=
  bijLens_vwb (renameFieldBij a b hne)

-- Combinator 3b: Total Bijective Key Swap on `CanonRec` (`swapFieldLens`)
def swapKey (a b k : FieldId) : FieldId :=
  match Nat.decEq k a with
  | isTrue _ => b
  | isFalse _ =>
    match Nat.decEq k b with
    | isTrue _ => a
    | isFalse _ => k

theorem swapKey_involutive (a b k : FieldId) : swapKey a b (swapKey a b k) = k := by
  unfold swapKey
  match h1 : Nat.decEq k a with
  | isTrue hka =>
    subst hka
    match h2 : Nat.decEq b k with
    | isTrue hbk => exact hbk
    | isFalse _ =>
      match h3 : Nat.decEq b b with
      | isTrue _ => rfl
      | isFalse hne => exact absurd rfl hne
  | isFalse hka =>
    match h2 : Nat.decEq k b with
    | isTrue hkb =>
      subst hkb
      match h3 : Nat.decEq a a with
      | isTrue _ => rfl
      | isFalse hne => exact absurd rfl hne
    | isFalse hkb =>
      simp only [h1, h2]

def swapFieldRec (a b : FieldId) (r : CanonRec) : CanonRec :=
  match Nat.decEq a b with
  | isTrue _ => r
  | isFalse _ =>
    let va := canonGet r a
    let vb := canonGet r b
    let r1 := match vb with
      | some v => canonSet r a v
      | none => canonDel r a
    match va with
    | some v => canonSet r1 b v
    | none => canonDel r1 b

theorem canonGet_swapFieldRec (a b : FieldId) (r : CanonRec) (k : FieldId) :
    canonGet (swapFieldRec a b r) k = canonGet r (swapKey a b k) := by
  unfold swapFieldRec swapKey
  match hab : Nat.decEq a b with
  | isTrue heq =>
    subst heq
    match hka : Nat.decEq k a with
    | isTrue h => subst h; rfl
    | isFalse _ => rfl
  | isFalse hne_ab =>
    dsimp only
    match hka : Nat.decEq k a with
    | isTrue h =>
      subst h
      have hne_kb : k ≠ b := hne_ab
      cases hva : canonGet r k with
      | none =>
        rw [canonGet_del_other _ hne_kb]
        cases hvb : canonGet r b with
        | none => rw [canonGet_del_same]
        | some v => rw [canonGet_set_same]
      | some v =>
        rw [canonGet_set_other _ hne_kb]
        cases hvb : canonGet r b with
        | none => rw [canonGet_del_same]
        | some w => rw [canonGet_set_same]
    | isFalse hne_ka =>
      match hkb : Nat.decEq k b with
      | isTrue h =>
        subst h
        cases hva : canonGet r a with
        | none => rw [canonGet_del_same]
        | some v => rw [canonGet_set_same]
      | isFalse hne_kb =>
        cases hva : canonGet r a with
        | none =>
          rw [canonGet_del_other _ hne_kb]
          cases hvb : canonGet r b with
          | none => rw [canonGet_del_other _ hne_ka]
          | some w => rw [canonGet_set_other _ hne_ka]
        | some v =>
          rw [canonGet_set_other _ hne_kb]
          cases hvb : canonGet r b with
          | none => rw [canonGet_del_other _ hne_ka]
          | some w => rw [canonGet_set_other _ hne_ka]

def swapFieldBij (a b : FieldId) : BijLens CanonRec CanonRec where
  fwd := swapFieldRec a b
  bwd := swapFieldRec a b
  bwd_fwd := fun r => by
    apply canonRec_ext
    intro k
    rw [canonGet_swapFieldRec, canonGet_swapFieldRec, swapKey_involutive]
  fwd_bwd := fun r => by
    apply canonRec_ext
    intro k
    rw [canonGet_swapFieldRec, canonGet_swapFieldRec, swapKey_involutive]

def swapFieldLens (a b : FieldId) : Lens CanonRec CanonRec :=
  (swapFieldBij a b).toLens

theorem swapFieldLens_vwb (a b : FieldId) : VWBLens (swapFieldLens a b) :=
  bijLens_vwb (swapFieldBij a b)

-- Combinator 4a: Cambria Add Optional Field with Default (Preserves Hidden Field via `s` on `put`!)
def addOptionalWithDefaultLens (k : FieldId) : Lens CanonRec (AbsentField k) where
  get := fun s => ⟨canonDel s k, canonGet_del_same s k⟩
  put := fun v s =>
    match canonGet s k with
    | some val => canonSet v.record k val
    | none => v.record

def createWithDefault (k : FieldId) (defaultVal : Int) (v : AbsentField k) : CanonRec :=
  canonSet v.record k defaultVal

def readWithDefault (k : FieldId) (defaultVal : Int) (s : CanonRec) : Int :=
  match canonGet s k with
  | some val => val
  | none => defaultVal

theorem addOptionalWithDefaultLens_vwb (k : FieldId) :
    VWBLens (addOptionalWithDefaultLens k) where
  getPut := fun s => by
    unfold addOptionalWithDefaultLens
    dsimp only
    apply canonRec_ext
    intro q
    cases hsk : canonGet s k with
    | none =>
      match hqk : Nat.decEq q k with
      | isTrue h => subst h; rw [canonGet_del_same, hsk]
      | isFalse hne => rw [canonGet_del_other _ hne]
    | some val =>
      match hqk : Nat.decEq q k with
      | isTrue h => subst h; rw [canonGet_set_same, hsk]
      | isFalse hne => rw [canonGet_set_other _ hne, canonGet_del_other _ hne]
  putGet := fun v s => by
    unfold addOptionalWithDefaultLens
    dsimp only
    apply AbsentField.ext
    apply canonRec_ext
    intro q
    cases hsk : canonGet s k with
    | none =>
      match hqk : Nat.decEq q k with
      | isTrue h => subst h; rw [canonGet_del_same, v.absent]
      | isFalse hne => rw [canonGet_del_other _ hne]
    | some val =>
      match hqk : Nat.decEq q k with
      | isTrue h => subst h; rw [canonGet_del_same, v.absent]
      | isFalse hne => rw [canonGet_del_other _ hne, canonGet_set_other _ hne]
  putPut := fun v1 v2 s => by
    unfold addOptionalWithDefaultLens
    dsimp only
    cases hsk : canonGet s k with
    | none =>
      rw [v1.absent]
    | some val =>
      rw [canonGet_set_same]

theorem addOptionalWithDefault_createGet (k : FieldId) (defaultVal : Int) (v : AbsentField k) :
    (addOptionalWithDefaultLens k).get (createWithDefault k defaultVal v) = v ∧
    readWithDefault k defaultVal (createWithDefault k defaultVal v) = defaultVal := by
  constructor
  · apply AbsentField.ext
    apply canonRec_ext
    intro q
    unfold addOptionalWithDefaultLens createWithDefault
    dsimp only
    match hqk : Nat.decEq q k with
    | isTrue h => subst h; rw [canonGet_del_same, v.absent]
    | isFalse hne => rw [canonGet_del_other _ hne, canonGet_set_other _ hne]
  · unfold readWithDefault createWithDefault
    rw [canonGet_set_same]

-- Combinator 4b: Default-Materialization / Default-Elision Lens for New Readers
def defaultMaterializeGetRec (k : FieldId) (d : Int) (r : CanonRec) : CanonRec :=
  match canonGet r k with
  | some _ => r
  | none => canonSet r k d

def defaultMaterializePutRec (k : FieldId) (d : Int) (r : CanonRec) : CanonRec :=
  match canonGet r k with
  | some val =>
    match decEq val d with
    | isTrue _ => canonDel r k
    | isFalse _ => r
  | none => r

private theorem defaultMaterializeGetRec_has (k : FieldId) (d : Int) (r : CanonRec) :
    canonHas (defaultMaterializeGetRec k d r) k = true := by
  unfold defaultMaterializeGetRec canonHas
  cases h : canonGet r k with
  | some val => rw [h]; rfl
  | none => rw [canonGet_set_same]; rfl

private theorem defaultMaterializePutRec_elided (k : FieldId) (d : Int) (r : CanonRec) :
    canonGet (defaultMaterializePutRec k d r) k ≠ some d := by
  unfold defaultMaterializePutRec
  cases h : canonGet r k with
  | none =>
    dsimp only
    rw [h]
    intro hc; cases hc
  | some val =>
    dsimp only
    cases decEq val d with
    | isTrue _ =>
      dsimp only
      rw [canonGet_del_same]
      intro hc; cases hc
    | isFalse hne =>
      dsimp only
      rw [h]
      intro hc; injection hc with heq; exact hne heq

def defaultMaterializeGet (k : FieldId) (d : Int) (s : DefaultCanonField k d) : HasField k :=
  ⟨defaultMaterializeGetRec k d s.record, defaultMaterializeGetRec_has k d s.record⟩

def defaultMaterializePut (k : FieldId) (d : Int) (v : HasField k) : DefaultCanonField k d :=
  ⟨defaultMaterializePutRec k d v.record, defaultMaterializePutRec_elided k d v.record⟩

def defaultMaterializeLens (k : FieldId) (d : Int) :
    Lens (DefaultCanonField k d) (HasField k) where
  get := defaultMaterializeGet k d
  put := fun v _ => defaultMaterializePut k d v

theorem defaultMaterializeLens_vwb (k : FieldId) (d : Int) :
    VWBLens (defaultMaterializeLens k d) where
  getPut := fun s => by
    apply DefaultCanonField.ext
    change defaultMaterializePutRec k d (defaultMaterializeGetRec k d s.record) = s.record
    unfold defaultMaterializeGetRec defaultMaterializePutRec
    cases hs : canonGet s.record k with
    | none =>
      dsimp only
      rw [canonGet_set_same]
      dsimp only
      cases decEq d d with
      | isTrue _ =>
        dsimp only
        apply canonRec_ext
        intro q
        cases Nat.decEq q k with
        | isTrue h => subst h; rw [canonGet_del_same, hs]
        | isFalse hne => rw [canonGet_del_other _ hne, canonGet_set_other _ hne]
      | isFalse hne => exact absurd rfl hne
    | some val =>
      dsimp only
      rw [hs]
      dsimp only
      cases decEq val d with
      | isTrue hvd =>
        exfalso
        exact s.elided (by rw [hs, hvd])
      | isFalse _ => rfl
  putGet := fun v _ => by
    apply HasField.ext
    change defaultMaterializeGetRec k d (defaultMaterializePutRec k d v.record) = v.record
    unfold defaultMaterializeGetRec defaultMaterializePutRec
    cases hv : canonGet v.record k with
    | none =>
      exfalso
      have hp := v.present
      unfold canonHas at hp
      rw [hv] at hp
      cases hp
    | some val =>
      dsimp only
      cases decEq val d with
      | isTrue hvd =>
        subst hvd
        dsimp only
        rw [canonGet_del_same]
        dsimp only
        apply canonRec_ext
        intro q
        cases Nat.decEq q k with
        | isTrue h => subst h; rw [canonGet_set_same, hv]
        | isFalse hne => rw [canonGet_set_other _ hne, canonGet_del_other _ hne]
      | isFalse _ =>
        dsimp only
        rw [hv]
  putPut := fun _ _ _ => rfl

-- Combinator 5: Bijective Value Codec Migration (`convertValueLens` + `QRat` cents↔dollars)
structure IntCodec where
  encode : Int → Int
  decode : Int → Int
  decode_encode : ∀ x, decode (encode x) = x
  encode_decode : ∀ y, encode (decode y) = y

def IntCodec.symm (c : IntCodec) : IntCodec where
  encode := c.decode
  decode := c.encode
  decode_encode := c.encode_decode
  encode_decode := c.decode_encode

def offsetCodec (delta : Int) : IntCodec where
  encode := fun x => x + delta
  decode := fun y => y - delta
  decode_encode := fun x => by omega
  encode_decode := fun y => by omega

def negateCodec : IntCodec where
  encode := fun x => -x
  decode := fun y => -y
  decode_encode := fun x => by omega
  encode_decode := fun y => by omega

def convertValueRec (k : FieldId) (f : Int → Int) (r : CanonRec) : CanonRec :=
  match canonGet r k with
  | some v => canonSet r k (f v)
  | none => r

private theorem canonGet_convertValueRec_same (k : FieldId) (f : Int → Int) (r : CanonRec) :
    canonGet (convertValueRec k f r) k = (canonGet r k).map f := by
  unfold convertValueRec
  cases h : canonGet r k with
  | none => exact h
  | some v => rw [canonGet_set_same]; rfl

private theorem canonGet_convertValueRec_other (k : FieldId) (f : Int → Int) (r : CanonRec)
    {q : FieldId} (hne : q ≠ k) :
    canonGet (convertValueRec k f r) q = canonGet r q := by
  unfold convertValueRec
  cases canonGet r k with
  | none => rfl
  | some v => exact canonGet_set_other r hne (f v)

def convertValueBij (k : FieldId) (c : IntCodec) : BijLens CanonRec CanonRec where
  fwd := convertValueRec k c.encode
  bwd := convertValueRec k c.decode
  bwd_fwd := fun r => by
    apply canonRec_ext
    intro q
    match hqk : Nat.decEq q k with
    | isTrue h =>
      subst h
      rw [canonGet_convertValueRec_same, canonGet_convertValueRec_same]
      cases canonGet r q with
      | none => rfl
      | some v => simp only [Option.map_some, c.decode_encode]
    | isFalse hne =>
      rw [canonGet_convertValueRec_other k c.decode _ hne,
          canonGet_convertValueRec_other k c.encode _ hne]
  fwd_bwd := fun r => by
    apply canonRec_ext
    intro q
    match hqk : Nat.decEq q k with
    | isTrue h =>
      subst h
      rw [canonGet_convertValueRec_same, canonGet_convertValueRec_same]
      cases canonGet r q with
      | none => rfl
      | some v => simp only [Option.map_some, c.encode_decode]
    | isFalse hne =>
      rw [canonGet_convertValueRec_other k c.encode _ hne,
          canonGet_convertValueRec_other k c.decode _ hne]

def convertValueLens (k : FieldId) (c : IntCodec) : Lens CanonRec CanonRec :=
  (convertValueBij k c).toLens

theorem convertValueLens_vwb (k : FieldId) (c : IntCodec) :
    VWBLens (convertValueLens k c) :=
  bijLens_vwb (convertValueBij k c)

-- Exact `CanonicalData.QRat` cents ↔ fixed-denominator dollars bijection (100 cents = 1 dollar)
structure DollarRat where
  val : QRat
  den_eq : val.den = 100

theorem DollarRat.ext {a b : DollarRat} (h : a.val.num = b.val.num) : a = b := by
  rcases a with ⟨⟨na, da, hpa⟩, hda⟩
  rcases b with ⟨⟨nb, db, hpb⟩, hdb⟩
  dsimp only at h hda hdb
  subst h
  subst hda
  cases hdb
  rfl

def centsToDollarsBij : BijLens Int DollarRat where
  fwd := fun cents => ⟨⟨cents, 100, by decide⟩, rfl⟩
  bwd := fun d => d.val.num
  bwd_fwd := fun _ => rfl
  fwd_bwd := fun d => DollarRat.ext rfl

def centsToDollarsLens : Lens Int DollarRat := centsToDollarsBij.toLens

theorem centsToDollarsLens_vwb : VWBLens centsToDollarsLens :=
  bijLens_vwb centsToDollarsBij

-- Composed multi-step Cambria migration pipeline:
-- swap fields `a ↔ b`, migrate field `b` via codec `c`, then project away optional field `hidden`
def composedMigrationLens (a b hidden : FieldId) (c : IntCodec) :
    Lens CanonRec (AbsentField hidden) :=
  composeLens (composeLens (swapFieldLens a b) (convertValueLens b c))
              (addOptionalWithDefaultLens hidden)

theorem composedMigrationLens_vwb (a b hidden : FieldId) (c : IntCodec) :
    VWBLens (composedMigrationLens a b hidden c) :=
  composeLens_vwb
    (composeLens_vwb (swapFieldLens_vwb a b) (convertValueLens_vwb b c))
    (addOptionalWithDefaultLens_vwb hidden)

/-! ## 3. Record Edits (`RecEdit`), EditLens, & Zero-Loss Z-Set / Storage Delta Transport -/

inductive RecEdit where
  | setField (k : FieldId) (v : Int)
  | delField (k : FieldId)
  | renameField (src dst : FieldId)
  | addDefault (k : FieldId) (defaultVal : Int)
  deriving DecidableEq

def applyEdit (e : RecEdit) (r : CanonRec) : CanonRec :=
  match e with
  | .setField k v => canonSet r k v
  | .delField k => canonDel r k
  | .renameField src dst =>
    match Nat.decEq src dst with
    | isTrue _ => r
    | isFalse _ => moveFieldRaw src dst r
  | .addDefault k defaultVal =>
    match canonGet r k with
    | some _ => r
    | none => canonSet r k defaultVal

def translateEditSwap (a b : FieldId) : RecEdit → RecEdit
  | .setField k v => .setField (swapKey a b k) v
  | .delField k => .delField (swapKey a b k)
  | .renameField src dst => .renameField (swapKey a b src) (swapKey a b dst)
  | .addDefault k d => .addDefault (swapKey a b k) d

private theorem swapKey_eq_iff (a b x y : FieldId) :
    swapKey a b x = swapKey a b y ↔ x = y := by
  constructor
  · intro h
    have h2 := congrArg (swapKey a b) h
    rw [swapKey_involutive, swapKey_involutive] at h2
    exact h2
  · intro h; subst h; rfl

theorem swapEditLens_commute (a b : FieldId) (e : RecEdit) (r : CanonRec) :
    (swapFieldLens a b).get (applyEdit e r) =
    applyEdit (translateEditSwap a b e) ((swapFieldLens a b).get r) := by
  unfold swapFieldLens BijLens.toLens swapFieldBij
  dsimp only
  apply canonRec_ext
  intro q
  cases e with
  | setField k v =>
    unfold translateEditSwap applyEdit
    rw [canonGet_swapFieldRec]
    match h1 : Nat.decEq q (swapKey a b k) with
    | isTrue h =>
      subst h
      rw [swapKey_involutive, canonGet_set_same, canonGet_set_same]
    | isFalse hne =>
      have hne2 : swapKey a b q ≠ k := fun heq =>
        hne (by rw [← heq, swapKey_involutive])
      rw [canonGet_set_other _ hne2, canonGet_set_other _ hne, canonGet_swapFieldRec]
  | delField k =>
    unfold translateEditSwap applyEdit
    rw [canonGet_swapFieldRec]
    match h1 : Nat.decEq q (swapKey a b k) with
    | isTrue h =>
      subst h
      rw [swapKey_involutive, canonGet_del_same, canonGet_del_same]
    | isFalse hne =>
      have hne2 : swapKey a b q ≠ k := fun heq =>
        hne (by rw [← heq, swapKey_involutive])
      rw [canonGet_del_other _ hne2, canonGet_del_other _ hne, canonGet_swapFieldRec]
  | renameField src dst =>
    unfold translateEditSwap applyEdit
    dsimp only
    match hsd : Nat.decEq src dst with
    | isTrue h =>
      subst h
      match hsd2 : Nat.decEq (swapKey a b src) (swapKey a b src) with
      | isTrue _ => rfl
      | isFalse hne => exact absurd rfl hne
    | isFalse hne_sd =>
      have hne_sd' : swapKey a b src ≠ swapKey a b dst := fun heq =>
        hne_sd ((swapKey_eq_iff a b src dst).mp heq)
      match hsd2 : Nat.decEq (swapKey a b src) (swapKey a b dst) with
      | isTrue heq => exact absurd heq hne_sd'
      | isFalse _ =>
        unfold moveFieldRaw
        rw [canonGet_swapFieldRec, canonGet_swapFieldRec, swapKey_involutive]
        cases hsrc : canonGet r src with
        | none =>
          rw [canonGet_swapFieldRec]
        | some v =>
          match hqd : Nat.decEq q (swapKey a b dst) with
          | isTrue h =>
            subst h
            rw [swapKey_involutive, canonGet_set_same, canonGet_set_same]
          | isFalse hne_qd =>
            have hne_qd2 : swapKey a b q ≠ dst := fun heq =>
              hne_qd (by rw [← heq, swapKey_involutive])
            rw [canonGet_set_other _ hne_qd2, canonGet_set_other _ hne_qd]
            match hqs : Nat.decEq q (swapKey a b src) with
            | isTrue h =>
              subst h
              rw [swapKey_involutive, canonGet_del_same, canonGet_del_same]
            | isFalse hne_qs =>
              have hne_qs2 : swapKey a b q ≠ src := fun heq =>
                hne_qs (by rw [← heq, swapKey_involutive])
              rw [canonGet_del_other _ hne_qs2, canonGet_del_other _ hne_qs, canonGet_swapFieldRec]
  | addDefault k d =>
    unfold translateEditSwap applyEdit
    dsimp only
    rw [canonGet_swapFieldRec, canonGet_swapFieldRec, swapKey_involutive]
    cases hk : canonGet r k with
    | some _ =>
      dsimp only
      rw [canonGet_swapFieldRec]
    | none =>
      dsimp only
      cases Nat.decEq q (swapKey a b k) with
      | isTrue h =>
        subst h
        rw [swapKey_involutive, canonGet_set_same, canonGet_set_same]
      | isFalse hne =>
        have hne2 : swapKey a b q ≠ k := fun heq =>
          hne (by rw [← heq, swapKey_involutive])
        rw [canonGet_set_other _ hne2, canonGet_set_other _ hne, canonGet_swapFieldRec]

-- Z-Set Row-Update Delta & General Stateful EditLens Transport
def rowUpdateDelta {K : Type} [DecidableEq K] (oldRow newRow : K) : ZSet K :=
  zAdd (zSingle newRow 1) (zSingle oldRow (-1))

theorem rowUpdateDelta_noop {K : Type} [DecidableEq K] (r : K) :
    rowUpdateDelta r r = zZero := by
  funext x
  unfold rowUpdateDelta zAdd zSingle zZero
  cases decEq x r with
  | isTrue h => subst h; simp
  | isFalse h => simp [h]

theorem rowUpdateDelta_apply {K : Type} [DecidableEq K] (oldRow newRow : K) :
    zAdd (zSingle oldRow 1) (rowUpdateDelta oldRow newRow) = zSingle newRow 1 := by
  funext x
  unfold rowUpdateDelta zAdd zSingle
  cases decEq x oldRow with
  | isTrue hxo =>
    cases decEq x newRow with
    | isTrue hxn => simp only [if_pos hxo, if_pos hxn]; rfl
    | isFalse hxn => simp only [if_pos hxo, if_neg hxn]; rfl
  | isFalse hxo =>
    cases decEq x newRow with
    | isTrue hxn => simp only [if_neg hxo, if_pos hxn]; rfl
    | isFalse hxn => simp only [if_neg hxo, if_neg hxn]; rfl

def editLensBwdDelta {S V : Type} [DecidableEq S] (l : Lens S V) (base : S) (vNew : V) : ZSet S :=
  rowUpdateDelta base (l.put vNew base)

theorem editLens_bwd_noop_zero {S V : Type} [DecidableEq S] {l : Lens S V}
    (hl : VWBLens l) (base : S) :
    editLensBwdDelta l base (l.get base) = zZero := by
  unfold editLensBwdDelta
  rw [hl.getPut, rowUpdateDelta_noop]

theorem editLens_bwd_putget {S V : Type} {l : Lens S V}
    (hl : VWBLens l) (base : S) (vNew : V) :
    l.get (l.put vNew base) = vNew :=
  hl.putGet vNew base

-- Bijective Lens Lifting over `CalmZSet.ZSet`
def liftLensZSet {S V : Type} (l : BijLens S V) (z : ZSet S) : ZSet V :=
  fun v => z (l.bwd v)

def unliftLensZSet {S V : Type} (l : BijLens S V) (z : ZSet V) : ZSet S :=
  fun s => z (l.fwd s)

theorem liftLensZSet_add {S V : Type} (l : BijLens S V) (a b : ZSet S) :
    liftLensZSet l (zAdd a b) = zAdd (liftLensZSet l a) (liftLensZSet l b) := rfl

theorem liftLensZSet_neg {S V : Type} (l : BijLens S V) (a : ZSet S) :
    liftLensZSet l (zNeg a) = zNeg (liftLensZSet l a) := rfl

theorem liftLensZSet_cancel {S V : Type} (l : BijLens S V) (δ : ZSet S) :
    zAdd (liftLensZSet l δ) (liftLensZSet l (zNeg δ)) = zZero := by
  rw [← liftLensZSet_add, zAdd_neg_right]
  rfl

theorem liftLensZSet_roundtrip {S V : Type} (l : BijLens S V) (zs : ZSet S) (zv : ZSet V) :
    unliftLensZSet l (liftLensZSet l zs) = zs ∧
    liftLensZSet l (unliftLensZSet l zv) = zv := by
  constructor
  · funext s
    change zs (l.bwd (l.fwd s)) = zs s
    rw [l.bwd_fwd]
  · funext v
    change zv (l.fwd (l.bwd v)) = zv v
    rw [l.fwd_bwd]

theorem liftLensZSet_comp {A B C : Type} (l1 : BijLens A B) (l2 : BijLens B C) (z : ZSet A) :
    liftLensZSet (bijComp l1 l2) z = liftLensZSet l2 (liftLensZSet l1 z) := rfl

theorem liftLensZSet_single {S V : Type} [DecidableEq S] [DecidableEq V]
    (l : BijLens S V) (s : S) (w : Int) :
    liftLensZSet l (zSingle s w) = zSingle (l.fwd s) w := by
  funext v
  unfold liftLensZSet zSingle
  cases decEq (l.bwd v) s with
  | isTrue hL =>
    cases decEq v (l.fwd s) with
    | isTrue hR => rw [if_pos hL, if_pos hR]
    | isFalse hR =>
      exfalso
      apply hR
      rw [← hL, l.fwd_bwd]
  | isFalse hL =>
    cases decEq v (l.fwd s) with
    | isTrue hR =>
      exfalso
      apply hL
      rw [hR, l.bwd_fwd]
    | isFalse hR => rw [if_neg hL, if_neg hR]

theorem liftLensZSet_rowUpdateDelta {S V : Type} [DecidableEq S] [DecidableEq V]
    (l : BijLens S V) (oldRow newRow : S) :
    liftLensZSet l (rowUpdateDelta oldRow newRow) =
    rowUpdateDelta (l.fwd oldRow) (l.fwd newRow) := by
  unfold rowUpdateDelta
  rw [liftLensZSet_add, liftLensZSet_single, liftLensZSet_single]

private theorem foldl_map_zTotal {S V : Type} (l : BijLens S V) (dom : List S)
    (z : ZSet S) (init : Int) :
    (dom.map l.fwd).foldl (fun acc v => acc + liftLensZSet l z v) init =
    dom.foldl (fun acc s => acc + z s) init := by
  induction dom generalizing init with
  | nil => rfl
  | cons s rest ih =>
    simp only [List.map_cons, List.foldl_cons]
    have hstep : liftLensZSet l z (l.fwd s) = z s := by
      unfold liftLensZSet
      rw [l.bwd_fwd]
    rw [hstep]
    exact ih (init + z s)

-- Exact Finite-Domain Total Weight Conservation across Schema Lens Transport!
theorem liftLensZSet_zTotal_conserved {S V : Type} (l : BijLens S V)
    (dom : List S) (z : ZSet S) :
    zTotal (dom.map l.fwd) (liftLensZSet l z) = zTotal dom z :=
  foldl_map_zTotal l dom z 0

theorem liftLensZSet_preserves_calm {S V : Type} (l : BijLens S V) (a b : ZSet S) :
    (IsPos a → IsPos (liftLensZSet l a)) ∧
    (zLe a b → zLe (liftLensZSet l a) (liftLensZSet l b)) :=
  ⟨fun ha v => ha (l.bwd v), fun hle v => hle (l.bwd v)⟩

-- Bridge to `CalmZSet.calm_monotone_confluent`: lifting a monotone query across a bijective
-- schema lens preserves coordination-free confluence & retraction-free streaming bounds!
theorem liftLensZSet_calm_confluent {S V Out : Type} (l : BijLens S V)
    (Q : ZSet V → ZSet Out) (hMono : Monotone Q)
    (base d1 d2 : ZSet S) (hd1 : IsPos d1) (hd2 : IsPos d2) :
    Q (liftLensZSet l (zAdd (zAdd base d1) d2)) =
      Q (liftLensZSet l (zAdd (zAdd base d2) d1)) ∧
    zLe (Q (liftLensZSet l (zAdd base d1))) (Q (liftLensZSet l (zAdd (zAdd base d1) d2))) ∧
    zLe (Q (liftLensZSet l (zAdd base d2))) (Q (liftLensZSet l (zAdd (zAdd base d1) d2))) := by
  exact calm_monotone_confluent Q hMono
    (liftLensZSet l base) (liftLensZSet l d1) (liftLensZSet l d2)
    ((liftLensZSet_preserves_calm l d1 d1).1 hd1)
    ((liftLensZSet_preserves_calm l d2 d2).1 hd2)

-- Bridge to `ProllyMerge.zMerge3`: 3-Way CALM Merge commutes with Bijective Schema Migration!
theorem liftLensZSet_zMerge3_commute {S V : Type} (l : BijLens S V)
    (base left right : ZSet S) :
    liftLensZSet l (zMerge3 base left right) =
    zMerge3 (liftLensZSet l base) (liftLensZSet l left) (liftLensZSet l right) := by
  funext v
  rfl

-- Bridge to `BitemporalStorage.queryBi`: Migrating a Bitemporal Log Commutes with `(tx, valid)` Queries!
def migrateBiEvent {S V : Type} (l : BijLens S V) (e : BiEvent S) : BiEvent V where
  tx := e.tx
  validFrom := e.validFrom
  validTo := e.validTo
  key := l.fwd e.key
  weight := e.weight

def migrateBiLog {S V : Type} (l : BijLens S V) (log : List (BiEvent S)) : List (BiEvent V) :=
  log.map (migrateBiEvent l)

private theorem migrateBiLog_filter_tx {S V : Type} (l : BijLens S V) (asOfTx : Nat)
    (log : List (BiEvent S)) :
    sliceTx asOfTx (migrateBiLog l log) = migrateBiLog l (sliceTx asOfTx log) := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    unfold sliceTx migrateBiLog at ih ⊢
    simp only [List.map_cons, List.filter_cons]
    have hvis : txVisible asOfTx (migrateBiEvent l e) = txVisible asOfTx e := rfl
    rw [hvis]
    cases txVisible asOfTx e
    · exact ih
    · simp only [List.map_cons]; exact congrArg (List.cons _) ih

private theorem migrateBiLog_filter_valid {S V : Type} (l : BijLens S V) (asOfValid : Nat)
    (log : List (BiEvent S)) :
    sliceValid asOfValid (migrateBiLog l log) = migrateBiLog l (sliceValid asOfValid log) := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    unfold sliceValid migrateBiLog at ih ⊢
    simp only [List.map_cons, List.filter_cons]
    have hvis : validVisible asOfValid (migrateBiEvent l e) = validVisible asOfValid e := rfl
    rw [hvis]
    cases validVisible asOfValid e
    · exact ih
    · simp only [List.map_cons]; exact congrArg (List.cons _) ih

private theorem materialize_migrateBiLog {S V : Type} [DecidableEq S] [DecidableEq V]
    (l : BijLens S V) (log : List (BiEvent S)) :
    materialize (migrateBiLog l log) = liftLensZSet l (materialize log) := by
  induction log with
  | nil => rfl
  | cons e rest ih =>
    unfold migrateBiLog at ih ⊢
    simp only [List.map_cons, materialize]
    rw [ih, liftLensZSet_add, liftLensZSet_single]
    rfl

theorem migrateBiLog_queryBi_commute {S V : Type} [DecidableEq S] [DecidableEq V]
    (l : BijLens S V) (asOfTx asOfValid : Nat) (log : List (BiEvent S)) :
    queryBi asOfTx asOfValid (migrateBiLog l log) =
    liftLensZSet l (queryBi asOfTx asOfValid log) := by
  unfold queryBi
  rw [migrateBiLog_filter_tx, migrateBiLog_filter_valid, materialize_migrateBiLog]

-- Bridge to `BitemporalStorage.bitemporal_history_immutable`: future commits never mutate
-- historical `(asOfTx, asOfValid)` queries even after live schema migration!
theorem migrateBiLog_history_immutable {S V : Type} [DecidableEq S] [DecidableEq V]
    (l : BijLens S V) (asOfTx asOfValid : Nat) (e : BiEvent S) (log : List (BiEvent S))
    (hFuture : asOfTx < e.tx) :
    queryBi asOfTx asOfValid (migrateBiLog l (e :: log)) =
    queryBi asOfTx asOfValid (migrateBiLog l log) :=
  bitemporal_history_immutable asOfTx asOfValid (migrateBiEvent l e) (migrateBiLog l log) hFuture

-- Bridge to `CanonicalData` & `ProllyMerge.prollyRoot`: Order-Preserving Canonical Field Encoding!
def fieldKeyChars : Nat → List Char
  | 0 => []
  | n + 1 => 'a' :: fieldKeyChars n

def fieldKey (k : FieldId) : String :=
  String.mk ('f' :: fieldKeyChars k)

private theorem lexLt_fieldKeyChars :
    ∀ m n : Nat, m < n → lexLt (fieldKeyChars m |>.map Char.toNat) (fieldKeyChars n |>.map Char.toNat) = true
  | 0, 0, h => absurd h (Nat.lt_irrefl 0)
  | 0, _ + 1, _ => rfl
  | _ + 1, 0, h => absurd h (Nat.not_lt_zero _)
  | m + 1, n + 1, h => by
    simp only [fieldKeyChars, List.map_cons, lexLt]
    exact lexLt_fieldKeyChars m n (Nat.lt_of_succ_lt_succ h)

private theorem keyLt_fieldKey {m n : FieldId} (h : m < n) :
    keyLt (fieldKey m) (fieldKey n) = true := by
  unfold keyLt keyCode fieldKey
  simp only [List.map_cons, lexLt]
  exact lexLt_fieldKeyChars m n h

private theorem fieldKeyChars_inj :
    ∀ {m n : Nat}, fieldKeyChars m = fieldKeyChars n → m = n
  | 0, 0, _ => rfl
  | 0, _ + 1, h => by cases h
  | _ + 1, 0, h => by cases h
  | m + 1, n + 1, h => by
    injection h with _ htl
    exact congrArg Nat.succ (fieldKeyChars_inj htl)

private theorem fieldKey_inj {m n : FieldId} (h : fieldKey m = fieldKey n) : m = n := by
  unfold fieldKey at h
  injection h with hlist
  injection hlist with _ hchars
  exact fieldKeyChars_inj hchars

def canonRecToFields (r : CanonRec) : List (String × Val) :=
  r.entries.map (fun kv => (fieldKey kv.1, Val.rat (QRat.ofInt kv.2)))

private theorem canonRecToFields_sorted_aux :
    ∀ xs : List (FieldId × Int), RecSortedB xs = true →
      StrictlySorted (xs.map (fun kv => (fieldKey kv.1, Val.rat (QRat.ofInt kv.2))))
  | [], _ => trivial
  | [_], _ => trivial
  | (k1, v1) :: (k2, v2) :: rest, hsort => by
    simp only [List.map_cons, StrictlySorted]
    exact ⟨keyLt_fieldKey (recSortedB_head_lt hsort),
           canonRecToFields_sorted_aux ((k2, v2) :: rest) (recSortedB_tail hsort)⟩

private theorem hashEntries_inj_constructive {H : Type} (alg : HashAlg H) (hCF : CollisionFree alg) :
    ∀ xs ys : List (String × Val), hashEntries alg xs = hashEntries alg ys → xs = ys
  | [], [], _ => rfl
  | [], (_, _) :: _, h => False.elim (hCF.empty_ne_branch _ _ h)
  | (_, _) :: _, [], h => False.elim (hCF.empty_ne_branch _ _ h.symm)
  | (k1, v1) :: xs, (k2, v2) :: ys, h => by
    unfold hashEntries at h
    have ⟨hleaf, hrest⟩ := hCF.branch_inj _ _ _ _ h
    have ⟨hk, hv⟩ := hCF.leaf_inj _ _ _ _ hleaf
    subst hk; subst hv
    rw [hashEntries_inj_constructive alg hCF xs ys hrest]

private theorem canonRecToFields_inj_aux :
    ∀ {xs ys : List (FieldId × Int)},
      xs.map (fun kv => (fieldKey kv.1, Val.rat (QRat.ofInt kv.2))) =
      ys.map (fun kv => (fieldKey kv.1, Val.rat (QRat.ofInt kv.2))) →
      xs = ys
  | [], [], _ => rfl
  | [], _ :: _, h => by cases h
  | _ :: _, [], h => by cases h
  | (k1, v1) :: xs, (k2, v2) :: ys, h => by
    simp only [List.map_cons, List.cons.injEq, Prod.mk.injEq] at h
    have hk : k1 = k2 := fieldKey_inj h.1.1
    have hv : v1 = v2 := by
      have hrat := h.1.2
      injection hrat with hq
      unfold QRat.ofInt at hq
      injection hq
    subst hk; subst hv
    exact congrArg (List.cons _) (canonRecToFields_inj_aux h.2)

def canonRecProllyHash {H : Type} (alg : HashAlg H) (r : CanonRec) : H :=
  hashEntries alg (canonFields (canonRecToFields r))

theorem canonRec_prolly_tamper_detected {H : Type} (alg : HashAlg H) (hCF : CollisionFree alg)
    (r1 r2 : CanonRec) (hne : r1 ≠ r2) :
    canonRecProllyHash alg r1 ≠ canonRecProllyHash alg r2 := by
  intro heq
  unfold canonRecProllyHash canonRecToFields at heq
  have hlist := hashEntries_inj_constructive alg hCF _ _ heq
  rw [canonFields_of_sorted _ (canonRecToFields_sorted_aux r1.entries r1.sorted),
      canonFields_of_sorted _ (canonRecToFields_sorted_aux r2.entries r2.sorted)] at hlist
  exact hne (CanonRec.ext (canonRecToFields_inj_aux hlist))

theorem bijLens_preserves_prolly_distinct {H : Type} (alg : HashAlg H) (hCF : CollisionFree alg)
    (l : BijLens CanonRec CanonRec) (r1 r2 : CanonRec) (hne : r1 ≠ r2) :
    canonRecProllyHash alg (l.fwd r1) ≠ canonRecProllyHash alg (l.fwd r2) := by
  apply canonRec_prolly_tamper_detected alg hCF
  intro heq
  have hback := congrArg l.bwd heq
  rw [l.bwd_fwd, l.bwd_fwd] at hback
  exact hne hback

/-! ## 4. F1 / DDaM Multi-Stage Online Schema Change Safety (Mixed-Version Coexistence) -/

inductive F1Stage where
  | absent      -- 0: unaware of index
  | deleteOnly  -- 1: deletes index entries on write/delete; does not insert or read index
  | writeOnly   -- 2: inserts & deletes index entries; does not read index (backfill runs here)
  | pub         -- 3: inserts, deletes, AND reads index
  deriving DecidableEq

def stageRank : F1Stage → Nat
  | .absent => 0
  | .deleteOnly => 1
  | .writeOnly => 2
  | .pub => 3

def stageDist (a b : F1Stage) : Nat :=
  match Nat.decLe (stageRank a) (stageRank b) with
  | isTrue _ => stageRank b - stageRank a
  | isFalse _ => stageRank a - stageRank b

def TwoVersionLease (nodeStage : Nat → F1Stage) : Prop :=
  ∀ n1 n2 : Nat, stageDist (nodeStage n1) (nodeStage n2) ≤ 1

structure F1Cluster where
  tbl : Nat → Option Int
  idx : Int → Nat → Bool
  nodeStage : Nat → F1Stage
  backfilled : Bool

def f1Read (st : F1Cluster) (node : Nat) (v : Int) (pk : Nat) : Bool :=
  match st.nodeStage node with
  | .pub => st.idx v pk
  | _ =>
    match st.tbl pk with
    | some v' => decide (v' = v)
    | none => false

-- Storage consistency invariants
def NoOrphanWrite (st : F1Cluster) : Prop :=
  ∀ pk v, st.idx v pk = true → st.tbl pk = some v

def IndexComplete (st : F1Cluster) : Prop :=
  ∀ pk v, st.tbl pk = some v → st.idx v pk = true

def IndexConsistent (st : F1Cluster) : Prop :=
  ∀ pk v, st.idx v pk = true ↔ st.tbl pk = some v

def NoDanglingRead (st : F1Cluster) : Prop :=
  ∀ node v pk, f1Read st node v pk = true ↔ st.tbl pk = some v

def IndexEmpty (st : F1Cluster) : Prop :=
  ∀ pk v, st.idx v pk = false

-- Full F1 Phase-Coherent Storage Invariant
structure F1Invariant (st : F1Cluster) : Prop where
  lease : TwoVersionLease st.nodeStage
  noOrphan : NoOrphanWrite st
  emptyWhenAbsent : (∃ n, st.nodeStage n = .absent) → IndexEmpty st
  consistentWhenReady :
    (st.backfilled = true ∨ ∃ n, st.nodeStage n = .pub) →
      IndexConsistent st ∧ (∀ n, st.nodeStage n = .writeOnly ∨ st.nodeStage n = .pub)

theorem f1_invariant_implies_safety (st : F1Cluster) (h : F1Invariant st) :
    TwoVersionLease st.nodeStage ∧
    NoOrphanWrite st ∧
    NoDanglingRead st ∧
    ((st.backfilled = true ∨ ∃ n, st.nodeStage n = .pub) → IndexConsistent st) := by
  refine ⟨h.lease, h.noOrphan, ?_, fun hr => (h.consistentWhenReady hr).1⟩
  intro node v pk
  unfold f1Read
  cases hst : st.nodeStage node with
  | pub =>
    exact (h.consistentWhenReady (Or.inr ⟨node, hst⟩)).1 pk v
  | absent | deleteOnly | writeOnly =>
    cases htbl : st.tbl pk with
    | none =>
      constructor
      · intro hc; cases hc
      · intro hc; cases hc
    | some v' =>
      constructor
      · intro hd
        have heq : v' = v := of_decide_eq_true hd
        rw [heq]
      · intro heq
        injection heq with hvv
        exact decide_eq_true hvv

-- Primitive node operations on an F1 cluster
def f1Upsert (st : F1Cluster) (node pk : Nat) (v : Int) : F1Cluster where
  tbl := fun k => match Nat.decEq k pk with | isTrue _ => some v | isFalse _ => st.tbl k
  idx :=
    match st.nodeStage node with
    | .absent => st.idx
    | .deleteOnly =>
      fun v' k => match Nat.decEq k pk with | isTrue _ => false | isFalse _ => st.idx v' k
    | .writeOnly =>
      fun v' k => match Nat.decEq k pk with | isTrue _ => decide (v' = v) | isFalse _ => st.idx v' k
    | .pub =>
      fun v' k => match Nat.decEq k pk with | isTrue _ => decide (v' = v) | isFalse _ => st.idx v' k
  nodeStage := st.nodeStage
  backfilled := st.backfilled

def f1Delete (st : F1Cluster) (node pk : Nat) : F1Cluster where
  tbl := fun k => match Nat.decEq k pk with | isTrue _ => none | isFalse _ => st.tbl k
  idx :=
    match st.nodeStage node with
    | .absent => st.idx
    | .deleteOnly | .writeOnly | .pub =>
      fun v' k => match Nat.decEq k pk with | isTrue _ => false | isFalse _ => st.idx v' k
  nodeStage := st.nodeStage
  backfilled := st.backfilled

def f1Backfill (st : F1Cluster) : F1Cluster where
  tbl := st.tbl
  idx := fun v pk =>
    match st.tbl pk with
    | some v' => decide (v' = v)
    | none => false
  nodeStage := st.nodeStage
  backfilled := true

def f1DropIndex (st : F1Cluster) : F1Cluster where
  tbl := st.tbl
  idx := fun _ _ => false
  nodeStage := st.nodeStage
  backfilled := false

def f1SetNodeStage (st : F1Cluster) (node : Nat) (next : F1Stage) (bf : Bool) : F1Cluster where
  tbl := st.tbl
  idx := st.idx
  nodeStage := fun n => match Nat.decEq n node with | isTrue _ => next | isFalse _ => st.nodeStage n
  backfilled := bf

def f1SetAllStages (st : F1Cluster) (next : F1Stage) (bf : Bool) : F1Cluster where
  tbl := st.tbl
  idx := st.idx
  nodeStage := fun _ => next
  backfilled := bf

private theorem stageDist_self (s : F1Stage) : stageDist s s = 0 := by
  cases s <;> rfl

private theorem stageDist_symm (a b : F1Stage) : stageDist a b = stageDist b a := by
  cases a <;> cases b <;> rfl

private theorem lease_absent_implies_no_writer {ns : Nat → F1Stage} (hL : TwoVersionLease ns)
    {m : Nat} (hm : ns m = .absent) (n : Nat) :
    ns n = .absent ∨ ns n = .deleteOnly := by
  have hd := hL m n
  rw [hm] at hd
  cases hn : ns n with
  | absent => exact Or.inl rfl
  | deleteOnly => exact Or.inr rfl
  | writeOnly =>
    rw [hn] at hd
    have h2 : stageDist F1Stage.absent F1Stage.writeOnly = 2 := rfl
    rw [h2] at hd
    omega
  | pub =>
    rw [hn] at hd
    have h3 : stageDist F1Stage.absent F1Stage.pub = 3 := rfl
    rw [h3] at hd
    omega

theorem f1_upsert_preserves (st : F1Cluster) (node pk : Nat) (v : Int)
    (h : F1Invariant st) : F1Invariant (f1Upsert st node pk v) where
  lease := h.lease
  noOrphan := by
    intro k w hidx
    unfold f1Upsert at hidx ⊢
    dsimp only at hidx ⊢
    cases hst : st.nodeStage node with
    | absent =>
      rw [hst] at hidx
      dsimp only at hidx
      have hempty := h.emptyWhenAbsent ⟨node, hst⟩ k w
      rw [hempty] at hidx
      cases hidx
    | deleteOnly =>
      rw [hst] at hidx
      dsimp only at hidx
      cases hkp : Nat.decEq k pk with
      | isTrue _ => rw [hkp] at hidx; cases hidx
      | isFalse _ => rw [hkp] at hidx; exact h.noOrphan k w hidx
    | writeOnly =>
      rw [hst] at hidx
      dsimp only at hidx
      cases hkp : Nat.decEq k pk with
      | isTrue _ =>
        rw [hkp] at hidx
        have hw : w = v := of_decide_eq_true hidx
        rw [hw]
      | isFalse _ => rw [hkp] at hidx; exact h.noOrphan k w hidx
    | pub =>
      rw [hst] at hidx
      dsimp only at hidx
      cases hkp : Nat.decEq k pk with
      | isTrue _ =>
        rw [hkp] at hidx
        have hw : w = v := of_decide_eq_true hidx
        rw [hw]
      | isFalse _ => rw [hkp] at hidx; exact h.noOrphan k w hidx
  emptyWhenAbsent := by
    intro ⟨m, hm⟩ k w
    have hempty := h.emptyWhenAbsent ⟨m, hm⟩
    unfold f1Upsert
    dsimp only
    cases lease_absent_implies_no_writer h.lease hm node with
    | inl hna => rw [hna]; exact hempty k w
    | inr hnd =>
      rw [hnd]
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ => rfl
      | isFalse _ => exact hempty k w
  consistentWhenReady := by
    intro hready
    have ⟨hcons, hall⟩ := h.consistentWhenReady hready
    refine ⟨?_, hall⟩
    intro k w
    unfold f1Upsert
    dsimp only
    cases hall node with
    | inl hnw =>
      rw [hnw]
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ =>
        dsimp only
        constructor
        · intro hd; rw [of_decide_eq_true hd]
        · intro heq; injection heq with hvw; exact decide_eq_true hvw.symm
      | isFalse _ => dsimp only; exact hcons k w
    | inr hnp =>
      rw [hnp]
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ =>
        dsimp only
        constructor
        · intro hd; rw [of_decide_eq_true hd]
        · intro heq; injection heq with hvw; exact decide_eq_true hvw.symm
      | isFalse _ => dsimp only; exact hcons k w

theorem f1_delete_preserves (st : F1Cluster) (node pk : Nat)
    (h : F1Invariant st) : F1Invariant (f1Delete st node pk) where
  lease := h.lease
  noOrphan := by
    intro k w hidx
    unfold f1Delete at hidx ⊢
    dsimp only at hidx ⊢
    cases hst : st.nodeStage node with
    | absent =>
      rw [hst] at hidx
      dsimp only at hidx
      have hempty := h.emptyWhenAbsent ⟨node, hst⟩ k w
      rw [hempty] at hidx
      cases hidx
    | deleteOnly | writeOnly | pub =>
      rw [hst] at hidx
      dsimp only at hidx
      cases hkp : Nat.decEq k pk with
      | isTrue _ => rw [hkp] at hidx; cases hidx
      | isFalse _ => rw [hkp] at hidx; exact h.noOrphan k w hidx
  emptyWhenAbsent := by
    intro ⟨m, hm⟩ k w
    have hempty := h.emptyWhenAbsent ⟨m, hm⟩
    unfold f1Delete
    dsimp only
    cases st.nodeStage node with
    | absent => exact hempty k w
    | deleteOnly | writeOnly | pub =>
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ => rfl
      | isFalse _ => exact hempty k w
  consistentWhenReady := by
    intro hready
    have ⟨hcons, hall⟩ := h.consistentWhenReady hready
    refine ⟨?_, hall⟩
    intro k w
    unfold f1Delete
    dsimp only
    cases hall node with
    | inl hnw =>
      rw [hnw]
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ =>
        dsimp only
        constructor <;> intro hc <;> cases hc
      | isFalse _ => dsimp only; exact hcons k w
    | inr hnp =>
      rw [hnp]
      dsimp only
      cases Nat.decEq k pk with
      | isTrue _ =>
        dsimp only
        constructor <;> intro hc <;> cases hc
      | isFalse _ => dsimp only; exact hcons k w

theorem f1_backfill_preserves (st : F1Cluster) (h : F1Invariant st)
    (hallW : ∀ n, st.nodeStage n = .writeOnly) :
    F1Invariant (f1Backfill st) ∧ IndexConsistent (f1Backfill st) := by
  have hcons : IndexConsistent (f1Backfill st) := by
    intro pk v
    unfold f1Backfill
    dsimp only
    cases st.tbl pk with
    | none => constructor <;> intro hc <;> cases hc
    | some v' =>
      constructor
      · intro hd; rw [of_decide_eq_true hd]
      · intro heq; injection heq with hvv; exact decide_eq_true hvv
  refine ⟨?_, hcons⟩
  exact {
    lease := h.lease
    noOrphan := fun pk v hidx => (hcons pk v).mp hidx
    emptyWhenAbsent := fun ⟨m, hm⟩ => by
      dsimp only [f1Backfill] at hm
      rw [hallW m] at hm
      cases hm
    consistentWhenReady := fun _ => ⟨hcons, fun n => Or.inl (hallW n)⟩
  }

theorem f1_dropIndex_preserves (st : F1Cluster) (h : F1Invariant st)
    (hallD : ∀ n, st.nodeStage n = .deleteOnly) :
    F1Invariant (f1DropIndex st) ∧
    IndexEmpty (f1DropIndex st) ∧
    (f1DropIndex st).tbl = st.tbl := by
  refine ⟨?_, fun _ _ => rfl, rfl⟩
  exact {
    lease := h.lease
    noOrphan := fun _ _ hc => by cases hc
    emptyWhenAbsent := fun _ _ _ => rfl
    consistentWhenReady := fun hr => by
      cases hr with
      | inl hc => cases hc
      | inr hpub =>
        rcases hpub with ⟨n, hn⟩
        dsimp only [f1DropIndex] at hn
        rw [hallD n] at hn
        cases hn
  }

-- Guarded F1 Online Schema Change Transition System (Upgrade + Rollback + Concurrent Ops)
inductive F1Step : F1Cluster → F1Cluster → Prop where
  | upsert (st : F1Cluster) (node pk : Nat) (v : Int) :
      F1Step st (f1Upsert st node pk v)
  | delete (st : F1Cluster) (node pk : Nat) :
      F1Step st (f1Delete st node pk)
  | upgradeAbsentToDeleteOnly (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .absent)
      (hall : ∀ m, st.nodeStage m = .absent ∨ st.nodeStage m = .deleteOnly) :
      F1Step st (f1SetNodeStage st node .deleteOnly false)
  | upgradeDeleteOnlyToWriteOnly (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .deleteOnly)
      (hall : ∀ m, st.nodeStage m = .deleteOnly ∨ st.nodeStage m = .writeOnly) :
      F1Step st (f1SetNodeStage st node .writeOnly false)
  | backfill (st : F1Cluster)
      (hallW : ∀ m, st.nodeStage m = .writeOnly) :
      F1Step st (f1Backfill st)
  | upgradeWriteOnlyToPub (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .writeOnly)
      (hbf : st.backfilled = true)
      (hall : ∀ m, st.nodeStage m = .writeOnly ∨ st.nodeStage m = .pub) :
      F1Step st (f1SetNodeStage st node .pub true)
  | downgradePubToWriteOnly (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .pub)
      (hall : ∀ m, st.nodeStage m = .writeOnly ∨ st.nodeStage m = .pub) :
      F1Step st (f1SetNodeStage st node .writeOnly st.backfilled)
  | downgradeWriteOnlyToDeleteOnly (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .writeOnly)
      (hall : ∀ m, st.nodeStage m = .deleteOnly ∨ st.nodeStage m = .writeOnly) :
      F1Step st (f1SetNodeStage st node .deleteOnly false)
  | dropIndex (st : F1Cluster)
      (hallD : ∀ m, st.nodeStage m = .deleteOnly) :
      F1Step st (f1DropIndex st)
  | downgradeDeleteOnlyToAbsent (st : F1Cluster) (node : Nat)
      (hcur : st.nodeStage node = .deleteOnly)
      (hempty : IndexEmpty st)
      (hall : ∀ m, st.nodeStage m = .absent ∨ st.nodeStage m = .deleteOnly) :
      F1Step st (f1SetNodeStage st node .absent false)
  | cohortDrain (st : F1Cluster) (sOld sNew : F1Stage) (bf : Bool)
      (hadj : stageDist sOld sNew ≤ 1)
      (hall : ∀ m, st.nodeStage m = sOld ∨ st.nodeStage m = sNew)
      (hbfSafe : (bf = true ∨ sNew = .pub) → st.backfilled = true ∧ (sNew = .writeOnly ∨ sNew = .pub))
      (habsSafe : sNew = .absent → IndexEmpty st) :
      F1Step st (f1SetAllStages st sNew bf)

inductive F1Steps : F1Cluster → F1Cluster → Prop where
  | refl (st : F1Cluster) : F1Steps st st
  | step {s1 s2 s3 : F1Cluster} : F1Step s1 s2 → F1Steps s2 s3 → F1Steps s1 s3

theorem F1Steps.trans {s1 s2 s3 : F1Cluster} (h12 : F1Steps s1 s2) (h23 : F1Steps s2 s3) :
    F1Steps s1 s3 := by
  induction h12 with
  | refl _ => exact h23
  | step hs _ ih => exact .step hs (ih h23)

private theorem two_stage_lease {ns : Nat → F1Stage} {a b : F1Stage}
    (hadj : stageDist a b ≤ 1)
    (hall : ∀ m, ns m = a ∨ ns m = b) : TwoVersionLease ns := by
  intro n1 n2
  cases hall n1 with
  | inl h1 =>
    cases hall n2 with
    | inl h2 => rw [h1, h2, stageDist_self]; exact Nat.zero_le 1
    | inr h2 => rw [h1, h2]; exact hadj
  | inr h1 =>
    cases hall n2 with
    | inl h2 => rw [h1, h2, stageDist_symm]; exact hadj
    | inr h2 => rw [h1, h2, stageDist_self]; exact Nat.zero_le 1

private theorem setNode_in_pair {ns : Nat → F1Stage} {a b next : F1Stage} (node : Nat)
    (hnext : next = a ∨ next = b)
    (hall : ∀ m, ns m = a ∨ ns m = b) :
    ∀ m, (match Nat.decEq m node with | isTrue _ => next | isFalse _ => ns m) = a ∨
         (match Nat.decEq m node with | isTrue _ => next | isFalse _ => ns m) = b := by
  intro m
  cases Nat.decEq m node with
  | isTrue _ => exact hnext
  | isFalse _ => exact hall m

theorem f1_step_preserves (st st' : F1Cluster) (h : F1Invariant st) (hstep : F1Step st st') :
    F1Invariant st' := by
  cases hstep with
  | upsert node pk v => exact f1_upsert_preserves st node pk v h
  | delete node pk => exact f1_delete_preserves st node pk h
  | upgradeAbsentToDeleteOnly node hcur hall =>
    have hpair := setNode_in_pair node (Or.inr rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun _ => h.emptyWhenAbsent ⟨node, hcur⟩
      consistentWhenReady := fun hr => by
        cases hr with
        | inl hc => cases hc
        | inr hpub =>
          rcases hpub with ⟨m, hm⟩
          cases hpair m with
          | inl ha => have hc := ha.symm.trans hm; cases hc
          | inr hd => have hc := hd.symm.trans hm; cases hc
    }
  | upgradeDeleteOnlyToWriteOnly node _ hall =>
    have hpair := setNode_in_pair node (Or.inr rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun ⟨m, hm⟩ => by
        cases hpair m with
        | inl hd => have hc := hd.symm.trans hm; cases hc
        | inr hw => have hc := hw.symm.trans hm; cases hc
      consistentWhenReady := fun hr => by
        cases hr with
        | inl hc => cases hc
        | inr hpub =>
          rcases hpub with ⟨m, hm⟩
          cases hpair m with
          | inl hd => have hc := hd.symm.trans hm; cases hc
          | inr hw => have hc := hw.symm.trans hm; cases hc
    }
  | backfill hallW => exact (f1_backfill_preserves st h hallW).1
  | upgradeWriteOnlyToPub node _ hbf hall =>
    have hpair := setNode_in_pair node (Or.inr rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun ⟨m, hm⟩ => by
        cases hpair m with
        | inl hw => have hc := hw.symm.trans hm; cases hc
        | inr hp => have hc := hp.symm.trans hm; cases hc
      consistentWhenReady := fun _ =>
        ⟨(h.consistentWhenReady (Or.inl hbf)).1, hpair⟩
    }
  | downgradePubToWriteOnly node hcur hall =>
    have hpair := setNode_in_pair node (Or.inl rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun ⟨m, hm⟩ => by
        cases hpair m with
        | inl hw => have hc := hw.symm.trans hm; cases hc
        | inr hp => have hc := hp.symm.trans hm; cases hc
      consistentWhenReady := fun _ =>
        ⟨(h.consistentWhenReady (Or.inr ⟨node, hcur⟩)).1, hpair⟩
    }
  | downgradeWriteOnlyToDeleteOnly node _ hall =>
    have hpair := setNode_in_pair node (Or.inl rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun ⟨m, hm⟩ => by
        cases hpair m with
        | inl hd => have hc := hd.symm.trans hm; cases hc
        | inr hw => have hc := hw.symm.trans hm; cases hc
      consistentWhenReady := fun hr => by
        cases hr with
        | inl hc => cases hc
        | inr hpub =>
          rcases hpub with ⟨m, hm⟩
          cases hpair m with
          | inl hd => have hc := hd.symm.trans hm; cases hc
          | inr hw => have hc := hw.symm.trans hm; cases hc
    }
  | dropIndex hallD => exact (f1_dropIndex_preserves st h hallD).1
  | downgradeDeleteOnlyToAbsent node _ hempty hall =>
    have hpair := setNode_in_pair node (Or.inl rfl) hall
    exact {
      lease := two_stage_lease (by decide) hpair
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun _ => hempty
      consistentWhenReady := fun hr => by
        cases hr with
        | inl hc => cases hc
        | inr hpub =>
          rcases hpub with ⟨m, hm⟩
          cases hpair m with
          | inl ha => have hc := ha.symm.trans hm; cases hc
          | inr hd => have hc := hd.symm.trans hm; cases hc
    }
  | cohortDrain _ sNew bf _ _ hbfSafe habsSafe =>
    exact {
      lease := fun _ _ => by dsimp only [f1SetAllStages]; rw [stageDist_self]; exact Nat.zero_le 1
      noOrphan := h.noOrphan
      emptyWhenAbsent := fun ⟨_, hm⟩ => habsSafe hm
      consistentWhenReady := fun hr => by
        have hcond : bf = true ∨ sNew = .pub := by
          cases hr with
          | inl hbf => exact Or.inl hbf
          | inr hp => rcases hp with ⟨_, hm⟩; exact Or.inr hm
        have ⟨hbf1, hs2⟩ := hbfSafe hcond
        exact ⟨(h.consistentWhenReady (Or.inl hbf1)).1, fun _ => hs2⟩
    }

-- Main F1 Mixed-Version Safety Theorem:
-- Under the 2-version lease invariant, ANY sequence of concurrent reads, inserts,
-- deletes, stage upgrades/downgrades, backfills, and index drops preserves
-- `TwoVersionLease`, `NoOrphanWrite`, `NoDanglingRead`, and `IndexConsistent` once backfilled/public!
theorem f1_adjacent_versions_safe (st st' : F1Cluster)
    (hInit : F1Invariant st) (htrace : F1Steps st st') :
    TwoVersionLease st'.nodeStage ∧
    NoOrphanWrite st' ∧
    NoDanglingRead st' ∧
    ((st'.backfilled = true ∨ ∃ n, st'.nodeStage n = .pub) → IndexConsistent st') := by
  have hInv : F1Invariant st' := by
    induction htrace with
    | refl _ => exact hInit
    | step hs _ ih => exact ih (f1_step_preserves _ _ hInit hs)
  exact f1_invariant_implies_safety st' hInv

-- Initial clean cluster at `Absent` with arbitrary committed primary table `tbl0`
def f1InitCluster (tbl0 : Nat → Option Int) : F1Cluster where
  tbl := tbl0
  idx := fun _ _ => false
  nodeStage := fun _ => .absent
  backfilled := false

theorem f1InitCluster_invariant (tbl0 : Nat → Option Int) :
    F1Invariant (f1InitCluster tbl0) where
  lease := fun _ _ => by dsimp only [f1InitCluster]; rw [stageDist_self]; exact Nat.zero_le 1
  noOrphan := fun _ _ hc => by cases hc
  emptyWhenAbsent := fun _ _ _ => rfl
  consistentWhenReady := fun hr => by
    cases hr with
    | inl hc => cases hc
    | inr hp => rcases hp with ⟨_, hm⟩; cases hm

-- Full 4-Stage Mixed-Version Online Upgrade Trace Safety (`Absent -> DeleteOnly -> WriteOnly -> Public`):
-- Interleaves concurrent old-version and new-version upserts & deletes during EVERY
-- mixed-version transition window and proves the final all-Public state satisfies
-- `IndexConsistent ∧ NoOrphanWrite ∧ NoDanglingRead`!
theorem f1_full_upgrade_lifecycle_safe (tbl0 : Nat → Option Int)
    (pk1 pk2 pk3 : Nat) (v1 v2 v3 : Int) :
    ∃ stFinal : F1Cluster,
      F1Steps (f1InitCluster tbl0) stFinal ∧
      (∀ n, stFinal.nodeStage n = .pub) ∧
      IndexConsistent stFinal ∧
      NoOrphanWrite stFinal ∧
      NoDanglingRead stFinal := by
  -- Stage 0 -> Mixed {Absent, DeleteOnly}
  let s0 := f1InitCluster tbl0
  let s1 := f1SetNodeStage s0 0 .deleteOnly false
  let s2 := f1Upsert s1 1 pk1 v1     -- old (absent) node writes pk1
  let s3 := f1Delete s2 0 pk2        -- new (deleteOnly) node deletes pk2
  -- Drain to uniform DeleteOnly
  let s4 := f1SetAllStages s3 .deleteOnly false
  -- Mixed {DeleteOnly, WriteOnly}
  let s5 := f1SetNodeStage s4 0 .writeOnly false
  let s6 := f1Upsert s5 0 pk2 v2     -- new (writeOnly) node writes pk2 + idx
  let s7 := f1Delete s6 1 pk2        -- old (deleteOnly) node deletes pk2 + idx (no orphan!)
  let s8 := f1Upsert s7 1 pk3 v3     -- old (deleteOnly) node writes pk3 (idx incomplete, safe!)
  -- Drain to uniform WriteOnly + Backfill
  let s9 := f1SetAllStages s8 .writeOnly false
  let s10 := f1Backfill s9
  -- Mixed {WriteOnly, Public}
  let s11 := f1SetNodeStage s10 0 .pub true
  let s12 := f1Upsert s11 1 pk1 v2   -- old (writeOnly) node updates pk1 + idx
  let s13 := f1Upsert s12 0 pk2 v3   -- new (pub) node writes pk2 + idx
  let s14 := f1Delete s13 1 pk3      -- old (writeOnly) node deletes pk3 + idx
  -- Drain to uniform Public
  let s15 := f1SetAllStages s14 .pub true
  have h01 : F1Step s0 s1 :=
    F1Step.upgradeAbsentToDeleteOnly s0 0 rfl (fun _ => Or.inl rfl)
  have h12 : F1Step s1 s2 := F1Step.upsert s1 1 pk1 v1
  have h23 : F1Step s2 s3 := F1Step.delete s2 0 pk2
  have h34 : F1Step s3 s4 :=
    F1Step.cohortDrain s3 .absent .deleteOnly false (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun _ => Or.inl rfl))
      (fun hc => by cases hc with | inl h => cases h | inr h => cases h)
      (fun hc => by cases hc)
  have h45 : F1Step s4 s5 :=
    F1Step.upgradeDeleteOnlyToWriteOnly s4 0 rfl (fun _ => Or.inl rfl)
  have h56 : F1Step s5 s6 := F1Step.upsert s5 0 pk2 v2
  have h67 : F1Step s6 s7 := F1Step.delete s6 1 pk2
  have h78 : F1Step s7 s8 := F1Step.upsert s7 1 pk3 v3
  have h89 : F1Step s8 s9 :=
    F1Step.cohortDrain s8 .deleteOnly .writeOnly false (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun _ => Or.inl rfl))
      (fun hc => by cases hc with | inl h => cases h | inr h => cases h)
      (fun hc => by cases hc)
  have h910 : F1Step s9 s10 := F1Step.backfill s9 (fun _ => rfl)
  have h1011 : F1Step s10 s11 :=
    F1Step.upgradeWriteOnlyToPub s10 0 rfl rfl (fun _ => Or.inl rfl)
  have h1112 : F1Step s11 s12 := F1Step.upsert s11 1 pk1 v2
  have h1213 : F1Step s12 s13 := F1Step.upsert s12 0 pk2 v3
  have h1314 : F1Step s13 s14 := F1Step.delete s13 1 pk3
  have h1415 : F1Step s14 s15 :=
    F1Step.cohortDrain s14 .writeOnly .pub true (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun _ => Or.inl rfl))
      (fun _ => ⟨rfl, Or.inr rfl⟩)
      (fun hc => by cases hc)
  have htrace : F1Steps s0 s15 :=
    .step h01 (.step h12 (.step h23 (.step h34 (.step h45
      (.step h56 (.step h67 (.step h78 (.step h89 (.step h910
        (.step h1011 (.step h1112 (.step h1213 (.step h1314 (.step h1415 (.refl _)))))))))))))))
  have hsafe := f1_adjacent_versions_safe s0 s15 (f1InitCluster_invariant tbl0) htrace
  refine ⟨s15, htrace, fun _ => rfl, hsafe.2.2.2 (Or.inl rfl), hsafe.2.1, hsafe.2.2.1⟩

-- Rollback Safety Theorem (`WriteOnly -> DeleteOnly -> dropIndex -> Absent`):
-- Rolling back through mixed-version stages preserves `F1Invariant` at every step,
-- reaches clean all-`Absent` with empty index, and NEVER corrupts committed primary data (`tbl`)!
theorem f1_rollback_safe (st : F1Cluster) (hInv : F1Invariant st)
    (hallW : ∀ n, st.nodeStage n = .writeOnly) :
    ∃ stAbs : F1Cluster,
      F1Steps st stAbs ∧
      F1Invariant stAbs ∧
      (∀ n, stAbs.nodeStage n = .absent) ∧
      IndexEmpty stAbs ∧
      stAbs.tbl = st.tbl := by
  let r1 := f1SetNodeStage st 0 .deleteOnly false
  let r2 := f1SetAllStages r1 .deleteOnly false
  let r3 := f1DropIndex r2
  let r4 := f1SetNodeStage r3 0 .absent false
  let r5 := f1SetAllStages r4 .absent false
  have h01 : F1Step st r1 :=
    F1Step.downgradeWriteOnlyToDeleteOnly st 0 (hallW 0) (fun m => Or.inr (hallW m))
  have h12 : F1Step r1 r2 :=
    F1Step.cohortDrain r1 .writeOnly .deleteOnly false (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun m => Or.inl (hallW m)))
      (fun hc => by cases hc with | inl h => cases h | inr h => cases h)
      (fun hc => by cases hc)
  have h23 : F1Step r2 r3 := F1Step.dropIndex r2 (fun _ => rfl)
  have h34 : F1Step r3 r4 :=
    F1Step.downgradeDeleteOnlyToAbsent r3 0 rfl (fun _ _ => rfl) (fun _ => Or.inr rfl)
  have h45 : F1Step r4 r5 :=
    F1Step.cohortDrain r4 .deleteOnly .absent false (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun _ => Or.inl rfl))
      (fun hc => by cases hc with | inl h => cases h | inr h => cases h)
      (fun _ => fun _ _ => rfl)
  have htrace : F1Steps st r5 :=
    .step h01 (.step h12 (.step h23 (.step h34 (.step h45 (.refl _)))))
  have hInv5 : F1Invariant r5 :=
    f1_step_preserves _ _
      (f1_step_preserves _ _
        (f1_step_preserves _ _
          (f1_step_preserves _ _
            (f1_step_preserves _ _ hInv h01) h12) h23) h34) h45
  exact ⟨r5, htrace, hInv5, fun _ => rfl, fun _ _ => rfl, rfl⟩

-- Full Public-to-Absent Rollback Safety (`Public -> WriteOnly -> DeleteOnly -> dropIndex -> Absent`)
theorem f1_rollback_from_public_safe (st : F1Cluster) (hInv : F1Invariant st)
    (hallP : ∀ n, st.nodeStage n = .pub) :
    ∃ stAbs : F1Cluster,
      F1Steps st stAbs ∧
      F1Invariant stAbs ∧
      (∀ n, stAbs.nodeStage n = .absent) ∧
      IndexEmpty stAbs ∧
      stAbs.tbl = st.tbl := by
  let w1 := f1SetNodeStage st 0 .writeOnly st.backfilled
  let w2 := f1SetAllStages w1 .writeOnly false
  have h01 : F1Step st w1 :=
    F1Step.downgradePubToWriteOnly st 0 (hallP 0) (fun m => Or.inr (hallP m))
  have h12 : F1Step w1 w2 :=
    F1Step.cohortDrain w1 .pub .writeOnly false (by decide)
      (setNode_in_pair 0 (Or.inr rfl) (fun m => Or.inl (hallP m)))
      (fun hc => by cases hc with | inl h => cases h | inr h => cases h)
      (fun hc => by cases hc)
  have hInv2 : F1Invariant w2 := f1_step_preserves _ _ (f1_step_preserves _ _ hInv h01) h12
  have ⟨stAbs, hrest, hInvAbs, hallAbs, hempty, htbl⟩ := f1_rollback_safe w2 hInv2 (fun _ => rfl)
  exact ⟨stAbs, .step h01 (.step h12 hrest), hInvAbs, hallAbs, hempty, htbl⟩

-- Bridge F1 Primary Table to `CalmZSet`: primary-table representation as exact Z-Set!
def tblToZSet (tbl : Nat → Option Int) : ZSet (Nat × Int) :=
  fun kv =>
    match tbl kv.1 with
    | some v => if v = kv.2 then 1 else 0
    | none => 0

def f1UpsertZDelta (tbl : Nat → Option Int) (pk : Nat) (v : Int) : ZSet (Nat × Int) :=
  match tbl pk with
  | some oldV => rowUpdateDelta (pk, oldV) (pk, v)
  | none => zSingle (pk, v) 1

theorem f1Upsert_zset_exact (st : F1Cluster) (node pk : Nat) (v : Int) :
    tblToZSet (f1Upsert st node pk v).tbl =
    zAdd (tblToZSet st.tbl) (f1UpsertZDelta st.tbl pk v) := by
  funext kv
  rcases kv with ⟨k, w⟩
  unfold tblToZSet f1Upsert f1UpsertZDelta rowUpdateDelta zAdd zSingle
  dsimp only
  cases Nat.decEq k pk with
  | isTrue h =>
    subst h
    cases hold : st.tbl k with
    | none =>
      cases decEq v w with
      | isTrue hvw =>
        subst hvw
        simp
      | isFalse hvw =>
        have hp : (k, w) ≠ (k, v) := fun heq => by injection heq with _ h2; exact hvw h2.symm
        simp [hvw, hp]
    | some oldV =>
      cases decEq v w with
      | isTrue hvw =>
        subst hvw
        cases decEq oldV v with
        | isTrue hov => subst hov; simp
        | isFalse hov =>
          have hp : (k, v) ≠ (k, oldV) := fun heq => by injection heq with _ h2; exact hov h2.symm
          simp [hov, hp]
      | isFalse hvw =>
        have hp1 : (k, w) ≠ (k, v) := fun heq => by injection heq with _ h2; exact hvw h2.symm
        cases decEq oldV w with
        | isTrue hov => subst hov; simp [hvw, hp1]
        | isFalse hov =>
          have hp2 : (k, w) ≠ (k, oldV) := fun heq => by injection heq with _ h2; exact hov h2.symm
          simp [hvw, hov, hp1, hp2]
  | isFalse hne =>
    cases hold : st.tbl pk with
    | none =>
      have hp : (k, w) ≠ (pk, v) := fun heq => by injection heq with h1; exact hne h1
      simp [hp]
    | some oldV =>
      have hp1 : (k, w) ≠ (pk, v) := fun heq => by injection heq with h1; exact hne h1
      have hp2 : (k, w) ≠ (pk, oldV) := fun heq => by injection heq with h1; exact hne h1
      simp [hp1, hp2]

/-! ## 5. Constructive Negative Controls (6 Concrete Counterexample Theorems) -/

namespace Controls

-- Control 1 (Single-Step Schema Jump Corrupts Index):
-- Jumping directly `Absent -> Public` with concurrent node 0 (`absent`) and node 1 (`pub`):
-- node 1 inserts `(pk=1, v=42)`, then node 0 deletes `pk=1` without cleaning `idx`.
-- Result: orphan index entry `idx 42 1 = true` while `tbl 1 = none`, and a dangling phantom read!
def jumpInit : F1Cluster where
  tbl := fun _ => none
  idx := fun _ _ => false
  nodeStage := fun n => match n with | 0 => .absent | _ => .pub
  backfilled := true

def jumpAfterInsert : F1Cluster := f1Upsert jumpInit 1 1 42
def jumpAfterDelete : F1Cluster := f1Delete jumpAfterInsert 0 1

theorem single_step_jump_corrupts :
    jumpAfterDelete.tbl 1 = none ∧
    jumpAfterDelete.idx 42 1 = true ∧
    f1Read jumpAfterDelete 1 42 1 = true ∧
    ¬ TwoVersionLease jumpAfterDelete.nodeStage ∧
    ¬ NoOrphanWrite jumpAfterDelete ∧
    ¬ IndexConsistent jumpAfterDelete ∧
    ¬ NoDanglingRead jumpAfterDelete := by
  have htbl : jumpAfterDelete.tbl 1 = none := by decide
  have hidx : jumpAfterDelete.idx 42 1 = true := by decide
  have hread : f1Read jumpAfterDelete 1 42 1 = true := by decide
  refine ⟨htbl, hidx, hread, ?_, ?_, ?_, ?_⟩
  · intro hL
    have hd := hL 0 1
    have h3 : stageDist (jumpAfterDelete.nodeStage 0) (jumpAfterDelete.nodeStage 1) = 3 := by decide
    rw [h3] at hd
    omega
  · intro hno
    have hc := hno 1 42 hidx
    rw [htbl] at hc
    cases hc
  · intro hcons
    have hc := (hcons 1 42).mp hidx
    rw [htbl] at hc
    cases hc
  · intro hnd
    have hc := (hnd 1 42 1).mp hread
    rw [htbl] at hc
    cases hc

-- Control 2 (3-Version Lease Violation Corrupts State):
-- Having `DeleteOnly` (node 0), `WriteOnly` (node 1), and `Public` (node 2) active
-- simultaneously (starting from a 100% consistent empty state!) allows node 0 (`deleteOnly`)
-- to insert `(pk=7, v=100)` without updating `idx`, causing node 2 (`pub`) to miss a live row!
def threeVerInit : F1Cluster where
  tbl := fun _ => none
  idx := fun _ _ => false
  nodeStage := fun n => match n with | 0 => .deleteOnly | 1 => .writeOnly | _ => .pub
  backfilled := true

def threeVerAfterInsert : F1Cluster := f1Upsert threeVerInit 0 7 100

theorem three_version_lease_violation_corrupts :
    IndexConsistent threeVerInit ∧
    threeVerAfterInsert.tbl 7 = some 100 ∧
    threeVerAfterInsert.idx 100 7 = false ∧
    f1Read threeVerAfterInsert 2 100 7 = false ∧
    ¬ TwoVersionLease threeVerAfterInsert.nodeStage ∧
    ¬ IndexConsistent threeVerAfterInsert ∧
    ¬ NoDanglingRead threeVerAfterInsert := by
  have hInitCons : IndexConsistent threeVerInit := by
    intro pk v
    constructor <;> intro hc <;> cases hc
  have htbl : threeVerAfterInsert.tbl 7 = some 100 := by decide
  have hidx : threeVerAfterInsert.idx 100 7 = false := by decide
  have hread : f1Read threeVerAfterInsert 2 100 7 = false := by decide
  refine ⟨hInitCons, htbl, hidx, hread, ?_, ?_, ?_⟩
  · intro hL
    have hd := hL 0 2
    have h2 : stageDist (threeVerAfterInsert.nodeStage 0) (threeVerAfterInsert.nodeStage 2) = 2 := by
      decide
    rw [h2] at hd
    omega
  · intro hcons
    have htrue := (hcons 7 100).mpr htbl
    rw [hidx] at htrue
    cases htrue
  · intro hnd
    have htrue := (hnd 2 100 7).mpr htbl
    rw [hread] at htrue
    cases htrue

-- Control 3 (Lossy Projection Violates GetPut):
-- Dropping field `k` on `get` and ignoring `s` on `put` destroys the hidden field and fails `GetPut`!
def naiveLossyProjectLens (k : FieldId) : Lens CanonRec (AbsentField k) where
  get := fun s => ⟨canonDel s k, canonGet_del_same s k⟩
  put := fun v _ => v.record

def recWithHidden : CanonRec := canonOfList [(0, 10), (1, 99)]

theorem lossy_projection_violates_getput :
    (naiveLossyProjectLens 1).put ((naiveLossyProjectLens 1).get recWithHidden) recWithHidden ≠
      recWithHidden ∧
    ¬ LensGetPut (naiveLossyProjectLens 1) := by
  have hne :
      (naiveLossyProjectLens 1).put ((naiveLossyProjectLens 1).get recWithHidden) recWithHidden ≠
        recWithHidden := by
    intro heq
    have hg := congrArg (fun r => canonGet r 1) heq
    dsimp only at hg
    have hL : canonGet ((naiveLossyProjectLens 1).put ((naiveLossyProjectLens 1).get recWithHidden) recWithHidden) 1 = none := by
      decide
    have hR : canonGet recWithHidden 1 = some 99 := by decide
    rw [hL, hR] at hg
    cases hg
  exact ⟨hne, fun hgp => hne (hgp recWithHidden)⟩

-- Control 4 (Non-Bijective Rename Collision Violates Both PutGet and GetPut):
-- Naive rename `a -> b` without disjointness precondition overwrites pre-existing field `b`,
-- violating BOTH `GetPut` and `PutGet` on concrete colliding record `[(0, 10), (1, 20)]`!
def naiveRenameLens (a b : FieldId) : Lens CanonRec CanonRec where
  get := moveFieldRaw a b
  put := fun v _ => moveFieldRaw b a v

def collidingRec : CanonRec := canonOfList [(0, 10), (1, 20)]

theorem nonbijective_rename_collision_violates_laws :
    (naiveRenameLens 0 1).put ((naiveRenameLens 0 1).get collidingRec) collidingRec ≠ collidingRec ∧
    (naiveRenameLens 0 1).get ((naiveRenameLens 0 1).put collidingRec collidingRec) ≠ collidingRec ∧
    ¬ LensGetPut (naiveRenameLens 0 1) ∧
    ¬ LensPutGet (naiveRenameLens 0 1) := by
  have hgp_ne :
      (naiveRenameLens 0 1).put ((naiveRenameLens 0 1).get collidingRec) collidingRec ≠ collidingRec := by
    intro heq
    have hg := congrArg (fun r => canonGet r 1) heq
    dsimp only at hg
    have hL : canonGet ((naiveRenameLens 0 1).put ((naiveRenameLens 0 1).get collidingRec) collidingRec) 1 = none := by
      decide
    have hR : canonGet collidingRec 1 = some 20 := by decide
    rw [hL, hR] at hg
    cases hg
  have hpg_ne :
      (naiveRenameLens 0 1).get ((naiveRenameLens 0 1).put collidingRec collidingRec) ≠ collidingRec := by
    intro heq
    have hg := congrArg (fun r => canonGet r 0) heq
    dsimp only at hg
    have hL : canonGet ((naiveRenameLens 0 1).get ((naiveRenameLens 0 1).put collidingRec collidingRec)) 0 = none := by
      decide
    have hR : canonGet collidingRec 0 = some 10 := by decide
    rw [hL, hR] at hg
    cases hg
  exact ⟨hgp_ne, hpg_ne, fun hgp => hgp_ne (hgp collidingRec), fun hpg => hpg_ne (hpg collidingRec collidingRec)⟩

-- Control 5 (Unlifted Z-Set Retraction Leak):
-- Applying a schema-V2 retraction directly to a schema-V1 Z-set without translating keys
-- through the lens leaves a phantom ghost entry (`+1`) under `rV1` and a negative entry (`-1`)
-- under `rV2`, whereas translating through `unliftLensZSet` / `liftLensZSet` cancels to `zZero`!
def rV1 : CanonRec := canonOfList [(0, 42)]
def rV2 : CanonRec := canonOfList [(1, 42)]
def stateV1 : ZSet CanonRec := zSingle rV1 1
def retractV2 : ZSet CanonRec := zSingle rV2 (-1)

theorem untranslated_retraction_leaks :
    (zAdd stateV1 retractV2) rV1 = 1 ∧
    (zAdd stateV1 retractV2) rV2 = -1 ∧
    zAdd stateV1 retractV2 ≠ zZero ∧
    zAdd stateV1 (unliftLensZSet (swapFieldBij 0 1) retractV2) = zZero ∧
    zAdd (liftLensZSet (swapFieldBij 0 1) stateV1) retractV2 = zZero := by
  have hghost : (zAdd stateV1 retractV2) rV1 = 1 := by decide
  have hneg : (zAdd stateV1 retractV2) rV2 = -1 := by decide
  have hneZero : zAdd stateV1 retractV2 ≠ zZero := by
    intro heq
    have h0 := congrFun heq rV1
    rw [hghost] at h0
    cases h0
  have hfwd : (swapFieldBij 0 1).fwd rV1 = rV2 := by decide
  have hbwd : (swapFieldBij 0 1).bwd rV2 = rV1 := by decide
  have hUnlift : zAdd stateV1 (unliftLensZSet (swapFieldBij 0 1) retractV2) = zZero := by
    have h1 : unliftLensZSet (swapFieldBij 0 1) retractV2 = zSingle rV1 (-1) := by
      have hsym := liftLensZSet_single (bijSymm (swapFieldBij 0 1)) rV2 (-1)
      change liftLensZSet (bijSymm (swapFieldBij 0 1)) (zSingle rV2 (-1)) = zSingle rV1 (-1)
      rw [hsym]
      exact congrArg (fun r => zSingle r (-1)) hbwd
    rw [h1]
    funext x
    unfold stateV1 zAdd zSingle zZero
    match decEq x rV1 with
    | isTrue h => simp [h]
    | isFalse h => simp [h]
  have hLift : zAdd (liftLensZSet (swapFieldBij 0 1) stateV1) retractV2 = zZero := by
    have h1 : liftLensZSet (swapFieldBij 0 1) stateV1 = zSingle rV2 1 := by
      unfold stateV1
      rw [liftLensZSet_single, hfwd]
    rw [h1]
    funext x
    unfold retractV2 zAdd zSingle zZero
    match decEq x rV2 with
    | isTrue h => simp [h]
    | isFalse h => simp [h]
  exact ⟨hghost, hneg, hneZero, hUnlift, hLift⟩

-- Control 6 (Skipping Backfill Before `WriteOnly -> Public` Corrupts Public Reads):
-- Even when `TwoVersionLease` holds (only `writeOnly` and `pub` nodes exist!),
-- skipping `f1Backfill` before moving node 0 to `.pub` causes a pre-existing row `(pk=5, v=77)`
-- to be invisible to `.pub` index reads!
def skippedBackfillCluster : F1Cluster where
  tbl := fun pk => match Nat.decEq pk 5 with | isTrue _ => some 77 | isFalse _ => none
  idx := fun _ _ => false
  nodeStage := fun n => match n with | 0 => .pub | _ => .writeOnly
  backfilled := false

theorem skip_backfill_corrupts_public_read :
    TwoVersionLease skippedBackfillCluster.nodeStage ∧
    NoOrphanWrite skippedBackfillCluster ∧
    skippedBackfillCluster.tbl 5 = some 77 ∧
    f1Read skippedBackfillCluster 0 77 5 = false ∧
    ¬ IndexConsistent skippedBackfillCluster ∧
    ¬ NoDanglingRead skippedBackfillCluster := by
  have hLease : TwoVersionLease skippedBackfillCluster.nodeStage := by
    intro n1 n2
    cases n1 <;> cases n2 <;> simp only [skippedBackfillCluster] <;> decide
  have hNoOrph : NoOrphanWrite skippedBackfillCluster := fun _ _ hc => by cases hc
  have htbl : skippedBackfillCluster.tbl 5 = some 77 := by decide
  have hread : f1Read skippedBackfillCluster 0 77 5 = false := by decide
  refine ⟨hLease, hNoOrph, htbl, hread, ?_, ?_⟩
  · intro hcons
    have htrue := (hcons 5 77).mpr htbl
    cases htrue
  · intro hnd
    have htrue := (hnd 0 77 5).mpr htbl
    rw [hread] at htrue
    cases htrue

end Controls

end Lion.KernelV2.SchemaEvolution

