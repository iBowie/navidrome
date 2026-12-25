package soundscapes

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/navidrome/navidrome/consts"
	"github.com/navidrome/navidrome/core/ffmpeg"
)

type audioTranscoder interface {
	Transcode(ctx context.Context, opts ffmpeg.TranscodeOptions) (io.ReadCloser, error)
}

func opusCommand() string {
	for _, transcoding := range consts.DefaultTranscodings {
		if transcoding.TargetFormat == "opus" {
			return transcoding.Command
		}
	}
	return ""
}

func (s *Service) CreateAssetFromFile(ctx context.Context, filePath, filename string, metadata Asset, optimize bool) (Asset, bool, error) {
	if !optimize {
		file, err := os.Open(filePath)
		if err != nil {
			return Asset{}, false, err
		}
		defer file.Close()
		return s.CreateAsset(ctx, filename, file, metadata)
	}
	probeCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	probe, err := s.probe.ProbeAudioStream(probeCtx, filePath)
	cancel()
	if err != nil {
		return Asset{}, false, fmt.Errorf("probing soundscape audio: %w", err)
	}
	if !strings.HasPrefix(probe.Codec, "pcm_") {
		file, err := os.Open(filePath)
		if err != nil {
			return Asset{}, false, err
		}
		defer file.Close()
		return s.CreateAsset(ctx, filename, file, metadata)
	}
	transcoder, ok := s.probe.(audioTranscoder)
	if !ok {
		return Asset{}, false, validationError("PCM optimization requires ffmpeg transcoding support")
	}
	transcodeCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	stream, err := transcoder.Transcode(transcodeCtx, ffmpeg.TranscodeOptions{
		Command: opusCommand(), Format: "opus", FilePath: filePath, BitRate: 128, SampleRate: 48000,
	})
	if err != nil {
		return Asset{}, false, fmt.Errorf("optimizing PCM audio: %w", err)
	}
	defer stream.Close()
	optimized, duplicate, err := s.CreateAsset(ctx, strings.TrimSuffix(filename, filepath.Ext(filename))+".opus", stream, metadata)
	if err != nil {
		return Asset{}, false, err
	}
	if metadata.Loop != nil && optimized.DurationMs >= metadata.Loop.EndMs {
		optimized.Loop = metadata.Loop
		if err := s.Store.SaveAsset(optimized); err != nil {
			return Asset{}, false, err
		}
	}
	return optimized, duplicate, nil
}
