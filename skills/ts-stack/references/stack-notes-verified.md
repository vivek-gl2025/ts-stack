# Stack notes — verified on this machine

Hands-on notes for the shell layers, each tested here (Windows, Bun 1.4.4, Zod 4.6, @mastra/core 1.91,
mastra CLI 1.44, Neutralino 6.5.0 / @neutralinojs/lib 6.11, Lean 4.34.1, Dec 2026). In a rattle project the
rules in SKILL.md come first: everything below sits in the shell (`src/schemas`, `src/storage`, `src/mastra`,
`src/ui`, `src/native`, `scripts/`), never in `src/core/`.

## New project

```powershell
bun init -y
bun add zod
bun add -d @types/bun typescript bun-plugin-tailwind tailwindcss
```

`tsconfig.json` — keep Bun's default and make sure these are on:
`"strict": true, "noUncheckedIndexedAccess": true, "noEmit": true, "moduleResolution": "bundler", "types": ["bun"]`.

`bunfig.toml`:
```toml
[serve.static]
plugins = ["bun-plugin-tailwind"]
```

Layout (grow only when needed):
```
src/server.ts   # Bun.serve + API routes
src/db.ts       # bun:sqlite + schema SQL
src/schema.ts   # zod schemas (shared client/server)
src/index.html  # <link rel="stylesheet" href="tailwindcss" /> or ./app.css
src/app.ts      # DOM code
```

`package.json` scripts: `"dev": "bun --hot src/server.ts"`, `"build": "bun build --target=bun --outdir dist src/server.ts"`,
`"check": "tsc --noEmit && bun test"`. Static-only site: `bun build ./src/index.html --outdir dist`.

## Bun.serve + HTML imports

```ts
import index from "./index.html";
import { z } from "zod";
import { NoteIn } from "./schema";
import { db } from "./db";

Bun.serve({
  routes: {
    "/": index,
    "/api/notes": {
      GET: () => Response.json(db.query("select * from notes order by id desc").all()),
      POST: async (req) => {
        const r = NoteIn.safeParse(await req.json());
        if (!r.success) return Response.json({ error: z.prettifyError(r.error) }, { status: 400 });
        return Response.json(db.query("insert into notes(text) values ($text) returning *").get({ text: r.data.text }));
      },
    },
  },
  development: Bun.env.NODE_ENV !== "production",
});
```

## Zod 4 (not v3 — differences that bite)

- String formats are top level: `z.email()`, `z.url()`, `z.uuid()`, `z.iso.date()`, `z.iso.datetime()`.
- Custom messages: `z.string().min(3, "Too short")` or `{ error: "Too short" }` — **not** `{ message }`.
- Pretty errors: `z.prettifyError(err)`; tree form: `z.treeifyError(err)` (`.format()`/`.flatten()` are deprecated).
- `z.object` strips unknown keys; `z.strictObject` rejects them; `z.looseObject` keeps them.
- Coerce form/query input with `z.coerce.number()`. Types: `type Note = z.infer<typeof Note>`.
- Validate on the way **in** (requests, files, bridge calls, `JSON.parse`), trust it afterwards.

## bun:sqlite

```ts
import { Database } from "bun:sqlite";
export const db = new Database(Bun.env.DB_PATH ?? "app.db", { create: true, strict: true });
db.run("pragma journal_mode = wal; pragma foreign_keys = on;");
db.run(`create table if not exists notes (id integer primary key, text text not null, created_at text default current_timestamp)`);
```
- `strict: true` → bind as `{ text }` without `$` prefix in the object. Always bind; never string-build SQL.
- `db.query(sql)` caches the statement; `.all()`, `.get()`, `.run()`. Multi-writes inside `db.transaction(fn)`.
- Constraints (`not null`, `unique`, `check`, FKs) in SQL, not app code. Migrations = numbered `.sql` files + `pragma user_version`.
- Browser-only single-HTML apps: sql.js (WASM) instead, persisted to IndexedDB or a downloaded file.

## Tailwind v4

- Entry CSS is just `@import "tailwindcss";`. Theme tokens go in CSS: `@theme { --color-brand: #0b5; }`.
- No `tailwind.config.js` unless the project already has one. Use utilities; `@apply` only in shared component CSS.
- Accessibility basics stay: labels on inputs, focus rings (`focus-visible:`), contrast, `prefers-color-scheme` via `dark:`.

