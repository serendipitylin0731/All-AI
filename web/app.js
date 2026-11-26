"use strict";
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icons = {
  layout:
    '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18M9 10h12"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  monitor:
    '<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8m-4-5v5"/>',
  chart: '<path d="M4 3v17h17M8 15v-4m5 4V7m5 8V4"/>',
  settings:
    '<path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 2 1 3h4l1-3 3-1 3-3-2-2 1-3-3-2-1-3Z"/><circle cx="11" cy="11" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/>',
  refresh:
    '<path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5m-4 8a8 8 0 0 0 14 3l3-3m0 5v-5h-5"/>',
  terminal:
    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  message:
    '<path d="M21 11a8 8 0 0 1-8 8H6l-4 3V11a8 8 0 0 1 8-8h3a8 8 0 0 1 8 8Z"/><path d="M7 9h9m-9 4h6"/>',
  activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  shield:
    '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',
  edit: '<path d="m16 3 5 5-12 12-6 1 1-6L16 3Zm-1 1 5 5"/>',
  branch:
    '<circle cx="6" cy="4" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="20" r="2"/><path d="M6 6v12m12-10c0 6-12 2-12 8"/>',
  archive:
    '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v13h14V8m-9 5h4"/>',
  folder:
    '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  file: '<path d="M14 2H5v20h14V7l-5-5Zm0 0v6h5M8 13h8m-8 4h6"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  paperclip: '<path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7L13 2"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.message}</svg>`;
function paintIcons(root = document) {
  $$("i[data-icon]", root).forEach((n) => {
    n.innerHTML = icon(n.dataset.icon);
  });
}
const state = {
  devices: [],
  providers: [],
  sites: [],
  chats: [],
  native: [],
  selected: null,
  device: "local",
  cwd: "",
  archived: false,
  view: "workspace",
  nativeCursor: {},
  items: new Map(),
  activeTurn: "",
  running: false,
  eventSource: null,
  cursor: "",
  terms: [],
  currentTerm: null,
  termSockets: new Map(),
  termOffsets: new Map(),
  messagesCursor: null,
  loadSerial: 0,
};
state.catalogs = {};
state.ordinaryEfforts = {};
const modelCapabilities = window.AllAIModels;
let toastTimer, searchTimer, refreshTimer, deferredInstall;
function toast(text, error = false) {
  const n = $("#toast");
  n.textContent = text;
  n.classList.toggle("error-toast", error);
  n.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      n.hidden = true;
    },
    error ? 9000 : 3500,
  );
}
async function api(path, options = {}) {
  const headers = options.body
    ? { "Content-Type": "application/json", ...options.headers }
    : options.headers;
  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  const data = await response
    .json()
    .catch(() => ({ error: `HTTP ${response.status}` }));
  if (!response.ok) {
    if (response.status === 401) showLogin();
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}
const post = (path, body = {}) =>
  api(path, { method: "POST", body: JSON.stringify(body) });
async function rpc(method, params = {}, device = state.device) {
  return (
    await post(`/devices/${encodeURIComponent(device)}/rpc`, { method, params })
  ).result;
}
function guard(fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      toast(e.message, true);
    }
  };
}
function busy(button, fn) {
  return async (...args) => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      return await fn(...args);
    } finally {
      button.disabled = false;
    }
  };
}
function showLogin() {
  $("#login").hidden = false;
  $("#app").hidden = true;
  state.eventSource?.close();
}
function timeAgo(t) {
  if (!t) return "";
  if (t < 1e12) t *= 1000;
  const minutes = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  return new Date(t).toLocaleDateString("zh-CN", {
    month: "short",
    day: "numeric",
  });
}
function providerSymbol(p) {
  return p.kind === "deepseek"
    ? "DS"
    : p.kind === "kimi"
      ? "K"
      : p.kind === "doubao"
        ? "豆"
        : "✳";
}
function deviceNow() {
  return state.devices.find((d) => d.id === state.device) || state.devices[0];
}
function cwdNow() {
  return state.selected?.cwd || state.cwd || deviceNow()?.projects?.[0] || "";
}
function currentKey(c) {
  return c ? `${c.type}:${c.deviceId || ""}:${c.id}` : "";
}
function allSessions() {
  return state.native
    .filter((c) => !!c.archived === state.archived)
    .sort(
      (a, b) =>
        Number(b.recencyAt || b.updatedAt || b.createdAt || 0) -
        Number(a.recencyAt || a.updatedAt || a.createdAt || 0),
    );
}
function titleOf(c) {
  return c.title || c.name || c.preview?.slice(0, 50) || "Codex 会话";
}
function navigate(view) {
  state.view = view;
  for (const id of ["workspace", "providers", "devices", "usage", "settings"])
    $(`#${id}-view`).hidden = id !== view;
  $$("[data-nav]").forEach((n) =>
    n.classList.toggle("active", n.dataset.nav === view),
  );
  $("#page-title").textContent = {
    workspace: "AllAI",
    providers: "工具",
    devices: "设备管理",
    usage: "额度与用量",
    settings: "设置",
  }[view];
  $("#page-subtitle").textContent =
    view === "workspace"
      ? state.selected
        ? titleOf(state.selected)
        : "总览"
      : "个人空间";
  if (view === "usage") renderUsage();
  if (view === "settings") guard(loadSettings)();
  if (view !== "workspace") $("#sidebar").classList.remove("visible");
}
function renderDevices() {
  $("#device-tree").innerHTML = state.devices
    .map(
      (d) =>
        `<button class="tree-device" data-device-select="${esc(d.id)}">${icon("monitor")}<span>${esc(d.name)}</span><span class="status-dot ${d.status === "connected" ? "" : "offline"}"></span></button>${d.projects.map((p) => `<button class="tree-project ${state.device === d.id && state.cwd === p ? "selected" : ""}" data-project-device="${esc(d.id)}" data-project="${esc(p)}" title="${esc(p)}">${icon("folder")}${esc(p.split(/[\\/]/).filter(Boolean).pop() || p)}</button>`).join("")}`,
    )
    .join("");
  $("#device-cards").innerHTML = state.devices
    .map(
      (d) =>
        `<article class="device-card"><div class="card-header"><span class="provider-logo device-icon">${icon("monitor")}</span><div><h3>${esc(d.name)}</h3><small>${d.transport === "ssh" ? esc(`${d.user ? d.user + "@" : ""}${d.host}:${d.port}`) : "本机 · 原生运行"}</small></div><span class="device-status"><span class="status-dot ${d.status === "connected" ? "" : "offline"}"></span>${esc({ connected: "已连接", connecting: "连接中", disconnected: "未连接", reconnecting: "正在恢复" }[d.status] || d.status)}</span></div><div class="project-paths">${d.projects.map(esc).join("<br>") || "尚未登记项目"}</div>${d.error ? `<p class="error">${esc(d.error)}</p>` : ""}<div class="card-actions"><button class="${d.status === "connected" ? "secondary" : "primary"}" data-device-connect="${esc(d.id)}">${d.status === "connected" ? "断开" : "连接 Codex"}</button><button class="secondary" data-device-edit="${esc(d.id)}">编辑设备 / 项目</button><button class="secondary" data-device-terminal="${esc(d.id)}">打开终端</button>${d.id !== "local" ? `<button class="text-button" data-device-delete="${esc(d.id)}">删除</button>` : ""}</div></article>`,
    )
    .join("");
  $("#terminal-device").innerHTML = state.devices
    .map(
      (d) =>
        `<option value="${esc(d.id)}" ${d.id === state.device ? "selected" : ""}>${esc(d.name)}</option>`,
    )
    .join("");
  $("#metric-devices").innerHTML =
    `${String(state.devices.filter((d) => d.status === "connected").length).padStart(2, "0")} <small>/ ${String(state.devices.length).padStart(2, "0")}</small>`;
}
function renderProviders() {
  $("#home-provider").innerHTML = '<option value="codex">GPT</option>';
  updateHomeModel();
  $("#metric-providers").textContent = String(state.providers.length);
  $("#provider-cards").innerHTML = state.providers
    .map(
      (p) =>
        `<article class="provider-card"><div class="card-header"><span class="provider-logo ${esc(p.kind)}">${providerSymbol(p)}</span><div><h3>${esc(p.name)}</h3><small>${p.operations?.length || 0} 个接口${p.models.length ? ` · ${p.models.length} 个可调用模型` : ""}</small></div><span class="badge ${p.enabled ? "on" : ""}">${p.enabled ? "GPT 可调用" : "未启用"}</span></div><p class="muted">${esc(p.description || "")}</p><div class="endpoint">${esc(p.baseUrl)}</div><div class="card-actions"><button class="secondary" data-provider-edit="${esc(p.id)}">配置</button><button class="secondary" data-provider-operations="${esc(p.id)}">管理接口</button>${p.kind !== "website" && p.kind !== "custom" ? `<button class="secondary" data-provider-models="${esc(p.id)}" ${p.hasKey || p.authType === "none" ? "" : "disabled"}>读取模型列表</button>` : ""}<button class="secondary" data-provider-request="${esc(p.id)}" ${p.operations?.length && (p.hasKey || p.authType === "none") ? "" : "disabled"}>测试接口</button></div></article>`,
    )
    .join("");
}
function renderSessions() {
  const q = $("#search").value.toLowerCase();
  const sessions = allSessions().filter((c) =>
    titleOf(c).toLowerCase().includes(q),
  );
  $("#session-count").textContent = sessions.length;
  $("#metric-chats").textContent = String(allSessions().length).padStart(
    2,
    "0",
  );
  $("#session-list").innerHTML =
    sessions
      .slice(0, 200)
      .map(
        (c) =>
          `<button class="session-item ${currentKey(c) === currentKey(state.selected) ? "active" : ""}" data-session="${esc(currentKey(c))}"><span class="session-symbol">${c.type === "codex" ? "✳" : "◇"}</span><span><strong>${esc(titleOf(c))}</strong><small>${esc(c.type === "codex" ? "Codex" : state.providers.find((p) => p.id === c.providerId)?.name || c.model)} · ${timeAgo(c.recencyAt || c.updatedAt || c.createdAt)}</small></span></button>`,
      )
      .join("") || '<div class="empty-recent"><p>暂无对话</p></div>';
  $("#recent-chats").innerHTML = sessions.length
    ? sessions
        .slice(0, 5)
        .map(
          (c) =>
            `<button class="recent-row" data-session="${esc(currentKey(c))}"><i>${icon("message")}</i><span><strong>${esc(titleOf(c))}</strong><small>${esc(c.type === "codex" ? `Codex · ${c.deviceName || "本机"}` : c.model)}</small></span><span>${timeAgo(c.recencyAt || c.updatedAt || c.createdAt)}　↗</span></button>`,
        )
        .join("")
    : `<div class="empty-recent"><i>${icon("message")}</i><div><strong>暂无对话</strong><p></p></div></div>`;
}
async function refresh() {
  [state.devices, state.providers, state.sites] = await Promise.all([
    api("/devices"),
    api("/providers"),
    api("/sites"),
  ]);
  if (!state.cwd) state.cwd = deviceNow()?.projects?.[0] || "";
  renderDevices();
  renderProviders();
  renderWebsites();
  renderSessions();
}
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => guard(refresh)(), 400);
}
function modal(title, body, onSubmit) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = body;
  paintIcons($("#modal"));
  const form = $("form", $("#modal"));
  if (form && onSubmit)
    form.addEventListener(
      "submit",
      guard(
        busy($("button[type=submit]", form), async (e) => {
          e.preventDefault();
          await onSubmit(new FormData(form), form);
        }),
      ),
    );
  if (!$("#modal").open) $("#modal").showModal();
}
function closeModal() {
  $("#modal").close();
}
function field(name, label, value = "", type = "text", extra = "") {
  return `<label>${esc(label)}<input name="${esc(name)}" value="${esc(value)}" type="${type}" ${extra}></label>`;
}
const footer = (label) =>
  `<div class="modal-footer"><button class="primary" type="submit">${label}</button></div>`;
