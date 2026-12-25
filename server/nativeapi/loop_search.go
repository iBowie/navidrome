package nativeapi

import (
	"context"
	_ "embed"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/navidrome/navidrome/core/ffmpeg"
)

//go:embed smartloops.py
var smartLoops string

var loopSearchSlot = make(chan struct{}, 1)

func (api *Router) searchLoops(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	id := r.URL.Query().Get("id")
	if id == "" {
		http.Error(w, "Missing song ID", 400)
		return
	}
	song, err := api.ds.MediaFile().Get(ctx, id)
	if err != nil || song.Missing || !filepath.IsLocal(song.Path) {
		http.Error(w, "Song unavailable", 404)
		return
	}
	if song.Duration < 15 || song.Duration > 720 {
		http.Error(w, "Unsupported duration", 422)
		return
	}
	select {
	case loopSearchSlot <- struct{}{}:
		defer func() { <-loopSearchSlot }()
	default:
		http.Error(w, "Search busy", 429)
		return
	}
	data, err := detectLoops(ctx, song.AbsolutePath())
	if err != nil {
		http.Error(w, "Loop analysis failed", 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

func detectLoops(ctx context.Context, path string) ([]byte, error) {
	decoder, err := ffmpeg.New().CmdPath()
	if err != nil {
		return nil, err
	}
	python := "python3"
	if runtime.GOOS == "windows" {
		python = "python"
	}
	input, output, err := os.Pipe()
	if err != nil {
		return nil, err
	}

	decode := exec.CommandContext(ctx, decoder, "-nostdin", "-v", "error", "-threads", "1", "-i", path, "-t", "721", "-vn", "-ar", "24000", "-ac", "2", "-f", "f32le", "pipe:1")
	decode.Stdout = output
	analysis := exec.CommandContext(ctx, python, "-I", "-c", smartLoops)
	analysis.Stdin = input
	err = decode.Start()
	output.Close()
	if err != nil {
		input.Close()
		return nil, err
	}
	result, err := analysis.Output()
	input.Close()
	if err != nil {
		_ = decode.Process.Kill()
	}
	if decodeErr := decode.Wait(); err == nil {
		err = decodeErr
	}
	return result, err
}
