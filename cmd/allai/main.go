package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"syscall"
	"time"

	"allai/internal/core"
	"allai/web"
)

type origins []string

func (o *origins) String() string     { return strings.Join(*o, ",") }
func (o *origins) Set(v string) error { *o = append(*o, v); return nil }
func main() {
	args := os.Args[1:]
	if len(args) > 0 && args[0] == "serve" {
		args = args[1:]
	}
	flags := flag.NewFlagSet("allai", flag.ExitOnError)
	configDir, e := os.UserConfigDir()
	if e != nil {
		log.Fatal(e)
	}
	data := flags.String("data-dir", filepath.Join(configDir, "allai"), "private application data directory")
	listen := flags.String("listen", "127.0.0.1:18888", "listen address; use 0.0.0.0:18888 for trusted LAN access")
	open := flags.Bool("open", len(os.Args) == 1, "open a desktop app window in the system browser")
	version := flags.Bool("version", false, "print version")
	token := flags.Bool("print-token", false, "print the connection key and exit")
	var allow origins
	flags.Var(&allow, "allow-origin", "additional exact HTTP(S) origin, repeatable")
	_ = flags.Parse(args)
	if *version {
		fmt.Println("AllAI", core.Version, runtime.GOOS, runtime.GOARCH)
		return
	}
	debug.SetMemoryLimit(96 << 20)
	s, e := core.New(core.Options{DataDir: *data, Addr: *listen, AllowedOrigins: allow, Assets: web.Files})
	if e != nil {
		log.Fatal(e)
	}
	if *token {
		fmt.Println(s.Token())
		s.Close()
		return
	}
	l, e := net.Listen("tcp", *listen)
	if e != nil {
		s.Close()
		log.Fatal(e)
	}
	_, port, _ := net.SplitHostPort(l.Addr().String())
	base := "http://localhost:" + port
	server := &http.Server{Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 32 << 10}
	fmt.Printf("AllAI %s · %s/%s\n工作台: %s\n数据目录: %s\n首次连接: %s/#connect=%s\n", core.Version, runtime.GOOS, runtime.GOARCH, base, *data, base, s.Token())
	if *open {
		go func() {
			time.Sleep(200 * time.Millisecond)
			if e := openApp(base + "/#connect=" + s.Token()); e != nil {
				log.Printf("请在浏览器打开工作台: %v", e)
			}
		}()
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	if e = server.Serve(l); e != nil && e != http.ErrServerClosed {
		log.Print(e)
	}
	_ = s.Close()
}
func openApp(target string) error {
	if runtime.GOOS == "windows" {
		for _, root := range []string{os.Getenv("PROGRAMFILES(X86)"), os.Getenv("PROGRAMFILES")} {
			p := filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe")
			if _, e := os.Stat(p); e == nil {
				return exec.Command(p, "--app="+target).Start()
			}
		}
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", target).Start()
	}
	if runtime.GOOS == "darwin" {
		return exec.Command("open", target).Start()
	}
	for _, browser := range []string{"microsoft-edge", "google-chrome", "chromium", "chromium-browser", "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"} {
		if p, e := exec.LookPath(browser); e == nil {
			return exec.Command(p, "--app="+target).Start()
		}
	}
	return exec.Command("xdg-open", target).Start()
}
