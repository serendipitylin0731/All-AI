package core

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	bolt "go.etcd.io/bbolt"
)

func forkChat(tx *bolt.Tx, old string, c Chat) error {
	b, e := json.Marshal(c)
	if e != nil {
		return e
	}
	if e = tx.Bucket([]byte("chats")).Put([]byte(c.ID), b); e != nil {
		return e
	}
	bucket := tx.Bucket([]byte("messages"))
	cur := bucket.Cursor()
	prefix := old + ":"
	for k, v := cur.Seek([]byte(prefix)); k != nil && strings.HasPrefix(string(k), prefix); k, v = cur.Next() {
		var m Message
		if e = json.Unmarshal(v, &m); e != nil {
			return e
		}
		m.ChatID = c.ID
		b, e = json.Marshal(m)
		if e != nil {
			return e
		}
		if e = bucket.Put([]byte(c.ID+strings.TrimPrefix(string(k), old)), b); e != nil {
			return e
		}
	}
	return nil
}

type fileEntry struct {
	Name        string `json:"name"`
	Path        string `json:"path"`
	IsDirectory bool   `json:"isDirectory"`
	Size        int64  `json:"size"`
}

func (s *Server) fileList(w http.ResponseWriter, r *http.Request) {
	d, e := s.device(r.URL.Query().Get("device"))
	if e != nil {
		fail(w, 404, e)
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" && len(d.Projects) > 0 {
		p = d.Projects[0]
	}
	entries := []fileEntry{}
	if d.Transport == "ssh" {
		if !remoteWithin(d, p) {
			fail(w, 403, errors.New("path outside registered project"))
			return
		}
		rt, e := s.runtime(d.ID)
		if e != nil {
			fail(w, 400, e)
			return
		}
		raw, e := rt.Call(r.Context(), "fs/readDirectory", map[string]any{"path": p})
		if e != nil {
			fail(w, 502, e)
			return
		}
		var v struct {
			Entries []struct {
				FileName    string `json:"fileName"`
				IsDirectory bool   `json:"isDirectory"`
			} `json:"entries"`
		}
		_ = json.Unmarshal(raw, &v)
		for _, ent := range v.Entries {
			entries = append(entries, fileEntry{Name: ent.FileName, Path: path.Join(p, ent.FileName), IsDirectory: ent.IsDirectory})
		}
	} else {
		p, e = checkFilePath(d, p)
		if e != nil {
			fail(w, 403, e)
			return
		}
		f, e := os.Open(p)
		if e != nil {
			fail(w, 400, e)
			return
		}
		defer f.Close()
		list, e := f.ReadDir(2000)
		if e != nil && e != io.EOF {
			fail(w, 400, e)
			return
		}
		for _, entry := range list {
			size := int64(0)
			if info, e := entry.Info(); e == nil {
				size = info.Size()
			}
			entries = append(entries, fileEntry{entry.Name(), filepath.Join(p, entry.Name()), entry.IsDir(), size})
		}
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDirectory != entries[j].IsDirectory {
			return entries[i].IsDirectory
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
	reply(w, 200, map[string]any{"path": p, "entries": entries, "limit": 2000})
}
func remoteWithin(d Device, p string) bool {
	clean := path.Clean(p)
	for _, root := range d.Projects {
		root = path.Clean(root)
		if clean == root || strings.HasPrefix(clean, root+"/") {
			return true
		}
	}
	return false
}
func (s *Server) readFile(r *http.Request) ([]byte, error) {
	d, e := s.device(r.URL.Query().Get("device"))
	if e != nil {
		return nil, e
	}
	p := r.URL.Query().Get("path")
	if d.Transport == "ssh" {
		if !remoteWithin(d, p) {
			return nil, errors.New("path outside project")
		}
		rt, e := s.runtime(d.ID)
		if e != nil {
			return nil, e
		}
		raw, e := rt.Call(r.Context(), "fs/readFile", map[string]any{"path": p})
		if e != nil {
			return nil, e
		}
		var v struct {
			Data string `json:"dataBase64"`
		}
		if e = json.Unmarshal(raw, &v); e != nil {
			return nil, e
		}
		if len(v.Data) > 3<<20 {
			return nil, errors.New("预览限制为 2 MiB，请使用终端或下载")
		}
		return base64.StdEncoding.DecodeString(v.Data)
	}
	p, e = checkFilePath(d, p)
	if e != nil {
		return nil, e
	}
	f, e := os.Open(p)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil {
		return nil, e
	}
	if st.Size() > 2<<20 {
		return nil, errors.New("预览限制为 2 MiB，请下载原文件")
	}
	return io.ReadAll(io.LimitReader(f, 2<<20))
}
func hashBytes(b []byte) string { hash := sha256.Sum256(b); return hex.EncodeToString(hash[:]) }
func (s *Server) fileRead(w http.ResponseWriter, r *http.Request) {
	b, e := s.readFile(r)
	if e != nil {
		fail(w, 400, e)
		return
	}
	if !utf8.Valid(b) || strings.ContainsRune(string(b), 0) {
		reply(w, 200, map[string]any{"binary": true, "size": len(b)})
		return
	}
	reply(w, 200, map[string]any{"content": string(b), "hash": hashBytes(b)})
}
func (s *Server) fileWrite(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Device  string `json:"device"`
		Path    string `json:"path"`
		Content string `json:"content"`
		Hash    string `json:"hash"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	d, e := s.device(v.Device)
	if e != nil {
		fail(w, 404, e)
		return
	}
	if d.Transport != "local" {
		fail(w, 400, errors.New("远程文件编辑请通过终端，避免覆盖远程并发修改"))
		return
	}
	p, e := checkFilePath(d, v.Path)
	if e != nil {
		fail(w, 403, e)
		return
	}
	st, e := os.Stat(p)
	if e != nil || !st.Mode().IsRegular() {
		fail(w, 400, errors.New("not a regular file"))
		return
	}
	if st.Size() > 2<<20 {
		fail(w, 400, errors.New("文本编辑限制为 2 MiB"))
		return
	}
	old, e := os.ReadFile(p)
	if e != nil {
		fail(w, 400, e)
		return
	}
	if hashBytes(old) != v.Hash {
		fail(w, 409, errors.New("文件已被其他程序修改，请重新打开后再保存"))
		return
	}
	content := v.Content
	if strings.HasPrefix(string(old), "\ufeff") && !strings.HasPrefix(content, "\ufeff") {
		content = "\ufeff" + content
	}
	oldText := string(old)
	if strings.Contains(oldText, "\r\n") && strings.Count(oldText, "\n") == strings.Count(oldText, "\r\n") {
		content = strings.ReplaceAll(strings.ReplaceAll(content, "\r\n", "\n"), "\n", "\r\n")
	} else if strings.Contains(oldText, "\r") && !strings.Contains(oldText, "\n") {
		content = strings.ReplaceAll(strings.ReplaceAll(strings.ReplaceAll(content, "\r\n", "\n"), "\r", "\n"), "\n", "\r")
	}
	f, e := os.CreateTemp(filepath.Dir(p), ".allai-save-*")
	if e != nil {
		fail(w, 500, e)
		return
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, e = f.WriteString(content); e == nil {
		e = f.Chmod(st.Mode().Perm())
	}
	if e == nil {
		e = f.Sync()
	}
	closeErr := f.Close()
	if e == nil {
		e = closeErr
	}
	if e == nil {
		e = os.Rename(tmp, p)
	}
	if e != nil {
		fail(w, 500, e)
		return
	}
	reply(w, 200, map[string]any{"hash": hashBytes([]byte(content))})
}
func (s *Server) fileDownload(w http.ResponseWriter, r *http.Request) {
	d, e := s.device(r.URL.Query().Get("device"))
	if e != nil {
		fail(w, 404, e)
		return
	}
	if d.Transport != "local" {
		fail(w, 400, errors.New("远程文件通过终端 scp 获取"))
		return
	}
	p, e := checkFilePath(d, r.URL.Query().Get("path"))
	if e != nil {
		fail(w, 403, e)
		return
	}
	f, e := os.Open(p)
	if e != nil {
		fail(w, 404, e)
		return
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil || st.IsDir() {
		fail(w, 400, errors.New("not a regular file"))
		return
	}
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(p)}))
	http.ServeContent(w, r, filepath.Base(p), st.ModTime(), f)
}
