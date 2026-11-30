// Package parser reads a WhatsApp (Android, English or Indonesian locale) chat
// export and turns it into structured messages.
package parser

import (
	"bufio"
	"bytes"
	"fmt"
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

// "DD/MM/YY, HH:MM - rest" (English) or "DD/MM/YY HH.MM - rest" (Indonesian)
var headerRe = regexp.MustCompile(`^(\d{2}/\d{2}/\d{2}),? (\d{2})[:.](\d{2}) - (.*)$`)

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
func Parse(r io.Reader, opts Options, fn func(Message) error) error {
	loc := opts.Location
	if loc == nil {
		loc = time.UTC
	}

	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 16*1024*1024)
	sc.Split(scanLF)

	var (
		cur     *Message
		bodyBuf []string
		rawBuf  []string
		seq     int
		lineNo  int
	)

	flush := func() error {
		if cur == nil {
			return nil
		}
		cur.Raw = strings.Join(rawBuf, "\n")
		classify(cur, strings.Join(bodyBuf, "\n"), opts)
		err := fn(*cur)
		cur, bodyBuf, rawBuf = nil, nil, nil
		return err
	}

	for sc.Scan() {
		lineNo++
		line := sc.Text()
		if lineNo == 1 {
			line = strings.TrimPrefix(line, "\ufeff")
		}

		m := headerRe.FindStringSubmatch(line)
		if m == nil {
			if cur == nil {
				return fmt.Errorf("line %d: continuation line before first message", lineNo)
			}
			bodyBuf = append(bodyBuf, normalize(line))
			rawBuf = append(rawBuf, line)
			continue
		}

		if err := flush(); err != nil {
			return err
		}

		stamp := m[1] + " " + m[2] + ":" + m[3]
		ts, err := time.ParseInLocation(timeLayout, stamp, loc)
		if err != nil {
			return fmt.Errorf("line %d: bad timestamp %q: %w", lineNo, stamp, err)
		}

		seq++
		cur = &Message{Seq: seq, SentAt: ts}
		rawBuf = []string{line}

		rest := m[4]
		if sender, body, ok := splitSender(rest); ok {
			cur.Sender = sender
			bodyBuf = []string{normalize(body)}
		} else {
			cur.Type = TypeSystem
			bodyBuf = []string{normalize(rest)}
		}
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return flush()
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
	s = strings.ReplaceAll(s, "\u200e", "")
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
