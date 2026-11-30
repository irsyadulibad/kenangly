package archive

import (
	"fmt"
	"net"
	"strings"
)

// AddrFree tries to listen on addr. inUse tells a busy port apart from an
// address this device doesn't have.
func AddrFree(addr string) (free, inUse bool) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return false, isAddrInUse(err)
	}
	ln.Close()
	return true, false
}

// CheckAddr says why addr can't be listened on, or "" when it can.
func CheckAddr(addr string) string {
	free, inUse := AddrFree(addr)
	switch {
	case free:
		return ""
	case inUse:
		_, p := SplitAddr(addr)
		return fmt.Sprintf("Port %d sedang dipakai program lain", p)
	}
	h, _ := SplitAddr(addr)
	return fmt.Sprintf("Alamat %s bukan milik perangkat ini", h)
}

// HostIsLocal: the address belongs to one of this device's interfaces.
func HostIsLocal(host string) bool {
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

// LANURLs are the http addresses other devices can try for a server on
// every network at port.
func LANURLs(port int) []string {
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
