package core

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

type Device struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Transport  string   `json:"transport"`
	Host       string   `json:"host,omitempty"`
	User       string   `json:"user,omitempty"`
	Port       int      `json:"port,omitempty"`
	CodexBin   string   `json:"codexBin"`
	Connection string   `json:"connection"`
	Projects   []string `json:"projects"`
	Status     string   `json:"status"`
	Error      string   `json:"error,omitempty"`
}

func (s *Server) Devices() []Device {
	items, _ := s.store.List("devices", 0)
	out := []Device{}
	for _, raw := range items {
		var d Device
		if decode(raw, &d) != nil {
			continue
		}
		d.Status = "disconnected"
		s.mu.Lock()
		r := s.runtimes[d.ID]
		s.mu.Unlock()
		if r != nil {
			d.Status, d.Error = r.State()
		}
		out = append(out, d)
	}
	return out
}

var hostRE = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.:\-]*$`)
var userRE = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.\-]*$`)

func validateDevice(d *Device) error {
	if strings.TrimSpace(d.Name) == "" {
		return errors.New("请输入设备名称")
	}
	if d.Transport != "local" && d.Transport != "ssh" {
		return errors.New("transport must be local or ssh")
	}
	if d.Transport == "ssh" && (!hostRE.MatchString(d.Host) || (d.User != "" && !userRE.MatchString(d.User))) {
		return errors.New("invalid SSH host or user; use a hostname, IP, or SSH alias")
	}
	if d.Port == 0 {
		d.Port = 22
	}
	if d.Port < 1 || d.Port > 65535 {
		return errors.New("invalid SSH port")
	}
	if d.CodexBin == "" {
		d.CodexBin = "codex"
	}
	if strings.ContainsAny(d.CodexBin, "\x00\r\n") {
		return errors.New("invalid executable")
	}
	if d.Connection == "" {
		d.Connection = "daemon"
	}
	if d.Connection != "spawn" && d.Connection != "daemon" {
		return errors.New("connection must be daemon or spawn")
	}
	if d.Projects == nil {
		d.Projects = []string{}
	}
	return nil
}
func shellQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\"'\"'") + "'" }
func sshArgs(d Device, tty bool) []string {
	a := []string{"-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3", "-p", strconv.Itoa(d.Port)}
	if tty {
		a = append(a, "-tt")
	} else {
		a = append(a, "-T")
	}
	if d.User != "" {
		a = append(a, "-l", d.User)
	}
	return append(a, "--", d.Host)
}
func deviceCommand(ctx context.Context, d Device, args ...string) *exec.Cmd {
	if d.Transport == "local" {
		return exec.CommandContext(ctx, d.CodexBin, args...)
	}
	parts := []string{shellQuote(d.CodexBin)}
	for _, a := range args {
		parts = append(parts, shellQuote(a))
	}
	return exec.CommandContext(ctx, "ssh", append(sshArgs(d, false), strings.Join(parts, " "))...)
}
func projectPath(d Device, p string) (string, error) {
	if d.Transport == "ssh" {
		if !strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\x00\r\n") {
			return "", errors.New("远程项目需要绝对路径")
		}
		return p, nil
	}
	if p == "~" || strings.HasPrefix(p, "~/") {
		h, e := os.UserHomeDir()
		if e != nil {
			return "", e
		}
		p = filepath.Join(h, strings.TrimPrefix(p, "~"))
	}
	p, e := filepath.Abs(p)
	if e != nil {
		return "", e
	}
	st, e := os.Stat(p)
	if e != nil {
		return "", e
	}
	if !st.IsDir() {
		return "", errors.New("项目路径不是文件夹")
	}
	return p, nil
}
func (s *Server) device(id string) (Device, error) {
	var d Device
	e := s.store.Get("devices", id, &d)
	return d, e
}
func defaultDevice() Device {
	cwd, _ := os.Getwd()
	host, _ := os.Hostname()
	return Device{ID: "local", Name: host + " · " + runtime.GOOS, Transport: "local", CodexBin: "codex", Connection: "daemon", Projects: []string{cwd}}
}
func isWithin(root, p string) bool {
	rel, e := filepath.Rel(root, p)
	return e == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}
func checkFilePath(d Device, p string) (string, error) {
	if d.Transport != "local" {
		return "", fmt.Errorf("remote files use native Codex fs RPC")
	}
	p, e := filepath.Abs(p)
	if e != nil {
		return "", e
	}
	real, e := filepath.EvalSymlinks(p)
	if e != nil {
		return "", e
	}
	for _, r := range d.Projects {
		rr, e := filepath.EvalSymlinks(r)
		if e == nil && isWithin(rr, real) {
			return real, nil
		}
	}
	return "", errors.New("文件不在此设备已登记的项目目录内")
}
