package core

import (
	"encoding/base64"
	"errors"
	"net/http"
	"os"
	"runtime"
	"sync"
	"time"

	"allai/internal/terminal"
	"github.com/gorilla/websocket"
)

type TermFrame struct {
	Type   string `json:"type"`
	Data   string `json:"data,omitempty"`
	Offset uint64 `json:"offset,omitempty"`
	End    uint64 `json:"end,omitempty"`
	Reset  bool   `json:"reset,omitempty"`
	Code   int    `json:"code,omitempty"`
	Cols   uint16 `json:"cols,omitempty"`
	Rows   uint16 `json:"rows,omitempty"`
}
type Terminal struct {
	mu       sync.Mutex
	ID       string `json:"id"`
	DeviceID string `json:"deviceId"`
	Cwd      string `json:"cwd"`
	Running  bool   `json:"running"`
	Code     int    `json:"code"`
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
	proc     *terminal.Process
	history  []byte
	offset   uint64
	end      uint64
	clients  map[chan TermFrame]bool
}
type TerminalInfo struct {
	ID       string `json:"id"`
	DeviceID string `json:"deviceId"`
	Cwd      string `json:"cwd"`
	Running  bool   `json:"running"`
	Code     int    `json:"code"`
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
}

func (t *Terminal) Info() TerminalInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	return TerminalInfo{t.ID, t.DeviceID, t.Cwd, t.Running, t.Code, t.Cols, t.Rows}
}
func (s *Server) createTerminal(device, cwd string, cols, rows uint16) (*Terminal, error) {
	d, e := s.device(device)
	if e != nil {
		return nil, e
	}
	cwd, e = projectPath(d, cwd)
	if e != nil {
		return nil, e
	}
	if cols < 10 || cols > 500 {
		cols = 100
	}
	if rows < 2 || rows > 200 {
		rows = 28
	}
	command := os.Getenv("SHELL")
	args := []string{"-l"}
	if command == "" {
		command = "/bin/bash"
	}
	localCwd := cwd
	if runtime.GOOS == "windows" {
		command = "powershell.exe"
		args = []string{"-NoLogo"}
	}
	if d.Transport == "ssh" {
		command = "ssh"
		args = append(sshArgs(d, true), "cd -- "+shellQuote(cwd)+" && exec \"${SHELL:-/bin/bash}\" -l")
		localCwd = ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.terminals) >= 8 {
		return nil, errors.New("最多开启 8 个终端，请关闭不再使用的终端")
	}
	p, e := terminal.Start(command, args, localCwd, cols, rows)
	if e != nil {
		return nil, e
	}
	t := &Terminal{ID: newID(), DeviceID: device, Cwd: cwd, Running: true, Cols: cols, Rows: rows, proc: p, history: make([]byte, 256<<10), clients: map[chan TermFrame]bool{}}
	s.terminals[t.ID] = t
	go t.drain()
	return t, nil
}
func (t *Terminal) drain() {
	buf := make([]byte, 8192)
	for {
		n, e := t.proc.Read(buf)
		if n > 0 {
			t.mu.Lock()
			start := t.end
			t.end += uint64(n)
			position := int(start % uint64(len(t.history)))
			first := copy(t.history[position:], buf[:n])
			copy(t.history, buf[first:n])
			if t.end > uint64(len(t.history)) {
				t.offset = t.end - uint64(len(t.history))
			}
			f := TermFrame{Type: "output", Data: base64.StdEncoding.EncodeToString(buf[:n]), Offset: start}
			for ch := range t.clients {
				select {
				case ch <- f:
				default:
					close(ch)
					delete(t.clients, ch)
				}
			}
			t.mu.Unlock()
		}
		if e != nil {
			break
		}
	}
	code, _ := t.proc.Wait()
	t.mu.Lock()
	t.Running = false
	t.Code = code
	for ch := range t.clients {
		select {
		case ch <- TermFrame{Type: "exit", Code: code}:
		default:
			close(ch)
			delete(t.clients, ch)
		}
	}
	t.mu.Unlock()
}
func (t *Terminal) close() {
	_ = t.proc.Close()
	t.mu.Lock()
	for ch := range t.clients {
		close(ch)
		delete(t.clients, ch)
	}
	t.mu.Unlock()
}
func (s *Server) terminalStream(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	t := s.terminals[r.PathValue("id")]
	s.mu.Unlock()
	if t == nil {
		fail(w, 404, errors.New("terminal not found"))
		return
	}
	ws, e := (&websocket.Upgrader{ReadBufferSize: 4096, WriteBufferSize: 8192, CheckOrigin: func(req *http.Request) bool { return s.originOK(req) }}).Upgrade(w, r, nil)
	if e != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(65536)
	after := parseUint(r.URL.Query().Get("after"))
	ch := make(chan TermFrame, 32)
	t.mu.Lock()
	reset := after < t.offset || after > t.end
	if reset {
		after = t.offset
	}
	history := make([]byte, int(t.end-after))
	position := int(after % uint64(len(t.history)))
	first := copy(history, t.history[position:])
	copy(history[first:], t.history)
	end := t.end
	cols, rows, running, code := t.Cols, t.Rows, t.Running, t.Code
	t.clients[ch] = true
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		if t.clients[ch] {
			delete(t.clients, ch)
			close(ch)
		}
		t.mu.Unlock()
	}()
	ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if ws.WriteJSON(TermFrame{Type: "ready", Offset: after, End: end, Reset: reset, Cols: cols, Rows: rows}) != nil {
		return
	}
	if len(history) > 0 {
		if ws.WriteJSON(TermFrame{Type: "output", Offset: after, Data: base64.StdEncoding.EncodeToString(history)}) != nil {
			return
		}
	}
	if !running {
		_ = ws.WriteJSON(TermFrame{Type: "exit", Code: code})
	}
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		defer ws.Close()
		for {
			var f TermFrame
			if ws.ReadJSON(&f) != nil {
				return
			}
			switch f.Type {
			case "input":
				if len(f.Data) <= 32768 {
					_, _ = t.proc.Write([]byte(f.Data))
				}
			case "resize":
				if f.Cols >= 10 && f.Cols <= 500 && f.Rows >= 2 && f.Rows <= 200 {
					t.mu.Lock()
					t.Cols = f.Cols
					t.Rows = f.Rows
					t.mu.Unlock()
					_ = t.proc.Resize(f.Cols, f.Rows)
				}
			}
		}
	}()
	tick := time.NewTicker(25 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-readDone:
			return
		case <-s.ctx.Done():
			return
		case f, ok := <-ch:
			if !ok {
				return
			}
			ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if ws.WriteJSON(f) != nil {
				return
			}
		case <-tick.C:
			ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second)) != nil {
				return
			}
		}
	}
}
