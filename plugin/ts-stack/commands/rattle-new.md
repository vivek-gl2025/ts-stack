---
description: Scaffold a new rattle-style verified TS project (Lean 4 proofs + oracle, contracts, Zod 4, SQLite, Mastra, Tailwind, Bun; shell html|neutralino|capacitor|server)
---
1. Ask for the folder and shell if not given in: $ARGUMENTS (default shell `html`).
2. `bun ~/.claude/skills/ts-stack/scripts/scaffold_rattle_app.ts <dir> --shell <shell>` — it writes files only, but overwrites any it finds, so use a new or empty folder.
3. In `<dir>`: check `proofs/lean-toolchain` names an installed toolchain (`~/.elan/toolchains`), `bun install`, then the full verify from `/ts-check`.
4. Report the 5 gates. Replace the sample Ledger domain with the user's domain following the rattle loop in the skill (Lean spec → proofs → Zod witnesses → contract core → shells → verify).
