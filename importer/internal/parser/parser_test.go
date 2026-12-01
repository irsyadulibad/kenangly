package parser

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

const sample = "\ufeff08/10/24, 21:17 - Alice: Halo\n" +
	"08/10/24, 21:18 - Bob: baris satu\n" +
	"baris dua\n" +
	"08/10/24, 21:19 - Bob: \n" +
	"08/10/24, 21:20 - Alice: IMG-20241008-WA0001.jpg (file attached)\n" +
	"ini caption\n" +
	"08/10/24, 21:21 - Bob: STK-20241008-WA0002.webp (file attached)\n" +
	"08/10/24, 21:22 - Bob: PTT-20241008-WA0003.opus (file attached)\n" +
	"08/10/24, 21:23 - Alice: Kontak Saya.vcf (file attached)\n" +
	"08/10/24, 21:24 - Alice: DOC-20241008-WA0004. (file attached)\n" +
	"08/10/24, 21:25 - Alice: You deleted this message\n" +
	"08/10/24, 21:26 - Bob: This message was deleted\n" +
	"08/10/24, 21:27 - Bob: <Media omitted>\n" +
	"08/10/24, 21:28 - Alice: <Video note omitted>\n" +
	"08/10/24, 21:29 - Alice: <View once voice message omitted>\n" +
	"08/10/24, 21:30 - Bob: typo dikit <This message was edited>\n" +
	"08/10/24, 21:31 - Alice: location: https://maps.google.com/?q=-8.25,115.05\n" +
	"08/10/24, 21:32 - Alice: <3\n" +
	"08/10/24, 21:33 - You blocked this person. Tap to unblock.\n" +
	"08/10/24, 21:34 - You unblocked this person.\n" +
	"08/10/24, 21:35 - You pinned a message\n" +
	"08/10/24, 21:36 - Bob pinned a message\n" +
	"08/10/24, 21:37 - Your security code with Bob changed. Tap to learn more.\n" +
	"13/12/25, 09:05 - Bob: a\rb\n" +
	"13/12/25, 09:06 - Bob: <Media omitted>\n" +
	"caption media\n"

