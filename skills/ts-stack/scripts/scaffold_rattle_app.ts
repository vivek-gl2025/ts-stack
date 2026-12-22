/**
 * Rattle-TS Project Scaffolder.
 *
 * Usage:
 *   bun run scripts/scaffold_rattle_app.ts <target-dir> [--shell html|neutralino|capacitor|server]
 *
 * Generates a working, proof-gated Rattle-TS application combining:
 *   TypeScript + Lean 4 + Zod 4 + SQLite + Mastra + HTML + Tailwind CSS + Bun
 *   (+ optional NeutralinoJS, Capacitor, or Bun.serve target).
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

type ShellTarget = "html" | "neutralino" | "capacitor" | "server";

function parseArgs(argv: readonly string[]): { targetDir: string; shell: ShellTarget } {
  let targetDir = ".";
  let shell: ShellTarget = "html";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--shell" && argv[i + 1] !== undefined) {
      const candidate = argv[i + 1]!;
      if (
        candidate !== "html" &&
        candidate !== "neutralino" &&
        candidate !== "capacitor" &&
        candidate !== "server"
      ) {
        throw new Error(
          `Invalid --shell '${candidate}'. Expected html, neutralino, capacitor, or server.`,
        );
      }
      shell = candidate;
      i += 1;
    } else if (!arg.startsWith("-")) {
      targetDir = arg;
    }
  }
  return { targetDir: resolve(targetDir), shell };
}

function writeProjectFile(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  console.log(`  created ${relPath}`);
}

function detectLeanToolchain(): string {
  try {
    const proc = Bun.spawnSync({ cmd: ["lean", "--version"], stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode === 0) {
      const out = new TextDecoder().decode(proc.stdout);
      const match = /version\s+(\d+\.\d+\.\d+)/.exec(out);
      if (match?.[1]) {
        return `leanprover/lean4:v${match[1]}\n`;
      }
    }
  } catch {
    // Fallback below if lean is not on PATH while scaffolding
  }
  return "leanprover/lean4:v4.34.1\n";
}

function main(): void {
  const { targetDir, shell } = parseArgs(process.argv.slice(2));
  const skillRoot = resolve(import.meta.dir, "..");
  const templatesDir = join(skillRoot, "assets", "templates");
  const verifyScriptPath = join(skillRoot, "scripts", "rattle_verify.ts");

  const contractsTemplate = readFileSync(join(templatesDir, "contracts.ts"), "utf8");
  const tsconfigTemplate = readFileSync(join(templatesDir, "tsconfig.rattle.json"), "utf8");
  const verifyScript = readFileSync(verifyScriptPath, "utf8");
  const leanToolchain = detectLeanToolchain();

  console.log(`Scaffolding Rattle-TS project (${shell}) in ${targetDir}`);

  // 1. Package manifest & strict TypeScript config
  const pkg = {
    name: "rattle-ts-app",
    private: true,
    type: "module",
    scripts: {
      verify: "bun run scripts/rattle_verify.ts",
      test: "bun test",
      dev: shell === "server" ? "bun run src/server.ts" : "bun run scripts/dev.ts",
      build: "bun run scripts/build.ts",
      ...(shell !== "server" ? { "mastra:helper": "bun run scripts/mastra_helper.ts" } : {}),
    },
    dependencies: {
      "@mastra/core": "^1.91.0",
      zod: "^4.0.0",
    },
    devDependencies: {
      "bun-types": "latest",
      typescript: "^5.8.0",
    },
  };
  writeProjectFile(targetDir, "package.json", JSON.stringify(pkg, null, 2) + "\n");
  writeProjectFile(targetDir, "tsconfig.json", tsconfigTemplate);

  // 2. Lean 4 proofs & differential oracle (zero external deps -> fast builds)
  writeProjectFile(targetDir, "proofs/lean-toolchain", leanToolchain);
  writeProjectFile(
    targetDir,
    "proofs/lakefile.toml",
    `name = "rattle_proofs"
version = "0.1.0"
defaultTargets = ["Specs", "Proofs", "oracle"]

[[lean_lib]]
name = "Specs"
roots = ["Specs.Ledger"]

[[lean_lib]]
name = "Proofs"
roots = ["Proofs.Ledger"]

[[lean_exe]]
name = "oracle"
root = "Oracle"
`,
  );

  writeProjectFile(
    targetDir,
    "proofs/Specs/Ledger.lean",
    `namespace Ledger

structure AccountState where
  fromBalance : Int
  toBalance : Int
  deriving Repr, DecidableEq

/-- Mirrors SQLite CHECK constraints and TS runtime invariant. -/
def StateInvariant (s : AccountState) : Prop :=
  s.fromBalance ≥ 0 ∧ s.toBalance ≥ 0

inductive TransferError where
  | nonPositiveAmount
  | insufficientFunds
  deriving Repr, DecidableEq

def transferRequires (s : AccountState) (amount : Int) : Prop :=
  StateInvariant s ∧ amount > 0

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

def transferEnsures (s : AccountState) (amount : Int) (out : Except TransferError AccountState) : Prop :=
  match out with
  | Except.error TransferError.nonPositiveAmount => amount ≤ 0
  | Except.error TransferError.insufficientFunds => amount > 0 ∧ s.fromBalance < amount
  | Except.ok s' =>
      StateInvariant s' ∧
      s'.fromBalance + s'.toBalance = s.fromBalance + s.toBalance ∧
      s'.fromBalance = s.fromBalance - amount ∧
      s'.toBalance = s.toBalance + amount

def sumDown (n acc : Nat) : Nat :=
  match n with
  | 0 => acc
  | k + 1 => sumDown k (acc + (k + 1))
termination_by n

end Ledger
`,
  );

  writeProjectFile(
    targetDir,
    "proofs/Proofs/Ledger.lean",
    `import Specs.Ledger

namespace Ledger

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

theorem transfer_preserves_invariant
    (s s' : AccountState) (amount : Int)
    (hInv : StateInvariant s)
    (hOk : transfer s amount = Except.ok s') :
    StateInvariant s' := by
  have h := transfer_sound s amount hInv
  rw [hOk] at h
  exact h.1

theorem transfer_conserves_supply
    (s s' : AccountState) (amount : Int)
    (hInv : StateInvariant s)
    (hOk : transfer s amount = Except.ok s') :
    s'.fromBalance + s'.toBalance = s.fromBalance + s.toBalance := by
  have h := transfer_sound s amount hInv
  rw [hOk] at h
  exact h.2.1

theorem sumDown_step (n acc : Nat) : sumDown (n + 1) acc = sumDown n (acc + (n + 1)) := by
  simp [sumDown]

end Ledger
`,
  );

  writeProjectFile(
    targetDir,
    "proofs/Oracle.lean",
    `import Specs.Ledger

open Ledger

private def parseIntField (s : String) : Option Int :=
  s.trimAscii.toString.toInt?

private def evalLine (line : String) : String :=
  let parts := line.trimAscii.toString.splitOn " "
  match parts with
  | ["transfer", fromS, toS, amtS] =>
      match parseIntField fromS, parseIntField toS, parseIntField amtS with
      | some f, some t, some a =>
          match transfer { fromBalance := f, toBalance := t } a with
          | Except.ok s' =>
              "{\\"ok\\":true,\\"fromBalance\\":" ++ toString s'.fromBalance ++
              ",\\"toBalance\\":" ++ toString s'.toBalance ++ "}"
          | Except.error TransferError.nonPositiveAmount =>
              "{\\"ok\\":false,\\"error\\":\\"nonPositiveAmount\\"}"
          | Except.error TransferError.insufficientFunds =>
              "{\\"ok\\":false,\\"error\\":\\"insufficientFunds\\"}"
      | _, _, _ => "{\\"ok\\":false,\\"error\\":\\"badInput\\"}"
  | ["sumDown", nS] =>
      match nS.trimAscii.toString.toNat? with
      | some n => "{\\"ok\\":true,\\"value\\":" ++ toString (sumDown n 0) ++ "}"
      | none => "{\\"ok\\":false,\\"error\\":\\"badInput\\"}"
  | _ => "{\\"ok\\":false,\\"error\\":\\"unknownCommand\\"}"

partial def loop (stdin : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then
    pure ()
  else
    let trimmed := line.trimAscii.toString
    if !trimmed.isEmpty then
      IO.println (evalLine trimmed)
    loop stdin

def main : IO Unit := do
  let stdin ← IO.getStdin
  loop stdin
`,
  );

  // 3. Pure verified TypeScript core
  writeProjectFile(targetDir, "src/core/contracts.ts", contractsTemplate);
  writeProjectFile(
    targetDir,
    "src/core/ledger.ts",
    `import {
  contract,
  err,
  loopWithInvariant,
  ok,
  type Brand,
  type NonNegInt,
  type PosInt,
  type Result,
} from "./contracts.ts";

export interface AccountState {
  readonly fromBalance: NonNegInt;
  readonly toBalance: NonNegInt;
}

export type TransferError = "nonPositiveAmount" | "insufficientFunds";

export type TransferCommand = {
  readonly fromBalance: NonNegInt;
  readonly toBalance: NonNegInt;
  readonly amount: PosInt;
};

export type ValidatedAccountState = Brand<AccountState, "Invariant:NonNegBalances">;

/**
 * Mirrors Lean \`Ledger.transfer_sound\`.
 * Pure, total, zero mutations, zero exceptions.
 *
 * @lean Ledger.transfer_sound
 */
