package core

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

// Events are persisted before publication. The ring lives on disk, not in a growing heap.
// A service restart changes epoch, forcing a fresh snapshot instead of silently losing events.
type Event struct {
	ID       uint64 `json:"id"`
	Epoch    string `json:"epoch"`
	DeviceID string `json:"deviceId,omitempty"`
	Method   string `json:"method"`
	Params   any    `json:"params"`
	Time     int64  `json:"time"`
}
type Hub struct {
	mu      sync.Mutex
	store   *Store
	epoch   string
	next    uint64
	clients map[chan Event]bool
}

func NewHub(s *Store) *Hub      { return &Hub{store: s, epoch: newID(), clients: make(map[chan Event]bool)} }
func eventKey(id uint64) []byte { b := make([]byte, 8); binary.BigEndian.PutUint64(b, id); return b }
func (h *Hub) Publish(device, method string, params any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.next++
	e := Event{ID: h.next, Epoch: h.epoch, DeviceID: device, Method: method, Params: params, Time: time.Now().UnixMilli()}
	b, err := json.Marshal(e)
	if err != nil {
		return
	}
	// Large binary/file events should be rehydrated from snapshots, not retained.
	if len(b) > 64<<10 {
		e.Params = map[string]any{"reason": "large_event"}
		e.Method = "allai/resync"
		b, _ = json.Marshal(e)
	}
	err = h.store.db.Update(func(tx *bolt.Tx) error {
		bucket := tx.Bucket([]byte("events"))
		if err := bucket.Put(eventKey(e.ID), b); err != nil {
			return err
		}
		if e.ID > 1024 {
			return bucket.Delete(eventKey(e.ID - 1024))
		}
		return nil
	})
	if err != nil {
		return
	}
	for ch := range h.clients {
		select {
		case ch <- e:
		default:
			close(ch)
			delete(h.clients, ch)
		}
	}
}
func (h *Hub) Subscribe(epoch string, after uint64) (chan Event, []Event, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := make(chan Event, 128)
	h.clients[ch] = true
	gap := epoch != "" && (epoch != h.epoch || after > h.next || (h.next > 1024 && after < h.next-1024))
	events := []Event{}
	if !gap && epoch == h.epoch {
		_ = h.store.db.View(func(tx *bolt.Tx) error {
			c := tx.Bucket([]byte("events")).Cursor()
			bytesRead := 0
			for k, v := c.Seek(eventKey(after + 1)); k != nil; k, v = c.Next() {
				bytesRead += len(v)
				if bytesRead > 1<<20 {
					gap = true
					events = nil
					break
				}
				var e Event
				if json.Unmarshal(v, &e) == nil && e.Epoch == h.epoch {
					events = append(events, e)
				}
			}
			return nil
		})
	}
	return ch, events, gap
}
func (h *Hub) Unsubscribe(ch chan Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients[ch] {
		delete(h.clients, ch)
		close(ch)
	}
}
func (h *Hub) Cursor() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return fmt.Sprintf("%s:%d", h.epoch, h.next)
}
