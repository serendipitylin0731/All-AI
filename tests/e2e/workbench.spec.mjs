import { test, expect } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
let mock;
let apiRequests = [];
const catalog = [
  {
    id: "gpt-test-v1",
    model: "gpt-test-v1",
    displayName: "GPT v1",
    isDefault: true,
    defaultReasoningEffort: "low",
    supportedReasoningEfforts: ["low", "high", "ultra"],
    serviceTiers: [
      { id: "priority", name: "Fast" },
      { id: "ultrafast", name: "Ultrafast" },
    ],
  },
  {
    id: "gpt-test-v2",
    model: "gpt-test-v2",
    displayName: "GPT v2",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium", "high"],
    serviceTiers: [],
  },
];
test.beforeAll(async () => {
  mock = createServer((req, res) => {
    if (req.url.startsWith("/v1/weather")) {
      apiRequests.push({ url: req.url, auth: req.headers["x-api-key"] });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ city: "测试城市", temperature: 23 }));
      return;
    }
    if (req.url === "/login" && req.method === "POST") {
      let text = "";
      req.on("data", (b) => (text += b));
      req.on("end", () => {
        const form = new URLSearchParams(text);
        if (
          form.get("username") !== "local-user" ||
          form.get("password") !== "local-password"
        ) {
          res.writeHead(401);
          res.end("login failed");
          return;
        }
        // Reproduce a real network response, so a click cannot race its preview.
        setTimeout(() => {
          res.writeHead(303, {
            "Set-Cookie": "test_session=ok; Path=/; HttpOnly; Max-Age=86400",
            Location: "/account",
          });
          res.end();
        }, 500);
      });
      return;
    }
    if (
      req.url === "/account" &&
      req.headers.cookie?.includes("test_session=ok")
    ) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<h1>已登录测试网站</h1><button>本地操作按钮</button>");
      return;
    }
    if (req.url === "/login") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        '<form action="/login" method="POST"><label>账号<input name="username"></label><label>密码<input name="password" type="password"></label><button type="submit">登录</button></form>',
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => mock.listen(18992, "127.0.0.1", r));
});
test.afterAll(async () => {
  await new Promise((r) => mock.close(r));
});
test.beforeEach(async ({ page }) => {
  const { token } = JSON.parse(
    await readFile(".tools/test-session.json", "utf8"),
  );
  await page.goto("/#connect=" + token);
  await expect(page.locator("#app")).toBeVisible();
});
async function mockNative(page) {
  const calls = [];
  const threads = [];
  let serial = 0;
  await page.route("**/api/devices/local/rpc", async (route) => {
    const { method, params } = route.request().postDataJSON();
    calls.push({ method, params });
    let result = {};
    if (method === "model/list") result = { data: catalog };
    if (method === "thread/start") {
      const thread = {
        id: "gpt-ui-" + ++serial,
        cwd: params.cwd,
        name: "GPT 测试会话 " + serial,
        createdAt: Math.floor(Date.now() / 1000),
      };
      threads.push(thread);
      result = {
        thread,
        model: params.model || "gpt-test-v1",
        reasoningEffort: params.config?.model_reasoning_effort || "low",
        serviceTier: "default",
      };
    }
    if (method === "thread/list") result = { data: threads };
    if (method === "thread/resume" || method === "thread/read")
      result = {
        thread: { ...threads.find((t) => t.id === params.threadId), turns: [] },
        model: "gpt-test-v1",
        reasoningEffort: "low",
      };
    if (method === "thread/turns/list") result = { data: [] };
    if (method === "thread/goal/get") result = { goal: null };
    if (method === "turn/start")
      result = { turn: { id: "turn-ui", status: "inProgress" } };
    await route.fulfill({ json: { result } });
  });
  return { calls, threads };
}
async function createNative(page) {
  await page.getByRole("button", { name: "会话选项", exact: true }).click();
  await page
    .locator('#new-version option[value="gpt-test-v1"]')
    .waitFor({ state: "attached" });
  await page.locator("#new-version").selectOption("gpt-test-v1");
  await page.getByRole("button", { name: "创建会话", exact: true }).click();
  await expect(page.locator("#conversation")).toBeVisible();
}

