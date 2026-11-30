package main

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Running in the background with systemd, so the archive starts with the
// device.

const (
	unitFile = "/etc/systemd/system/" + appName + ".service"
	binPath  = "/usr/local/bin/" + appName
)

func hasSystemd() bool {
	_, err := os.Stat("/run/systemd/system")
	_, err2 := exec.LookPath("systemctl")
	return err == nil && err2 == nil
}

func serviceInstalled() bool {
	_, err := os.Stat(unitFile)
	return err == nil
}

func serviceActive() bool {
	return hasSystemd() && exec.Command("systemctl", "is-active", "--quiet", appName).Run() == nil
}

func attached(cmd *exec.Cmd) *exec.Cmd {
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	return cmd
}

// asRoot runs this program with args as root, through sudo when needed
// (sudo asks for the password itself).
func asRoot(args ...string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if os.Geteuid() == 0 {
		return attached(exec.Command(exe, args...)).Run()
	}
	if _, err := exec.LookPath("sudo"); err != nil {
		return fmt.Errorf("perlu akses root: jalankan `sudo %s %s`", exe, strings.Join(args, " "))
	}
	note("Butuh akses root, sudo akan meminta password akunmu.")
	return attached(exec.Command("sudo", append([]string{exe}, args...)...)).Run()
}

func systemctl(args ...string) error {
	if os.Geteuid() == 0 {
		return exec.Command("systemctl", args...).Run()
	}
	return attached(exec.Command("sudo", append([]string{"systemctl"}, args...)...)).Run()
}

// restartIfRunning applies a changed config or chat to the running service.
func restartIfRunning() {
	if !serviceActive() {
		return
	}
	if err := systemctl("restart", appName); err != nil {
		warn("Service belum dimulai ulang: jalankan `sudo systemctl restart %s`", appName)
		return
	}
	ok("Service dimulai ulang dengan data terbaru")
}

// installService copies this binary to /usr/local/bin and runs it from
// systemd as the owner of the data folder. Needs root; safe to repeat
// (that's also how to upgrade: run the new binary's `service install`).
func installService(dir string) error {
	if os.Geteuid() != 0 {
		return errors.New("perlu root: jalankan dengan sudo")
	}
	if !hasSystemd() {
		return errors.New("systemd tidak ditemukan di perangkat ini")
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return err
	}
	cfg, err := loadConfig(dir)
	if err != nil {
		return err
	}
	if cfg == nil {
		return fmt.Errorf("%s belum dipersiapkan: jalankan `%s` dulu", dir, appName)
	}
	st, err := os.Stat(dir)
	if err != nil {
		return err
	}
	owner := "root"
	if sys, ok := st.Sys().(*syscall.Stat_t); ok {
		if u, err := user.LookupId(strconv.Itoa(int(sys.Uid))); err == nil {
			owner = u.Username
		}
	}

	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return err
	}
	if exe != binPath {
		if err := copyExecutable(exe, binPath); err != nil {
			return fmt.Errorf("salin ke %s: %w", binPath, err)
		}
	}

	unit := unitText(owner, binPath, dir)
	if err := os.WriteFile(unitFile, []byte(unit), 0o644); err != nil {
		return err
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", appName}, {"restart", appName}} {
		if out, err := exec.Command("systemctl", args...).CombinedOutput(); err != nil {
			return fmt.Errorf("systemctl %s: %v %s", strings.Join(args, " "), err, out)
		}
	}
	time.Sleep(1500 * time.Millisecond)
	if !serviceActive() {
		warn("Service gagal jalan. Lihat sebabnya: journalctl -u %s -n 30", appName)
		return errors.New("service tidak aktif")
	}
	ok("Berjalan di latar belakang dan otomatis menyala bersama perangkat (user %s)", owner)
	printURLs(cfg.Addr)
	fmt.Println()
	note("Perintah berguna: %s status · journalctl -u %s -f", appName, appName)
	return nil
}

// unitText is the systemd unit running the archive from dir as owner.
func unitText(owner, bin, dir string) string {
	return fmt.Sprintf(`# Made by %[1]s service install; changes are overwritten on the next one.
[Unit]
Description=Kenangly · arsip chat WhatsApp
Wants=network-online.target
After=network-online.target

[Service]
User=%[2]s
ExecStart=%[3]s serve --data %[4]s
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=%[4]s

[Install]
WantedBy=multi-user.target
`, appName, owner, unitQuote(bin), unitQuote(dir))
}

func uninstallService() error {
	if os.Geteuid() != 0 {
		return errors.New("perlu root: jalankan dengan sudo")
	}
	if !serviceInstalled() {
		return errors.New("service belum terpasang")
	}
	exec.Command("systemctl", "disable", "--now", appName).Run()
	if err := os.Remove(unitFile); err != nil {
		return err
	}
	exec.Command("systemctl", "daemon-reload").Run()
	ok("Service dihapus. Data dan %s tetap ada; hapus manual kalau tidak dipakai lagi.", binPath)
	return nil
}

func copyExecutable(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dst), "."+appName+"-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, in); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o755); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), dst) // safe while the old one is running
}

// unitQuote quotes a path for a systemd unit line.
func unitQuote(s string) string {
	s = strings.ReplaceAll(s, "%", "%%")
	if !strings.ContainsAny(s, " \t\"'\\") {
		return s
	}
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// printURLs lists the addresses to open, for where the archive listens.
func printURLs(addr string) {
	host, port := splitAddr(addr)
	fmt.Println()
	tailscale := false
	if _, err := exec.LookPath("tailscale"); err == nil {
		tailscale = true
	}
	switch ip := net.ParseIP(host); {
	case host == "" || ip != nil && ip.IsUnspecified():
		fmt.Printf("  %s\n", bold("Buka dari HP atau laptop di jaringan yang sama:"))
		urls := lanURLs(port)
		if len(urls) == 0 {
			urls = []string{fmt.Sprintf("http://localhost:%d", port)}
		}
		for _, u := range urls {
			fmt.Printf("    %s\n", green(u))
		}
		if tailscale {
			note("Dari luar rumah (https, bisa dipasang sebagai aplikasi): sudo tailscale serve --bg %d", port)
		}
	case ip != nil && ip.IsLoopback():
		fmt.Printf("  %s\n", bold("Hanya bisa dibuka dari perangkat ini:"))
		fmt.Printf("    %s\n", green("http://"+joinAddr(host, port)))
		if tailscale {
			note("Supaya bisa dibuka dari HP (https): sudo tailscale serve --bg %d", port)
		} else {
			note("Teruskan lewat reverse proxy, atau pilih \"Semua jaringan\" dengan `%s address`", appName)
		}
	default:
		fmt.Printf("  %s\n", bold("Buka dari:"))
		fmt.Printf("    %s\n", green("http://"+joinAddr(host, port)))
	}
}

func lanURLs(port int) []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var out []string
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 ||
			strings.HasPrefix(ifc.Name, "docker") || strings.HasPrefix(ifc.Name, "veth") || strings.HasPrefix(ifc.Name, "br-") {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil {
				out = append(out, fmt.Sprintf("http://%s:%d", ipn.IP, port))
			}
		}
	}
	return out
}
