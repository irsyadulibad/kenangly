package main

import (
	"sync"

	"github.com/irsyadulibad/kenangly/api/internal/archive"
)

// job is an import running in the background; the window polls it.
type job struct {
	mu   sync.Mutex
	view jobView
}

type jobView struct {
	Stage    archive.Stage `json:"stage,omitempty"` // running now
	Done     int64         `json:"done"`            // unzip bytes
	Total    int64         `json:"total"`
	Steps    []jobStep     `json:"steps"` // finished stages
	Finished bool          `json:"finished"`
	Error    string        `json:"error,omitempty"`
}

type jobStep struct {
	Stage   archive.Stage `json:"stage"`
	N       int           `json:"n"`
	Missing int           `json:"missing,omitempty"`
	TookMS  int64         `json:"tookMs"`
}

func newJob() *job { return &job{view: jobView{Steps: []jobStep{}}} }

func (j *job) snapshot() jobView {
	j.mu.Lock()
	defer j.mu.Unlock()
	v := j.view
	v.Steps = append([]jobStep{}, v.Steps...) // [] in JSON, never null
	return v
}

func (j *job) finished() bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.view.Finished
}

func (j *job) progress() archive.Progress {
	return archive.Progress{
		Start: func(s archive.Stage) {
			j.mu.Lock()
			j.view.Stage, j.view.Done, j.view.Total = s, 0, 0
			j.mu.Unlock()
		},
		Bytes: func(done, total int64) {
			j.mu.Lock()
			j.view.Done, j.view.Total = done, total
			j.mu.Unlock()
		},
		Done: func(s archive.Stage, r archive.StageResult) {
			j.mu.Lock()
			j.view.Steps = append(j.view.Steps, jobStep{s, r.N, r.Missing, r.Took.Milliseconds()})
			j.view.Stage = ""
			j.mu.Unlock()
		},
	}
}

func (j *job) finish(err error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.view.Finished, j.view.Stage = true, ""
	if err != nil {
		j.view.Error = err.Error()
	}
}
