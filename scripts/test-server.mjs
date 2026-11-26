import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const dataDir = await mkdtemp(path.join(tmpdir(), "allai-e2e-"));
await mkdir(".tools", { recursive: true });
const child = spawn(
  "./dist/allai",
  ["serve", "--data-dir", dataDir, "--listen", "127.0.0.1:18991"],
  { env: { ...process.env, ALLAI_BROWSER_HEADLESS: "1" } },
);
let output = "",
  ready = false;
child.stdout.on("data", async (b) => {
  output += b.toString();
  const key = output.match(/#connect=([0-9a-f]{64})/);
  if (key && !ready) {
    ready = true;
    await writeFile(
      ".tools/test-session.json",
      JSON.stringify({ token: key[1], dataDir }),
      { mode: 0o600 },
    );
    console.log("ALLAI_TEST_READY");
  }
});
child.stderr.pipe(process.stderr);
async function stop() {
  child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), 3000).unref();
  await rm(".tools/test-session.json", { force: true });
}
process.on("SIGTERM", () => {
  stop();
});
process.on("SIGINT", () => {
  stop();
});
child.on("exit", async (code) => {
  await rm(dataDir, { recursive: true, force: true });
  process.exit(code || 0);
});
