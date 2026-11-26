//go:build windows

package terminal

import (
	"context"
	"syscall"

	"github.com/UserExistsError/conpty"
)

type Process struct{ pty *conpty.ConPty }

func Start(command string, args []string, cwd string, cols, rows uint16) (*Process, error) {
	line := syscall.EscapeArg(command)
	for _, a := range args {
		line += " " + syscall.EscapeArg(a)
	}
	p, e := conpty.Start(line, conpty.ConPtyDimensions(int(cols), int(rows)), conpty.ConPtyWorkDir(cwd))
	if e != nil {
		return nil, e
	}
	return &Process{pty: p}, nil
}
func (p *Process) Read(b []byte) (int, error)     { return p.pty.Read(b) }
func (p *Process) Write(b []byte) (int, error)    { return p.pty.Write(b) }
func (p *Process) Resize(cols, rows uint16) error { return p.pty.Resize(int(cols), int(rows)) }
func (p *Process) Close() error                   { return p.pty.Close() }
func (p *Process) Wait() (int, error) {
	code, e := p.pty.Wait(context.Background())
	return int(code), e
}
