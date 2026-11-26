package core

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

const Version = "0.1.0"

type Options struct {
	DataDir        string
	Addr           string
	AllowedOrigins []string
	Assets         fs.FS
}
type Server struct {
	store       *Store
	hub         *Hub
	mu          sync.Mutex
	ctx         context.Context
	cancel      context.CancelFunc
	client      *http.Client
	runtimes    map[string]*Runtime
	terminals   map[string]*Terminal
	chatRuns    map[string]context.CancelFunc
	chatLive    map[string]Message
	token       string
	hosts       map[string]bool
	origins     map[string]bool
	assets      fs.FS
	started     time.Time
	updateMu    sync.Mutex
	updateState map[string]any
	apiSlots    chan struct{}
	browser     managedBrowser
}

func New(opts Options) (*Server, error) {
	st, e := OpenStore(opts.DataDir)
	if e != nil {
		return nil, e
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{store: st, ctx: ctx, cancel: cancel, hub: NewHub(st), runtimes: map[string]*Runtime{}, terminals: map[string]*Terminal{}, chatRuns: map[string]context.CancelFunc{}, chatLive: map[string]Message{}, hosts: map[string]bool{}, origins: map[string]bool{}, assets: opts.Assets, started: time.Now(), updateState: map[string]any{}}
	s.apiSlots = make(chan struct{}, 4)
	s.client = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, MaxIdleConns: 8, MaxIdleConnsPerHost: 2, IdleConnTimeout: 45 * time.Second, ResponseHeaderTimeout: 45 * time.Second}, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		return errors.New("redirect refused: configure the final API endpoint")
	}}
	var encrypted string
	if e = st.Get("settings", "accessToken", &encrypted); errors.Is(e, os.ErrNotExist) {
		b := make([]byte, 32)
		if _, e = rand.Read(b); e != nil {
			st.Close()
			cancel()
			return nil, e
		}
		s.token = hex.EncodeToString(b)
		encrypted, e = st.Seal(s.token)
		if e == nil {
			e = st.Put("settings", "accessToken", encrypted)
		}
	} else if e == nil {
		s.token, e = st.Unseal(encrypted)
	}
	if e != nil {
		st.Close()
		cancel()
		return nil, e
	}
	var local Device
	if errors.Is(st.Get("devices", "local", &local), os.ErrNotExist) {
		_ = st.Put("devices", "local", defaultDevice())
	}
	for _, p := range providerDefaults() {
		var v Provider
		if errors.Is(st.Get("providers", p.ID, &v), os.ErrNotExist) {
			_ = st.Put("providers", p.ID, p)
		}
	}
	_, port, e := net.SplitHostPort(opts.Addr)
	if e != nil {
		st.Close()
		cancel()
		return nil, e
	}
	for _, h := range []string{"localhost", "127.0.0.1", "::1"} {
		s.hosts[net.JoinHostPort(h, port)] = true
	}
	if host, _, _ := net.SplitHostPort(opts.Addr); host != "" && host != "0.0.0.0" && host != "::" {
		s.hosts[net.JoinHostPort(host, port)] = true
	}
	if addrs, e := net.InterfaceAddrs(); e == nil {
		for _, a := range addrs {
			ip, _, e := net.ParseCIDR(a.String())
			if e == nil {
				s.hosts[net.JoinHostPort(ip.String(), port)] = true
			}
		}
	}
	for _, origin := range opts.AllowedOrigins {
		u, e := url.Parse(origin)
		if e != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") || u.Path != "" || u.User != nil {
			st.Close()
			cancel()
			return nil, fmt.Errorf("invalid allowed origin %q", origin)
		}
		s.origins[origin] = true
		s.hosts[u.Host] = true
	}
	go s.updateLoop()
	return s, nil
}
func (s *Server) Token() string { return s.token }
func (s *Server) Close() error {
	s.browser.close()
	s.cancel()
	s.mu.Lock()
	runs := []*Runtime{}
	for _, r := range s.runtimes {
		runs = append(runs, r)
	}
	terms := []*Terminal{}
	for _, t := range s.terminals {
		terms = append(terms, t)
	}
	s.mu.Unlock()
	for _, r := range runs {
		r.Close()
	}
	for _, t := range terms {
		t.close()
	}
	s.client.CloseIdleConnections()
	// Generation goroutines finish their final durable write before closing the database.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		n := len(s.chatRuns)
		s.mu.Unlock()
		if n == 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	return s.store.Close()
}
func (s *Server) originOK(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, e := url.Parse(o)
	return e == nil && (s.origins[o] || (u.Host == r.Host && (u.Scheme == "http" || u.Scheme == "https")))
}
func (s *Server) authorized(r *http.Request) bool {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		if c, e := r.Cookie("allai_session"); e == nil {
			token = c.Value
		}
	}
	return subtle.ConstantTimeCompare([]byte(token), []byte(s.token)) == 1
}
func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("POST /api/login", s.login)
	m.HandleFunc("POST /api/logout", func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "allai_session", Value: "", Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
		reply(w, 200, map[string]any{"ok": true})
	})
	m.HandleFunc("GET /api/status", s.status)
	m.HandleFunc("GET /api/events", s.events)
	m.HandleFunc("GET /api/devices", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, s.Devices()) })
	m.HandleFunc("POST /api/devices", s.saveDevice)
	m.HandleFunc("PUT /api/devices/{id}", s.saveDevice)
	m.HandleFunc("DELETE /api/devices/{id}", s.deleteDevice)
	m.HandleFunc("POST /api/devices/{id}/connect", s.connectDevice)
	m.HandleFunc("POST /api/devices/{id}/disconnect", s.disconnectDevice)
	m.HandleFunc("POST /api/devices/{id}/rpc", s.rpc)
	m.HandleFunc("GET /api/devices/{id}/threads/{thread}/settings", s.nativeOptionsGet)
	m.HandleFunc("PATCH /api/devices/{id}/threads/{thread}/settings", s.nativeOptionsPatch)
	m.HandleFunc("GET /api/model-options", s.modelOptionsGet)
	m.HandleFunc("PUT /api/model-options", s.modelOptionsPut)
	m.HandleFunc("GET /api/devices/{id}/requests", s.requests)
	m.HandleFunc("POST /api/devices/{id}/respond", s.respond)
	m.HandleFunc("GET /api/providers", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, s.Providers()) })
	m.HandleFunc("POST /api/providers", s.providerSave)
	m.HandleFunc("DELETE /api/providers/{id}", s.providerDelete)
	m.HandleFunc("POST /api/providers/{id}/models", s.models)
	m.HandleFunc("POST /api/providers/{id}/balance", s.balance)
	m.HandleFunc("POST /api/providers/{id}/request", s.providerRequest)
	m.HandleFunc("GET /api/api-tools", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, s.apiToolCatalog()) })
	m.HandleFunc("POST /api/providers/{id}/test-operation", s.testAPIOperation)
	m.HandleFunc("GET /api/sites", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, s.Sites()) })
	m.HandleFunc("POST /api/sites", s.saveSite)
	m.HandleFunc("DELETE /api/sites/{id}", s.deleteSite)
	m.HandleFunc("POST /api/browser", s.browserHTTP)
	m.HandleFunc("GET /api/chats", s.chats)
	m.HandleFunc("POST /api/chats", s.chatCreate)
	m.HandleFunc("PATCH /api/chats/{id}", s.chatPatch)
	m.HandleFunc("POST /api/chats/{id}/fork", s.chatFork)
	m.HandleFunc("GET /api/chats/{id}/messages", s.chatMessages)
	m.HandleFunc("POST /api/chats/{id}/messages", s.chatSend)
	m.HandleFunc("POST /api/chats/{id}/stop", s.chatStop)
	m.HandleFunc("GET /api/terminals", s.termList)
	m.HandleFunc("POST /api/terminals", s.termCreate)
	m.HandleFunc("DELETE /api/terminals/{id}", s.termDelete)
	m.HandleFunc("GET /api/terminals/{id}/stream", s.terminalStream)
	m.HandleFunc("GET /api/files", s.fileList)
	m.HandleFunc("GET /api/files/content", s.fileRead)
	m.HandleFunc("PUT /api/files/content", s.fileWrite)
	m.HandleFunc("GET /api/files/download", s.fileDownload)
	m.HandleFunc("GET /api/settings", s.settingsGet)
	m.HandleFunc("PUT /api/settings", s.settingsPut)
	m.HandleFunc("GET /api/updates", s.updatesGet)
	m.HandleFunc("POST /api/updates/check", s.updatesCheck)
	m.Handle("/", http.FileServer(http.FS(s.assets)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		if !s.hosts[r.Host] {
			fail(w, 421, errors.New("unknown Host; configure --allow-origin for this address"))
			return
		}
		if !s.originOK(r) {
			fail(w, 403, errors.New("untrusted Origin"))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
			if r.URL.Path != "/api/login" && !s.authorized(r) {
				fail(w, 401, errors.New("请使用连接密钥登录"))
				return
			}
		}
		if r.URL.Path == "/" || r.URL.Path == "/sw.js" {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if r.URL.Path == "/sw.js" {
			w.Header().Set("Service-Worker-Allowed", "/")
		}
		m.ServeHTTP(w, r)
	})
}
func decode(b []byte, v any) error { return json.Unmarshal(b, v) }
func readJSON(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	d := json.NewDecoder(r.Body)
	if e := d.Decode(v); e != nil {
		return e
	}
	var extra any
	if d.Decode(&extra) != io.EOF {
		return errors.New("expected one JSON document")
	}
	return nil
}
func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, e error) {
	reply(w, status, map[string]any{"error": e.Error()})
}
func parseUint(v string) uint64 { n, _ := strconv.ParseUint(v, 10, 64); return n }
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Token string `json:"token"`
	}
	if readJSON(w, r, &v) != nil || subtle.ConstantTimeCompare([]byte(v.Token), []byte(s.token)) != 1 {
		fail(w, 401, errors.New("连接密钥不正确"))
		return
	}
	secure := r.TLS != nil || strings.HasPrefix(r.Header.Get("Origin"), "https://")
	http.SetCookie(w, &http.Cookie{Name: "allai_session", Value: s.token, Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteStrictMode, MaxAge: 30 * 24 * 3600})
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	s.mu.Lock()
	terms, runs := len(s.terminals), len(s.chatRuns)
	s.mu.Unlock()
	reply(w, 200, map[string]any{"version": Version, "os": runtime.GOOS, "arch": runtime.GOARCH, "uptime": int(time.Since(s.started).Seconds()), "heapBytes": m.HeapAlloc, "rssBytes": residentBytes(), "goroutines": runtime.NumGoroutine(), "terminals": terms, "activeChats": runs, "activeAPICalls": len(s.apiSlots), "dataDir": s.store.Dir, "eventCursor": s.hub.Cursor()})
}
func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	f, ok := w.(http.Flusher)
	if !ok {
		fail(w, 500, errors.New("streaming unsupported"))
		return
	}
	after := r.Header.Get("Last-Event-ID")
	if after == "" {
		after = r.URL.Query().Get("after")
	}
	epoch := ""
	n := uint64(0)
	if p := strings.LastIndex(after, ":"); p > 0 {
		epoch = after[:p]
		n = parseUint(after[p+1:])
	}
	cursor := s.hub.Cursor()
	ch, replay, gap := s.hub.Subscribe(epoch, n)
	defer s.hub.Unsubscribe(ch)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("Connection", "keep-alive")
	write := func(e Event) error {
		b, _ := json.Marshal(e)
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Second))
		_, err := fmt.Fprintf(w, "id: %s:%d\nevent: allai\ndata: %s\n\n", e.Epoch, e.ID, b)
		f.Flush()
		return err
	}
	if gap {
		fmt.Fprint(w, "event: resync\ndata: {}\n\n")
	} else {
		for _, e := range replay {
			if write(e) != nil {
				return
			}
		}
	}
	fmt.Fprintf(w, "event: cursor\ndata: %q\n\n", cursor)
	f.Flush()
	tick := time.NewTicker(25 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-s.ctx.Done():
			return
		case e, ok := <-ch:
			if !ok {
				return
			}
			if write(e) != nil {
				return
			}
		case <-tick.C:
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, e := io.WriteString(w, ": keepalive\n\n"); e != nil {
				return
			}
			f.Flush()
		}
	}
}
func (s *Server) saveDevice(w http.ResponseWriter, r *http.Request) {
	var d Device
	if e := readJSON(w, r, &d); e != nil {
		fail(w, 400, e)
		return
	}
	if id := r.PathValue("id"); id != "" {
		d.ID = id
	}
	if d.ID == "" {
		d.ID = newID()
	}
	if d.ID == "local" {
		d.Transport = "local"
	}
	if e := validateDevice(&d); e != nil {
		fail(w, 400, e)
		return
	}
	for i, p := range d.Projects {
		v, e := projectPath(d, p)
		if e != nil {
			fail(w, 400, e)
			return
		}
		d.Projects[i] = v
	}
	d.Status = ""
	d.Error = ""
	if e := s.store.Put("devices", d.ID, d); e != nil {
		fail(w, 500, e)
		return
	}
	s.mu.Lock()
	old := s.runtimes[d.ID]
	delete(s.runtimes, d.ID)
	s.mu.Unlock()
	if old != nil {
		old.Close()
	}
	reply(w, 200, d)
	s.hub.Publish(d.ID, "allai/devicesChanged", nil)
}
func (s *Server) deleteDevice(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "local" {
		fail(w, 400, errors.New("本机设备不能删除"))
		return
	}
	s.mu.Lock()
	rt := s.runtimes[id]
	delete(s.runtimes, id)
	terms := []*Terminal{}
	for k, t := range s.terminals {
		if t.DeviceID == id {
			terms = append(terms, t)
			delete(s.terminals, k)
		}
	}
	s.mu.Unlock()
	if rt != nil {
		rt.Close()
	}
	for _, t := range terms {
		t.close()
	}
	if e := s.store.Delete("devices", id); e != nil {
		fail(w, 500, e)
		return
	}
	_ = s.store.Delete("observed", id)
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) connectDevice(w http.ResponseWriter, r *http.Request) {
	rt, e := s.runtime(r.PathValue("id"))
	if e == nil {
		ctx, cancel := context.WithTimeout(r.Context(), 50*time.Second)
		defer cancel()
		e = rt.Connect(ctx)
	}
	if e != nil {
		fail(w, 502, e)
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) disconnectDevice(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	rt := s.runtimes[r.PathValue("id")]
	s.mu.Unlock()
	if rt != nil {
		rt.Close()
	}
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) rpc(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Method string         `json:"method"`
		Params map[string]any `json:"params"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.Method == "" {
		fail(w, 400, errors.New("missing method"))
		return
	}
	rt, e := s.runtime(r.PathValue("id"))
	var result json.RawMessage
	if e == nil {
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		result, e = rt.Call(ctx, v.Method, v.Params)
	}
	if e != nil {
		fail(w, 502, e)
		return
	}
	reply(w, 200, map[string]any{"result": result})
}
func (s *Server) requests(w http.ResponseWriter, r *http.Request) {
	rt, e := s.runtime(r.PathValue("id"))
	if e != nil {
		fail(w, 404, e)
		return
	}
	out := []any{}
	rt.mu.Lock()
	for _, v := range rt.requests {
		out = append(out, v)
	}
	rt.mu.Unlock()
	reply(w, 200, out)
}
func (s *Server) respond(w http.ResponseWriter, r *http.Request) {
	var v struct {
		ID     string `json:"id"`
		Result any    `json:"result"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	rt, e := s.runtime(r.PathValue("id"))
	if e == nil {
		e = rt.Respond(v.ID, v.Result)
	}
	if e != nil {
		fail(w, 400, e)
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) providerSave(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Provider
		APIKey       string `json:"apiKey"`
		ClearKey     bool   `json:"clearKey"`
		ClearHeaders bool   `json:"clearHeaders"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.ClearHeaders {
		v.Provider.Headers = map[string]string{}
	}
	p, e := s.saveProvider(v.Provider, v.APIKey, v.ClearKey)
	if e != nil {
		fail(w, 400, e)
		return
	}
	reply(w, 200, p)
}
func (s *Server) providerDelete(w http.ResponseWriter, r *http.Request) {
	if e := s.store.Delete("providers", r.PathValue("id")); e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) models(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	v, e := s.providerModels(ctx, r.PathValue("id"))
	if e != nil {
		fail(w, 502, e)
		return
	}
	reply(w, 200, v)
}
func (s *Server) balance(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	v, e := s.providerBalance(ctx, r.PathValue("id"))
	if e != nil {
		fail(w, 502, e)
		return
	}
	reply(w, 200, v)
}
func (s *Server) chats(w http.ResponseWriter, r *http.Request) {
	raw, _ := s.store.List("chats", 0)
	out := []Chat{}
	q := strings.ToLower(r.URL.Query().Get("q"))
	arch := r.URL.Query().Get("archived") == "true"
	for _, b := range raw {
		var c Chat
		if decode(b, &c) == nil && c.Archived == arch && strings.Contains(strings.ToLower(c.Title), q) {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	if len(out) > 500 {
		out = out[:500]
	}
	reply(w, 200, out)
}
func (s *Server) chatCreate(w http.ResponseWriter, r *http.Request) {
	var c Chat
	if e := readJSON(w, r, &c); e != nil {
		fail(w, 400, e)
		return
	}
	var p Provider
	if s.store.Get("providers", c.ProviderID, &p) != nil || c.Model == "" {
		fail(w, 400, errors.New("请选择服务商和模型"))
		return
	}
	c.ID = newID()
	if c.Title == "" {
		c.Title = "新对话"
	}
	c.UpdatedAt = time.Now().UnixMilli()
	if e := s.store.Put("chats", c.ID, c); e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 201, c)
}
func (s *Server) chatPatch(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Title    *string         `json:"title"`
		Archived *bool           `json:"archived"`
		Model    *string         `json:"model"`
		Options  *map[string]any `json:"options"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	if v.Model != nil {
		model := strings.TrimSpace(*v.Model)
		if model == "" || len(model) > 256 {
			fail(w, 400, errors.New("请输入有效的模型版本 ID"))
			return
		}
		v.Model = &model
	}
	var c Chat
	e := s.store.db.Update(func(tx *bolt.Tx) error {
		bucket := tx.Bucket([]byte("chats"))
		b := bucket.Get([]byte(r.PathValue("id")))
		if b == nil {
			return os.ErrNotExist
		}
		if e := json.Unmarshal(b, &c); e != nil {
			return e
		}
		if v.Title != nil {
			c.Title = *v.Title
		}
		if v.Archived != nil {
			c.Archived = *v.Archived
		}
		if v.Model != nil {
			c.Model = *v.Model
		}
		if v.Options != nil {
			c.Options = *v.Options
		}
		b, e := json.Marshal(c)
		if e != nil {
			return e
		}
		return bucket.Put([]byte(c.ID), b)
	})
	if e != nil {
		fail(w, 400, e)
		return
	}
	reply(w, 200, c)
}
func (s *Server) chatFork(w http.ResponseWriter, r *http.Request) {
	var c Chat
	if e := s.store.Get("chats", r.PathValue("id"), &c); e != nil {
		fail(w, 404, e)
		return
	}
	old := c.ID
	c.ID = newID()
	c.Title += " · 分支"
	c.UpdatedAt = time.Now().UnixMilli()
	e := s.store.db.Update(func(tx *bolt.Tx) error { return forkChat(tx, old, c) })
	if e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 201, c)
}
func (s *Server) chatMessages(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	m, next, e := s.messages(r.PathValue("id"), r.URL.Query().Get("before"), limit)
	if e != nil {
		fail(w, 500, e)
		return
	}
	s.mu.Lock()
	active := s.chatRuns[r.PathValue("id")] != nil
	if r.URL.Query().Get("before") == "" {
		if live, ok := s.chatLive[r.PathValue("id")]; ok {
			m = append(m, live)
		}
	}
	s.mu.Unlock()
	reply(w, 200, map[string]any{"data": m, "nextCursor": next, "active": active})
}
func (s *Server) chatSend(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Text string `json:"text"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	v2, e := s.sendChat(r.PathValue("id"), v.Text)
	if e != nil {
		fail(w, 400, e)
		return
	}
	reply(w, 202, v2)
}
func (s *Server) chatStop(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	cancel := s.chatRuns[r.PathValue("id")]
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	reply(w, 200, map[string]any{"ok": true})
}
func (s *Server) termList(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	out := []TerminalInfo{}
	for _, t := range s.terminals {
		out = append(out, t.Info())
	}
	s.mu.Unlock()
	reply(w, 200, out)
}
func (s *Server) termCreate(w http.ResponseWriter, r *http.Request) {
	var v struct {
		DeviceID string `json:"deviceId"`
		Cwd      string `json:"cwd"`
		Cols     uint16 `json:"cols"`
		Rows     uint16 `json:"rows"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	t, e := s.createTerminal(v.DeviceID, v.Cwd, v.Cols, v.Rows)
	if e != nil {
		fail(w, 400, e)
		return
	}
	reply(w, 201, t.Info())
}
func (s *Server) termDelete(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	t := s.terminals[r.PathValue("id")]
	delete(s.terminals, r.PathValue("id"))
	s.mu.Unlock()
	if t != nil {
		t.close()
	}
	reply(w, 200, map[string]any{"ok": true})
}
