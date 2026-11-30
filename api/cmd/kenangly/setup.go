package main

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/irsyadulibad/personal-chat/api/internal/server"
	"github.com/irsyadulibad/personal-chat/importer/chatimport"
)

var zones = []struct{ label, tz string }{
	{"WIB  (Asia/Jakarta)", "Asia/Jakarta"},
	{"WITA (Asia/Makassar)", "Asia/Makassar"},
	{"WIT  (Asia/Jayapura)", "Asia/Jayapura"},
}

// setup asks everything the first run needs and saves the config.
func setup(ctx context.Context, dir string) (*Config, error) {
	if !interactive() {
		return nil, errNoTTY
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	prev, _ := loadConfig(dir)
	cfg := &Config{Addr: joinAddr("", defaultPort), SourceTZ: defaultSourceTZ}
	if prev != nil {
		c := *prev
		cfg = &c
	}

	fmt.Printf("\n%s %s\n", bold("Kenangly"), dim("· persiapan"))
	note("Data disimpan di %s", dir)

	step(1, 3, "Chat")
	redo := true
	if prev != nil {
		var err error
		if redo, err = confirm("Chat sudah ada. Impor ulang dari ekspor baru?", false); err != nil {
			return nil, err
		}
	}
	if redo {
		note("Di HP: buka chat → ⋮ → Lainnya → Ekspor chat → Sertakan media.")
		note("Salin hasilnya ke perangkat ini, lalu masukkan lokasinya. Bisa berupa:")
		note("  • file .zip hasil ekspor          • file .txt saja (tanpa media)")
		note("  • folder berisi .txt dan medianya • chat.db yang sudah jadi")
		for {
			in, err := ask("Lokasi ekspor", "")
			if err != nil {
				return nil, err
			}
			if in == "" {
				continue
			}
			src, err := resolveSource(in)
			if err == nil {
				err = loadChat(ctx, dir, cfg, src, true)
			}
			if err != nil {
				warn("%v", err)
				continue
			}
			break
		}
	}

	step(2, 3, "Kunci PIN")
	if err := setupPIN(cfg); err != nil {
		return nil, err
	}

	step(3, 3, "Alamat")
	current := ""
	if prev != nil {
		current = prev.Addr
	}
	if err := askAddress(cfg, current); err != nil {
		return nil, err
	}

	if err := saveConfig(dir, cfg); err != nil {
		return nil, err
	}
	ok("Pengaturan tersimpan")
	return cfg, nil
}

// addrFree tries to listen on addr. inUse tells a busy port apart from an
// address this device doesn't have.
func addrFree(addr string) (free, inUse bool) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return false, isAddrInUse(err)
	}
	ln.Close()
	return true, false
}

// checkAddr says why addr can't be used, or "" when it can. current is the
// running service's address, which is of course busy.
func checkAddr(addr, current string) string {
	if addr == current && serviceActive() {
		return ""
	}
	free, inUse := addrFree(addr)
	switch {
	case free:
		return ""
	case inUse:
		_, p := splitAddr(addr)
		return fmt.Sprintf("Port %d sedang dipakai program lain", p)
	}
	h, _ := splitAddr(addr)
	return fmt.Sprintf("Alamat %s bukan milik perangkat ini", h)
}

// hostIsLocal: the address belongs to one of this device's interfaces.
func hostIsLocal(host string) bool {
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsUnspecified() {
		return true
	}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.Equal(ip) {
			return true
		}
	}
	return false
}

// askAddress asks where the archive listens: every network, this device
// only (behind tailscale serve or a reverse proxy), or one address.
func askAddress(cfg *Config, current string) error {
	host := cfg.host()
	def := 0
	switch {
	case isLoopback(host):
		def = 1
	case host != "":
		def = 2
	}
	for {
		i, err := choose("Dari mana arsip bisa dibuka?", []string{
			"Semua jaringan " + dim("(HP & laptop di WiFi yang sama)"),
			"Hanya perangkat ini " + dim("(127.0.0.1, lewat tailscale serve / reverse proxy)"),
			"Alamat IP tertentu…",
		}, def)
		if err != nil {
			return err
		}
		switch i {
		case 0:
			host = ""
		case 1:
			host = "127.0.0.1"
		case 2:
			ipDef := host
			if isLoopback(ipDef) {
				ipDef = ""
			}
			in, err := ask("Alamat IP", ipDef)
			if err != nil {
				return err
			}
			ip, err := normalizeHost(in)
			if err != nil || ip == "" {
				warn("Masukkan alamat IP perangkat ini, contoh 192.168.1.20")
				def = 2
				continue
			}
			if !hostIsLocal(ip) {
				warn("Alamat %s bukan milik perangkat ini", ip)
				def = 2
				continue
			}
			host = ip
		}
		s, err := ask("Port", strconv.Itoa(cfg.port()))
		if err != nil {
			return err
		}
		p, err := strconv.Atoi(s)
		if err != nil || p < 1 || p > 65535 {
			warn("Port harus angka 1–65535")
			def = i
			continue
		}
		addr := joinAddr(host, p)
		if why := checkAddr(addr, current); why != "" {
			warn("%s", why)
			def = i
			continue
		}
		cfg.Addr = addr
		return nil
	}
}

