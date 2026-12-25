package soundscapes

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/navidrome/navidrome/core/ffmpeg"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

type optimizingProber struct {
	options ffmpeg.TranscodeOptions
	calls   int
}

func (p *optimizingProber) ProbeAudioStream(_ context.Context, path string) (*ffmpeg.AudioProbeResult, error) {
	codec := "flac"
	if filepath.Ext(path) == ".wav" {
		codec = "pcm_s16le"
	} else if filepath.Ext(path) == ".opus" {
		codec = "opus"
	}
	return &ffmpeg.AudioProbeResult{Codec: codec, SampleRate: 48000, Channels: 2, DurationMs: 1000}, nil
}

func (p *optimizingProber) Transcode(_ context.Context, options ffmpeg.TranscodeOptions) (io.ReadCloser, error) {
	p.options = options
	p.calls++
	return io.NopCloser(strings.NewReader("optimized-opus")), nil
}

var _ = Describe("PCM optimization", func() {
	It("transcodes and probes a real PCM file when requested", func() {
		path := os.Getenv("SOUNDSCAPES_TEST_WAV")
		if path == "" {
			Skip("set SOUNDSCAPES_TEST_WAV to a PCM WAV file")
		}
		service := NewService(nil, NewStore(GinkgoT().TempDir()), ffmpeg.New())
		loop := &LoopMetadata{StartMs: 0, EndMs: 1000}
		asset, _, err := service.CreateAssetFromFile(context.Background(), path, "loop.wav", Asset{Name: "Loop", Loop: loop}, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(asset.Codec).To(Equal("opus"))
		Expect(asset.SampleRate).To(Equal(48000))
		Expect(asset.DurationMs).To(BeNumerically(">=", 1000))
		Expect(asset.DurationMs).To(BeNumerically("<=", 1100))
		Expect(asset.Loop).To(Equal(loop))
	})

	It("uses the documented Opus preset without transcoding compressed audio again", func() {
		probe := &optimizingProber{}
		service := NewService(nil, NewStore(GinkgoT().TempDir()), probe)
		root := GinkgoT().TempDir()
		wav := filepath.Join(root, "rain.wav")
		Expect(os.WriteFile(wav, []byte("pcm"), 0600)).To(Succeed())
		asset, _, err := service.CreateAssetFromFile(context.Background(), wav, "rain.wav", Asset{Name: "Rain"}, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(asset.Extension).To(Equal(".opus"))
		Expect(asset.Codec).To(Equal("opus"))
		Expect(probe.calls).To(Equal(1))
		Expect(probe.options.Format).To(Equal("opus"))
		Expect(probe.options.SampleRate).To(Equal(48000))
		Expect(probe.options.BitRate).To(Equal(128))

		flac := filepath.Join(root, "rain.flac")
		Expect(os.WriteFile(flac, []byte("compressed"), 0600)).To(Succeed())
		compressed, _, err := service.CreateAssetFromFile(context.Background(), flac, "rain.flac", Asset{Name: "Rain"}, true)
		Expect(err).NotTo(HaveOccurred())
		Expect(compressed.Extension).To(Equal(".flac"))
		Expect(probe.calls).To(Equal(1))
	})
})
