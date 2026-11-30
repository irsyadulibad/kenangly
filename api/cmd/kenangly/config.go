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
	"strings"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/server"
)

// Config is what setup decides, kept in <data>/config.json (mode 0600).
type Config struct {
	Addr      string          `json:"addr"`
	Media     string          `json:"media,omitempty"`    // absolute media root
	Exporter  string          `json:"exporter,omitempty"` // whose phone exported the chat
	Me        string          `json:"me,omitempty"`       // whose messages go on the right
	SourceTZ  string          `json:"sourceTz,omitempty"` // that phone's timezone
	PIN       *server.PINHash `json:"pin,omitempty"`
	LockAfter string          `json:"lockAfter,omitempty"` // e.g. "30m"
}

const (
	defaultPort     = 8080
	defaultSourceTZ = "Asia/Makassar"
	appName         = "kenangly"
)

// defaultDataDir: /var/lib/kenangly for root, else the user's data folder.
func defaultDataDir() string {
	if v := os.Getenv("CHAT_DATA_DIR"); v != "" {
		return v
	}
	if d := platformDataDir(); d != "" {
		return d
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

func (c *Config) port() int    { _, p := splitAddr(c.Addr); return p }
func (c *Config) host() string { h, _ := splitAddr(c.Addr); return h }

// splitAddr: ":8080" → "", 8080 (all networks); "127.0.0.1:9000" → …
func splitAddr(addr string) (string, int) {
	h, p, err := net.SplitHostPort(addr)
	if err != nil {
		return "", defaultPort
	}
	n, err := strconv.Atoi(p)
	if err != nil {
		return h, defaultPort
	}
	return h, n
}

func joinAddr(host string, port int) string { return net.JoinHostPort(host, strconv.Itoa(port)) }

// normalizeHost: "" for every network ("0.0.0.0", "::", "*", "semua"),
// "localhost" as 127.0.0.1, else an IP address.
func normalizeHost(h string) (string, error) {
	h = strings.TrimSpace(strings.Trim(h, "[]"))
	switch strings.ToLower(h) {
	case "", "0.0.0.0", "::", "*", "all", "semua":
		return "", nil
	case "localhost":
		return "127.0.0.1", nil
	}
	if net.ParseIP(h) == nil {
		return "", fmt.Errorf("%q bukan alamat IP", h)
	}
	return h, nil
}

// describeAddr: "semua jaringan · port 8080", "hanya perangkat ini
// (127.0.0.1) · port 9000", "192.168.1.20 · port 8080".
func describeAddr(addr string) string {
	host, port := splitAddr(addr)
	where := host
	switch {
	case host == "":
		where = "semua jaringan"
	case isLoopback(host):
		where = "hanya perangkat ini (" + host + ")"
	}
	return fmt.Sprintf("%s · port %d", where, port)
}

func isLoopback(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
