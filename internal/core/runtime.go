package core

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type rpcReply struct {
	Result json.RawMessage
	Err    error
}
type Runtime struct {
	mu         sync.Mutex
	writeMu    sync.Mutex
	connectMu  sync.Mutex
	server     *Server
	device     Device
	cmd        *exec.Cmd
	input      io.WriteCloser
	ws         *websocket.Conn
	pending    map[string]chan rpcReply
	seq        uint64
	generation uint64
	status     string
	lastError  string
	closed     bool
	observed   map[string]bool
	active     map[string]string
	requests   map[string]map[string]any
}

func (s *Server) runtime(id string) (*Runtime, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r := s.runtimes[id]; r != nil {
		return r, nil
	}
	d, e := s.device(id)
	if e != nil {
		return nil, e
	}
	r := &Runtime{server: s, device: d, status: "disconnected", pending: map[string]chan rpcReply{}, observed: map[string]bool{}, active: map[string]string{}, requests: map[string]map[string]any{}}
	var watched []string
	_ = s.store.Get("observed", id, &watched)
	for _, t := range watched {
		r.observed[t] = true
	}
	s.runtimes[id] = r
	return r, nil
}
func (r *Runtime) State() (string, string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.status, r.lastError
}
func (r *Runtime) setState(status string, err error) {
	r.mu.Lock()
	r.status = status
	r.lastError = ""
	if err != nil {
		r.lastError = err.Error()
	}
	message := r.lastError
	r.mu.Unlock()
	r.server.hub.Publish(r.device.ID, "allai/device", map[string]any{"status": status, "error": message})
}

// proxy is a byte stream carrying WebSocket frames over stdio, NOT JSONL.
// The adapter speaks the native handshake and leaves the existing shared daemon alive.
type pipeConn struct {
	io.Reader
	io.WriteCloser
}

func (p *pipeConn) LocalAddr() net.Addr              { return dummyAddr("allai") }
func (p *pipeConn) RemoteAddr() net.Addr             { return dummyAddr("codex") }
func (p *pipeConn) SetDeadline(time.Time) error      { return nil }
func (p *pipeConn) SetReadDeadline(time.Time) error  { return nil }
func (p *pipeConn) SetWriteDeadline(time.Time) error { return nil }

type dummyAddr string

func (d dummyAddr) Network() string { return "stdio" }
func (d dummyAddr) String() string  { return string(d) }

