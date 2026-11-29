package media

import (
	"context"
	"encoding/json"
	"image"
	_ "image/gif"  // register decoders for image.DecodeConfig
	_ "image/jpeg" //
	_ "image/png"  //
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// Meta is stored as JSON in attachments.meta so the UI can reserve space for
// media before it loads and show durations without fetching the file.
type Meta struct {
	Width    int     `json:"w,omitempty"`
	Height   int     `json:"h,omitempty"`
	Duration float64 `json:"dur,omitempty"` // seconds
}

func (m Meta) empty() bool { return m == Meta{} }

// probe reads dimensions of images natively, and dimensions/duration of
// video and audio through ffprobe when it is installed.
func probe(ctx context.Context, path, mimeType string, ffprobe string) Meta {
	switch {
	case strings.HasPrefix(mimeType, "image/"):
		f, err := os.Open(path)
		if err != nil {
			return Meta{}
		}
		defer f.Close()
		cfg, _, err := image.DecodeConfig(f)
		if err != nil {
			return Meta{} // e.g. webp stickers: shown at a fixed size anyway
		}
		return Meta{Width: cfg.Width, Height: cfg.Height}

	case ffprobe != "" && (strings.HasPrefix(mimeType, "video/") || strings.HasPrefix(mimeType, "audio/")):
		return runFFprobe(ctx, ffprobe, path)
	}
	return Meta{}
}

func runFFprobe(ctx context.Context, ffprobe, path string) Meta {
	out, err := exec.CommandContext(ctx, ffprobe,
		"-v", "error",
		"-select_streams", "v:0",
		"-show_entries", "stream=width,height:stream_side_data=rotation:format=duration",
		"-of", "json",
		path,
	).Output()
	if err != nil {
		return Meta{}
	}
	var res struct {
		Streams []struct {
			Width    int `json:"width"`
			Height   int `json:"height"`
			SideData []struct {
				Rotation float64 `json:"rotation"`
			} `json:"side_data_list"`
		} `json:"streams"`
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if json.Unmarshal(out, &res) != nil {
		return Meta{}
	}

	var m Meta
	if d, err := strconv.ParseFloat(res.Format.Duration, 64); err == nil {
		m.Duration = math.Round(d*10) / 10
	}
	if len(res.Streams) > 0 {
		s := res.Streams[0]
		m.Width, m.Height = s.Width, s.Height
		// Phone videos are often stored sideways with a rotation flag.
		for _, sd := range s.SideData {
			if r := int(math.Abs(sd.Rotation)); r == 90 || r == 270 {
				m.Width, m.Height = m.Height, m.Width
			}
		}
	}
	return m
}
