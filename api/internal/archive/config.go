// Package archive is a Kenangly install on disk: its config, the chat it
// holds, and bringing a WhatsApp export into it. Shared by the CLI and the
// desktop app.
package archive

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

	"github.com/irsyadulibad/kenangly/api/internal/server"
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
	Share     bool            `json:"share,omitempty"`     // desktop: phones may open it at Addr's port
}

const (
	DefaultPort     = 8080
	DefaultSourceTZ = "Asia/Makassar"
	AppName         = "kenangly"
)

// DefaultDataDir: /var/lib/kenangly for root, else the user's data folder.
func DefaultDataDir() string {
	if v := os.Getenv("CHAT_DATA_DIR"); v != "" {
		return v
	}
	if d := platformDataDir(); d != "" {
		return d
	}
	if os.Geteuid() == 0 {
		return "/var/lib/" + AppName
	}
	if v := os.Getenv("XDG_DATA_HOME"); v != "" {
		return filepath.Join(v, AppName)
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".local", "share", AppName)
	}
	return AppName + "-data"
}

// ConfigPath, DBPath and MediaDir are where things live in a data folder.
func ConfigPath(dir string) string { return filepath.Join(dir, "config.json") }
func DBPath(dir string) string     { return filepath.Join(dir, "chat.db") }
func MediaDir(dir string) string   { return filepath.Join(dir, "media") }

// LoadConfig returns nil, nil when setup hasn't run yet.
func LoadConfig(dir string) (*Config, error) {
	b, err := os.ReadFile(ConfigPath(dir))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var c Config
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, fmt.Errorf("%s: %w", ConfigPath(dir), err)
	}
	if _, err := os.Stat(DBPath(dir)); err != nil {
		return nil, nil // config without a chat: setup didn't finish
	}
	return &c, nil
}

// SaveConfig writes the config atomically, readable by its owner only.
func SaveConfig(dir string, c *Config) error {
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
	return os.Rename(tmp.Name(), ConfigPath(dir))
}

// LockAfterDuration is LockAfter parsed; <= 0 means the server's default.
func (c *Config) LockAfterDuration() time.Duration {
	d, _ := time.ParseDuration(c.LockAfter)
	return d
}

// Port and Host split Addr.
func (c *Config) Port() int    { _, p := SplitAddr(c.Addr); return p }
func (c *Config) Host() string { h, _ := SplitAddr(c.Addr); return h }

// SplitAddr: ":8080" → "", 8080 (all networks); "127.0.0.1:9000" → …
func SplitAddr(addr string) (string, int) {
	h, p, err := net.SplitHostPort(addr)
	if err != nil {
		return "", DefaultPort
	}
	n, err := strconv.Atoi(p)
	if err != nil {
		return h, DefaultPort
	}
	return h, n
}

// JoinAddr: "" and 8080 → ":8080".
func JoinAddr(host string, port int) string { return net.JoinHostPort(host, strconv.Itoa(port)) }

// NormalizeHost: "" for every network ("0.0.0.0", "::", "*", "semua"),
// "localhost" as 127.0.0.1, else an IP address.
func NormalizeHost(h string) (string, error) {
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

// DescribeAddr: "semua jaringan · port 8080", "hanya perangkat ini
// (127.0.0.1) · port 9000", "192.168.1.20 · port 8080".
func DescribeAddr(addr string) string {
	host, port := SplitAddr(addr)
	where := host
	switch {
	case host == "":
		where = "semua jaringan"
	case IsLoopback(host):
		where = "hanya perangkat ini (" + host + ")"
	}
	return fmt.Sprintf("%s · port %d", where, port)
}

// IsLoopback: 127.0.0.1, ::1.
func IsLoopback(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
