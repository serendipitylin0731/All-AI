import { readFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const vsceManifestPath = require.resolve("@vscode/vsce/package.json");
const vsceManifest = JSON.parse(readFileSync(vsceManifestPath, "utf8"));
const cli = path.join(path.dirname(vsceManifestPath), vsceManifest.bin.vsce);
const output = path.join(root, "..", "dist", `${manifest.name}-${manifest.version}.vsix`);
mkdirSync(path.dirname(output), { recursive: true });
const result = spawnSync(process.execPath, [cli, "package", "--no-dependencies", "--out", output], {
  cwd: root,
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
