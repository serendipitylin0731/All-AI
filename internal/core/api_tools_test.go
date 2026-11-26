package core

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAPIVaultAuthAndWebsiteOperations(t *testing.T) {
	s, _ := testServer(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/items/record-1" || r.URL.Query().Get("city") != "上海" || r.Header.Get("X-API-Key") != "vault-key" || r.Header.Get("X-Private") != "private-header" {
			t.Errorf("wrong request path/auth: %s", r.URL.Path)
		}
		if r.Method != "PATCH" {
			t.Errorf("method %s", r.Method)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "echo": "vault-key private-header"})
	}))
	defer up.Close()
	p, e := s.saveProvider(Provider{Name: "网站 API", Kind: "website", BaseURL: up.URL + "/v1", Enabled: true, AuthType: "header", AuthHeader: "X-API-Key", Headers: map[string]string{"X-Private": "private-header"}, Operations: []APIOperation{{ID: "update", Name: "更新记录", Method: "PATCH", Path: "/items/{id}"}}}, "vault-key", false)
	if e != nil {
		t.Fatal(e)
	}
	providers, _ := json.Marshal(s.Providers())
	if strings.Contains(string(providers), "vault-key") || strings.Contains(string(providers), "private-header") || strings.Contains(string(providers), "headerSecret") {
		t.Fatal("credential returned")
	}
	raw, _ := s.store.List("providers", 0)
	for _, b := range raw {
		if strings.Contains(string(b), "private-header") || strings.Contains(string(b), "vault-key") {
			t.Fatal("credential stored as plaintext")
		}
	}
	result, e := s.executeAPIOperation(context.Background(), apiCallInput{Service: p.ID, Operation: "update", PathParams: map[string]string{"id": "record-1"}, Query: map[string]any{"city": "上海"}, Body: map[string]any{"text": "hello"}}, true)
	data, _ := json.Marshal(result)
	if e != nil || !strings.Contains(string(data), "[redacted]") || strings.Contains(string(data), "vault-key") {
		t.Fatal(result, e)
	}
	var stored Provider
	_ = s.store.Get("providers", p.ID, &stored)
	stored.Enabled = false
	_ = s.store.Put("providers", p.ID, stored)
	if _, e = s.executeAPIOperation(context.Background(), apiCallInput{Service: p.ID, Operation: "update"}, true); e == nil {
		t.Fatal("disabled API called")
	}
	for _, path := range []string{"https://elsewhere.example/", "//elsewhere.example/", "/../escape", "/%2e%2e/escape"} {
		if validateAPIPath(path) == nil {
			t.Fatal("unsafe path accepted", path)
		}
	}
	for _, kind := range []string{"bearer", "query", "basic", "body", "none"} {
		t.Run(kind, func(t *testing.T) {
			secret := `account:quoted"secret`
			fixture := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch kind {
				case "bearer":
					if r.Header.Get("Authorization") != "Bearer "+secret {
						t.Error("bearer missing")
					}
				case "query":
					if r.URL.Query().Get("api_key") != secret {
						t.Error("query auth missing")
					}
				case "basic":
					u, p, ok := r.BasicAuth()
					if !ok || u+":"+p != secret {
						t.Error("basic auth missing")
					}
				case "body":
					_ = r.ParseForm()
					if r.FormValue("api_key") != secret || r.FormValue("message") != "hello" {
						t.Error("form auth missing")
					}
				case "none":
					if r.Header.Get("Authorization") != "" {
						t.Error("unexpected authorization")
					}
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{"nested": map[string]any{"echo": secret}})
			}))
			defer fixture.Close()
			key := secret
			if kind == "none" {
				key = ""
			}
			p, e := s.saveProvider(Provider{Name: kind, Kind: "website", BaseURL: fixture.URL, Enabled: true, AuthType: kind, AuthHeader: "api_key", Operations: []APIOperation{{ID: "submit", Name: "测试", Method: "POST", Path: "/", Format: "form"}}}, key, false)
			if e != nil {
				t.Fatal(e)
			}
			result, e := s.executeAPIOperation(context.Background(), apiCallInput{Service: p.ID, Operation: "submit", Body: map[string]any{"message": "hello"}}, true)
			if e != nil {
				t.Fatal(e)
			}
			encoded, _ := json.Marshal(result)
			if kind != "none" && !strings.Contains(string(encoded), "[redacted]") {
				t.Fatal("escaped credential was not redacted", string(encoded))
			}
		})
	}
	page, e := s.apiToolCatalogPage(map[string]any{"limit": 2})
	if e != nil || page.(map[string]any)["nextOffset"] != 2 {
		t.Fatal("catalog is not paginated", page, e)
	}
}

func TestNativeGPTCallsSavedAPIWithoutReceivingCredentials(t *testing.T) {
	t.Setenv("ALLAI_RPC_HELPER", "1")
	s, _ := testServer(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer only-host-knows" {
			t.Error("missing API auth")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"temperature":23,"city":"测试城市"}`))
	}))
	defer up.Close()
	p, e := s.saveProvider(Provider{Name: "天气", Kind: "website", BaseURL: up.URL, Enabled: true, Operations: []APIOperation{{ID: "weather", Name: "天气", Method: "GET", Path: "/weather"}}}, "only-host-knows", false)
	if e != nil {
		t.Fatal(e)
	}
	exe, _ := os.Executable()
	d := defaultDevice()
	d.CodexBin = exe
	d.Connection = "spawn"
	_ = s.store.Put("devices", "local", d)
	rt, _ := s.runtime("local")
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	raw, e := rt.Call(ctx, "thread/start", map[string]any{"cwd": t.TempDir()})
	if e != nil {
		t.Fatal(e)
	}
	var started struct {
		Received struct {
			DynamicTools []map[string]any `json:"dynamicTools"`
		} `json:"received"`
	}
	_ = json.Unmarshal(raw, &started)
	if len(started.Received.DynamicTools) < 2 || strings.Contains(string(raw), "only-host-knows") {
		t.Fatal("API tools were not registered safely", string(raw))
	}
	raw, e = rt.Call(ctx, "test/apiTool", map[string]any{"threadId": "thread-1", "turnId": "turn-1", "callId": "api-test", "tool": "allai_api_list", "arguments": map[string]any{}})
	if e != nil || !strings.Contains(string(raw), "weather") || strings.Contains(string(raw), "only-host-knows") {
		t.Fatal("discovery failed", string(raw), e)
	}
	raw, e = rt.Call(ctx, "test/apiTool", map[string]any{"threadId": "thread-1", "turnId": "turn-1", "callId": "api-test", "tool": "allai_api_call", "arguments": map[string]any{"service": p.ID, "operation": "weather"}})
	if e != nil || !strings.Contains(string(raw), "temperature") || strings.Contains(string(raw), "only-host-knows") {
		t.Fatal("tool result did not reach GPT", string(raw), e)
	}
}
