/**
 * Rattle-TS Proof-Gated Verification Runner.
 *
 * Usage:
 *   bun run scripts/rattle_verify.ts [--project <dir>] [--fast]
 *
 * ts-stack copy (from ~/.gemini/config/skills/rattle-ts-stack), changes:
 *   - `@lean` / `leanTheorem` citations are read only from the export's own comment block / contract
 *     (the original could borrow a neighbouring export's citation).
 *   - `--fast` runs Gates 1-2 only.
 *
 * Enforces five gates (fails non-zero on any violation):
 *   1. Strict pure TypeScript subset audit for `src/core/` (excluding `contracts.ts`),
 *      mandatory `@lean <Module>.<theorem>` citation on every export, and
 *      Mastra boundary audit (`@mastra/*` banned from `src/core/` & `src/ui/`,
 *      no `any` in `src/mastra/`, `inputSchema` + `outputSchema` on every `createTool`).
 *   2. Lean 4 proof audit for `proofs/` (zero `sorry`, `admit`, `axiom`) and
 *      cross-reference resolution against every cited `@lean` theorem.
 *   3. Strict TypeScript typecheck (`tsc --noEmit`).
 *   4. Lean 4 kernel build (`lake build` in `proofs/`).
 *   5. Test suite & differential oracle (`bun test`).
 */

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

interface Violation {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly snippet: string;
}

interface LeanCitation {
  readonly file: string;
  readonly line: number;
  readonly symbol: string;
  readonly ref: string;
}

function parseProjectArg(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--project" && argv[i + 1] !== undefined) {
      return resolve(argv[i + 1]!);
    }
  }
  return process.cwd();
}

function walkFiles(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === ".lake" || entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkFiles(full, ext));
    } else if (entry.endsWith(ext)) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Replaces JS/TS comments with spaces while preserving string literal contents
 * (used for import-specifier isolation checks such as `@mastra/` and `bun:sqlite`).
 */