## HTML / DOM

- Semantic HTML and native controls first: `<dialog>`, `<details>`, `<input type="date">`, `<form>` + `FormData`.
- Escape user text: set `textContent`, never `innerHTML` with data. Use `<template>` for repeated rows.
- Single-file deliverable: `bun build ./index.html --outdir dist --minify` then inline if one file is required.

## NeutralinoJS (desktop)

- Scaffold: `bunx @neutralinojs/neu create app`; run `bunx @neutralinojs/neu run`; ship `bunx @neutralinojs/neu build --release`.
- Point `neutralino.config.json` → `cli.resourcesPath` / `documentRoot` at the `bun build` output (`dist/`).
- Client library: `bun add @neutralinojs/lib`, `import * as Neutralino from "@neutralinojs/lib"` in `app.ts`, bundle with
  `bun build src/app.ts --outfile resources/app.js --target=browser`. Then **delete `cli.clientLibrary`** from the config
  (neu build fails if that file is missing). Don't copy `neutralino.js` from another project — it may be a stub.
- Window mode needs `"injectGlobals": true` in `modes.window`, or `NL_PATH`/`NL_TOKEN` are undefined and native calls silently don't happen.
- Call `Neutralino.init()` once. Whitelist only the native APIs used in `nativeAllowList`. Keep `"port": 0` and
  `"tokenSecurity": "one-time"` in releases (fixed port + `"none"` only for debugging the page in a browser).
- Front-end TS needs DOM types: a `desktop/tsconfig.json` with `"lib": ["ESNext","DOM","DOM.Iterable"]`, and exclude
  `desktop` from the root tsconfig (which has `types: ["bun"]`, no DOM).
- `neu build --release` keeps extra folders in `dist/<app>/` (a `sidecar/` there survives rebuilds) but fails if the app
  is running (exe locked). `neu create` may fail to download its template — a hand-written config works fine.
- Backend work: a sidecar started with `Neutralino.os.spawnProcess` (recipe under Mastra below). Validate every message with Zod.

## Capacitor (mobile)

- `bun add @capacitor/core && bun add -d @capacitor/cli`, `bunx cap init`, `webDir` = `dist`.
- `bunx cap add android` (and/or ios), then after every web build: `bun run build && bunx cap sync`.
- Use official plugins (`@capacitor/preferences`, `@capacitor/filesystem`, `@capacitor-community/sqlite`) before writing native code.
- Same TS/HTML code base as desktop; feature-detect with `Capacitor.isNativePlatform()`.

## Lean 4

- New: `lake new name math` (or `lake init`). Build: `lake build`. Single file: `lake env lean File.lean`.
- Use Lean for invariants worth proving (scoring rules, pricing, allocation, state machines).
- No `sorry` left in anything reported as proved; say so if one remains.
- Pin the toolchain in `proofs/lean-toolchain` to one already in `~/.elan/toolchains` (default here: v4.34.1); the
  `stable` channel tried to download and timed out on this network.

## Mastra (agents, tools, workflows)

Verified with `@mastra/core` 1.91 + Zod 4.6 under Bun 1.4. Install: `bun add @mastra/core @mastra/libsql`.

```
src/mastra/index.ts        export const mastra = new Mastra({ agents, workflows, storage })
src/mastra/tools/*.ts      createTool(...)
src/mastra/workflows/*.ts  createWorkflow(...).then(step).commit()
src/mastra/mastra.test.ts  bun test: run workflows, call tools directly (no LLM)
```

