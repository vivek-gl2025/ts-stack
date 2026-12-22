---
name: ts-stack
description: Rattle-style verified TypeScript stack — Lean 4 proofs + differential oracle, contract-wrapped pure core, Zod 4 boundary witnesses, SQLite STRICT/CHECK invariants, contract-guarded Mastra tools/workflows/agents, HTML + Tailwind CSS v4, Bun (runtime, bundler, test, bun:sqlite), NeutralinoJS (desktop) and Capacitor (mobile). Use for ANY coding task in this stack: new apps, features, fixes, reviews, AI agents, desktop/mobile packaging, Lean specs and proofs, proof-gated builds. Triggers on bun, tsconfig, .ts/.tsx, tailwind, zod, sqlite, mastra, agent, neutralino, capacitor, lean, lake, rattle, contract, proof.
---

# TS Stack (Rattle-TS)

Rattle-grade correctness on Vivek's stack: a **verified pure core inside a Zod-4-guarded shell**.
Adapted from the Gemini skill `~/.gemini/config/skills/rattle-ts-stack` (its scripts, templates and
references are copied here, with the fixes listed under "Known limits"). Ponytail still applies to the
shell code: smallest working diff, Bun built-ins before packages.

| Layer | Folder | What lives there |
|---|---|---|
| Lean 4 + Lake | `proofs/` | specs, `requires`/`ensures` soundness, invariant preservation, `termination_by`, `Oracle.lean` |
| Pure core | `src/core/` | total, immutable, exception-free functions in `contract(...)` / `loopWithInvariant(...)`, each citing `@lean` |
| Zod 4 | `src/schemas/` | strict boundary parsers that mint `Brand<T, "Requires:…">` witnesses |
| SQLite | `src/storage/` | `STRICT` tables, `CHECK`s mirroring Lean `StateInvariant`, numbered migrations, Zod row parsing |
| Mastra | `src/mastra/` | `createTool` / `createWorkflow` / bounded `Agent`, all delegating to the core |
| HTML + Tailwind | `src/ui/` | thin state-machine views, exhaustive `assertNever`, Zod-validated DOM events |
| Native | `src/native/bridge.ts` | Neutralino / Capacitor adapter with browser fallback |
| Bun | `scripts/`, `tests/` | `bun test` (unit + Lean oracle), proof-gated `scripts/build.ts`, optional `Bun.serve` |

## The six rules

1. **Every core export carries a contract and a Lean theorem.** `contract({ name, leanTheorem, requires, ensures, fn })`
   plus `/** @lean Namespace.theorem */` directly above it. Unbounded loops → `loopWithInvariant({ invariant, decreases, … })`.
2. **Strict pure subset in `src/core/`.** No `any`, `as T` (`as const` is fine), `!`, `class`, `let`, `throw`, `try`,
   `async`/`await`, `Math.random`, `Date.now`, `fetch`, DOM/storage/SQLite, mutating array methods, `unsafeMintBrand`.
   Use `Result`, `Option`, `safeAt`, `assertNever` from `contracts.ts`.
3. **Discharge `requires` with Zod 4 at every boundary** (DOM input, API bodies, IPC/bridge replies, SQLite rows,
   Mastra tool input): `z.strictObject`, `z.int()`, top-level formats, `{ error }`, `z.prettifyError`. Brands are minted
   only in `src/schemas/`.
4. **Mirror Lean invariants in SQLite:** `STRICT` + `CHECK (…)`, `foreign_keys = ON`, WAL, bound parameters,
   `db.transaction(…).immediate()` for multi-row changes.
5. **Isolate and contract-guard Mastra.** No `@mastra/*` in `src/core/` or `src/ui/`. Every tool/step has transform-free
   Zod `inputSchema` and `outputSchema`, delegates to `@lean` core functions, `requireApproval: true` on risky tools,
   `maxSteps` on agents, tests make no live LLM calls.
6. **Proof-gate every production build.** All 5 gates `[PASS]` before `bun run build` strips runtime contracts:
   (1) subset + citation + Mastra audit, (2) zero `sorry`/`admit`/`axiom` and every `@lean` resolves,
   (3) `tsc --noEmit`, (4) `lake build`, (5) `bun test` incl. the Lean-vs-TS oracle.

## The loop (every feature or change)

1. **Specify in Lean** — `proofs/Specs/*.lean`: structures, `StateInvariant`, `fnRequires`, total `fn`, `fnEnsures`.
   Keep `proofs/` Mathlib-free (fast builds).
2. **Prove** — `proofs/Proofs/*.lean`: soundness, invariant preservation, termination. No `sorry`/`admit`/`axiom`.
   Expose the spec in `proofs/Oracle.lean` for the differential test.
