import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { Client, normalizeServer } from "./client";
import { pickNativeOptions } from "./models";

let context: vscode.ExtensionContext;
let selectedDevice = "local";
let panel: vscode.WebviewPanel | undefined;
let currentSession: any;
let stream: AbortController | undefined;
let streamCursor = "";
let devices: DeviceTree, sessions: ChatTree, status: vscode.StatusBarItem;
const disposables: vscode.Disposable[] = [];
const key = (url: string) => "allai.token:" + url;
function serverUrl() {
  return normalizeServer(
    vscode.workspace
      .getConfiguration("allai")
      .get<string>("serverUrl", "http://127.0.0.1:18888"),
  );
}
async function client() {
  const url = serverUrl(),
    token = await context.secrets.get(key(url));
  if (!token) throw new Error("请先执行 AllAI: 连接工作台");
  return new Client(url, token);
}
function command(id: string, fn: (...args: any[]) => any) {
  disposables.push(
    vscode.commands.registerCommand(id, async (...args: any[]) => {
      try {
        return await fn(...args);
      } catch (e) {
        vscode.window.showErrorMessage("AllAI: " + (e as Error).message);
      }
    }),
  );
}
async function refresh() {
  const c = await client();
  [devices.items, sessions.items] = await Promise.all([
    c.request("/devices"),
    c.request("/api-tools"),
  ]);
  devices.refresh();
  sessions.refresh();
  status.text = "$(hubot) AllAI";
  status.tooltip = `${devices.items.length} 个设备 · ${sessions.items.length} 个已启用 API`;
}
class NodeItem extends vscode.TreeItem {
  constructor(
    label: string,
    public data: any,
    collapsible = vscode.TreeItemCollapsibleState.None,
  ) {
    super(label, collapsible);
  }
}
class DeviceTree implements vscode.TreeDataProvider<NodeItem> {
  items: any[] = [];
  private emitter = new vscode.EventEmitter<NodeItem | undefined>();
  onDidChangeTreeData = this.emitter.event;
  refresh() {
    this.emitter.fire(undefined);
  }
  getTreeItem(n: NodeItem) {
    return n;
  }
  getChildren(n?: NodeItem) {
    if (n)
      return (n.data.projects || []).map((path: string) => {
        const item = new NodeItem(path, { device: n.data.id, cwd: path });
        item.iconPath = new vscode.ThemeIcon("folder");
        item.command = {
          command: "allai.selectProject",
          title: "选择项目",
          arguments: [item.data],
        };
        return item;
      });
    return this.items.map((d) => {
      const n = new NodeItem(
        d.name,
        d,
        vscode.TreeItemCollapsibleState.Expanded,
      );
      n.description = d.status === "connected" ? "已连接" : d.transport;
      n.iconPath = new vscode.ThemeIcon(
        d.transport === "ssh" ? "remote" : "device-desktop",
      );
      n.tooltip = d.host || "本机";
      return n;
    });
  }
}
class ChatTree implements vscode.TreeDataProvider<NodeItem> {
  items: any[] = [];
  private emitter = new vscode.EventEmitter<NodeItem | undefined>();
  onDidChangeTreeData = this.emitter.event;
  refresh() {
    this.emitter.fire(undefined);
  }
  getTreeItem(n: NodeItem) {
    return n;
  }
  getChildren() {
    return this.items.map((c) => {
      const n = new NodeItem(c.name, c);
      n.description = `${c.operations?.length || 0} 个接口`;
      n.tooltip = c.description;
      n.iconPath = new vscode.ThemeIcon("tools");
      n.command = {
        command: "allai.openWorkbench",
        title: "管理 API",
      };
      return n;
    });
  }
}
async function selectDevice() {
  if (!devices.items.length) await refresh();
  const selected = await vscode.window.showQuickPick(
    devices.items.map((d) => ({
      label: d.name,
      description: d.transport,
      detail: d.host || "本机",
      value: d.id,
    })),
    { title: "选择执行设备" },
  );
  if (selected) selectedDevice = selected.value;
  return selected?.value;
}
async function newChat(initialText?: string) {
  const c = await client();
  if (!(await selectDevice())) return;
  const d = devices.items.find((d) => d.id === selectedDevice);
  const cwd = await vscode.window.showInputBox({
    title: "执行设备上的项目绝对路径",
    value:
      context.workspaceState.get<string>("allai.cwd") ||
      d.projects?.[0] ||
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
  });
  if (!cwd) return;
  const catalog = await c.rpc(selectedDevice, "model/list", {
    limit: 100,
    includeHidden: true,
  });
  const options = await pickNativeOptions(catalog.data || []);
  if (!options) return;
  const result = await c.rpc(selectedDevice, "thread/start", {
    cwd,
    model: options.model,
    serviceTier: options.serviceTier,
    config: options.effort ? { model_reasoning_effort: options.effort } : {},
  });
  await openSession({
    ...result.thread,
    type: "codex",
    fresh: true,
    deviceId: selectedDevice,
    model: result.model,
  });
  if (initialText)
    panel?.webview.postMessage({ type: "draft", text: initialText });
}
function html(webview: vscode.Webview) {
  const nonce = randomBytes(20).toString("base64");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';"><style nonce="${nonce}">body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:20px;max-width:950px;margin:auto}header{display:flex;gap:12px;align-items:center;border-bottom:1px solid var(--vscode-panel-border);padding-bottom:15px}h2{font-size:17px;margin:0}small{color:var(--vscode-descriptionForeground)}#messages{min-height:30vh;padding:20px 0}.message{border-bottom:1px solid var(--vscode-panel-border);padding:15px 0}.role{font-size:11px;color:var(--vscode-descriptionForeground);margin-bottom:10px}.body{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.8 var(--vscode-editor-font-family)}textarea{box-sizing:border-box;width:100%;min-height:100px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border);padding:12px;font:13px var(--vscode-editor-font-family)}button{cursor:pointer;background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;border-radius:3px;padding:8px 14px;margin:10px 7px 0 0}#status{color:var(--vscode-descriptionForeground);font-size:11px;min-height:20px}.error{color:var(--vscode-errorForeground)}</style></head><body><header><h2 id="title">AllAI</h2><small id="model"></small></header><button id="refresh">刷新 / 恢复</button><button id="workbench">完整工作台</button><button id="options">模型选项</button><div id="messages" aria-live="polite"></div><p id="status"></p><form id="composer"><textarea id="prompt" placeholder="发送消息，Enter 发送，Shift + Enter 换行" aria-label="消息"></textarea><button type="submit">发送消息 ↑</button><button type="button" id="stop">停止</button></form><script nonce="${nonce}">
const vscode=acquireVsCodeApi(),items=new Map();const $=id=>document.getElementById(id);function put(m){if(!m.id)return;let n=items.get(m.id);if(!n){n=document.createElement('article');n.className='message';n.innerHTML='<div class="role"></div><div class="body"></div>';items.set(m.id,n);$('messages').append(n);}n.firstChild.textContent=m.role||m.type||'assistant';n.lastChild.textContent=m.content||m.text||m.aggregatedOutput||JSON.stringify(m);if(items.size>200){const id=items.keys().next().value;items.get(id).remove();items.delete(id);}}window.addEventListener('message',e=>{const m=e.data;if(m.type==='snapshot'){$('title').textContent=m.title;$('model').textContent=m.model||'';$('messages').textContent='';items.clear();for(const item of m.items)put(item);$('status').textContent=m.active?'正在生成…':'';}if(m.type==='item')put(m.item);if(m.type==='delta'){let n=items.get(m.id);if(!n){put({id:m.id,role:'assistant',content:''});n=items.get(m.id);}n.lastChild.textContent+=m.text||'';}if(m.type==='status')$('status').textContent=m.text;if(m.type==='error'){$('status').textContent=m.text;$('status').className='error';}if(m.type==='draft'){$('prompt').value=m.text;$('prompt').focus();}});$('composer').onsubmit=e=>{e.preventDefault();const text=$('prompt').value.trim();if(text){vscode.postMessage({type:'send',text});$('prompt').value='';}};$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('composer').requestSubmit();}};$('stop').onclick=()=>vscode.postMessage({type:'stop'});$('refresh').onclick=()=>vscode.postMessage({type:'refresh'});$('workbench').onclick=()=>vscode.postMessage({type:'workbench'});$('options').onclick=()=>vscode.postMessage({type:'options'});vscode.postMessage({type:'ready'});
</script></body></html>`;
}
async function openSession(session: any) {
  currentSession = session;
  stream?.abort();
  streamCursor = "";
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      "allai.chat",
      "AllAI",
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: false },
    );
    panel.webview.html = html(panel.webview);
    panel.onDidDispose(() => {
      stream?.abort();
      panel = undefined;
      currentSession = undefined;
    });
    panel.onDidChangeViewState((e) => {
      if (!e.webviewPanel.visible) stream?.abort();
      else void loadSnapshot().then(startEvents).catch(showError);
    });
    panel.webview.onDidReceiveMessage(async (m) => {
      try {
        if (m.type === "ready" || m.type === "refresh") {
          await loadSnapshot();
          startEvents();
        }
        if (m.type === "send") await send(m.text);
        if (m.type === "stop") await stop();
        if (m.type === "workbench") await openWorkbench();
        if (m.type === "options") await configureModelOptions();
      } catch (e) {
        showError(e);
      }
    });
  } else {
    panel.reveal(vscode.ViewColumn.Beside);
    await loadSnapshot();
    startEvents();
  }
  panel.title = "AllAI · " + (session.title || session.name || "Codex");
}
function showError(e: unknown) {
  panel?.webview.postMessage({ type: "error", text: (e as Error).message });
}
let activeTurn = "";
async function loadSnapshot() {
  if (!panel || !currentSession) return;
  const c = await client(),
    session = currentSession;
  let items: any[] = [],
    active = false;
  activeTurn = "";
  if (session.type === "chat") {
    const res = await c.request(`/chats/${session.id}/messages`);
    items = res.data;
    active = res.active;
  } else {
    const snapshot = session.fresh
      ? { model: session.model }
      : await c.rpc(session.deviceId, "thread/resume", {
          threadId: session.id,
          excludeTurns: true,
        });
    session.model = snapshot.model;
    let turns: any[] = [];
    try {
      turns = session.fresh
        ? []
        : (
            await c.rpc(session.deviceId, "thread/turns/list", {
              threadId: session.id,
              limit: 20,
              itemsView: "full",
              sortDirection: "desc",
            })
          ).data || [];
    } catch (e) {
      if (
        !/not materialized|has no rollout|thread has not/i.test(
          (e as Error).message,
        )
      )
        throw e;
    }
    for (const t of [...turns].reverse()) {
      items.push(
        ...t.items.map((i: any) =>
          i.type === "userMessage"
            ? {
                ...i,
                content: i.content.map((x: any) => x.text || "").join("\n"),
              }
            : i,
        ),
      );
      if (t.status === "inProgress") {
        active = true;
        activeTurn = t.id;
      }
    }
    const requests = await c.request(`/devices/${session.deviceId}/requests`);
    if (requests.some((r: any) => r.params?.threadId === session.id))
      panel.webview.postMessage({
        type: "status",
        text: "有待处理审批，请在完整工作台中查看并回复。",
      });
  }
  panel?.webview.postMessage({
    type: "snapshot",
    title: session.title || session.name || "Codex",
    model: session.model,
    items: items.slice(-200),
    active,
  });
}
function startEvents() {
  stream?.abort();
  const controller = new AbortController();
  stream = controller;
  void (async () => {
    let delay = 1000;
    while (!controller.signal.aborted && panel?.visible) {
      try {
        const c = await client();
        await c.events(
          controller.signal,
          (e) => {
            if (e.id) streamCursor = e.id;
            if (e.event === "resync") {
              streamCursor = "";
              void loadSnapshot().catch(showError);
              return;
            }
            if (e.event !== "allai") return;
            const v = JSON.parse(e.data),
              p = v.params || {},
              session = currentSession;
            if (!session) return;
            if (session.type === "chat") {
              if (p.chatId !== session.id) return;
              if (v.method === "chat/delta")
                panel?.webview.postMessage({
                  type: "delta",
                  id: p.id,
                  text: p.text,
                });
              if (v.method === "chat/message" || v.method === "chat/completed")
                panel?.webview.postMessage({ type: "item", item: p });
              if (v.method === "chat/completed")
                panel?.webview.postMessage({
                  type: "status",
                  text: p.error || "回复已完成",
                });
            } else {
              if (
                v.deviceId !== session.deviceId ||
                (p.threadId && p.threadId !== session.id)
              )
                return;
              if (v.method === "item/agentMessage/delta")
                panel?.webview.postMessage({
                  type: "delta",
                  id: p.itemId,
                  text: p.delta,
                });
              if (v.method === "item/completed")
                panel?.webview.postMessage({ type: "item", item: p.item });
              if (v.method === "turn/started") activeTurn = p.turn?.id || "";
              if (v.method === "turn/completed") {
                activeTurn = "";
                panel?.webview.postMessage({
                  type: "status",
                  text: p.turn?.error?.message || "任务已完成",
                });
              }
              if (v.method === "allai/request")
                panel?.webview.postMessage({
                  type: "status",
                  text: "有原生审批或输入请求，请点击完整工作台处理。",
                });
            }
          },
          streamCursor,
        );
        delay = 1000;
      } catch (e) {
        if (controller.signal.aborted) return;
        showError(e);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        controller.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      delay = Math.min(30000, delay * 2);
      if (!controller.signal.aborted) await loadSnapshot().catch(showError);
    }
  })();
}
async function send(text: string) {
  if (!currentSession || typeof text !== "string" || text.length > 256 * 1024)
    return;
  const c = await client(),
    s = currentSession;
  if (s.type === "chat") await c.request(`/chats/${s.id}/messages`, { text });
  else {
    const input = [{ type: "text", text, text_elements: [] }];
    const result = await c.rpc(
      s.deviceId,
      activeTurn ? "turn/steer" : "turn/start",
      activeTurn
        ? { threadId: s.id, expectedTurnId: activeTurn, input }
        : { threadId: s.id, input },
    );
    activeTurn = result.turn?.id || activeTurn;
    s.fresh = false;
  }
  panel?.webview.postMessage({ type: "status", text: "正在生成…" });
}
async function stop() {
  const c = await client(),
    s = currentSession;
  if (!s) return;
  if (s.type === "chat") await c.request(`/chats/${s.id}/stop`, {});
  else if (activeTurn)
    await c.rpc(s.deviceId, "turn/interrupt", {
      threadId: s.id,
      turnId: activeTurn,
    });
}
async function openWorkbench() {
  const url = serverUrl();
  const token = await context.secrets.get(key(url));
  await vscode.env.openExternal(
    vscode.Uri.parse(
      url + (token ? "/#connect=" + encodeURIComponent(token) : "/"),
    ),
  );
}

async function configureModelOptions() {
  if (!currentSession) throw new Error("请先打开会话");
  const c = await client(),
    s = currentSession;
  if (s.type === "codex") {
    const result = await c.rpc(s.deviceId, "model/list", {
      limit: 100,
      includeHidden: true,
    });
    const settings = await pickNativeOptions(result.data || [], s.model);
    if (!settings) return;
    await c.request(
      `/devices/${s.deviceId}/threads/${s.id}/settings`,
      { settings, saveDefaults: true },
      "PATCH",
    );
    s.model = settings.model;
  } else {
    const providers = await c.request("/providers");
    const provider = providers.find((p: any) => p.id === s.providerId);
    const versions: string[] = provider?.models || [];
    const version = await vscode.window.showQuickPick(versions, {
      title: "切换模型版本",
    });
    if (!version) return;
    await c.request(`/chats/${s.id}`, { model: version }, "PATCH");
    s.model = version;
  }
  await loadSnapshot();
  vscode.window.showInformationMessage("AllAI 模型选项已保存");
}

async function openTerminal() {
  if (!(await selectDevice())) return;
  const c = await client(),
    d = devices.items.find((d) => d.id === selectedDevice);
  const cwd = await vscode.window.showInputBox({
    title: "设备上的终端目录",
    value: context.workspaceState.get<string>("allai.cwd") || d.projects?.[0],
  });
  if (!cwd) return;
  const info = await c.request("/terminals", {
    deviceId: selectedDevice,
    cwd,
    cols: 100,
    rows: 28,
  });
  const write = new vscode.EventEmitter<string>();
  const close = new vscode.EventEmitter<number>();
  let socket: WebSocket | undefined;
  const pty: vscode.Pseudoterminal = {
    onDidWrite: write.event,
    onDidClose: close.event,
    open: () => {
      socket = new WebSocket(
        c.url.replace(/^http/, "ws") + `/api/terminals/${info.id}/stream`,
        c.websocketOptions(),
      );
      socket.on("message", (bytes) => {
        const f = JSON.parse(bytes.toString());
        if (f.type === "output")
          write.fire(Buffer.from(f.data, "base64").toString("utf8"));
        if (f.type === "exit") close.fire(f.code);
      });
      socket.on("error", (e) => write.fire("\r\nAllAI: " + e.message + "\r\n"));
    },
    close: () => {
      socket?.close();
      void c
        .request(`/terminals/${info.id}`, undefined, "DELETE")
        .catch(() => {});
      write.dispose();
      close.dispose();
    },
    handleInput: (data) => {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ type: "input", data }));
    },
    setDimensions: (size) => {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(
          JSON.stringify({
            type: "resize",
            cols: size.columns,
            rows: size.rows,
          }),
        );
    },
  };
  const terminal = vscode.window.createTerminal({
    name: "AllAI · " + d.name,
    pty,
  });
  terminal.show();
  context.subscriptions.push(terminal);
}
export function activate(ctx: vscode.ExtensionContext) {
  context = ctx;
  devices = new DeviceTree();
  sessions = new ChatTree();
  disposables.push(
    vscode.window.registerTreeDataProvider("allai.devices", devices),
    vscode.window.registerTreeDataProvider("allai.sessions", sessions),
  );
  status = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    80,
  );
  status.text = "$(hubot) AllAI";
  status.command = "allai.quota";
  status.tooltip = "AllAI · 查看额度";
  status.show();
  disposables.push(status);
  command("allai.connect", async () => {
    const input = await vscode.window.showInputBox({
      title: "AllAI 服务地址",
      value: serverUrl(),
    });
    if (!input) return;
    const url = normalizeServer(input);
    const token = await vscode.window.showInputBox({
      title: "AllAI 连接密钥",
      password: true,
      ignoreFocusOut: true,
    });
    if (!token) return;
    await new Client(url, token.trim()).request("/status");
    await ctx.secrets.store(key(url), token.trim());
    await vscode.workspace
      .getConfiguration("allai")
      .update("serverUrl", url, vscode.ConfigurationTarget.Global);
    await refresh();
    vscode.window.showInformationMessage("AllAI 已连接");
  });
  command("allai.disconnect", async () => {
    stream?.abort();
    await ctx.secrets.delete(key(serverUrl()));
    devices.items = [];
    sessions.items = [];
    devices.refresh();
    sessions.refresh();
  });
  command("allai.refresh", refresh);
  command("allai.openWorkbench", openWorkbench);
  command("allai.newChat", () => newChat());
  command("allai.openSession", openSession);
  command("allai.terminal", openTerminal);
  command("allai.modelOptions", configureModelOptions);
  command("allai.codexHistory", async () => {
    if (!(await selectDevice())) return;
    const c = await client();
    const result = await c.rpc(selectedDevice, "thread/list", {
      limit: 50,
      sortKey: "recency_at",
      modelProviders: [],
    });
    const picked = await vscode.window.showQuickPick<{
      label: string;
      description: string;
      value: any;
    }>(
      (result.data || []).map((s: any) => ({
        label: s.name || s.preview || s.id,
        description: s.cwd,
        value: s,
      })),
      { title: "选择原生 Codex 会话" },
    );
    if (picked)
      await openSession({
        ...picked.value,
        type: "codex",
        deviceId: selectedDevice,
      });
  });
  command("allai.selectProject", async (d) => {
    selectedDevice = d.device;
    await ctx.workspaceState.update("allai.cwd", d.cwd);
    vscode.window.showInformationMessage("AllAI 项目：" + d.cwd);
  });
  command("allai.sendSelection", async () => {
    const e = vscode.window.activeTextEditor;
    if (!e || e.selection.isEmpty) return;
    const text = `文件: ${e.document.uri.fsPath}\n\n\`\`\`${e.document.languageId}\n${e.document.getText(e.selection)}\n\`\`\``;
    if (panel && currentSession) {
      panel.reveal();
      panel.webview.postMessage({ type: "draft", text });
    } else await newChat(text);
  });
  command("allai.quota", async () => {
    if (!(await selectDevice())) return;
    const c = await client();
    const usage = await c.rpc(selectedDevice, "account/rateLimits/read", {});
    const doc = await vscode.workspace.openTextDocument({
      language: "json",
      content: JSON.stringify(usage, null, 2),
    });
    await vscode.window.showTextDocument(doc, { preview: true });
    const primary = usage.rateLimits?.primary;
    if (primary)
      status.text = `$(hubot) AllAI ${Math.max(0, 100 - primary.usedPercent)}%`;
  });
  ctx.subscriptions.push(...disposables);
  void ctx.secrets.get(key(serverUrl())).then((token) => {
    if (token)
      void refresh().catch(() => {
        status.tooltip = "AllAI 服务未连接，点击连接后刷新";
      });
  });
}
export function deactivate() {
  stream?.abort();
  panel?.dispose();
}
