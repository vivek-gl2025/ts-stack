# Mastra Verified Agentic Orchestration (`@mastra/core`)

## Contents
- [Role of Mastra in Rattle-TS](#role-of-mastra-in-rattle-ts)
- [Contract-Guarded Tools (`createTool`)](#contract-guarded-tools-createtool)
- [Deterministic Workflows (`createStep` & `createWorkflow`)](#deterministic-workflows-createstep--createworkflow)
- [Bounded Agents & `Mastra` Registry](#bounded-agents--mastra-registry)
- [Memory & Storage Separation](#memory--storage-separation)
- [Placement Across Shells (Server vs Desktop/Mobile/HTML)](#placement-across-shells-server-vs-desktopmobilehtml)
- [Deterministic Testing (`bun test`)](#deterministic-testing-bun-test)

## Role of Mastra in Rattle-TS

LLM agents are **untrusted, non-deterministic callers**. In Rattle-TS, Mastra (`@mastra/core` v1.x) lives strictly inside `src/mastra/` as a **Zod-4 Guarded Orchestration Shell** around the Lean-4-verified pure core (`src/core/`):

- `src/core/` NEVER imports `@mastra/*` (remains pure, synchronous, total, and cited to Lean 4 theorems).
- `src/ui/` NEVER imports `@mastra/*` (prevents bundling server runtimes or API keys into `dist/web/index.html`).
- Every tool and workflow step validates wire inputs and outputs with strict Zod 4 schemas, mints branded `Requires` witnesses inside `src/schemas/`, and delegates state transitions to `@lean`-verified functions in `src/core/` or transactional `src/storage/`.

## Contract-Guarded Tools (`createTool`)

Use `@mastra/core/tools` with these Rattle invariants:

1. **Both `inputSchema` and `outputSchema` are mandatory.** `rattle_verify.ts` rejects any `createTool(` missing either schema.
2. **Keep wire schemas transform-free.** Use `z.strictObject(...)` with `z.int()` and top-level formats (`z.uuid()`, `z.email()`) without `.transform()` so Mastra's JSON Schema export for LLM tool calling works cleanly. Mint `Brand<T, "Requires:...">` witnesses via `src/schemas/` parsers inside `execute`.
3. **Set `outputValidation: "strict"`** so Mastra fails closed if tool output drifts from its schema.
4. **Declare explicit `toolPolicy` metadata** (`{ risky, requiresConfirmation }`) and set `requireApproval: true` on destructive or irreversible tools.
5. **Exact v1 signature:** `execute: async (inputData, context) => ...` (note: in `@mastra/core` v1, validated `inputData` is the first argument and optional `context` is the second).

```ts
import { createTool } from "@mastra/core/tools";
import * as z from "zod";
import { applyTransfer } from "../../core/ledger.ts";
import { parseNonNegInt, parsePosInt } from "../../schemas/ledger.ts";

export const ledgerTransferToolPolicy = {
  risky: true,
  requiresConfirmation: true,
} as const;

export const ledgerTransferTool = createTool({
  id: "ledger-transfer",
  description: "Apply a verified non-negative integer balance transfer.",
  requireApproval: ledgerTransferToolPolicy.requiresConfirmation,
  outputValidation: "strict",
  inputSchema: z.strictObject({
    fromBalance: z.int().min(0),
    toBalance: z.int().min(0),
    amount: z.int().min(1),
  }),
  outputSchema: z.strictObject({
    ok: z.boolean(),
    fromBalance: z.int().min(0).optional(),
    toBalance: z.int().min(0).optional(),
    error: z.enum(["nonPositiveAmount", "insufficientFunds"]).optional(),
  }),
  execute: async (inputData) => {
    const result = applyTransfer(
      {
        fromBalance: parseNonNegInt(inputData.fromBalance),
        toBalance: parseNonNegInt(inputData.toBalance),
      },
      parsePosInt(inputData.amount),
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    return {
      ok: true,
      fromBalance: result.value.fromBalance,
      toBalance: result.value.toBalance,
    };
  },
});
```

## Deterministic Workflows (`createStep` & `createWorkflow`)

Use workflows (`@mastra/core/workflows`) instead of open-ended agent loops whenever a multi-step transition must follow a proven order:

- Give every `createStep` and `createWorkflow` explicit `z.strictObject` `inputSchema` and `outputSchema`.
- Call `.commit()` after composing `.then(...)` steps.
- Execute with `const run = await workflow.createRun(); const res = await run.start({ inputData });`.
- For human-in-the-loop approval on risky steps, use `suspend(...)` with `suspendSchema` and `resumeSchema` so execution halts until explicit confirmation arrives.

## Bounded Agents & `Mastra` Registry

Register agents and workflows in `src/mastra/index.ts`:

```ts
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core";
import { ledgerTransferTool } from "./tools/ledger-tool.ts";
import { transferWorkflow } from "./workflows/transfer-workflow.ts";

export const ledgerAgent = new Agent({
  id: "ledger-agent",
  name: "Verified Ledger Assistant",
  instructions: "Propose transfers exclusively through ledgerTransferTool.",
  model: "openai/gpt-4o-mini",
  tools: { ledgerTransferTool },
  defaultOptions: {
    maxSteps: 5, // Rattle termination budget (`decreases`)
  },
});

export const mastra = new Mastra({
  agents: { ledgerAgent },
  workflows: { transferWorkflow },
});
```

Always cap agent reasoning steps (`maxSteps`) to prevent runaway tool loops and bound provider spend. Check installed `@mastra/core` version docs at `node_modules/@mastra/core/dist/docs/SKILL.md` before using advanced features.

## Memory & Storage Separation

- Keep **domain state** inside `src/storage/` (`bun:sqlite` / SQLite WASM with `STRICT` tables, `CHECK` constraints mirroring Lean `StateInvariant`, and Zod 4 row re-hydration).
- When adding Mastra conversation memory (`@mastra/memory` + `@mastra/libsql` pointing at `file:./mastra.db`), treat recalled messages and semantic embeddings as **untrusted context**—never allow memory recall to mutate domain tables without passing through Zod 4 schemas and `src/core/`.

## Placement Across Shells (Server vs Desktop/Mobile/HTML)

- **`--shell server` (`Bun.serve`):** Import `mastra` directly inside `src/server.ts`. Validate every HTTP body with Zod 4 before invoking `mastra.getWorkflow(...)` or `mastra.getAgent(...)`. Read LLM provider keys from environment variables only.
- **`--shell neutralino`, `--shell capacitor`, `--shell html`:** Never import `@mastra/*` into `src/ui/`. Run Mastra inside a token-guarded local Bun helper (`scripts/mastra_helper.ts`) or a remote `Bun.serve` backend, and call it over HTTP with Zod-4-validated request/response payloads. Pair local helper processes with a random per-launch Bearer token (`X-Rattle-Token`) so arbitrary local web pages cannot invoke tools.

## Deterministic Testing (`bun test`)

Never call live LLM providers inside `bun test` or `rattle_verify.ts`:

1. Call `await ledgerTransferTool.execute?.(input)` directly in unit tests to verify schema validation and `@lean`-core delegation.
2. Execute workflows end-to-end via `const run = await transferWorkflow.createRun(); await run.start({ inputData });` and assert `res.status === "success"` and conserved invariants.
3. Verify registry wiring via `mastra.getAgent("ledgerAgent")` and `mastra.getWorkflow("transferWorkflow")`.
4. When testing full agent loops, point the agent's model config at a tiny local mock OpenAI-compatible `Bun.serve` server returning scripted replies and tool calls.
