import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeBinding } from "../lib/codebinding.js";

const g = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
};

function repo() {
  const d = mkdtempSync(join(tmpdir(), "janus-cb-"));
  g(d, "init", "-q");
  mkdirSync(join(d, "src"));
  writeFileSync(join(d, "src", "A.sol"), "contract A {}\n");
  writeFileSync(join(d, "README.md"), "# docs\n");
  writeFileSync(join(d, "foundry.toml"), "[profile.default]\n");
  g(d, "add", "-A");
  g(d, "commit", "-q", "-m", "init");
  return d;
}
const paths = ["src", "foundry.toml"];

describe("code binding (ADR-022)", () => {
  it("ignores docs-only commits", () => {
    const d = repo();
    const before = codeBinding([], d, paths);
    writeFileSync(join(d, "README.md"), "# docs, edited\n");
    g(d, "commit", "-qam", "docs only");
    expect(codeBinding([], d, paths)).toEqual(before);
  });

  it("changes with a committed code change", () => {
    const d = repo();
    const before = codeBinding([], d, paths);
    writeFileSync(join(d, "src", "A.sol"), "contract A { uint x; }\n");
    g(d, "commit", "-qam", "code");
    expect(codeBinding([], d, paths).paths["src"]).not.toBe(before.paths["src"]);
  });

  it("binds uncommitted code changes and new files, without touching the real index", () => {
    const d = repo();
    const before = codeBinding([], d, paths);
    writeFileSync(join(d, "src", "B.sol"), "contract B {}\n");
    const after = codeBinding([], d, paths);
    expect(after.paths["src"]).not.toBe(before.paths["src"]);
    const st = spawnSync("git", ["status", "--porcelain"], { cwd: d, encoding: "utf8" }).stdout;
    expect(st).toContain("?? src/B.sol"); // still untracked: the real index was not modified
  });
});