export const applyTransfer = contract({
  name: "applyTransfer",
  leanTheorem: "Ledger.transfer_sound",
  requires: (state: AccountState, amount: PosInt): boolean =>
    Number.isSafeInteger(state.fromBalance) &&
    Number.isSafeInteger(state.toBalance) &&
    Number.isSafeInteger(amount) &&
    state.fromBalance >= 0 &&
    state.toBalance >= 0 &&
    amount > 0,
  ensures: (
    result: Result<{ readonly fromBalance: number; readonly toBalance: number }, TransferError>,
    state: AccountState,
    amount: PosInt,
  ): boolean => {
    if (!result.ok) {
      return result.error === "insufficientFunds"
        ? state.fromBalance < amount
        : amount <= 0;
    }
    return (
      result.value.fromBalance >= 0 &&
      result.value.toBalance >= 0 &&
      result.value.fromBalance + result.value.toBalance ===
        state.fromBalance + state.toBalance
    );
  },
  fn: (
    state: AccountState,
    amount: PosInt,
  ): Result<{ readonly fromBalance: number; readonly toBalance: number }, TransferError> => {
    if (amount <= 0) {
      return err("nonPositiveAmount");
    }
    if (state.fromBalance < amount) {
      return err("insufficientFunds");
    }
    return ok({
      fromBalance: state.fromBalance - amount,
      toBalance: state.toBalance + amount,
    });
  },
});