function draftKey(c = state.selected) {
  return c ? "allai.draft." + currentKey(c) : "allai.draft.home";
}
function saveDraft(c, text) {
  const key = draftKey(c);
  if (text) localStorage.setItem(key, text);
  else localStorage.removeItem(key);
}
function providerModal(id) {
  const p = state.providers.find((p) => p.id === id) || {
    id: "",
    name: "",
    kind: "website",
    baseUrl: "",
    models: [],
    extra: {},
    operations: [],
    authType: "none",
  };
  modal(
    p.id ? "配置 API" : "添加 API",
    `<form>${field("name", "名称", p.name, "text", "required")}${field("baseUrl", "Base URL", p.baseUrl, "url", 'required placeholder="https://api.example.com/v1"')}<label>用途说明<textarea name="description" rows="2" placeholder="告诉 GPT 这个 API 能做什么">${esc(p.description || "")}</textarea></label><div class="modal-row"><label>类型<select name="kind">${[
      ["website", "网站 / 通用 API"],
      ["openai", "OpenAI 兼容模型"],
      ["deepseek", "DeepSeek"],
      ["kimi", "Kimi"],
      ["doubao", "豆包"],
      ["custom", "自定义"],
    ]
      .map(
        ([k, l]) =>
          `<option value="${k}" ${k === p.kind ? "selected" : ""}>${l}</option>`,
      )
      .join("")}</select></label><label>认证方式<select name="authType">${[
      ["none", "无需认证"],
      ["bearer", "Bearer Token"],
      ["header", "自定义请求头"],
      ["query", "查询参数 Key"],
      ["body", "请求体 Key"],
      ["basic", "Basic 用户名:密码"],
    ]
      .map(
        ([k, l]) =>
          `<option value="${k}" ${k === (p.authType || "bearer") ? "selected" : ""}>${l}</option>`,
      )
      .join(
        "",
      )}</select></label></div>${field("authHeader", "认证头 / 参数名", p.authHeader || "", "text", 'placeholder="例如 X-API-Key 或 api_key"')}${field("apiKey", p.hasKey ? "认证信息（留空保留）" : "认证信息", "", "password", 'autocomplete="new-password"')}<label>额外请求头 JSON（留空保留，主机加密存储）<textarea name="headers" rows="2" placeholder='{"X-Client-Id":"..."}'></textarea></label>${p.headerNames?.length ? `<small class="muted">已保存：${esc(p.headerNames.join(", "))}</small>` : ""}<details><summary>模型目录与默认参数</summary><label>模型 ID（每行一个）<textarea name="models" rows="3">${esc(p.models.join("\n"))}</textarea></label><label>默认请求参数 JSON<textarea name="extra" rows="2">${esc(JSON.stringify(p.extra || {}, null, 2))}</textarea></label>${field("balancePath", "余额接口路径（可选）", p.balancePath || "")}</details><label class="switch-row">允许 GPT 调用已保存的接口<input type="checkbox" name="enabled" ${p.enabled ? "checked" : ""}></label><details><summary>清除认证</summary><label class="switch-row">清除认证信息<input type="checkbox" name="clearKey"></label><label class="switch-row">清除额外请求头<input type="checkbox" name="clearHeaders"></label></details>${footer("保存 API")}${p.id ? '<button type="button" id="delete-api-service" class="text-button">删除 API</button>' : ""}</form>`,
    async (fd) => {
      const extra = JSON.parse(fd.get("extra") || "{}");
      const headers = fd.get("headers").trim()
        ? JSON.parse(fd.get("headers"))
        : undefined;
      if (
        !extra ||
        Array.isArray(extra) ||
        typeof extra !== "object" ||
        (headers && (Array.isArray(headers) || typeof headers !== "object"))
      )
        throw new Error("参数与请求头必须是 JSON 对象");
      const kind = fd.get("kind");
      await post("/providers", {
        ...p,
        name: fd.get("name"),
        baseUrl: fd.get("baseUrl"),
        description: fd.get("description"),
        kind,
        authType: fd.get("authType"),
        authHeader: fd.get("authHeader"),
        apiKey: fd.get("apiKey"),
        headers,
        enabled: fd.has("enabled"),
        clearKey: fd.has("clearKey"),
        clearHeaders: fd.has("clearHeaders"),
        models: fd
          .get("models")
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        extra,
        balancePath: fd.get("balancePath"),
        operations:
          !p.id && kind !== "website" && kind !== "custom"
            ? null
            : p.operations,
      });
      closeModal();
      await refresh();
      toast("API 已保存");
    },
  );
  if (p.id)
    $("#delete-api-service").onclick = guard(async () => {
      await api(`/providers/${p.id}`, { method: "DELETE" });
      closeModal();
      await refresh();
    });
}
function apiOperationsModal(id) {
  const p = state.providers.find((p) => p.id === id);
  const operations = p.operations || [];
  modal(
    p.name + " · 接口",
    `<form><label>接口<select id="api-operation-choice"><option value="">添加接口</option>${operations.map((op) => `<option value="${esc(op.id)}">${esc(op.name || op.id)} · ${esc(op.method)} ${esc(op.path)}</option>`).join("")}</select></label><div class="modal-row">${field("operationId", "接口 ID", "", "text", 'required placeholder="例如 weather"')}${field("operationName", "名称", "", "text", "required")}</div><div class="modal-row"><label>方法<select name="method">${["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((v) => `<option>${v}</option>`).join("")}</select></label>${field("path", "接口路径", "/", "text", "required")}</div><label>用途<textarea name="description" rows="2" placeholder="GPT 在什么情况下应该调用这个接口"></textarea></label><label>参数说明<textarea name="parameters" rows="3" placeholder="例如 query.city：城市名；pathParams.id：记录 ID；body.text：待处理文本"></textarea></label><details><summary>请求格式与默认参数</summary><label>请求格式<select name="format"><option value="json">JSON</option><option value="form">表单</option></select></label><label>默认请求体 JSON<textarea name="defaults" rows="3">{}</textarea></label></details><div class="modal-footer"><button type="button" id="delete-api-operation" class="text-button" hidden>删除接口</button><button class="primary" type="submit">保存接口</button></div></form>`,
    async (fd) => {
      const operation = {
        id: fd.get("operationId"),
        name: fd.get("operationName"),
        method: fd.get("method"),
        path: fd.get("path"),
        description: fd.get("description"),
        parameters: fd.get("parameters"),
        format: fd.get("format"),
        defaults: JSON.parse(fd.get("defaults") || "{}"),
      };
      if (
        !operation.defaults ||
        Array.isArray(operation.defaults) ||
        typeof operation.defaults !== "object"
      )
        throw new Error("默认参数必须是 JSON 对象");
      const previous = $("#api-operation-choice").value;
      if (operations.some((op) => op.id === operation.id && op.id !== previous))
        throw new Error("接口 ID 已存在");
      await post("/providers", {
        ...p,
        operations: [
          ...operations.filter((op) => op.id !== previous),
          operation,
        ],
      });
      closeModal();
      await refresh();
      toast("接口已保存，GPT 可读取最新配置");
    },
  );
  $("#api-operation-choice").onchange = () => {
    const op = operations.find(
      (op) => op.id === $("#api-operation-choice").value,
    ) || { method: "GET", path: "/", format: "json", defaults: {} };
    for (const [name, key] of Object.entries({
      operationId: "id",
      operationName: "name",
      method: "method",
      path: "path",
      description: "description",
      parameters: "parameters",
      format: "format",
    }))
      $(`[name="${name}"]`).value = op[key] || "";
    $('[name="defaults"]').value = JSON.stringify(op.defaults || {}, null, 2);
    $("#delete-api-operation").hidden = !op.id;
  };
  $("#delete-api-operation").onclick = guard(async () => {
    const opId = $("#api-operation-choice").value;
    if (!opId) return;
    await post("/providers", {
      ...p,
      operations: operations.filter((op) => op.id !== opId),
    });
    closeModal();
    await refresh();
  });
}
function providerRequestModal(id) {
  const p = state.providers.find((p) => p.id === id);
  if (!p) return;
  modal(
    p.name + " · 测试接口",
    `<form><label>接口<select name="operation" id="test-api-operation">${(p.operations || []).map((op) => `<option value="${esc(op.id)}">${esc(op.name || op.id)} · ${esc(op.method)} ${esc(op.path)}</option>`).join("")}</select></label><label>查询参数 JSON<textarea name="query" rows="2">{}</textarea></label><label>路径参数 JSON<textarea name="pathParams" rows="2">{}</textarea></label><label>请求体 JSON<textarea name="body" rows="4">{}</textarea></label>${footer("发送测试请求")}</form><pre id="provider-api-result" class="endpoint"></pre>`,
    async (fd) => {
      const result = await post(`/providers/${id}/test-operation`, {
        operation: fd.get("operation"),
        query: JSON.parse(fd.get("query")),
        pathParams: JSON.parse(fd.get("pathParams")),
        body: JSON.parse(fd.get("body")),
      });
      $("#provider-api-result").textContent = JSON.stringify(result, null, 2);
    },
  );
  const update = () => {
    $('[name="body"]').value = JSON.stringify(
      p.operations.find((op) => op.id === $("#test-api-operation").value)
        ?.defaults || {},
      null,
      2,
    );
  };
  $("#test-api-operation").onchange = update;
  update();
}
function renderWebsites() {
  $("#website-cards").innerHTML =
    state.sites
      .map(
        (site) =>
          `<article class="provider-card"><div class="card-header"><div><h3>${esc(site.name)}</h3><small>${site.hasCredentials ? "已保存登录信息" : "手动登录"}</small></div><span class="badge ${site.enabled ? "on" : ""}">${site.enabled ? "GPT 可操作" : "未启用"}</span></div><p class="muted">${esc(site.description)}</p><div class="endpoint">${esc(site.url)}</div><div class="card-actions"><button class="secondary" data-site-edit="${esc(site.id)}">配置</button><button class="secondary" data-site-open="${esc(site.id)}">打开 / 手动登录</button><button class="secondary" data-site-preview="${esc(site.id)}">查看操作页面</button></div></article>`,
      )
      .join("") || '<p class="muted">尚未添加网站</p>';
}
function websiteModal(id) {
  const site = state.sites.find((s) => s.id === id) || {
    id: "",
    name: "",
    url: "",
    description: "",
    allowedOrigins: [],
  };
  modal(
    site.id ? "配置网站" : "添加网站",
    `<form>${field("name", "名称", site.name, "text", "required")}${field("url", "网址", site.url, "url", 'required placeholder="https://example.com/login"')}<label>用途<textarea name="description" rows="2" placeholder="GPT 可以在这个网站上完成哪些任务">${esc(site.description)}</textarea></label><div class="modal-row">${field("username", site.hasCredentials ? "账号（留空保留）" : "账号（可选）", "", "text", 'autocomplete="off"')}${field("password", site.hasCredentials ? "密码（留空保留）" : "密码（可选）", "", "password", 'autocomplete="new-password"')}</div><p class="muted">也可以在操作浏览器中手动登录。登录状态保存在本机；验证码和扫码由你完成。</p><details><summary>登录跳转与表单设置</summary><label>额外登录域名（每行一个完整地址）<textarea name="origins" rows="2">${esc((site.allowedOrigins || []).join("\n"))}</textarea></label>${field("usernameSelector", "账号输入框 CSS 选择器", site.usernameSelector || "")}${field("passwordSelector", "密码输入框 CSS 选择器", site.passwordSelector || "")}${field("submitSelector", "登录按钮 CSS 选择器", site.submitSelector || "")}</details><label class="switch-row">允许 GPT 操作这个网站<input type="checkbox" name="enabled" ${site.enabled ? "checked" : ""}></label><label class="switch-row">清除保存的账号密码<input type="checkbox" name="clearCredentials"></label>${footer("保存网站")}${site.id ? '<button type="button" id="delete-website" class="text-button">删除网站及登录状态</button>' : ""}</form>`,
    async (fd) => {
      await post("/sites", {
        ...site,
        name: fd.get("name"),
        url: fd.get("url"),
        description: fd.get("description"),
        username: fd.get("username"),
        password: fd.get("password"),
        usernameSelector: fd.get("usernameSelector"),
        passwordSelector: fd.get("passwordSelector"),
        submitSelector: fd.get("submitSelector"),
        allowedOrigins: fd
          .get("origins")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: fd.has("enabled"),
        clearCredentials: fd.has("clearCredentials"),
      });
      closeModal();
      await refresh();
      toast("网站已保存");
    },
  );
  if (site.id)
    $("#delete-website").onclick = guard(async () => {
      await api(`/sites/${site.id}`, { method: "DELETE" });
      closeModal();
      await refresh();
    });
}
async function openWebsite(id) {
  await post("/browser", { site: id, action: "open" });
  toast("操作浏览器已打开，可在其中登录");
}
async function previewWebsite(id) {
  const site = state.sites.find((s) => s.id === id);
  const result = await post("/browser", { site: id, action: "screenshot" });
  modal(
    site.name + " · 操作页面",
    `<img class="browser-preview" src="${esc(result.screenshot)}" alt="当前网站页面"><p class="muted">${esc(result.url)}</p><div class="card-actions"><button id="refresh-site-preview" class="secondary">刷新页面快照</button><button id="login-site-preview" class="secondary" ${site.hasCredentials ? "" : "disabled"}>使用保存的账号登录</button></div>`,
  );
  $("#refresh-site-preview").onclick = guard(() => previewWebsite(id));
  $("#login-site-preview").onclick = guard(async () => {
    await post("/browser", { site: id, action: "login" });
    await previewWebsite(id);
  });
}
function deviceModal(id) {
  const d = state.devices.find((d) => d.id === id) || {
    id: "",
    name: "",
    transport: "ssh",
    host: "",
    user: "",
    port: 22,
    codexBin: "codex",
    connection: "daemon",
    projects: [],
  };
  modal(
    d.id ? "编辑设备" : "添加 SSH 设备",
    `<form>${field("name", "设备名称", d.name, "text", "required")}<div class="modal-row"><label>连接方式<select name="transport" ${d.id === "local" ? "disabled" : ""}><option value="ssh" ${d.transport === "ssh" ? "selected" : ""}>SSH</option><option value="local" ${d.transport === "local" ? "selected" : ""}>本机</option></select></label><label>Codex 运行方式<select name="connection"><option value="daemon" ${d.connection === "daemon" ? "selected" : ""}>共享 daemon（可恢复任务）</option><option value="spawn" ${d.connection === "spawn" ? "selected" : ""}>独立进程（断开后任务结束）</option></select></label></div><div class="modal-row">${field("host", "SSH 主机 / IP / 别名", d.host)}${field("user", "SSH 用户（可空）", d.user)}</div><div class="modal-row">${field("port", "SSH 端口", d.port, "number", 'min="1" max="65535"')}${field("codexBin", "Codex 可执行文件", d.codexBin)}</div><label>项目绝对路径（每行一个）<textarea name="projects" rows="4" placeholder="/home/user/project">${esc(d.projects.join("\n"))}</textarea></label><p class="muted">SSH 使用已有密钥、代理和 ~/.ssh/config。首次连接记录主机指纹，指纹变化时拒绝连接。远端应为安装 Codex 的 Linux / WSL / Unix 环境。</p>${footer("保存设备")}</form>`,
    async (fd) => {
      await api(d.id ? `/devices/${d.id}` : "/devices", {
        method: d.id ? "PUT" : "POST",
        body: JSON.stringify({
          id: d.id,
          name: fd.get("name"),
          transport: d.id === "local" ? "local" : fd.get("transport"),
          host: fd.get("host"),
          user: fd.get("user"),
          port: Number(fd.get("port")),
          codexBin: fd.get("codexBin"),
          connection: fd.get("connection"),
          projects: fd
            .get("projects")
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
        }),
      });
      closeModal();
      await refresh();
      toast("设备已保存");
    },
  );
}
function newChatModal() {
  modal(
    "新建 GPT 会话",
    `<form><label>执行设备<select name="device" id="new-device">${state.devices.map((d) => `<option value="${esc(d.id)}" ${d.id === state.device ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></label>${field("cwd", "项目路径", cwdNow(), "text", "required")}<label>模型版本<select id="new-version" aria-label="新会话模型版本"></select><input name="model" id="new-model" placeholder="准确的版本 ID" hidden></label><label>权限策略<select name="sandbox"><option value="">使用设备默认</option><option value="workspace-write">项目可写</option><option value="read-only">只读</option><option value="danger-full-access">完全访问</option></select></label>${footer("创建会话")}</form>`,
    async (fd) => {
      const device = fd.get("device"),
        params = { cwd: fd.get("cwd") };
      if (fd.get("model")) params.model = fd.get("model");
      if (fd.get("sandbox")) {
        params.sandbox = fd.get("sandbox");
        params.approvalPolicy = "on-request";
      }
      const result = await rpc("thread/start", params, device);
      const c = {
        ...result.thread,
        type: "codex",
        fresh: true,
        model: result.model,
        settings: {
          model: result.model,
          effort: result.reasoningEffort || "",
          serviceTier: result.serviceTier || "default",
          sandboxPolicy: result.sandbox,
          approvalPolicy: result.approvalPolicy,
        },
        deviceId: device,
        deviceName: state.devices.find((d) => d.id === device)?.name,
      };
      upsertNative(c);
      closeModal();
      await refresh();
      await openSession(c);
    },
  );
  const update = guard(async () => {
    const device = $("#new-device").value;
    configureVersionPicker(
      $("#new-version"),
      $("#new-model"),
      "codex",
      "",
      device,
    );
    if (!state.catalogs[device]) await loadVersions("codex", device);
    if ($("#new-device")?.value === device)
      configureVersionPicker(
        $("#new-version"),
        $("#new-model"),
        "codex",
        localStorage.getItem("allai.version.codex." + device) || "",
        device,
      );
  });
  $("#new-device").onchange = update;
  update();
}
function updateHomeModel() {
  const id = $("#home-provider").value;
  configureVersionPicker(
    $("#home-version"),
    $("#home-model"),
    id,
    localStorage.getItem(versionKey(id)) || "",
    state.device,
    renderHomeThinking,
  );
  renderHomeThinking();
}
function thinkingOptions(provider, model) {
  const versions = versionsFor("codex");
  return modelCapabilities.efforts(
    versions.find((m) => modelCapabilities.id(m) === model) ||
      versions.find((m) => m.isDefault) ||
      versions[0],
  );
}
function fillThinking(select, choices, value = "", ultra = false) {
  if (value && !choices.some((e) => e.value === value))
    choices = [
      ...choices,
      { value, label: modelCapabilities.effortLabel(value) },
    ];
  select.innerHTML = ultra
    ? '<option value="">思考强度 · Auto</option>'
    : '<option value="">思考强度 · 默认</option>' +
      choices
        .map(
          (e) =>
            `<option value="${esc(e.value)}">思考 · ${esc(e.label === e.value ? modelCapabilities.effortLabel(e.value) : e.label || modelCapabilities.effortLabel(e.value))}</option>`,
        )
        .join("");
  select.value = ultra ? "" : value;
  select.disabled = ultra;
}
function renderHomeThinking() {
  const provider = $("#home-provider").value,
    model = $("#home-model").value,
    select = $("#home-effort"),
    key = provider + ":" + model,
    previous = select.dataset.model === key ? select.value : "";
  fillThinking(select, thinkingOptions(provider, model), previous);
  select.dataset.model = key;
}
function versionKey(provider) {
  return (
    "allai.version." +
    provider +
    (provider === "codex" ? "." + state.device : "")
  );
}
function versionsFor(provider, device = state.device) {
  return provider === "codex"
    ? state.catalogs[device] || []
    : (state.providers.find((p) => p.id === provider)?.models || []).map(
        (id) => ({ id, model: id, displayName: id }),
      );
}
async function loadVersions(provider, device = state.device) {
  if (provider === "codex") {
    let cursor;
    const models = [];
    for (let i = 0; i < 10; i++) {
      const page = await rpc(
        "model/list",
        { limit: 100, includeHidden: true, ...(cursor ? { cursor } : {}) },
        device,
      );
      models.push(...(page.data || []));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    state.catalogs[device] = models;
  } else {
    const result = await post(`/providers/${provider}/models`);
    const p = state.providers.find((p) => p.id === provider);
    if (p) p.models = result.models;
    renderProviders();
  }
  return versionsFor(provider, device);
}
function configureVersionPicker(
  select,
  input,
  provider,
  preferred = "",
  device = state.device,
  onChange,
) {
  const versions = versionsFor(provider, device),
    hasPreferred = versions.some((m) => modelCapabilities.id(m) === preferred);
  select.innerHTML =
    (provider === "codex"
      ? '<option value="">默认版本</option>'
      : versions.length
        ? ""
        : '<option value="">选择版本</option>') +
    versions
      .map(
        (m) =>
          `<option value="${esc(modelCapabilities.id(m))}">${esc(m.displayName || modelCapabilities.id(m))}</option>`,
      )
      .join("") +
    (preferred && !hasPreferred
      ? `<option value="${esc(preferred)}">${esc(preferred)}</option>`
      : "") +
    '<option value="__custom">手动填写版本 ID</option><option value="__load">刷新版本列表…</option>';
  const selected = preferred
    ? hasPreferred
      ? preferred
      : preferred
    : provider === "codex"
      ? ""
      : versions.length
        ? modelCapabilities.id(versions[0])
        : "";
  select.value = selected;
  input.value = preferred || (selected.startsWith("__") ? "" : selected);
  input.hidden = selected !== "__custom";
  select.onchange = guard(async () => {
    const value = select.value;
    if (value === "__load") {
      const old = input.value;
      select.disabled = true;
      try {
        await loadVersions(provider, device);
        configureVersionPicker(select, input, provider, old, device, onChange);
        if (select.id === "home-version") renderHomeThinking();
      } finally {
        select.disabled = false;
      }
      return;
    }
    input.hidden = value !== "__custom";
    if (value !== "__custom") input.value = value;
    else {
      input.value = "";
      input.focus();
    }
    if (value !== "__custom") {
      localStorage.setItem(versionKey(provider), input.value);
      select.disabled = true;
      try {
        await onChange?.(input.value);
      } finally {
        select.disabled = false;
      }
    }
  });
  input.oninput = () => {
    localStorage.setItem(versionKey(provider), input.value);
    onChange?.(input.value);
  };
}
function selectedCatalog(c = state.selected) {
  return c?.type === "codex"
    ? versionsFor("codex", c.deviceId).find(
        (m) => modelCapabilities.id(m) === c.model,
      )
    : null;
}
function renderSessionOptions() {
  const c = state.selected;
  if (!c) return;
  const native = c.type === "codex",
    catalog = selectedCatalog(c),
    settings = c.settings || {};
  const provider = native ? "codex" : c.providerId;
  configureVersionPicker(
    $("#composer-model"),
    $("#composer-custom-model"),
    provider,
    c.model || "",
    c.deviceId,
    switchSessionModel,
  );
  // Apply a manual version only after editing finishes, never for each keystroke.
  $("#composer-custom-model").oninput = null;
  $("#composer-custom-model").onchange = guard(async () => {
    const model = $("#composer-custom-model").value.trim();
    if (model) await switchSessionModel(model);
  });
  $("#composer-model").title = "模型版本：" + (c.model || "默认");
  $("#effort").hidden = false;
  $("#speed-control").hidden =
    !native || modelCapabilities.tiers(catalog).length < 2;
  $("#ultra-control").hidden =
    !native ||
    !modelCapabilities.efforts(catalog).some((e) => e.value === "ultra");
  if (native) {
    const ultra = settings.effort === "ultra",
      efforts = modelCapabilities
        .efforts(catalog)
        .filter((e) => e.value !== "ultra");
    fillThinking($("#effort"), efforts, settings.effort || "", ultra);
    $("#ultra-toggle").checked = ultra;
    const tier = modelCapabilities
      .tiers(catalog)
      .find((t) => t.id === (settings.serviceTier || "default"));
    $("#speed-control").textContent =
      tier?.id === "default" ? "Fast" : tier?.name || "Fast";
    $("#speed-control").classList.toggle(
      "enabled",
      !!tier && tier.id !== "default",
    );
    $("#speed-control").title = "速度：" + (tier?.name || "普通");
  } else {
    const extra = effectiveChatExtra(c);
    const choices = thinkingOptions(provider, c.model);
    const value = choices.some((e) => e.value === "enabled")
      ? extra.thinking?.type || ""
      : extra.reasoning_effort || "";
    fillThinking($("#effort"), choices, value);
  }
}
function effectiveChatExtra(c) {
  return {
    ...state.providers.find((p) => p.id === c.providerId)?.extra,
    ...c.modelDefaults?.extra,
    ...c.options?.extra,
  };
}
async function applyChatOptions(c, model, options, remember = true) {
  const updated = await api(`/chats/${c.id}`, {
    method: "PATCH",
    body: JSON.stringify({ model, options }),
  });
  Object.assign(c, updated);
  if (remember)
    await api("/model-options", {
      method: "PUT",
      body: JSON.stringify({ provider: c.providerId, model, options }),
    });
  c.modelDefaults = options;
  if (currentKey(c) === currentKey(state.selected)) renderSessionOptions();
}
async function switchSessionModel(model) {
  const c = state.selected;
  if (!c || !model || model === c.model) return;
  const provider = c.type === "codex" ? "codex" : c.providerId,
    saved = await api(
      `/model-options?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`,
    );
  if (currentKey(c) !== currentKey(state.selected)) return;
  try {
    if (c.type === "codex") {
      const catalog = versionsFor("codex", c.deviceId).find(
        (m) => modelCapabilities.id(m) === model,
      );
      await applyNativeSettings(
        catalog
          ? modelCapabilities.defaults(catalog, saved)
          : {
              model,
              effort: saved.effort || null,
              serviceTier: saved.serviceTier || "default",
            },
        true,
        c,
      );
    } else {
      await applyChatOptions(c, model, saved, false);
    }
    localStorage.setItem(versionKey(provider), model);
  } finally {
    if (currentKey(c) === currentKey(state.selected)) renderSessionOptions();
  }
}
async function applyNativeSettings(
  settings,
  saveDefaults = true,
  c = state.selected,
) {
  if (c?.type !== "codex") return;
  settings = { model: c.model, ...settings };
  if (c.settings?.collaborationMode && !settings.collaborationMode) {
    const previous = c.settings.collaborationMode;
    settings.collaborationMode = {
      ...previous,
      settings: {
        ...previous.settings,
        model: settings.model,
        reasoning_effort:
          settings.effort ?? previous.settings?.reasoning_effort ?? null,
      },
    };
  }
  const result = await api(`/devices/${c.deviceId}/threads/${c.id}/settings`, {
    method: "PATCH",
    body: JSON.stringify({ settings, saveDefaults }),
  });
  c.settings = { ...c.settings, ...result.settings };
  if (settings.model) c.model = settings.model;
  upsertNative(c);
  if (currentKey(c) === currentKey(state.selected)) renderSessionOptions();
  return result;
}
function sandboxValue(settings) {
  const type = settings.sandboxPolicy?.type || settings.sandbox?.type;
  return (
    {
      readOnly: "read-only",
      workspaceWrite: "workspace-write",
      dangerFullAccess: "danger-full-access",
    }[type] || ""
  );
}
function sandboxPolicy(value) {
  return value === "workspace-write"
    ? {
        type: "workspaceWrite",
        writableRoots: [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      }
    : value === "read-only"
      ? { type: "readOnly" }
      : { type: "dangerFullAccess" };
}
async function sessionOptionsModal() {
  const c = state.selected;
  if (!c) return;
  const native = c.type === "codex",
    current = c.settings || {};
  modal(
    "高级设置",
    `<form>${
      native
        ? `<div class="modal-row"><label>思考摘要<select name="summary">${["auto", "concise", "detailed", "none"].map((v) => `<option value="${v}" ${v === (current.summary || "auto") ? "selected" : ""}>${v}</option>`).join("")}</select></label><label>模式<select name="mode"><option value="default">默认</option><option value="plan" ${current.collaborationMode?.mode === "plan" ? "selected" : ""}>Plan</option></select></label></div><div class="modal-row"><label>文件权限<select name="sandbox"><option value="">保持当前</option>${[
            ["read-only", "只读"],
            ["workspace-write", "项目可写"],
            ["danger-full-access", "完全访问"],
          ]
            .map(
              ([v, l]) =>
                `<option value="${v}" ${sandboxValue(current) === v ? "selected" : ""}>${l}</option>`,
            )
            .join(
              "",
            )}</select></label><label>审批策略<select name="approvalPolicy">${[
            ["", "保持当前"],
            ["on-request", "On request"],
            ["untrusted", "Untrusted"],
            ["never", "Never ask"],
          ]
            .map(
              ([v, l]) =>
                `<option value="${v}" ${current.approvalPolicy === v ? "selected" : ""}>${l}</option>`,
            )
            .join(
              "",
            )}</select></label></div><label>审批处理<select name="approvalsReviewer"><option value="">保持当前</option><option value="user" ${current.approvalsReviewer === "user" ? "selected" : ""}>用户审批</option><option value="auto_review" ${current.approvalsReviewer === "auto_review" ? "selected" : ""}>自动审查</option></select></label><details><summary>原生选项 JSON</summary><label>请求参数<textarea name="nativeExtra" rows="4" placeholder='{"permissions":"profile-id","disabledPluginIds":[]}'>${esc(JSON.stringify({}, null, 2))}</textarea></label></details>`
        : `<label>此版本的请求参数 JSON<textarea name="apiExtra" rows="5" placeholder='{"service_tier":"priority"}'>${esc(JSON.stringify(effectiveChatExtra(c), null, 2))}</textarea></label><label class="switch-row">记住此版本的请求参数<input type="checkbox" name="remember" checked></label>`
    }${footer("应用设置")}</form>`,
    async (fd) => {
      if (native) {
        const settings = {
          summary: fd.get("summary"),
          collaborationMode: {
            mode: fd.get("mode"),
            settings: {
              model: c.model,
              reasoning_effort: c.settings?.effort || null,
              developer_instructions: null,
            },
          },
        };
        if (fd.get("approvalPolicy"))
          settings.approvalPolicy = fd.get("approvalPolicy");
        if (fd.get("approvalsReviewer"))
          settings.approvalsReviewer = fd.get("approvalsReviewer");
        if (fd.get("sandbox"))
          settings.sandboxPolicy = sandboxPolicy(fd.get("sandbox"));
        const extra = JSON.parse(fd.get("nativeExtra") || "{}");
        if (!extra || Array.isArray(extra) || typeof extra !== "object")
          throw new Error("请求参数必须是 JSON 对象");
        Object.assign(settings, extra);
        if (settings.permissions) delete settings.sandboxPolicy;
        await applyNativeSettings(settings, false, c);
      } else {
        const extra = JSON.parse(fd.get("apiExtra") || "{}");
        if (!extra || Array.isArray(extra) || typeof extra !== "object")
          throw new Error("请求参数必须是 JSON 对象");
        await applyChatOptions(c, c.model, { extra }, fd.has("remember"));
      }
      closeModal();
      toast("设置已保存");
    },
  );
}
async function loadGoal() {
  const c = state.selected;
  if (c?.type !== "codex") {
    renderGoal();
    return;
  }
  try {
    const result = await rpc("thread/goal/get", { threadId: c.id }, c.deviceId);
    if (currentKey(c) === currentKey(state.selected)) {
      c.goal = result.goal || null;
      renderGoal();
    }
  } catch {
    c.goal = null;
    renderGoal();
  }
}
function renderGoal() {
  const c = state.selected,
    goal = c?.type === "codex" ? c.goal : null;
  $("#goal-bar").hidden = !goal;
  if (!goal) return;
  $("#goal-bar").innerHTML =
    `<div><strong>Goal · ${esc(goal.status)}</strong><p>${esc(goal.objective)}</p><small>${Number(goal.tokensUsed || 0).toLocaleString()}${goal.tokenBudget ? " / " + Number(goal.tokenBudget).toLocaleString() : ""} tokens · ${Math.round(goal.timeUsedSeconds || 0)}s</small></div><div><button class="secondary" data-goal-action="${goal.status === "active" ? (state.running ? "stop" : "pause") : "resume"}">${goal.status === "active" ? (state.running ? "停止" : "暂停") : "继续"}</button><button class="icon-button" data-goal-action="edit" title="编辑目标">${icon("edit")}</button></div>`;
}
async function goalAction(action, objective) {
  const c = state.selected;
  if (c?.type !== "codex") return;
  if (action === "edit") {
    await goalModal();
    return;
  }
  if (action === "clear")
    await rpc(
      "thread/goal/clear",
      { threadId: c.id, origin: "user" },
      c.deviceId,
    );
  else {
    const params = {
      threadId: c.id,
      status: action === "pause" || action === "stop" ? "paused" : "active",
      origin: "user",
    };
    if (objective) params.objective = objective;
    await rpc("thread/goal/set", params, c.deviceId);
    if (action === "stop" && state.activeTurn)
      await rpc(
        "turn/interrupt",
        { threadId: c.id, turnId: state.activeTurn },
        c.deviceId,
      );
  }
  await loadGoal();
}
async function goalModal() {
  const c = state.selected;
  if (c?.type !== "codex") return;
  const result = await rpc("thread/goal/get", { threadId: c.id }, c.deviceId);
  c.goal = result.goal || null;
  const goal = c.goal;
  modal(
    "Goal",
    `<form><label>目标<textarea name="objective" rows="4" required>${esc(goal?.objective || "")}</textarea></label><div class="modal-row"><label>Token 预算（留空不限）<input name="budget" type="number" min="1" value="${goal?.tokenBudget || ""}"></label><label>状态<select name="status"><option value="active">运行</option><option value="paused" ${goal?.status === "paused" ? "selected" : ""}>暂停</option></select></label></div><div class="modal-footer">${goal ? '<button type="button" class="secondary" id="clear-goal">清除目标</button>' : ""}<button type="submit" class="primary">保存目标</button></div></form>`,
    async (fd) => {
      await rpc(
        "thread/goal/set",
        {
          threadId: c.id,
          objective: fd.get("objective"),
          status: fd.get("status"),
          tokenBudget: fd.get("budget") ? Number(fd.get("budget")) : null,
          origin: "user",
        },
        c.deviceId,
      );
      closeModal();
      await loadGoal();
    },
  );
  if ($("#clear-goal"))
    $("#clear-goal").onclick = guard(async () => {
      await goalAction("clear");
      closeModal();
    });
}
async function backgroundTasksModal() {
  const c = state.selected,
    result = await rpc(
      "thread/backgroundTerminals/list",
      { threadId: c.id, limit: 100 },
      c.deviceId,
    );
  modal(
    "后台任务",
    `<div>${(result.data || []).map((task) => `<section class="panel"><pre>${esc(task.command || task.processId)}</pre><p class="muted small-text">${esc(task.cwd || "")}</p><button class="secondary" data-stop-process="${esc(task.processId)}">停止此任务</button></section>`).join("") || '<p class="muted">没有后台任务</p>'}</div>`,
  );
  $$("[data-stop-process]", $("#modal")).forEach(
    (button) =>
      (button.onclick = guard(async () => {
        await rpc(
          "thread/backgroundTerminals/terminate",
          { threadId: c.id, processId: button.dataset.stopProcess },
          c.deviceId,
        );
        await backgroundTasksModal();
      })),
  );
}
async function nativeSlashCommand(text) {
  const [, command, arg = ""] = text.match(/^\/(\w+)(?:\s+([\s\S]*))?$/) || [];
  const c = state.selected;
  if (!c) return;
  if (["model", "permissions"].includes(command)) {
    await sessionOptionsModal();
    return;
  }
  if (command === "effort") {
    if (!arg) {
      await sessionOptionsModal();
      return;
    }
    if (
      !modelCapabilities.efforts(selectedCatalog()).some((e) => e.value === arg)
    )
      throw new Error("此版本未提供该推理强度");
    await applyNativeSettings({ effort: arg });
    return;
  }
  if (command === "fast") {
    const tiers = modelCapabilities.tiers(selectedCatalog());
    if (tiers.length < 2) throw new Error("此版本没有额外速度档位");
    const i = tiers.findIndex(
      (t) => t.id === (c.settings?.serviceTier || "default"),
    );
    await applyNativeSettings({
      serviceTier: tiers[(i + 1) % tiers.length].id,
    });
    return;
  }
  if (command === "ultra") {
    if (
      !modelCapabilities
        .efforts(selectedCatalog())
        .some((e) => e.value === "ultra")
    )
      throw new Error("此版本不支持 Ultra");
    if (c.settings?.effort === "ultra")
      await applyNativeSettings({
        effort:
          state.ordinaryEfforts[c.model] ||
          selectedCatalog()?.defaultReasoningEffort ||
          null,
      });
    else {
      state.ordinaryEfforts[c.model] =
        c.settings?.effort || selectedCatalog()?.defaultReasoningEffort;
      await applyNativeSettings({ effort: "ultra" });
    }
    return;
  }
  if (command === "plan") {
    const mode =
      c.settings?.collaborationMode?.mode === "plan" ? "default" : "plan";
    await applyNativeSettings(
      {
        collaborationMode: {
          mode,
          settings: {
            model: c.model,
            reasoning_effort: c.settings?.effort || null,
            developer_instructions: null,
          },
        },
      },
      false,
    );
    toast(mode === "plan" ? "已切换 Plan 模式" : "已恢复默认模式");
    return;
  }
  if (command === "goal") {
    if (!arg) await goalModal();
    else if (["pause", "resume", "stop", "clear"].includes(arg))
      await goalAction(arg);
    else await goalAction("resume", arg);
    return;
  }
  if (command === "new") {
    showHome();
    return;
  }
  if (command === "fork") {
    $("#chat-fork").click();
    return;
  }
  if (command === "rename") {
    $("#chat-rename").click();
    return;
  }
  if (command === "archive") {
    $("#chat-archive").click();
    return;
  }
  if (command === "compact") {
    await rpc("thread/compact/start", { threadId: c.id }, c.deviceId);
    toast("已请求压缩上下文");
    return;
  }
  if (command === "review") {
    await rpc(
      "review/start",
      { threadId: c.id, target: { type: "uncommittedChanges" } },
      c.deviceId,
    );
    return;
  }
  if (command === "ps") {
    await backgroundTasksModal();
    return;
  }
  let result;
  if (command === "skills")
    result = await rpc("skills/list", { cwds: [c.cwd] }, c.deviceId);
  else if (command === "mcp")
    result = await rpc("mcpServerStatus/list", {}, c.deviceId);
  else
    result = {
      settings: c.settings,
      tokenUsage: c.tokenUsage || null,
      threadId: c.id,
    };
  modal(
    command === "status" ? "会话与上下文" : command.toUpperCase(),
    `<pre class="endpoint">${esc(JSON.stringify(result, null, 2))}</pre>`,
  );
}
function showHome() {
  state.loadSerial++;
  state.selected = null;
  state.activeTurn = "";
  state.items.clear();
  flushDeltas();
  $("#conversation").hidden = true;
  $("#welcome").hidden = false;
  $("#sidebar").classList.remove("visible");
  navigate("workspace");
  renderSessions();
  $("#home-prompt").focus();
}
async function sendFromHome(e) {
  e.preventDefault();
  const text = $("#home-prompt").value.trim();
  if (!text) return;
  const cwd = cwdNow();
  if (!cwd) throw new Error("请在设备管理中登记项目目录");
  const options = { cwd };
  if ($("#home-model").value.trim())
    options.model = $("#home-model").value.trim();
  if ($("#home-effort").value)
    options.config = { model_reasoning_effort: $("#home-effort").value };
  const result = await rpc("thread/start", options);
  const c = {
    ...result.thread,
    type: "codex",
    fresh: true,
    deviceId: state.device,
    deviceName: deviceNow()?.name,
    model: result.model,
    settings: {
      model: result.model,
      effort: result.reasoningEffort || "",
      serviceTier: result.serviceTier || "default",
      sandboxPolicy: result.sandbox,
      approvalPolicy: result.approvalPolicy,
    },
  };
  upsertNative(c);
  await refresh();
  await openSession(c);
  $("#prompt").value = text;
  await sendMessage({ preventDefault() {} });
  if ($("#home-prompt").value === text) {
    $("#home-prompt").value = "";
    saveDraft(null, "");
  }
}
function upsertNative(c) {
  const index = state.native.findIndex(
    (x) => x.id === c.id && x.deviceId === c.deviceId,
  );
  if (index >= 0) state.native[index] = { ...state.native[index], ...c };
  else state.native.push(c);
  if (state.native.length > 300) state.native = state.native.slice(-300);
  localStorage.setItem(
    "allai.native",
    JSON.stringify(
      state.native
        .filter((c) => !c.fresh)
        .map(
          ({
            id,
            name,
            title,
            preview,
            cwd,
            updatedAt,
            recencyAt,
            createdAt,
            deviceId,
            deviceName,
            archived,
            model,
          }) => ({
            id,
            name,
            title,
            preview: preview?.slice(0, 100),
            cwd,
            updatedAt,
            recencyAt,
            createdAt,
            deviceId,
            deviceName,
            archived,
            model,
          }),
        ),
    ),
  );
  renderSessions();
}
async function loadNative(device = state.device, more = false) {
  const params = {
    limit: 50,
    sortKey: "recency_at",
    modelProviders: [],
    archived: state.archived,
  };
  if (more && state.nativeCursor[device])
    params.cursor = state.nativeCursor[device];
  const result = await rpc("thread/list", params, device);
  state.nativeCursor[device] = result.nextCursor;
  for (const c of result.data || [])
    upsertNative({
      ...c,
      type: "codex",
      archived: state.archived,
      deviceId: device,
      deviceName: state.devices.find((d) => d.id === device)?.name,
    });
  await refresh();
  toast(
    `已读取 ${(result.data || []).length} 条 Codex 会话${result.nextCursor ? "，可再次点击继续读取" : ""}`,
  );
}
function markdown(text) {
  return DOMPurify.sanitize(marked.parse(text || "", { breaks: true }), {
    FORBID_TAGS: ["style", "form", "input", "button", "iframe"],
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: false,
  });
}
function messageContent(item) {
  if (item.type === "userMessage")
    return (item.content || [])
      .map(
        (x) => x.text || (x.type === "localImage" ? `[图片: ${x.path}]` : ""),
      )
      .join("\n");
  return item.text || item.content || "";
}
function messageNode(item) {
  const n = document.createElement("article");
  n.className = `message ${item.role === "user" || item.type === "userMessage" ? "user" : "assistant"}`;
  n.dataset.messageId = item.id;
  const isUser = n.classList.contains("user");
  const content = messageContent(item);
  const tool =
    item.type &&
    !["userMessage", "agentMessage", "reasoning"].includes(item.type);
  const reasoning =
    item.reasoning ||
    (item.type === "reasoning" ? (item.summary || []).join("\n") : "");
  let body = tool
    ? `<details><summary>${esc(item.type)} · ${esc(item.command || item.status || "工具调用")}</summary><pre>${esc(limitDisplay(item.aggregatedOutput || JSON.stringify(item, null, 2)))}</pre></details>`
    : `${reasoning ? `<details><summary>推理摘要</summary><div>${markdown(reasoning)}</div></details>` : ""}<div class="markdown">${markdown(typeof content === "string" ? content : JSON.stringify(content))}</div>`;
  n.innerHTML = `<div class="message-heading"><span class="message-avatar">${isUser ? "你" : tool ? "›" : "✳"}</span><strong>${esc(isUser ? "你" : tool ? "执行记录" : state.selected?.type === "codex" ? "Codex" : item.model || state.selected?.model || "Assistant")}</strong>${item.createdAt ? `<span>${timeAgo(item.createdAt)}</span>` : ""}${isUser && item.turnId ? `<button class="icon-button message-edit" data-edit-turn="${esc(item.turnId)}" data-edit-item="${esc(item.id)}" title="编辑并重新生成" aria-label="编辑并重新生成">${icon("edit")}</button>` : ""}</div><div class="message-body">${body}</div>${item.error ? `<p class="message-error">${esc(typeof item.error === "string" ? item.error : JSON.stringify(item.error))}</p>` : ""}`;
  return n;
}
function limitDisplay(s) {
  return typeof s === "string" && s.length > 100000
    ? s.slice(-100000) + "\n（此处仅显示末尾 100 KB）"
    : s;
}
function upsertItem(item, scroll = true) {
  if (!item?.id) return;
  state.items.set(item.id, { ...state.items.get(item.id), ...item });
  const container = $("#messages");
  const old = $(`[data-message-id="${CSS.escape(item.id)}"]`, container);
  const nearBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 180;
  const node = messageNode(state.items.get(item.id));
  if (old) {
    const open = $$("details", old).map((d) => d.open);
    $$("details", node).forEach((d, i) => {
      d.open = !!open[i];
    });
    old.replaceWith(node);
  } else container.append(node);
  while (state.items.size > 250) {
    const first = state.items.keys().next().value;
    state.items.delete(first);
    $(`[data-message-id="${CSS.escape(first)}"]`, container)?.remove();
  }
  if (scroll && nearBottom) container.scrollTop = container.scrollHeight;
}
function setRunning(running, detail = "") {
  state.running = running;
  renderGoal();
  $("#stop-generation").hidden = !running;
  $("#turn-state").classList.toggle("running", running);
  $("#turn-state").textContent = running
    ? detail || "正在执行，可以继续补充指令…"
    : detail;
}
async function openSession(c, restoreView = null) {
  flushDeltas();
  const serial = ++state.loadSerial;
  state.selected = c;
  if (c.deviceId) state.device = c.deviceId;
  if (c.cwd) state.cwd = c.cwd;
  state.activeTurn = "";
  state.items.clear();
  state.messagesCursor = null;
  $("#prompt").value = localStorage.getItem(draftKey(c)) || "";
  navigate("workspace");
  $("#welcome").hidden = true;
  $("#conversation").hidden = false;
  $("#messages").innerHTML = '<p class="muted small-text">正在读取会话…</p>';
  $("#approvals").innerHTML = "";
  $("#goal-bar").hidden = true;
  $("#chat-title").textContent = titleOf(c);
  $("#chat-meta").textContent =
    c.type === "codex"
      ? `${c.deviceName || deviceNow()?.name} · ${c.cwd || ""}`
      : `${state.providers.find((p) => p.id === c.providerId)?.name || ""} · API 会话`;
  $("#composer-model").innerHTML =
    `<option value="${esc(c.model || "")}">${esc(c.model || "默认版本")}</option>`;
  $("#chat-tools").hidden = c.type !== "codex";
  $("#attach-file").hidden = c.type !== "codex";
  $("#sidebar").classList.remove("visible");
  $("#chat-archive").title = c.archived ? "恢复会话" : "归档";
  $("#chat-archive").setAttribute(
    "aria-label",
    c.archived ? "恢复会话" : "归档会话",
  );
  renderSessions();
  setRunning(false);
  try {
    if (c.type === "chat") {
      const result = await api(`/chats/${c.id}/messages`);
      if (serial !== state.loadSerial) return;
      c.modelDefaults = await api(
        `/model-options?provider=${encodeURIComponent(c.providerId)}&model=${encodeURIComponent(c.model)}`,
      );
      if (serial !== state.loadSerial) return;
      $("#messages").innerHTML = "";
      state.messagesCursor = result.nextCursor;
      for (const m of result.data) upsertItem(m, false);
      setRunning(result.active);
      renderSessionOptions();
      addHistoryButton();
    } else {
      const snapshot = c.fresh
        ? {
            model: c.model,
            reasoningEffort: c.settings?.effort,
            serviceTier: c.settings?.serviceTier,
            sandbox: c.settings?.sandboxPolicy,
            approvalPolicy: c.settings?.approvalPolicy,
            thread: { turns: [] },
          }
        : c.archived
          ? await rpc(
              "thread/read",
              { threadId: c.id, includeTurns: false },
              c.deviceId,
            )
          : await rpc(
              "thread/resume",
              { threadId: c.id, excludeTurns: true },
              c.deviceId,
            );
      if (serial !== state.loadSerial) return;
      snapshot.model = snapshot.model || snapshot.thread?.model || c.model;
      c.model = snapshot.model;
      c.settings = {
        model: c.model,
        effort: snapshot.reasoningEffort || "",
        serviceTier: snapshot.serviceTier || "default",
        approvalPolicy: snapshot.approvalPolicy,
        sandboxPolicy: snapshot.sandbox,
        collaborationMode: snapshot.collaborationMode,
        ...(await api(`/devices/${c.deviceId}/threads/${c.id}/settings`)),
      };
      if (!state.catalogs[c.deviceId]) await loadVersions("codex", c.deviceId);
      renderSessionOptions();
      $("#messages").innerHTML = "";
      let result;
      try {
        result = c.fresh
          ? { data: [] }
          : await rpc(
              "thread/turns/list",
              {
                threadId: c.id,
                limit: 20,
                itemsView: "full",
                sortDirection: "desc",
              },
              c.deviceId,
            );
      } catch (e) {
        if (
          !/not found|no turns|not materialized|has no rollout|thread has not/i.test(
            e.message,
          )
        )
          throw e;
        result = { data: [] };
      }
      if (serial !== state.loadSerial) return;
      state.messagesCursor = result.nextCursor;
      const turns = [...(result.data || [])].reverse();
      for (const turn of turns) {
        for (const item of turn.items || [])
          upsertItem({ ...item, turnId: turn.id }, false);
        if (turn.status === "inProgress") {
          state.activeTurn = turn.id;
          setRunning(true);
        }
      }
      const active = (snapshot.thread?.turns || []).find(
        (t) => t.status === "inProgress",
      );
      if (active) {
        state.activeTurn = active.id;
        setRunning(true);
        for (const item of active.items || [])
          upsertItem({ ...item, turnId: active.id }, false);
      }
      addHistoryButton();
      await loadApprovals();
      await loadGoal();
    }
    if (serial !== state.loadSerial) return;
    const box = $("#messages");
    if (!state.items.size)
      box.innerHTML =
        '<div class="empty-recent"><p>发送消息开始对话。</p></div>';
    box.scrollTop =
      restoreView && !restoreView.bottom ? restoreView.top : box.scrollHeight;
    if (restoreView) {
      for (const [id, open] of restoreView.details) {
        const n = $(`[data-message-id="${CSS.escape(id)}"]`, box);
        if (n)
          $$("details", n).forEach((d, i) => {
            d.open = !!open[i];
          });
      }
    } else $("#prompt").focus();
  } catch (e) {
    if (serial === state.loadSerial)
      $("#messages").innerHTML =
        `<p class="error">${esc(e.message)}</p><p class="muted small-text">可再次选择此会话重试。</p>`;
    throw e;
  }
}
function addHistoryButton() {
  if (!state.messagesCursor) return;
  const button = document.createElement("button");
  button.className = "secondary";
  button.id = "load-history";
  button.textContent = "读取更早的消息";
  button.addEventListener("click", guard(busy(button, loadHistory)));
  $("#messages").prepend(button);
}
async function loadHistory() {
  const c = state.selected;
  const box = $("#messages");
  const height = box.scrollHeight;
  $("#load-history")?.remove();
  let items = [];
  if (c.type === "chat") {
    const result = await api(
      `/chats/${c.id}/messages?before=${encodeURIComponent(state.messagesCursor)}&limit=50`,
    );
    state.messagesCursor = result.nextCursor;
    items = result.data;
  } else {
    const result = await rpc(
      "thread/turns/list",
      {
        threadId: c.id,
        limit: 20,
        itemsView: "full",
        sortDirection: "desc",
        cursor: state.messagesCursor,
      },
      c.deviceId,
    );
    state.messagesCursor = result.nextCursor;
    items = [...result.data]
      .reverse()
      .flatMap((t) => (t.items || []).map((i) => ({ ...i, turnId: t.id })));
  }
  const frag = document.createDocumentFragment();
  for (const item of items) {
    if (!state.items.has(item.id)) {
      state.items.set(item.id, item);
      frag.append(messageNode(item));
    }
  }
  box.prepend(frag);
  addHistoryButton();
  box.scrollTop = box.scrollHeight - height;
}
async function sendMessage(e) {
  e.preventDefault();
  const text = $("#prompt").value.trim();
  const c = state.selected;
  if (!text || !c) return;
  if (
    c.type === "codex" &&
    /^\/(model|effort|fast|ultra|permissions|plan|status|goal|new|fork|rename|archive|compact|review|ps|skills|mcp)(?:\s|$)/.test(
      text,
    )
  ) {
    await nativeSlashCommand(text);
    if ($("#prompt").value === text) {
      $("#prompt").value = "";
      saveDraft(c, "");
    }
    return;
  }
  if (!state.items.size) $("#messages").innerHTML = "";
  $("#prompt").value = "";
  try {
    if (c.type === "chat") {
      await post(`/chats/${c.id}/messages`, { text });
      setRunning(true);
    } else {
      if (c.archived) {
        await rpc("thread/unarchive", { threadId: c.id }, c.deviceId);
        await rpc(
          "thread/resume",
          { threadId: c.id, excludeTurns: true },
          c.deviceId,
        );
        c.archived = false;
      }
      const input = [{ type: "text", text, text_elements: [] }];
      const params = { threadId: c.id, input, model: c.model };
      for (const [key, value] of Object.entries(c.settings || {}))
        if (
          value !== undefined &&
          value !== "" &&
          [
            "effort",
            "serviceTier",
            "summary",
            "approvalPolicy",
            "sandboxPolicy",
            "permissions",
            "approvalsReviewer",
            "collaborationMode",
          ].includes(key)
        )
          params[key] = value;
      let result;
      if (state.activeTurn) {
        result = await rpc(
          "turn/steer",
          { threadId: c.id, expectedTurnId: state.activeTurn, input },
          c.deviceId,
        );
      } else {
        result = await rpc("turn/start", params, c.deviceId);
        state.activeTurn = result.turn?.id || "";
      }
      c.fresh = false;
      upsertNative(c);
      setRunning(true);
    }
    scheduleRefresh();
    if (localStorage.getItem(draftKey(c)) === text) saveDraft(c, "");
  } catch (e) {
    if (currentKey(state.selected) === currentKey(c) && !$("#prompt").value) {
      $("#prompt").value = text;
      saveDraft(c, text);
    }
    throw e;
  }
}
async function stopGeneration() {
  const c = state.selected;
  if (!c) return;
  if (c.type === "chat") await post(`/chats/${c.id}/stop`);
  else {
    if (c.goal?.status === "active")
      await rpc(
        "thread/goal/set",
        { threadId: c.id, status: "paused", origin: "user" },
        c.deviceId,
      );
    if (state.activeTurn)
      await rpc(
        "turn/interrupt",
        { threadId: c.id, turnId: state.activeTurn },
        c.deviceId,
      );
  }
  setRunning(false, "已发送停止请求");
}
async function loadApprovals() {
  if (state.selected?.type !== "codex") return;
  const list = await api(`/devices/${state.device}/requests`);
  $("#approvals").innerHTML = "";
  for (const req of list)
    if (!req.params?.threadId || req.params.threadId === state.selected.id)
      renderApproval(req);
}
function renderApproval(req) {
  const key = `request-${req.id}`;
  if (document.getElementById(key)) return;
  const n = document.createElement("section");
  n.className = "approval-card";
  n.id = key;
  const p = req.params || {};
  if (req.method.includes("requestUserInput") && p.questions) {
    n.innerHTML = `<h4>Codex 需要你的输入</h4><form>${p.questions.map((q) => `<label>${esc(q.question)}${q.options?.length ? `<select name="${esc(q.id)}"><option value="">选择…</option>${q.options.map((o) => `<option value="${esc(o.label)}">${esc(o.label)}${o.description ? " — " + esc(o.description) : ""}</option>`).join("")}</select>` : ""}<input name="custom-${esc(q.id)}" placeholder="${q.options?.length ? "也可填写自定义回答" : "填写回答"}" ${q.isSecret ? 'type="password"' : ""}></label>`).join("")}<button class="primary" type="submit">提交回答</button></form>`;
    $("form", n).addEventListener(
      "submit",
      guard(async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target),
          answers = {};
        for (const q of p.questions)
          answers[q.id] = {
            answers: [fd.get("custom-" + q.id) || fd.get(q.id) || ""],
          };
        await post(`/devices/${state.device}/respond`, {
          id: req.id,
          result: { answers },
        });
        n.remove();
      }),
    );
  } else if (
    req.method.includes("requestApproval") &&
    /commandExecution|fileChange/.test(req.method)
  ) {
    n.innerHTML = `<h4>${req.method.includes("fileChange") ? "文件更改审批" : "命令执行审批"}</h4><pre>${esc(p.command || p.reason || JSON.stringify(p, null, 2))}</pre><button class="primary" data-decision="accept">允许本次</button><button class="secondary" data-decision="acceptForSession">此会话允许</button><button class="secondary" data-decision="decline">拒绝</button>`;
    $$("[data-decision]", n).forEach((b) =>
      b.addEventListener(
        "click",
        guard(async () => {
          await post(`/devices/${state.device}/respond`, {
            id: req.id,
            result: { decision: b.dataset.decision },
          });
          n.remove();
        }),
      ),
    );
  } else {
    n.innerHTML = `<h4>${esc(req.method)}</h4><pre>${esc(JSON.stringify(p, null, 2))}</pre><p class="muted small-text">这是原生协议请求，请填写此方法要求的结果 JSON。</p><textarea rows="3" placeholder="{}"></textarea><button class="primary">提交结果</button>`;
    $("button", n).addEventListener(
      "click",
      guard(async () => {
        const result = JSON.parse($("textarea", n).value);
        await post(`/devices/${state.device}/respond`, { id: req.id, result });
        n.remove();
      }),
    );
  }
  $("#approvals").append(n);
}
function connectEvents() {
  state.eventSource?.close();
  const es = new EventSource(
    "/api/events" +
      (state.cursor ? "?after=" + encodeURIComponent(state.cursor) : ""),
  );
  state.eventSource = es;
  let opened = false;
  es.addEventListener("cursor", (e) => {
    if (!state.cursor) state.cursor = JSON.parse(e.data);
  });
  es.addEventListener("resync", () => {
    state.cursor = "";
    guard(resync)();
  });
  es.addEventListener("allai", (e) => {
    state.cursor = e.lastEventId;
    try {
      handleEvent(JSON.parse(e.data));
    } catch (err) {
      console.error("Event rendering:", err.message);
    }
  });
  es.onopen = () => {
    $("#connection-label").textContent = "本地服务已连接";
    $("#footer-status").textContent = "已连接";
    if (opened) guard(resync)();
    opened = true;
  };
  es.onerror = () => {
    $("#connection-label").textContent = "连接恢复中…";
    $("#footer-status").textContent = "连接恢复中…";
  };
}
let deltaTimer;
const deltaUpdates = new Map();
function queueDelta(id, patch) {
  const old = deltaUpdates.get(id) || {};
  for (const k of Object.keys(patch)) old[k] = (old[k] || "") + patch[k];
  deltaUpdates.set(id, old);
  if (!deltaTimer)
    deltaTimer = setTimeout(() => {
      deltaTimer = null;
      for (const [key, changes] of deltaUpdates) {
        const item = state.items.get(key) || {
          id: key,
          type: "agentMessage",
          role: "assistant",
          content: "",
        };
        for (const k of Object.keys(changes))
          item[k] = (item[k] || "") + changes[k];
        upsertItem(item);
      }
      deltaUpdates.clear();
    }, 70);
}
function flushDeltas() {
  if (deltaTimer) {
    clearTimeout(deltaTimer);
    deltaTimer = null;
  }
  deltaUpdates.clear();
}
function handleEvent(e) {
  const p = e.params || {},
    method = e.method,
    c = state.selected;
  if (method === "allai/device" || method === "allai/devicesChanged") {
    scheduleRefresh();
    return;
  }
  if (method === "allai/resync") {
    guard(resync)();
    return;
  }
  if (method.startsWith("chat/")) {
    if (method === "chat/completed") {
      scheduleRefresh();
      notifyCompletion();
    }
    if (c?.type !== "chat" || c.id !== p.chatId) return;
    if (method === "chat/message") upsertItem(p);
    if (method === "chat/delta") {
      if (!state.items.has(p.id))
        state.items.set(p.id, {
          id: p.id,
          role: "assistant",
          model: p.model,
          content: "",
        });
      queueDelta(p.id, { content: p.text || "", reasoning: p.reasoning || "" });
      setRunning(true);
    }
    if (method === "chat/completed") {
      deltaUpdates.delete(p.id);
      upsertItem(p);
      setRunning(false, p.error ? "生成未完整结束" : "");
    }
    return;
  }
  if (c?.type !== "codex" || e.deviceId !== c.deviceId) return;
  const tid = p.threadId || p.thread?.id;
  if (tid && tid !== c.id) return;
  if (method === "allai/settings") {
    if (p.threadId === c.id) {
      c.settings = { ...c.settings, ...p.settings };
      if (p.settings?.model) c.model = p.settings.model;
      renderSessionOptions();
    }
    return;
  }
  if (method === "thread/settings/updated") {
    const settings = p.threadSettings || {};
    c.settings = {
      ...c.settings,
      ...settings,
      effort: Object.prototype.hasOwnProperty.call(settings, "effort")
        ? settings.effort
        : Object.prototype.hasOwnProperty.call(settings, "reasoningEffort")
          ? settings.reasoningEffort
          : c.settings?.effort,
    };
    if (settings.model) c.model = settings.model;
    renderSessionOptions();
    return;
  }
  if (method === "allai/request") {
    if (!p.params?.threadId || p.params.threadId === c.id) renderApproval(p);
    return;
  }
  if (method === "allai/requestResolved") {
    document.getElementById("request-" + p.id)?.remove();
    return;
  }
  if (method === "allai/recovered" && p.threadId === c.id) {
    guard(resync)();
    return;
  }
  if (method === "turn/started") {
    state.activeTurn = p.turn?.id || "";
    setRunning(true);
    return;
  }
  if (method === "turn/completed") {
    state.activeTurn = "";
    setRunning(false, p.turn?.error?.message || "");
    scheduleRefresh();
    guard(loadApprovals)();
    notifyCompletion();
    return;
  }
  if (method === "item/started" || method === "item/completed") {
    if (p.item) {
      deltaUpdates.delete(p.item.id);
      upsertItem({ ...p.item, turnId: p.turnId });
    }
    return;
  }
  if (method === "item/agentMessage/delta") {
    queueDelta(p.itemId, { text: p.delta || "" });
    return;
  }
  if (method === "item/commandExecution/outputDelta") {
    queueDelta(p.itemId, { aggregatedOutput: p.delta || "" });
    return;
  }
  if (method === "thread/goal/updated") {
    c.goal = p.goal;
    renderGoal();
    return;
  }
  if (method === "thread/goal/cleared") {
    c.goal = null;
    renderGoal();
    return;
  }
  if (method === "thread/tokenUsage/updated") {
    c.tokenUsage = p.tokenUsage;
    const usage = p.tokenUsage?.last || {};
    $("#token-usage").textContent =
      `上下文 ${Number(usage.totalTokens || 0).toLocaleString()}${p.tokenUsage?.modelContextWindow ? " / " + Number(p.tokenUsage.modelContextWindow).toLocaleString() : ""} tokens`;
    return;
  }
  if (method === "thread/name/updated") {
    c.name = p.threadName || p.name;
    $("#chat-title").textContent = titleOf(c);
    upsertNative(c);
    return;
  }
  if (method === "error") toast(p.error?.message || "Codex 返回错误", true);
}
let resyncing = false;
async function resync() {
  if (resyncing) return;
  resyncing = true;
  const box = $("#messages"),
    view = {
      top: box.scrollTop,
      bottom: box.scrollHeight - box.scrollTop - box.clientHeight < 120,
      details: [...state.items.keys()].map((id) => {
        const n = $(`[data-message-id="${CSS.escape(id)}"]`, box);
        return [id, n ? $$("details", n).map((d) => d.open) : []];
      }),
    };
  try {
    await refresh();
    if (state.selected) await openSession(state.selected, view);
  } finally {
    resyncing = false;
  }
}
async function renderUsage() {
  $("#usage-cards").innerHTML =
    `<section class="usage-card"><h3>GPT / Codex 账户额度</h3><select id="quota-device">${state.devices.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join("")}</select> <button id="load-quota" class="secondary">读取原生额度</button><div id="quota-result"></div></section>${state.providers
      .filter((p) => p.balancePath)
      .map(
        (p) =>
          `<section class="usage-card"><h3>${esc(p.name)}</h3><button class="secondary" data-balance="${esc(p.id)}" ${p.hasKey || p.authType === "none" ? "" : "disabled"}>查询余额</button><div id="balance-${esc(p.id)}"></div></section>`,
      )
      .join("")}`;
  $("#load-quota").addEventListener(
    "click",
    guard(
      busy($("#load-quota"), async () => {
        const id = $("#quota-device").value;
        const [account, usage] = await Promise.all([
          rpc("account/read", { refreshToken: false }, id),
          rpc("account/rateLimits/read", {}, id),
        ]);
        const bucketMap = usage.rateLimitsByLimitId || {
          default: usage.rateLimits,
        };
        let html = `<p class="muted small-text">${esc(account.account?.email || account.account?.type || "已连接账户")} · ${esc(account.account?.planType || "")}</p>`;
        for (const [name, bucket] of Object.entries(bucketMap)) {
          if (!bucket) continue;
          html += `<h4>${esc(bucket.limitName || name)}</h4>`;
          for (const [key, w] of [
            ["主窗口", bucket.primary],
            ["次窗口", bucket.secondary],
          ]) {
            if (!w) continue;
            const remaining = Math.max(0, 100 - w.usedPercent);
            html += `<div class="quota-window"><div class="quota-label"><span>${esc(key)}${w.windowDurationMins ? " · " + esc(w.windowDurationMins) + " 分钟" : ""}</span><strong>剩余 ${remaining}%</strong></div><div class="quota-track"><span style="width:${remaining}%"></span></div><small>${w.resetsAt ? "重置于 " + new Date(w.resetsAt * 1000).toLocaleString() : "未提供重置时间"}</small></div>`;
          }
          if (bucket.credits)
            html += `<p class="small-text">积分：${bucket.credits.unlimited ? "不限" : esc(bucket.credits.balance ?? "未提供")}</p>`;
        }
        if (usage.rateLimitResetCredits) {
          const credits = usage.rateLimitResetCredits;
          html += `<p>可用重置积分：${esc(credits.availableCount)}</p>${(credits.credits || []).map((c) => `<p class="muted small-text">${esc(c.title || c.description || c.id)} · ${c.expiresAt ? "到期 " + new Date(c.expiresAt * 1000).toLocaleString() : "未提供到期时间"}</p>`).join("")}`;
        }
        if (!Object.values(bucketMap).some((b) => b?.primary || b?.secondary))
          html += '<p class="muted">此账户未返回可显示的额度窗口。</p>';
        $("#quota-result").innerHTML = html;
      }),
    ),
  );
}
async function loadSettings() {
  const [settings, updates] = await Promise.all([
    api("/settings"),
    api("/updates"),
  ]);
  $("#auto-check").checked = settings.autoCheck;
  $("#codex-check").checked = settings.checkCodex;
  $("#update-url").value = settings.updateUrl || "";
  showUpdates(updates);
  await refreshStatus();
}
function showUpdates(v) {
  const lines = [];
  if (v.checkedAt)
    lines.push("检查时间：" + new Date(v.checkedAt * 1000).toLocaleString());
  for (const [name, key] of [
    ["AllAI", "app"],
    ["Codex CLI", "codex"],
  ]) {
    const d = v[key];
    if (!d) continue;
    lines.push(
      `${name}：${d.error || d.message || (d.available ? "发现新版本 " + d.latest : "当前已是最新 " + (d.latest || ""))}`,
    );
    if (d.installed) lines.push("已安装：" + d.installed);
  }
  $("#update-results").textContent = lines.join("\n");
  for (const key of ["app", "codex"]) {
    const d = v[key];
    if (d?.available && /^https:\/\//.test(d.url || "")) {
      const a = document.createElement("a");
      a.href = d.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent =
        " 打开 " + (key === "app" ? "AllAI" : "Codex") + " 发布页面 ↗";
      $("#update-results").append(a);
    }
  }
}
async function refreshStatus() {
  const s = await api("/status");
  const mb = (s.rssBytes || s.heapBytes) / 1048576;
  $("#metric-memory").innerHTML = `${mb.toFixed(1)} <small>MB</small>`;
  $("#footer-memory").textContent = `${mb.toFixed(1)} MB`;
  $("#runtime-stats").innerHTML = [
    ["系统", s.os + " / " + s.arch],
    ["版本", s.version],
    [
      "核心 RSS",
      s.rssBytes ? (s.rssBytes / 1048576).toFixed(1) + " MiB" : "此平台未采集",
    ],
    ["Go 堆内存", (s.heapBytes / 1048576).toFixed(1) + " MiB"],
    ["运行时间", Math.floor(s.uptime / 60) + " 分钟"],
    ["终端 / 正在调用的 API", s.terminals + " / " + (s.activeAPICalls || 0)],
    ["数据目录", s.dataDir],
  ]
    .map(
      ([a, b]) =>
        `<div class="stat-row"><span>${esc(a)}</span><span>${esc(b)}</span></div>`,
    )
    .join("");
}
let term, fitAddon, termResizeObserver;
function ensureTerm() {
  if (term) return;
  term = new Terminal({
    fontSize: 12,
    fontFamily: '"Cascadia Code",Consolas,monospace',
    cursorBlink: true,
    scrollback: 1000,
    theme: { background: "#101210", foreground: "#dce5d2", cursor: "#d0e9a1" },
    allowProposedApi: false,
  });
  fitAddon = new FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open($("#terminal-container"));
  term.onData((data) => {
    const ws = state.termSockets.get(state.currentTerm);
    if (ws?.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ type: "input", data }));
  });
  termResizeObserver = new ResizeObserver(() => {
    if (!$("#bottom-panel").hidden && !$("#terminal-container").hidden) {
      fitAddon.fit();
      sendTermResize();
    }
  });
  termResizeObserver.observe($("#terminal-container"));
}
function sendTermResize() {
  const ws = state.termSockets.get(state.currentTerm);
  if (ws?.readyState === WebSocket.OPEN)
    ws.send(
      JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }),
    );
}
async function showTerminal(create = false) {
  $("#bottom-panel").hidden = false;
  $("#terminal-container").hidden = false;
  $("#terminal-tabs").hidden = false;
  $("#file-browser").hidden = true;
  $("#terminal-tab").classList.add("active");
  $("#files-tab").classList.remove("active");
  ensureTerm();
  state.terms = await api("/terminals");
  renderTermTabs();
  if (create || !state.terms.length) {
    const d = deviceNow();
    if (!cwdNow()) throw new Error("请先登记一个项目目录");
    const t = await post("/terminals", {
      deviceId: d.id,
      cwd: cwdNow(),
      cols: term.cols,
      rows: term.rows,
    });
    state.terms.push(t);
    await attachTerminal(t.id);
  } else
    await attachTerminal(
      state.currentTerm && state.terms.some((t) => t.id === state.currentTerm)
        ? state.currentTerm
        : state.terms[0].id,
    );
  requestAnimationFrame(() => {
    fitAddon.fit();
    sendTermResize();
  });
}
function renderTermTabs() {
  $("#terminal-tabs").innerHTML = state.terms
    .map(
      (t, i) =>
        `<button data-terminal="${esc(t.id)}" class="${t.id === state.currentTerm ? "active" : ""}">${t.running ? "●" : "○"} ${i + 1} · ${esc(t.cwd.split(/[\\/]/).pop())}</button>`,
    )
    .join("");
}
async function attachTerminal(id) {
  ensureTerm();
  for (const [other, ws] of state.termSockets) {
    ws.onclose = null;
    ws.close();
    state.termSockets.delete(other);
  }
  state.currentTerm = id;
  term.reset();
  state.termOffsets.set(id, 0);
  renderTermTabs();
  const ws = new WebSocket(
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/terminals/${id}/stream?after=0`,
  );
  state.termSockets.set(id, ws);
  ws.onmessage = (e) => {
    const f = JSON.parse(e.data);
    if (id !== state.currentTerm) return;
    if (f.type === "ready" && f.reset) term.reset();
    if (f.type === "output") {
      const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      state.termOffsets.set(id, f.offset + bytes.length);
      term.write(bytes);
    }
    if (f.type === "exit") {
      term.writeln(`\r\n[终端已退出: ${f.code}]`);
      guard(async () => {
        state.terms = await api("/terminals");
        renderTermTabs();
      })();
    }
  };
  ws.onopen = () => {
    fitAddon.fit();
    sendTermResize();
    term.focus();
  };
  ws.onclose = () => {
    if (!$("#bottom-panel").hidden && state.currentTerm === id)
      toast("终端连接已断开，重新打开终端可恢复输出");
  };
  ws.onerror = () => {};
}
function hidePanel() {
  $("#bottom-panel").hidden = true;
  for (const ws of state.termSockets.values()) {
    ws.onclose = null;
    ws.close();
  }
  state.termSockets.clear();
}
async function showFiles(p = cwdNow()) {
  $("#bottom-panel").hidden = false;
  $("#terminal-container").hidden = true;
  $("#terminal-tabs").hidden = true;
  $("#file-browser").hidden = false;
  $("#files-tab").classList.add("active");
  $("#terminal-tab").classList.remove("active");
  $("#file-path").value = p;
  const v = await api(
    `/files?device=${encodeURIComponent(state.device)}&path=${encodeURIComponent(p)}`,
  );
  $("#file-path").value = v.path;
  const parent = v.path.replace(/[\\/][^\\/]+[\\/]?$/, "") || "/";
  $("#file-entries").innerHTML =
    `<button class="file-entry" data-file-dir="${esc(parent)}">${icon("folder")}<span>.. 上一级</span></button>` +
    v.entries
      .map(
        (f) =>
          `<button class="file-entry" ${f.isDirectory ? "data-file-dir" : "data-file"}="${esc(f.path)}">${icon(f.isDirectory ? "folder" : "file")}<span>${esc(f.name)}</span><span>${f.isDirectory ? "" : f.size ? Math.ceil(f.size / 1024) + " KB" : ""}</span></button>`,
      )
      .join("");
}
async function openFile(p) {
  const v = await api(
    `/files/content?device=${encodeURIComponent(state.device)}&path=${encodeURIComponent(p)}`,
  );
  const download = `/api/files/download?device=${encodeURIComponent(state.device)}&path=${encodeURIComponent(p)}`;
  if (v.binary) {
    modal(
      p.split(/[\\/]/).pop(),
      `<p class="muted">二进制文件 · ${v.size} bytes</p><a class="primary" href="${download}">下载原文件</a>`,
    );
    return;
  }
  modal(
    p.split(/[\\/]/).pop(),
    `<form><p class="muted">${esc(p)}</p><textarea class="code-editor" name="content" spellcheck="false">${esc(v.content)}</textarea><div class="modal-footer"><a class="secondary" href="${download}">下载</a>${deviceNow().transport === "local" ? '<button type="submit" class="primary">保存文件</button>' : '<span class="muted small-text">远程预览为只读</span>'}</div></form>`,
    async (fd) => {
      const result = await api("/files/content", {
        method: "PUT",
        body: JSON.stringify({
          device: state.device,
          path: p,
          content: fd.get("content"),
          hash: v.hash,
        }),
      });
      v.hash = result.hash;
      toast("文件已保存");
    },
  );
}
function nativeToolsModal() {
  const c = state.selected;
  if (c?.type !== "codex") return;
  modal(
    "Codex 原生能力",
    `<p class="muted">会话沿用执行设备上的登录、MCP、Skills 与原生配置。完整协议可通过下方请求工具调用。</p><div class="card-actions"><button class="secondary" id="native-models">模型列表</button><button class="secondary" id="native-skills">Skills</button><button class="secondary" id="native-mcp">MCP</button><button class="secondary" id="native-compact">压缩上下文</button><button class="secondary" id="native-goal">Goal</button><button class="secondary" id="native-tasks">后台任务</button><button class="secondary" id="native-login">登录 ChatGPT</button></div><form id="native-rpc-form">${field("method", "原生 JSON-RPC 方法", "thread/read")}<label>参数 JSON<textarea name="params" rows="5">${esc(JSON.stringify({ threadId: c.id, includeTurns: false }, null, 2))}</textarea></label>${footer("执行请求")}</form><pre id="native-result" class="endpoint"></pre>`,
    async (fd) => {
      $("#native-result").textContent = JSON.stringify(
        await rpc(fd.get("method"), JSON.parse(fd.get("params")), c.deviceId),
        null,
        2,
      );
    },
  );
  const show = async (method, params) => {
    $("#native-result").textContent = "正在读取…";
    $("#native-result").textContent = JSON.stringify(
      await rpc(method, params, c.deviceId),
      null,
      2,
    );
  };
  $("#native-goal").onclick = guard(goalModal);
  $("#native-tasks").onclick = guard(backgroundTasksModal);
  $("#native-models").onclick = guard(() => show("model/list", { limit: 100 }));
  $("#native-skills").onclick = guard(() =>
    show("skills/list", { cwds: [c.cwd] }),
  );
  $("#native-mcp").onclick = guard(() => show("mcpServerStatus/list", {}));
  $("#native-compact").onclick = guard(() =>
    show("thread/compact/start", { threadId: c.id }),
  );
  $("#native-login").onclick = guard(async () => {
    const v = await rpc("account/login/start", { type: "chatgpt" }, c.deviceId);
    $("#native-result").textContent = JSON.stringify(v, null, 2);
    if (v.authUrl) {
      const a = document.createElement("a");
      a.href = v.authUrl;
      a.rel = "noreferrer";
      a.target = "_blank";
      a.textContent = "打开 OpenAI 登录页面 ↗";
      if (/^https:\/\//.test(v.authUrl)) $("#native-result").append(a);
    }
  });
}
async function confirmAction(title, text, action) {
  modal(
    title,
    `<p class="muted">${esc(text)}</p><form>${footer("确认")}</form>`,
    async () => {
      await action();
      closeModal();
    },
  );
}
function bindEvents() {
  paintIcons();
  $("#today").textContent = new Date().toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  document.addEventListener(
    "click",
    guard(async (e) => {
      const n = e.target.closest("button,[data-nav]");
      if (!n) return;
      if (n.dataset.nav) {
        navigate(n.dataset.nav);
        return;
      }
      if (n.dataset.goalAction) {
        await goalAction(n.dataset.goalAction);
        return;
      }
      if (n.dataset.session) {
        const c = allSessions().find(
          (c) => currentKey(c) === n.dataset.session,
        );
        if (c) await openSession(c);
        return;
      }
      if (n.dataset.siteEdit) {
        websiteModal(n.dataset.siteEdit);
        return;
      }
      if (n.dataset.siteOpen) {
        await openWebsite(n.dataset.siteOpen);
        return;
      }
      if (n.dataset.sitePreview) {
        await previewWebsite(n.dataset.sitePreview);
        return;
      }
      if (n.dataset.providerEdit !== undefined) {
        providerModal(n.dataset.providerEdit);
        return;
      }
      if (n.dataset.providerModels) {
        n.disabled = true;
        try {
          const v = await post(`/providers/${n.dataset.providerModels}/models`);
          toast(`读取到 ${v.models.length} 个模型`);
          await refresh();
        } finally {
          n.disabled = false;
        }
        return;
      }
      if (n.dataset.providerOperations) {
        apiOperationsModal(n.dataset.providerOperations);
        return;
      }
      if (n.dataset.providerRequest) {
        providerRequestModal(n.dataset.providerRequest);
        return;
      }
      if (n.dataset.deviceEdit) {
        deviceModal(n.dataset.deviceEdit);
        return;
      }
      if (n.dataset.deviceSelect) {
        state.device = n.dataset.deviceSelect;
        state.cwd = deviceNow()?.projects?.[0] || "";
        renderDevices();
        return;
      }
      if (n.dataset.project) {
        state.device = n.dataset.projectDevice;
        state.cwd = n.dataset.project;
        renderDevices();
        return;
      }
      if (n.dataset.deviceConnect) {
        n.disabled = true;
        try {
          const d = state.devices.find((d) => d.id === n.dataset.deviceConnect);
          await post(
            `/devices/${d.id}/${d.status === "connected" ? "disconnect" : "connect"}`,
          );
          await refresh();
        } finally {
          n.disabled = false;
        }
        return;
      }
      if (n.dataset.deviceDelete) {
        await confirmAction(
          "删除设备",
          "移除连接配置并关闭此设备的终端。设备上的项目与原生会话仍保留。",
          async () => {
            await api(`/devices/${n.dataset.deviceDelete}`, {
              method: "DELETE",
            });
            await refresh();
          },
        );
        return;
      }
      if (n.dataset.deviceTerminal) {
        state.device = n.dataset.deviceTerminal;
        state.cwd = deviceNow()?.projects?.[0] || "";
        await showTerminal(true);
        return;
      }
      if (n.dataset.balance) {
        const id = n.dataset.balance;
        n.disabled = true;
        try {
          const v = await post(`/providers/${id}/balance`);
          const root = $(`#balance-${CSS.escape(id)}`);
          if (!v.supported) {
            root.innerHTML = `<p class="muted small-text">${esc(v.message)}</p>`;
          } else {
            const data = v.data;
            if (data.balance_infos) {
              root.innerHTML = data.balance_infos
                .map(
                  (b) =>
                    `<p class="usage-value">${esc(b.total_balance)} <small class="muted small-text">${esc(b.currency)}</small></p><p class="muted small-text">赠金 ${esc(b.granted_balance)} · 充值 ${esc(b.topped_up_balance)}</p>`,
                )
                .join("");
            } else if (data.data?.available_balance !== undefined) {
              root.innerHTML = `<p class="usage-value">${esc(data.data.available_balance)} <small class="muted small-text">余额</small></p>`;
            } else
              root.innerHTML = `<pre>${esc(JSON.stringify(data, null, 2))}</pre>`;
          }
        } finally {
          n.disabled = false;
        }
        return;
      }
      if (n.dataset.terminal) {
        await attachTerminal(n.dataset.terminal);
        return;
      }
      if (n.dataset.fileDir) {
        await showFiles(n.dataset.fileDir);
        return;
      }
      if (n.dataset.file) {
        await openFile(n.dataset.file);
        return;
      }
      if (n.dataset.editTurn) {
        const c = state.selected,
          item = state.items.get(n.dataset.editItem);
        const text = messageContent(item);
        modal(
          "编辑消息并重新生成",
          `<form><p class="muted">将从这条消息重新开始，后续会话记录将被移除。工作区文件保留当前状态。</p><textarea class="code-editor" name="text">${esc(text)}</textarea>${footer("编辑并重新生成")}</form>`,
          async (fd) => {
            if (state.activeTurn)
              await rpc("turn/interrupt", {
                threadId: c.id,
                turnId: state.activeTurn,
              });
            await rpc("thread/revert", {
              threadId: c.id,
              beforeTurnId: n.dataset.editTurn,
            });
            await rpc("turn/start", {
              threadId: c.id,
              input: [
                { type: "text", text: fd.get("text"), text_elements: [] },
              ],
            });
            closeModal();
            await openSession(c);
          },
        );
      }
    }),
  );
  $("#new-chat").onclick = showHome;
  $("#brand-home").onclick = showHome;
  $("#home-options").onclick = () => newChatModal($("#home-provider").value);
  $("#home-provider").onchange = updateHomeModel;
  const loadHomeCatalog = guard(async () => {
    if (
      $("#home-provider").value === "codex" &&
      !state.catalogs[state.device]
    ) {
      await loadVersions("codex");
      if ($("#home-provider").value === "codex") updateHomeModel();
    }
  });
  $("#home-version").addEventListener("focus", loadHomeCatalog);
  $("#home-effort").addEventListener("focus", loadHomeCatalog);
  $("#home-composer").addEventListener(
    "submit",
    guard(busy($("#home-send"), sendFromHome)),
  );
  $("#home-prompt").addEventListener("keydown", (e) => {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.isComposing &&
      e.keyCode !== 229
    ) {
      e.preventDefault();
      $("#home-composer").requestSubmit();
    }
  });
  $("#quick-codex").onclick = () => newChatModal("codex");
  $("#add-provider").onclick = () => providerModal();
  $("#add-website").onclick = () => websiteModal();
  $("#close-browser").onclick = guard(async () => {
    await post("/browser", { action: "close" });
    toast("操作浏览器已关闭");
  });
  const toolsTab = (web) => {
    $("#api-tools-panel").hidden = web;
    $("#website-tools-panel").hidden = !web;
    $("#add-provider").hidden = web;
    $("#api-tools-tab").classList.toggle("active", !web);
    $("#website-tools-tab").classList.toggle("active", web);
  };
  $("#api-tools-tab").onclick = () => toolsTab(false);
  $("#website-tools-tab").onclick = () => toolsTab(true);
  $("#add-device").onclick = () => deviceModal();
  $("#add-device-small").onclick = () => deviceModal();
  $("#modal-close").onclick = closeModal;
  $("#modal").addEventListener("click", (e) => {
    if (e.target === $("#modal")) {
      const b = $("#modal").getBoundingClientRect();
      if (
        e.clientX < b.left ||
        e.clientX > b.right ||
        e.clientY < b.top ||
        e.clientY > b.bottom
      )
        closeModal();
    }
  });
  $("#menu-toggle").onclick = () => $("#sidebar").classList.toggle("visible");
  $("#sidebar-close").onclick = () => $("#sidebar").classList.remove("visible");
  $("#theme-toggle").onclick = () => {
    const light = document.documentElement.classList.toggle("light");
    localStorage.setItem("allai.theme", light ? "light" : "dark");
  };
  $("#search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSessions, 150);
  });
  $("#refresh-sessions").onclick = guard(refresh);
  $("#home-refresh").onclick = guard(refresh);
  $("#load-codex").onclick = guard(
    busy($("#load-codex"), () =>
      loadNative(state.device, !!state.nativeCursor[state.device]),
    ),
  );
  $("#filter-all").onclick = guard(async () => {
    state.archived = false;
    $("#filter-all").classList.add("active");
    $("#filter-archived").classList.remove("active");
    await refresh();
  });
  $("#filter-archived").onclick = guard(async () => {
    state.archived = true;
    $("#filter-archived").classList.add("active");
    $("#filter-all").classList.remove("active");
    await refresh();
  });
  $("#composer").addEventListener(
    "submit",
    guard(busy($("#send"), sendMessage)),
  );
  $("#prompt").addEventListener("input", () =>
    saveDraft(state.selected, $("#prompt").value),
  );
  $("#home-prompt").value = localStorage.getItem("allai.draft.home") || "";
  $("#home-prompt").addEventListener("input", () =>
    saveDraft(null, $("#home-prompt").value),
  );
  $("#prompt").addEventListener("keydown", (e) => {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.isComposing &&
      e.keyCode !== 229
    ) {
      e.preventDefault();
      $("#composer").requestSubmit();
    }
  });
  $("#stop-generation").onclick = guard(stopGeneration);
  $("#chat-tools").onclick = nativeToolsModal;
  $("#session-options").onclick = guard(sessionOptionsModal);
  $("#effort").onchange = guard(async () => {
    const value = $("#effort").value;
    const c = state.selected;
    if (c?.type === "chat") {
      const extra = {
        ...effectiveChatExtra(c),
        reasoning_effort: null,
        thinking: null,
      };
      if (value) {
        if (value === "enabled" || value === "disabled")
          extra.thinking = { type: value };
        else extra.reasoning_effort = value;
      }
      await applyChatOptions(c, c.model, { ...c.options, extra });
      return;
    }
    state.ordinaryEfforts[state.selected.model] = value;
    localStorage.setItem(
      "allai.standard-effort." + state.selected.model,
      value,
    );
    await applyNativeSettings({
      effort: value || selectedCatalog()?.defaultReasoningEffort || null,
    });
  });
  $("#speed-control").onclick = guard(async () => {
    const tiers = modelCapabilities.tiers(selectedCatalog()),
      current = state.selected.settings?.serviceTier || "default",
      i = tiers.findIndex((t) => t.id === current);
    await applyNativeSettings({
      serviceTier: tiers[(i + 1) % tiers.length].id,
    });
  });
  $("#ultra-toggle").onchange = guard(async () => {
    const c = state.selected,
      catalog = selectedCatalog(c);
    if ($("#ultra-toggle").checked) {
      state.ordinaryEfforts[c.model] =
        c.settings?.effort || catalog?.defaultReasoningEffort || "";
      localStorage.setItem(
        "allai.standard-effort." + c.model,
        state.ordinaryEfforts[c.model],
      );
      await applyNativeSettings({ effort: "ultra" });
    } else {
      await applyNativeSettings({
        effort:
          state.ordinaryEfforts[c.model] ||
          localStorage.getItem("allai.standard-effort." + c.model) ||
          catalog?.defaultReasoningEffort ||
          null,
      });
    }
  });
  $("#chat-rename").onclick = () => {
    const c = state.selected;
    modal(
      "重命名会话",
      `<form>${field("name", "会话名称", titleOf(c), "text", "required")}${footer("保存")}</form>`,
      async (fd) => {
        if (c.type === "chat") {
          await api(`/chats/${c.id}`, {
            method: "PATCH",
            body: JSON.stringify({ title: fd.get("name") }),
          });
          c.title = fd.get("name");
        } else {
          await rpc(
            "thread/name/set",
            { threadId: c.id, name: fd.get("name") },
            c.deviceId,
          );
          c.name = fd.get("name");
          upsertNative(c);
        }
        $("#chat-title").textContent = titleOf(c);
        closeModal();
        await refresh();
      },
    );
  };
  $("#chat-fork").onclick = guard(async () => {
    const c = state.selected;
    let fork;
    if (c.type === "chat")
      fork = { ...(await post(`/chats/${c.id}/fork`)), type: "chat" };
    else {
      const result = await rpc(
        "thread/fork",
        { threadId: c.id, excludeTurns: true },
        c.deviceId,
      );
      fork = {
        ...result.thread,
        type: "codex",
        deviceId: c.deviceId,
        deviceName: c.deviceName,
        model: result.model,
      };
      upsertNative(fork);
    }
    await refresh();
    await openSession(fork);
    toast("已创建分支，可作为侧聊继续");
  });
  $("#chat-archive").onclick = guard(async () => {
    const c = state.selected,
      archived = !c.archived;
    if (c.type === "chat")
      await api(`/chats/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived }),
      });
    else {
      await rpc(
        archived ? "thread/archive" : "thread/unarchive",
        { threadId: c.id },
        c.deviceId,
      );
      c.archived = archived;
      upsertNative(c);
    }
    state.selected = null;
    $("#conversation").hidden = true;
    $("#welcome").hidden = false;
    await refresh();
  });
  $("#attach-file").onclick = () =>
    modal(
      "附加文件",
      `<form>${field("path", "执行设备上的绝对文件路径", "", "text", "required")}<p class="muted">路径会附加到消息，Codex 使用原生工具读取文件。图片可使用原生 RPC 的 localImage 输入。</p>${footer("附加到消息")}</form>`,
      async (fd) => {
        $("#prompt").value += `\nAttached file: ${fd.get("path")}`;
        closeModal();
        $("#prompt").focus();
      },
    );
  $("#refresh-usage").onclick = guard(renderUsage);
  $("#settings-form").addEventListener(
    "submit",
    guard(async (e) => {
      e.preventDefault();
      await api("/settings", {
        method: "PUT",
        body: JSON.stringify({
          autoCheck: $("#auto-check").checked,
          checkCodex: $("#codex-check").checked,
          updateUrl: $("#update-url").value,
        }),
      });
      toast("设置已保存");
    }),
  );
  $("#check-updates").onclick = guard(
    busy($("#check-updates"), async () =>
      showUpdates(await post("/updates/check")),
    ),
  );
  $("#logout").onclick = guard(async () => {
    await post("/logout");
    showLogin();
  });
  $("#terminal-toggle").onclick = guard(() =>
    $("#bottom-panel").hidden ? showTerminal() : hidePanel(),
  );
  $("#terminal-new").onclick = guard(() => showTerminal(true));
  $("#terminal-tab").onclick = guard(() => showTerminal());
  $("#files-tab").onclick = guard(() => showFiles());
  $("#panel-close").onclick = hidePanel;
  $("#terminal-device").onchange = () => {
    state.device = $("#terminal-device").value;
    state.cwd = deviceNow()?.projects?.[0] || "";
    renderDevices();
  };
  $("#terminal-kill").onclick = guard(async () => {
    if (state.currentTerm) {
      const id = state.currentTerm;
      state.termSockets.get(id)?.close();
      await api(`/terminals/${id}`, { method: "DELETE" });
      state.terms = state.terms.filter((t) => t.id !== id);
      state.currentTerm = null;
      if (state.terms.length) await attachTerminal(state.terms[0].id);
      else {
        term?.reset();
        renderTermTabs();
      }
    }
  });
  $("#file-path-form").addEventListener(
    "submit",
    guard(async (e) => {
      e.preventDefault();
      await showFiles($("#file-path").value);
    }),
  );
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "k") {
      e.preventDefault();
      showHome();
    }
    if (
      e.key === "/" &&
      !/INPUT|TEXTAREA/.test(document.activeElement.tagName)
    ) {
      e.preventDefault();
      $("#search").focus();
    }
  });
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await post("/login", { token: $("#login-token").value.trim() });
      $("#login-token").value = "";
      await start();
    } catch (err) {
      $("#login-error").textContent = err.message;
    }
  });
}
async function start() {
  await refresh();
  $("#login").hidden = true;
  $("#app").hidden = false;
  connectEvents();
  await refreshStatus();
}
async function boot() {
  if (localStorage.getItem("allai.theme") === "light")
    document.documentElement.classList.add("light");
  try {
    state.native = JSON.parse(localStorage.getItem("allai.native") || "[]").map(
      (c) => ({ ...c, type: "codex" }),
    );
  } catch {
    state.native = [];
  }
  bindEvents();
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has("connect")) {
    const token = hash.get("connect");
    history.replaceState(null, "", location.pathname + location.search);
    try {
      await post("/login", { token });
    } catch (e) {
      $("#login-error").textContent = e.message;
    }
  }
  try {
    await start();
  } catch (e) {
    showLogin();
    if (!/密钥|登录/.test(e.message)) $("#login-error").textContent = e.message;
  }
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller
            )
              toast("界面有新版本，完成当前操作后重新打开工作台即可更新。");
          });
        });
      })
      .catch(() => {});
  }
  setInterval(() => {
    if (!document.hidden && !$("#app").hidden) guard(refreshStatus)();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !$("#app").hidden) guard(resync)();
  });
  window.addEventListener("online", () => {
    if (!$("#app").hidden) {
      connectEvents();
      guard(resync)();
    }
  });
}
async function notifyCompletion() {
  if (
    document.hasFocus() ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  )
    return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg)
      await reg.showNotification("AllAI · 任务已完成", {
        body: "打开工作台查看回复。",
        icon: "/icon-192.png",
        tag: "allai-completed",
      });
    else
      new Notification("AllAI · 任务已完成", {
        body: "打开工作台查看回复。",
        icon: "/icon-192.png",
      });
  } catch {}
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  $("#install-app").hidden = false;
});
$("#install-app").onclick = guard(async () => {
  if (deferredInstall) {
    await deferredInstall.prompt();
    deferredInstall = null;
    $("#install-app").hidden = true;
  }
});
boot();
