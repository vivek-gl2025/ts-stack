# UI (HTML + Tailwind), Bun Build Gate & Native Shells

## Contents
- [Unidirectional State-Machine UI](#unidirectional-state-machine-ui)
- [Tailwind CSS Compilation](#tailwind-css-compilation)
- [Proof-Gated `Bun.build` & Dead-Code Elimination](#proof-gated-bunbuild--dead-code-elimination)
- [Bun First, Proof Second, Shell Third](#bun-first-proof-second-shell-third)
- [NeutralinoJS Hardening & Native Adapter](#neutralinojs-hardening--native-adapter)
- [Capacitor Mobile Wrapper](#capacitor-mobile-wrapper)
- [`Bun.serve` Server Target](#bunserve-server-target)

## Unidirectional State-Machine UI

Keep `src/ui/` thin, plain HTML + Tailwind CSS with zero heavy framework required:

1. Model UI state in `src/core/` as a discriminated union (`Model`), e.g.:
   ```ts
   export type AppModel =
     | { readonly kind: "idle"; readonly balance: number }
     | { readonly kind: "error"; readonly balance: number; readonly message: string };
   ```
2. Write the state transition `updateModel(model, action)` in `src/core/` with a `@lean` theorem citation proving invariants are preserved across every action.
3. In `src/ui/app.ts`, parse all DOM form values and events with Zod 4 (`safeParse`) before dispatching an `Action` to `updateModel`.
4. Render exhaustively via `switch (model.kind)` with `default: assertNever(model)`. Never read business state back out of DOM text nodes.
5. Escape or safely assign untrusted text with `textContent` instead of raw `innerHTML` whenever displaying user-entered strings.

## Tailwind CSS Compilation

- Keep utility classes directly in `src/ui/index.html` and `src/ui/app.ts`.
- For offline single-file production builds, compile `src/ui/input.css` with Tailwind CLI (`bunx tailwindcss` for v3 or `@tailwindcss/cli` for v4) into a temporary CSS string and inline it inside `<style>...</style>` in `dist/web/index.html`.
- During early local iteration, avoid extra bundlers until the single-file packaging step.

## Proof-Gated `Bun.build` & Dead-Code Elimination

`scripts/build.ts` enforces the Rattle rule: **no verified binary without passing proofs**.

```ts
// 1. Run all 5 verification gates FIRST.
const verify = Bun.spawnSync({
  cmd: ["bun", "run", "scripts/rattle_verify.ts"],
  stdout: "inherit",
  stderr: "inherit",
});
if (verify.exitCode !== 0) process.exit(1);

// 2. Strip runtime contract checks ONLY after proofs pass.
const built = await Bun.build({
  entrypoints: ["src/ui/app.ts"],
  target: "browser",
  minify: true,
  define: { __RATTLE_CONTRACTS__: "false" },
});
```

Because `src/core/contracts.ts` gates every check on `CONTRACTS_ENABLED` (bound to `__RATTLE_CONTRACTS__`), `Bun.build` statically dead-code-eliminates `requires`, `ensures`, `invariant`, and `decreases` checks from the minified production bundle—delivering Rattle-style zero-overhead verified output while keeping full runtime checking active in `bun test` and `bun run dev`.

## Bun First, Proof Second, Shell Third

1. **Bun first:** Run `bun run dev` and iterate on UI, Zod 4 schemas, and SQLite storage in a normal browser tab.
2. **Proof second:** Keep `proofs/` green (`lake build` + `oracle` differential tests) and run `bun run verify`.
3. **Shell third:** Wrap the verified `dist/web/index.html` inside NeutralinoJS (desktop) or Capacitor (mobile) without changing how `src/core/` or `tests/` run.

## NeutralinoJS Hardening & Native Adapter

Keep all native shell calls isolated inside `src/native/bridge.ts` and validate every IPC payload with Zod 4 before crossing into app state:

- In `neutralino.config.json`:
  - `"documentRoot": "/dist/web/"`
  - `"tokenSecurity": "one-time"`
  - `"nativeAllowList"`: list only the exact APIs used (e.g. `["app.*", "os.showMessageBox", "storage.*"]`)—never `"*"`.
  - `"exitProcessOnClose": true`
- Provide a browser fallback inside `src/native/bridge.ts` so `bun run dev` works without the Neutralino binary.
- Build desktop packages with `bunx neu build` only after `bun run build` succeeds.
- API keys must never be bundled in source, `dist/web/`, or logs; store user-entered keys locally at runtime.

## Capacitor Mobile Wrapper

- Point `capacitor.config.ts` `webDir` to `"dist/web"`.
- Keep Capacitor plugin calls behind `src/native/bridge.ts` with Zod 4 schema validation on every returned payload (camera, filesystem, preferences).
- Sync verified web builds via `bunx cap sync` after `bun run build`.
- Note: Android release builds require Android Studio/SDK and a signing key; iOS requires macOS/Xcode.

## `Bun.serve` Server Target

When deploying as a shared server (no Neutralino or Capacitor):

- Serve static `dist/web/index.html` and `/api/...` routes from a single `Bun.serve` process.
- Mount Mastra (`src/mastra/`) directly on the server behind Zod-4-validated endpoints; never import `@mastra/*` into `src/ui/`.
- Expose `/health` returning `{ status: "ok" }`.
- Validate every request body, query param, and external API/LLM response with Zod 4 at the edge; return HTTP `400` with `z.prettifyError(err)` on failure.
- Read secrets from environment variables only; enforce `HttpOnly`, `Secure`, `SameSite=Lax` cookie sessions and per-user ownership checks on every SQLite query.