/**
 * Mirrors Lean \`Ledger.sumDown_step\` using \`loopWithInvariant\`.
 *
 * @lean Ledger.sumDown_step
 */
export const sumDown = contract({
  name: "sumDown",
  leanTheorem: "Ledger.sumDown_step",
  requires: (n: NonNegInt): boolean => Number.isSafeInteger(n) && n >= 0,
  ensures: (result: number, n: NonNegInt): boolean =>
    Number.isSafeInteger(result) && result * 2 === n * (n + 1),
  fn: (n: NonNegInt): number => {
    const finalState = loopWithInvariant<{ readonly remaining: number; readonly acc: number }>({
      name: "sumDownLoop",
      leanTheorem: "Ledger.sumDown_step",
      init: { remaining: n, acc: 0 },
      cond: (s) => s.remaining > 0,
      invariant: (s) => s.remaining >= 0 && s.acc >= 0,
      decreases: (s) => s.remaining,
      step: (s) => ({
        remaining: s.remaining - 1,
        acc: s.acc + s.remaining,
      }),
    });
    return finalState.acc;
  },
});

export type LedgerModel =
  | {
      readonly kind: "ready";
      readonly fromBalance: number;
      readonly toBalance: number;
      readonly lastMessage: string;
    }
  | {
      readonly kind: "error";
      readonly fromBalance: number;
      readonly toBalance: number;
      readonly message: string;
    };

export type LedgerAction =
  | { readonly kind: "transfer"; readonly amount: PosInt }
  | { readonly kind: "reset" };

/**
 * Total UI state transition mirroring Lean \`Ledger.transfer_preserves_invariant\`.
 *
 * @lean Ledger.transfer_preserves_invariant
 */
export function updateLedgerModel(model: LedgerModel, action: LedgerAction): LedgerModel {
  switch (action.kind) {
    case "reset":
      return {
        kind: "ready",
        fromBalance: 1000,
        toBalance: 250,
        lastMessage: "Ledger reset to initial verified state.",
      };
    case "transfer": {
      if (model.fromBalance < action.amount) {
        return {
          kind: "error",
          fromBalance: model.fromBalance,
          toBalance: model.toBalance,
          message: "Insufficient funds.",
        };
      }
      return {
        kind: "ready",
        fromBalance: model.fromBalance - action.amount,
        toBalance: model.toBalance + action.amount,
        lastMessage: "Transfer committed.",
      };
    }
  }
}
`,
  );

  // 4. Zod 4 boundary parsing & branded witness minting
  writeProjectFile(
    targetDir,
    "src/schemas/ledger.ts",
    `import * as z from "zod";
import {
  unsafeMintBrand,
  type NonNegInt,
  type PosInt,
} from "../core/contracts.ts";
import type { AccountState } from "../core/ledger.ts";

/**
 * Zod 4 boundary schemas.
 * \`unsafeMintBrand\` is permitted ONLY here, after Zod 4 validation passes.
 */

export const NonNegIntSchema = z
  .int({ error: "Expected a safe integer" })
  .min(0, { error: "Value must be >= 0" })
  .transform((n) => unsafeMintBrand<number, "Requires:NonNegInt">(n));

export const PosIntSchema = z
  .int({ error: "Expected a safe integer" })
  .min(1, { error: "Amount must be >= 1" })
  .transform((n) => unsafeMintBrand<number, "Requires:PosInt">(n));

export const AccountStateSchema = z.strictObject({
  fromBalance: NonNegIntSchema,
  toBalance: NonNegIntSchema,
});

export const TransferRequestSchema = z.strictObject({
  fromAccountId: z.uuid({ error: "Account ID must be a valid RFC 4122 UUID" }),
  toAccountId: z.uuid({ error: "Account ID must be a valid RFC 4122 UUID" }),
  amount: PosIntSchema,
});

export type TransferRequest = z.infer<typeof TransferRequestSchema>;

export const PersistedAccountRowSchema = z.strictObject({
  id: z.string().min(1),
  owner_email: z.email({ error: "Invalid email" }),
  balance: NonNegIntSchema,
});

export type PersistedAccountRow = z.infer<typeof PersistedAccountRowSchema>;

export function parseNonNegInt(raw: unknown): NonNegInt {
  return NonNegIntSchema.parse(raw);
}

export function parsePosInt(raw: unknown): PosInt {
  return PosIntSchema.parse(raw);
}

export function parseAccountState(raw: unknown): AccountState {
  return AccountStateSchema.parse(raw);
}

export function formatValidationError(error: z.ZodError): string {
  return z.prettifyError(error);
}

export function transferRequestJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(TransferRequestSchema, { io: "input" }) as Record<string, unknown>;
}
`,
  );

  // 5. SQLite invariant storage (STRICT + CHECK constraints + Zod 4 re-hydration)
  writeProjectFile(
    targetDir,
    "src/storage/db.ts",
    `import { Database } from "bun:sqlite";
import { applyTransfer, type TransferError } from "../core/ledger.ts";
import type { Result } from "../core/contracts.ts";
import {
  PersistedAccountRowSchema,
  parseNonNegInt,
  parsePosInt,
  type PersistedAccountRow,
} from "../schemas/ledger.ts";

