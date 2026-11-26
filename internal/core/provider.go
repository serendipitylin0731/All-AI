package core

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

type Provider struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Kind         string            `json:"kind"`
	BaseURL      string            `json:"baseUrl"`
	Models       []string          `json:"models"`
	Secret       string            `json:"secret,omitempty"`
	HasKey       bool              `json:"hasKey"`
	Extra        map[string]any    `json:"extra,omitempty"`
	BalancePath  string            `json:"balancePath,omitempty"`
	Description  string            `json:"description,omitempty"`
	Enabled      bool              `json:"enabled"`
	AuthType     string            `json:"authType,omitempty"`
	AuthHeader   string            `json:"authHeader,omitempty"`
	Headers      map[string]string `json:"headers,omitempty"`
	HeaderSecret string            `json:"headerSecret,omitempty"`
	HeaderNames  []string          `json:"headerNames,omitempty"`
	Operations   []APIOperation    `json:"operations"`
}

func providerDefaults() []Provider {
	return []Provider{
		{ID: "openai", Name: "OpenAI API", Kind: "openai", BaseURL: "https://api.openai.com/v1", Models: []string{}},
		{ID: "deepseek", Name: "DeepSeek", Kind: "deepseek", BaseURL: "https://api.deepseek.com/v1", Models: []string{}, BalancePath: "/user/balance"},
		{ID: "kimi", Name: "Kimi · Moonshot", Kind: "kimi", BaseURL: "https://api.moonshot.cn/v1", Models: []string{}, BalancePath: "/v1/users/me/balance"},
		{ID: "doubao", Name: "豆包 · 火山方舟", Kind: "doubao", BaseURL: "https://ark.cn-beijing.volces.com/api/v3", Models: []string{}},
	}
}
func (s *Server) Providers() []Provider {
	items, _ := s.store.List("providers", 0)
	out := []Provider{}
	for _, b := range items {
		var p Provider
		if decode(b, &p) != nil {
			continue
		}
		p.HasKey = p.Secret != ""
		if p.Operations == nil {
			p.Operations = defaultAPIOperations(p.Kind)
		}
		p.Secret = ""
		p.HeaderSecret = ""
		p.Headers = nil
		out = append(out, p)
	}
	return out
}
func (s *Server) saveProvider(p Provider, key string, clear bool) (Provider, error) {
	if strings.TrimSpace(p.Name) == "" {
		return p, errors.New("请输入服务商名称")
	}
	if len(p.Name) > 160 {
		return p, errors.New("名称过长")
	}
	if _, e := validateURL(p.BaseURL, true); e != nil {
		return p, e
	}
	if p.ID == "" {
		p.ID = newID()
	}
	var old Provider
	_ = s.store.Get("providers", p.ID, &old)
	p.Secret = old.Secret
	p.HeaderSecret = old.HeaderSecret
	p.HeaderNames = old.HeaderNames
	if e := s.prepareAPIService(&p); e != nil {
		return p, e
	}
	if clear {
		p.Secret = ""
	}
	if key != "" {
		var e error
		p.Secret, e = s.store.Seal(key)
		if e != nil {
			return p, e
		}
	}
	if p.Enabled && p.AuthType != "none" && p.Secret == "" {
		return p, errors.New("请保存认证信息，或选择无需认证")
	}
	if p.BalancePath != "" && (!strings.HasPrefix(p.BalancePath, "/") || strings.HasPrefix(p.BalancePath, "//") || strings.ContainsAny(p.BalancePath, "?#\r\n")) {
		return p, errors.New("余额路径必须是以 / 开头的同站路径")
	}
	if p.Models == nil {
		p.Models = []string{}
	}
	if len(p.Models) > 1000 {
		return p, errors.New("too many models")
	}
	for _, model := range p.Models {
		if len(model) > 256 {
			return p, errors.New("模型 ID 过长")
		}
	}
	e := s.store.Put("providers", p.ID, p)
	p.HasKey = p.Secret != ""
	p.Secret = ""
	p.HeaderSecret = ""
	return p, e
}
func validateURL(raw string, local bool) (*url.URL, error) {
	u, e := url.Parse(raw)
	if e != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("请输入完整的 API Base URL（不含密钥、查询参数）")
	}
	if u.Scheme != "https" && !(local && u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")) {
		return nil, errors.New("API 需要 HTTPS；本机开发服务允许 HTTP")
	}
	return u, nil
}
func (s *Server) upstream(ctx context.Context, p Provider, method, path string, body any) (*http.Response, error) {
	if _, e := validateURL(p.BaseURL, true); e != nil {
		return nil, e
	}
	target := strings.TrimRight(p.BaseURL, "/") + path
	if strings.HasPrefix(path, "!root:") {
		u, _ := url.Parse(p.BaseURL)
		target = u.Scheme + "://" + u.Host + strings.TrimPrefix(path, "!root:")
	}
	var data io.Reader
	if body != nil {
		b, e := json.Marshal(body)
		if e != nil {
			return nil, e
		}
		data = bytes.NewReader(b)
	}
	req, e := http.NewRequestWithContext(ctx, method, target, data)
	if e != nil {
		return nil, e
	}
	key := ""
	if p.Secret != "" {
		key, e = s.store.Unseal(p.Secret)
	} else if p.AuthType != "none" {
		e = errors.New("missing credential")
	}
	if e != nil {
		return nil, errors.New("请先保存认证信息")
	}
	if e = s.applyAPIHeaders(req, p); e != nil {
		return nil, e
	}
	s.applyAPIAuth(req, p, key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "AllAI/"+Version)
	resp, e := s.client.Do(req)
	if e != nil {
		return nil, e
	}
	if resp.StatusCode >= 300 {
		defer resp.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 16384))
		return nil, fmt.Errorf("服务商返回 HTTP %d: %s", resp.StatusCode, s.redactAPI(p, limitText(string(b), 3000)))
	}
	return resp, nil
}
func (s *Server) providerModels(ctx context.Context, id string) (any, error) {
	var p Provider
	if e := s.store.Get("providers", id, &p); e != nil {
		return nil, e
	}
	resp, e := s.upstream(ctx, p, "GET", "/models", nil)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	var v struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if e = json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&v); e != nil {
		return nil, e
	}
	models := []string{}
	for _, m := range v.Data {
		if m.ID != "" {
			models = append(models, m.ID)
		}
	}
	sort.Strings(models)
	p.Models = models
	if e = s.store.Put("providers", p.ID, p); e != nil {
		return nil, e
	}
	return map[string]any{"models": models}, nil
}
func (s *Server) providerBalance(ctx context.Context, id string) (any, error) {
	var p Provider
	if e := s.store.Get("providers", id, &p); e != nil {
		return nil, e
	}
	if p.BalancePath == "" {
		return map[string]any{"supported": false, "message": "此服务商未配置公开余额接口；用量见会话 token 统计，账单请查看服务商控制台。"}, nil
	}
	resp, e := s.upstream(ctx, p, "GET", "!root:"+p.BalancePath, nil)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	var data any
	e = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&data)
	return map[string]any{"supported": true, "data": data, "updatedAt": time.Now().Unix()}, e
}

