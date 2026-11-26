export function normalizeServer(raw: string): string {
  const u = new URL(raw);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !["", "/"].includes(u.pathname)
  )
    throw new Error("请输入 AllAI 的 HTTP(S) 根地址，不包含密钥或路径。");
  return u.origin;
}
export interface StreamEvent {
  event: string;
  data: string;
  id: string;
}
export class SSEDecoder {
  private buffer = "";
  feed(chunk: string): StreamEvent[] {
    this.buffer = (this.buffer + chunk).replace(/\r\n/g, "\n");
    if (this.buffer.length > 2 * 1024 * 1024)
      throw new Error("事件超过大小限制");
    const events: StreamEvent[] = [];
    let pos: number;
    while ((pos = this.buffer.indexOf("\n\n")) >= 0) {
      const block = this.buffer.slice(0, pos);
      this.buffer = this.buffer.slice(pos + 2);
      let event = "message",
        id = "",
        data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("id:")) id = line.slice(3).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) events.push({ event, id, data: data.join("\n") });
    }
    return events;
  }
}
export class Client {
  constructor(
    public readonly url: string,
    private readonly token: string,
  ) {}
  async request(path: string, body?: unknown, method?: string): Promise<any> {
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("Invalid API path");
    const res = await fetch(this.url + "/api" + path, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(95000),
      redirect: "error",
    });
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }
  async rpc(
    device: string,
    method: string,
    params: unknown = {},
  ): Promise<any> {
    return (
      await this.request(`/devices/${encodeURIComponent(device)}/rpc`, {
        method,
        params,
      })
    ).result;
  }
  websocketOptions() {
    return { headers: { Authorization: "Bearer " + this.token } };
  }
  async events(
    signal: AbortSignal,
    onEvent: (e: StreamEvent) => void,
    cursor = "",
  ): Promise<void> {
    const res = await fetch(this.url + "/api/events", {
      headers: {
        Authorization: "Bearer " + this.token,
        ...(cursor ? { "Last-Event-ID": cursor } : {}),
      },
      signal,
      redirect: "error",
    });
    if (!res.ok || !res.body) throw new Error("无法连接事件流");
    const decoder = new SSEDecoder();
    const utf8 = new TextDecoder();
    for await (const bytes of res.body as any)
      for (const event of decoder.feed(utf8.decode(bytes, { stream: true })))
        onEvent(event);
  }
}