function stripTsCommentsOnly(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Replaces JS/TS comments and string literal bodies with spaces while
 * preserving exact newlines so line numbers remain accurate.
 */
function stripTsCommentsAndStrings(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < n && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < n) {
          out += src[i + 1] === "\n" ? "\n " : "  ";
          i += 2;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += quote;
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Replaces Lean 4 line comments (`-- ...`) and nested block comments (`/- ... -/`)
 * with spaces while preserving line structure.
 */
function stripLeanComments(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "-" && next === "-") {
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "-") {
      let depth = 1;
      out += "  ";
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === "/" && src[i + 1] === "-") {
          depth += 1;
          out += "  ";
          i += 2;
        } else if (src[i] === "-" && src[i + 1] === "/") {
          depth -= 1;
          out += "  ";
          i += 2;
        } else {
          out += src[i] === "\n" ? "\n" : " ";
          i += 1;
        }
      }
      continue;
    }
    if (ch === '"') {
      out += '"';
      i += 1;
      while (i < n && src[i] !== '"') {
        if (src[i] === "\\" && i + 1 < n) {
          out += src[i + 1] === "\n" ? "\n " : "  ";
          i += 2;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += '"';
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function lineOfIndex(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i += 1) {
    if (src[i] === "\n") line += 1;
  }
  return line;
}

const FORBIDDEN_CORE_RULES: readonly { rule: string; pattern: RegExp }[] = [
  { rule: "no-any", pattern: /:\s*any\b|<any\b[^>]*>|\bas\s+any\b/g },
  { rule: "no-type-assertion", pattern: /\bas\s+(?!const\b)[A-Za-z_]/g },
  { rule: "no-non-null-assertion", pattern: /[A-Za-z0-9_)\]]!\s*(?:\.|\[|\(|;|,|$)/gm },
  { rule: "no-class", pattern: /\bclass\b/g },
  { rule: "no-async", pattern: /\basync\b/g },
  { rule: "no-await", pattern: /\bawait\b/g },
  { rule: "no-throw", pattern: /\bthrow\b/g },
  { rule: "no-try", pattern: /\btry\b/g },
  { rule: "no-let-use-const-or-loopWithInvariant", pattern: /\blet\b/g },
  { rule: "no-math-random", pattern: /\bMath\.random\b/g },
  { rule: "no-date-now", pattern: /\bDate\.now\b/g },
  { rule: "no-fetch", pattern: /\bfetch\s*\(/g },
  { rule: "no-localStorage", pattern: /\blocalStorage\b/g },
  { rule: "no-dom-document", pattern: /\bdocument\./g },
  { rule: "no-dom-window", pattern: /\bwindow\./g },
  { rule: "no-unsafeMintBrand-in-core", pattern: /\bunsafeMintBrand\b/g },
  {
    rule: "no-mutating-array-method",
    pattern: /\.(?:push|pop|shift|unshift|splice|sort|reverse)\s*\(/g,
  },
];

const FORBIDDEN_CORE_IMPORT_RULES: readonly { rule: string; pattern: RegExp }[] = [
  { rule: "no-bun-sqlite", pattern: /["'`]bun:sqlite["'`]/g },
  { rule: "no-mastra-in-core", pattern: /["'`]@mastra\//g },
];

function auditCoreSubset(projectDir: string): {
  violations: Violation[];
  citations: LeanCitation[];
} {
  const coreDir = join(projectDir, "src", "core");
  const files = walkFiles(coreDir, ".ts").filter(
    (f) => !f.endsWith("contracts.ts") && !f.endsWith(".test.ts"),
  );
  const violations: Violation[] = [];
  const citations: LeanCitation[] = [];

  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    const commentsOnlyStripped = stripTsCommentsOnly(raw);
    const stripped = stripTsCommentsAndStrings(raw);
    const rel = relative(projectDir, file);
    const rawLines = raw.split(/\r?\n/);

    // Check forbidden import specifiers (strings kept)
    for (const { rule, pattern } of FORBIDDEN_CORE_IMPORT_RULES) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(commentsOnlyStripped)) !== null) {
        const line = lineOfIndex(commentsOnlyStripped, match.index);
        violations.push({
          file: rel,
          line,
          rule,
          snippet: (rawLines[line - 1] ?? "").trim(),
        });
      }
    }

    // Check forbidden constructs
    for (const { rule, pattern } of FORBIDDEN_CORE_RULES) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(stripped)) !== null) {
        const line = lineOfIndex(stripped, match.index);
        violations.push({
          file: rel,
          line,
          rule,
          snippet: (rawLines[line - 1] ?? "").trim(),
        });
      }
    }

    // Check `unsafeMintBrand` is never imported in src/core/ either (already caught by identifier scan).
    // Check `export const` / `export function` carry `@lean` or `leanTheorem`.
    const exportRe = /\bexport\s+(?:const|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g;
    exportRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = exportRe.exec(stripped)) !== null) {
      const symbol = m[1]!;
      const line = lineOfIndex(stripped, m.index);

      // ts-stack fix: only the comment block *directly* above this export counts, so an uncited
      // export can't borrow a neighbour's `@lean` (the original looked back a flat 12 lines).
      const header: string[] = [];
      for (let i = line - 2; i >= 0; i -= 1) {
        const t = (rawLines[i] ?? "").trim();
        if (!(t.startsWith("*") || t.startsWith("/*") || t.startsWith("//") || t.endsWith("*/"))) break;
        header.unshift(t);
      }
      const jsdocMatch = /@lean\s+([A-Za-z_][A-Za-z0-9_.]*)/.exec(header.join("\n"));

      // Look forward for `leanTheorem: "Module.theorem"` inside contract({...}), up to 16 lines
      // but stopping at the next export (ts-stack fix: same borrowing problem going forward).
      const forward: string[] = [];
      for (let i = line - 1; i < Math.min(rawLines.length, line + 16); i += 1) {
        if (i > line - 1 && /^\s*export\s/.test(rawLines[i] ?? "")) break;
        forward.push(rawLines[i] ?? "");
      }
      const forwardChunk = forward.join("\n");
      const contractMatch = /leanTheorem\s*:\s*["'`]([A-Za-z_][A-Za-z0-9_.]*)["'`]/.exec(
        forwardChunk,
      );

      const ref = jsdocMatch?.[1] ?? contractMatch?.[1];
      if (!ref) {
        violations.push({
          file: rel,
          line,
          rule: "missing-lean-citation",
          snippet: `export '${symbol}' must cite a Lean 4 theorem via /** @lean Module.theorem */ or leanTheorem: "Module.theorem"`,
        });
      } else {
        citations.push({ file: rel, line, symbol, ref });
      }
    }
  }

  return { violations, citations };
}

