package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"time"

	"github.com/irsyadulibad/kenangly/api/internal/archive"
)

// shareServer lets phones on the same WiFi open the archive (PIN required).
type shareServer struct {
	port int
	srv  *http.Server
}

func (d *desktop) startShare(port int) error {
	addr := archive.JoinAddr("", port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		if why := archive.CheckAddr(addr); why != "" {
			return errors.New(why)
		}
		return err
	}
	s := &shareServer{port: port, srv: &http.Server{Handler: d.netHandler(), ReadHeaderTimeout: 10 * time.Second}}
	go func() {
		if err := s.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("share: %v", err)
		}
	}()
	d.mu.Lock()
	d.share = s
	d.mu.Unlock()
	return nil
}

func (d *desktop) stopShare() {
	d.mu.Lock()
	s := d.share
	d.share = nil
	d.mu.Unlock()
	if s == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	s.srv.Shutdown(ctx)
}
