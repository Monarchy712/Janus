import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { RPC_ENV_VARS } from "../lib/chains.js";
import { log } from "../lib/log.js";

/**
 * Hookless calibration of a committed tape (P3-T2): runs `forge test --match-contract CalibrateTest` with
 * JANUS_TAPE_DIR set. Offline — the RPC URL is never passed to forge. Returns the calibration summary.
 */
export function runCalibrate(tapeDir: string) {
  if (!existsSync(join(tapeDir, "meta.json"))) throw new Error(`${tapeDir} is not a tape directory (no meta.json)`);
  const env: NodeJS.ProcessEnv = { ...process.env, JANUS_TAPE_DIR: tapeDir };
  for (const k of RPC_ENV_VARS) delete env[k];
  const args = ["test", "--match-contract", "CalibrateTest", "-vv"];
  log("calibrate.forge", { tape: tapeDir, args });
  const r = spawnSync("forge", args, { encoding: "utf8", env, maxBuffer: 64 << 20 });
  const out = join("reports/calibration", basename(tapeDir), "calibration.json");
  const passed = r.status === 0 && /\[PASS\] test_calibrate_hookless_exact/.test(r.stdout);
  const summary = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
  return { passed, stdout: r.stdout, stderr: r.stderr, report: out, summary };
}
