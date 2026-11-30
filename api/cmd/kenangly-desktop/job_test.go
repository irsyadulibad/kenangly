package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestJobJSONHasNoNullSteps(t *testing.T) {
	b, _ := json.Marshal(newJob().snapshot())
	if !strings.Contains(string(b), `"steps":[]`) {
		t.Errorf("fresh job: %s", b)
	}
}