test("GPT-only shell and API vault save, configure and test a website API", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(
    page.getByRole("heading", { name: "有什么可以帮忙的？" }),
  ).toBeVisible();
  await expect(page.locator("#home-provider")).toBeHidden();
  await mkdir("docs/screenshots", { recursive: true });
  await page.screenshot({
    path: "docs/screenshots/desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "工具", exact: true }).click();
  await page.getByRole("button", { name: "添加 API", exact: true }).click();
  await page.locator("[name=name]").fill("网站天气 API");
  await page.locator("[name=baseUrl]").fill("http://127.0.0.1:18992/v1");
  await page.locator("[name=description]").fill("查询天气，供 GPT 参考");
  await page.locator("[name=authType]").selectOption("header");
  await page.locator("[name=authHeader]").fill("X-API-Key");
  await page.locator("[name=apiKey]").fill("test-api-secret");
  await page.locator("[name=enabled]").check();
  await page.getByRole("button", { name: "保存 API", exact: true }).click();
  const card = page
    .locator(".provider-card")
    .filter({ hasText: "网站天气 API" });
  await expect(card).toContainText("GPT 可调用");
  await expect(
    page.getByRole("button", { name: "开始对话", exact: true }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "管理接口", exact: true }).click();
  await page.locator("[name=operationId]").fill("weather");
  await page.locator("[name=operationName]").fill("查询天气");
  await page.locator("[name=path]").fill("/weather");
  await page.locator("[name=description]").fill("用户询问天气时调用");
  await page.locator("[name=parameters]").fill("query.city：城市名");
  await page.getByRole("button", { name: "保存接口", exact: true }).click();
  await card.getByRole("button", { name: "测试接口", exact: true }).click();
  await page.locator("[name=query]").fill('{"city":"测试城市"}');
  await page.getByRole("button", { name: "发送测试请求", exact: true }).click();
  await expect(page.locator("#provider-api-result")).toContainText("23");
  expect(apiRequests.at(-1).auth).toBe("test-api-secret");
  await page.locator("#modal-close").click();
  await page.reload();
  await page.getByRole("button", { name: "工具", exact: true }).click();
  await expect(card).toContainText("1 个接口");
  const raw = await page.evaluate(
    async () => await (await fetch("/api/providers")).text(),
  );
  expect(raw).not.toContain("test-api-secret");
  expect(errors).toEqual([]);
});

test("interactive terminal, reconnect, file browser and settings", async ({
  page,
}) => {
  await page.getByRole("button", { name: "打开终端", exact: true }).click();
  await expect(page.locator(".xterm")).toBeVisible();
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type("printf 'allai-browser-terminal-ok\\n'");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows")).toContainText(
    "allai-browser-terminal-ok",
  );
  await page.getByRole("button", { name: "收起面板" }).click();
  await page.getByRole("button", { name: "打开终端", exact: true }).click();
  await expect(page.locator(".xterm-rows")).toContainText(
    "allai-browser-terminal-ok",
  );
  await page.locator("#files-tab").click();
  await expect(page.locator("#file-entries")).toContainText("go.mod");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.locator("#runtime-stats")).toContainText("MiB");
  await page.locator("#auto-check").uncheck();
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.reload();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.locator("#auto-check")).not.toBeChecked();
});

