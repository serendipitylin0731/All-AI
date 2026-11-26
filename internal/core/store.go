package core

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	bolt "go.etcd.io/bbolt"
)

type Store struct {
	db     *bolt.DB
	cipher cipher.AEAD
	Dir    string
}

func OpenStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	keyPath := filepath.Join(dir, "vault.key")
	key, err := os.ReadFile(keyPath)
	if errors.Is(err, os.ErrNotExist) {
		key = make([]byte, 32)
		if _, err = rand.Read(key); err != nil {
			return nil, err
		}
		f, e := os.OpenFile(keyPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			return nil, e
		}
		_, err = f.Write(key)
		closeErr := f.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
	} else if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("invalid vault key: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	db, err := bolt.Open(filepath.Join(dir, "allai.db"), 0600, &bolt.Options{Timeout: time.Second, InitialMmapSize: 8 << 20})
	if err != nil {
		return nil, err
	}
	s := &Store{db: db, cipher: aead, Dir: dir}
	err = db.Update(func(tx *bolt.Tx) error {
		for _, b := range []string{"settings", "devices", "providers", "sites", "chats", "messages", "events", "observed", "groups"} {
			if _, e := tx.CreateBucketIfNotExists([]byte(b)); e != nil {
				return e
			}
		}
		return nil
	})
	if err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}
func (s *Store) Close() error { return s.db.Close() }
func (s *Store) Get(bucket, key string, out any) error {
	return s.db.View(func(tx *bolt.Tx) error {
		v := tx.Bucket([]byte(bucket)).Get([]byte(key))
		if v == nil {
			return os.ErrNotExist
		}
		return json.Unmarshal(v, out)
	})
}
func (s *Store) Put(bucket, key string, value any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return s.db.Update(func(tx *bolt.Tx) error { return tx.Bucket([]byte(bucket)).Put([]byte(key), b) })
}
func (s *Store) Delete(bucket, key string) error {
	return s.db.Update(func(tx *bolt.Tx) error { return tx.Bucket([]byte(bucket)).Delete([]byte(key)) })
}
func (s *Store) List(bucket string, limit int) ([]json.RawMessage, error) {
	result := []json.RawMessage{}
	err := s.db.View(func(tx *bolt.Tx) error {
		c := tx.Bucket([]byte(bucket)).Cursor()
		for k, v := c.First(); k != nil && (limit <= 0 || len(result) < limit); k, v = c.Next() {
			result = append(result, append(json.RawMessage(nil), v...))
		}
		return nil
	})
	return result, err
}
func (s *Store) Seal(text string) (string, error) {
	n := make([]byte, s.cipher.NonceSize())
	if _, e := rand.Read(n); e != nil {
		return "", e
	}
	return hex.EncodeToString(s.cipher.Seal(n, n, []byte(text), nil)), nil
}
func (s *Store) Unseal(text string) (string, error) {
	b, e := hex.DecodeString(text)
	if e != nil {
		return "", e
	}
	n := s.cipher.NonceSize()
	if len(b) < n {
		return "", errors.New("invalid encrypted credential")
	}
	p, e := s.cipher.Open(nil, b[:n], b[n:], nil)
	return string(p), e
}
func newID() string {
	b := make([]byte, 16)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
