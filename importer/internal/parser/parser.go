// Package parser reads a WhatsApp (Android, English or Indonesian locale) chat
// export and turns it into structured messages.
package parser

import (
	"bufio"
	"bytes"
	"io"
	"regexp"
	"strings"
	"time"
)

// Message is a single parsed chat entry.
type Message struct {
	Seq        int
	SentAt     time.Time
	Sender     string // empty for system messages
	Type       string
	Body       string
	Attachment *Attachment
	IsEdited   bool
	IsOmitted  bool
	IsViewOnce bool
	Latitude   *float64
	Longitude  *float64
	Event      string // system messages only
	Actor      string // who performed a system action / deletion
	Raw        string
}

// Attachment is a media file referenced by a message.
type Attachment struct {
	Filename string
	Kind     string
}

// Message types.
const (
	TypeText         = "text"
	TypeImage        = "image"
	TypeSticker      = "sticker"
	TypeVoice        = "voice"
	TypeVideo        = "video"
	TypeVideoNote    = "video_note"
	TypeAudio        = "audio"
	TypeDocument     = "document"
	TypeContact      = "contact"
	TypeLocation     = "location"
	TypeDeleted      = "deleted"
	TypeMediaOmitted = "media_omitted"
	TypeSystem       = "system"
	TypeUnknown      = "unknown"
)

// The header styles WhatsApp writes, depending on the phone's language. One
// export uses one style throughout, so the first line decides it: a line
// inside a message that happens to look like the other style stays text.
var headerStyles = []*regexp.Regexp{
	regexp.MustCompile(`^(\d{2}/\d{2}/\d{2}), (\d{2}):(\d{2}) - (.*)$`), // English: "DD/MM/YY, HH:MM - rest"
	regexp.MustCompile(`^(\d{2}/\d{2}/\d{2}) (\d{2})\.(\d{2}) - (.*)$`), // Indonesian: "DD/MM/YY HH.MM - rest"
}

// lrm is the invisible left-to-right mark some exports put before names,
// attachment files and system lines.
const lrm = "\u200e"

const timeLayout = "02/01/06 15:04"

// Options tweaks how the export is interpreted.
type Options struct {
	// Exporter is the name of the person whose phone produced the export.
	// System lines written as "You ..." ("Anda ...") are attributed to them.
	Exporter string
	// Location is the timezone of the exporting phone; the export writes
	// local wall-clock times without an offset. Defaults to UTC.
	Location *time.Location
}

// Parse reads the whole export and calls fn for every message, in file order.
//
// A message starts at a header line ("date time - Name: text"). A line inside
// a message can look the same, so header-shaped lines that don't fit the chat
// (see findHeaders) stay part of the message they're in.
func Parse(r io.Reader, opts Options, fn func(Message) error) error {
	loc := opts.Location
	if loc == nil {
		loc = time.UTC
	}

	lines, err := readLines(r)
	if err != nil || len(lines) == 0 {
		return err
	}
	lines[0] = strings.TrimPrefix(lines[0], "\ufeff")

	heads, err := findHeaders(lines, loc)
	if err != nil {
		return err
	}

	for n, h := range heads {
		end := len(lines)
		if n+1 < len(heads) {
			end = heads[n+1].line
		}
		m := Message{Seq: n + 1, SentAt: h.at, Raw: strings.Join(lines[h.line:end], "\n")}
		first := h.rest
		if h.hasSender {
			m.Sender, first = h.sender, h.body
		} else {
			m.Type = TypeSystem
		}
		body := []string{normalize(first)}
		for _, l := range lines[h.line+1 : end] {
			body = append(body, normalize(l))
		}
		classify(&m, strings.Join(body, "\n"), opts)
		if err := fn(m); err != nil {
			return err
		}
	}
	return nil
}

// readLines reads the export, split on '\n' only.
func readLines(r io.Reader) ([]string, error) {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 16*1024*1024)
	sc.Split(scanLF)
	var lines []string
	for sc.Scan() {
		lines = append(lines, sc.Text())
	}
	return lines, sc.Err()
}

// splitSender separates "Name: body". System lines are recognised first so a
// colon inside them is never mistaken for a sender separator.
func splitSender(rest string) (sender, body string, ok bool) {
	if isSystemLine(rest) {
		return "", "", false
	}
	if i := strings.Index(rest, ": "); i > 0 {
		return rest[:i], rest[i+2:], true
	}
	// Empty-body messages may be exported as "Name:" with no trailing space.
	if strings.HasSuffix(rest, ":") && !strings.Contains(rest[:len(rest)-1], ":") {
		return rest[:len(rest)-1], "", true
	}
	return "", "", false
}

// normalize turns stray carriage returns (used as in-message line breaks in
// some exports) into regular newlines, drops narrow no-break spaces, and
// removes the invisible left-to-right marks some exports put before
// attachment names and system lines.
func normalize(s string) string {
	s = strings.ReplaceAll(s, "\r", "\n")
	s = strings.ReplaceAll(s, lrm, "")
	return strings.ReplaceAll(s, "\u202f", " ")
}

// scanLF splits on '\n' only, so carriage returns inside a message survive.
func scanLF(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	if i := bytes.IndexByte(data, '\n'); i >= 0 {
		return i + 1, data[:i], nil
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}
