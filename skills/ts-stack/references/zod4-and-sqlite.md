# Zod 4 Boundary Witnesses & SQLite Invariants

## Contents
- [Why Zod 4 Acts as the `requires` Prover](#why-zod-4-acts-as-the-requires-prover)
- [Zod 4 API Rules (Breaking Changes vs Zod 3)](#zod-4-api-rules-breaking-changes-vs-zod-3)
- [Minting Branded Proof Witnesses](#minting-branded-proof-witnesses)
- [SQLite `STRICT` + `CHECK` Invariants](#sqlite-strict--check-invariants)
- [Runtime Adapter: `bun:sqlite` vs WASM SQLite](#runtime-adapter-bunsqlite-vs-wasm-sqlite)

## Why Zod 4 Acts as the `requires` Prover

In Rattle, a function's `requires` clause must be discharged before calling it. In TypeScript, untrusted data enters from DOM forms, JSON APIs, IPC bridges, and SQLite rows. Zod 4 schemas in `src/schemas/` parse raw `unknown` inputs at every trust boundary and mint branded proof witnesses (`Brand<T, "Requires:...">`) so unvalidated data cannot even typecheck as an argument to `src/core/`.

## Zod 4 API Rules (Breaking Changes vs Zod 3)

Always target `zod@^4.0.0` (import as `import * as z from "zod"` or `import * as z from "zod/mini"` for ~1.9 KB gzipped tree-shaken bundles).

| Task | Use Zod 4 | Do NOT use (Zod 3 legacy) |
| --- | --- | --- |
| Strict object (reject extra keys) | `z.strictObject({ ... })` | `z.object({ ... }).strict()` |
| Passthrough object | `z.looseObject({ ... })` | `z.object({ ... }).passthrough()` |
| String formats | `z.email()`, `z.uuid()`, `z.url()`, `z.iso.datetime()` | `z.string().email()`, `.uuid()` |
| Legacy non-RFC UUID | `z.guid()` | assuming `z.uuid()` accepts any hex |
| Safe integer | `z.int()` | `z.number().int()` (still works, prefer `z.int()`) |
| Custom error text/fn | `{ error: "..." }` or `{ error: (iss) => ... }` | `message`, `required_error`, `invalid_type_error`, `errorMap` |
| Reading error array | `err.issues` | `err.errors` |
| Formatting errors | `z.prettifyError(err)`, `z.flattenError(err)`, `z.treeifyError(err)` | `err.flatten()`, `err.format()` |
| Record schema | `z.record(z.string(), valueSchema)` (2 args required) | `z.record(valueSchema)` |
| Enum-keyed partial record | `z.partialRecord(MyEnum, valueSchema)` | `z.record(MyEnum, valueSchema)` |
| Recursive types | `z.interface(() => ({ ... }))` | clunky `z.lazy(...)` casts |
| JSON Schema export | `z.toJSONSchema(Schema, { io: "input" })` (needed with `.transform()` witnesses) | external `zod-to-json-schema` |
| Extracting TS type | `z.infer<typeof Schema>` | `ReturnType<typeof Schema.parse>` |

## Minting Branded Proof Witnesses

Keep `unsafeMintBrand` strictly inside `src/schemas/`:

```ts
import * as z from "zod";
import { unsafeMintBrand, type PosInt, type NonNegInt } from "../core/contracts.ts";

export const NonNegIntSchema = z
  .int({ error: "Expected a safe integer" })
  .min(0, { error: "Value must be >= 0" })
  .transform((n) => unsafeMintBrand<number, "Requires:NonNegInt">(n));

export const PosIntSchema = z
  .int({ error: "Expected a safe integer" })
  .min(1, { error: "Amount must be >= 1" })
  .transform((n) => unsafeMintBrand<number, "Requires:PosInt">(n));

export const TransferRequestSchema = z.strictObject({
  fromAccountId: z.uuid({ error: "Invalid account UUID" }),
  toAccountId: z.uuid({ error: "Invalid account UUID" }),
  amount: PosIntSchema,
});

export function parsePosInt(raw: unknown): PosInt {
  return PosIntSchema.parse(raw);
}

export function parseNonNegInt(raw: unknown): NonNegInt {
  return NonNegIntSchema.parse(raw);
}
```

Use `.check((ctx) => { ... })` when expressing cross-field invariants that map to multi-argument Lean `requires` predicates.

**Mastra wire schemas:** Keep Zod 4 schemas passed directly to Mastra `createTool` / `createStep` (`inputSchema` and `outputSchema`) **transform-free** so Mastra's native JSON Schema conversion for LLM tool calling never throws on `.transform()`. Mint `Brand<T, "Requires:...">` witnesses inside the tool or step `execute` function via `src/schemas/` helper parsers.

## SQLite `STRICT` + `CHECK` Invariants

Mirror every Lean `StateInvariant` as database-level constraints so corrupted writes fail inside SQLite itself, not just in application code:

1. Declare every table `STRICT` so SQLite rejects dynamic type mismatches (`"123"` in an `INTEGER` column).
2. Translate every Lean invariant inequality into a `CHECK (...)` clause:
   ```sql
   CREATE TABLE IF NOT EXISTS accounts (
     id TEXT PRIMARY KEY NOT NULL,
     owner_email TEXT NOT NULL,
     balance INTEGER NOT NULL CHECK (balance >= 0)
   ) STRICT;
   ```
3. Enable `PRAGMA foreign_keys = ON;` and `PRAGMA journal_mode = WAL;` immediately after opening the connection.
4. Track schema evolution via a numbered `schema_migrations` table (`version INTEGER PRIMARY KEY NOT NULL`) applied inside transactions.
5. Use **parameterized queries** (`?1`, `?2`) only—never string-interpolate SQL.
6. Wrap multi-row state transitions in `db.transaction(...).immediate()` so concurrent writers cannot break conservation theorems.
7. Re-hydrate every row read from SQLite through a Zod 4 `z.strictObject` schema in `src/schemas/` before passing it into `src/core/`.

## Runtime Adapter: `bun:sqlite` vs WASM SQLite

- **Bun server, CLI, and `bun test`:** Use built-in `bun:sqlite` directly (fastest, zero dependency, supports `STRICT`, `CHECK`, WAL, and `.immediate()` transactions).
- **Browser, NeutralinoJS, and Capacitor:** Keep SQL statements and migration arrays shared inside `src/storage/`, and swap only the driver behind a minimal interface (`exec`, `run`, `get`, `all`, `transaction`) backed by SQLite WASM (or Neutralino/Capacitor storage adapter when persisting to disk).
- **Rule:** Only `src/storage/` may touch SQLite. Never import `bun:sqlite` inside `src/core/` or `src/ui/`.
