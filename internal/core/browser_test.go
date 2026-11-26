package core

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWebsiteLoginOperationAndSessionPersistence(t *testing.T) {
	bin := os.Getenv("ALLAI_BROWSER_BIN")
	if bin == "" {
		home, _ := os.UserHomeDir()
		matches, _ := filepath.Glob(filepath.Join(home, ".cache", "ms-playwright", "chromium-*", "chrome-linux64", "chrome"))
		if len(matches) > 0 {
			bin = matches[len(matches)-1]
		}
	}
	if bin == "" {
		t.Skip("set ALLAI_BROWSER_BIN to run the real browser test")
	}
	t.Setenv("ALLAI_BROWSER_BIN", bin)
	t.Setenv("ALLAI_BROWSER_HEADLESS", "1")
	saved := ""
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ajax" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, `<form onsubmit="event.preventDefault();setTimeout(()=>document.body.innerHTML='<h1>AJAX已登录</h1>',200)"><label>账号<input name="username"></label><label>密码<input name="password" type="password"></label><button type="submit">登录</button></form>`)
			return
		}
		if r.URL.Path == "/login" && r.Method == "POST" {
			_ = r.ParseForm()
			if r.FormValue("username") != "local-user" || r.FormValue("password") != "local-password" {
				http.Error(w, "invalid login", 401)
				return
			}
			time.Sleep(150 * time.Millisecond)
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "test-session", Path: "/", HttpOnly: true, MaxAge: 86400})
			http.Redirect(w, r, "/app", http.StatusSeeOther)
			return
		}
		if r.URL.Path == "/save" {
			cookie, _ := r.Cookie("session")
			if cookie == nil {
				http.Error(w, "login required", 401)
				return
			}
			_ = r.ParseForm()
			saved = r.FormValue("note")
			fmt.Fprint(w, "已保存："+saved)
			return
		}
		cookie, _ := r.Cookie("session")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if cookie == nil {
			fmt.Fprint(w, `<title>本地登录测试</title><form method="POST" action="/login"><label>账号<input name="username" autocomplete="username"></label><label>密码<input name="password" type="password"></label><button type="submit">登录</button></form>`)
			return
		}
		fmt.Fprint(w, `<title>测试工作台</title><h1>已登录</h1><form method="POST" action="/save"><label>备注<input name="note" aria-label="备注"></label><button type="submit">保存备注</button></form>`)
	}))
	defer site.Close()
	s, h := testServer(t)
	body, _ := json.Marshal(map[string]any{"name": "本地网站", "url": site.URL + "/login", "username": "local-user", "password": "local-password", "enabled": true})
	code, record := request(t, s, h, "POST", "/api/sites", string(body))
	if code != 200 {
		t.Fatal(code, record)
	}
	id := record["id"].(string)
	public, _ := json.Marshal(s.Sites())
	if strings.Contains(string(public), "local-password") || strings.Contains(string(public), "local-user") {
		t.Fatal("credentials returned")
	}
	raw, _ := s.store.List("sites", 0)
	if strings.Contains(string(raw[0]), "local-password") {
		t.Fatal("password stored as plaintext")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	result, e := s.browserAction(ctx, browserInput{Site: id, Action: "open"}, false)
	if e != nil {
		t.Fatal(e)
	}
	snap := result.(map[string]any)
	find := func(snapshot map[string]any, name string) string {
		for _, raw := range snapshot["elements"].([]any) {
			el := raw.(map[string]any)
			if strings.Contains(fmt.Sprint(el["name"]), name) {
				return el["ref"].(string)
			}
		}
		return ""
	}
	// GPT's general fill action must never insert a password supplied in its prompt.
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "fill", Ref: find(snap, "密码"), Text: "should-not-enter"}, false); e == nil {
		t.Fatal("generic password fill accepted")
	}
	if result, e = s.browserAction(ctx, browserInput{Site: id, Action: "login"}, false); e != nil {
		t.Fatal(e)
	}
	if !strings.Contains(fmt.Sprint(result), "已登录") {
		t.Fatal("login returned its snapshot before the redirect completed", result)
	}
	for i := 0; i < 30; i++ {
		result, e = s.browserAction(ctx, browserInput{Site: id, Action: "snapshot"}, false)
		if e == nil && strings.Contains(fmt.Sprint(result), "已登录") {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	snap = result.(map[string]any)
	if !strings.Contains(fmt.Sprint(snap), "已登录") {
		t.Fatal(snap, e)
	}
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "fill", Ref: find(snap, "备注"), Text: "browser-operation-ok"}, false); e != nil {
		t.Fatal(e)
	}
	result, e = s.browserAction(ctx, browserInput{Site: id, Action: "snapshot"}, false)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "click", Ref: find(result.(map[string]any), "保存备注")}, false); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 30; i++ {
		result, e = s.browserAction(ctx, browserInput{Site: id, Action: "snapshot"}, false)
		if e == nil && strings.Contains(fmt.Sprint(result), "browser-operation-ok") {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if !strings.Contains(fmt.Sprint(result), "browser-operation-ok") {
		t.Fatal("page operation failed", result, e)
	}
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "close"}, false); e != nil {
		t.Fatal(e)
	}
	result, e = s.browserAction(ctx, browserInput{Site: id, Action: "open", URL: site.URL + "/app"}, false)
	if e != nil || !strings.Contains(fmt.Sprint(result), "已登录") {
		t.Fatal("login session not retained after browser restart", result, e)
	}
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "navigate", URL: "https://unconfigured.example"}, false); e == nil {
		t.Fatal("unconfigured origin accepted")
	}
	if _, e = s.browserAction(ctx, browserInput{Site: id, Action: "navigate", URL: site.URL + "/ajax"}, false); e != nil {
		t.Fatal(e)
	}
	result, e = s.browserAction(ctx, browserInput{Site: id, Action: "login"}, false)
	if e != nil || !strings.Contains(fmt.Sprint(result), "AJAX已登录") {
		t.Fatal("same-page login must return the updated page without requiring navigation", result, e)
	}
}