func parseAll(t *testing.T, in string) []Message {
	t.Helper()
	wita, err := time.LoadLocation("Asia/Makassar")
	if err != nil {
		t.Fatal(err)
	}
	var out []Message
	err = Parse(strings.NewReader(in), Options{Exporter: "Alice", Location: wita}, func(m Message) error {
		out = append(out, m)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

type want struct {
	sender, typ, body, attach, event, actor string
}

func checkMessages(t *testing.T, msgs []Message, cases []want) {
	t.Helper()
	if len(msgs) != len(cases) {
		t.Fatalf("got %d messages, want %d", len(msgs), len(cases))
	}
	for i, c := range cases {
		m := msgs[i]
		attach := ""
		if m.Attachment != nil {
			attach = m.Attachment.Filename
		}
		got := want{m.Sender, m.Type, m.Body, attach, m.Event, m.Actor}
		if got != c {
			t.Errorf("msg %d:\n got  %+v\n want %+v", i+1, got, c)
		}
		if m.Seq != i+1 {
			t.Errorf("msg %d: seq = %d", i+1, m.Seq)
		}
	}
}

func TestParse(t *testing.T) {
	msgs := parseAll(t, sample)

	checkMessages(t, msgs, []want{
		{"Alice", TypeText, "Halo", "", "", ""},
		{"Bob", TypeText, "baris satu\nbaris dua", "", "", ""},
		{"Bob", TypeUnknown, "", "", "", ""},
		{"Alice", TypeImage, "ini caption", "IMG-20241008-WA0001.jpg", "", ""},
		{"Bob", TypeSticker, "", "STK-20241008-WA0002.webp", "", ""},
		{"Bob", TypeVoice, "", "PTT-20241008-WA0003.opus", "", ""},
		{"Alice", TypeContact, "", "Kontak Saya.vcf", "", ""},
		{"Alice", TypeDocument, "", "DOC-20241008-WA0004.", "", ""},
		{"Alice", TypeDeleted, "", "", "", "Alice"},
		{"Bob", TypeDeleted, "", "", "", "Bob"},
		{"Bob", TypeMediaOmitted, "", "", "", ""},
		{"Alice", TypeVideoNote, "", "", "", ""},
		{"Alice", TypeVoice, "", "", "", ""},
		{"Bob", TypeText, "typo dikit", "", "", ""},
		{"Alice", TypeLocation, "location: https://maps.google.com/?q=-8.25,115.05", "", "", ""},
		{"Alice", TypeText, "<3", "", "", ""},
		{"", TypeSystem, "You blocked this person. Tap to unblock.", "", "blocked", "Alice"},
		{"", TypeSystem, "You unblocked this person.", "", "unblocked", "Alice"},
		{"", TypeSystem, "You pinned a message", "", "pinned", "Alice"},
		{"", TypeSystem, "Bob pinned a message", "", "pinned", "Bob"},
		{"", TypeSystem, "Your security code with Bob changed. Tap to learn more.", "", "security_code_changed", ""},
		{"Bob", TypeText, "a\nb", "", "", ""},
		{"Bob", TypeMediaOmitted, "caption media", "", "", ""},
	})

	if !msgs[13].IsEdited {
		t.Error("edited flag not set")
	}
	if !msgs[12].IsViewOnce || !msgs[12].IsOmitted {
		t.Error("view once flags not set")
	}
	if loc := msgs[14]; loc.Latitude == nil || *loc.Latitude != -8.25 || *loc.Longitude != 115.05 {
		t.Error("location not parsed")
	}
	if got := msgs[21].SentAt.Format("2006-01-02 15:04"); got != "2025-12-13 09:05" {
		t.Errorf("local date parsed as %s", got)
	}
	// 09:05 WITA (UTC+8) is 01:05 UTC.
	if got := msgs[21].SentAt.UTC().Format(time.RFC3339); got != "2025-12-13T01:05:00Z" {
		t.Errorf("UTC time = %s", got)
	}
	if msgs[1].Raw != "08/10/24, 21:18 - Bob: baris satu\nbaris dua" {
		t.Errorf("raw = %q", msgs[1].Raw)
	}
}

// An Indonesian-locale export: no comma after the date, a dot in the time,
// translated system strings, and U+200E marks before some names.
const sampleID = "\ufeff25/04/24 18.39 - Alice: Halo\n" +
	"25/04/24 18.40 - Bob: baris satu\n" +
	"baris dua\n" +
	"25/04/24 18.41 - Bob: <Media tidak disertakan>\n" +
	"25/04/24 18.42 - Bob: typo dikit <Pesan ini diedit>\n" +
	"25/04/24 18.43 - Bob: Pesan ini dihapus\n" +
	"25/04/24 18.44 - Alice: Anda menghapus pesan ini\n" +
	"23/06/24 18.10 - Bob: \u200eKontak Saya.vcf (file terlampir)\n" +
	"23/06/24 18.11 - Anda memblokir kontak ini. Ketuk untuk membuka blokir.\n" +
	"23/06/24 18.12 - Anda membuka blokir kontak ini.\n" +
	"23/06/24 18.13 - \u200eBob menyematkan pesan\n" +
	"23/06/24 18.14 - Anda menyematkan pesan\n" +
	"23/06/24 18.15 - Kode keamanan Anda dengan Bob telah berubah. Ketuk untuk info selengkapnya.\n" +
	"23/06/24 18.16 - Bob: <Media tidak disertakan>\n" +
	"caption media\n"

func TestParseIndonesian(t *testing.T) {
	msgs := parseAll(t, sampleID)

	checkMessages(t, msgs, []want{
		{"Alice", TypeText, "Halo", "", "", ""},
		{"Bob", TypeText, "baris satu\nbaris dua", "", "", ""},
		{"Bob", TypeMediaOmitted, "", "", "", ""},
		{"Bob", TypeText, "typo dikit", "", "", ""},
		{"Bob", TypeDeleted, "", "", "", "Bob"},
		{"Alice", TypeDeleted, "", "", "", "Alice"},
		{"Bob", TypeContact, "", "Kontak Saya.vcf", "", ""},
		{"", TypeSystem, "Anda memblokir kontak ini. Ketuk untuk membuka blokir.", "", "blocked", "Alice"},
		{"", TypeSystem, "Anda membuka blokir kontak ini.", "", "unblocked", "Alice"},
		{"", TypeSystem, "Bob menyematkan pesan", "", "pinned", "Bob"},
		{"", TypeSystem, "Anda menyematkan pesan", "", "pinned", "Alice"},
		{"", TypeSystem, "Kode keamanan Anda dengan Bob telah berubah. Ketuk untuk info selengkapnya.", "", "security_code_changed", ""},
		{"Bob", TypeMediaOmitted, "caption media", "", "", ""},
	})

	if !msgs[3].IsEdited {
		t.Error("edited flag not set")
	}
	if got := msgs[0].SentAt.Format("2006-01-02 15:04"); got != "2024-04-25 18:39" {
		t.Errorf("local date parsed as %s", got)
	}
	// The raw line keeps the export exactly as written, marks included.
	if msgs[9].Raw != "23/06/24 18.13 - \u200eBob menyematkan pesan" {
		t.Errorf("raw = %q", msgs[9].Raw)
	}
}

// Lines inside a message that look like a header must stay in the message.
func TestParseHeaderLookalikes(t *testing.T) {
	t.Run("Indonesian-looking line in an English export", func(t *testing.T) {
		msgs := parseAll(t, "08/10/24, 21:18 - Alice: jadwal besok:\n25/12/24 19.00 - makan malam\n08/10/24, 21:19 - Bob: oke\n")
		checkMessages(t, msgs, []want{
			{"Alice", TypeText, "jadwal besok:\n25/12/24 19.00 - makan malam", "", "", ""},
			{"Bob", TypeText, "oke", "", "", ""},
		})
	})

	t.Run("English-looking line in an Indonesian export", func(t *testing.T) {
		msgs := parseAll(t, "15/10/26 00.57 - Pesan dan telepon terenkripsi secara end-to-end.\n15/10/26 05.38 - Alice: catatan\n08/10/24, 21:18 - rapat\n")
		checkMessages(t, msgs, []want{
			{"", TypeSystem, "Pesan dan telepon terenkripsi secara end-to-end.", "", "unknown", ""},
			{"Alice", TypeText, "catatan\n08/10/24, 21:18 - rapat", "", "", ""},
		})
	})

	t.Run("impossible date inside a message", func(t *testing.T) {
		msgs := parseAll(t, "15/10/26 05.38 - Alice: skor\n45/13/24 25.61 - seri\n")
		checkMessages(t, msgs, []want{
			{"Alice", TypeText, "skor\n45/13/24 25.61 - seri", "", "", ""},
		})
	})

	t.Run("impossible date on the first line", func(t *testing.T) {
		err := Parse(strings.NewReader("45/13/24 25.61 - Alice: halo\n"), Options{}, func(Message) error { return nil })
		if err == nil {
			t.Fatal("want an error")
		}
	})
}

// A text that ends like a system line is still the sender's text.
func TestParseSystemLookalikes(t *testing.T) {
	msgs := parseAll(t, "25/04/24 18.39 - Bob: kok kamu menyematkan pesan\n25/04/24 18.40 - Alice: guess who pinned a message\n")
	checkMessages(t, msgs, []want{
		{"Bob", TypeText, "kok kamu menyematkan pesan", "", "", ""},
		{"Alice", TypeText, "guess who pinned a message", "", "", ""},
	})
}

// A left-to-right mark before a name doesn't make a second person.
func TestParseMarkBeforeSender(t *testing.T) {
	line := "25/04/24 18.39 - ‎Bob: halo"
	msgs := parseAll(t, line+"\n25/04/24 18.40 - ‎Anda memblokir kontak ini.\n")
	checkMessages(t, msgs, []want{
		{"Bob", TypeText, "halo", "", "", ""},
		{"", TypeSystem, "Anda memblokir kontak ini.", "", "blocked", "Alice"},
	})
	if msgs[0].Raw != line {
		t.Errorf("raw = %q", msgs[0].Raw)
	}
}

// chatID writes an Indonesian-style export: Alice and Bob take turns, one
// message a minute from 15/10/26 07.00, with extra lines spliced in after
// the given message numbers.
func chatID(n int, extra map[int]string) string {
	var b strings.Builder
	for i := range n {
		who := "Alice"
		if i%2 == 1 {
			who = "Bob"
		}
		fmt.Fprintf(&b, "15/10/26 07.%02d - %s: pesan %d\n", i, who, i+1)
		if s, ok := extra[i+1]; ok {
			b.WriteString(s)
		}
	}
	return b.String()
}

func bodies(msgs []Message) []string {
	out := make([]string, len(msgs))
	for i, m := range msgs {
		out[i] = m.Sender + "|" + m.Body
	}
	return out
}

// Header-shaped lines that don't fit the chat stay inside their message.
func TestParseLookalikesInTimeline(t *testing.T) {
	cases := []struct {
		name  string
		extra string
		want  string // what message 3 ends up as
	}{
		{"another day, no sender", "25/12/24 19.00 - makan malam\n", "Alice|pesan 3\n25/12/24 19.00 - makan malam"},
		{"later today, no sender", "15/10/26 19.00 - makan malam\n", "Alice|pesan 3\n15/10/26 19.00 - makan malam"},
		{"an old chat pasted in", "01/01/25 08.00 - Alice: lama\n01/01/25 08.01 - Bob: lama juga\n", "Alice|pesan 3\n01/01/25 08.00 - Alice: lama\n01/01/25 08.01 - Bob: lama juga"},
		{"a future plan with a known name", "25/12/26 19.00 - Bob: traktir\n", "Alice|pesan 3\n25/12/26 19.00 - Bob: traktir"},
		{"a made-up name on another day", "01/11/26 19.00 - Rapat: jam 7\n", "Alice|pesan 3\n01/11/26 19.00 - Rapat: jam 7"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			msgs := parseAll(t, chatID(12, map[int]string{3: c.extra}))
			if len(msgs) != 12 {
				t.Fatalf("got %d messages, want 12: %q", len(msgs), bodies(msgs))
			}
			if got := bodies(msgs)[2]; got != c.want {
				t.Errorf("message 3 = %q, want %q", got, c.want)
			}
			if msgs[11].Seq != 12 {
				t.Errorf("last seq = %d", msgs[11].Seq)
			}
		})
	}
}

// Real messages that look unusual still start their own message.
func TestParseRealOddities(t *testing.T) {
	t.Run("someone who writes once, in time", func(t *testing.T) {
		msgs := parseAll(t, chatID(12, map[int]string{3: "15/10/26 07.02 - Carol: halo semua\n"}))
		if len(msgs) != 13 || msgs[3].Sender != "Carol" {
			t.Fatalf("got %q", bodies(msgs))
		}
	})

	t.Run("an unknown system line, in time", func(t *testing.T) {
		msgs := parseAll(t, chatID(12, map[int]string{3: "15/10/26 07.02 - Bob menambahkan Carol\n"}))
		if len(msgs) != 13 || msgs[3].Type != TypeSystem {
			t.Fatalf("got %q", bodies(msgs))
		}
	})

	t.Run("a message written 6 hours late", func(t *testing.T) {
		msgs := parseAll(t, chatID(12, map[int]string{6: "15/10/26 01.05 - Bob: telat\n"}))
		if len(msgs) != 13 || msgs[6].Body != "telat" {
			t.Fatalf("got %q", bodies(msgs))
		}
	})

	t.Run("one message between long silences", func(t *testing.T) {
		in := "01/01/26 08.00 - Alice: a\n01/01/26 08.01 - Bob: b\n01/01/26 08.02 - Alice: c\n" +
			"15/03/26 20.00 - Bob: selamat ulang tahun\n" +
			"01/06/26 09.00 - Alice: d\n01/06/26 09.01 - Bob: e\n01/06/26 09.02 - Alice: f\n"
		if msgs := parseAll(t, in); len(msgs) != 7 {
			t.Fatalf("got %q", bodies(msgs))
		}
	})

	t.Run("the encryption notice dated after the first messages", func(t *testing.T) {
		in := "18/10/26 00.57 - Pesan dan telepon terenkripsi secara end-to-end.\n" + chatID(6, nil)
		msgs := parseAll(t, in)
		if len(msgs) != 7 || msgs[1].Body != "pesan 1" {
			t.Fatalf("got %q", bodies(msgs))
		}
	})
}