func (r *Runtime) Connect(ctx context.Context) error {
	r.connectMu.Lock()
	defer r.connectMu.Unlock()
	r.mu.Lock()
	if r.status == "connected" {
		r.mu.Unlock()
		return nil
	}
	r.closed = false
	r.generation++
	gen := r.generation
	r.mu.Unlock()
	r.setState("connecting", nil)
	if r.device.Connection == "daemon" {
		cctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		c := deviceCommand(cctx, r.device, "app-server", "daemon", "start")
		output := &boundedBuffer{limit: 4096}
		c.Stdout = output
		c.Stderr = output
		e := c.Run()
		out := output.String()
		cancel()
		if e != nil {
			return r.connectionError(fmt.Errorf("启动 Codex daemon: %s: %w", limitText(out, 2000), e))
		}
	}
	args := []string{"app-server", "--stdio"}
	if r.device.Connection == "daemon" {
		args = []string{"app-server", "proxy"}
	}
	cmd := deviceCommand(r.server.ctx, r.device, args...)
	in, e := cmd.StdinPipe()
	if e != nil {
		return r.connectionError(e)
	}
	out, e := cmd.StdoutPipe()
	if e != nil {
		return r.connectionError(e)
	}
	// Stderr is drained into a bounded buffer; credentials and user content never enter logs.
	stderr := &boundedBuffer{limit: 4096}
	cmd.Stderr = stderr
	if e = cmd.Start(); e != nil {
		return r.connectionError(e)
	}
	r.mu.Lock()
	r.cmd = cmd
	r.input = in
	r.mu.Unlock()
	var ws *websocket.Conn
	if r.device.Connection == "daemon" {
		pc := &pipeConn{Reader: out, WriteCloser: in}
		handshakeDone := make(chan struct{})
		go func() {
			select {
			case <-ctx.Done():
				_ = pc.Close()
				_ = cmd.Process.Kill()
			case <-handshakeDone:
			}
		}()
		dialer := websocket.Dialer{HandshakeTimeout: 15 * time.Second, NetDialContext: func(context.Context, string, string) (net.Conn, error) { return pc, nil }}
		ws, _, e = dialer.DialContext(ctx, "ws://localhost/", http.Header{})
		close(handshakeDone)
		if e != nil {
			cmd.Process.Kill()
			cmd.Wait()
			return r.connectionError(fmt.Errorf("Codex proxy handshake: %w (%s)", e, stderr.String()))
		}
		ws.SetReadLimit(16 << 20)
	}
	r.mu.Lock()
	r.ws = ws
	r.mu.Unlock()
	go r.readLoop(gen, out, ws, cmd, stderr)
	_, e = r.call(ctx, "initialize", map[string]any{"clientInfo": map[string]any{"name": "allai", "title": "AllAI", "version": Version}, "capabilities": map[string]any{"experimentalApi": true}})
	if e != nil {
		r.closeTransport()
		return r.connectionError(e)
	}
	if e = r.write(map[string]any{"method": "initialized", "params": map[string]any{}}); e != nil {
		return r.connectionError(e)
	}
	r.setState("connected", nil)
	// Reattach observers and hydrate active turn state after reconnect; do not replay requests.
	r.mu.Lock()
	ids := []string{}
	for id := range r.observed {
		ids = append(ids, id)
	}
	r.mu.Unlock()
	for _, id := range ids {
		cctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		res, e := r.call(cctx, "thread/resume", map[string]any{"threadId": id, "excludeTurns": true})
		cancel()
		if e == nil {
			r.server.hub.Publish(r.device.ID, "allai/recovered", map[string]any{"threadId": id, "snapshot": res})
		}
	}
	return nil
}
func (r *Runtime) connectionError(e error) error { r.setState("disconnected", e); return e }
func (r *Runtime) write(v any) error {
	return r.writeGeneration(v, 0)
}
func (r *Runtime) writeGeneration(v any, generation uint64) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	r.writeMu.Lock()
	defer r.writeMu.Unlock()
	r.mu.Lock()
	if generation != 0 && generation != r.generation {
		r.mu.Unlock()
		return errors.New("Codex connection changed")
	}
	ws, in := r.ws, r.input
	r.mu.Unlock()
	if in == nil {
		return errors.New("设备未连接")
	}
	if ws != nil {
		return ws.WriteMessage(websocket.TextMessage, b)
	}
	b = append(b, '\n')
	_, e = in.Write(b)
	return e
}
func (r *Runtime) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	r.mu.Lock()
	r.seq++
	id := strconv.FormatUint(r.seq, 10)
	ch := make(chan rpcReply, 1)
	r.pending[id] = ch
	r.mu.Unlock()
	defer func() { r.mu.Lock(); delete(r.pending, id); r.mu.Unlock() }()
	if params == nil {
		params = map[string]any{}
	}
	if e := r.write(map[string]any{"id": id, "method": method, "params": params}); e != nil {
		return nil, e
	}
	select {
	case res := <-ch:
		return res.Result, res.Err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func (r *Runtime) Call(ctx context.Context, method string, params map[string]any) (json.RawMessage, error) {
	if params == nil {
		params = map[string]any{}
	}
	if method == "initialize" || method == "initialized" {
		return nil, errors.New("initialization is managed by AllAI")
	}
	if e := r.Connect(ctx); e != nil {
		return nil, e
	}
	if method == "turn/start" {
		r.applyTurnOptions(params)
	}
	if method == "thread/start" {
		r.applyStartDefaults(ctx, params)
		tools, _ := params["dynamicTools"].([]any)
		for _, tool := range append(apiDynamicTools(), browserDynamicTools()...) {
			name := tool.(map[string]any)["name"]
			found := false
			for _, existing := range tools {
				if value, ok := existing.(map[string]any); ok && value["name"] == name {
					found = true
				}
			}
			if !found {
				tools = append(tools, tool)
			}
		}
		params["dynamicTools"] = tools
	}
	res, e := r.call(ctx, method, params)
	if e != nil && method == "thread/turns/list" && strings.Contains(e.Error(), "not supported") {
		res, e = r.compatibleTurns(ctx, params)
	}
	if e == nil && (method == "thread/start" || method == "thread/resume" || method == "thread/fork") {
		var v struct {
			Thread struct {
				ID string `json:"id"`
			} `json:"thread"`
		}
		if json.Unmarshal(res, &v) == nil && v.Thread.ID != "" {
			var source map[string]any
			if json.Unmarshal(res, &source) == nil {
				r.rememberNativeSettings(v.Thread.ID, source)
			}
			r.observe(v.Thread.ID)
		}
	}
	if e == nil && (method == "thread/archive" || method == "thread/delete" || method == "thread/unsubscribe") {
		if id, ok := params["threadId"].(string); ok {
			r.forget(id)
		}
	}
	return res, e
}

// Managed daemons can lag the installed CLI's generated schema. Page an official
// thread/read response when the daemon explicitly rejects list_turns.
func (r *Runtime) compatibleTurns(ctx context.Context, params map[string]any) (json.RawMessage, error) {
	res, e := r.call(ctx, "thread/read", map[string]any{"threadId": params["threadId"], "includeTurns": true})
	if e != nil {
		return nil, e
	}
	var v struct {
		Thread struct {
			Turns []json.RawMessage `json:"turns"`
		} `json:"thread"`
	}
	if e = json.Unmarshal(res, &v); e != nil {
		return nil, e
	}
	turns := v.Thread.Turns
	if direction, _ := params["sortDirection"].(string); direction != "asc" {
		for i, j := 0, len(turns)-1; i < j; i, j = i+1, j-1 {
			turns[i], turns[j] = turns[j], turns[i]
		}
	}
	start := 0
	if cursor, _ := params["cursor"].(string); cursor != "" {
		if !strings.HasPrefix(cursor, "allai:") {
			return nil, errors.New("历史接口已切换，请重新打开会话刷新游标")
		}
		anchor := strings.TrimPrefix(cursor, "allai:")
		found := false
		for i, b := range turns {
			var t struct {
				ID string `json:"id"`
			}
			_ = json.Unmarshal(b, &t)
			if t.ID == anchor {
				start = i + 1
				found = true
				break
			}
		}
		if !found {
			return nil, errors.New("历史游标已失效，请重新打开会话")
		}
	}
	limit := int(intValue(params["limit"]))
	if limit < 1 || limit > 100 {
		limit = 20
	}
	end := start + limit
	if end > len(turns) {
		end = len(turns)
	}
	next := ""
	if end < len(turns) && end > start {
		var t struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(turns[end-1], &t)
		next = "allai:" + t.ID
	}
	page := turns[start:end]
	if page == nil {
		page = []json.RawMessage{}
	}
	return json.Marshal(map[string]any{"data": page, "nextCursor": next, "compatibility": "thread/read"})
}
func (r *Runtime) observe(id string) {
	r.mu.Lock()
	r.observed[id] = true
	// Bound restoration work; keeping thousands of native threads loaded defeats low idle memory.
	if len(r.observed) > 32 {
		for old := range r.observed {
			if old != id && r.active[old] == "" {
				delete(r.observed, old)
				break
			}
		}
	}
	ids := []string{}
	for t := range r.observed {
		ids = append(ids, t)
	}
	_ = r.server.store.Put("observed", r.device.ID, ids)
	r.mu.Unlock()
}
func (r *Runtime) forget(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.observed, id)
	delete(r.active, id)
	ids := []string{}
	for tid := range r.observed {
		ids = append(ids, tid)
	}
	_ = r.server.store.Put("observed", r.device.ID, ids)
}
func (r *Runtime) readLoop(gen uint64, out io.Reader, ws *websocket.Conn, cmd *exec.Cmd, stderr *boundedBuffer) {
	var readErr error
	if ws != nil {
		for {
			_, b, e := ws.ReadMessage()
			if e != nil {
				readErr = e
				break
			}
			r.dispatch(gen, b)
		}
	} else {
		scan := bufio.NewScanner(out)
		scan.Buffer(make([]byte, 8192), 16<<20)
		for scan.Scan() {
			r.dispatch(gen, scan.Bytes())
		}
		readErr = scan.Err()
	}
	if cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	cmd.Wait()
	r.mu.Lock()
	if gen != r.generation {
		r.mu.Unlock()
		return
	}
	r.input = nil
	r.ws = nil
	r.cmd = nil
	for _, ch := range r.pending {
		select {
		case ch <- rpcReply{Err: errors.New("Codex 连接中断")}:
		default:
		}
	}
	closed := r.closed
	r.requests = map[string]map[string]any{}
	r.active = map[string]string{}
	r.mu.Unlock()
	if closed || r.server.ctx.Err() != nil {
		return
	}
	if readErr == nil {
		readErr = io.EOF
	}
	r.setState("reconnecting", fmt.Errorf("%w %s", readErr, stderr.String()))
	go func() {
		delay := time.Second
		for {
			select {
			case <-r.server.ctx.Done():
				return
			case <-time.After(delay):
			}
			r.mu.Lock()
			stop := r.closed || gen != r.generation
			r.mu.Unlock()
			if stop {
				return
			}
			ctx, cancel := context.WithTimeout(r.server.ctx, 45*time.Second)
			e := r.Connect(ctx)
			cancel()
			if e == nil {
				return
			}
			r.mu.Lock()
			gen = r.generation
			r.mu.Unlock()
			delay *= 2
			if delay > 30*time.Second {
				delay = 30 * time.Second
			}
		}
	}()
}
func (r *Runtime) dispatch(gen uint64, b []byte) {
	var m struct {
		ID     json.RawMessage `json:"id"`
		Method string          `json:"method"`
		Params map[string]any  `json:"params"`
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if json.Unmarshal(b, &m) != nil {
		return
	}
	r.mu.Lock()
	if gen != r.generation {
		r.mu.Unlock()
		return
	}
	if m.Method == "" {
		id := string(m.ID)
		var str string
		if json.Unmarshal(m.ID, &str) == nil {
			id = str
		}
		ch := r.pending[id]
		r.mu.Unlock()
		if ch != nil {
			res := rpcReply{Result: m.Result}
			if len(m.Error) > 0 {
				res.Err = fmt.Errorf("Codex: %s", limitText(string(m.Error), 4000))
			}
			select {
			case ch <- res:
			default:
			}
		}
		return
	}
	tid, _ := m.Params["threadId"].(string)
	if m.Method == "turn/started" {
		if turn, ok := m.Params["turn"].(map[string]any); ok {
			r.active[tid], _ = turn["id"].(string)
		}
	}
	if m.Method == "turn/completed" {
		delete(r.active, tid)
	}
	if len(m.ID) > 0 {
		if tool, _ := m.Params["tool"].(string); m.Method == "item/tool/call" && isAPITool(tool) {
			r.mu.Unlock()
			go r.handleAPITool(gen, m.ID, m.Params)
			return
		}
		key := string(m.ID)
		r.requests[key] = map[string]any{"id": key, "method": m.Method, "params": m.Params}
		r.mu.Unlock()
		r.server.hub.Publish(r.device.ID, "allai/request", map[string]any{"id": key, "method": m.Method, "params": m.Params})
		return
	}
	r.mu.Unlock()
	if m.Method == "thread/settings/updated" {
		if settings, ok := m.Params["threadSettings"].(map[string]any); ok {
			r.rememberNativeSettings(tid, settings)
		}
	}
	r.server.hub.Publish(r.device.ID, m.Method, m.Params)
}
func (r *Runtime) Respond(id string, result any) error {
	r.mu.Lock()
	_, ok := r.requests[id]
	r.mu.Unlock()
	if !ok {
		return errors.New("approval request is no longer pending")
	}
	var raw json.RawMessage = []byte(id)
	if !json.Valid(raw) {
		return errors.New("invalid request id")
	}
	if e := r.write(map[string]any{"id": raw, "result": result}); e != nil {
		return e
	}
	r.mu.Lock()
	delete(r.requests, id)
	r.mu.Unlock()
	r.server.hub.Publish(r.device.ID, "allai/requestResolved", map[string]any{"id": id})
	return nil
}
func (r *Runtime) closeTransport() {
	r.mu.Lock()
	cmd, in, ws := r.cmd, r.input, r.ws
	r.mu.Unlock()
	if ws != nil {
		ws.Close()
	}
	if in != nil {
		in.Close()
	}
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}
func (r *Runtime) Close() {
	r.mu.Lock()
	r.closed = true
	r.status = "disconnected"
	r.mu.Unlock()
	r.closeTransport()
}

type boundedBuffer struct {
	mu    sync.Mutex
	b     []byte
	limit int
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := len(p)
	if len(p) >= b.limit {
		b.b = append(b.b[:0], p[len(p)-b.limit:]...)
	} else {
		extra := len(b.b) + len(p) - b.limit
		if extra > 0 {
			b.b = append(b.b[:0], b.b[extra:]...)
		}
		b.b = append(b.b, p...)
	}
	return n, nil
}
func (b *boundedBuffer) String() string { b.mu.Lock(); defer b.mu.Unlock(); return string(b.b) }
func limitText(s string, n int) string {
	if len(s) > n {
		return s[:n] + "…"
	}
	return s
}
