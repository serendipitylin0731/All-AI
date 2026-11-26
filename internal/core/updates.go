package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

type Settings struct {
	AutoCheck  bool   `json:"autoCheck"`
	UpdateURL  string `json:"updateUrl"`
	CheckCodex bool   `json:"checkCodex"`
}

const DefaultUpdateURL = "https://api.github.com/repos/serendipitylin0731/All-AI/releases/latest"

func (s *Server) settings() Settings {
	v := Settings{AutoCheck: true, CheckCodex: true, UpdateURL: DefaultUpdateURL}
	_ = s.store.Get("settings", "updates", &v)
	return v
}
func (s *Server) settingsGet(w http.ResponseWriter, r *http.Request) { reply(w, 200, s.settings()) }
func (s *Server) settingsPut(w http.ResponseWriter, r *http.Request) {
	var v Settings
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.UpdateURL != "" {
		if _, e := validateURL(v.UpdateURL, false); e != nil {
			fail(w, 400, e)
			return
		}
	}
	if e := s.store.Put("settings", "updates", v); e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 200, v)
}
func (s *Server) updateLoop() {
	// A small initial delay keeps startup independent of external network health.
	select {
	case <-s.ctx.Done():
		return
	case <-time.After(20 * time.Second):
	}
	if s.settings().AutoCheck {
		s.checkUpdates(s.ctx)
	}
	t := time.NewTicker(12 * time.Hour)
	defer t.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-t.C:
			if s.settings().AutoCheck {
				s.checkUpdates(s.ctx)
			}
		}
	}
}
func (s *Server) updatesGet(w http.ResponseWriter, r *http.Request) {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	reply(w, 200, s.updateState)
}
func (s *Server) updatesCheck(w http.ResponseWriter, r *http.Request) {
	s.checkUpdates(r.Context())
	s.updatesGet(w, r)
}
func (s *Server) checkUpdates(ctx context.Context) {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	cfg := s.settings()
	result := map[string]any{"checkedAt": time.Now().Unix(), "current": Version}
	if cfg.UpdateURL == "" {
		result["app"] = map[string]any{"configured": false, "message": "尚未配置 AllAI 发布源；设置 HTTPS 更新清单后自动检查。"}
	} else {
		var v struct {
			Version    string `json:"version"`
			Tag        string `json:"tag_name"`
			URL        string `json:"url"`
			HTMLURL    string `json:"html_url"`
			Notes      string `json:"notes"`
			Body       string `json:"body"`
			Prerelease bool   `json:"prerelease"`
		}
		e := s.fetchJSON(ctx, cfg.UpdateURL, &v)
		if e != nil {
			result["app"] = map[string]any{"error": e.Error()}
		} else {
			if v.Version == "" {
				v.Version = v.Tag
			}
			if v.HTMLURL != "" {
				v.URL = v.HTMLURL
			}
			if v.Version == "" {
				result["app"] = map[string]any{"error": "更新源缺少 version 或 tag_name"}
			} else {
				if _, e := validateURL(v.URL, false); e != nil {
					v.URL = ""
				}
				result["app"] = map[string]any{"configured": true, "latest": v.Version, "available": !v.Prerelease && versionNewer(v.Version, Version), "url": v.URL, "notes": limitText(v.Notes+v.Body, 12000)}
			}
		}
	}
	if cfg.CheckCodex {
		var v struct {
			Version string `json:"version"`
		}
		e := s.fetchJSON(ctx, "https://registry.npmjs.org/@openai/codex/latest", &v)
		installed := ""
		cctx, cc := context.WithTimeout(ctx, 5*time.Second)
		out, ce := exec.CommandContext(cctx, "codex", "--version").Output()
		cc()
		if ce == nil {
			installed = strings.TrimSpace(strings.TrimPrefix(string(out), "codex-cli "))
		}
		if e != nil {
			result["codex"] = map[string]any{"installed": installed, "error": e.Error()}
		} else {
			result["codex"] = map[string]any{"installed": installed, "latest": v.Version, "available": installed != "" && versionNewer(v.Version, installed), "url": "https://github.com/openai/codex/releases"}
		}
	}
	s.updateState = result
}
func (s *Server) fetchJSON(ctx context.Context, target string, out any) error {
	if _, e := validateURL(target, false); e != nil {
		return e
	}
	req, e := http.NewRequestWithContext(ctx, "GET", target, nil)
	if e != nil {
		return e
	}
	req.Header.Set("User-Agent", "AllAI/"+Version)
	resp, e := s.client.Do(req)
	if e != nil {
		return e
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(out)
}
func versionNewer(a, b string) bool {
	parse := func(s string) ([3]int, error) {
		var out [3]int
		s = strings.TrimPrefix(s, "v")
		parts := strings.Split(s, ".")
		if len(parts) != 3 || strings.ContainsAny(s, "-+") {
			return out, errors.New("invalid stable semver")
		}
		for i := range out {
			n, e := strconv.Atoi(parts[i])
			if e != nil || n < 0 {
				return out, errors.New("invalid semver")
			}
			out[i] = n
		}
		return out, nil
	}
	aa, e := parse(a)
	if e != nil {
		return false
	}
	bb, e := parse(b)
	if e != nil {
		return false
	}
	for i := 0; i < 3; i++ {
		if aa[i] != bb[i] {
			return aa[i] > bb[i]
		}
	}
	return false
}
