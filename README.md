# ts-stack

Rattle-style verified TypeScript stack for Claude Code: Lean 4 proofs with a differential oracle,
a contract-wrapped pure core, Zod 4 boundary witnesses, SQLite STRICT/CHECK invariants,
Mastra tools and workflows, HTML + Tailwind v4, Bun, NeutralinoJS and Capacitor.

Two parts that work together:

- **`skills/ts-stack/`** — the skill: rules, build sequence, reference notes, and the
  `rattle_verify.ts` (five-gate verifier) and `scaffold_rattle_app.ts` scripts.
- **`plugin/ts-stack/`** — the plugin: a hook that checks every edit (`tsc`, `lake env lean`, and
  the rattle fast audit), plus `/ts-check` (full verify) and `/rattle-new` (scaffold).

The plugin calls the skill's scripts from `~/.claude/skills/ts-stack/`, so install both.

## Install (Windows PowerShell)

```powershell
# 1. Skill
Copy-Item -Recurse .\skills\ts-stack "$env:USERPROFILE\.claude\skills\"

# 2. Plugin (into a local marketplace folder, then register it in Claude Code settings)
$m = "$env:USERPROFILE\.claude\plugins\marketplaces\local-desktop-app-uploads"
New-Item -ItemType Directory -Force $m | Out-Null
Copy-Item -Recurse .\plugin\ts-stack $m
```

Then enable `ts-stack@local-desktop-app-uploads` in `~/.claude/settings.json` (`enabledPlugins`) and
register the marketplace the same way as your other local plugins. Restart Claude Code.

## Requirements

- Bun 1.4+, Node is not needed.
- Lean 4 via elan. Pin a toolchain already installed in `~/.elan/toolchains` (`proofs/lean-toolchain`).
- For the full verify: `lake`, and for desktop builds: `@neutralinojs/neu` through `bunx`.

## Checks

- Per edit (hook): `tsc --noEmit` for `.ts`, `lake env lean` for `.lean`; in rattle projects the fast audit.
- Full (`/ts-check`): all five gates, then `bun run build`.

Tested on Windows with Bun 1.4.4, Zod 4.6, @mastra/core 1.91, Neutralino 6.5.0 and Lean 4.34.1.
The hook and the verifier have not been tested on macOS or Linux.
