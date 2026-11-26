package core

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestModelVersionOptionsAndHistoricalIdentity(t *testing.T) {
	s, h := testServer(t)
	requests := make(chan map[string]any, 4)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		requests <- body
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer up.Close()
	p, e := s.saveProvider(Provider{Name: "versioned", BaseURL: up.URL, Models: []string{"v1", "v2"}}, "test-key", false)
	if e != nil {
		t.Fatal(e)
	}
	c := Chat{ID: newID(), ProviderID: p.ID, Model: "v1", Title: "versions"}
	_ = s.store.Put("chats", c.ID, c)
	if _, e = s.sendChat(c.ID, "one"); e != nil {
		t.Fatal(e)
	}
	waitChat(t, s, c.ID)
	if body := <-requests; body["model"] != "v1" {
		t.Fatal(body)
	}
	code, v := request(t, s, h, "PATCH", "/api/chats/"+c.ID, `{"model":"v2","options":{"extra":{"service_tier":"priority","reasoning_effort":"high"}}}`)
	if code != 200 {
		t.Fatal(code, v)
	}
	if _, e = s.sendChat(c.ID, "two"); e != nil {
		t.Fatal(e)
	}
	waitChat(t, s, c.ID)
	body := <-requests
	if body["model"] != "v2" || body["service_tier"] != "priority" || body["reasoning_effort"] != "high" {
		t.Fatal("version options not forwarded", body)
	}
	messages, _, e := s.messages(c.ID, "", 20)
	if e != nil || len(messages) != 4 || messages[1].Model != "v1" || messages[3].Model != "v2" {
		t.Fatal("historical model versions were overwritten", messages, e)
	}
	code, _ = request(t, s, h, "PATCH", "/api/chats/"+c.ID, `{"model":""}`)
	if code != 400 {
		t.Fatal("empty version accepted", code)
	}
	// Returning to the provider default must omit saved/global overrides from the wire.
	_ = s.store.Put("settings", modelOptionsKey(p.ID, "v2"), map[string]any{"extra": map[string]any{"reasoning_effort": "high", "thinking": map[string]any{"type": "enabled"}}})
	code, _ = request(t, s, h, "PATCH", "/api/chats/"+c.ID, `{"options":{"extra":{"reasoning_effort":null,"thinking":null}}}`)
	if code != 200 {
		t.Fatal("reset model options", code)
	}
	request(t, s, h, "POST", "/api/chats/"+c.ID+"/messages", `{"text":"provider defaults"}`)
	waitChat(t, s, c.ID)
	body = <-requests
	if _, exists := body["reasoning_effort"]; exists {
		t.Fatal("default reasoning retained a saved override", body)
	}
	if _, exists := body["thinking"]; exists {
		t.Fatal("default thinking retained a saved override", body)
	}
}
func TestNativeSettingsPersistenceAndRequestFields(t *testing.T) {
	t.Setenv("ALLAI_RPC_HELPER", "1")
	s, h := testServer(t)
	exe, e := os.Executable()
	if e != nil {
		t.Fatal(e)
	}
	d := defaultDevice()
	d.CodexBin = exe
	d.Connection = "spawn"
	_ = s.store.Put("devices", "local", d)
	rt, e := s.runtime("local")
	if e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, e = rt.Call(ctx, "thread/start", map[string]any{}); e != nil {
		t.Fatal(e)
	}
	code, v := request(t, s, h, "PATCH", "/api/devices/local/threads/thread-1/settings", `{"settings":{"model":"v2","effort":"ultra","serviceTier":"priority","summary":"none","approvalPolicy":"on-request","sandboxPolicy":{"type":"readOnly"}},"saveDefaults":true}`)
	if code != 200 {
		t.Fatal(code, v)
	}
	stored := s.modelOptions("codex", "v2")
	if stored["effort"] != "ultra" || stored["serviceTier"] != "priority" {
		t.Fatal("model defaults missing", stored)
	}
	if stored["sandboxPolicy"] != nil || stored["approvalPolicy"] != nil {
		t.Fatal("permission settings leaked into model defaults", stored)
	}
	raw, e := rt.Call(ctx, "turn/start", map[string]any{"threadId": "thread-1", "input": []any{}})
	if e != nil {
		t.Fatal(e)
	}
	var result struct {
		Received map[string]any `json:"received"`
	}
	_ = json.Unmarshal(raw, &result)
	if result.Received["model"] != "v2" || result.Received["effort"] != "ultra" || result.Received["serviceTier"] != "priority" || result.Received["summary"] != "none" {
		t.Fatal("native options were dropped", string(raw))
	}
	code, v = request(t, s, h, "PATCH", "/api/devices/local/threads/thread-1/settings", `{"settings":{"model":"v2","effort":"high","collaborationMode":{"mode":"plan","settings":{"model":"v2","reasoning_effort":"high"}}}}`)
	if code != 200 {
		t.Fatal(code, v)
	}
	code, v = request(t, s, h, "PATCH", "/api/devices/local/threads/thread-1/settings", `{"settings":{"model":"v2","effort":"ultra","permissions":"named-profile"}}`)
	if code != 200 {
		t.Fatal(code, v)
	}
	var saved map[string]any
	_ = s.store.Get("settings", threadOptionsKey("local", "thread-1"), &saved)
	mode := saved["collaborationMode"].(map[string]any)["settings"].(map[string]any)
	if mode["reasoning_effort"] != "ultra" || saved["sandboxPolicy"] != nil {
		t.Fatal("stale mode effort or conflicting permission policy", saved)
	}
	created, e := rt.Call(ctx, "thread/start", map[string]any{"cwd": "/tmp"})
	if e != nil {
		t.Fatal(e)
	}
	var start struct {
		Received map[string]any `json:"received"`
	}
	_ = json.Unmarshal(created, &start)
	if start.Received["model"] != "v2" || start.Received["serviceTier"] != "priority" || start.Received["config"].(map[string]any)["model_reasoning_effort"] != "ultra" {
		t.Fatal("shared model defaults did not apply", string(created))
	}
	_ = s.store.Put("settings", modelOptionsKey("codex", "v2"), map[string]any{"effort": "obsolete", "serviceTier": "unsupported"})
	created, e = rt.Call(ctx, "thread/start", map[string]any{"model": "v2"})
	if e != nil {
		t.Fatal(e)
	}
	start.Received = nil
	_ = json.Unmarshal(created, &start)
	if start.Received["serviceTier"] != nil || start.Received["config"] != nil {
		t.Fatal("incompatible saved options were applied", string(created))
	}
}
