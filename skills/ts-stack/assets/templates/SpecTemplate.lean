/-!
Rattle-TS Lean 4 Specification, Proof & Differential Oracle Template.
Compatible with Lean 4 (4.34.x) and Lake 5 with ZERO external dependencies
(no Mathlib required, so `lake build` finishes in seconds).

Rules:
- Zero `sorry`, zero `admit`, zero `axiom`.
- Every `export` in `src/core/*.ts` cites a `theorem` in `proofs/`.
- `Oracle.lean` (or `main` below) emits deterministic JSON lines so `bun test`
  can differentially verify the TypeScript core against the Lean 4 model.
-/

namespace RattleTemplate

structure AccountState where
  fromBalance : Int
  toBalance : Int
  deriving Repr, DecidableEq

/-- Mirrors the SQLite `CHECK` constraints and TS domain invariant. -/
def StateInvariant (s : AccountState) : Prop :=
  s.fromBalance ≥ 0 ∧ s.toBalance ≥ 0

inductive TransferError where
  | nonPositiveAmount
  | insufficientFunds
  deriving Repr, DecidableEq

/-- Precondition (`requires`) checked by Zod 4 at the boundary. -/
def transferRequires (s : AccountState) (amount : Int) : Prop :=
  StateInvariant s ∧ amount > 0

/-- Total reference implementation (`#[total]`). -/
def transfer (s : AccountState) (amount : Int) : Except TransferError AccountState :=
  if amount ≤ 0 then
    Except.error TransferError.nonPositiveAmount
  else if s.fromBalance < amount then
    Except.error TransferError.insufficientFunds
  else
    Except.ok {
      fromBalance := s.fromBalance - amount
      toBalance := s.toBalance + amount
    }

/-- Postcondition (`ensures`): balances stay non-negative and total supply is conserved. -/
def transferEnsures (s : AccountState) (amount : Int) (out : Except TransferError AccountState) : Prop :=
  match out with
  | Except.error TransferError.nonPositiveAmount => amount ≤ 0
  | Except.error TransferError.insufficientFunds => amount > 0 ∧ s.fromBalance < amount
  | Except.ok s' =>
      StateInvariant s' ∧
      s'.fromBalance + s'.toBalance = s.fromBalance + s.toBalance ∧
      s'.fromBalance = s.fromBalance - amount ∧
      s'.toBalance = s.toBalance + amount

/-- Machine-checked soundness theorem cited via `@lean RattleTemplate.transfer_sound`. -/
theorem transfer_sound (s : AccountState) (amount : Int) (hInv : StateInvariant s) :
    transferEnsures s amount (transfer s amount) := by
  unfold transfer transferEnsures StateInvariant at *
  by_cases h1 : amount ≤ 0
  · simp [h1]
  · by_cases h2 : s.fromBalance < amount
    · simp [h1, h2]
      omega
    · simp [h1, h2]
      omega

/-- Machine-checked invariant preservation theorem. -/
theorem transfer_preserves_invariant
    (s s' : AccountState) (amount : Int)
    (hInv : StateInvariant s)
    (hOk : transfer s amount = Except.ok s') :
    StateInvariant s' := by
  have h := transfer_sound s amount hInv
  rw [hOk] at h
  exact h.1

/-- Total bounded summation mirroring `loopWithInvariant` with `termination_by`. -/
def sumDown (n acc : Nat) : Nat :=
  match n with
  | 0 => acc
  | k + 1 => sumDown k (acc + (k + 1))
termination_by n

theorem sumDown_eq (n acc : Nat) : 2 * sumDown n acc = 2 * acc + n * (n + 1) := by
  induction n generalizing acc with
  | zero => simp [sumDown]
  | succ k ih =>
    simp only [sumDown]
    have h := ih (acc + (k + 1))
    simp only [Nat.mul_add, Nat.add_mul, Nat.mul_one, Nat.one_mul] at h ⊢
    omega

/-- Formats a `transfer` result as compact JSON for differential oracle checks. -/
def transferToJson (s : AccountState) (amount : Int) : String :=
  match transfer s amount with
  | Except.ok s' =>
      "{\"ok\":true,\"fromBalance\":" ++ toString s'.fromBalance ++
      ",\"toBalance\":" ++ toString s'.toBalance ++ "}"
  | Except.error TransferError.nonPositiveAmount =>
      "{\"ok\":false,\"error\":\"nonPositiveAmount\"}"
  | Except.error TransferError.insufficientFunds =>
      "{\"ok\":false,\"error\":\"insufficientFunds\"}"

end RattleTemplate
