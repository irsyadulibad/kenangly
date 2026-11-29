package server

import (
	"net/http"
	"testing"
)

func TestCanonicalWord(t *testing.T) {
	for in, want := range map[string]string{
		"Sayang":   "sayang",
		"sayanggg": "sayang",
		"tunggu":   "tungu",
		"wkwkwkwk": "wkwk",
		"wkwk":     "wkwk",
		"hahahah":  "haha",
		"aaaa":     "",
		"x":        "",
		"ok":       "ok",
	} {
		if got := canonicalWord(in); got != want {
			t.Errorf("canonicalWord(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestWords(t *testing.T) {
	db := newTestDB(t)
	msgs := []struct{ at, sender, typ, body string }{
		{"2025-01-01T10:00:00Z", "A", "text", "sayang kangen wkwk"},
		{"2025-01-01T10:01:00Z", "B", "text", "sayanggg aku kangen juga"},
		{"2025-01-31T20:00:00Z", "A", "text", "Sayangg https://example.com/sayang 123"},
		{"2025-02-02T10:00:00Z", "A", "text", "wkwkwk"},
		{"2025-02-02T10:01:00Z", "B", "deleted", "sayang"},
		{"2025-03-05T10:00:00Z", "B", "text", "hahaha kangen"},
	}
	for i, m := range msgs {
		if _, err := db.Exec(`INSERT INTO messages (id, seq, sent_at, sender, type, body) VALUES (?, ?, ?, ?, ?, ?)`,
			i+1, i+1, m.at, m.sender, m.typ, m.body); err != nil {
			t.Fatal(err)
		}
	}
	h := New(db, nil, nil).Handler()

	res := get[WordsResult](t, h, "/api/words", http.StatusOK)
	byKey := map[string]WordCount{}
	for _, w := range res.Top {
		byKey[w.Key] = w
	}
	// Variants fold together; links, numbers, stopwords and deleted messages don't count.
	if w := byKey["sayang"]; w.Count != 3 || w.Word != "sayang" || w.BySender["A"] != 2 || w.BySender["B"] != 1 {
		t.Errorf("sayang: %+v", w)
	}
	if w := byKey["wkwk"]; w.Count != 2 {
		t.Errorf("wkwk: %+v", w)
	}
	for _, k := range []string{"aku", "juga", "123", "https", "example"} {
		if _, ok := byKey[canonicalWord(k)]; ok {
			t.Errorf("%q should not be listed", k)
		}
	}
	// Totals count every word written, stopwords included.
	if len(res.People) != 2 || res.People[0].Name != "B" || res.People[0].Total != 6 || res.People[1].Total != 5 {
		t.Errorf("people: %+v", res.People)
	}

	// January 31 20:00 UTC is February in UTC+7.
	tr := get[TrendResult](t, h, "/api/words/trend?w=Sayang&w=wkwkwk&offset=420", http.StatusOK)
	if len(tr.Months) != 3 || tr.Months[0] != "2025-01" || len(tr.Series) != 2 {
		t.Fatalf("trend: %+v", tr)
	}
	s := tr.Series[0]
	if s.Key != "sayang" || s.Total != 3 || s.Counts[0] != 2 || s.Counts[1] != 1 || s.PerSender["A"][1] != 1 {
		t.Errorf("sayang trend: %+v", s)
	}

	for _, bad := range []string{"/api/words/trend", "/api/words/trend?w=a", "/api/words/trend?w=dua+kata",
		"/api/words/trend?w=a1&w=b1&w=c1&w=d1&w=e1&w=f1", "/api/words/trend?w=ok&offset=x"} {
		get[map[string]string](t, h, bad, http.StatusBadRequest)
	}
}
