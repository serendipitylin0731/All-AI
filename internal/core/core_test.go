package core

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gorilla/websocket"
)

func testServer(t *testing.T) (*Server, *httptest.Server) {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	s, e := New(Options{DataDir: t.TempDir(), Addr: listener.Addr().String(), Assets: fstest.MapFS{"index.html": {Data: []byte("AllAI")}}})
	if e != nil {
		t.Fatal(e)
	}
	_ = s.store.Put("settings", "updates", Settings{})
	h := httptest.NewUnstartedServer(s.Handler())
	h.Listener.Close()
	h.Listener = listener
	h.Start()
	t.Cleanup(func() { h.Close(); s.Close() })
	return s, h
}
func request(t *testing.T, s *Server, h *httptest.Server, method, path, body string) (int, map[string]any) {
	t.Helper()
	req, e := http.NewRequest(method, h.URL+path, strings.NewReader(body))
	if e != nil {
		t.Fatal(e)
	}
	req.Header.Set("Authorization", "Bearer "+s.Token())
	req.Header.Set("Content-Type", "application/json")
	res, e := http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}
func TestAuthOriginAndSecretStorage(t *testing.T) {
	s, h := testServer(t)
	res, e := http.Get(h.URL + "/api/status")
	if e != nil {
		t.Fatal(e)
	}
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Fatalf("unauthorized = %d", res.StatusCode)
	}
	req, _ := http.NewRequest("POST", h.URL+"/api/login", strings.NewReader(`{"token":"`+s.Token()+`"}`))
	req.Header.Set("Origin", "https://evil.example")
	res, e = http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("cross-origin login = %d", res.StatusCode)
	}
	req, _ = http.NewRequest("GET", h.URL+"/", nil)
	req.Host = "evil.example"
	res, e = http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	res.Body.Close()
	if res.StatusCode != 421 {
		t.Fatalf("DNS rebinding = %d", res.StatusCode)
	}
	code, v := request(t, s, h, "POST", "/api/providers", `{"name":"test","baseUrl":"https://example.com/v1","apiKey":"test-secret-never-return","models":[]}`)
	if code != 200 {
		t.Fatal(code, v)
	}
	serialized, _ := json.Marshal(v)
	if strings.Contains(string(serialized), "test-secret") {
		t.Fatal("secret leaked in API response")
	}
	var p Provider
	if e = s.store.Get("providers", v["id"].(string), &p); e != nil {
		t.Fatal(e)
	}
	if p.Secret == "test-secret-never-return" {
		t.Fatal("secret stored unencrypted")
	}
	plain, e := s.store.Unseal(p.Secret)
	if e != nil || plain != "test-secret-never-return" {
		t.Fatal("credential did not round trip")
	}
}
func TestEventsReplayAndGaps(t *testing.T) {
	s, _ := testServer(t)
	for i := 0; i < 1030; i++ {
		s.hub.Publish("local", "test", map[string]any{"n": i})
	}
	ch, events, gap := s.hub.Subscribe(s.hub.epoch, 1020)
	defer s.hub.Unsubscribe(ch)
	if gap || len(events) != 10 {
		t.Fatalf("replay: gap=%v events=%d", gap, len(events))
	}
	for _, args := range []struct {
		epoch string
		after uint64
	}{{s.hub.epoch, 1}, {"old-epoch", 1030}, {s.hub.epoch, 2000}} {
		c, _, gap := s.hub.Subscribe(args.epoch, args.after)
		s.hub.Unsubscribe(c)
		if !gap {
			t.Fatal("missing cursor gap")
		}
	}
	s.hub.Publish("local", "live", nil)
	select {
	case e := <-ch:
		if e.ID != 1031 {
			t.Fatal(e.ID)
		}
	case <-time.After(time.Second):
		t.Fatal("lost live event")
	}
}
func TestMessageOrderPaginationAndFork(t *testing.T) {
	s, h := testServer(t)
	chat := Chat{ID: "chat-original", Title: "Test", ProviderID: "deepseek", Model: "arbitrary-model", UpdatedAt: 1}
	if e := s.store.Put("chats", chat.ID, chat); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 7; i++ {
		m := Message{ID: fmt.Sprint(i), ChatID: chat.ID, Role: "user", Content: fmt.Sprint(i), CreatedAt: 123}
		if e := s.saveMessage(&m); e != nil {
			t.Fatal(e)
		}
	}
	seen := []string{}
	before := ""
	for {
		messages, next, e := s.messages(chat.ID, before, 3)
		if e != nil {
			t.Fatal(e)
		}
		for _, m := range messages {
			seen = append(seen, m.Content)
		}
		if next == "" {
			break
		}
		before = next
	}
	if strings.Join(seen, ",") != "4,5,6,1,2,3,0" {
		t.Fatal("pagination lost or reordered messages:", seen)
	}
	code, v := request(t, s, h, "POST", "/api/chats/"+chat.ID+"/fork", `{}`)
	if code != 201 {
		t.Fatal(code, v)
	}
	msgs, _, e := s.messages(v["id"].(string), "", 20)
	if e != nil || len(msgs) != 7 {
		t.Fatal("fork lost history", e, len(msgs))
	}
}
func TestStreamingUsageAndTruncation(t *testing.T) {
	s, _ := testServer(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer mock-key" {
			t.Error("missing upstream auth")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"outline\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"世界\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":4}}\n\ndata: [DONE]\n\n")
	}))
	defer up.Close()
	p, e := s.saveProvider(Provider{Name: "mock", BaseURL: up.URL, Kind: "custom", Models: []string{"any-model"}}, "mock-key", false)
	if e != nil {
		t.Fatal(e)
	}
	chat := Chat{ID: newID(), Title: "新对话", ProviderID: p.ID, Model: "any-model"}
	_ = s.store.Put("chats", chat.ID, chat)
	if _, e = s.sendChat(chat.ID, "hello"); e != nil {
		t.Fatal(e)
	}
	waitChat(t, s, chat.ID)
	msgs, _, e := s.messages(chat.ID, "", 20)
	if e != nil || len(msgs) != 2 {
		t.Fatal(e, len(msgs))
	}
	if msgs[1].Content != "你好世界" || msgs[1].Reasoning != "outline" || msgs[1].Error != "" {
		t.Fatalf("bad streamed reply %+v", msgs[1])
	}
	_ = s.store.Get("chats", chat.ID, &chat)
	if chat.InputTokens != 9 || chat.OutputTokens != 4 {
		t.Fatal("lost usage", chat)
	}
	up.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")
	})
	if _, e = s.sendChat(chat.ID, "again"); e != nil {
		t.Fatal(e)
	}
	waitChat(t, s, chat.ID)
	msgs, _, _ = s.messages(chat.ID, "", 20)
	if msgs[len(msgs)-1].Error == "" {
		t.Fatal("truncated SSE silently reported success")
	}
}
func waitChat(t *testing.T, s *Server, id string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		running := s.chatRuns[id] != nil
		s.mu.Unlock()
		if !running {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("chat did not finish")
}
func TestFilesConflictSymlinkAndRange(t *testing.T) {
	s, h := testServer(t)
	root := t.TempDir()
	p := filepath.Join(root, "test.txt")
	_ = os.WriteFile(p, []byte("0123456789"), 0600)
	d := defaultDevice()
	d.Projects = []string{root}
	_ = s.store.Put("devices", "local", d)
	if _, e := checkFilePath(d, filepath.Join(root, "..", "secret")); e == nil {
		t.Fatal("path escaped project")
	}
	outside := filepath.Join(t.TempDir(), "private")
	_ = os.WriteFile(outside, []byte("private"), 0600)
	if os.Symlink(outside, filepath.Join(root, "link")) == nil {
		if _, e := checkFilePath(d, filepath.Join(root, "link")); e == nil {
			t.Fatal("symlink escaped project")
		}
	}
	body, _ := json.Marshal(map[string]any{"device": "local", "path": p, "content": "new", "hash": "stale"})
	code, _ := request(t, s, h, "PUT", "/api/files/content", string(body))
	if code != 409 {
		t.Fatal("conflict not detected", code)
	}
	req, _ := http.NewRequest("GET", h.URL+"/api/files/download?device=local&path="+p, nil)
	req.Header.Set("Authorization", "Bearer "+s.Token())
	req.Header.Set("Range", "bytes=2-5")
	res, e := http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != 206 || string(b) != "2345" {
		t.Fatal("broken ranged download", res.StatusCode, string(b))
	}
	original := []byte("\ufefffirst\r\nsecond\r\n")
	_ = os.WriteFile(p, original, 0600)
	body, _ = json.Marshal(map[string]any{"device": "local", "path": p, "content": "changed\nsecond\n", "hash": hashBytes(original)})
	code, result := request(t, s, h, "PUT", "/api/files/content", string(body))
	saved, e := os.ReadFile(p)
	if code != 200 || e != nil || string(saved) != "\ufeffchanged\r\nsecond\r\n" || result["hash"] != hashBytes(saved) {
		t.Fatal("BOM or Windows line endings were lost", code, string(saved), result, e)
	}
}
func TestPTYReconnectAndBounds(t *testing.T) {
	if os.PathSeparator == '\\' {
		t.Skip("Unix shell test")
	}
	s, h := testServer(t)
	d := defaultDevice()
	d.Projects = []string{t.TempDir()}
	_ = s.store.Put("devices", "local", d)
	term, e := s.createTerminal("local", d.Projects[0], 80, 24)
	if e != nil {
		t.Fatal(e)
	}
	defer term.close()
	header := http.Header{"Authorization": []string{"Bearer " + s.Token()}}
	target := "ws" + strings.TrimPrefix(h.URL, "http") + "/api/terminals/" + term.ID + "/stream"
	ws, _, e := websocket.DefaultDialer.Dial(target, header)
	if e != nil {
		t.Fatal(e)
	}
	_ = ws.WriteJSON(TermFrame{Type: "input", Data: "printf 'allai-pty-ok\\n'\r"})
	ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	found := false
	for i := 0; i < 20; i++ {
		var f TermFrame
		if ws.ReadJSON(&f) != nil {
			break
		}
		if f.Type == "output" {
			b, _ := base64Decode(f.Data)
			if strings.Contains(string(b), "allai-pty-ok") {
				found = true
				break
			}
		}
	}
	ws.Close()
	if !found {
		t.Fatal("PTY did not execute command")
	}
	ws, _, e = websocket.DefaultDialer.Dial(target+"?after=0", header)
	if e != nil {
		t.Fatal(e)
	}
	defer ws.Close()
	var ready TermFrame
	if ws.ReadJSON(&ready) != nil || ready.Type != "ready" {
		t.Fatal("terminal did not reconnect")
	}
}
func base64Decode(s string) ([]byte, error) { return base64.StdEncoding.DecodeString(s) }
func TestVersions(t *testing.T) {
	for _, v := range []struct {
		a, b string
		want bool
	}{{"v1.10.0", "1.9.9", true}, {"0.1.0", "0.1.0", false}, {"1.0.0-beta", "0.1.0", false}, {"bad", "0.1.0", false}, {"0.2.0", "1.0.0", false}} {
		if versionNewer(v.a, v.b) != v.want {
			t.Fatal(v)
		}
	}
}

func TestGenericModelEndpointAndCredentialBoundary(t *testing.T) {
	s, h := testServer(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embeddings" || r.Header.Get("Authorization") != "Bearer generic-secret" {
			t.Error("incorrect model route or credential")
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"data":[{"embedding":[0.1,0.2]}]}`)
	}))
	defer up.Close()
	p, e := s.saveProvider(Provider{Name: "any-json-model", BaseURL: up.URL + "/v1"}, "generic-secret", false)
	if e != nil {
		t.Fatal(e)
	}
	code, v := request(t, s, h, "POST", "/api/providers/"+p.ID+"/request", `{"method":"POST","path":"/embeddings","body":{"model":"any-embedding-model","input":"hello"}}`)
	if code != 200 || v["data"] == nil {
		t.Fatal(code, v)
	}
	for _, target := range []string{"https://evil.example/path", "//evil.example/path", "!root:/secret"} {
		b, _ := json.Marshal(map[string]any{"path": target, "body": map[string]any{}})
		code, _ = request(t, s, h, "POST", "/api/providers/"+p.ID+"/request", string(b))
		if code != 400 {
			t.Fatal("untrusted route accepted", target, code)
		}
	}
}

// The helper is an actual subprocess, exercising newline framing, ID correlation,
// native notifications and server-initiated approval response routing.
func TestMain(m *testing.M) {
	if os.Getenv("ALLAI_RPC_HELPER") == "1" && len(os.Args) > 1 && os.Args[1] == "app-server" {
		helperRPC()
		return
	}
	os.Exit(m.Run())
}
func helperRPC() {
	scan := bufio.NewScanner(os.Stdin)
	enc := json.NewEncoder(os.Stdout)
	var toolTestID any
	for scan.Scan() {
		var v map[string]any
		_ = json.Unmarshal(scan.Bytes(), &v)
		method, _ := v["method"].(string)
		id := v["id"]
		if id == nil {
			continue
		}
		switch method {
		case "test/apiTool":
			toolTestID = id
			_ = enc.Encode(map[string]any{"id": "tool-test-1", "method": "item/tool/call", "params": v["params"]})
		case "":
			if id == "tool-test-1" && toolTestID != nil {
				_ = enc.Encode(map[string]any{"id": toolTestID, "result": v["result"]})
				toolTestID = nil
			}
		case "initialize":
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{"userAgent": "mock"}})
		case "model/list":
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{"data": []any{map[string]any{"id": "native-model"}, map[string]any{"id": "v2", "model": "v2", "supportedReasoningEfforts": []string{"high", "ultra"}, "serviceTiers": []any{map[string]any{"id": "priority", "name": "Fast"}}}}}})
		case "thread/start":
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{"thread": map[string]any{"id": "thread-1"}, "received": v["params"]}})
			_ = enc.Encode(map[string]any{"id": "approval-1", "method": "item/commandExecution/requestApproval", "params": map[string]any{"threadId": "thread-1", "command": "true"}})
		case "thread/turns/list":
			_ = enc.Encode(map[string]any{"id": id, "error": map[string]any{"code": -32601, "message": "list_turns is not supported yet"}})
		case "turn/start":
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{"turn": map[string]any{"id": "turn-live"}, "received": v["params"]}})
		case "thread/read":
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{"thread": map[string]any{"id": "thread-1", "turns": []any{map[string]any{"id": "turn-1", "items": []any{}}, map[string]any{"id": "turn-2", "items": []any{}}, map[string]any{"id": "turn-3", "items": []any{}}}}}})
		default:
			_ = enc.Encode(map[string]any{"id": id, "result": map[string]any{}})
		}
	}
}
func TestNativeRPCAndApprovals(t *testing.T) {
	t.Setenv("ALLAI_RPC_HELPER", "1")
	s, _ := testServer(t)
	bin, e := os.Executable()
	if e != nil {
		t.Fatal(e)
	}
	d := defaultDevice()
	d.CodexBin = bin
	d.Connection = "spawn"
	_ = s.store.Put("devices", "local", d)
	rt, e := s.runtime("local")
	if e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	v, e := rt.Call(ctx, "model/list", map[string]any{})
	if e != nil || !strings.Contains(string(v), "native-model") {
		t.Fatal(string(v), e)
	}
	if _, e = rt.Call(ctx, "thread/start", map[string]any{}); e != nil {
		t.Fatal(e)
	}
	page, e := rt.Call(ctx, "thread/turns/list", map[string]any{"threadId": "thread-1", "limit": 2})
	if e != nil {
		t.Fatal(e)
	}
	var history struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
		Next string `json:"nextCursor"`
	}
	_ = json.Unmarshal(page, &history)
	if len(history.Data) != 2 || history.Data[0].ID != "turn-3" || history.Next != "allai:turn-2" {
		t.Fatal("invalid native history fallback", string(page))
	}
	page, e = rt.Call(ctx, "thread/turns/list", map[string]any{"threadId": "thread-1", "limit": 2, "cursor": history.Next})
	if e != nil || !strings.Contains(string(page), "turn-1") {
		t.Fatal("history continuation failed", string(page), e)
	}
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		rt.mu.Lock()
		n := len(rt.requests)
		rt.mu.Unlock()
		if n > 0 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if e = rt.Respond(`"approval-1"`, map[string]any{"decision": "decline"}); e != nil {
		t.Fatal(e)
	}
	if e = rt.Respond(`"approval-1"`, map[string]any{}); e == nil {
		t.Fatal("duplicate approval accepted")
	}
	if _, e = rt.Call(ctx, "thread/archive", map[string]any{"threadId": "thread-1"}); e != nil {
		t.Fatal(e)
	}
	var observed []string
	_ = s.store.Get("observed", "local", &observed)
	for _, id := range observed {
		if id == "thread-1" {
			t.Fatal("archived thread would be resumed after reconnect")
		}
	}
}