function auditMastraAndUiBoundaries(projectDir: string): {
  violations: Violation[];
  mastraFiles: number;
} {
  const violations: Violation[] = [];

  // Prevent server/Bun Mastra runtimes or keys from leaking into browser UI bundles.
  const uiFiles = walkFiles(join(projectDir, "src", "ui"), ".ts");
  for (const file of uiFiles) {
    const raw = readFileSync(file, "utf8");
    const noComments = stripTsCommentsOnly(raw);
    const rel = relative(projectDir, file);
    const rawLines = raw.split(/\r?\n/);
    const mastraImportRe = /["'`]@mastra\//g;
    let match: RegExpExecArray | null;
    while ((match = mastraImportRe.exec(noComments)) !== null) {
      const line = lineOfIndex(noComments, match.index);
      violations.push({
        file: rel,
        line,
        rule: "no-mastra-in-browser-ui",
        snippet: (rawLines[line - 1] ?? "").trim(),
      });
    }
  }

  // Enforce strict schemas and zero `any` inside src/mastra/.
  const mastraFiles = walkFiles(join(projectDir, "src", "mastra"), ".ts");
  const anyRe = /:\s*any\b|<any\b[^>]*>|\bas\s+any\b/g;
  for (const file of mastraFiles) {
    const raw = readFileSync(file, "utf8");
    const stripped = stripTsCommentsAndStrings(raw);
    const rel = relative(projectDir, file);
    const rawLines = raw.split(/\r?\n/);

    anyRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = anyRe.exec(stripped)) !== null) {
      const line = lineOfIndex(stripped, match.index);
      violations.push({
        file: rel,
        line,
        rule: "no-any-in-mastra",
        snippet: (rawLines[line - 1] ?? "").trim(),
      });
    }

    const normalized = rel.replace(/\\/g, "/");
    if (normalized.includes("src/mastra/tools/") && /\bcreateTool\s*\(/.test(stripped)) {
      if (!/\binputSchema\s*:/.test(stripped)) {
        violations.push({
          file: rel,
          line: 1,
          rule: "mastra-tool-missing-inputSchema",
          snippet: "Every createTool(...) in src/mastra/tools/ must declare inputSchema",
        });
      }
      if (!/\boutputSchema\s*:/.test(stripped)) {
        violations.push({
          file: rel,
          line: 1,
          rule: "mastra-tool-missing-outputSchema",
          snippet: "Every createTool(...) in src/mastra/tools/ must declare outputSchema",
        });
      }
    }
  }

  return { violations, mastraFiles: mastraFiles.length };
}

function collectLeanTheorems(projectDir: string): {
  violations: Violation[];
  theorems: Set<string>;
} {
  const proofsDir = join(projectDir, "proofs");
  const files = walkFiles(proofsDir, ".lean");
  const violations: Violation[] = [];
  const theorems = new Set<string>();

  if (files.length === 0) {
    violations.push({
      file: "proofs/",
      line: 1,
      rule: "missing-lean-proofs",
      snippet: "No .lean files found under proofs/",
    });
    return { violations, theorems };
  }

  const forbiddenLean: readonly { rule: string; pattern: RegExp }[] = [
    { rule: "no-sorry", pattern: /\bsorry\b/g },
    { rule: "no-admit", pattern: /\badmit\b/g },
    { rule: "no-axiom", pattern: /\baxiom\b/g },
  ];

  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    const stripped = stripLeanComments(raw);
    const rel = relative(projectDir, file);
    const rawLines = raw.split(/\r?\n/);

    for (const { rule, pattern } of forbiddenLean) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(stripped)) !== null) {
        const line = lineOfIndex(stripped, match.index);
        violations.push({
          file: rel,
          line,
          rule,
          snippet: (rawLines[line - 1] ?? "").trim(),
        });
      }
    }

    // Track simple namespace stack and collect `theorem` declarations
    const lines = stripped.split(/\r?\n/);
    const nsStack: string[] = [];
    for (const l of lines) {
      const nsOpen = /^\s*namespace\s+([A-Za-z_][A-Za-z0-9_.]*)/.exec(l);
      if (nsOpen?.[1]) {
        nsStack.push(nsOpen[1]);
        continue;
      }
      const nsClose = /^\s*end\s+([A-Za-z_][A-Za-z0-9_.]*)/.exec(l);
      if (nsClose?.[1] && nsStack.length > 0 && nsStack[nsStack.length - 1] === nsClose[1]) {
        nsStack.pop();
        continue;
      }
      const thm = /^\s*(?:private\s+|protected\s+)?theorem\s+([A-Za-z_][A-Za-z0-9_']*)/.exec(l);
      if (thm?.[1]) {
        const name = thm[1];
        theorems.add(name);
        if (nsStack.length > 0) {
          theorems.add(`${nsStack.join(".")}.${name}`);
        }
      }
    }
  }

  return { violations, theorems };
}

