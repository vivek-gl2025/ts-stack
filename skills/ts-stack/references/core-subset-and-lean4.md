# Core TypeScript Subset & Lean 4 Proof Guide

## Contents
- [Rattle-to-TS+Lean 4 Translation Table](#rattle-to-tslean-4-translation-table)
- [Strict `src/core/` Subset Rules](#strict-srccore-subset-rules)
- [Contract Combinators & Termination Loops](#contract-combinators--termination-loops)
- [Lean 4 Proof Patterns (Zero Mathlib)](#lean-4-proof-patterns-zero-mathlib)
- [Differential JSON Oracle Pattern](#differential-json-oracle-pattern)
- [Avoiding Float Drift & Partial Operations](#avoiding-float-drift--partial-operations)

## Rattle-to-TS+Lean 4 Translation Table

| Rattle concept | TypeScript (`src/core/`) | Lean 4 (`proofs/`) | Enforcement gate |
| --- | --- | --- | --- |
| `requires { P }` | `Brand<T, "Requires:...">` input + `contract({ requires })` | `def fnRequires (...) : Prop` | Zod 4 witness + `rattle_verify.ts` |
| `ensures { Q }` | `contract({ ensures })` | `def fnEnsures (... out) : Prop` | Lean kernel `theorem` |
| `invariant { I }` | `loopWithInvariant({ invariant })` | `def StateInvariant (s) : Prop` | Lean theorem + SQLite `CHECK` |
| `decreases { m }` | `loopWithInvariant({ decreases })` | `termination_by m` | Lean termination checker |
| `#[total]` | No `throw`, `async`, `while`, `let` | Total `def` (no `partial`) | `rattle_verify.ts` + Lean kernel |
| Fallible return | `Result<T, E>` (`ok`/`err`) | `Except E T` | `tsc --strict` exhaustive match |
| Optional / index | `Option<T>` / `safeAt(xs, i)` | `Option T` | `noUncheckedIndexedAccess` |
| Verified zero-cost build | `__RATTLE_CONTRACTS__: "false"` | `lake build` (0 `sorry`) | `scripts/build.ts` gates `Bun.build` |

## Strict `src/core/` Subset Rules

Every file in `src/core/**/*.ts` (except `contracts.ts`) is audited by `rattle_verify.ts`:

- **Forbidden types/escapes:** `any`, type assertions (`as T`; `as const` is allowed), non-null assertions (`!`).
- **Forbidden imperative/impure constructs:** `class`, `let`, `throw`, `try`, `async`, `await`, `Math.random`, `Date.now`, `fetch`, `localStorage`, `document.*`, `window.*`, `bun:sqlite`.
- **Forbidden array mutations:** `.push()`, `.pop()`, `.shift()`, `.unshift()`, `.splice()`, `.sort()`, `.reverse()`. Use spread copies, `.map`, `.filter`, `.reduce`, `.toSorted()`, or `.toReversed()`.
- **Witness isolation:** `unsafeMintBrand` is banned in `src/core/`. Only `src/schemas/` may mint branded precondition witnesses after Zod 4 validation.
- **Mandatory Lean citation:** Every `export const` and `export function` in `src/core/` must cite a proven Lean theorem via JSDoc `/** @lean Namespace.theorem_name */` or `leanTheorem: "Namespace.theorem_name"` inside `contract({ ... })`.

## Contract Combinators & Termination Loops

Always define pure domain functions with `contract(...)` from `src/core/contracts.ts`:

```ts
/** @lean Ledger.transfer_sound */
export const applyTransfer = contract({
  name: "applyTransfer",
  leanTheorem: "Ledger.transfer_sound",
  requires: (state: AccountState, amount: PosInt) =>
    Number.isSafeInteger(state.fromBalance) &&
    Number.isSafeInteger(state.toBalance) &&
    Number.isSafeInteger(amount) &&
    state.fromBalance >= 0 &&
    state.toBalance >= 0 &&
    amount > 0,
  ensures: (result, state, amount) =>
    result.ok
      ? result.value.fromBalance >= 0 &&
        result.value.toBalance >= 0 &&
        result.value.fromBalance + result.value.toBalance ===
          state.fromBalance + state.toBalance
      : state.fromBalance < amount,
  fn: (state, amount) =>
    state.fromBalance < amount
      ? err("insufficientFunds")
      : ok({
          fromBalance: state.fromBalance - amount,
          toBalance: state.toBalance + amount,
        }),
});
```

Replace unbounded loops with `loopWithInvariant`:

```ts
/** @lean Ledger.sumDown_step */
export const sumDown = contract({
  name: "sumDown",
  leanTheorem: "Ledger.sumDown_step",
  requires: (n: NonNegInt) => Number.isSafeInteger(n) && n >= 0,
  ensures: (result, n) => result * 2 === n * (n + 1),
  fn: (n: NonNegInt) =>
    loopWithInvariant({
      name: "sumDownLoop",
      leanTheorem: "Ledger.sumDown_step",
      init: { remaining: n, acc: 0 },
      cond: (s) => s.remaining > 0,
      invariant: (s) => s.remaining >= 0 && s.acc >= 0,
      decreases: (s) => s.remaining,
      step: (s) => ({ remaining: s.remaining - 1, acc: s.acc + s.remaining }),
    }).acc,
});
```

## Lean 4 Proof Patterns (Zero Mathlib)

Keep `proofs/` dependency-free (no Mathlib) so `lake build` finishes in under 2 seconds and works offline:

- **Mirroring types:**
  - `readonly` TS interface -> `structure ... deriving Repr, DecidableEq`
  - TS discriminated union -> `inductive ... deriving Repr, DecidableEq`
  - `Result<T, E>` -> `Except E T`
  - `Option<T>` -> `Option T`
  - Safe integer quantities -> `Int` or `Nat`
- **Core tactics without Mathlib:**
  - `unfold fn fnEnsures StateInvariant at *` to expose definitions.
  - `split` for `if ... then ... else ...` branches.
  - `omega` for linear integer/Nat arithmetic inequalities, bounds, and conservation proofs.
  - `simp [fn]` for definitional reduction and structural equations.
  - `cases x` / `match` for inductive error unions.
  - `decide` for concrete decidable propositions.
- **Termination proofs:** Always attach `termination_by <measure>` to recursive functions in `Specs/`. Avoid `partial def` inside `Specs/` or `Proofs/` (use `partial` only in the `Oracle.lean` stdin loop).
- **Zero trust holes:** `sorry`, `admit`, and `axiom` are rejected by `rattle_verify.ts` Gate 2 even before `lake build` runs.

## Differential JSON Oracle Pattern

Proofs verify the Lean 4 model; the differential oracle proves the **TypeScript implementation behaves identically** to the Lean 4 model on real inputs:

1. Add a `[[lean_exe]] name = "oracle" root = "Oracle"` target to `proofs/lakefile.toml`.
2. In `proofs/Oracle.lean`, read space-delimited or JSON lines from `stdin`, evaluate the pure `Specs/` function, and write one compact JSON line per command to `stdout`.
3. In `tests/*.test.ts`, spawn `proofs/.lake/build/bin/oracle[.exe]` (falling back to `lake exe oracle`, or `lean --run Oracle.lean` if a local C linker is unavailable) via `Bun.spawnSync` and assert exact JSON equality with `src/core/`.

## Avoiding Float Drift & Partial Operations

- Represent currency, counts, timestamps, and ratios in **integers** (cents, basis points, epoch milliseconds) inside `src/core/` and `proofs/` so `Number.isSafeInteger` aligns with Lean's `Int`/`Nat`.
- Always check array bounds with `safeAt(items, index)` (returns `Option<T>`).
- Handle every discriminated union branch exhaustively using `assertNever(x)`.