// Escape hatch for JSON-based model endpoints beyond Chat Completions. Credentials
// stay on the host and the path is constrained to the configured provider origin.
func (s *Server) providerRequest(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Path   string         `json:"path"`
		Method string         `json:"method"`
		Body   map[string]any `json:"body"`
	}
	if e := readJSON(w, r, &v); e != nil {
		fail(w, 400, e)
		return
	}
	u, e := url.Parse(v.Path)
	if e != nil || !strings.HasPrefix(v.Path, "/") || strings.HasPrefix(v.Path, "//") || u.IsAbs() || u.Host != "" || u.Fragment != "" || strings.ContainsAny(v.Path, "\r\n\\") {
		fail(w, 400, errors.New("请输入服务 Base URL 下的相对接口路径，例如 /responses"))
		return
	}
	if v.Method == "" {
		v.Method = "POST"
	}
	if v.Method != "GET" && v.Method != "POST" {
		fail(w, 400, errors.New("仅支持 GET / POST"))
		return
	}
	if stream, ok := v.Body["stream"].(bool); ok && stream {
		fail(w, 400, errors.New("通用 JSON 工具请设置 stream: false；流式对话请使用聊天界面"))
		return
	}
	var p Provider
	if e = s.store.Get("providers", r.PathValue("id"), &p); e != nil {
		fail(w, 404, e)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	var body any = v.Body
	if v.Method == "GET" {
		body = nil
	}
	resp, e := s.upstream(ctx, p, v.Method, v.Path, body)
	if e != nil {
		fail(w, 502, e)
		return
	}
	defer resp.Body.Close()
	b, e := io.ReadAll(io.LimitReader(resp.Body, (8<<20)+1))
	if e != nil {
		fail(w, 502, e)
		return
	}
	if len(b) > 8<<20 {
		fail(w, 502, errors.New("结果超过 8 MiB，请使用服务商返回的文件 URL 或专用下载接口"))
		return
	}
	var data any
	if e = json.Unmarshal(b, &data); e != nil {
		fail(w, 502, errors.New("接口未返回 JSON，需使用该接口的专用客户端"))
		return
	}
	reply(w, 200, map[string]any{"data": data})
}

