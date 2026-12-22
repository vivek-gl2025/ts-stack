// PostToolUse: check the project of the file just edited. Exit 2 = errors go back to Claude.
//  .ts/.tsx → tsc --noEmit (nearest tsconfig);  .lean → lake env lean <file>.
//  Rattle projects (src/core/contracts.ts + proofs/) → also the rattle fast audit (Gates 1-2:
//  pure-core subset, @lean citations, Mastra boundaries, no sorry/admit/axiom). The full
//  5-gate verify (tsc, lake build, bun test + Lean oracle) is /ts-check.
import { existsSync } from "node:fs";
import { dirname, join, extname } from "node:path";
import { homedir } from "node:os";

const input = JSON.parse(await Bun.stdin.text());
const file: string | undefined = input?.tool_input?.file_path;
if (!file) process.exit(0);
const ext = extname(file);
const isTs = [".ts", ".tsx", ".mts", ".cts"].includes(ext);
const isLean = ext === ".lean";
if (!isTs && !isLean) process.exit(0);

function findUp(...markers: string[]): string | null {
  for (let d = dirname(file!); ; d = dirname(d)) {
    if (markers.some((m) => existsSync(join(d, m)))) return d;
    if (dirname(d) === d) return null;
  }
}

async function run(label: string, cmd: string[], cwd: string) {
  const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  if ((await p.exited) !== 0) {
    console.error(`ts-stack: ${label} failed (after editing ${file}):\n${out.trim().slice(-4000)}`);
    process.exit(2);
  }
}

if (isTs) {
  const root = findUp("tsconfig.json");
  const tsc = root && join(root, "node_modules", "typescript", "bin", "tsc");
  // ponytail: whole-project tsc per edit; switch to `tsc -b` incremental if projects get big.
  if (tsc && existsSync(tsc)) await run("tsc", ["bun", tsc, "--noEmit", "--pretty", "false", "-p", root!], root!);
} else {
  const lake = findUp("lakefile.lean", "lakefile.toml");
  if (lake) await run("lean", ["lake", "env", "lean", file], lake);
}

const proj = findUp("package.json");
if (proj && existsSync(join(proj, "src", "core", "contracts.ts")) && existsSync(join(proj, "proofs"))) {
  const verify = join(homedir(), ".claude", "skills", "ts-stack", "scripts", "rattle_verify.ts");
  await run("rattle fast audit (Gates 1-2)", ["bun", verify, "--project", proj, "--fast"], proj);
}
