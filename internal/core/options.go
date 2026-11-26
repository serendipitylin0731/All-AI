package core

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

func modelOptionsKey(provider, model string) string { return "model-options:" + provider + ":" + model }
func threadOptionsKey(device, thread string) string { return "native-options:" + device + ":" + thread }
func (s *Server) modelOptions(provider, model string) map[string]any {
	v := map[string]any{}
	_ = s.store.Get("settings", modelOptionsKey(provider, model), &v)
	return v
}
func (s *Server) modelOptionsGet(w http.ResponseWriter, r *http.Request) {
	reply(w, 200, s.modelOptions(r.URL.Query().Get("provider"), r.URL.Query().Get("model")))
}
func (s *Server) modelOptionsPut(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Provider string         `json:"provider"`
		Model    string         `json:"model"`
		Options  map[string]any `json:"options"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.Provider == "" || v.Model == "" || len(v.Model) > 256 {
		fail(w, 400, errors.New("missing provider or model version"))
		return
	}
	if v.Options == nil {
		v.Options = map[string]any{}
	}
	if e := s.store.Put("settings", modelOptionsKey(v.Provider, v.Model), v.Options); e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 200, v.Options)
}
func (s *Server) nativeOptionsGet(w http.ResponseWriter, r *http.Request) {
	v := map[string]any{}
	_ = s.store.Get("settings", threadOptionsKey(r.PathValue("id"), r.PathValue("thread")), &v)
	reply(w, 200, v)
}
func (s *Server) nativeOptionsPatch(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Settings     map[string]any `json:"settings"`
		SaveDefaults bool           `json:"saveDefaults"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.Settings == nil {
		fail(w, 400, errors.New("missing settings"))
		return
	}
	for name := range v.Settings {
		if !nativeSettingFields[name] {
			fail(w, 400, errors.New("unknown native setting: "+name))
			return
		}
	}
	device, thread := r.PathValue("id"), r.PathValue("thread")
	previous := map[string]any{}
	_ = s.store.Get("settings", threadOptionsKey(device, thread), &previous)
	if _, explicit := v.Settings["collaborationMode"]; !explicit {
		if mode, ok := previous["collaborationMode"].(map[string]any); ok {
			_, modelChanged := v.Settings["model"]
			_, effortChanged := v.Settings["effort"]
			if modelChanged || effortChanged {
				copyMode := map[string]any{}
				for k, val := range mode {
					copyMode[k] = val
				}
				inner := map[string]any{}
				if old, ok := mode["settings"].(map[string]any); ok {
					for k, val := range old {
						inner[k] = val
					}
				}
				if model, ok := v.Settings["model"]; ok {
					inner["model"] = model
				}
				if effort, ok := v.Settings["effort"]; ok {
					inner["reasoning_effort"] = effort
				}
				copyMode["settings"] = inner
				v.Settings["collaborationMode"] = copyMode
			}
		}
	}
	rt, e := s.runtime(device)
	if e != nil {
		fail(w, 404, e)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	params := map[string]any{"threadId": thread}
	for k, val := range v.Settings {
		params[k] = val
	}
	if _, e = rt.Call(ctx, "thread/settings/update", params); e != nil {
		fail(w, 502, e)
		return
	}
	stored := map[string]any{}
	_ = s.store.Get("settings", threadOptionsKey(device, thread), &stored)
	if profile, ok := v.Settings["permissions"].(string); ok && profile != "" {
		delete(stored, "sandboxPolicy")
	}
	if _, ok := v.Settings["sandboxPolicy"]; ok {
		delete(stored, "permissions")
	}
	for k, val := range v.Settings {
		stored[k] = val
	}
	if e = s.store.Put("settings", threadOptionsKey(device, thread), stored); e != nil {
		fail(w, 500, e)
		return
	}
	if v.SaveDefaults {
		if model, ok := stored["model"].(string); ok && model != "" {
			prefs := s.modelOptions("codex", model)
			for _, field := range []string{"effort", "serviceTier"} {
				if val, ok := stored[field]; ok {
					prefs[field] = val
				}
			}
			_ = s.store.Put("settings", modelOptionsKey("codex", model), prefs)
			_ = s.store.Put("settings", "default-model:codex", model)
		}
	}
	applies := "nextTurn"
	notice := ""
	rt.mu.Lock()
	turn := rt.active[thread]
	rt.mu.Unlock()
	if turn != "" {
		dynamic := map[string]any{"threadId": thread, "turnId": turn}
		for _, field := range []string{"model", "effort", "serviceTier", "summary", "approvalsReviewer"} {
			if val, ok := v.Settings[field]; ok {
				dynamic[field] = val
			}
		}
		if len(dynamic) > 2 {
			raw, e := rt.Call(ctx, "turn/settings/update", dynamic)
			if e != nil {
				notice = e.Error()
			} else {
				var result struct {
					Status string `json:"status"`
				}
				_ = json.Unmarshal(raw, &result)
				if result.Status == "applied" {
					applies = "activeTurn"
				}
			}
		}
	}
	s.hub.Publish(device, "allai/settings", map[string]any{"threadId": thread, "settings": stored, "appliesTo": applies})
	reply(w, 200, map[string]any{"settings": stored, "appliesTo": applies, "notice": notice})
}

var nativeSettingFields = map[string]bool{"model": true, "effort": true, "serviceTier": true, "summary": true, "approvalPolicy": true, "approvalsReviewer": true, "sandboxPolicy": true, "permissions": true, "collaborationMode": true, "cwd": true, "disabledPluginIds": true, "environments": true}

func (r *Runtime) applyTurnOptions(params map[string]any) {
	thread, _ := params["threadId"].(string)
	if thread == "" {
		return
	}
	saved := map[string]any{}
	_ = r.server.store.Get("settings", threadOptionsKey(r.device.ID, thread), &saved)
	for key, value := range saved {
		if nativeSettingFields[key] {
			if key == "permissions" && params["sandboxPolicy"] != nil {
				continue
			}
			if key == "sandboxPolicy" && params["permissions"] != nil {
				continue
			}
			if _, exists := params[key]; !exists {
				params[key] = value
			}
		}
	}
}
func (r *Runtime) rememberNativeSettings(thread string, source map[string]any) {
	if thread == "" {
		return
	}
	saved := map[string]any{}
	_ = r.server.store.Get("settings", threadOptionsKey(r.device.ID, thread), &saved)
	changed := false
	for _, key := range []string{"model", "effort", "serviceTier", "summary", "collaborationMode"} {
		if value, ok := source[key]; ok {
			saved[key] = value
			changed = true
		}
	}
	if value, ok := source["reasoningEffort"]; ok {
		saved["effort"] = value
		changed = true
	}
	if changed {
		_ = r.server.store.Put("settings", threadOptionsKey(r.device.ID, thread), saved)
	}
}
func (r *Runtime) applyStartDefaults(ctx context.Context, params map[string]any) {
	model, _ := params["model"].(string)
	if model == "" {
		if config, ok := params["config"].(map[string]any); ok {
			model, _ = config["model"].(string)
		}
	}
	explicit := model != ""
	if model == "" {
		_ = r.server.store.Get("settings", "default-model:codex", &model)
	}
	if model == "" {
		return
	}
	saved := r.server.modelOptions("codex", model)
	if explicit && len(saved) == 0 {
		return
	}
	catalogParams := map[string]any{"includeHidden": true}
	if provider, ok := params["modelProvider"].(string); ok && provider != "" {
		catalogParams["modelProvider"] = provider
	}
	raw, e := r.call(ctx, "model/list", catalogParams)
	if e != nil {
		return
	}
	var catalog struct {
		Data []struct {
			ID         string   `json:"id"`
			Model      string   `json:"model"`
			Efforts    []any    `json:"supportedReasoningEfforts"`
			Tiers      []any    `json:"serviceTiers"`
			Additional []string `json:"additionalSpeedTiers"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &catalog) != nil {
		return
	}
	for _, entry := range catalog.Data {
		if entry.Model != model && entry.ID != model {
			continue
		}
		if !explicit {
			params["model"] = model
		}
		efforts := map[string]bool{}
		for _, item := range entry.Efforts {
			switch v := item.(type) {
			case string:
				efforts[v] = true
			case map[string]any:
				if name, ok := v["reasoningEffort"].(string); ok {
					efforts[name] = true
				} else if name, ok := v["effort"].(string); ok {
					efforts[name] = true
				}
			}
		}
		tiers := map[string]bool{"default": true}
		for _, item := range entry.Tiers {
			switch v := item.(type) {
			case string:
				tiers[v] = true
			case map[string]any:
				if name, ok := v["id"].(string); ok {
					tiers[name] = true
				}
			}
		}
		for _, name := range entry.Additional {
			if name == "fast" {
				name = "priority"
			}
			tiers[name] = true
		}
		config, ok := params["config"].(map[string]any)
		if !ok {
			config = map[string]any{}
		}
		if effort, ok := saved["effort"].(string); ok && efforts[effort] {
			if _, exists := config["model_reasoning_effort"]; !exists {
				config["model_reasoning_effort"] = effort
				params["config"] = config
			}
		}
		if tier, ok := saved["serviceTier"].(string); ok {
			if tier == "fast" && !tiers[tier] {
				tier = "priority"
			}
			_, rootOverride := params["serviceTier"]
			_, configOverride := config["service_tier"]
			if tiers[tier] && !rootOverride && !configOverride {
				params["serviceTier"] = tier
			}
		}
		return
	}
}
func unsupportedMethod(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "-32601") || strings.Contains(strings.ToLower(err.Error()), "method not found"))
}
