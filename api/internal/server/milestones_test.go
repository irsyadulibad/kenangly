package server

import (
	"fmt"
	"net/http"
	"testing"
)

func TestMilestones(t *testing.T) {
	db := newTestDB(t)
	msgs := []struct{ at, sender, typ, body string }{
		{"2024-03-01T15:00:00Z", "A", "text", "halo, ini A"},                         // first_message
		{"2024-03-01T15:05:00Z", "B", "text", "halo juga"},                           // first_reply
		{"2024-03-02T10:00:00Z", "A", "image", ""},                                   // first_photo
		{"2024-03-03T10:00:00Z", "B", "text", "sayanggg kamu dimana"},                // first_sayang (variant)
		{"2024-03-03T10:01:00Z", "A", "text", "kangeen"},                             // first_kangen
		{"2024-03-10T10:00:00Z", "B", "text", "lopyuu"},                              // first_love
		{"2024-03-10T10:02:00Z", "A", "system", "system lines never count"},          //
		{"2024-03-10T17:30:00Z", "A", "text", "pesan yang sangat panjang sekali ya"}, // UTC+7: Mar 11, longest
		{"2025-03-02T09:00:00Z", "B", "voice", ""},                                   // anniversary 1, after the longest silence
	}
	for i, m := range msgs {
		if _, err := db.Exec(`INSERT INTO messages (id, seq, sent_at, sender, type, body) VALUES (?, ?, ?, ?, ?, ?)`,
			i+1, i+1, m.at, m.sender, m.typ, m.body); err != nil {
			t.Fatal(err)
		}
	}
	h := New(db, nil, nil).Handler()
	res := get[MilestonesResult](t, h, "/api/milestones?offset=420", http.StatusOK)

	if res.Total != 9 || res.NeverMissed || res.FirstDay != "2024-03-01" || res.LastDay != "2025-03-02" {
		t.Errorf("summary: %+v", res)
	}
	got := map[string]string{}
	for _, m := range res.Milestones {
		got[m.Kind] = fmt.Sprintf("%d/%d", m.Message.Seq, m.Value)
	}
	want := map[string]string{
		"first_message":   "1/0",
		"first_reply":     "2/0",
		"first_photo":     "3/0",
		"first_sayang":    "4/0",
		"first_kangen":    "5/0",
		"first_love":      "6/0",
		"comeback":        "9/355", // nothing from Mar 12, 2024 to Mar 1, 2025
		"longest_streak":  "1/3",   // Mar 1–3; Mar 10–11 (UTC+7) is only 2
		"busiest_day":     "1/2",
		"longest_message": "8/35",
		"first_voice":     "9/0",
		"anniversary":     "9/1",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %q, want %q", k, got[k], v)
		}
	}
	for i := 1; i < len(res.Milestones); i++ {
		if res.Milestones[i].Message.Seq < res.Milestones[i-1].Message.Seq {
			t.Fatal("milestones not in chat order")
		}
	}
	get[map[string]string](t, h, "/api/milestones?offset=abc", http.StatusBadRequest)
}

func TestMilestonesNeverMissed(t *testing.T) {
	db := newTestDB(t)
	for i, at := range []string{"2024-03-01T10:00:00Z", "2024-03-02T10:00:00Z", "2024-03-03T10:00:00Z"} {
		if _, err := db.Exec(`INSERT INTO messages (id, seq, sent_at, sender, type, body) VALUES (?, ?, ?, 'A', 'text', 'hai')`, i+1, i+1, at); err != nil {
			t.Fatal(err)
		}
	}
	res := get[MilestonesResult](t, New(db, nil, nil).Handler(), "/api/milestones", http.StatusOK)
	if !res.NeverMissed {
		t.Error("every day has a message: want neverMissed")
	}
	for _, m := range res.Milestones {
		if m.Kind == "longest_streak" || m.Kind == "comeback" {
			t.Errorf("unexpected %s", m.Kind)
		}
	}
}