```ts
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { LibSQLStore } from "@mastra/libsql";
import { z } from "zod";

const OrderIn = z.object({ qty: z.int().nonnegative(), price: z.int().nonnegative() }); // shared with src/schemas/
export const totalTool = createTool({
  id: "order-total",
  description: "Order total in paise: 10% off (rounded down) from 10 units up",
  inputSchema: OrderIn,
  outputSchema: z.object({ total: z.int() }),
  execute: async ({ qty, price }) => ({ total: total(qty, price) }), // first arg = validated input
});

const quote = createStep({ id: "quote", inputSchema: OrderIn, outputSchema: z.object({ total: z.int() }),
  execute: async ({ inputData }) => ({ total: total(inputData.qty, inputData.price) }) });
export const quoteWorkflow = createWorkflow({ id: "quote", inputSchema: OrderIn, outputSchema: quote.outputSchema })
  .then(quote).commit();

export const salesAgent = new Agent({
  id: "sales", name: "Sales",
  instructions: "Quote order totals using the order-total tool only.",
  model: "openai/gpt-4.1-mini", // model-router string "provider/model"; key from Bun.env (OPENAI_API_KEY etc.)
  tools: { totalTool },
});

export const mastra = new Mastra({
  agents: { salesAgent }, workflows: { quoteWorkflow },
  storage: new LibSQLStore({ id: "mastra-storage", url: Bun.env.MASTRA_DB ?? "file:./mastra.db" }),
});
```

Rules:
- **Zod is the contract.** Tool/step `inputSchema`/`outputSchema` are the same Zod schemas used by the
  `Bun.serve` routes and `src/schemas/` — import them, never redeclare. `.describe()` fields the LLM must fill.
- **Deterministic logic lives outside the agent.** Pricing, scoring and allocation are plain TS functions (in a rattle project: `contract(...)` exports in `src/core/`
  cited with `@lean`) that tools and steps call. The LLM picks tools and writes prose; it never computes the rule.
  Prefer a workflow over an agent whenever the order of steps is known.
- **Storage:** Mastra's memory/workflow snapshots go in its own libsql file (`mastra.db`, or `:memory:` in tests);
  app data stays in `bun:sqlite` (`app.db`). Don't share one file between the two drivers.
- **Calling from the app:** `await mastra.getAgent("salesAgent").generate(text)` → `.text`;
  workflows: `const run = await mastra.getWorkflow("quoteWorkflow").createRun(); const r = await run.start({ inputData })`,
  then branch on `r.status` (`success` | `failed` | `suspended` → `run.resume({ resumeData })`).
  Invalid `inputData` **throws** ("Invalid input data") rather than returning `failed` — validate first or catch.
- Expose agents from `Bun.serve` routes (validate the body with Zod, stream with `agent.stream(...).textStream`);
  the Neutralino/Capacitor front end calls those routes like any other API.