3. **Zod witnesses** — `src/schemas/`: parse untrusted input, mint brands matching `fnRequires`.
4. **Pure core** — `src/core/`: mirror the spec with `contract(...)`, cite the theorem with `@lean`.
5. **Shell** — storage, Mastra, UI, native bridge (details: `references/`).
6. **Verify** — `/ts-check` (full 5 gates). Then build, then run it: dev script in the browser preview, console clean,
   the changed interaction works, screenshot as proof. Desktop/mobile: package and launch.

Done = 5 gates pass + built + ran it. Say which of those you could not do.

## Tools

- **Per edit (automatic, plugin hook):** `tsc` for `.ts`, `lake env lean` for `.lean`, and in rattle projects the
  fast audit (Gates 1–2). ~8–9 s per edit, almost all `tsc`/`lean` (the audit is ~0.4 s). Errors come back to
  you — fix them before moving on.
- **`/ts-check`** — full verify with this skill's copy:
  `bun ~/.claude/skills/ts-stack/scripts/rattle_verify.ts --project .` (~1 min, mostly `lake build` + tests), then build.
- **`/rattle-new`** — `bun ~/.claude/skills/ts-stack/scripts/scaffold_rattle_app.ts <dir> --shell html|neutralino|capacitor|server`,
  then `bun install`. A fresh scaffold passes all 5 gates. It overwrites files, so use a new folder.
- Existing non-rattle projects: follow the rules for new code; adopt the layout when the user agrees.

## Known limits (tested 22 Dec 2026)

Mutation tests on a fresh scaffold: `let` in core, a missing citation, a citation to a non-existent theorem, `sorry`,
TS logic drifting from Lean (`<` → `<=`), and a Mastra tool without `inputSchema` were each caught by the right gate.
Fixed in this copy:
- An export without a citation could borrow a neighbour's `@lean` (12-line look-back) → now only its own comment block / contract counts.
- Neutralino shell config had no `injectGlobals` and no `cli` block, and the bridge looked for a global `Neutralino`
  that a bundled client never creates → fixed in the scaffold (detects `NL_TOKEN`).
Still true:
- A citation resolves if *any* theorem has the same short name, whatever its namespace.
- The production build skips contract checks at run time, but the `requires`/`ensures` functions and theorem names
  stay in the bundle (dead weight, not overhead).
- Gate 1 is regex-based: it can be fooled by unusual formatting; Gate 3 (`tsc`) and Gate 5 (oracle) are the real backstops.
- The project's own `scripts/rattle_verify.ts` is a snapshot from scaffold time; `/ts-check` uses this skill's copy.
- Not yet verified: that `detectRuntime()` returns `"neutralino"` inside the packaged window (the app builds, launches
  and closes cleanly; the bridge is still a logging stub — real native calls need `@neutralinojs/lib`).

## References (read when needed)

- `references/core-subset-and-lean4.md` — core subset, Lean proof tactics, oracle (writing `src/core/`, `proofs/`).
- `references/zod4-and-sqlite.md` — Zod 4 guardrails, witness minting, SQLite invariants.
- `references/mastra-verified-agents.md` — tools, workflows, bounded agents, helper placement, tests.
- `references/ui-bun-and-shells.md` — HTML + Tailwind UI, proof-gated `Bun.build`, Neutralino, Capacitor, `Bun.serve`.
- `references/stack-notes-verified.md` — hands-on notes tested here: Bun basics, Zod 4 gotchas, bun:sqlite, Tailwind v4,
  Neutralino (client bundling, `injectGlobals`, tsconfig, `neu build`), Capacitor, Lean toolchain pin, Mastra API and
  CLI under Bun (`bunx --bun`), **Mastra server as a Neutralino sidecar** (no `--compile`; stdin watchdog).
- `assets/templates/` — `contracts.ts` runtime, `SpecTemplate.lean`, `tsconfig.rattle.json`.

## Checks before "done"

- [ ] All 5 rattle gates `[PASS]` (or, outside rattle projects: `tsc`, `lake build` with no `sorry`, `bun test`)
- [ ] Every new core export: `contract(...)` + `@lean` theorem that exists and is proved
- [ ] Zod at every trust boundary; brands minted only in `src/schemas/`; SQL bound, invariants as `CHECK`s
- [ ] Mastra: shared Zod schemas, logic delegated to the core, `maxSteps`/`requireApproval` set, no LLM calls in tests
- [ ] App run and changed behaviour seen (browser preview screenshot; desktop/mobile launched if packaging)
- [ ] Proof-gated production build succeeds
- [ ] No secrets in code; config via `Bun.env`
