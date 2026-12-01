package parser

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

// head is a header line: where a message starts.
type head struct {
	line      int // index into the export's lines
	at        time.Time
	rest      string // after " - ", without marks
	sender    string
	body      string // rest after "Name: "
	hasSender bool
	// anchor: the line names someone who sends more than once, or is a
	// system line we know. Anchors set the chat's timeline.
	anchor bool
}

const (
	// How far an anchor may sit outside the chat's timeline. WhatsApp writes
	// some messages late: up to about 6 hours in a 170k-message chat.
	anchorSlack = 24 * time.Hour
	// Other lines (a name seen only once, an unknown system line) must fit
	// more tightly; these are what text inside a message usually looks like.
	weakSlack = time.Hour
	// How many anchors on each side make the timeline around a line.
	timelineWindow = 5
)

// findHeaders returns the lines that start a message. The first line decides
// the header style and always starts one. A later header-shaped line only
// does when its date is real and its time fits the anchors around it, so
// "25/12/24 19.00 - makan malam" typed inside a message stays text there.
func findHeaders(lines []string, loc *time.Location) ([]head, error) {
	var style *regexp.Regexp
	for _, re := range headerStyles {
		if re.MatchString(lines[0]) {
			style = re
			break
		}
	}
	if style == nil {
		return nil, fmt.Errorf("line 1: continuation line before first message")
	}

	var cands []head
	senders := map[string]int{}
	for i, line := range lines {
		m := style.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		stamp := m[1] + " " + m[2] + ":" + m[3]
		at, err := time.ParseInLocation(timeLayout, stamp, loc)
		if err != nil {
			if i == 0 {
				return nil, fmt.Errorf("line 1: bad timestamp %q: %w", stamp, err)
			}
			continue // no real date ("45/13/24 25.61 - …"): text
		}
		h := head{line: i, at: at, rest: strings.ReplaceAll(m[4], lrm, "")}
		h.sender, h.body, h.hasSender = splitSender(h.rest)
		if h.hasSender {
			senders[h.sender]++
		}
		cands = append(cands, h)
	}

	for i := range cands {
		c := &cands[i]
		if c.hasSender {
			c.anchor = senders[c.sender] >= 2
		} else {
			c.anchor = isSystemLine(c.rest)
		}
	}
	return fitTimeline(cands), nil
}

// fitTimeline keeps the candidates whose time lies between the median of the
// anchors just before and the median of the anchors just after, give or take
// the slack. Medians let a few odd anchors (an old chat pasted into a message)
// not move the timeline, and nothing carries over from one decision to the
// next, so one wrong call can't drag the rest of the chat with it.
func fitTimeline(cands []head) []head {
	var anchors []time.Time
	before := make([]int, len(cands)) // how many anchors precede each candidate
	for i, c := range cands {
		before[i] = len(anchors)
		if c.anchor {
			anchors = append(anchors, c.at)
		}
	}

	out := make([]head, 0, len(cands))
	for i, c := range cands {
		if i > 0 {
			slack := weakSlack
			after := before[i]
			if c.anchor {
				slack = anchorSlack
				after++ // not itself
			}
			if lo := before[i]; lo > 0 && c.at.Before(median(anchors[max(0, lo-timelineWindow):lo]).Add(-slack)) {
				continue
			}
			if after < len(anchors) && c.at.After(median(anchors[after:min(len(anchors), after+timelineWindow)]).Add(slack)) {
				continue
			}
		}
		out = append(out, c)
	}
	return out
}

func median(ts []time.Time) time.Time {
	s := slices.Clone(ts)
	slices.SortFunc(s, time.Time.Compare)
	return s[len(s)/2]
}