- **Rattle extras (type-check with @mastra/core 1.91):** cap agents with `defaultOptions: { maxSteps: N }` (see the
  scaffold's `ledger-agent.ts`), set `requireApproval: true` on tools that change state; mint Zod brand witnesses inside `execute`.
- **Tests never hit an LLM:** test tools via `tool.execute!(input, {})` and workflows via `createRun().start()`.
  Unset provider keys in test runs; mock the model only if agent behaviour itself must be tested.

### Mastra CLI under Bun (verified: mastra CLI 1.44, core 1.91, Bun 1.4.4, Windows)

Install `bun add -d mastra`. **Always pass `--bun`**: the CLI's shebang is `#!/usr/bin/env node`, so plain
`bunx mastra …` runs it on Node when Node is installed. With `--bun`, the CLI *and* the server it spawns run on Bun.

```json
"scripts": {
  "agent:dev":   "bunx --bun mastra dev",
  "agent:build": "bunx --bun mastra build",
  "agent:start": "bun .mastra/output/index.mjs"
}
```

- `mastra dev` → Studio + API on `http://localhost:4111` (`/api`). Entry must be `src/mastra/index.ts`.
  Ready in ~30 s cold. Hot reload ~7–8 s, including files imported from outside `src/mastra` (e.g. `src/pricing.ts`).
  Studio builds run forms from the Zod schemas; workflows run there with no LLM key.
- `mastra build` → `.mastra/output/` (~5 MB of JS + its own `node_modules` ~170 MB incl. TypeScript and the native
  libsql binary), ~1 min. It prints "run: node .mastra/output/index.mjs" — `bun .mastra/output/index.mjs` works too.
  Project files are not modified. Add `.mastra/` to `.gitignore`. Type-check and tests unaffected.
- **`mastra dev` writes to the same `.mastra/output`** and replaces a production build (and its node_modules) with a
  dev build that resolves packages from the project. Always rerun `mastra build` before packaging. If the build fails
  with `EBUSY … rm .mastra/output`, a shell or process is sitting in that folder.
- HTTP API: tools are addressed by their **`id`**, not the export name —
  `POST /api/tools/order-total/execute` `{"data":{...}}`, also `/api/agents/<agentId>/tools/<toolId>/execute`.
  Workflows by their **registration key**: `POST /api/workflows/quoteWorkflow/start-async` `{"inputData":{...}}`.
  Bad input → `{"error":"Invalid input data: - qty: Too small: expected number to be >=0"}` (Zod message).
- After a hot reload Studio can show a blank page or spinner: reload the tab, or navigate from the sidebar.
- Not verified here: agent chat in Studio (needs a provider key), `mastra deploy`.

### Mastra inside a Neutralino desktop app (verified Windows: Neutralino 6.5.0, lib 6.11, Mastra 1.91, Bun 1.4.4)

Two options:
- **In-window:** bundle `@mastra/core` agents/tools into `app.js` (Agent Harness 2.2.5 does this). Smallest, but no
  libsql storage, Studio or HTTP API.
- **Sidecar server (recipe below):** full Mastra server on `127.0.0.1:4111`, started and stopped by the app. ~145 MB.

**`bun build --compile` does not work for Mastra + libsql**: `@mastra/libsql` loads `@libsql/client` via
`createRequire(import.meta.url)` at run time, which a compiled exe resolves inside its virtual drive
(`B:\~BUN\root`) → "Cannot find module '@libsql/client'", even with node_modules beside the exe. Ship plain `bun.exe` instead:

```ts
// sidecar/main.ts — Mastra server + exit when the Neutralino parent goes away (stdin EOF)
if (process.argv.includes("--parent-stdin")) {
  const bye = () => process.exit(0);
  process.stdin.on("end", bye); process.stdin.on("close", bye); process.stdin.resume();
}
await import("../.mastra/output/index.mjs");
```

```powershell
bunx --bun mastra build
bun build sidecar/main.ts --target=bun --outdir sidecar/server --external '@libsql/*' --external libsql
bun build desktop/src/app.ts --outfile desktop/resources/app.js --target=browser
cd desktop; bunx @neutralinojs/neu build --release
# assemble dist/<app>/sidecar/: bun.exe (real one, e.g. scoop\apps\bun\current\bun.exe — NOT the scoop shim),
#   server/main.js, node_modules/{@libsql, libsql, ws, js-base64, promise-limit, detect-libc} from .mastra/output/node_modules
```

`app.ts` essentials (`nativeAllowList`: `app.exit`, `os.spawnProcess`, `os.updateSpawnedProcess`, `window.setTitle`, `events.*`;
window `"exitProcessOnClose": false` so the close handler runs):
```ts
import * as Neutralino from "@neutralinojs/lib";
declare const NL_PATH: string;
let sidecar: { id: number } | null = null;
Neutralino.init();
Neutralino.events.on("windowClose", async () => {
  if (sidecar) await Neutralino.os.updateSpawnedProcess(sidecar.id, "exit");
  await Neutralino.app.exit();
});
if (!(await up())) {   // up() = fetch http://127.0.0.1:4111/api/workflows, 1 s timeout
  const dir = `${NL_PATH}/sidecar`;
  sidecar = await Neutralino.os.spawnProcess(`"${dir}/bun.exe" "${dir}/server/main.js" --parent-stdin`, { cwd: dir });
}
// poll up() every 500 ms (ready in ~2–3 s), then enable the UI; parse every response with Zod
```

Verified: server ready 2–3 s after launch; UI → workflow → result; closing the window stops the sidecar and frees
the port; **force-killing the app also stops it** (stdin watchdog — without `--parent-stdin` the server is orphaned
and keeps port 4111). CORS is `*` by default, so the window origin can call the API.
Size: sidecar 142.5 MB (bun.exe 110 MB, server bundle 24 MB, libsql 10 MB) + app 2.7 MB.
Open: port 4111 is fixed (a second instance reuses the running server); point `LibSQLStore` at a file under the
user's data folder (`Neutralino.os.getPath("data")`), not `:memory:`; macOS/Linux need their own bun binary and
`@libsql/<platform>` package; installer not tested.