const MIGRATIONS: readonly string[] = [
  \`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY NOT NULL,
    owner_email TEXT NOT NULL,
    balance INTEGER NOT NULL CHECK (balance >= 0)
  ) STRICT;
  \`,
  \`
  CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id TEXT NOT NULL REFERENCES accounts(id),
    to_id TEXT NOT NULL REFERENCES accounts(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    created_at TEXT NOT NULL
  ) STRICT;
  \`,
];

export function openLedgerDb(path = ":memory:"): Database {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY NOT NULL) STRICT;",
  );

  const row = db
    .query("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations;")
    .get() as { version: number };
  for (let v = row.version + 1; v <= MIGRATIONS.length; v += 1) {
    const sql = MIGRATIONS[v - 1];
    if (sql === undefined) continue;
    db.transaction(() => {
      db.exec(sql);
      db.query("INSERT INTO schema_migrations (version) VALUES (?1);").run(v);
    })();
  }
  return db;
}

export function seedAccount(
  db: Database,
  id: string,
  ownerEmail: string,
  balance: number,
): void {
  const safeBalance = parseNonNegInt(balance);
  db.query(
    "INSERT INTO accounts (id, owner_email, balance) VALUES (?1, ?2, ?3);",
  ).run(id, ownerEmail, safeBalance);
}

export function readAccount(db: Database, id: string): PersistedAccountRow | null {
  const raw = db
    .query("SELECT id, owner_email, balance FROM accounts WHERE id = ?1;")
    .get(id);
  if (raw === null) return null;
  return PersistedAccountRowSchema.parse(raw);
}

export function executeTransfer(
  db: Database,
  fromId: string,
  toId: string,
  rawAmount: number,
): Result<{ readonly fromBalance: number; readonly toBalance: number }, TransferError> {
  const amount = parsePosInt(rawAmount);
  const tx = db.transaction(() => {
    const fromRow = readAccount(db, fromId);
    const toRow = readAccount(db, toId);
    if (fromRow === null || toRow === null) {
      throw new Error("Account not found");
    }
    const next = applyTransfer(
      { fromBalance: fromRow.balance, toBalance: toRow.balance },
      amount,
    );
    if (!next.ok) return next;

    db.query("UPDATE accounts SET balance = ?1 WHERE id = ?2;").run(
      next.value.fromBalance,
      fromId,
    );
    db.query("UPDATE accounts SET balance = ?1 WHERE id = ?2;").run(
      next.value.toBalance,
      toId,
    );
    db.query(
      "INSERT INTO transfers (from_id, to_id, amount, created_at) VALUES (?1, ?2, ?3, ?4);",
    ).run(fromId, toId, amount, new Date().toISOString());
    return next;
  });
  return tx.immediate();
}
`,
  );

  // 5b. Mastra verified agentic shell (kept out of src/core/ and src/ui/)
  writeProjectFile(
    targetDir,
    "src/mastra/tools/ledger-tool.ts",
    `import { createTool } from "@mastra/core/tools";
import * as z from "zod";
import { applyTransfer } from "../../core/ledger.ts";
import { parseNonNegInt, parsePosInt } from "../../schemas/ledger.ts";

export const ledgerTransferToolPolicy = {
  risky: true,
  requiresConfirmation: true,
} as const;

export const ledgerTransferTool = createTool({
  id: "ledger-transfer",
  description: "Apply a Lean-4-verified non-negative integer balance transfer.",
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
`,
  );

  writeProjectFile(
    targetDir,
    "src/mastra/workflows/transfer-workflow.ts",
    `import { createStep, createWorkflow } from "@mastra/core/workflows";
import * as z from "zod";
import { applyTransfer } from "../../core/ledger.ts";
import { parseNonNegInt, parsePosInt } from "../../schemas/ledger.ts";

const transferInputSchema = z.strictObject({
  fromBalance: z.int().min(0),
  toBalance: z.int().min(0),
  amount: z.int().min(1),
});

const transferOutcomeSchema = z.strictObject({
  ok: z.boolean(),
  fromBalance: z.int().min(0),
  toBalance: z.int().min(0),
  error: z.enum(["nonPositiveAmount", "insufficientFunds"]).optional(),
});

const auditOutputSchema = z.strictObject({
  ok: z.boolean(),
  fromBalance: z.int().min(0),
  toBalance: z.int().min(0),
  totalSupply: z.int().min(0),
  error: z.enum(["nonPositiveAmount", "insufficientFunds"]).optional(),
});

export const applyTransferStep = createStep({
  id: "apply-transfer",
  description: "Delegates transfer computation to @lean Ledger.transfer_sound.",
  inputSchema: transferInputSchema,
  outputSchema: transferOutcomeSchema,
  execute: async ({ inputData }) => {
    const res = applyTransfer(
      {
        fromBalance: parseNonNegInt(inputData.fromBalance),
        toBalance: parseNonNegInt(inputData.toBalance),
      },
      parsePosInt(inputData.amount),
    );
    if (!res.ok) {
      return {
        ok: false,
        fromBalance: inputData.fromBalance,
        toBalance: inputData.toBalance,
        error: res.error,
      };
    }
    return {
      ok: true,
      fromBalance: res.value.fromBalance,
      toBalance: res.value.toBalance,
    };
  },
});

export const auditSupplyStep = createStep({
  id: "audit-supply",
  description: "Computes conserved total supply after transfer.",
  inputSchema: transferOutcomeSchema,
  outputSchema: auditOutputSchema,
  execute: async ({ inputData }) => ({
    ...inputData,
    totalSupply: inputData.fromBalance + inputData.toBalance,
  }),
});

export const transferWorkflow = createWorkflow({
  id: "verified-transfer-workflow",
  inputSchema: transferInputSchema,
  outputSchema: auditOutputSchema,
})
  .then(applyTransferStep)
  .then(auditSupplyStep)
  .commit();
`,
  );

  writeProjectFile(
    targetDir,
    "src/mastra/agents/ledger-agent.ts",
    `import { Agent } from "@mastra/core/agent";
import { ledgerTransferTool } from "../tools/ledger-tool.ts";

export const ledgerAgent = new Agent({
  id: "ledger-agent",
  name: "Verified Ledger Assistant",
  instructions:
    "Propose balance transfers strictly through ledgerTransferTool. Never compute balances directly.",
  model: "openai/gpt-4o-mini",
  tools: { ledgerTransferTool },
  defaultOptions: {
    maxSteps: 5,
  },
});
`,
  );

  writeProjectFile(
    targetDir,
    "src/mastra/index.ts",
    `import { Mastra } from "@mastra/core";
import { ledgerAgent } from "./agents/ledger-agent.ts";
import { transferWorkflow } from "./workflows/transfer-workflow.ts";

export const mastra = new Mastra({
  agents: { ledgerAgent },
  workflows: { transferWorkflow },
});

export { ledgerAgent } from "./agents/ledger-agent.ts";
export { ledgerTransferTool, ledgerTransferToolPolicy } from "./tools/ledger-tool.ts";
export { transferWorkflow } from "./workflows/transfer-workflow.ts";
`,
  );

  // 6. Native adapter (Neutralino / Capacitor / Browser fallback)
  writeProjectFile(
    targetDir,
    "src/native/bridge.ts",
    `import * as z from "zod";

export const NativeRuntimeSchema = z.enum(["browser", "neutralino", "capacitor"]);
export type NativeRuntime = z.infer<typeof NativeRuntimeSchema>;

export function detectRuntime(): NativeRuntime {
  // ts-stack fix: Neutralino injects NL_* globals (injectGlobals: true); the client library is
  // bundled from @neutralinojs/lib, so a global \`Neutralino\` object usually does not exist.
  const g = globalThis as { Neutralino?: unknown; Capacitor?: unknown; NL_TOKEN?: unknown };
  if (typeof g.NL_TOKEN === "string" || (typeof g.Neutralino === "object" && g.Neutralino !== null)) {
    return "neutralino";
  }
  if (typeof g.Capacitor === "object" && g.Capacitor !== null) {
    return "capacitor";
  }
  return "browser";
}

export async function notifyUser(message: string): Promise<void> {
  const parsed = z.string().min(1).max(280).parse(message);
  const runtime = detectRuntime();
  if (runtime === "browser") {
    console.info(\`[Rattle-TS notify] \${parsed}\`);
    return;
  }
  console.info(\`[Rattle-TS \${runtime} notify] \${parsed}\`);
}
`,
  );

  // 7. Plain HTML + Tailwind CSS unidirectional state-machine UI
  writeProjectFile(
    targetDir,
    "src/ui/input.css",
    `@import "tailwindcss";
`,
  );

  writeProjectFile(
    targetDir,
    "src/ui/index.html",
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Rattle-TS Verified Ledger</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body class="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
    <main class="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl space-y-5">
      <header class="space-y-1">
        <p class="text-xs font-mono uppercase tracking-wider text-emerald-400">
          Verified by Lean 4 + Zod 4
        </p>
        <h1 class="text-2xl font-semibold">Rattle-TS Ledger</h1>
      </header>

      <section id="app-state" class="space-y-4"></section>

      <form id="transfer-form" class="flex gap-2">
        <input
          id="amount-input"
          type="number"
          min="1"
          step="1"
          value="100"
          class="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none"
          placeholder="Amount"
        />
        <button
          type="submit"
          class="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-emerald-400"
        >
          Transfer
        </button>
      </form>
    </main>
    <script type="module" src="./app.ts"></script>
  </body>
</html>
`,
  );

  writeProjectFile(
    targetDir,
    "src/ui/app.ts",
    `import * as z from "zod";
import { assertNever } from "../core/contracts.ts";
import { updateLedgerModel, type LedgerModel } from "../core/ledger.ts";
import { PosIntSchema, formatValidationError } from "../schemas/ledger.ts";
import { notifyUser } from "../native/bridge.ts";

let model: LedgerModel = {
  kind: "ready",
  fromBalance: 1000,
  toBalance: 250,
  lastMessage: "Initial verified state loaded.",
};

function render(state: LedgerModel): void {
  const container = document.getElementById("app-state");
  if (!container) return;

  let banner = "";
  switch (state.kind) {
    case "ready":
      banner = \`<div class="rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-300">\${state.lastMessage}</div>\`;
      break;
    case "error":
      banner = \`<div class="rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-300">\${state.message}</div>\`;
      break;
    default:
      assertNever(state);
  }

  container.innerHTML = \`
    <div class="grid grid-cols-2 gap-3">
      <div class="rounded-lg border border-slate-800 bg-slate-950 p-3">
        <div class="text-xs text-slate-400">From Balance</div>
        <div class="text-xl font-mono font-semibold">\${state.fromBalance}</div>
      </div>
      <div class="rounded-lg border border-slate-800 bg-slate-950 p-3">
        <div class="text-xs text-slate-400">To Balance</div>
        <div class="text-xl font-mono font-semibold">\${state.toBalance}</div>
      </div>
    </div>
    \${banner}
  \`;
}

function mount(): void {
  render(model);
  const form = document.getElementById("transfer-form");
  const input = document.getElementById("amount-input") as HTMLInputElement | null;
  if (!form || !input) return;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const parsed = PosIntSchema.safeParse(Number(input.value));
    if (!parsed.success) {
      model = {
        kind: "error",
        fromBalance: model.fromBalance,
        toBalance: model.toBalance,
        message: formatValidationError(parsed.error),
      };
      render(model);
      return;
    }
    model = updateLedgerModel(model, { kind: "transfer", amount: parsed.data });
    render(model);
    if (model.kind === "ready") {
      void notifyUser(model.lastMessage);
    }
  });
}

if (typeof document !== "undefined") {
  mount();
}

export { z };
`,
  );

  // 8. Verification, build (proof-gated + DCE), and dev scripts
  writeProjectFile(targetDir, "scripts/rattle_verify.ts", verifyScript);
  writeProjectFile(
    targetDir,
    "scripts/build.ts",
    `/**
 * Proof-gated production build.
 *
 * 1. Runs \`scripts/rattle_verify.ts\` (subset audit, Lean proofs, tsc, lake build, bun test).
 *    Refuses to emit dist/web/index.html if ANY gate fails.
 * 2. Runs \`Bun.build\` on \`src/ui/app.ts\` with \`__RATTLE_CONTRACTS__ = "false"\`
 *    so runtime contract assertions are dead-code eliminated in verified builds.
 * 3. Inlines the verified bundle into a single \`dist/web/index.html\`.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const verify = Bun.spawnSync({
  cmd: ["bun", "run", "scripts/rattle_verify.ts"],
  stdout: "inherit",
  stderr: "inherit",
});
if (verify.exitCode !== 0) {
  console.error("Build aborted: Rattle-TS verification gate failed.");
  process.exit(1);
}

const outDir = join(process.cwd(), "dist", "web");
mkdirSync(outDir, { recursive: true });

const result = await Bun.build({
  entrypoints: ["src/ui/app.ts"],
  target: "browser",
  minify: true,
  define: {
    __RATTLE_CONTRACTS__: "false",
  },
});

if (!result.success || result.outputs.length === 0) {
  console.error("Bun.build failed:", result.logs);
  process.exit(1);
}

const jsBundle = await result.outputs[0]!.text();
const htmlTemplate = readFileSync("src/ui/index.html", "utf8");
const singleFileHtml = htmlTemplate.replace(
  '<script type="module" src="./app.ts"></script>',
  \`<script type="module">\${jsBundle}</script>\`,
);

writeFileSync(join(outDir, "index.html"), singleFileHtml, "utf8");
console.log(\`[PASS] Verified single-file build written to dist/web/index.html (\${singleFileHtml.length} bytes)\`);
`,
  );

  writeProjectFile(
    targetDir,
    "scripts/dev.ts",
    `import index from "../src/ui/index.html";

const server = Bun.serve({
  port: 3000,
  routes: {
    "/": index,
  },
});

console.log(\`Rattle-TS dev server running at http://localhost:\${server.port}\`);
`,
  );

  // 9. Optional shell configs
  if (shell === "neutralino") {
    writeProjectFile(
      targetDir,
      "neutralino.config.json",
      JSON.stringify(
        {
          applicationId: "dev.rattle.tsapp",
          version: "0.1.0",
          defaultMode: "window",
          port: 0,
          documentRoot: "/dist/web/",
          url: "/",
          enableServer: true,
          enableNativeAPI: true,
          tokenSecurity: "one-time",
          nativeAllowList: ["app.*", "os.showMessageBox", "storage.*"],
          modes: {
            window: {
              title: "Rattle-TS Verified App",
              width: 960,
              height: 680,
              exitProcessOnClose: true,
              // ts-stack fix: without this NL_* globals are undefined and native calls never happen.
              injectGlobals: true,
            },
          },
          // ts-stack fix: `neu build --release` needs a cli block. Client library is bundled
          // via @neutralinojs/lib, so no cli.clientLibrary (neu build fails if that file is missing).
          cli: {
            binaryName: "rattle-ts-app",
            resourcesPath: "/dist/web/",
            extensionsPath: "/extensions/",
            binaryVersion: "6.5.0",
            clientVersion: "6.5.0",
          },
        },
        null,
        2,
      ) + "\n",
    );
  } else if (shell === "capacitor") {
    writeProjectFile(
      targetDir,
      "capacitor.config.ts",
      `const config = {
  appId: "dev.rattle.tsapp",
  appName: "Rattle-TS Verified App",
  webDir: "dist/web",
  server: {
    androidScheme: "https",
  },
};

export default config;
`,
    );
  } else if (shell === "server") {
    writeProjectFile(
      targetDir,
      "src/server.ts",
      `import index from "./ui/index.html";
import * as z from "zod";
import { mastra } from "./mastra/index.ts";
import { TransferRequestSchema, formatValidationError } from "./schemas/ledger.ts";

const WorkflowBodySchema = z.strictObject({
  fromBalance: z.int().min(0),
  toBalance: z.int().min(0),
  amount: z.int().min(1),
});

const server = Bun.serve({
  port: 3000,
  routes: {
    "/": index,
    "/health": () => Response.json({ status: "ok" }),
    "/api/validate-transfer": {
      POST: async (req) => {
        const body = await req.json();
        const parsed = TransferRequestSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { error: formatValidationError(parsed.error) },
            { status: 400 },
          );
        }
        return Response.json({ ok: true, request: parsed.data });
      },
    },
    "/api/workflow/transfer": {
      POST: async (req) => {
        const body = await req.json();
        const parsed = WorkflowBodySchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { error: formatValidationError(parsed.error) },
            { status: 400 },
          );
        }
        const workflow = mastra.getWorkflow("transferWorkflow");
        const run = await workflow.createRun();
        const result = await run.start({ inputData: parsed.data });
        return Response.json(result);
      },
    },
  },
});

console.log(\`Rattle-TS server listening on http://localhost:\${server.port}\`);
`,
    );
  }

  if (shell !== "server") {
    writeProjectFile(
      targetDir,
      "scripts/mastra_helper.ts",
      `/**
 * Token-guarded local Bun helper for running Mastra outside the webview.
 * Keep @mastra/* out of src/ui/ so desktop/mobile/HTML bundles stay tiny and key-free.
 */
import * as z from "zod";
import { mastra } from "../src/mastra/index.ts";
import { formatValidationError } from "../src/schemas/ledger.ts";

const token = process.env["RATTLE_HELPER_TOKEN"] ?? crypto.randomUUID();
const port = Number(process.env["RATTLE_HELPER_PORT"] ?? "4111");

const TransferBodySchema = z.strictObject({
  fromBalance: z.int().min(0),
  toBalance: z.int().min(0),
  amount: z.int().min(1),
});

Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") {
      return Response.json({ status: "ok" });
    }
    if (req.headers.get("X-Rattle-Token") !== token) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (url.pathname === "/workflow/transfer" && req.method === "POST") {
      const parsed = TransferBodySchema.safeParse(await req.json());
      if (!parsed.success) {
        return Response.json(
          { error: formatValidationError(parsed.error) },
          { status: 400 },
        );
      }
      const run = await mastra.getWorkflow("transferWorkflow").createRun();
      const result = await run.start({ inputData: parsed.data });
      return Response.json(result);
    }
    return Response.json({ error: "Not Found" }, { status: 404 });
  },
});

console.log(\`Mastra helper listening on http://127.0.0.1:\${port} (X-Rattle-Token: \${token})\`);
`,
    );
  }

  // 10. Tests: unit, Zod 4 boundary, SQLite invariant, and Lean 4 differential oracle
  writeProjectFile(
    targetDir,
    "tests/ledger.test.ts",
    `import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { applyTransfer, sumDown } from "../src/core/ledger.ts";
import {
  parseNonNegInt,
  parsePosInt,
  TransferRequestSchema,
  transferRequestJsonSchema,
} from "../src/schemas/ledger.ts";
import { executeTransfer, openLedgerDb, readAccount, seedAccount } from "../src/storage/db.ts";
import { ledgerTransferTool, ledgerTransferToolPolicy, mastra, transferWorkflow } from "../src/mastra/index.ts";

function runLeanOracle(lines: readonly string[]): Record<string, unknown>[] {
  const exePath = join(process.cwd(), "proofs", ".lake", "build", "bin", "oracle.exe");
  const binPath = join(process.cwd(), "proofs", ".lake", "build", "bin", "oracle");
  const cmd = existsSync(exePath)
    ? [exePath]
    : existsSync(binPath)
      ? [binPath]
      : ["lake", "exe", "oracle"];

  const proc = Bun.spawnSync({
    cmd,
    cwd: join(process.cwd(), "proofs"),
    stdin: new TextEncoder().encode(lines.join("\\n") + "\\n"),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(\`Lean oracle failed: \${new TextDecoder().decode(proc.stderr)}\`);
  }
  return new TextDecoder()
    .decode(proc.stdout)
    .trim()
    .split(/\\r?\\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("Rattle-TS core contracts & Zod 4 boundaries", () => {
  test("Zod 4 rejects invalid inputs and mints branded witnesses", () => {
    expect(() => parsePosInt(0)).toThrow();
    expect(() => parsePosInt(-5)).toThrow();
    expect(() => parsePosInt(1.5)).toThrow();
    expect(() => parseNonNegInt(-1)).toThrow();

    const parsed = TransferRequestSchema.safeParse({
      fromAccountId: "550e8400-e29b-41d4-a716-446655440000",
      toAccountId: "550e8400-e29b-41d4-a716-446655440001",
      amount: 42,
      unexpectedField: true,
    });
    expect(parsed.success).toBe(false);

    const schemaJson = transferRequestJsonSchema();
    expect(schemaJson["type"]).toBe("object");
  });

  test("applyTransfer preserves total supply and rejects overdraft", () => {
    const res = applyTransfer(
      { fromBalance: parseNonNegInt(500), toBalance: parseNonNegInt(100) },
      parsePosInt(150),
    );
    expect(res).toEqual({ ok: true, value: { fromBalance: 350, toBalance: 250 } });

    const overdraft = applyTransfer(
      { fromBalance: parseNonNegInt(50), toBalance: parseNonNegInt(100) },
      parsePosInt(150),
    );
    expect(overdraft).toEqual({ ok: false, error: "insufficientFunds" });
  });

  test("sumDown satisfies closed-form postcondition", () => {
    expect(sumDown(parseNonNegInt(0))).toBe(0);
    expect(sumDown(parseNonNegInt(10))).toBe(55);
  });
});

describe("SQLite STRICT + CHECK state invariants", () => {
  test("database rejects negative balances directly", () => {
    const db = openLedgerDb(":memory:");
    expect(() => seedAccount(db, "a1", "a@example.com", -10)).toThrow();
    expect(() =>
      db.query("INSERT INTO accounts (id, owner_email, balance) VALUES (?1, ?2, ?3);").run(
        "bad",
        "bad@example.com",
        -1,
      ),
    ).toThrow();
    db.close();
  });

  test("executeTransfer commits atomically and re-hydrates via Zod 4", () => {
    const db = openLedgerDb(":memory:");
    seedAccount(db, "a", "a@example.com", 500);
    seedAccount(db, "b", "b@example.com", 200);

    const okRes = executeTransfer(db, "a", "b", 125);
    expect(okRes).toEqual({ ok: true, value: { fromBalance: 375, toBalance: 325 } });
    expect(Number(readAccount(db, "a")?.balance)).toBe(375);
    expect(Number(readAccount(db, "b")?.balance)).toBe(325);

    const errRes = executeTransfer(db, "a", "b", 999);
    expect(errRes).toEqual({ ok: false, error: "insufficientFunds" });
    expect(Number(readAccount(db, "a")?.balance)).toBe(375);
    db.close();
  });
});

describe("Differential oracle: Lean 4 vs TypeScript core", () => {
  test("applyTransfer matches Lean 4 Ledger.transfer across edge cases", () => {
    const cases: readonly { f: number; t: number; a: number }[] = [
      { f: 0, t: 0, a: 1 },
      { f: 100, t: 0, a: 100 },
      { f: 100, t: 50, a: 25 },
      { f: 10, t: 20, a: 11 },
      { f: 999, t: 1, a: 1 },
    ];
    const commands = cases.map((c) => \`transfer \${c.f} \${c.t} \${c.a}\`);
    const leanOutputs = runLeanOracle(commands);
    expect(leanOutputs.length).toBe(cases.length);

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const tsRes = applyTransfer(
        { fromBalance: parseNonNegInt(c.f), toBalance: parseNonNegInt(c.t) },
        parsePosInt(c.a),
      );
      const expected = tsRes.ok
        ? {
            ok: true,
            fromBalance: tsRes.value.fromBalance,
            toBalance: tsRes.value.toBalance,
          }
        : { ok: false, error: tsRes.error };
      expect(leanOutputs[i]).toEqual(expected);
    }
  });

  test("sumDown matches Lean 4 Ledger.sumDown", () => {
    const ns = [0, 1, 5, 10, 25];
    const leanOutputs = runLeanOracle(ns.map((n) => \`sumDown \${n}\`));
    for (let i = 0; i < ns.length; i += 1) {
      const n = ns[i]!;
      expect(leanOutputs[i]).toEqual({ ok: true, value: sumDown(parseNonNegInt(n)) });
    }
  });
});

describe("Mastra verified tools, workflows & agent registry", () => {
  test("ledgerTransferTool delegates to verified core and enforces approval policy", async () => {
    expect(ledgerTransferToolPolicy.requiresConfirmation).toBe(true);
    expect(ledgerTransferTool.execute).toBeDefined();

    const okOut = await ledgerTransferTool.execute?.({
      fromBalance: 500,
      toBalance: 200,
      amount: 150,
    });
    expect(okOut).toEqual({ ok: true, fromBalance: 350, toBalance: 350 });

    const errOut = await ledgerTransferTool.execute?.({
      fromBalance: 50,
      toBalance: 200,
      amount: 150,
    });
    expect(errOut).toEqual({ ok: false, error: "insufficientFunds" });
  });

  test("transferWorkflow runs end-to-end and conserves total supply", async () => {
    const run = await transferWorkflow.createRun();
    const res = await run.start({
      inputData: { fromBalance: 400, toBalance: 100, amount: 75 },
    });
    expect(res.status).toBe("success");
    if (res.status === "success") {
      expect(res.result).toEqual({
        ok: true,
        fromBalance: 325,
        toBalance: 175,
        totalSupply: 500,
      });
    }
  });

  test("mastra registry exposes bounded ledgerAgent and transferWorkflow", () => {
    expect(mastra.getAgent("ledgerAgent").id).toBe("ledger-agent");
    expect(mastra.getWorkflow("transferWorkflow").id).toBe("verified-transfer-workflow");
  });
});
`,
  );

  if (!existsSync(join(targetDir, ".gitignore"))) {
    writeProjectFile(
      targetDir,
      ".gitignore",
      `node_modules/
dist/
proofs/.lake/
*.db
*.db-wal
*.db-shm
`,
    );
  }

  console.log("\nDone! Next steps:");
  console.log("  1. bun install");
  console.log("  2. bun run verify");
  console.log("  3. bun run build");
}

main();
