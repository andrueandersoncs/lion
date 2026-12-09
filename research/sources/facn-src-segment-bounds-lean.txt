/-
  Truncated Block Bounds & Escaped Composite Keys (`packages/fatedb/src/storage/segment.ts`).

  Models UTF-16 strings as lists of `Nat` bounded by `MAX_CHAR = 0xFFFF` with lexicographic order.
  Mechanizes the exact invariants behind `loBound`, the fixed `hiBound` (`charCodeAt(N) == 0xFFFF`),
  `escapeValue`, and `blockMayHold` — including the monotonicity theorem whose violation in
  `key.slice(BOUND_CHARS).includes("\uffff")` caused silent block-skipping (Wave-4 Bug #21).
-/

namespace FateDB.SegmentBounds

/-- Maximum UTF-16 code unit (U+FFFF). -/
def MAX_CHAR : Nat := 65535

/-- Every code unit in a UTF-16 string is at most `MAX_CHAR`. -/
def ValidStr (s : List Nat) : Prop := ∀ c ∈ s, c ≤ MAX_CHAR

/-- Lexicographic strict order on `List Nat`. -/
def lexLt : List Nat → List Nat → Prop
  | [], [] => False
  | [], _ :: _ => True
  | _ :: _, [] => False
  | a :: as, b :: bs => a < b ∨ (a = b ∧ lexLt as bs)

/-- Lexicographic weak order on `List Nat`. -/
def lexLe (a b : List Nat) : Prop := a = b ∨ lexLt a b

theorem lexLt_irrefl (a : List Nat) : ¬ lexLt a a := by
  induction a with
  | nil => simp [lexLt]
  | cons x xs ih =>
    intro h
    rcases h with hLt | ⟨_, hRest⟩
    · exact Nat.lt_irrefl x hLt
    · exact ih hRest

theorem lexLt_trans {a b c : List Nat} (h1 : lexLt a b) (h2 : lexLt b c) : lexLt a c := by
  induction a generalizing b c with
  | nil =>
    cases b with
    | nil => cases h1
    | cons _ _ =>
      cases c with
      | nil => cases h2
      | cons _ _ => trivial
  | cons x xs ih =>
    cases b with
    | nil => cases h1
    | cons y ys =>
      cases c with
      | nil => cases h2
      | cons z zs =>
        rcases h1 with hxy | ⟨rfl, hxs⟩
        · rcases h2 with hyz | ⟨rfl, _⟩
          · exact Or.inl (Nat.lt_trans hxy hyz)
          · exact Or.inl hxy
        · rcases h2 with hyz | ⟨rfl, hys⟩
          · exact Or.inl hyz
          · exact Or.inr ⟨rfl, ih hxs hys⟩

theorem lexLe_refl (a : List Nat) : lexLe a a := Or.inl rfl

theorem lexLe_trans {a b c : List Nat} (h1 : lexLe a b) (h2 : lexLe b c) : lexLe a c := by
  rcases h1 with rfl | h1
  · exact h2
  · rcases h2 with rfl | h2
    · exact Or.inr h1
    · exact Or.inr (lexLt_trans h1 h2)

/-- A prefix is always `≤` any string starting with it. -/
theorem prefix_lexLe (p s : List Nat) : lexLe p (p ++ s) := by
  induction p with
  | nil =>
    cases s with
    | nil => exact Or.inl rfl
    | cons _ _ => exact Or.inr trivial
  | cons x xs ih =>
    rcases ih with hEq | hLt
    · exact Or.inl (congrArg (x :: ·) hEq)
    · exact Or.inr (Or.inr ⟨rfl, hLt⟩)

/-- Truncated lower bound: `loBound n k = k.take n`. -/
def loBound (n : Nat) (k : List Nat) : List Nat := k.take n

/--
  Truncated upper bound matching the fixed `hiBound` in `storage/segment.ts`:
  if `k.length ≤ n` or `k[n] = MAX_CHAR`, keep `k` whole; otherwise `k.take n ++ [MAX_CHAR]`.
-/
def hiBound (n : Nat) (k : List Nat) : List Nat :=
  match k[n]? with
  | none => k
  | some c => if c = MAX_CHAR then k else k.take n ++ [MAX_CHAR]

/-- `loBound n k ≤ k` for every `k`. -/
theorem loBound_le (n : Nat) (k : List Nat) : lexLe (loBound n k) k := by
  have hSplit : k.take n ++ k.drop n = k := List.take_append_drop n k
  unfold loBound
  conv => rhs; rw [← hSplit]
  exact prefix_lexLe (k.take n) (k.drop n)

/-- `take n` is monotone under `lexLe`. -/
theorem take_mono (n : Nat) {a b : List Nat} (h : lexLe a b) : lexLe (a.take n) (b.take n) := by
  induction n generalizing a b with
  | zero => exact lexLe_refl []
  | succ m ih =>
    cases a with
    | nil =>
      cases b with
      | nil => exact lexLe_refl []
      | cons _ _ => exact Or.inr trivial
    | cons x xs =>
      cases b with
      | nil =>
        rcases h with hEq | hLt
        · cases hEq
        · cases hLt
      | cons y ys =>
        rcases h with hEq | hLt
        · injection hEq with hxy hxs; subst hxy; subst hxs; exact lexLe_refl _
        · rcases hLt with hxy | ⟨rfl, hxs⟩
          · exact Or.inr (Or.inl hxy)
          · rcases ih (Or.inr hxs) with hEq | hSub
            · exact Or.inl (congrArg (x :: ·) hEq)
            · exact Or.inr (Or.inr ⟨rfl, hSub⟩)

/-- **Theorem 2a (`loBound` monotonicity):** `k1 ≤ k2 → loBound n k1 ≤ loBound n k2`. -/
theorem loBound_mono (n : Nat) {a b : List Nat} (h : lexLe a b) : lexLe (loBound n a) (loBound n b) :=
  take_mono n h

/-- Helper: comparing `p ++ (c2 :: rest)` with `p ++ [c1]` when `c2 < c1`. -/
theorem append_lt_of_head_lt (p : List Nat) {c1 c2 : Nat} (rest : List Nat) (h : c2 < c1) :
    lexLt (p ++ c2 :: rest) (p ++ [c1]) := by
  induction p with
  | nil => exact Or.inl h
  | cons x xs ih => exact Or.inr ⟨rfl, ih⟩

/-- **Theorem 2b (`hiBound` upper bound):** `k ≤ hiBound n k` for every valid UTF-16 string `k`. -/
theorem hiBound_ge (n : Nat) (k : List Nat) (hValid : ValidStr k) : lexLe k (hiBound n k) := by
  unfold hiBound
  by_cases hLen : k.length ≤ n
  · rw [List.getElem?_eq_none hLen]; exact lexLe_refl k
  · have hLtLen : n < k.length := Nat.lt_of_not_le hLen
    rw [List.getElem?_eq_getElem hLtLen]
    by_cases hMax : k[n] = MAX_CHAR
    · simp only [hMax, ↓reduceIte]; exact lexLe_refl k
    · simp only [hMax, ↓reduceIte]
      have hDrop : k.drop n = k[n] :: k.drop (n + 1) := List.drop_eq_getElem_cons hLtLen
      have hLeMax : k[n] ≤ MAX_CHAR := hValid k[n] (List.getElem_mem hLtLen)
      have hLtMax : k[n] < MAX_CHAR := Nat.lt_of_le_of_ne hLeMax hMax
      have hSplit : k = k.take n ++ k[n] :: k.drop (n + 1) := by
        rw [← hDrop, List.take_append_drop]
      conv => lhs; rw [hSplit]
      exact Or.inr (append_lt_of_head_lt (k.take n) (k.drop (n + 1)) hLtMax)

/-- Helper: `lexLe (a.take n) (hiBound n a)`. -/
theorem take_le_hiBound (n : Nat) (a : List Nat) (hValid : ValidStr a) : lexLe (a.take n) (hiBound n a) :=
  lexLe_trans (loBound_le n a) (hiBound_ge n a hValid)

/-- Helper: `hiBound n a` always starts with `a.take n`. -/
theorem hiBound_starts_with_take (n : Nat) (a : List Nat) : ∃ s, hiBound n a = a.take n ++ s := by
  unfold hiBound
  cases a[n]? with
  | none => exact ⟨a.drop n, (List.take_append_drop n a).symm⟩
  | some c =>
    by_cases hMax : c = MAX_CHAR
    · simp only [hMax, ↓reduceIte]; exact ⟨a.drop n, (List.take_append_drop n a).symm⟩
    · simp only [hMax, ↓reduceIte]; exact ⟨[MAX_CHAR], rfl⟩

/-- Helper: if `p` is a strict prefix of `q` (`r ≠ []`), then `p < p ++ r`. -/
theorem strict_prefix_lexLt (p r : List Nat) (hNe : r ≠ []) : lexLt p (p ++ r) := by
  induction p with
  | nil =>
    cases r with
    | nil => exact absurd rfl hNe
    | cons _ _ => trivial
  | cons x xs ih => exact Or.inr ⟨rfl, ih⟩

/-- Helper: if `p1 < p2` and `p2.length ≤ p1.length`, then `p1 ++ s1 < p2 ++ s2`. -/
theorem append_lexLt_of_ge_len {p1 p2 : List Nat} (s1 s2 : List Nat)
    (hLt : lexLt p1 p2) (hLen : p2.length ≤ p1.length) :
    lexLt (p1 ++ s1) (p2 ++ s2) := by
  induction p1 generalizing p2 with
  | nil =>
    cases p2 with
    | nil => cases hLt
    | cons _ _ => simp at hLen
  | cons x xs ih =>
    cases p2 with
    | nil => cases hLt
    | cons y ys =>
      simp only [List.length_cons, Nat.add_le_add_iff_right] at hLen
      rcases hLt with hxy | ⟨rfl, hxs⟩
      · exact Or.inl hxy
      · exact Or.inr ⟨rfl, ih hxs hLen⟩

/-- Helper: `lexLt (a.take n) (b.take n)` implies `lexLt (hiBound n a) (hiBound n b)` when valid. -/
theorem hiBound_lt_of_take_lt (n : Nat) {a b : List Nat}
    (hVb : ValidStr b) (hTakeLt : lexLt (a.take n) (b.take n)) :
    lexLt (hiBound n a) (hiBound n b) := by
  by_cases hLenA : a.length ≤ n
  · have hTakeA : a.take n = a := List.take_of_length_le hLenA
    have hHiA : hiBound n a = a := by unfold hiBound; rw [List.getElem?_eq_none hLenA]
    rw [hHiA, ← hTakeA]
    rcases take_le_hiBound n b hVb with hEq | hLt
    · rw [← hEq]; exact hTakeLt
    · exact lexLt_trans hTakeLt hLt
  · have hGtA : n < a.length := Nat.lt_of_not_le hLenA
    have hLenTakeA : (a.take n).length = n := List.length_take_of_le (Nat.le_of_lt hGtA)
    have hLenTakeBLe : (b.take n).length ≤ (a.take n).length := by
      rw [hLenTakeA]; exact List.length_take_le n b
    rcases hiBound_starts_with_take n a with ⟨sa, hEqA⟩
    rcases hiBound_starts_with_take n b with ⟨sb, hEqB⟩
    rw [hEqA, hEqB]
    exact append_lexLt_of_ge_len sa sb hTakeLt hLenTakeBLe

/--
  **Main Theorem 2c (`hiBound` Monotonicity — Wave-4 Bug #21 Fix):**
  For ALL valid UTF-16 strings `a ≤ b`, `hiBound n a ≤ hiBound n b`.
  This guarantees `blocksFor` binary search never skips a matching block!
-/
theorem hiBound_mono (n : Nat) {a b : List Nat}
    (hVb : ValidStr b) (h : lexLe a b) :
    lexLe (hiBound n a) (hiBound n b) := by
  rcases take_mono n h with hTakeEq | hTakeLt
  · -- Same `n`-character prefix: `a.take n = b.take n`.
    by_cases hLenA : a.length ≤ n
    · have hHiA : hiBound n a = a := by unfold hiBound; rw [List.getElem?_eq_none hLenA]
      rw [hHiA]
      exact lexLe_trans h (hiBound_ge n b hVb)
    · have hGtA : n < a.length := Nat.lt_of_not_le hLenA
      have hGtB : n < b.length := by
        by_cases hLeB : b.length ≤ n
        · exfalso
          have hBIsTake : b = a.take n := by rw [← List.take_of_length_le hLeB, hTakeEq]
          have hDropNe : a.drop n ≠ [] := by
            intro hNil
            have hL : (a.drop n).length = a.length - n := List.length_drop
            rw [hNil] at hL; simp at hL; omega
          have hBltA : lexLt b a := by
            rw [hBIsTake]
            conv => rhs; rw [← List.take_append_drop n a]
            exact strict_prefix_lexLt (a.take n) (a.drop n) hDropNe
          rcases h with rfl | hAltB
          · exact lexLt_irrefl _ hBltA
          · exact lexLt_irrefl a (lexLt_trans hAltB hBltA)
        · exact Nat.lt_of_not_le hLeB
      -- Both `a` and `b` have length `> n` and share the first `n` characters, so `a[n] ≤ b[n]`.
      have hAnLeBn : a[n] ≤ b[n] := by
        have hSplitA := List.take_append_drop n a
        have hSplitB := List.take_append_drop n b
        have hDropA : a.drop n = a[n] :: a.drop (n + 1) := List.drop_eq_getElem_cons hGtA
        have hDropB : b.drop n = b[n] :: b.drop (n + 1) := List.drop_eq_getElem_cons hGtB
        rw [← hSplitA, ← hSplitB, hTakeEq, hDropA, hDropB] at h
        have hTailLe : ∀ (p x y : List Nat), lexLe (p ++ x) (p ++ y) → lexLe x y := by
          intro p x y hp
          induction p with
          | nil => exact hp
          | cons c cs ihp =>
            rcases hp with hEq | hLt
            · injection hEq with _ hRest; exact ihp (Or.inl hRest)
            · rcases hLt with hC | ⟨_, hRest⟩
              · exact absurd hC (Nat.lt_irrefl c)
              · exact ihp (Or.inr hRest)
        have hDrops := hTailLe (b.take n) _ _ h
        rcases hDrops with hEq | hLt
        · injection hEq with hHead; exact Nat.le_of_eq hHead
        · rcases hLt with hHeadLt | ⟨hHeadEq, _⟩
          · exact Nat.le_of_lt hHeadLt
          · exact Nat.le_of_eq hHeadEq
      unfold hiBound
      rw [List.getElem?_eq_getElem hGtA, List.getElem?_eq_getElem hGtB]
      by_cases hAmax : a[n] = MAX_CHAR
      · have hBLeMax : b[n] ≤ MAX_CHAR := hVb b[n] (List.getElem_mem hGtB)
        have hBmax : b[n] = MAX_CHAR := by omega
        simp only [hAmax, hBmax, ↓reduceIte]; exact h
      · simp only [hAmax, ↓reduceIte]
        by_cases hBmax : b[n] = MAX_CHAR
        · simp only [hBmax, ↓reduceIte]
          have hSplitB : b = a.take n ++ [MAX_CHAR] ++ b.drop (n + 1) := by
            rw [hTakeEq, List.append_assoc, List.singleton_append, ← hBmax,
                ← List.drop_eq_getElem_cons hGtB, List.take_append_drop]
          conv => rhs; rw [hSplitB]
          exact prefix_lexLe (a.take n ++ [MAX_CHAR]) (b.drop (n + 1))
        · simp only [hBmax, ↓reduceIte, hTakeEq]
          exact lexLe_refl _
  · exact Or.inr (hiBound_lt_of_take_lt n hVb hTakeLt)

/--
  `escapeValue` matching `storage/segment.ts`:
  maps `0 ↦ [1, 1]`, `1 ↦ [1, 2]`, and `c ≥ 2 ↦ [c]`.
-/
def escapeChar (c : Nat) : List Nat :=
  if c = 0 then [1, 1]
  else if c = 1 then [1, 2]
  else [c]

def escapeValue : List Nat → List Nat
  | [] => []
  | c :: cs => escapeChar c ++ escapeValue cs

/-- **Theorem 2d:** Escaped values never contain the NUL (`0`) separator. -/
theorem escapeValue_no_nul (s : List Nat) : 0 ∉ escapeValue s := by
  induction s with
  | nil => simp [escapeValue]
  | cons c cs ih =>
    simp only [escapeValue, List.mem_append, not_or]
    refine ⟨?_, ih⟩
    unfold escapeChar
    by_cases h0 : c = 0
    · simp [h0]
    · by_cases h1 : c = 1
      · simp [h1]
      · simp [h0, h1]; omega

/-- **Theorem 2e (`escapeValue` strictly preserves lexicographic order):** `a < b → escapeValue a < escapeValue b`. -/
theorem escapeValue_strict_mono {a b : List Nat} (h : lexLt a b) :
    lexLt (escapeValue a) (escapeValue b) := by
  induction a generalizing b with
  | nil =>
    cases b with
    | nil => cases h
    | cons y ys =>
      simp only [escapeValue]
      unfold escapeChar
      by_cases h0 : y = 0
      · simp [h0, lexLt]
      · by_cases h1 : y = 1
        · simp [h1, lexLt]
        · simp [h0, h1, lexLt]
  | cons x xs ih =>
    cases b with
    | nil => cases h
    | cons y ys =>
      simp only [escapeValue]
      rcases h with hxy | ⟨rfl, hxs⟩
      · unfold escapeChar
        by_cases hx0 : x = 0
        · subst hx0
          have hyPos : y ≠ 0 := by omega
          by_cases hy1 : y = 1
          · subst hy1; simp [lexLt]
          · simp [hyPos, hy1, lexLt]; omega
        · by_cases hx1 : x = 1
          · subst hx1
            have hy0 : y ≠ 0 := by omega
            have hy1 : y ≠ 1 := by omega
            simp [hy0, hy1, lexLt]; omega
          · have hy0 : y ≠ 0 := by omega
            have hy1 : y ≠ 1 := by omega
            simp [hx0, hx1, hy0, hy1, lexLt]; exact Or.inl hxy
      · have hPre : ∀ (p u v : List Nat), lexLt u v → lexLt (p ++ u) (p ++ v) := by
          intro p u v huv
          induction p with
          | nil => exact huv
          | cons c cs ihp => exact Or.inr ⟨rfl, ihp⟩
        exact hPre (escapeChar x) (escapeValue xs) (escapeValue ys) (ih hxs)

/-- **Corollary 2f (`escapeValue` is injective):** `escapeValue a = escapeValue b → a = b`. -/
theorem escapeValue_injective {a b : List Nat} (h : escapeValue a = escapeValue b) : a = b := by
  have hTri : ∀ (u v : List Nat), u = v ∨ lexLt u v ∨ lexLt v u := by
    intro u
    induction u with
    | nil =>
      intro v; cases v with
      | nil => exact Or.inl rfl
      | cons _ _ => exact Or.inr (Or.inl trivial)
    | cons x xs ih =>
      intro v; cases v with
      | nil => exact Or.inr (Or.inr trivial)
      | cons y ys =>
        rcases Nat.lt_trichotomy x y with hlt | rfl | hgt
        · exact Or.inr (Or.inl (Or.inl hlt))
        · rcases ih ys with rfl | hlt | hgt
          · exact Or.inl rfl
          · exact Or.inr (Or.inl (Or.inr ⟨rfl, hlt⟩))
          · exact Or.inr (Or.inr (Or.inr ⟨rfl, hgt⟩))
        · exact Or.inr (Or.inr (Or.inl hgt))
  rcases hTri a b with rfl | hlt | hgt
  · rfl
  · have hE := escapeValue_strict_mono hlt
    rw [h] at hE; exact absurd hE (lexLt_irrefl _)
  · have hE := escapeValue_strict_mono hgt
    rw [h] at hE; exact absurd hE (lexLt_irrefl _)

/-- `blockMayHold lo hi p`: whether `[lo, hi]` may hold a key starting with `p`. -/
def blockMayHold (lo hi p : List Nat) : Prop :=
  lexLe p hi ∧ (lexLe lo p ∨ ∃ rest, lo = p ++ rest)

/--
  **Main Theorem 2g (`blockMayHold` Soundness):**
  If a block `[lo, hi]` contains any key `k = p ++ suffix` (so `lo ≤ k ≤ hi`), then
  `blockMayHold lo hi p` holds!
-/
theorem blockMayHold_sound {lo hi p suffix : List Nat}
    (hLo : lexLe lo (p ++ suffix)) (hHi : lexLe (p ++ suffix) hi) :
    blockMayHold lo hi p := by
  refine ⟨lexLe_trans (prefix_lexLe p suffix) hHi, ?_⟩
  have hPrefixBetween : ∀ (p lo suffix : List Nat),
      lexLe lo (p ++ suffix) → lexLe lo p ∨ ∃ rest, lo = p ++ rest := by
    intro p
    induction p with
    | nil =>
      intro lo _ _
      exact Or.inr ⟨lo, rfl⟩
    | cons c cs ih =>
      intro lo suffix hLe
      cases lo with
      | nil => exact Or.inl (Or.inr trivial)
      | cons x xs =>
        rcases hLe with hEq | hLt
        · injection hEq with hcx hrest; subst hcx; subst hrest
          exact Or.inr ⟨suffix, rfl⟩
        · rcases hLt with hxc | ⟨rfl, hxs⟩
          · exact Or.inl (Or.inr (Or.inl hxc))
          · rcases ih xs suffix (Or.inr hxs) with hLe' | ⟨rest, rfl⟩
            · rcases hLe' with rfl | hLt'
              · exact Or.inl (Or.inl rfl)
              · exact Or.inl (Or.inr (Or.inr ⟨rfl, hLt'⟩))
            · exact Or.inr ⟨rest, rfl⟩
  exact hPrefixBetween p lo suffix hLo

end FateDB.SegmentBounds
