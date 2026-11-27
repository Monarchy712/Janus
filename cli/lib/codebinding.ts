import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Code paths bound into the canonical tearsheet hash (ADR-022). Docs are deliberately absent. */
export const CODE_PATHS = [
  "src",
  "cli",
  "test",
  "examples",
  "schemas",
  "foundry.toml",
  "remappings.txt",
  "package.json",
  "package-lock.json",
  "janus.config.json",
] as const;
export const SUBMODULES = ["lib/forge-std", "lib/v4-core"] as const;

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: env ?? process.env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

export interface CodeBinding {
  /** git object id (tree or blob) of each path's content in the working tree */
  paths: Record<string, string>;
  /** commit recorded for each submodule; `checkedOut` must equal it */
  submodules: Record<string, { recorded: string; checkedOut: string }>;
}

/**
 * Content hashes of the code paths as they are on disk (not as committed): a temporary index is built from HEAD
 * plus the working tree (respecting .gitignore) and written as a tree, so uncommitted code changes are bound too,
 * while commits that only touch docs leave every hash unchanged. The real index is never modified.
 */
export function codeBinding(extraPaths: string[], cwd = process.cwd(), paths: readonly string[] = CODE_PATHS): CodeBinding {
  const dir = mkdtempSync(join(tmpdir(), "janus-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
    git(cwd, ["read-tree", "HEAD"], env);
    const all = [...paths, ...extraPaths].filter((p) => existsSync(join(cwd, p)));
    if (all.length) git(cwd, ["add", "-A", "--", ...all], env);
    const tree = git(cwd, ["write-tree"], env);
    const out: CodeBinding = { paths: {}, submodules: {} };
    for (const p of [...paths, ...extraPaths]) {
      const r = spawnSync("git", ["rev-parse", `${tree}:${p}`], { cwd, encoding: "utf8" });
      out.paths[p] = r.status === 0 ? r.stdout.trim() : "absent";
    }
    for (const s of SUBMODULES) {
      if (!existsSync(join(cwd, s))) continue;
      const line = git(cwd, ["ls-tree", "HEAD", s]); // "160000 commit <sha>\t<path>"
      const recorded = line.split(/\s+/)[2] ?? "";
      const checkedOut = git(join(cwd, s), ["rev-parse", "HEAD"]);
      out.submodules[s] = { recorded, checkedOut };
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
