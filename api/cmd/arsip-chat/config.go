package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/server"
)

// Config is what setup decides, kept in <data>/config.json (mode 0600).
type Config struct {
	Addr      string          `json:"addr"`
	Media     string          `json:"media,omitempty"`    // absolute media root
	Exporter  string          `json:"exporter,omitempty"` // whose phone exported the chat
	SourceTZ  string          `json:"sourceTz,omitempty"` // that phone's timezone
	PIN       *server.PINHash `json:"pin,omitempty"`
	LockAfter string          `json:"lockAfter,omitempty"` // e.g. "30m"
}

const (
	defaultPort     = 8080
	defaultSourceTZ = "Asia/Makassar"
	appName         = "arsip-chat"
)

// defaultDataDir: /var/lib/arsip-chat for root, else the user's data folder.
func defaultDataDir() string {
	if v := os.Getenv("CHAT_DATA_DIR"); v != "" {
		return v
	}
	if os.Geteuid() == 0 {
		return "/var/lib/" + appName
	}
	if v := os.Getenv("XDG_DATA_HOME"); v != "" {
		return filepath.Join(v, appName)
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".local", "share", appName)
	}
	return appName + "-data"
}

func configPath(dir string) string { return filepath.Join(dir, "config.json") }
func dbPath(dir string) string     { return filepath.Join(dir, "chat.db") }
func mediaDir(dir string) string   { return filepath.Join(dir, "media") }

// loadConfig returns nil, nil when setup hasn't run yet.
func loadConfig(dir string) (*Config, error) {
	b, err := os.ReadFile(configPath(dir))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var c Config
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, fmt.Errorf("%s: %w", configPath(dir), err)
	}
	if _, err := os.Stat(dbPath(dir)); err != nil {
		return nil, nil // config without a chat: setup didn't finish
	}
	return &c, nil
}

func saveConfig(dir string, c *Config) error {
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".config-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(append(b, '\n')); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), configPath(dir))
}

func (c *Config) lockAfter() time.Duration {
	d, _ := time.ParseDuration(c.LockAfter)
	return d // <= 0 means the server's default
}

func (c *Config) port() int {
	_, p, err := net.SplitHostPort(c.Addr)
	if err != nil {
		return defaultPort
	}
	n, err := strconv.Atoi(p)
	if err != nil {
		return defaultPort
	}
	return n
}
