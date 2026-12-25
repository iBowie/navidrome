package nativeapi

import (
	"encoding/json"
	"os/exec"
	"path/filepath"
	"runtime"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("SmartLoops", func() {
	It("recovers a ten-second repeat through the decoder", func(ctx SpecContext) {
		python := "python3"
		if runtime.GOOS == "windows" {
			python = "python"
		}
		if exec.Command(python, "-I", "-c", "import numpy").Run() != nil {
			Skip("requires NumPy")
		}
		if _, err := exec.LookPath("ffmpeg"); err != nil {
			Skip("requires FFmpeg")
		}
		path := filepath.Join(GinkgoT().TempDir(), "repeat.wav")
		out, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=r=24000:d=10:seed=42", "-af", "aloop=loop=1:size=240000", path).CombinedOutput()
		Expect(err).NotTo(HaveOccurred(), string(out))
		data, err := detectLoops(ctx, path)
		Expect(err).NotTo(HaveOccurred())
		var matches []struct {
			Start, End, Similarity float64
			StartWave, EndWave     [][]int
		}
		Expect(json.Unmarshal(data, &matches)).To(Succeed())
		Expect(matches).NotTo(BeEmpty())
		Expect(matches[0].End - matches[0].Start).To(BeNumerically("~", 10, 0.001))
		Expect(matches[0].StartWave).To(HaveLen(2))
		Expect(matches[0].StartWave[0]).To(HaveLen(2881))
		Expect(matches[0].EndWave).To(Equal(matches[0].StartWave))
		Expect(matches[0].Similarity).To(BeNumerically(">", 0.99))
	})
})