function runCommand(cmd: string[], cwd: string): { ok: boolean; output: string } {
  const proc = Bun.spawnSync({
    cmd,
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = new TextDecoder().decode(proc.stdout);
  const stderr = new TextDecoder().decode(proc.stderr);
  const combined = `${stdout}${stderr}`.trim();
  return { ok: proc.exitCode === 0, output: combined };
}

function printViolations(violations: readonly Violation[]): void {
  for (const v of violations) {
    console.error(`    - ${v.file}:${v.line} [${v.rule}] ${v.snippet}`);
  }
}

function main(): void {
  const projectDir = parseProjectArg(process.argv.slice(2));
  console.log(`Rattle-TS Verification Gate -> ${projectDir}`);

  let failed = false;

  // Gate 1: Core subset & Mastra boundary audit
  const core = auditCoreSubset(projectDir);
  const mastraAudit = auditMastraAndUiBoundaries(projectDir);
  const gate1Violations = [...core.violations, ...mastraAudit.violations];
  if (gate1Violations.length === 0) {
    const mastraNote =
      mastraAudit.mastraFiles > 0 ? `, ${mastraAudit.mastraFiles} Mastra file(s)` : "";
    console.log(
      `[PASS] Gate 1: Core TS subset & Mastra boundary audit (${core.citations.length} @lean exports${mastraNote})`,
    );
  } else {
    console.error(
      `[FAIL] Gate 1: Core TS subset & Mastra boundary audit (${gate1Violations.length} violation(s))`,
    );
    printViolations(gate1Violations);
    failed = true;
  }

  // Gate 2: Lean proof audit + citation resolution
  const lean = collectLeanTheorems(projectDir);
  const missingCitations: Violation[] = [];
  for (const cite of core.citations) {
    const shortName = cite.ref.includes(".")
      ? cite.ref.slice(cite.ref.lastIndexOf(".") + 1)
      : cite.ref;
    if (!lean.theorems.has(cite.ref) && !lean.theorems.has(shortName)) {
      missingCitations.push({
        file: cite.file,
        line: cite.line,
        rule: "unresolved-lean-theorem",
        snippet: `export '${cite.symbol}' cites missing Lean theorem '${cite.ref}'`,
      });
    }
  }
  const leanViolations = [...lean.violations, ...missingCitations];
  if (leanViolations.length === 0) {
    console.log(
      `[PASS] Gate 2: Lean 4 proof audit (0 sorry/admit/axiom, ${lean.theorems.size} theorem refs resolved)`,
    );
  } else {
    console.error(`[FAIL] Gate 2: Lean 4 proof audit (${leanViolations.length} violation(s))`);
    printViolations(leanViolations);
    failed = true;
  }

  // ts-stack addition: `--fast` stops after the static audits (Gates 1-2, sub-second) for per-edit hooks.
  if (process.argv.includes("--fast")) {
    if (failed) {
      console.error("\nRattle-TS fast audit FAILED (Gates 1-2).");
      process.exit(1);
    }
    console.log("\nRattle-TS fast audit passed (Gates 1-2 only; run the full verify before building).");
    return;
  }

  // Gate 3: TypeScript strict typecheck
  const tsc = runCommand(["bunx", "tsc", "--noEmit"], projectDir);
  if (tsc.ok) {
    console.log("[PASS] Gate 3: TypeScript strict typecheck (tsc --noEmit)");
  } else {
    console.error("[FAIL] Gate 3: TypeScript strict typecheck (tsc --noEmit)");
    if (tsc.output) console.error(tsc.output.split(/\r?\n/).map((l) => `    ${l}`).join("\n"));
    failed = true;
  }

  // Gate 4: Lean 4 kernel verification
  const proofsDir = join(projectDir, "proofs");
  if (existsSync(join(proofsDir, "lakefile.toml")) || existsSync(join(proofsDir, "lakefile.lean"))) {
    const lake = runCommand(["lake", "build"], proofsDir);
    if (lake.ok) {
      console.log("[PASS] Gate 4: Lean 4 kernel verification (lake build)");
    } else {
      console.error("[FAIL] Gate 4: Lean 4 kernel verification (lake build)");
      if (lake.output) console.error(lake.output.split(/\r?\n/).map((l) => `    ${l}`).join("\n"));
      failed = true;
    }
  } else {
    console.error("[FAIL] Gate 4: Lean 4 kernel verification (missing proofs/lakefile.toml)");
    failed = true;
  }

  // Gate 5: Bun test suite (includes differential Lean oracle checks)
  const testRes = runCommand(["bun", "test"], projectDir);
  if (testRes.ok) {
    console.log("[PASS] Gate 5: Tests & differential Lean oracle (bun test)");
  } else {
    console.error("[FAIL] Gate 5: Tests & differential Lean oracle (bun test)");
    if (testRes.output)
      console.error(testRes.output.split(/\r?\n/).map((l) => `    ${l}`).join("\n"));
    failed = true;
  }

  if (failed) {
    console.error("\nRattle-TS verification FAILED. Production build is blocked.");
    process.exit(1);
  }
  console.log("\nRattle-TS verification PASSED. Safe to strip runtime contracts in production build.");
}

main();