type Chat struct {
	ID           string         `json:"id"`
	Title        string         `json:"title"`
	ProviderID   string         `json:"providerId"`
	Model        string         `json:"model"`
	UpdatedAt    int64          `json:"updatedAt"`
	Archived     bool           `json:"archived"`
	System       string         `json:"system,omitempty"`
	Options      map[string]any `json:"options,omitempty"`
	InputTokens  int64          `json:"inputTokens"`
	OutputTokens int64          `json:"outputTokens"`
}
type Message struct {
	Order     uint64         `json:"order"`
	ID        string         `json:"id"`
	ChatID    string         `json:"chatId"`
	Role      string         `json:"role"`
	Model     string         `json:"model,omitempty"`
	Content   string         `json:"content"`
	Reasoning string         `json:"reasoning,omitempty"`
	CreatedAt int64          `json:"createdAt"`
	Error     string         `json:"error,omitempty"`
	Usage     map[string]any `json:"usage,omitempty"`
}

func (s *Server) messages(id, before string, limit int) ([]Message, string, error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	out := []Message{}
	next := ""
	err := s.store.db.View(func(tx *bolt.Tx) error {
		c := tx.Bucket([]byte("messages")).Cursor()
		prefix := id + ":"
		var k, v []byte
		if before != "" {
			k, v = c.Seek([]byte(prefix + before))
			if k == nil {
				k, v = c.Last()
			} else {
				k, v = c.Prev()
			}
		} else {
			k, v = c.Seek([]byte(prefix + "~"))
			if k == nil {
				k, v = c.Last()
			} else {
				k, v = c.Prev()
			}
		}
		lastKey := ""
		pageBytes := 0
		for ; k != nil && strings.HasPrefix(string(k), prefix); k, v = c.Prev() {
			if len(out) == limit || (len(out) > 0 && pageBytes+len(v) > 4<<20) {
				next = lastKey
				break
			}
			var m Message
			if json.Unmarshal(v, &m) == nil {
				pageBytes += len(v)
				out = append(out, m)
				lastKey = strings.TrimPrefix(string(k), prefix)
			}
		}
		return nil
	})
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, next, err
}
func (s *Server) saveMessage(m *Message) error {
	return s.store.db.Update(func(tx *bolt.Tx) error {
		bucket := tx.Bucket([]byte("messages"))
		order, e := bucket.NextSequence()
		if e != nil {
			return e
		}
		m.Order = order
		b, e := json.Marshal(m)
		if e != nil {
			return e
		}
		return bucket.Put([]byte(fmt.Sprintf("%s:%020d:%s", m.ChatID, order, m.ID)), b)
	})
}
func (s *Server) sendChat(id, text string) (any, error) {
	var chat Chat
	if e := s.store.Get("chats", id, &chat); e != nil {
		return nil, e
	}
	var p Provider
	if e := s.store.Get("providers", chat.ProviderID, &p); e != nil {
		return nil, e
	}
	if p.Secret == "" {
		return nil, errors.New("请先在模型服务中配置 API Key")
	}
	if strings.TrimSpace(text) == "" {
		return nil, errors.New("消息不能为空")
	}
	if len(text) > 256<<10 {
		return nil, errors.New("message too large")
	}
	s.mu.Lock()
	if len(s.chatRuns) >= 4 {
		s.mu.Unlock()
		return nil, errors.New("最多同时运行 4 个 API 会话")
	}
	if s.chatRuns[id] != nil {
		s.mu.Unlock()
		return nil, errors.New("此会话正在生成，请先停止")
	}
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Minute)
	s.chatRuns[id] = cancel
	s.mu.Unlock()
	m := Message{ID: newID(), ChatID: id, Role: "user", Model: chat.Model, Content: text, CreatedAt: time.Now().UnixMilli()}
	if e := s.saveMessage(&m); e != nil {
		cancel()
		s.mu.Lock()
		delete(s.chatRuns, id)
		s.mu.Unlock()
		return nil, e
	}
	chat.UpdatedAt = m.CreatedAt
	if chat.Title == "新对话" {
		runes := []rune(text)
		if len(runes) > 28 {
			runes = runes[:28]
		}
		chat.Title = string(runes)
	}
	if e := s.store.Put("chats", id, chat); e != nil {
		cancel()
		s.mu.Lock()
		delete(s.chatRuns, id)
		s.mu.Unlock()
		return nil, e
	}
	s.hub.Publish("", "chat/message", m)
	go s.generateChat(ctx, cancel, chat, p)
	return map[string]any{"message": m}, nil
}
func (s *Server) generateChat(ctx context.Context, cancel context.CancelFunc, chat Chat, p Provider) {
	defer cancel()
	m := Message{ID: newID(), ChatID: chat.ID, Role: "assistant", Model: chat.Model, CreatedAt: time.Now().UnixMilli()}
	var genErr error
	defer func() {
		if genErr != nil {
			m.Error = genErr.Error()
		}
		if e := s.saveMessage(&m); e != nil {
			m.Error = "无法保存回复: " + e.Error()
		}
		_ = s.store.db.Update(func(tx *bolt.Tx) error {
			bucket := tx.Bucket([]byte("chats"))
			var latest Chat
			if e := json.Unmarshal(bucket.Get([]byte(chat.ID)), &latest); e != nil {
				return e
			}
			latest.UpdatedAt = time.Now().UnixMilli()
			if m.Usage != nil {
				latest.InputTokens += intValue(m.Usage["prompt_tokens"])
				latest.OutputTokens += intValue(m.Usage["completion_tokens"])
			}
			b, e := json.Marshal(latest)
			if e != nil {
				return e
			}
			return bucket.Put([]byte(chat.ID), b)
		})
		s.mu.Lock()
		delete(s.chatRuns, chat.ID)
		delete(s.chatLive, chat.ID)
		s.hub.Publish("", "chat/completed", m)
		s.mu.Unlock()
	}()
	history, _, e := s.messages(chat.ID, "", 120)
	if e != nil {
		genErr = e
		return
	}
	messages := []map[string]any{}
	if chat.System != "" {
		messages = append(messages, map[string]any{"role": "system", "content": chat.System})
	}
	// Bound request memory at 2 MiB, retain newest complete exchanges, never silently exceed it.
	total := 0
	start := len(history)
	for start > 0 {
		size := len(history[start-1].Content)
		if total+size > 2<<20 {
			break
		}
		total += size
		start--
	}
	for start < len(history) && history[start].Role != "user" {
		start++
	}
	for _, v := range history[start:] {
		if v.Content != "" && v.Error == "" {
			messages = append(messages, map[string]any{"role": v.Role, "content": v.Content})
		}
	}
	body := map[string]any{}
	for k, v := range p.Extra {
		body[k] = v
	}
	for _, options := range []map[string]any{s.modelOptions(p.ID, chat.Model), chat.Options} {
		if extra, ok := options["extra"].(map[string]any); ok {
			for k, v := range extra {
				if v == nil {
					delete(body, k)
				} else {
					body[k] = v
				}
			}
		}
	}
	body["model"] = chat.Model
	body["messages"] = messages
	body["stream"] = true
	// stream_options is opt-in: not every compatible endpoint implements it.
	resp, e := s.upstream(ctx, p, "POST", "/chat/completions", body)
	if e != nil {
		genErr = e
		return
	}
	defer resp.Body.Close()
	if strings.Contains(resp.Header.Get("Content-Type"), "application/json") {
		var v struct {
			Choices []struct {
				Message struct {
					Content   string `json:"content"`
					Reasoning string `json:"reasoning_content"`
				} `json:"message"`
			} `json:"choices"`
			Usage map[string]any `json:"usage"`
		}
		genErr = json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&v)
		if len(v.Choices) > 0 {
			m.Content = v.Choices[0].Message.Content
			m.Reasoning = v.Choices[0].Message.Reasoning
		}
		m.Usage = v.Usage
		return
	}
	scan := bufio.NewScanner(resp.Body)
	scan.Buffer(make([]byte, 4096), 1<<20)
	var content, reason strings.Builder
	var textBatch, reasonBatch strings.Builder
	lastEmit := time.Now()
	done := false
	emit := func() {
		if textBatch.Len()+reasonBatch.Len() == 0 {
			return
		}
		s.hub.Publish("", "chat/delta", map[string]any{"chatId": chat.ID, "id": m.ID, "model": chat.Model, "text": textBatch.String(), "reasoning": reasonBatch.String()})
		live := m
		live.Content = content.String()
		live.Reasoning = reason.String()
		s.mu.Lock()
		s.chatLive[chat.ID] = live
		s.mu.Unlock()
		textBatch.Reset()
		reasonBatch.Reset()
		lastEmit = time.Now()
	}
	for scan.Scan() {
		line := scan.Text()
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "[DONE]" {
			done = true
			break
		}
		if data == "" {
			continue
		}
		var v struct {
			Choices []struct {
				Delta struct {
					Content      string `json:"content"`
					Reasoning    string `json:"reasoning_content"`
					ReasoningAlt string `json:"reasoning"`
				} `json:"delta"`
				FinishReason *string `json:"finish_reason"`
			} `json:"choices"`
			Usage map[string]any  `json:"usage"`
			Error json.RawMessage `json:"error"`
		}
		if e = json.Unmarshal([]byte(data), &v); e != nil {
			genErr = fmt.Errorf("无效的 SSE 响应: %w", e)
			break
		}
		if len(v.Error) > 0 {
			genErr = fmt.Errorf("API error: %s", limitText(string(v.Error), 2000))
			break
		}
		if v.Usage != nil {
			m.Usage = v.Usage
		}
		for _, c := range v.Choices {
			reasoning := c.Delta.Reasoning + c.Delta.ReasoningAlt
			content.WriteString(c.Delta.Content)
			reason.WriteString(reasoning)
			textBatch.WriteString(c.Delta.Content)
			reasonBatch.WriteString(reasoning)
			if c.FinishReason != nil {
				done = true
			}
		}
		if content.Len()+reason.Len() > 4<<20 {
			genErr = errors.New("单条回复达到 4 MiB 限制，已停止生成")
			break
		}
		if time.Since(lastEmit) > 60*time.Millisecond || textBatch.Len()+reasonBatch.Len() > 8192 {
			emit()
		}
	}
	emit()
	m.Content = content.String()
	m.Reasoning = reason.String()
	if scan.Err() != nil {
		genErr = scan.Err()
	}
	if genErr == nil && !done {
		genErr = errors.New("上游连接在回复完成前断开")
	}
	if ctx.Err() != nil {
		genErr = errors.New("生成已停止或超时")
	}
}
func intValue(v any) int64 {
	switch x := v.(type) {
	case float64:
		return int64(x)
	case int64:
		return x
	case int:
		return int64(x)
	case json.Number:
		n, _ := x.Int64()
		return n
	}
	return 0
}
