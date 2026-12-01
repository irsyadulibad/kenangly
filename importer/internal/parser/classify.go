package parser

import (
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Fixed strings WhatsApp writes, in English and Indonesian exports.
var (
	editedTags     = []string{"<This message was edited>", "<Pesan ini diedit>"}
	mediaOmitted   = []string{"<Media omitted>", "<Media tidak disertakan>"}
	deletedBodies  = []string{"You deleted this message", "This message was deleted", "Anda menghapus pesan ini", "Pesan ini dihapus"}
	exporterActors = []string{"You", "Anda"}
)

var (
	attachmentRe = regexp.MustCompile(`^(.+?) \(file (?:attached|terlampir)\)$`)
	locationRe   = regexp.MustCompile(`^location: https://maps\.google\.com/\?q=(-?[0-9.]+),(-?[0-9.]+)`)
	viewOnceRe   = regexp.MustCompile(`^<View once (\w+) message omitted>$`)
)

// systemMatcher recognises one kind of sender-less system line.
type systemMatcher struct {
	re    *regexp.Regexp
	event string
	// actorGroup is the regexp group holding the actor's name; 0 means the
	// actor is the exporter ("You ..."), -1 means no actor.
	actorGroup int
}

var systemMatchers = []systemMatcher{
	{regexp.MustCompile(`^You blocked this person\.`), "blocked", 0},
	{regexp.MustCompile(`^You unblocked this person\.`), "unblocked", 0},
	{regexp.MustCompile(`^([^:]+) pinned a message$`), "pinned", 1},
	{regexp.MustCompile(`^Your security code with (.+) changed\.`), "security_code_changed", -1},
	{regexp.MustCompile(`^Only messages that mention .*@AI`), "meta_ai_notice", -1},

	{regexp.MustCompile(`^Anda memblokir kontak ini\.`), "blocked", 0},
	{regexp.MustCompile(`^Anda membuka blokir kontak ini\.`), "unblocked", 0},
	{regexp.MustCompile(`^([^:]+) menyematkan pesan$`), "pinned", 1},
	{regexp.MustCompile(`^Kode keamanan Anda dengan (.+) telah berubah\.`), "security_code_changed", -1},
}

func isSystemLine(s string) bool {
	for _, sm := range systemMatchers {
		if sm.re.MatchString(s) {
			return true
		}
	}
	return false
}

// classify fills Type and the related fields based on the message body.
func classify(m *Message, body string, opts Options) {
	if m.Type == TypeSystem {
		classifySystem(m, body, opts)
		return
	}

	for _, tag := range editedTags {
		if strings.HasSuffix(body, tag) {
			m.IsEdited = true
			body = strings.TrimRight(strings.TrimSuffix(body, tag), " ")
			break
		}
	}

	first, caption, _ := strings.Cut(body, "\n")

	switch {
	case body == "":
		m.Type = TypeUnknown

	case slices.Contains(deletedBodies, body):
		m.Type = TypeDeleted
		m.Actor = m.Sender

	// Omitted media may carry a caption on the following lines.
	case slices.Contains(mediaOmitted, first):
		m.Type = TypeMediaOmitted
		m.IsOmitted = true
		m.Body = caption
		return

	case first == "<Video note omitted>":
		m.Type = TypeVideoNote
		m.IsOmitted = true
		m.Body = caption
		return

	case viewOnceRe.MatchString(first):
		m.Type = viewOnceType(viewOnceRe.FindStringSubmatch(first)[1])
		m.IsOmitted = true
		m.IsViewOnce = true
		m.Body = caption
		return

	case locationRe.MatchString(body):
		g := locationRe.FindStringSubmatch(body)
		lat, err1 := strconv.ParseFloat(g[1], 64)
		lng, err2 := strconv.ParseFloat(g[2], 64)
		m.Type = TypeLocation
		if err1 == nil && err2 == nil {
			m.Latitude, m.Longitude = &lat, &lng
		}
		m.Body = body
		return

	case attachmentRe.MatchString(first):
		name := attachmentRe.FindStringSubmatch(first)[1]
		kind := attachmentKind(name)
		m.Type = kind
		m.Attachment = &Attachment{Filename: name, Kind: kind}
		m.Body = caption
		return

	default:
		m.Type = TypeText
		m.Body = body
		return
	}
	m.Body = ""
}

func classifySystem(m *Message, body string, opts Options) {
	m.Body = body
	m.Event = "unknown"
	for _, sm := range systemMatchers {
		g := sm.re.FindStringSubmatch(body)
		if g == nil {
			continue
		}
		m.Event = sm.event
		switch {
		case sm.actorGroup == 0:
			m.Actor = opts.Exporter
		case sm.actorGroup > 0:
			m.Actor = g[sm.actorGroup]
			if slices.Contains(exporterActors, m.Actor) {
				m.Actor = opts.Exporter
			}
		}
		return
	}
}

func viewOnceType(kind string) string {
	switch kind {
	case "photo":
		return TypeImage
	case "video":
		return TypeVideo
	case "voice":
		return TypeVoice
	}
	return TypeUnknown
}

// attachmentKind guesses the media kind from WhatsApp's filename prefix,
// falling back to the file extension.
func attachmentKind(name string) string {
	switch {
	case strings.HasPrefix(name, "STK-"):
		return TypeSticker
	case strings.HasPrefix(name, "IMG-"):
		return TypeImage
	case strings.HasPrefix(name, "PTT-"):
		return TypeVoice
	case strings.HasPrefix(name, "VID-"):
		return TypeVideo
	case strings.HasPrefix(name, "AUD-"):
		return TypeAudio
	case strings.HasPrefix(name, "DOC-"):
		return TypeDocument
	}

	switch strings.ToLower(path.Ext(name)) {
	case ".vcf":
		return TypeContact
	case ".webp", ".was":
		return TypeSticker
	case ".jpg", ".jpeg", ".png", ".gif", ".heic":
		return TypeImage
	case ".opus":
		return TypeVoice
	case ".mp3", ".m4a", ".aac", ".ogg", ".wav":
		return TypeAudio
	case ".mp4", ".3gp", ".mov", ".mkv":
		return TypeVideo
	}
	return TypeDocument
}
