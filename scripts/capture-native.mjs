import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
const data = await mkdtemp(path.join(tmpdir(), "allai-native-ui-"));
const child = spawn("./dist/allai", [
  "serve",
  "--data-dir",
  data,
  "--listen",
  "127.0.0.1:18994",
]);
let output = "";
const ready = new Promise((resolve, reject) => {
  child.stdout.on("data", (b) => {
    output += b.toString();
    const key = output.match(/#connect=([a-f0-9]{64})/);
    if (key) resolve(key[1]);
  });
  child.once("error", reject);
  child.once("exit", (code) => reject(new Error("server exited " + code)));
});
const browser = await chromium.launch({ headless: true });
try {
  const token = await ready;
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  page.setDefaultTimeout(40000);
  await page.goto("http://127.0.0.1:18994/#connect=" + token);
  await page.locator("#app").waitFor({ state: "visible" });
  await page.getByRole("button", { name: "会话选项", exact: true }).click();
  await page
    .locator('#new-version option[value="gpt-6.2-sol"]')
    .waitFor({ state: "attached" });
  await page.locator("#new-version").selectOption("gpt-6.2-sol");
  await page.locator("[name=sandbox]").selectOption("read-only");
  await page.getByRole("button", { name: "创建会话", exact: true }).click();
  await page.locator("#composer-model").waitFor({ state: "visible" });
  await page.locator("#effort").selectOption("high");
  await page.locator("#speed-control").click();
  await page.screenshot({
    path: "docs/screenshots/native-options.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "归档会话", exact: true }).click();
  console.log(
    "Captured actual Codex catalog and options; no model turn sampled.",
  );
} finally {
  await browser.close();
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
  await rm(data, { recursive: true, force: true });
}