test("phone layout has direct GPT version and thought controls", async ({
  page,
}) => {
  await mockNative(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#menu-toggle")).toBeVisible();
  await page.screenshot({
    path: "docs/screenshots/mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  await createNative(page);
  await expect(page.locator("#composer-model")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "思考强度", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test("home starts GPT directly with selected version and thinking strength", async ({
  page,
}) => {
  const { calls } = await mockNative(page);
  await page.locator("#home-version").focus();
  await page
    .locator('#home-version option[value="gpt-test-v1"]')
    .waitFor({ state: "attached" });
  await page.locator("#home-version").selectOption("gpt-test-v1");
  await page.locator("#home-effort").selectOption("high");
  await page.locator("#home-prompt").fill("直接开始 GPT 会话");
  await page.getByRole("button", { name: "开始对话", exact: true }).click();
  await expect(page.locator("#conversation")).toBeVisible();
  await expect(page.locator("#modal")).not.toBeVisible();
  await expect
    .poll(() => calls.find((c) => c.method === "turn/start"))
    .toBeTruthy();
  const start = calls.find((c) => c.method === "thread/start");
  expect(start.params.model).toBe("gpt-test-v1");
  expect(start.params.config.model_reasoning_effort).toBe("high");
  expect(calls.some((c) => c.method === "thread/resume")).toBeFalsy();
});

test("new GPT sessions do not resume before their first message", async ({
  page,
}) => {
  const { calls } = await mockNative(page);
  await createNative(page);
  await expect(page.locator("#messages")).toContainText("发送消息开始对话");
  expect(
    calls.some(
      (c) => c.method === "thread/resume" || c.method === "thread/turns/list",
    ),
  ).toBeFalsy();
});

test("PWA caches the static shell without account or API data", async ({
  page,
}) => {
  await expect
    .poll(() =>
      page.evaluate(
        async () => !!(await navigator.serviceWorker.getRegistration())?.active,
      ),
    )
    .toBeTruthy();
  const paths = await page.evaluate(async () => {
    const paths = [];
    for (const key of await caches.keys())
      for (const req of await (await caches.open(key)).keys())
        paths.push(new URL(req.url).pathname);
    return paths;
  });
  expect(paths).toContain("/app.js");
  expect(paths).toContain("/icon-512.png");
  expect(paths.some((p) => p.startsWith("/api/"))).toBeFalsy();
});

test("archived GPT history opens read-only until explicit restore", async ({
  page,
}) => {
  const methods = [];
  await page.route("**/api/devices/local/rpc", async (route) => {
    const { method } = route.request().postDataJSON();
    methods.push(method);
    const thread = {
      id: "archived-native",
      name: "已归档的 GPT 会话",
      cwd: "/tmp",
    };
    const result =
      method === "thread/list"
        ? { data: [thread] }
        : method === "model/list"
          ? { data: catalog }
          : method === "thread/read"
            ? { thread: { ...thread, turns: [] }, model: "gpt-test-v1" }
            : method === "thread/turns/list"
              ? { data: [] }
              : {};
    await route.fulfill({ json: { result } });
  });
  await page.locator("#filter-archived").click();
  await page.locator("#load-codex").click();
  await page
    .locator(".session-item")
    .filter({ hasText: "已归档的 GPT 会话" })
    .click();
  await expect(page.locator("#conversation")).toBeVisible();
  expect(methods).toContain("thread/read");
  expect(methods).not.toContain("thread/resume");
  expect(methods).not.toContain("thread/unarchive");
  await page.getByRole("button", { name: "恢复会话", exact: true }).click();
  await expect(page.locator("#welcome")).toBeVisible();
  expect(methods).toContain("thread/unarchive");
});

test("GPT versions and thinking apply inline; Fast, Ultra and advanced settings work", async ({
  page,
}) => {
  await mockNative(page);
  const settings = [];
  await page.route("**/api/devices/local/threads/*/settings", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: {} });
      return;
    }
    const body = route.request().postDataJSON();
    settings.push(body.settings);
    await route.fulfill({
      json: { settings: body.settings, appliesTo: "nextTurn" },
    });
  });
  await createNative(page);
  await page.locator("#effort").selectOption("high");
  await expect.poll(() => settings.at(-1)?.effort).toBe("high");
  await expect(page.locator("#modal")).not.toBeVisible();
  await page.locator("#speed-control").click();
  await expect.poll(() => settings.at(-1)?.serviceTier).toBe("priority");
  await page.locator("#speed-control").click();
  await expect.poll(() => settings.at(-1)?.serviceTier).toBe("ultrafast");
  await expect(page.locator("#speed-control")).toHaveText("Ultrafast");
  await page.locator("#ultra-toggle").check();
  await expect(page.locator("#effort")).toBeDisabled();
  await expect(page.locator("#effort")).toContainText("Auto");
  await page.locator("#ultra-toggle").uncheck();
  await expect.poll(() => settings.at(-1)?.effort).toBe("high");
  await page.locator("#prompt").fill("切换后保留草稿");
  await page.locator("#composer-model").selectOption("gpt-test-v2");
  await expect.poll(() => settings.at(-1)?.model).toBe("gpt-test-v2");
  await expect(page.locator("#effort")).toHaveValue("medium");
  await expect(page.locator("#speed-control")).toBeHidden();
  await expect(page.locator("#ultra-control")).toBeHidden();
  await expect(page.locator("#modal")).not.toBeVisible();
  await expect(page.locator("#prompt")).toHaveValue("切换后保留草稿");
  await page.locator("#effort").selectOption("high");
  await page.getByRole("button", { name: "会话设置", exact: true }).click();
  await expect(page.locator("#options-version")).toHaveCount(0);
  await page.locator("[name=summary]").selectOption("none");
  await page.locator("[name=mode]").selectOption("plan");
  await page.locator("[name=sandbox]").selectOption("read-only");
  await page.getByRole("button", { name: "应用设置", exact: true }).click();
  expect(settings.at(-1).collaborationMode.mode).toBe("plan");
  expect(settings.at(-1).collaborationMode.settings.reasoning_effort).toBe(
    "high",
  );
  expect(settings.at(-1).sandboxPolicy.type).toBe("readOnly");
  await page.screenshot({
    path: "docs/screenshots/options.png",
    fullPage: true,
  });
});

test("GPT drafts survive conversation switching and reload", async ({
  page,
}) => {
  await mockNative(page);
  await createNative(page);
  await page.locator("#prompt").fill("materialize one");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.locator("#prompt").fill("A 的未发送内容");
  await page.locator("#new-chat").click();
  await createNative(page);
  await page.locator("#prompt").fill("materialize two");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.locator("#prompt").fill("B 的未发送内容");
  await page
    .locator(".session-item")
    .filter({ hasText: "GPT 测试会话 1" })
    .click();
  await expect(page.locator("#prompt")).toHaveValue("A 的未发送内容");
  await page.reload();
  await page
    .locator(".session-item")
    .filter({ hasText: "GPT 测试会话 1" })
    .click();
  await expect(page.locator("#prompt")).toHaveValue("A 的未发送内容");
});

test("website vault saves credentials privately and supports local login preview", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.getByRole("button", { name: "工具", exact: true }).click();
  await page.locator("#website-tools-tab").click();
  await page.getByRole("button", { name: "添加网站", exact: true }).click();
  await page.locator("[name=name]").fill("本地登录网站");
  await page.locator("[name=url]").fill("http://127.0.0.1:18992/login");
  await page.locator("[name=username]").fill("local-user");
  await page.locator("[name=password]").fill("local-password");
  await page.locator("[name=description]").fill("测试登录和页面操作");
  await page.locator("[name=enabled]").check();
  await page.getByRole("button", { name: "保存网站", exact: true }).click();
  const card = page
    .locator("#website-cards .provider-card")
    .filter({ hasText: "本地登录网站" });
  await expect(card).toContainText("已保存登录信息");
  await expect(card).toContainText("GPT 可操作");
  const publicData = await page.evaluate(
    async () => await (await fetch("/api/sites")).text(),
  );
  expect(publicData).not.toContain("local-password");
  expect(publicData).not.toContain("local-user");
  const opened = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/browser") &&
      response.request().method() === "POST" &&
      response.request().postDataJSON().action === "open",
    { timeout: 30000 },
  );
  await card
    .getByRole("button", { name: "打开 / 手动登录", exact: true })
    .click();
  const openedResponse = await opened;
  const openedPage = await openedResponse.json();
  expect(openedResponse.ok(), openedPage.error).toBeTruthy();
  expect(openedPage.url).toBe("http://127.0.0.1:18992/login");
  await card.getByRole("button", { name: "查看操作页面", exact: true }).click();
  await expect(page.locator(".browser-preview")).toBeVisible();
  await page.locator("#login-site-preview").click();
  await expect(page.locator("#modal")).toContainText("/account");
  await page.locator("#modal-close").click();
  await page.locator("#close-browser").click();
  await expect(page.locator("#toast")).toContainText("已关闭");
});
