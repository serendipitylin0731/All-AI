//go:build !windows

package terminal

import (
	"io"
	"os"
	"os/exec"
	"syscall"

	"github.com/creack/pty"
)

type Process struct {
	file *os.File
	cmd  *exec.Cmd
}

func Start(command string, args []string, cwd string, cols, rows uint16) (*Process, error) {
	cmd := exec.Command(command, args...)
	cmd.Dir = cwd
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	f, e := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if e != nil {
		return nil, e
	}
	return &Process{file: f, cmd: cmd}, nil
}
func (p *Process) Read(b []byte) (int, error)  { return p.file.Read(b) }
func (p *Process) Write(b []byte) (int, error) { return p.file.Write(b) }
func (p *Process) Resize(cols, rows uint16) error {
	return pty.Setsize(p.file, &pty.Winsize{Cols: cols, Rows: rows})
}
func (p *Process) Close() error {
	if p.cmd.Process != nil {
		_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGHUP)
	}
	return p.file.Close()
}
func (p *Process) Wait() (int, error) {
	e := p.cmd.Wait()
	if p.cmd.ProcessState != nil {
		return p.cmd.ProcessState.ExitCode(), e
	}
	return -1, e
}

var _ io.ReadWriteCloser = (*Process)(nil)