// setupPIN asks for a new PIN, or whether to change the current one.
func setupPIN(cfg *Config) error {
	if cfg.PIN != nil {
		change, err := confirm("PIN sudah terpasang. Ganti atau hapus?", false)
		if err != nil || !change {
			return err
		}
		return askNewPIN(cfg, true)
	}
	note("Disarankan, apalagi kalau arsip bisa dibuka dari luar rumah.")
	on, err := confirm("Kunci dengan PIN?", true)
	if err != nil || !on {
		return err
	}
	return askNewPIN(cfg, false)
}

func askNewPIN(cfg *Config, canRemove bool) error {
	label := "PIN baru (4–64 karakter; angka saja = tombol angka)"
	if canRemove {
		note("Kosongkan untuk menghapus PIN.")
	}
	for {
		p1, err := askSecret(label)
		if err != nil {
			return err
		}
		if p1 == "" && canRemove {
			cfg.PIN = nil
			ok("PIN dihapus")
			return nil
		}
		if err := server.ValidPIN(p1); err != nil {
			warn("PIN harus 4–64 karakter")
			continue
		}
		p2, err := askSecret("Ulangi PIN")
		if err != nil {
			return err
		}
		if p1 != p2 {
			warn("PIN tidak sama, coba lagi")
			continue
		}
		h, err := server.HashPIN(p1)
		if err != nil {
			return err
		}
		cfg.PIN = &h
		if cfg.LockAfter == "" {
			cfg.LockAfter = "30m"
		}
		ok("PIN terpasang · terkunci lagi setelah %s tidak dipakai", humanDuration(cfg.lockAfter()))
		return nil
	}
}

// loadChat brings the chat from src into dir and updates cfg. With askMeta,
// who exported the chat and from which timezone are asked; otherwise cfg's
// values are kept.
func loadChat(ctx context.Context, dir string, cfg *Config, src source, askMeta bool) error {
	db := dbPath(dir)
	if src.kind == "db" {
		start := time.Now()
		n, err := copyDB(src.path, db)
		if err != nil {
			return err
		}
		ok("%s pesan disalin (%s)", num(n), since(start))
		if askMeta {
			for {
				m, err := ask("Folder media (kosongkan kalau tidak ada)", cfg.Media)
				if err != nil {
					return err
				}
				if m == "" {
					cfg.Media = ""
					break
				}
				m = expandPath(m)
				if st, err := os.Stat(m); err != nil || !st.IsDir() {
					warn("%s bukan folder", m)
					continue
				}
				cfg.Media = m
				break
			}
		}
		return linkMedia(ctx, db, cfg)
	}

	senders, err := exportSenders(src)
	if err != nil {
		return err
	}
	if len(senders) == 0 {
		return errors.New("isi file tidak dikenali sebagai ekspor chat WhatsApp")
	}
	total := 0
	for _, s := range senders {
		total += s.N
	}
	ok("Ekspor terbaca: %s pesan dari %d orang", num(total), len(senders))

	if askMeta || cfg.Exporter == "" {
		if err := askExportMeta(cfg, senders, askMeta); err != nil {
			return err
		}
	}
	loc, err := time.LoadLocation(cfg.SourceTZ)
	if err != nil {
		return fmt.Errorf("zona waktu %q: %w", cfg.SourceTZ, err)
	}

	txt := src.txt
	switch src.kind {
	case "zip":
		dest := mediaDir(dir)
		start := time.Now()
		bar := newProgressBar("Membuka zip")
		n, err := extractZip(src.path, dest, bar.update)
		bar.done()
		if err != nil {
			return err
		}
		ok("Zip dibuka: %s file baru (%s)", num(n), since(start))
		txt = filepath.Join(dest, src.txt)
		cfg.Media = dest
	case "dir", "txt":
		if src.media != "" {
			cfg.Media = src.media
		}
	}

	progress("Mengimpor pesan…")
	start := time.Now()
	res, err := chatimport.Import(ctx, txt, db, chatimport.Options{Exporter: cfg.Exporter, Location: loc})
	endProgress()
	if err != nil {
		return err
	}
	ok("%s pesan diimpor (%s)", num(res.Total), since(start))
	return linkMedia(ctx, db, cfg)
}

