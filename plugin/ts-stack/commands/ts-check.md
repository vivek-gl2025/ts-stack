---
description: Full TS-stack gate — rattle 5-gate verify for rattle projects (subset audit, Lean proofs, tsc, lake build, bun test + Lean oracle), then build
---
Run the "done" gate in the current project, following the `ts-stack` skill.

**Rattle project** (has `src/core/contracts.ts` and `proofs/`):
1. `bun ~/.claude/skills/ts-stack/scripts/rattle_verify.ts --project .` (PowerShell: `$env:USERPROFILE\.claude\...`).
   Use this copy, not the project's `scripts/rattle_verify.ts`: it has the citation fix. All 5 gates must say `[PASS]`.
2. Only then `bun run build` (proof-gated; strips runtime contract checks).
3. Desktop/mobile shells: the packaging step from the skill (`neu build --release` + sidecar assembly, or `cap sync`).

**Other projects:** `bunx tsc --noEmit` → `lake build` (if a lakefile; report any `sorry`/`admit`/`axiom` as not proved) → `bun test` → `bun run build` if present.

Then, if the change is visible in a browser, run the dev script in the preview and check the console.
Fix the first failure before moving on. Report each step as pass / fail / skipped, with the reason for any skip. $ARGUMENTS