func exportSenders(src source) ([]chatimport.Count, error) {
	if src.kind != "zip" {
		f, err := os.Open(src.txt)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return chatimport.Senders(f)
	}
	z, err := zip.OpenReader(src.path)
	if err != nil {
		return nil, err
	}
	defer z.Close()
	var r io.ReadCloser
	for _, f := range z.File {
		if f.Name == src.txt {
			if r, err = f.Open(); err != nil {
				return nil, err
			}
			break
		}
	}
	if r == nil {
		return nil, fmt.Errorf("%s tidak ada di zip", src.txt)
	}
	defer r.Close()
	return chatimport.Senders(r)
}

// askExportMeta picks the exporter (whose phone the export came from) and
// that phone's timezone. Without a terminal it takes the defaults.
func askExportMeta(cfg *Config, senders []chatimport.Count, interactiveOK bool) error {
	def := 0
	for i, s := range senders {
		if s.Name == cfg.Exporter {
			def = i
		}
	}
	if !interactiveOK || !interactive() {
		cfg.Exporter = senders[def].Name
		return nil
	}
	opts := make([]string, 0, min(len(senders), 9))
	for _, s := range senders[:min(len(senders), 9)] {
		opts = append(opts, fmt.Sprintf("%s %s", s.Name, dim("("+num(s.N)+" pesan)")))
	}
	i, err := choose("Siapa yang mengekspor chat ini (pemilik HP-nya)?", opts, def)
	if err != nil {
		return err
	}
	cfg.Exporter = senders[i].Name

	meDef := i
	for j, s := range senders[:len(opts)] {
		if s.Name == cfg.Me {
			meDef = j
		}
	}
	j, err := choose("Kamu yang mana? (pesanmu tampil di kanan)", opts, meDef)
	if err != nil {
		return err
	}
	cfg.Me = senders[j].Name

	labels := make([]string, 0, len(zones)+1)
	tzDef := len(zones)
	for i, z := range zones {
		labels = append(labels, z.label)
		if z.tz == cfg.SourceTZ {
			tzDef = i
		}
	}
	labels = append(labels, "Lainnya…")
	if tzDef == len(zones) && cfg.SourceTZ != "" {
		labels[len(zones)] = "Lainnya… " + dim("("+cfg.SourceTZ+")")
	}
	i, err = choose("Zona waktu HP itu saat mengekspor?", labels, tzDef)
	if err != nil {
		return err
	}
	if i < len(zones) {
		cfg.SourceTZ = zones[i].tz
		return nil
	}
	for {
		tz, err := ask("Nama zona waktu (contoh Asia/Singapore)", cfg.SourceTZ)
		if err != nil {
			return err
		}
		if _, err := time.LoadLocation(tz); err != nil || tz == "" {
			warn("Zona waktu %q tidak dikenal", tz)
			continue
		}
		cfg.SourceTZ = tz
		return nil
	}
}

func linkMedia(ctx context.Context, db string, cfg *Config) error {
	if cfg.Media == "" {
		note("Tanpa media: foto, video dan voice note tidak akan tampil")
		return nil
	}
	progress("Menautkan media…")
	start := time.Now()
	res, err := chatimport.LinkMedia(ctx, db, cfg.Media, false)
	endProgress()
	if err != nil {
		return err
	}
	ok("%s file media tertaut (%s)", num(res.Linked), since(start))
	if res.Missing > 0 {
		note("%s lampiran tidak ada filenya di %s", num(res.Missing), cfg.Media)
	}
	return nil
}

// humanDuration: "30 menit", "1 jam 30 menit".
func humanDuration(d time.Duration) string {
	if d <= 0 {
		d = 30 * time.Minute
	}
	h, m := int(d.Hours()), int(d.Minutes())%60
	switch {
	case h == 0:
		return fmt.Sprintf("%d menit", max(m, 1))
	case m == 0:
		return fmt.Sprintf("%d jam", h)
	}
	return fmt.Sprintf("%d jam %d menit", h, m)
}

func since(t time.Time) string {
	d := time.Since(t)
	if d < time.Second {
		return fmt.Sprintf("%d md", d.Milliseconds())
	}
	return fmt.Sprintf("%.1f dtk", d.Seconds())
}
